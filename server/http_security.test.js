import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import WebSocket from "ws";

async function getFreePort() {
    const server = createServer();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    return port;
}

async function waitForServer(child, url) {
    let output = "";
    child.stdout.on("data", chunk => output += chunk);
    child.stderr.on("data", chunk => output += chunk);
    for (let attempt = 0; attempt < 50; attempt++) {
        if (child.exitCode !== null) {
            throw new Error(`Server exited during startup: ${output}`);
        }
        try {
            const response = await fetch(url);
            if (response.ok) {
                return output;
            }
        } catch {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
    }
    throw new Error(`Server did not become ready: ${output}`);
}

function openSocket(url, origin, cookie) {
    return new Promise((resolve, reject) => {
        const socket = new WebSocket(url, {
            headers: { Origin: origin, Cookie: cookie }
        });
        socket.once("open", () => resolve(socket));
        socket.once("error", reject);
    });
}

test("HTTP auth, admin start, cookie, origin, eval removal, and socket revocation", async () => {
    const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "tank-tactics-http-"));
    const port = await getFreePort();
    const origin = `http://127.0.0.1:${port}`;
    const adminPassword = "P9$v2hQ7!xLm4rT8@cN6#bK3zW5&fJ1s";
    const child = spawn(process.execPath, ["server/main.js"], {
        cwd: process.cwd(),
        env: {
            ...process.env,
            NODE_ENV: "test",
            HOST: "127.0.0.1",
            PORT: String(port),
            DATA_DIR: dataDirectory,
            PUBLIC_ORIGIN: origin,
            COOKIE_SECURE: "true",
            ADMIN_PASSWORD: adminPassword
        },
        stdio: ["ignore", "pipe", "pipe"]
    });

    try {
        await waitForServer(child, `${origin}/api/getGameState`);
        assert.equal((await fetch(`${origin}/api/nextApGrant`)).status, 409);
        const register = (uname, passwd, requestOrigin = origin) => fetch(`${origin}/api/register`, {
            method: "POST",
            headers: {
                Origin: requestOrigin,
                "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({ uname, passwd })
        });
        const firstPassword = "correct horse battery staple";
        const firstRegistration = await register("alice", firstPassword);
        assert.equal(firstRegistration.status, 204);
        const firstCookieHeader = firstRegistration.headers.get("set-cookie");
        assert.match(firstCookieHeader, /;\s*Secure/i);
        assert.match(firstCookieHeader, /;\s*HttpOnly/i);
        assert.match(firstCookieHeader, /;\s*SameSite=Strict/i);
        const firstCookie = firstCookieHeader.split(";")[0];

        assert.equal((await register("bobby", "another correct horse battery")).status, 204);
        const namedPlayerPassword = "a strong password for the named player";
        assert.equal((await register("Avery  O'Neil", namedPlayerPassword)).status, 204);
        assert.equal((await register(" Avery O'Neil ", namedPlayerPassword)).status, 400);
        assert.equal((await register("M".repeat(100), "a strong password for the long name")).status, 204);
        assert.equal((await register("M".repeat(101), "a strong password for the long name")).status, 400);
        const namedPlayerLogin = await fetch(`${origin}/api/login`, {
            method: "POST",
            headers: {
                Origin: origin,
                "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({ uname: " Avery   O'Neil ", passwd: namedPlayerPassword })
        });
        assert.equal(namedPlayerLogin.status, 204);
        const queryCredentials = await fetch(`${origin}/api/login?uname=alice&passwd=${encodeURIComponent(firstPassword)}`, {
            method: "POST",
            headers: { Origin: origin }
        });
        assert.equal(queryCredentials.status, 400);

        const login = await fetch(`${origin}/api/login`, {
            method: "POST",
            headers: {
                Origin: origin,
                "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({ uname: "alice", passwd: firstPassword })
        });
        assert.equal(login.status, 204);

        const loginAttempt = (uname, passwd) => fetch(`${origin}/api/login`, {
            method: "POST",
            headers: {
                Origin: origin,
                "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({ uname, passwd })
        });
        for (let attempt = 0; attempt < 19; attempt++) {
            assert.equal((await loginAttempt("alice", "wrong password")).status, 401);
        }
        assert.equal((await loginAttempt("alice", "wrong password")).status, 429);
        assert.equal((await loginAttempt("bobby", "another correct horse battery")).status, 204);

        assert.equal((await fetch(`${origin}/api/startGame?password=${encodeURIComponent(adminPassword)}`)).status, 404);
        assert.equal((await fetch(`${origin}/api/evalJS`, { method: "POST" })).status, 404);
        assert.equal((await fetch(`${origin}/log`)).status, 404);
        assert.equal((await register("carol", "strong password for carol",
            "https://attacker.example.test")).status, 403);
        for (let attempt = 0; attempt < 6; attempt++) {
            assert.equal((await register("alice", "another sufficiently long password")).status, 400);
        }
        assert.equal((await register("alice", "another sufficiently long password")).status, 429);

        const adminLogin = await fetch(`${origin}/api/admin/login`, {
            method: "POST",
            headers: {
                Origin: origin,
                "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({ password: adminPassword })
        });
        assert.equal(adminLogin.status, 200);
        const adminCookie = adminLogin.headers.get("set-cookie").split(";")[0];
        const start = await fetch(`${origin}/api/admin/start`, {
            method: "POST",
            headers: { Origin: origin, Cookie: adminCookie }
        });
        assert.equal(start.status, 201);

        const nextApResponse = await fetch(`${origin}/api/nextApGrant`);
        assert.equal(nextApResponse.status, 200);
        const { nextApAt, serverTime } = await nextApResponse.json();
        assert.ok(nextApAt > serverTime);
        assert.ok(nextApAt - serverTime <= 24 * 60 * 60 * 1000);

        await assert.rejects(openSocket(`${origin.replace("http", "ws")}/api/ws`,
            "https://attacker.example.test", firstCookie));
        const socket = await openSocket(`${origin.replace("http", "ws")}/api/ws`, origin, firstCookie);
        const socketError = new Promise(resolve => {
            socket.on("message", raw => {
                const message = JSON.parse(raw.toString());
                if (message.type === "error") {
                    resolve(message);
                }
            });
        });
        socket.send("{");
        assert.equal((await socketError).msg, "Invalid JSON message.");

        const socketClosed = once(socket, "close");
        const logout = await fetch(`${origin}/api/logout`, {
            method: "DELETE",
            headers: { Origin: origin, Cookie: firstCookie }
        });
        assert.equal(logout.status, 200);
        const [closeCode] = await socketClosed;
        assert.equal(closeCode, 4001);

        const savedDb = JSON.parse(fs.readFileSync(path.join(dataDirectory, "db.json"), "utf8"));
        assert.equal(savedDb.accounts.alice.passwordAlgorithm, "scrypt");
        assert.equal(savedDb.sessions[firstCookie.slice("session=".length)], undefined);
        assert.equal(fs.statSync(path.join(dataDirectory, "db.json")).mode & 0o777, 0o600);
    } finally {
        if (child.exitCode === null) {
            child.kill("SIGTERM");
            await new Promise(resolve => {
                const timeout = setTimeout(resolve, 3000);
                child.once("exit", () => {
                    clearTimeout(timeout);
                    resolve();
                });
            });
        }
        fs.rmSync(dataDirectory, { recursive: true, force: true });
    }
});

test("server startup fails when the administrator password is weak", async () => {
    const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "tank-tactics-weak-admin-"));
    const child = spawn(process.execPath, ["server/main.js"], {
        cwd: process.cwd(),
        env: {
            ...process.env,
            NODE_ENV: "test",
            HOST: "127.0.0.1",
            PORT: "0",
            DATA_DIR: dataDirectory,
            ADMIN_PASSWORD: "password"
        },
        stdio: ["ignore", "ignore", "pipe"]
    });
    let stderr = "";
    child.stderr.on("data", chunk => stderr += chunk);
    try {
        const [code] = await once(child, "exit");
        assert.notEqual(code, 0);
        assert.match(stderr, /ADMIN_PASSWORD must be a unique secret/);
    } finally {
        if (child.exitCode === null) {
            child.kill("SIGTERM");
            await once(child, "exit");
        }
        fs.rmSync(dataDirectory, { recursive: true, force: true });
    }
});
