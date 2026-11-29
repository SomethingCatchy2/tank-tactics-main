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
if(!process.env.ADMIN_PASSWORD){ process.env.ADMIN_PASSWORD = "password"; }
const AP_GIVE_TIME = process.env.AP_GIVE_TIME || "19:00";
const AP_TIME_ZONE = process.env.AP_TIME_ZONE || "America/Denver";
validateApSchedule(AP_GIVE_TIME, AP_TIME_ZONE);

initDB();

const httpListener = async (req, res) => {
    req.body = await new Promise((resolve, reject) => {
        let requestBody = [];
        req.on("data", chunk => requestBody.push(chunk) );
        req.on("end", ()=>{
            resolve(Buffer.concat(requestBody).toString());
        });
    });
    let parsed = url.parse(req.url);
    let pathname = parsed.pathname;
    if (pathname == "/") {
        pathname = "/index.html";
    }
    if (pathname.startsWith("/api")) {
        return api_endpoint(parsed, req, res);
    }
    return public_endpoint(parsed, req, res);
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

let webSocketServer = new ws.WebSocketServer({
    server: webServer,
    path: "/api/ws"
});
webSocketServer.on("connection", ws_handler);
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

if (db.status == "in-game") {
    beginApGivingInterval();
}