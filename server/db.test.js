import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import Game from "./game.js";
import { getDataPath } from "./data_paths.js";
import { initDB, saveDB } from "./db.js";

test("database creation and replacement are private and atomic", () => {
    const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "tank-tactics-db-"));
    const previousDirectory = process.env.DATA_DIR;
    process.env.DATA_DIR = dataDirectory;
    Game.instance = null;
    try {
        initDB();
        const dbPath = getDataPath("db.json");
        assert.equal(fs.statSync(dbPath).mode & 0o777, 0o600);
        db.accounts.alice = { uname: "alice" };
        saveDB();
        assert.deepEqual(JSON.parse(fs.readFileSync(dbPath, "utf8")).accounts, {
            alice: { uname: "alice" }
        });
        assert.deepEqual(fs.readdirSync(dataDirectory).sort(), ["db.json"]);
    } finally {
        if (previousDirectory === undefined) {
            delete process.env.DATA_DIR;
        } else {
            process.env.DATA_DIR = previousDirectory;
        }
        fs.rmSync(dataDirectory, { recursive: true, force: true });
    }
});

test("invalid existing database files are preserved for recovery", () => {
    const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "tank-tactics-invalid-db-"));
    const previousDirectory = process.env.DATA_DIR;
    process.env.DATA_DIR = dataDirectory;
    const dbPath = path.join(dataDirectory, "db.json");
    fs.writeFileSync(dbPath, "{broken", { mode: 0o600 });
    try {
        assert.throws(() => initDB(), /valid JSON/);
        assert.equal(fs.readFileSync(dbPath, "utf8"), "{broken");
    } finally {
        if (previousDirectory === undefined) {
            delete process.env.DATA_DIR;
        } else {
            process.env.DATA_DIR = previousDirectory;
        }
        fs.rmSync(dataDirectory, { recursive: true, force: true });
    }
});

test("existing chats are migrated to include main and jury rooms", () => {
    const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "tank-tactics-chat-migration-"));
    const previousDirectory = process.env.DATA_DIR;
    process.env.DATA_DIR = dataDirectory;
    const legacyDatabase = {
        status: "registration",
        accounts: {},
        sessions: {},
        gameState: null,
        lastGaveOutAP: null,
        firstGaveOutAP: null,
        chat: {
            conversations: {
                main: {
                    id: "main",
                    type: "main",
                    name: "Main chat",
                    members: [],
                    createdAt: 1,
                    updatedAt: 1
                }
            },
            messages: { main: [] },
            blocks: {},
            restrictions: {}
        }
    };
    fs.writeFileSync(path.join(dataDirectory, "db.json"), JSON.stringify(legacyDatabase), { mode: 0o600 });
    try {
        initDB();
        assert.equal(db.chat.conversations.main.id, "main");
        assert.deepEqual(db.chat.messages.main, []);
        assert.equal(db.chat.conversations.jury.id, "jury");
        assert.deepEqual(db.chat.messages.jury, []);
        assert.deepEqual(db.chat.blocks, {});
        assert.deepEqual(db.chat.restrictions, {});
    } finally {
        if (previousDirectory === undefined) {
            delete process.env.DATA_DIR;
        } else {
            process.env.DATA_DIR = previousDirectory;
        }
        fs.rmSync(dataDirectory, { recursive: true, force: true });
    }
});
