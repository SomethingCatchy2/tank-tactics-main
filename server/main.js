import * as fs from "fs";
import * as https from "https";
import * as http from "http";
import * as url from "url";
import * as path from "path";
import * as ws from "ws";
import { initDB, saveDB, clearInvalidSessions } from "./db.js";
import Game from "./game.js";
import { Coord } from "../lib/coord.js"
import Grid from "../lib/grid.js"
import public_endpoint from "./public_endpoint.js";
import api_endpoint from "./api.js";
import { ws_handler, giveOutApAndBroadcastResults } from "./ws.js"
import dotEnv from "dotenv";
import { getMostRecentApGrantAt, getNextApGrantAt, validateApSchedule } from "./ap_schedule.js";
dotEnv.config();
if (!process.env.ADMIN_PASSWORD) {
    if (process.env.NODE_ENV == "production") {
        throw new Error("ADMIN_PASSWORD must be set in production.");
    }
    process.env.ADMIN_PASSWORD = "password";
    console.warn("ADMIN_PASSWORD is unset; using the development default.");
}
const AP_GIVE_TIME = process.env.AP_GIVE_TIME || "19:00";
const AP_TIME_ZONE = process.env.AP_TIME_ZONE || "America/Denver";
validateApSchedule(AP_GIVE_TIME, AP_TIME_ZONE);

initDB();

class PayloadTooLargeError extends Error {}

function readRequestBody(req, maxBytes) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let length = 0;
        let settled = false;

        const onData = chunk => {
            length += chunk.length;
            if (length > maxBytes) {
                settled = true;
                chunks.length = 0;
                req.removeListener("data", onData);
                req.resume();
                reject(new PayloadTooLargeError("Request body is too large."));
                return;
            }
            chunks.push(chunk);
        };

        req.on("data", onData);
        req.once("end", () => {
            if (!settled) {
                settled = true;
                resolve(Buffer.concat(chunks).toString("utf8"));
            }
        });
        req.once("error", error => {
            if (!settled) {
                settled = true;
                reject(error);
            }
        });
        req.once("aborted", () => {
            if (!settled) {
                settled = true;
                reject(new Error("Request was aborted."));
            }
        });
    });
}

const httpListener = async (req, res) => {
    const parsed = url.parse(req.url || "/");
    req.body = "";
    if (["/api/evalJS", "/api/register", "/api/login"].includes(parsed.pathname) &&
        req.method == "POST") {
        try {
            req.body = await readRequestBody(req, parsed.pathname == "/api/evalJS" ? 64 * 1024 : 8 * 1024);
        } catch (error) {
            if (req.aborted) { return; }
            if (error instanceof PayloadTooLargeError) {
                res.writeHead(413, { "Connection": "close" });
                return res.end(error.message);
            }
            console.error("Failed to read request body", error);
            res.writeHead(400);
            return res.end("Could not read request body.");
        }
    } else {
        req.resume();
    }

    try {
        if (parsed.pathname == "/") {
            parsed.pathname = "/index.html";
        }
        if (parsed.pathname?.startsWith("/api")) {
            return await api_endpoint(parsed, req, res);
        }
        return public_endpoint(parsed, req, res);
    } catch (error) {
        console.error("Request handler failed", error);
        if (!res.headersSent) {
            res.writeHead(500);
        }
        if (!res.writableEnded) {
            res.end("Internal server error.");
        }
    }
};
let webServer;
function serverCreatedCallback(){
    console.log(`listening on ${JSON.stringify(webServer.address())}`);
}
if(process.env.USE_HTTPS == "true"){
    webServer = https.createServer({
        key: fs.readFileSync(process.env.KEY_PATH),
        cert: fs.readFileSync(process.env.CRT_PATH),
    }, httpListener).listen(process.env.PORT, serverCreatedCallback);
}else{
    webServer = http.createServer(httpListener).listen(process.env.PORT || 8080, serverCreatedCallback);
}
webServer.requestTimeout = 30_000;
webServer.headersTimeout = 15_000;
webServer.keepAliveTimeout = 5_000;

let webSocketServer = new ws.WebSocketServer({
    server: webServer,
    path: "/api/ws",
    maxPayload: 16 * 1024
});
webSocketServer.on("connection", (socket, req) => {
    socket.isAlive = true;
    socket.on("pong", () => { socket.isAlive = true; });
    ws_handler(socket, req);
});
const websocketHeartbeat = setInterval(() => {
    for (const socket of webSocketServer.clients) {
        if (socket.isAlive === false) {
            socket.terminate();
            continue;
        }
        socket.isAlive = false;
        socket.ping();
    }
}, 30_000);
websocketHeartbeat.unref();
webSocketServer.on("close", () => clearInterval(websocketHeartbeat));
webSocketServer.shouldHandle = function (req) {
    if (db.status == "registration") { return false; }

    /// from default shouldHandle function
    if (this.options.path) {
        const index = req.url.indexOf('?');
        const pathname = index !== -1 ? req.url.slice(0, index) : req.url;

        if (pathname !== this.options.path) return false;
    }

    return true;
}

// main
if (db.status != "registration") {
    if (db.gameState == null) {
        Game.instance = new Game(Object.keys(db.accounts));
        saveDB().catch(error => console.error("Initial game save failed", error));
    } else {
        Game.instance = Game.deserialise(db.gameState);
    }
}

setInterval(() => {
    saveDB().catch(error => console.error("Periodic database save failed", error));
}, 2 * 60 * 1000);
setInterval(() => {
    clearInvalidSessions().catch(error => console.error("Session cleanup failed", error));
}, 2 * 60 * 1000);

let apGivingTimeout = null;
function scheduleNextApGrant() {
    if (db.status != "in-game") { return; }
    const nextGrantAt = getNextApGrantAt(Date.now(), AP_GIVE_TIME, AP_TIME_ZONE);
    apGivingTimeout = setTimeout(async () => {
        if (db.status != "in-game") { return; }
        try {
            await giveOutApAndBroadcastResults();
        } catch (error) {
            console.error("Scheduled AP grant failed", error);
        }
        scheduleNextApGrant();
    }, Math.max(0, nextGrantAt - Date.now()));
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
        giveOutApAndBroadcastResults().catch(error => console.error("Missed AP grant failed", error));
    }
    scheduleNextApGrant();
}

if (db.status == "in-game") {
    beginApGivingInterval();
}