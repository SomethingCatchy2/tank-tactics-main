import * as ws from "ws";
import { getValidSession, parseCookies } from "./cookies.js";
import { allowRateLimit } from "./rate_limit.js";

const listSockets = new Set();

export function broadcastPlayerListRefresh() {
    const message = JSON.stringify({ type: "playersChanged" });
    for (const socket of listSockets) {
        const session = socket.sessionId ? getValidSession(socket.sessionId) : null;
        if (socket.sessionId && !session) {
            socket.close(4001, "Session expired");
        } else if (socket.readyState === ws.WebSocket.OPEN) {
            socket.send(message);
        }
    }
}

function sendError(socket, message) {
    if (socket.readyState === ws.WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "error", message }));
    }
}

function sendToPlayer(message, playerName) {
    const serialized = JSON.stringify(message);
    for (const socket of listSockets) {
        const session = socket.sessionId ? getValidSession(socket.sessionId) : null;
        if (socket.sessionId && !session) {
            socket.close(4001, "Session expired");
        } else if (session?.uname === playerName && socket.readyState === ws.WebSocket.OPEN) {
            socket.send(serialized);
        }
    }
}

export function list_ws_handler(socket, req) {
    const session = getValidSession(parseCookies(req.headers.cookie).session);
    socket.sessionId = session?.sessionId ?? null;
    listSockets.add(socket);

    socket.on("message", rawMessage => {
        if (!socket.sessionId) {
            return sendError(socket, "Sign in to throw confetti.");
        }
        const currentSession = getValidSession(socket.sessionId);
        if (!currentSession) {
            socket.close(4001, "Session expired");
            return;
        }
        let message;
        try {
            message = JSON.parse(rawMessage.toString("utf8"));
        } catch {
            return sendError(socket, "Invalid JSON message.");
        }
        if (!message || typeof message !== "object" || Array.isArray(message) ||
            message.type !== "confetti") {
            return sendError(socket, "That player-list action is not supported.");
        }
        if (typeof message.target !== "string" || !Object.hasOwn(db.accounts, message.target)) {
            return sendError(socket, "Choose a registered player to receive the confetti.");
        }
        if (message.target !== currentSession.uname &&
            !allowConfettiForOthers(currentSession.uname)) {
            return sendError(socket, "Wait a moment before sending more confetti to other players.");
        }
        sendToPlayer({ type: "confetti" }, message.target);
    });

    socket.on("close", () => listSockets.delete(socket));
}

function allowConfettiForOthers(player) {
    return allowRateLimit(`confetti:${player}`, 1, 1_000);
}
