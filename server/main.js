import * as fs from "fs";
import * as https from "https";
import * as http from "http";
import * as url from "url";
import * as path from "path";
import * as ws from "ws";
import { initDB, saveDB, clearInvalidSessions } from "./db.js";
import Game from "./game.js";
import public_endpoint from "./public_endpoint.js";
import api_endpoint from "./api.js";
import { ws_handler, giveOutApAndBroadcastResults } from "./ws.js"
import { list_ws_handler } from "./list_ws.js";
import dotEnv from "dotenv";
import { getMostRecentApGrantAt, getNextApGrantAt, validateApSchedule } from "./ap_schedule.js";
import { getAdminPasswordConfig, getPublicOrigin, isAllowedOrigin, validateProductionTransport } from "./security.js";
import { MAX_PROFILE_IMAGE_REQUEST_BYTES } from "./profile_image.js";

const envPath = path.resolve(".env");
if (fs.existsSync(envPath)) {
    const envStat = fs.lstatSync(envPath);
    if (envStat.isSymbolicLink() || !envStat.isFile()) {
        throw new Error(".env must be a regular, non-symlink file.");
    }
    fs.chmodSync(envPath, 0o600);
}
dotEnv.config();
getAdminPasswordConfig();
const PORT = Number(process.env.PORT || 8080);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
    throw new Error("PORT must be an integer from 1 through 65535.");
}
getPublicOrigin();
validateProductionTransport();
const AP_GIVE_TIME = process.env.AP_GIVE_TIME || "19:00";
const AP_TIME_ZONE = process.env.AP_TIME_ZONE || "America/Denver";
validateApSchedule(AP_GIVE_TIME, AP_TIME_ZONE);

initDB();

const MAX_REQUEST_BODY_BYTES = 16 * 1024;
const MAX_WEBSOCKET_PAYLOAD_BYTES = 64 * 1024;
const httpListener = async (req, res) => {
    try {
        const parsed = url.parse(req.url);
        const bodyLimit = ["/api/profile-image", "/api/admin/profile-image"].includes(parsed.pathname)
            ? MAX_PROFILE_IMAGE_REQUEST_BYTES
            : MAX_REQUEST_BODY_BYTES;
        const chunks = [];
        let bodyBytes = 0;
        let tooLarge = false;
        for await (const chunk of req) {
            bodyBytes += chunk.length;
            if (bodyBytes > bodyLimit) {
                tooLarge = true;
                chunks.length = 0;
            } else if (!tooLarge) {
                chunks.push(chunk);
            }
        }
        if (tooLarge) {
            res.writeHead(413, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("Request body is too large.");
            return;
        }
        req.body = Buffer.concat(chunks).toString("utf8");
        const pathname = parsed.pathname || "/";
        if (pathname.startsWith("/api/")) {
            await api_endpoint(parsed, req, res);
            return;
        }
        public_endpoint(parsed, req, res);
    } catch (error) {
        console.error("Request handling failed:", error.message);
        if (!res.headersSent) {
            res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("Request could not be processed.");
        } else {
            res.destroy();
        }
    }
};
let webServer;
function serverCreatedCallback(){
    console.log(`listening on ${JSON.stringify(webServer.address())}`);
}
const requestHandler = (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (process.env.NODE_ENV === "production") {
        res.setHeader("Strict-Transport-Security", "max-age=31536000");
    }
    httpListener(req, res);
};
if(process.env.USE_HTTPS == "true"){
    if (!process.env.KEY_PATH || !process.env.CRT_PATH) {
        throw new Error("KEY_PATH and CRT_PATH are required when USE_HTTPS=true.");
    }
    webServer = https.createServer({
        key: fs.readFileSync(process.env.KEY_PATH),
        cert: fs.readFileSync(process.env.CRT_PATH),
    }, requestHandler).listen(PORT, process.env.HOST || "127.0.0.1", serverCreatedCallback);
}else{
    webServer = http.createServer(requestHandler)
        .listen(PORT, process.env.HOST || "127.0.0.1", serverCreatedCallback);
}

const webSocketServer = new ws.WebSocketServer({
    noServer: true,
    path: "/api/ws",
    maxPayload: MAX_WEBSOCKET_PAYLOAD_BYTES,
    perMessageDeflate: false
});
webSocketServer.on("connection", ws_handler);
const listWebSocketServer = new ws.WebSocketServer({
    noServer: true,
    path: "/api/list-ws",
    maxPayload: MAX_WEBSOCKET_PAYLOAD_BYTES,
    perMessageDeflate: false
});
listWebSocketServer.on("connection", list_ws_handler);
webServer.on("upgrade", (req, socket, head) => {
    const index = req.url.indexOf("?");
    const pathname = index === -1 ? req.url : req.url.slice(0, index);
    const socketServer = pathname === webSocketServer.options.path
        ? webSocketServer
        : pathname === listWebSocketServer.options.path
            ? listWebSocketServer
            : null;
    if (!socketServer || socketServer.clients.size >= 500 ||
        !isAllowedOrigin(req.headers.origin) ||
        (socketServer === webSocketServer && db.status === "registration")) {
        socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
    }
    socketServer.handleUpgrade(req, socket, head, client => {
        socketServer.emit("connection", client, req);
    });
});
webServer.requestTimeout = 30_000;
webServer.headersTimeout = 35_000;
webServer.maxConnections = 1000;

// main
if (db.status != "registration") {
    if (db.gameState == null) {
        Game.instance = new Game(Object.keys(db.accounts));
        saveDB();
    } else {
        Game.instance = Game.deserialise(db.gameState);
    }
}

setInterval(saveDB, 2 * 60 * 1000);
setInterval(clearInvalidSessions, 2 * 60 * 1000);

let apGivingTimeout = null;
function scheduleNextApGrant() {
    if (db.status != "in-game") { return; }
    const nextGrantAt = getNextApGrantAt(Date.now(), AP_GIVE_TIME, AP_TIME_ZONE);
    apGivingTimeout = setTimeout(() => {
        if (db.status != "in-game") { return; }
        giveOutApAndBroadcastResults();
        scheduleNextApGrant();
    }, Math.max(0, nextGrantAt - Date.now()));
}

export function getNextApGrantSchedule() {
    const serverTime = Date.now();
    return {
        nextApAt: getNextApGrantAt(serverTime, AP_GIVE_TIME, AP_TIME_ZONE),
        serverTime
    };
}

export function beginApGivingInterval() {
    if (apGivingTimeout != null) {
        clearTimeout(apGivingTimeout);
        apGivingTimeout = null;
    }
    if (db.status != "in-game") { return; }

    const now = Date.now();
    if (db.lastGaveOutAP != null &&
        getMostRecentApGrantAt(now, AP_GIVE_TIME, AP_TIME_ZONE) > Number(db.lastGaveOutAP)) {
        // On restart, give at most one missed daily grant rather than accumulating downtime.
        giveOutApAndBroadcastResults();
    }
    scheduleNextApGrant();
}

export function stopApGivingInterval() {
    if (apGivingTimeout != null) {
        clearTimeout(apGivingTimeout);
        apGivingTimeout = null;
    }
}

if (db.status == "in-game") {
    beginApGivingInterval();
}