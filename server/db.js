import * as fs from "node:fs";
import * as crypto from "node:crypto";
import Game from "./game.js";
import { createEmptyChatData, normalizeChatData } from "./chat_data.js";
import { getDataDirectory, getDataPath } from "./data_paths.js";

function ensurePrivateDirectory() {
    const dataDirectory = getDataDirectory();
    fs.mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
    if (fs.lstatSync(dataDirectory).isSymbolicLink()) {
        throw new Error("DATA_DIR must not be a symbolic link.");
    }
    if (process.env.DATA_DIR) {
        fs.chmodSync(dataDirectory, 0o700);
    }
}

function ensurePrivateRegularFile(filename) {
    const filePath = getDataPath(filename);
    if (!fs.existsSync(filePath)) {
        return filePath;
    }
    const stat = fs.lstatSync(filePath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error(`${filename} must be a regular, non-symlink file.`);
    }
    fs.chmodSync(filePath, 0o600);
    return filePath;
}

export function initDB() {
    ensurePrivateDirectory();
    const dbPath = ensurePrivateRegularFile("db.json");
    ensurePrivateRegularFile("log.txt");
    if (!fs.existsSync(dbPath)) {
        const initialDb = {
            status: "registration", // "registration", "in-game", "post-game"
            accounts: {},
            sessions: {}, /// stored in cookies
            gameState: null,
            lastGaveOutAP: null,
            firstGaveOutAP: null,
            chat: createEmptyChatData()
        };
        writeAtomically(dbPath, JSON.stringify(initialDb));
    }
    try {
        global.db = JSON.parse(fs.readFileSync(dbPath, "utf8"));
    } catch (error) {
        throw new Error(`Could not read ${dbPath} as valid JSON. Preserve the file and restore a backup.`, {
            cause: error
        });
    }
    const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
    if (!isRecord(db) || !isRecord(db.accounts) || !isRecord(db.sessions) ||
        !["registration", "in-game", "post-game"].includes(db.status)) {
        throw new Error(`${dbPath} is missing required database fields.`);
    }
    db.chat = normalizeChatData(db.chat);
}

function writeAtomically(filePath, contents) {
    const tempPath = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    let fd;
    try {
        fd = fs.openSync(tempPath, "wx", 0o600);
        fs.writeFileSync(fd, contents, "utf8");
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = undefined;
        fs.renameSync(tempPath, filePath);
        const directoryFd = fs.openSync(getDataDirectory(), "r");
        try {
            fs.fsyncSync(directoryFd);
        } finally {
            fs.closeSync(directoryFd);
        }
    } finally {
        if (fd !== undefined) {
            fs.closeSync(fd);
        }
        if (fs.existsSync(tempPath)) {
            fs.unlinkSync(tempPath);
        }
    }
}

export function saveDB() {
    if(Game.instance != null){
        db.gameState = Game.instance.serialise();
    }
    ensurePrivateDirectory();
    const dbPath = ensurePrivateRegularFile("db.json");
    writeAtomically(dbPath, JSON.stringify(db));
}

export function backupDB() {
    ensurePrivateDirectory();
    const sourcePath = ensurePrivateRegularFile("db.json");
    const backupPath = ensurePrivateRegularFile("db.json.backup");
    writeAtomically(backupPath, fs.readFileSync(sourcePath));
}

export function clearInvalidSessions() {
    if (!db || !db.sessions) {
        return;
    }
    let now = Number(new Date());
    let deletedSession = false;
    for (let sessId in db.sessions) {
        if (db.sessions[sessId].expires <= now ||
            !Object.hasOwn(db.accounts, db.sessions[sessId].uname)) {
            delete db.sessions[sessId];
            deletedSession = true;
        }
    }
    if (deletedSession) {
        saveDB();
    }
}