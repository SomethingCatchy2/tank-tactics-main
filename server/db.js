import * as fs from "fs";
import Game from "./game.js";
import { writeFileAtomically } from "./storage.js";

let saveQueue = Promise.resolve();

export function initDB() {
    if (!fs.existsSync("./db.json")) {
        fs.writeFileSync("./db.json", JSON.stringify({
            status: "registration", // "registration", "in-game", "post-game"
            accounts: {},
            sessions: {}, /// stored in cookies
            gameState: null,
            lastGaveOutAP: null,
            firstGaveOutAP: null
        }), { mode: 0o600 });
    }
    const loadedDB = JSON.parse(fs.readFileSync("./db.json", "utf8"));
    if (!loadedDB || typeof loadedDB != "object" || Array.isArray(loadedDB)) {
        throw new Error("db.json must contain a JSON object.");
    }
    if (!loadedDB.accounts || typeof loadedDB.accounts != "object" || Array.isArray(loadedDB.accounts) ||
        !loadedDB.sessions || typeof loadedDB.sessions != "object" || Array.isArray(loadedDB.sessions)) {
        throw new Error("db.json is missing valid accounts or sessions.");
    }
    if (!["registration", "in-game", "post-game"].includes(loadedDB.status)) {
        throw new Error("db.json has an invalid game status.");
    }
    loadedDB.gameState ??= null;
    loadedDB.lastGaveOutAP ??= null;
    loadedDB.firstGaveOutAP ??= null;
    global.db = loadedDB;
}
export function saveDB() {
    if (Game.instance != null) {
        db.gameState = Game.instance.serialise();
    }
    const snapshot = JSON.stringify(db);
    const nextSave = saveQueue
        .catch(error => {
            console.error("Previous database save failed; retrying with the latest snapshot", error);
        })
        .then(() => writeFileAtomically("./db.json", snapshot));
    saveQueue = nextSave;
    return nextSave;
}

export async function clearInvalidSessions() {
    let now = Number(new Date());
    let deletedSession = false;
    for (let sessId in db.sessions) {
        const session = db.sessions[sessId];
        if (!session || typeof session != "object" || typeof session.uname != "string" ||
            !Number.isFinite(session.expires) || session.expires <= now || !db.accounts[session.uname]) {
            delete db.sessions[sessId];
            deletedSession = true;
        }
    }
    if (deletedSession) {
        await saveDB();
    }
}