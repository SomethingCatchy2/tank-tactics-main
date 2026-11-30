import * as ws from "ws";
import * as https from "http";
import * as crypto from "crypto";
import Game, { filterUpdatesForPlayer } from "./game.js";
import { Coord } from "../lib/coord.js";
import { saveDB } from "./db.js";
import { getSessionUser, parseCookies } from "./cookies.js";

const genUuid = () => crypto.randomUUID();

let socks = {};
let userSocks = {};

/**
 * @param {ws.WebSocket} sock
 * @param {string} err 
 */
function writeError(sock, err) {
    if (sock.readyState !== ws.WebSocket.OPEN) { return; }
    sock.send(JSON.stringify({
        type: "error",
        msg: err.toString()
    }));
}

function broadcast(msg) {
    const stringified = JSON.stringify(msg);
    for (const id in socks) {
        if (socks[id].readyState === ws.WebSocket.OPEN) {
            socks[id].send(stringified);
        }
    }
}

function broadcastGameUpdates(updates) {
    for (const id in socks) {
        const sock = socks[id];
        if (sock.readyState !== ws.WebSocket.OPEN) { continue; }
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
    if (!userSocks[usr]) { return; }
    for (const id of userSocks[usr]) {
        if (socks[id]?.readyState === ws.WebSocket.OPEN) {
            socks[id].send(stringified);
        }
    }
}

export async function giveOutApAndBroadcastResults() {
    if (db.status != "in-game") { return true; }
    let { vote: voteAttempt, ap: apAttempt } = Game.instance.giveOutAP();
    db.lastGaveOutAP = Number(new Date());
    if(db.firstGaveOutAP == null){ db.firstGaveOutAP = db.lastGaveOutAP; }
    const savePromise = saveDB();
    broadcastGameUpdates(apAttempt.result);
    /// vote updates - only for the voters
    for(const ch of voteAttempt.result) {
        const sendObj = {
            type: "updates",
            updates: [ch]
        };
        sendToPlayer(sendObj, ch.player);
    }
    await savePromise;
}

/**
 * @param {ws.WebSocket} sock
 * @param {https.IncomingMessage} req
 * @returns {void}
 */
export function ws_handler(sock, req) {
    sock.uuid = genUuid();
    socks[sock.uuid] = sock;
    let cookies = parseCookies(req.headers.cookie);
    sock.user = getSessionUser(cookies);
    if (sock.user) {
        if (!userSocks[sock.user]) { userSocks[sock.user] = new Set(); }
        userSocks[sock.user].add(sock.uuid);
    }

    sock.send(JSON.stringify({
        type: "gameState",
        state: Game.instance.serialiseForClient(sock.user)
    }));
    sock.on("error", error => console.error("WebSocket connection error", error));
    sock.on("message", rawMsg => {
        let msg;
        try {
            msg = JSON.parse(rawMsg.toString());
        } catch {
            return writeError(sock, "Invalid WebSocket message.");
        }
        if (!msg || typeof msg != "object" || Array.isArray(msg)) {
            return writeError(sock, "WebSocket message must be an object.");
        }
        if (!sock.user) { return writeError(sock, "Spectators can't perform game actions."); }
        if (getSessionUser(parseCookies(req.headers.cookie)) != sock.user) {
            writeError(sock, "Your session has expired. Please reconnect.");
            return sock.close(1008, "Session expired");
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
                if (msg.type == "vote") {
                    const savePromise = saveDB();
                    sock.send(JSON.stringify({
                        type: "updates",
                        updates: attempt.result
                    }));
                    return savePromise.catch(error => {
                        console.error("Failed to persist vote", error);
                        writeError(sock, "Vote changed in memory but could not be saved.");
                    });
                }
                if (Game.instance.gameOver) {
                    db.status = "post-game";
                }
                const savePromise = saveDB();
                broadcastGameUpdates(attempt.result);
                if (Game.instance.gameOver) {
                    return savePromise.then(() => broadcast({ type: "winner" })).catch(error => {
                        console.error("Failed to persist game action", error);
                        writeError(sock, "Action changed in memory but could not be saved.");
                    });
                }
                return savePromise.catch(error => {
                    console.error("Failed to persist game action", error);
                    writeError(sock, "Action changed in memory but could not be saved.");
                });
            } else {
                return writeError(sock, attempt.result);
            }
        }
    });
    sock.on("close", () => {
        if (sock.user) {
            userSocks[sock.user].delete(sock.uuid);
        }
        delete socks[sock.uuid];
    });
}