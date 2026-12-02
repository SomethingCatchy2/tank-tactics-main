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
    for (let attempt = 0; attempt < 50; attempt++) {
        if (child.exitCode !== null) {
            throw new Error("Chat test server exited during startup.");
        }
        try {
            const response = await fetch(url);
            if (response.ok) { return; }
        } catch {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
    }
    throw new Error("Chat test server did not become ready.");
}

function openSocket(url, origin, cookie) {
    return new Promise((resolve, reject) => {
        const socket = new WebSocket(url, { headers: { Origin: origin, Cookie: cookie } });
        socket.once("open", () => resolve(socket));
        socket.once("error", reject);
    });
}

function nextSocketMessage(socket, predicate, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
            socket.off("message", onMessage);
            reject(new Error("Timed out waiting for a WebSocket message."));
        }, timeoutMs);
        const onMessage = raw => {
            const message = JSON.parse(raw.toString());
            if (!predicate(message)) { return; }
            clearTimeout(timeout);
            socket.off("message", onMessage);
            resolve(message);
        };
        socket.on("message", onMessage);
    });
}

test("chat supports conversations, blocking, limits, and reversible admin restrictions", async () => {
    const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "tank-tactics-chat-"));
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
    const sockets = [];

    try {
        await waitForServer(child, `${origin}/api/getGameState`);
        const register = async uname => {
            const response = await fetch(`${origin}/api/register`, {
                method: "POST",
                headers: {
                    Origin: origin,
                    "Content-Type": "application/x-www-form-urlencoded"
                },
                body: new URLSearchParams({ uname, passwd: `${uname} password is sufficiently long` })
            });
            assert.equal(response.status, 204);
            return response.headers.get("set-cookie").split(";")[0];
        };
        const cookies = {
            alice: await register("alice"),
            bobby: await register("bobby"),
            carol: await register("carol")
        };
        const avatarDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAL0lEQVR4nO3OIQEAAAgDMLoQiZSkhBg3E/Ornr2kEhAQEBAQEBAQEBAQEBAQSAcevCt4eTIGGXwAAAAASUVORK5CYII=";
        const avatarUpload = await fetch(`${origin}/api/profile-image`, {
            method: "PUT",
            headers: {
                Origin: origin,
                Cookie: cookies.alice,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ dataUrl: avatarDataUrl })
        });
        assert.equal(avatarUpload.status, 200);
        let { version: avatarVersion } = await avatarUpload.json();
        assert.match(avatarVersion, /^[a-f0-9]{32}$/);
        const avatarDirectory = path.join(dataDirectory, "profile-images");
        const avatarPath = path.join(avatarDirectory, fs.readdirSync(avatarDirectory)[0]);
        assert.equal(fs.statSync(avatarDirectory).mode & 0o777, 0o700);
        assert.equal(fs.statSync(avatarPath).mode & 0o777, 0o600);
        const avatarState = await fetch(`${origin}/api/profile-image/state`, {
            headers: { Cookie: cookies.alice }
        });
        assert.deepEqual(await avatarState.json(), { version: avatarVersion });
        assert.equal((await fetch(`${origin}/api/profile-image/state`)).status, 401);
        assert.equal((await fetch(`${origin}/api/player-color/state`)).status, 401);
        const saveNameColor = color => fetch(`${origin}/api/player-color`, {
            method: "PUT",
            headers: {
                Origin: origin,
                Cookie: cookies.alice,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ color })
        });
        const chosenNameColor = await saveNameColor("#4A82C8");
        assert.equal(chosenNameColor.status, 200);
        assert.deepEqual(await chosenNameColor.json(), { color: "#4A82C8" });
        assert.deepEqual(await (await fetch(`${origin}/api/player-color/state`, {
            headers: { Cookie: cookies.alice }
        })).json(), { color: "#4A82C8" });
        assert.equal((await saveNameColor("red")).status, 400);
        assert.equal((await (await fetch(`${origin}/api/list_users`)).json())
            .find(player => player.name === "alice").nameColor, "#4A82C8");
        assert.equal((await (await fetch(`${origin}/api/list_users`)).json())
            .find(player => player.name === "alice").profileImageVersion, avatarVersion);
        const avatarResponse = await fetch(
            `${origin}/api/profile-image?${new URLSearchParams({ player: "alice", v: avatarVersion })}`,
            { headers: { Cookie: cookies.bobby } }
        );
        assert.equal(avatarResponse.status, 200);
        assert.equal(avatarResponse.headers.get("content-type"), "image/png");
        assert.deepEqual(
            Buffer.from(await avatarResponse.arrayBuffer()),
            Buffer.from(avatarDataUrl.split(",")[1], "base64")
        );
        const publicAvatarResponse = await fetch(
            `${origin}/api/public-profile-image?${new URLSearchParams({ player: "alice", v: avatarVersion })}`
        );
        assert.equal(publicAvatarResponse.status, 200);
        assert.equal(publicAvatarResponse.headers.get("cache-control"), "public, max-age=3600, immutable");
        assert.deepEqual(
            Buffer.from(await publicAvatarResponse.arrayBuffer()),
            Buffer.from(avatarDataUrl.split(",")[1], "base64")
        );
        assert.equal((await fetch(
            `${origin}/api/profile-image?${new URLSearchParams({ player: "alice", v: avatarVersion })}`
        )).status, 401);
        assert.equal((await fetch(`${origin}/api/profile-image`, {
            method: "PUT",
            headers: {
                Origin: origin,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ dataUrl: avatarDataUrl })
        })).status, 401);
        assert.equal((await fetch(`${origin}/api/profile-image?player=alice&v=invalid`,
            { headers: { Cookie: cookies.bobby } })).status, 404);
        const invalidAvatarUpload = await fetch(`${origin}/api/profile-image`, {
            method: "PUT",
            headers: {
                Origin: origin,
                Cookie: cookies.alice,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ dataUrl: "data:image/png;base64,aGVsbG8=" })
        });
        assert.equal(invalidAvatarUpload.status, 400);
        const adminLogin = await fetch(`${origin}/api/admin/login`, {
            method: "POST",
            headers: {
                Origin: origin,
                "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({ password: adminPassword })
        });
        const adminCookie = adminLogin.headers.get("set-cookie").split(";")[0];
        assert.equal(adminLogin.status, 200);
        const adminRequest = (endpoint, values) => fetch(`${origin}/api/admin/${endpoint}`, {
            method: values ? "POST" : "GET",
            headers: {
                ...(values ? {
                    Origin: origin,
                    "Content-Type": "application/x-www-form-urlencoded"
                } : {}),
                Cookie: adminCookie
            },
            ...(values ? { body: new URLSearchParams(values) } : {})
        });
        assert.equal((await fetch(`${origin}/api/chat/state`, {
            headers: { Cookie: cookies.alice }
        })).status, 409);
        assert.equal((await adminRequest("start", {})).status, 201);

        const chatRequest = (uname, endpoint, values) => fetch(`${origin}/api/chat/${endpoint}`, {
            method: values ? "POST" : "GET",
            headers: {
                Cookie: cookies[uname],
                ...(values ? {
                    Origin: origin,
                    "Content-Type": "application/x-www-form-urlencoded"
                } : {})
            },
            ...(values ? { body: new URLSearchParams(values) } : {})
        });
        const dmResponse = await chatRequest("alice", "dm", { target: "bobby" });
        assert.equal(dmResponse.status, 200);
        const dm = await dmResponse.json();
        const groupResponse = await chatRequest("alice", "group", {
            name: "Team",
            members: JSON.stringify(["bobby", "carol"])
        });
        assert.equal(groupResponse.status, 200);
        const group = await groupResponse.json();
        const twoPlayerGroupResponse = await chatRequest("alice", "group", {
            name: "Duo group",
            members: JSON.stringify(["bobby"])
        });
        assert.equal(twoPlayerGroupResponse.status, 200);
        const twoPlayerGroup = await twoPlayerGroupResponse.json();
        assert.equal(twoPlayerGroup.type, "group");
        assert.equal(twoPlayerGroup.members.length, 2);
        assert.equal((await chatRequest("alice", "group", {
            name: "Empty group",
            members: JSON.stringify([])
        })).status, 400);
        assert.equal((await fetch(
            `${origin}/api/chat/messages?conversationId=${encodeURIComponent(dm.id)}`,
            { headers: { Cookie: cookies.carol } }
        )).status, 403);
        assert.equal((await fetch(`${origin}/api/admin/chat/conversations`)).status, 401);

        const socketFor = async uname => {
            const socket = await openSocket(`${origin.replace("http", "ws")}/api/ws`, origin, cookies[uname]);
            sockets.push(socket);
            const initialState = await nextSocketMessage(socket, message => message.type === "gameState");
            if (uname === "alice") {
                assert.equal(JSON.parse(initialState.state).players.alice.profileImageVersion, avatarVersion);
            }
            return socket;
        };
        const aliceSocket = await socketFor("alice");
        const bobbySocket = await socketFor("bobby");
        const carolSocket = await socketFor("carol");

        const colorRefresh = nextSocketMessage(bobbySocket, message => message.type === "chatRefresh");
        const changedNameColor = await saveNameColor("#C34D62");
        assert.equal(changedNameColor.status, 200);
        assert.equal((await colorRefresh).type, "chatRefresh");
        const bobbyColorState = await (await chatRequest("bobby", "state")).json();
        assert.equal(bobbyColorState.nameColors.alice, "#C34D62");

        const resetColorRefresh = nextSocketMessage(bobbySocket, message => message.type === "chatRefresh");
        const resetNameColor = await saveNameColor(null);
        assert.equal(resetNameColor.status, 200);
        assert.deepEqual(await resetNameColor.json(), { color: null });
        assert.equal((await resetColorRefresh).type, "chatRefresh");
        assert.equal((await (await fetch(`${origin}/api/list_users`)).json())
            .find(player => player.name === "alice").nameColor, null);
        for (let change = 0; change < 27; change++) {
            const color = `#${(change + 1).toString(16).padStart(6, "0")}`;
            assert.equal((await saveNameColor(color)).status, 200);
        }
        assert.equal((await saveNameColor("#FFFFFF")).status, 429);

        const profileImageUpdate = nextSocketMessage(bobbySocket, message =>
            message.type === "profileImage" && message.player === "alice");
        const replacementAvatar = await fetch(`${origin}/api/profile-image`, {
            method: "PUT",
            headers: {
                Origin: origin,
                Cookie: cookies.alice,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ dataUrl: avatarDataUrl })
        });
        assert.equal(replacementAvatar.status, 200);
        const previousAvatarVersion = avatarVersion;
        ({ version: avatarVersion } = await replacementAvatar.json());
        assert.notEqual(avatarVersion, previousAvatarVersion);
        assert.equal((await profileImageUpdate).version, avatarVersion);
        assert.equal((await fetch(
            `${origin}/api/profile-image?${new URLSearchParams({ player: "alice", v: previousAvatarVersion })}`,
            { headers: { Cookie: cookies.bobby } }
        )).status, 404);

        const directDelivery = nextSocketMessage(bobbySocket, message =>
            message.type === "chatMessage" && message.message.conversationId === dm.id);
        aliceSocket.send(JSON.stringify({
            type: "chatSend",
            conversationId: dm.id,
            text: "Hello in a direct message."
        }));
        assert.equal((await directDelivery).message.text, "Hello in a direct message.");

        const groupDelivery = nextSocketMessage(carolSocket, message =>
            message.type === "chatMessage" && message.message.conversationId === group.id);
        aliceSocket.send(JSON.stringify({
            type: "chatSend",
            conversationId: group.id,
            text: "Hello group."
        }));
        assert.equal((await groupDelivery).message.text, "Hello group.");

        const limitDelivery = nextSocketMessage(bobbySocket, message =>
            message.type === "chatMessage" && message.message.conversationId === dm.id &&
            message.message.text.length === 8000);
        aliceSocket.send(JSON.stringify({
            type: "chatSend",
            conversationId: dm.id,
            text: "x".repeat(8000)
        }));
        assert.equal((await limitDelivery).message.text.length, 8000);

        const bobbyChatState = await (await chatRequest("bobby", "state")).json();
        assert.equal(
            bobbyChatState.players.find(player => player.name === "alice").profileImageVersion,
            avatarVersion
        );

        const historyResponse = await fetch(
            `${origin}/api/chat/messages?conversationId=${encodeURIComponent(dm.id)}`,
            { headers: { Cookie: cookies.alice } }
        );
        assert.equal(historyResponse.status, 200);
        const history = await historyResponse.json();
        assert.equal(history.messages.some(message => message.text.length === 8000), true);

        const tooLong = nextSocketMessage(aliceSocket, message => message.type === "chatError");
        aliceSocket.send(JSON.stringify({
            type: "chatSend",
            conversationId: dm.id,
            text: "x".repeat(8001)
        }));
        assert.match((await tooLong).message, /8000/);

        assert.equal((await chatRequest("alice", "block", {
            target: "bobby",
            blocked: "true"
        })).status, 200);
        const aliceState = await (await chatRequest("alice", "state")).json();
        const bobbyState = await (await chatRequest("bobby", "state")).json();
        assert.equal(aliceState.profileImages.alice, avatarVersion);
        assert.equal(bobbyState.profileImages.alice, avatarVersion);
        assert.equal(aliceState.conversations.some(conversation => conversation.id === dm.id), false);
        assert.equal(bobbyState.conversations.some(conversation => conversation.id === dm.id), false);
        assert.equal(aliceState.conversations.some(conversation => conversation.id === group.id), true);
        const blockedDmError = nextSocketMessage(aliceSocket, message => message.type === "chatError");
        aliceSocket.send(JSON.stringify({
            type: "chatSend",
            conversationId: dm.id,
            text: "This direct message should be blocked."
        }));
        assert.match((await blockedDmError).message, /access/i);
        const sharedGroupDelivery = nextSocketMessage(carolSocket, message =>
            message.type === "chatMessage" && message.message.conversationId === group.id);
        aliceSocket.send(JSON.stringify({
            type: "chatSend",
            conversationId: group.id,
            text: "Shared group chat still works."
        }));
        assert.equal((await sharedGroupDelivery).message.text, "Shared group chat still works.");

        assert.equal((await chatRequest("alice", "block", {
            target: "bobby",
            blocked: "false"
        })).status, 200);
        const unblockedState = await (await chatRequest("alice", "state")).json();
        assert.equal(unblockedState.conversations.some(conversation => conversation.id === dm.id), true);

        const adminDmMessages = await adminRequest(`chat/messages?conversationId=${dm.id}`);
        assert.equal(adminDmMessages.status, 200);
        const archivedDm = await adminDmMessages.json();
        assert.equal(archivedDm.messages.some(message => message.text === "Hello in a direct message."), true);

        const muteResponse = await adminRequest("chat-restrictions", {
            player: "bobby",
            muted: "true",
            accessRevoked: "false"
        });
        assert.equal(muteResponse.status, 200);
        const mutedDelivery = nextSocketMessage(bobbySocket, message =>
            message.type === "chatMessage" && message.message.conversationId === group.id);
        aliceSocket.send(JSON.stringify({
            type: "chatSend",
            conversationId: group.id,
            text: "Muted players can still read."
        }));
        assert.equal((await mutedDelivery).message.text, "Muted players can still read.");
        const mutedError = nextSocketMessage(bobbySocket, message => message.type === "chatError");
        bobbySocket.send(JSON.stringify({
            type: "chatSend",
            conversationId: group.id,
            text: "This should be blocked."
        }));
        assert.match((await mutedError).message, /first amendment rights/i);

        assert.equal((await adminRequest("chat-restrictions", {
            player: "bobby",
            muted: "true",
            accessRevoked: "true"
        })).status, 200);
        assert.equal((await chatRequest("bobby", "state")).status, 403);
        const excludedDelivery = nextSocketMessage(bobbySocket, message =>
            message.type === "chatMessage" && message.message.conversationId === group.id, 200);
        const permittedDelivery = nextSocketMessage(carolSocket, message =>
            message.type === "chatMessage" && message.message.conversationId === group.id);
        aliceSocket.send(JSON.stringify({
            type: "chatSend",
            conversationId: group.id,
            text: "Players removed from chat cannot see this."
        }));
        assert.equal((await permittedDelivery).message.text, "Players removed from chat cannot see this.");
        await assert.rejects(excludedDelivery, /Timed out/);
        const revokedError = nextSocketMessage(bobbySocket, message => message.type === "chatError");
        bobbySocket.send(JSON.stringify({
            type: "chatSend",
            conversationId: group.id,
            text: "Chat access has been revoked."
        }));
        assert.match((await revokedError).message, /access has been removed/i);
        assert.equal((await adminRequest("chat-restrictions", {
            player: "bobby",
            muted: "false",
            accessRevoked: "true"
        })).status, 200);
        assert.equal((await chatRequest("bobby", "state")).status, 403);
        assert.equal((await adminRequest("chat-restrictions", {
            player: "bobby",
            muted: "false",
            accessRevoked: "false"
        })).status, 200);
        const restoredState = await (await chatRequest("bobby", "state")).json();
        assert.equal(restoredState.muted, false);
        assert.equal(restoredState.accessRevoked, false);
        assert.equal(restoredState.conversations.some(conversation => conversation.id === group.id), true);

        const removeAvatar = await fetch(`${origin}/api/profile-image`, {
            method: "DELETE",
            headers: { Origin: origin, Cookie: cookies.alice }
        });
        assert.equal(removeAvatar.status, 200);
        assert.deepEqual(await (await fetch(`${origin}/api/profile-image/state`, {
            headers: { Cookie: cookies.alice }
        })).json(), { version: null });
        assert.equal((await fetch(
            `${origin}/api/profile-image?${new URLSearchParams({ player: "alice", v: avatarVersion })}`,
            { headers: { Cookie: cookies.bobby } }
        )).status, 404);

        assert.equal((await chatRequest("alice", "leave", {
            conversationId: dm.id
        })).status, 400);
        for (const uname of ["alice", "bobby", "carol"]) {
            const leaveResponse = await chatRequest(uname, "leave", {
                conversationId: group.id
            });
            assert.equal(leaveResponse.status, 200);
            const state = await (await chatRequest(uname, "state")).json();
            assert.equal(state.conversations.some(conversation => conversation.id === group.id), false);
        }

        const archivedConversations = await (await adminRequest("chat/conversations")).json();
        const archivedGroup = archivedConversations.conversations
            .find(conversation => conversation.id === group.id);
        assert.ok(archivedGroup);
        assert.deepEqual(archivedGroup.members, []);
        const archivedGroupMessages = await (await adminRequest(`chat/messages?conversationId=${group.id}`)).json();
        assert.ok(archivedGroupMessages.messages.some(message => message.text === "Hello group."));

    } finally {
        for (const socket of sockets) {
            socket.terminate();
        }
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

test("jury chat is only for the Jury", async () => {
    const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "tank-tactics-jury-chat-"));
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
    const sockets = [];

    try {
        await waitForServer(child, `${origin}/api/getGameState`);
        const register = async uname => {
            const response = await fetch(`${origin}/api/register`, {
                method: "POST",
                headers: {
                    Origin: origin,
                    "Content-Type": "application/x-www-form-urlencoded"
                },
                body: new URLSearchParams({ uname, passwd: `${uname} password is sufficiently long` })
            });
            assert.equal(response.status, 204);
            return response.headers.get("set-cookie").split(";")[0];
        };
        const cookies = {
            alice: await register("alice"),
            bobby: await register("bobby")
        };
        const adminLogin = await fetch(`${origin}/api/admin/login`, {
            method: "POST",
            headers: {
                Origin: origin,
                "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({ password: adminPassword })
        });
        const adminCookie = adminLogin.headers.get("set-cookie").split(";")[0];
        assert.equal(adminLogin.status, 200);
        const adminRequest = (endpoint, values) => fetch(`${origin}/api/admin/${endpoint}`, {
            method: values ? "POST" : "GET",
            headers: {
                ...(values ? {
                    Origin: origin,
                    "Content-Type": "application/x-www-form-urlencoded"
                } : {}),
                Cookie: adminCookie
            },
            ...(values ? { body: new URLSearchParams(values) } : {})
        });
        assert.equal((await adminRequest("start", {})).status, 201);

        const socketFor = async uname => {
            const socket = await openSocket(`${origin.replace("http", "ws")}/api/ws`, origin, cookies[uname]);
            sockets.push(socket);
            await nextSocketMessage(socket, message => message.type === "gameState");
            return socket;
        };
        const aliceSocket = await socketFor("alice");
        const bobbySocket = await socketFor("bobby");
        const chatRequest = (uname, endpoint) => fetch(`${origin}/api/chat/${endpoint}`, {
            headers: { Cookie: cookies[uname] }
        });

        const livingState = await (await chatRequest("bobby", "state")).json();
        const lockedJury = livingState.conversations.find(conversation => conversation.id === "jury");
        assert.deepEqual(lockedJury, {
            id: "jury",
            type: "jury",
            name: "Jury chat",
            members: [],
            updatedAt: 0,
            lastMessage: null,
            locked: true
        });
        assert.equal((await fetch(
            `${origin}/api/chat/messages?conversationId=jury`,
            { headers: { Cookie: cookies.bobby } }
        )).status, 403);

        assert.equal((await adminRequest("kill", { player: "alice" })).status, 200);
        const deadState = await (await chatRequest("alice", "state")).json();
        const jury = deadState.conversations.find(conversation => conversation.id === "jury");
        assert.ok(jury);
        assert.equal(jury.locked, undefined);
        assert.deepEqual(jury.members, ["alice"]);
        assert.equal((await fetch(
            `${origin}/api/chat/messages?conversationId=jury`,
            { headers: { Cookie: cookies.alice } }
        )).status, 200);

        const deadJuryDelivery = nextSocketMessage(aliceSocket, message =>
            message.type === "chatMessage" && message.message.conversationId === "jury");
        const livingJuryDelivery = nextSocketMessage(bobbySocket, message =>
            message.type === "chatMessage" && message.message.conversationId === "jury", 300);
        aliceSocket.send(JSON.stringify({
            type: "chatSend",
            conversationId: "jury",
            text: "This stays in the jury room."
        }));
        assert.equal((await deadJuryDelivery).message.text, "This stays in the jury room.");
        await assert.rejects(livingJuryDelivery, /Timed out/);
        const liveJuryError = nextSocketMessage(bobbySocket, message => message.type === "chatError");
        bobbySocket.send(JSON.stringify({
            type: "chatSend",
            conversationId: "jury",
            text: "Living players cannot send this."
        }));
        assert.match((await liveJuryError).message, /access/i);

        const livingStateAfterMessage = await (await chatRequest("bobby", "state")).json();
        const lockedJuryAfterMessage = livingStateAfterMessage.conversations
            .find(conversation => conversation.id === "jury");
        assert.equal(lockedJuryAfterMessage.lastMessage, null);
        assert.deepEqual(lockedJuryAfterMessage.members, []);
        assert.equal((await fetch(
            `${origin}/api/chat/messages?conversationId=jury`,
            { headers: { Cookie: cookies.bobby } }
        )).status, 403);
    } finally {
        for (const socket of sockets) {
            socket.terminate();
        }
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
