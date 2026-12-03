import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { deflateSync } from "node:zlib";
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

function validPngDataUrl() {
    function chunk(type, data) {
        const typeBuffer = Buffer.from(type);
        const contents = Buffer.concat([typeBuffer, data]);
        let crc = 0xffffffff;
        for (const byte of contents) {
            crc ^= byte;
            for (let bit = 0; bit < 8; bit++) {
                crc = (crc & 1) ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
            }
        }
        const header = Buffer.alloc(4);
        header.writeUInt32BE(data.length);
        const checksum = Buffer.alloc(4);
        checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
        return Buffer.concat([header, contents, checksum]);
    }

    const header = Buffer.alloc(13);
    header.writeUInt32BE(1, 0);
    header.writeUInt32BE(1, 4);
    header[8] = 8;
    header[9] = 6;
    const png = Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk("IHDR", header),
        chunk("IDAT", deflateSync(Buffer.from([0, 255, 0, 0, 255]))),
        chunk("IEND", Buffer.alloc(0))
    ]);
    return `data:image/png;base64,${png.toString("base64")}`;
}

async function openSocket(url, origin, cookie) {
    const socket = new WebSocket(url, {
        headers: {
            Origin: origin,
            ...(cookie ? { Cookie: cookie } : {})
        }
    });
    await once(socket, "open");
    return socket;
}

function waitForSocketMessages(socket, type, count = 1) {
    return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
            socket.off("message", onMessage);
            reject(new Error(`Timed out waiting for WebSocket message type "${type}".`));
        }, 3000);
        const messages = [];
        const onMessage = data => {
            const message = JSON.parse(data.toString());
            if (message.type !== type) return;
            messages.push(message);
            if (messages.length === count) {
                clearTimeout(timeout);
                socket.off("message", onMessage);
                resolve(messages);
            }
        };
        socket.on("message", onMessage);
    });
}

function expectNoSocketMessage(socket, type) {
    return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
            socket.off("message", onMessage);
            resolve();
        }, 100);
        const onMessage = data => {
            if (JSON.parse(data.toString()).type !== type) return;
            clearTimeout(timeout);
            socket.off("message", onMessage);
            reject(new Error(`Unexpected WebSocket message type "${type}".`));
        };
        socket.on("message", onMessage);
    });
}

async function assertTargetedConfetti(
    origin, senderCookie, targetName, targetCookie, attempts = 1, expectedErrors = 0,
    bystanderCookies = []
) {
    const url = `${origin.replace("http", "ws")}/api/list-ws`;
    const sender = await openSocket(url, origin, senderCookie);
    const recipient = await openSocket(url, origin, targetCookie);
    const bystanders = await Promise.all(bystanderCookies.map(cookie => openSocket(url, origin, cookie)));
    const recipientMessages = waitForSocketMessages(recipient, "confetti", attempts - expectedErrors);
    const senderMessages = expectedErrors
        ? waitForSocketMessages(sender, "error", expectedErrors)
        : expectNoSocketMessage(sender, "confetti");
    const bystanderMessages = bystanders.map(socket => expectNoSocketMessage(socket, "confetti"));
    try {
        for (let index = 0; index < attempts; index++) {
            sender.send(JSON.stringify({ type: "confetti", target: targetName }));
        }
        assert.equal((await recipientMessages).length, attempts - expectedErrors);
        if (expectedErrors) {
            assert.equal((await senderMessages).length, expectedErrors);
        } else {
            await senderMessages;
        }
        await Promise.all(bystanderMessages);
    } finally {
        sender.close();
        recipient.close();
        bystanders.forEach(socket => socket.close());
    }
}

async function assertSelfConfetti(origin, playerCookie, playerName, otherCookie, count = 8) {
    const url = `${origin.replace("http", "ws")}/api/list-ws`;
    const player = await openSocket(url, origin, playerCookie);
    const otherPlayer = await openSocket(url, origin, otherCookie);
    const playerMessages = waitForSocketMessages(player, "confetti", count);
    const otherMessages = expectNoSocketMessage(otherPlayer, "confetti");
    try {
        for (let index = 0; index < count; index++) {
            player.send(JSON.stringify({ type: "confetti", target: playerName }));
        }
        assert.equal((await playerMessages).length, count);
        await otherMessages;
    } finally {
        player.close();
        otherPlayer.close();
    }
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
        const adminJsonRequest = (endpoint, method, values, cookie) => fetch(
            `${origin}/api/admin/${endpoint}`,
            {
                method,
                headers: {
                    Origin: origin,
                    Cookie: cookie,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(values)
            }
        );
        const readJson = async response => ({ response, body: await response.json() });
        const loginPlayer = async (uname, passwd) => {
            const response = await fetch(`${origin}/api/login`, {
                method: "POST",
                headers: {
                    Origin: origin,
                    "Content-Type": "application/x-www-form-urlencoded"
                },
                body: new URLSearchParams({ uname, passwd })
            });
            assert.equal(response.status, 204);
            return response.headers.get("set-cookie").split(";")[0];
        };

        assert.equal((await adminRequest("state")).status, 401);
        assert.equal((await adminRequest("start", {})).status, 401);
        assert.equal((await adminRequest("populate-test-users", {})).status, 401);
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
        const dianaCookie = await loginPlayer("diana", "a fourth sufficiently long password");
        assert.equal((await adminRequest("remove-player", { player: "diana" }, cookie)).status, 200);
        assert.equal(await (await fetch(`${origin}/api/whoami`, {
            headers: { Cookie: dianaCookie }
        })).json(), null);
        const aliceCookie = await loginPlayer("alice", "a sufficiently long password");
        const bobbyCookie = await loginPlayer("bobby", "another sufficiently long password");
        const carolCookie = await loginPlayer("carol", "one more sufficiently long password");
        assert.equal((await adminRequest("rename-player", {
            player: "alice",
            newName: "Alice Hero"
        }, cookie)).status, 200);
        assert.equal((await adminRequest("rename-player", {
            player: "Alice Hero",
            newName: "bobby"
        }, cookie)).status, 409);
        assert.equal(await (await fetch(`${origin}/api/whoami`, {
            headers: { Cookie: aliceCookie }
        })).json(), "Alice Hero");

        const imageUpload = await adminJsonRequest("profile-image", "PUT", {
            player: "Alice Hero",
            dataUrl: validPngDataUrl()
        }, cookie);
        assert.equal(imageUpload.status, 200);
        const imageResult = await imageUpload.json();
        assert.match(imageResult.version, /^[a-f0-9]{32}$/);
        const listAfterUpload = await (await fetch(`${origin}/api/list_users`)).json();
        assert.equal(listAfterUpload.find(player => player.name === "Alice Hero").profileImageVersion,
            imageResult.version);
        assert.equal((await fetch(`${origin}/api/public-profile-image?${new URLSearchParams({
            player: "Alice Hero",
            v: imageResult.version
        })}`)).status, 200);
        const imageRemoval = await fetch(`${origin}/api/admin/profile-image`, {
            method: "DELETE",
            headers: {
                Origin: origin,
                Cookie: cookie,
                "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({ player: "Alice Hero" })
        });
        assert.equal(imageRemoval.status, 200);
        assert.equal((await (await fetch(`${origin}/api/list_users`)).json())
            .find(player => player.name === "Alice Hero").profileImageVersion, null);

        await assertTargetedConfetti(
            origin, aliceCookie, "bobby", bobbyCookie, 5, 1, [carolCookie, null]);
        await assertSelfConfetti(origin, aliceCookie, "Alice Hero", bobbyCookie);

        let { body: state } = await readJson(await adminRequest("state", undefined, cookie));
        assert.equal(state.status, "registration");
        assert.equal(state.players.length, 3);
        assert.equal(state.players.some(player => player.name === "diana"), false);
        assert.equal(state.players.some(player => player.name === "alice"), false);
        assert.equal(state.players.some(player => player.name === "Alice Hero"), true);

        const start = await adminRequest("start", {}, cookie);
        assert.equal(start.status, 201);
        ({ body: state } = await readJson(await adminRequest("state", undefined, cookie)));
        assert.equal(state.status, "in-game");
        await assertTargetedConfetti(origin, bobbyCookie, "carol", carolCookie, 1, 0, [aliceCookie]);
        await assertSelfConfetti(origin, aliceCookie, "Alice Hero", bobbyCookie);
        const alice = state.players.find(player => player.name === "Alice Hero");
        assert.ok(alice.pos);

        const grant = await adminRequest("ap", { player: "Alice Hero", amount: "5" }, cookie);
        assert.equal(grant.status, 200);
        ({ body: state } = await readJson(await adminRequest("state", undefined, cookie)));
        assert.equal(state.players.find(player => player.name === "Alice Hero").ap, 5);

        const occupied = new Set(state.players.filter(player => player.pos)
            .map(player => `${player.pos.r},${player.pos.c}`));
        const destination = Array.from({ length: state.dim * state.dim }, (_, index) =>
            `${Math.floor(index / state.dim)},${index % state.dim}`)
            .find(coord => !occupied.has(coord));
        const [row, column] = destination.split(",");
        assert.equal((await adminRequest("move", {
            player: "Alice Hero",
            row,
            column
        }, cookie)).status, 200);
        assert.equal((await adminRequest("move", {
            player: "Alice Hero",
            row: "-1",
            column: "0"
        }, cookie)).status, 400);

        assert.equal((await adminRequest("kill", { player: "Alice Hero" }, cookie)).status, 200);
        ({ body: state } = await readJson(await adminRequest("state", undefined, cookie)));
        assert.equal(state.status, "in-game");
        assert.equal(state.players.find(player => player.name === "Alice Hero").hp, 0);

        assert.equal((await adminRequest("kill", { player: "bobby" }, cookie)).status, 200);
        ({ body: state } = await readJson(await adminRequest("state", undefined, cookie)));
        assert.equal(state.status, "post-game");
        await assertTargetedConfetti(origin, carolCookie, "bobby", bobbyCookie, 1, 0, [aliceCookie]);
        await assertSelfConfetti(origin, aliceCookie, "Alice Hero", bobbyCookie);
        assert.equal(state.players.find(player => player.name === "carol").hp, 3);
        const publicList = await (await fetch(`${origin}/api/list_users`)).json();
        assert.equal(publicList.find(player => player.name === "carol").winner, true);
        assert.equal(publicList.find(player => player.name === "Alice Hero").winner, false);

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

test("admin can populate registration with 20 test accounts", async () => {
    const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "tank-tactics-admin-seed-"));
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
        const adminRequest = (endpoint, values, cookie) => fetch(
            `${origin}/api/admin/${endpoint}`,
            {
                method: values === undefined ? "GET" : "POST",
                headers: {
                    Origin: origin,
                    ...(cookie ? { Cookie: cookie } : {}),
                    ...(values === undefined ? {} : { "Content-Type": "application/x-www-form-urlencoded" })
                },
                ...(values === undefined ? {} : { body: new URLSearchParams(values) })
            }
        );
        assert.equal((await adminRequest("populate-test-users", {})).status, 401);
        const login = await adminRequest("login", { password: adminPassword });
        const cookie = login.headers.get("set-cookie").split(";")[0];
        const populated = await adminRequest("populate-test-users", {}, cookie);
        assert.equal(populated.status, 201);
        const populatedResult = await populated.json();
        const testUserNames = [
            "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
            "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen",
            "Eighteen", "Nineteen", "Twenty"
        ].map(number => `hahahaFish${number}`);
        assert.deepEqual(populatedResult.users, testUserNames);
        const populatedDb = JSON.parse(fs.readFileSync(path.join(dataDirectory, "db.json"), "utf8"));
        assert.deepEqual(Object.keys(populatedDb.accounts), testUserNames);
        assert.equal(populatedDb.accounts[testUserNames[0]].passwordAlgorithm, "scrypt");

        const loginTestUser = async uname => {
            const response = await fetch(`${origin}/api/login`, {
                method: "POST",
                headers: {
                    Origin: origin,
                    "Content-Type": "application/x-www-form-urlencoded"
                },
                body: new URLSearchParams({ uname, passwd: uname })
            });
            assert.equal(response.status, 204);
        };
        await loginTestUser(testUserNames[0]);
        await loginTestUser(testUserNames[19]);

        const duplicatePopulation = await adminRequest("populate-test-users", {}, cookie);
        assert.equal(duplicatePopulation.status, 409);
        assert.equal(Object.keys(JSON.parse(fs.readFileSync(path.join(dataDirectory, "db.json"), "utf8"))
            .accounts).length, 20);
        assert.equal((await adminRequest("start", {}, cookie)).status, 201);
        assert.equal((await adminRequest("populate-test-users", {}, cookie)).status, 400);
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
