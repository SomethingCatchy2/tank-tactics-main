import * as ws from "ws";
import * as crypto from "node:crypto";
import Game, { filterUpdatesForPlayer } from "./game.js";
import { Coord } from "../lib/coord.js";
import { saveDB } from "./db.js";
import { getValidSession, parseCookies } from "./cookies.js";
import { allowRateLimit } from "./rate_limit.js";
import {
    canReceiveChat,
    ChatError,
    getChatRecipients,
    notifyChatUser,
    postChatMessage,
    syncJuryChatMembers
} from "./chat.js";

const genUuid = () => crypto.randomUUID();

const socks = new Map();
const userSocks = new Map();
const sessionSocks = new Map();

/**
 * @param {ws.WebSocket} sock
 * @param {string} err 
 */
function writeError(sock, err) {
    if (sock.readyState !== ws.WebSocket.OPEN) {
        return;
    }
    sock.send(JSON.stringify({
        type: "error",
        msg: err.toString()
    }));
}

function writeChatError(sock, error) {
    if (sock.readyState !== ws.WebSocket.OPEN) {
        return;
    }
    sock.send(JSON.stringify({
        type: "chatError",
        message: error.message
    }));
}

function broadcast(msg) {
    const stringified = JSON.stringify(msg);
    for (const sock of socks.values()) {
        if (sock.sessionId && !getValidSession(sock.sessionId)) {
            sock.close(4001, "Session expired");
        } else if (sock.readyState === ws.WebSocket.OPEN) {
            sock.send(stringified);
        }
    }
}

export function broadcastGameUpdates(updates) {
    if (updates.some(update => update.stat === "hp" && update.val <= 0) &&
        syncJuryChatMembers()) {
        broadcastChatRefresh(Object.keys(db.accounts));
    }
    for (const sock of socks.values()) {
        if (sock.sessionId && !getValidSession(sock.sessionId)) {
            sock.close(4001, "Session expired");
            continue;
        }
        if (sock.readyState !== ws.WebSocket.OPEN) {
            continue;
        }
        const visibleUpdates = filterUpdatesForPlayer(updates, sock.user);
        if (visibleUpdates.length == 0) { continue; }
        sock.send(JSON.stringify({
            type: "updates",
            updates: visibleUpdates
        }));
    }
}

function sendToPlayer(msg, usr) {
    const stringified = JSON.stringify(msg);
    for (const id of userSocks.get(usr) || []) {
        const sock = socks.get(id);
        if (sock?.sessionId && !getValidSession(sock.sessionId)) {
            sock.close(4001, "Session expired");
            continue;
        }
        if (sock?.readyState === ws.WebSocket.OPEN) {
            sock.send(stringified);
        }
    }
}

export function broadcastChatMessage(message) {
    for (const recipient of getChatRecipients(message.conversationId)) {
        if (canReceiveChat(recipient, message.conversationId)) {
            sendToPlayer({ type: "chatMessage", message }, recipient);
        }
    }
}

export function broadcastChatRefresh(usernames) {
    for (const uname of new Set(usernames)) {
        sendToPlayer({ type: "chatRefresh" }, uname);
    }
}

export function broadcastProfileImageUpdate(uname, version) {
    broadcast({ type: "profileImage", player: uname, version });
}

export function broadcastChatUserAccess(uname) {
    sendToPlayer(notifyChatUser(uname), uname);
}

export function closeSessionSockets(sessionId) {
    for (const id of sessionSocks.get(sessionId) || []) {
        socks.get(id)?.close(4001, "Session revoked");
    }
}

export function renamePlayerSockets(previousName, newName) {
    const playerSockets = userSocks.get(previousName);
    if (!playerSockets) return;
    let renamedSockets = userSocks.get(newName);
    if (!renamedSockets) {
        renamedSockets = new Set();
        userSocks.set(newName, renamedSockets);
    }
    for (const id of playerSockets) {
        const sock = socks.get(id);
        if (sock) sock.user = newName;
        renamedSockets.add(id);
    }
    userSocks.delete(previousName);
}

export function broadcastPrivateUpdates(updates) {
    for (const update of updates) {
        sendToPlayer({ type: "updates", updates: [update] }, update.player);
    }
}

export function broadcastGameEnded() {
    broadcast({ type: "winner" });
}

export function broadcastPlayerJoined(player) {
    broadcast({
        type: "playerJoined",
        player: {
            name: player.name,
            hp: player.hp,
            range: player.range,
            pos: player.pos,
            vote: player.vote
        }
    });
}

export function resetGameSockets() {
    broadcast({ type: "reset" });
    for (const sock of socks.values()) {
        sock.close(1000, "Game reset");
    }
}

export function giveOutApAndBroadcastResults() {
    if (db.status != "in-game") { return true; }
    let { vote: voteAttempt, ap: apAttempt } = Game.instance.giveOutAP();
    db.lastGaveOutAP = Number(new Date());
    if(db.firstGaveOutAP == null){ db.firstGaveOutAP = db.lastGaveOutAP; }
    saveDB();
    broadcastGameUpdates(apAttempt.result);
    /// vote updates - only for the voters
    for(const ch of voteAttempt.result) {
        const sendObj = {
            type: "updates",
            updates: [ch]
        };
        sendToPlayer(sendObj, ch.player);
    }
}

/**
 * @param {ws.WebSocket} sock
 * @param {import("node:http").IncomingMessage} req
 * @returns {void}
 */
export function ws_handler(sock, req) {
    sock.uuid = genUuid();
    socks.set(sock.uuid, sock);
    const cookies = parseCookies(req.headers.cookie);
    const session = getValidSession(cookies.session);
    sock.sessionId = session?.sessionId ?? null;
    sock.user = session?.uname ?? null;
    if (sock.user) {
        if (!userSocks.has(sock.user)) { userSocks.set(sock.user, new Set()); }
        userSocks.get(sock.user).add(sock.uuid);
        if (!sessionSocks.has(sock.sessionId)) { sessionSocks.set(sock.sessionId, new Set()); }
        sessionSocks.get(sock.sessionId).add(sock.uuid);
    }

    sock.send(JSON.stringify({
        type: "gameState",
        state: Game.instance.serialiseForClient(sock.user)
    }));
    sock.on("message", rawMsg => {
        if (sock.sessionId && !getValidSession(sock.sessionId)) {
            sock.close(4001, "Session expired");
            return;
        }
        if (!sock.user) { return writeError(sock, "spectators (not logged in users) can't do things."); }

        if (!allowRateLimit(`ws:${sock.uuid}`, 60, 10_000)) {
            sock.close(4008, "Too many actions");
            return;
        }
        let msg;
        try {
            msg = JSON.parse(rawMsg.toString("utf8"));
        } catch {
            return writeError(sock, "Invalid JSON message.");
        }
        if (!msg || typeof msg !== "object" || Array.isArray(msg) || typeof msg.type !== "string") {
            return writeError(sock, "Message must be a JSON object with a type.");
        }
        if (msg.type === "chatSend") {
            if (!allowRateLimit(`chat:${sock.user}`, 120, 60_000)) {
                return writeChatError(sock, new ChatError(429, "You are sending chat messages too quickly."));
            }
            try {
                const message = postChatMessage(sock.user, msg.conversationId, msg.text);
                broadcastChatMessage(message);
            } catch (error) {
                if (error instanceof ChatError) {
                    return writeChatError(sock, error);
                }
                console.error("Chat message could not be saved:", error.message);
                return writeChatError(sock, new Error("The message could not be sent."));
            }
            return;
        }
        if (db.status == "post-game") { return writeError(sock, "The game has already ended."); }
        let attempt = null;
        if (msg.type == "move") {
            if (!msg.coord || typeof msg.coord != "string" || !Coord.isCoord(msg.coord)) {
                return writeError(sock, "ws message must include coord (.toString)");
            }
            attempt = Game.instance.tryMove(sock.user, Coord.getCoord(msg.coord));
        } else if (msg.type == "attack") {
            if (!msg.patient || typeof msg.patient != "string") {
                return writeError(sock, "ws message must include patient - username");
            }
            if (!msg.amount || typeof msg.amount != "number" || Math.floor(msg.amount) != msg.amount) {
                return writeError(sock, "ws message must include amount - whole number");
            }
            attempt = Game.instance.tryAttack(sock.user, msg.patient, msg.amount);
        } else if (msg.type == "give") {
            if (!msg.patient || typeof msg.patient != "string") {
                return writeError(sock, "ws message must include patient - username");
            }
            if (!msg.amount || typeof msg.amount != "number" || Math.floor(msg.amount) != msg.amount) {
                return writeError(sock, "ws message must include amount - whole number");
            }
            attempt = Game.instance.tryGive(sock.user, msg.patient, msg.amount);
        } else if (msg.type == "upgrade") {
            if (!msg.amount || typeof msg.amount != "number" || Math.floor(msg.amount) != msg.amount) {
                return writeError(sock, "ws message must include amount - whole number");
            }
            attempt = Game.instance.tryUpgrade(sock.user, msg.amount);
        } else if (msg.type == "vote") {
            if (!Object.hasOwn(msg, "patient") || (typeof msg.patient != "string" && msg.patient !== null)) {
                return writeError(sock, "ws message must include patient - username or null");
            }
            attempt = Game.instance.tryVote(sock.user, msg.patient);
        } else {
            return writeError(sock, `no such action: ${msg.type}`);
        }

        if (attempt) {
            if (attempt.success) {
                saveDB();
                if (msg.type == "vote") {
                    return sock.send(JSON.stringify({
                        type: "updates",
                        updates: attempt.result
                    }));
                }
                broadcastGameUpdates(attempt.result);
                if (Game.instance.gameOver) {
                    db.status = "post-game";
                    db.registrationTickets = [];
                    saveDB();
                    broadcast({ type: "winner" });
                }
                return;
            } else {
                return writeError(sock, attempt.result);
            }
        }
    });
    sock.on("close", () => {
        if (sock.user) {
            userSocks.get(sock.user)?.delete(sock.uuid);
            if (userSocks.get(sock.user)?.size === 0) {
                userSocks.delete(sock.user);
            }
        }
        if (sock.sessionId) {
            sessionSocks.get(sock.sessionId)?.delete(sock.uuid);
            if (sessionSocks.get(sock.sessionId)?.size === 0) {
                sessionSocks.delete(sock.sessionId);
            }
        }
        socks.delete(sock.uuid);
    });
}