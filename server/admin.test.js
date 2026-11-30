import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";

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
        if (child.exitCode !== null) throw new Error(`Server exited during startup: ${output}`);
        try {
            const response = await fetch(url);
            if (response.ok) return;
        } catch {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
    }
    throw new Error(`Server did not become ready: ${output}`);
}

test("admin control panel requires a session and safely manages game state", async () => {
    const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "tank-tactics-admin-"));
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
        const page = await fetch(`${origin}/admin`);
        assert.equal(page.status, 200);
        assert.match(await page.text(), /Administrator controls/);

        const adminRequest = (endpoint, values, cookie, requestOrigin = origin) => fetch(
            `${origin}/api/admin/${endpoint}`,
            {
                method: values === undefined ? "GET" : "POST",
                headers: {
                    ...(requestOrigin ? { Origin: requestOrigin } : {}),
                    ...(cookie ? { Cookie: cookie } : {}),
                    ...(values === undefined ? {} : { "Content-Type": "application/x-www-form-urlencoded" })
                },
                ...(values === undefined ? {} : { body: new URLSearchParams(values) })
            }
        );
        const readJson = async response => ({ response, body: await response.json() });

        assert.equal((await adminRequest("state")).status, 401);
        assert.equal((await adminRequest("start", {})).status, 401);
        assert.equal((await adminRequest("login", { password: adminPassword }, null, null)).status, 403);

        const rejectedLogin = await adminRequest("login", { password: "wrong password" });
        assert.equal(rejectedLogin.status, 401);
        const login = await adminRequest("login", { password: adminPassword });
        assert.equal(login.status, 200);
        const cookieHeader = login.headers.get("set-cookie");
        assert.match(cookieHeader, /;\s*Secure/i);
        assert.match(cookieHeader, /;\s*HttpOnly/i);
        assert.match(cookieHeader, /;\s*SameSite=Strict/i);
        assert.match(cookieHeader, /;\s*Path=\/api\/admin/i);
        const cookie = cookieHeader.split(";")[0];

        const register = (uname, passwd) => fetch(`${origin}/api/register`, {
            method: "POST",
            headers: {
                Origin: origin,
                "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({ uname, passwd })
        });
        assert.equal((await register("alice", "a sufficiently long password")).status, 204);
        assert.equal((await register("bobby", "another sufficiently long password")).status, 204);
        assert.equal((await register("carol", "one more sufficiently long password")).status, 204);
        assert.equal((await register("diana", "a fourth sufficiently long password")).status, 204);
        assert.equal((await adminRequest("remove-player", { player: "diana" }, cookie)).status, 200);

        let { body: state } = await readJson(await adminRequest("state", undefined, cookie));
        assert.equal(state.status, "registration");
        assert.equal(state.players.length, 3);
        assert.equal(state.players.some(player => player.name === "diana"), false);

        const start = await adminRequest("start", {}, cookie);
        assert.equal(start.status, 201);
        ({ body: state } = await readJson(await adminRequest("state", undefined, cookie)));
        assert.equal(state.status, "in-game");
        const alice = state.players.find(player => player.name === "alice");
        assert.ok(alice.pos);

        const grant = await adminRequest("ap", { player: "alice", amount: "5" }, cookie);
        assert.equal(grant.status, 200);
        ({ body: state } = await readJson(await adminRequest("state", undefined, cookie)));
        assert.equal(state.players.find(player => player.name === "alice").ap, 5);

        const occupied = new Set(state.players.filter(player => player.pos)
            .map(player => `${player.pos.r},${player.pos.c}`));
        const destination = Array.from({ length: state.dim * state.dim }, (_, index) =>
            `${Math.floor(index / state.dim)},${index % state.dim}`)
            .find(coord => !occupied.has(coord));
        const [row, column] = destination.split(",");
        assert.equal((await adminRequest("move", {
            player: "alice",
            row,
            column
        }, cookie)).status, 200);
        assert.equal((await adminRequest("move", {
            player: "alice",
            row: "-1",
            column: "0"
        }, cookie)).status, 400);

        assert.equal((await adminRequest("kill", { player: "alice" }, cookie)).status, 200);
        ({ body: state } = await readJson(await adminRequest("state", undefined, cookie)));
        assert.equal(state.status, "in-game");
        assert.equal(state.players.find(player => player.name === "alice").hp, 0);

        assert.equal((await adminRequest("kill", { player: "bobby" }, cookie)).status, 200);
        ({ body: state } = await readJson(await adminRequest("state", undefined, cookie)));
        assert.equal(state.status, "post-game");
        assert.equal(state.players.find(player => player.name === "carol").hp, 3);
        const publicList = await (await fetch(`${origin}/api/list_users`)).json();
        assert.equal(publicList.find(player => player.name === "carol").winner, true);
        assert.equal(publicList.find(player => player.name === "alice").winner, false);

        assert.equal((await adminRequest("reset", { confirmation: "no" }, cookie)).status, 400);
        const reset = await adminRequest("reset", { confirmation: "RESET" }, cookie);
        assert.equal(reset.status, 200);
        assert.match(reset.headers.get("set-cookie"), /Max-Age=0/);
        assert.equal((await adminRequest("state", undefined, cookie)).status, 401);

        const savedDb = JSON.parse(fs.readFileSync(path.join(dataDirectory, "db.json"), "utf8"));
        assert.equal(savedDb.status, "registration");
        assert.equal(Object.keys(savedDb.accounts).length, 0);
        const backupPath = path.join(dataDirectory, "db.json.backup");
        const backup = JSON.parse(fs.readFileSync(backupPath, "utf8"));
        assert.equal(backup.status, "post-game");
        assert.equal(Object.keys(backup.accounts).length, 3);
        assert.equal(fs.statSync(backupPath).mode & 0o777, 0o600);

        assert.equal((await register("david", "a sufficiently long password")).status, 204);
        assert.equal((await register("erica", "another sufficiently long password")).status, 204);
        const secondLogin = await adminRequest("login", { password: adminPassword });
        assert.equal(secondLogin.status, 200);
        const secondLoginCookie = secondLogin.headers.get("set-cookie").split(";")[0];
        assert.equal((await adminRequest("start", {}, secondLoginCookie)).status, 201);
        assert.equal((await adminRequest("end", {}, secondLoginCookie)).status, 200);
        ({ body: state } = await readJson(await adminRequest("state", undefined, secondLoginCookie)));
        assert.equal(state.status, "post-game");
        assert.equal(state.players.every(player => player.hp > 0), true);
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
