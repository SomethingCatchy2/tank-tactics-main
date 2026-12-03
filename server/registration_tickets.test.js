import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import WebSocket from "ws";

const ADMIN_PASSWORD = "P9$v2hQ7!xLm4rT8@cN6#bK3zW5&fJ1s";

async function getFreePort() {
    const server = createServer();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address();
    await new Promise((resolve, reject) =>
        server.close(error => error ? reject(error) : resolve()));
    return port;
}

async function startServer(dataDirectory) {
    const port = await getFreePort();
    const origin = `http://127.0.0.1:${port}`;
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
            ADMIN_PASSWORD
        },
        stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    child.stdout.on("data", chunk => output += chunk);
    child.stderr.on("data", chunk => output += chunk);
    for (let attempt = 0; attempt < 50; attempt++) {
        if (child.exitCode !== null) throw new Error(`Server exited during startup: ${output}`);
        try {
            if ((await fetch(`${origin}/api/getGameState`)).ok) return { child, origin };
        } catch {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
    }
    throw new Error(`Server did not become ready: ${output}`);
}

async function stopServer(child) {
    if (child.exitCode !== null) return;
    child.kill("SIGTERM");
    await Promise.race([
        once(child, "exit"),
        new Promise(resolve => setTimeout(resolve, 3000))
    ]);
}

function adminRequest(origin, endpoint, values, cookie) {
    return fetch(`${origin}/api/admin/${endpoint}`, {
        method: values === undefined ? "GET" : "POST",
        headers: {
            Origin: origin,
            ...(cookie ? { Cookie: cookie } : {}),
            ...(values === undefined ? {} : { "Content-Type": "application/x-www-form-urlencoded" })
        },
        ...(values === undefined ? {} : { body: new URLSearchParams(values) })
    });
}

async function loginAdmin(origin) {
    const response = await adminRequest(origin, "login", { password: ADMIN_PASSWORD });
    assert.equal(response.status, 200);
    return response.headers.get("set-cookie").split(";")[0];
}

async function registerAccount(origin, uname) {
    const response = await fetch(`${origin}/api/register`, {
        method: "POST",
        headers: {
            Origin: origin,
            "Content-Type": "application/x-www-form-urlencoded"
        },
        body: new URLSearchParams({ uname, passwd: `${uname} sufficiently long password` })
    });
    assert.equal(response.status, 204);
    return response.headers.get("set-cookie").split(";")[0];
}

async function openSocket(url, origin, cookie) {
    const socket = new WebSocket(url, {
        headers: { Origin: origin, Cookie: cookie }
    });
    await once(socket, "open");
    return socket;
}

function waitForSocketMessage(socket, type) {
    return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
            socket.off("message", onMessage);
            reject(new Error(`Timed out waiting for WebSocket message type "${type}".`));
        }, 3000);
        const onMessage = data => {
            const message = JSON.parse(data.toString());
            if (message.type !== type) return;
            clearTimeout(timeout);
            socket.off("message", onMessage);
            resolve(message);
        };
        socket.on("message", onMessage);
    });
}

test("ticketed players join the restored fixed-size game and update connected views", async () => {
    const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "tank-tactics-registration-"));
    let firstServer;
    let secondServer;
    let thirdServer;
    const sockets = [];
    try {
        firstServer = await startServer(dataDirectory);
        const aliceCookie = await registerAccount(firstServer.origin, "alice");
        await registerAccount(firstServer.origin, "bobby");
        const adminCookie = await loginAdmin(firstServer.origin);
        assert.equal((await adminRequest(firstServer.origin, "start", {}, adminCookie)).status, 201);

        const aliceSocket = await openSocket(
            `${firstServer.origin.replace("http", "ws")}/api/ws`,
            firstServer.origin,
            aliceCookie
        );
        const initialGameState = JSON.parse((await waitForSocketMessage(aliceSocket, "gameState")).state);
        sockets.push(aliceSocket);
        const originalDim = initialGameState.dim;
        const originalPlayers = Object.keys(initialGameState.players);
        const originalPositions = Object.values(initialGameState.players)
            .map(player => `${player.pos.r},${player.pos.c}`);
        assert.equal(originalPlayers.length, 2);

        const legacyDb = JSON.parse(fs.readFileSync(path.join(dataDirectory, "db.json"), "utf8"));
        delete legacyDb.registrationTickets;
        fs.writeFileSync(path.join(dataDirectory, "db.json"), JSON.stringify(legacyDb));
        await stopServer(firstServer.child);

        secondServer = await startServer(dataDirectory);
        const reauthenticatedAdminCookie = await loginAdmin(secondServer.origin);
        const restoredResponse = await adminRequest(
            secondServer.origin,
            "state",
            undefined,
            reauthenticatedAdminCookie
        );
        const restoredState = await restoredResponse.json();
        assert.equal(restoredState.status, "in-game");
        assert.equal(restoredState.dim, originalDim);
        assert.deepEqual(restoredState.players.map(player => player.name).sort(), originalPlayers.sort());
        assert.deepEqual(restoredState.registrationTickets, []);

        const ticketResponse = await adminRequest(secondServer.origin, "registration-tickets", {
            count: "1"
        }, reauthenticatedAdminCookie);
        assert.equal(ticketResponse.status, 201);
        const createdTickets = (await ticketResponse.json()).registrationTickets;
        assert.equal(createdTickets.length, 1);
        assert.ok(Math.abs(createdTickets[0].expiresAt - (Date.now() + 48 * 60 * 60 * 1000)) < 5000);
        const savedGame = JSON.parse(fs.readFileSync(path.join(dataDirectory, "db.json"), "utf8"));
        assert.equal(JSON.parse(savedGame.gameState).dim, originalDim);

        await stopServer(secondServer.child);
        thirdServer = await startServer(dataDirectory);
        const activeAdminCookie = await loginAdmin(thirdServer.origin);
        const activeResponse = await adminRequest(
            thirdServer.origin,
            "state",
            undefined,
            activeAdminCookie
        );
        const activeState = await activeResponse.json();
        assert.equal(activeState.status, "in-game");
        assert.equal(activeState.dim, originalDim);
        assert.deepEqual(activeState.players.map(player => player.name).sort(), originalPlayers);
        assert.deepEqual(activeState.registrationTickets, createdTickets);

        const restoredAliceSocket = await openSocket(
            `${thirdServer.origin.replace("http", "ws")}/api/ws`,
            thirdServer.origin,
            aliceCookie
        );
        const restoredGameState = JSON.parse(
            (await waitForSocketMessage(restoredAliceSocket, "gameState")).state
        );
        sockets.push(restoredAliceSocket);
        const listSocket = await openSocket(
            `${thirdServer.origin.replace("http", "ws")}/api/list-ws`,
            thirdServer.origin,
            aliceCookie
        );
        sockets.push(listSocket);
        const joinedUpdate = waitForSocketMessage(restoredAliceSocket, "playerJoined");
        const listRefresh = waitForSocketMessage(listSocket, "playersChanged");
        const carolCookie = await registerAccount(thirdServer.origin, "carol");
        const joined = await joinedUpdate;
        await listRefresh;

        assert.equal(joined.player.name, "carol");
        assert.equal(Object.hasOwn(joined.player, "ap"), false);
        assert.ok(joined.player.pos.r >= 0 && joined.player.pos.r < originalDim);
        assert.ok(joined.player.pos.c >= 0 && joined.player.pos.c < originalDim);
        assert.equal(
            originalPositions.includes(`${joined.player.pos.r},${joined.player.pos.c}`),
            false
        );
        assert.equal(restoredGameState.players.carol, undefined);
        assert.equal(restoredGameState.players[originalPlayers[0]].pos.r >= 0, true);
        assert.equal(restoredGameState.players[originalPlayers[0]].pos.c >= 0, true);

        const list = await (await fetch(`${thirdServer.origin}/api/list_users`)).json();
        assert.ok(list.some(player => player.name === "carol"));
        const chatState = await fetch(`${thirdServer.origin}/api/chat/state`, {
            headers: { Cookie: aliceCookie }
        });
        assert.ok((await chatState.json()).players.some(player => player.name === "carol"));
        const dm = await fetch(`${thirdServer.origin}/api/chat/dm`, {
            method: "POST",
            headers: {
                Origin: thirdServer.origin,
                Cookie: aliceCookie,
                "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({ target: "carol" })
        });
        assert.equal(dm.status, 200);
        assert.ok(carolCookie.startsWith("session="));
        assert.equal((await (await fetch(`${thirdServer.origin}/api/registration-tickets`)).json()).available, 0);

        assert.equal((await adminRequest(thirdServer.origin, "registration-tickets", {
            count: "1"
        }, activeAdminCookie)).status, 201);
        assert.equal((await adminRequest(thirdServer.origin, "registration-tickets", {
            count: "1"
        }, activeAdminCookie)).status, 400);
        assert.equal((await adminRequest(thirdServer.origin, "end", {}, activeAdminCookie)).status, 200);
        const endedState = await (await adminRequest(
            thirdServer.origin,
            "state",
            undefined,
            activeAdminCookie
        )).json();
        assert.equal(endedState.registrationTickets.length, 0);

        const rejectedRegistration = await fetch(`${thirdServer.origin}/api/register`, {
            method: "POST",
            headers: {
                Origin: thirdServer.origin,
                "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({
                uname: "diana",
                passwd: "diana sufficiently long password"
            })
        });
        assert.equal(rejectedRegistration.status, 409);
    } finally {
        sockets.forEach(socket => socket.close());
        if (thirdServer) await stopServer(thirdServer.child);
        if (secondServer) await stopServer(secondServer.child);
        if (firstServer) await stopServer(firstServer.child);
        fs.rmSync(dataDirectory, { recursive: true, force: true });
    }
});
