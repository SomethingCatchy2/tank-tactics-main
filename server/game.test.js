import test from "node:test";
import assert from "node:assert/strict";
import Game, { filterUpdatesForPlayer } from "./game.js";

test("client game state includes AP only for that player without mutating server state", () => {
    const game = new Game(["alice", "bob"]);
    game.players.bob.vote = "alice";

    const aliceState = JSON.parse(game.serialiseForClient("alice"));
    const spectatorState = JSON.parse(game.serialiseForClient());

    assert.equal(aliceState.players.alice.ap, 0);
    assert.equal(Object.hasOwn(aliceState.players.bob, "ap"), false);
    assert.equal(aliceState.players.bob.vote, null);
    assert.equal(game.players.bob.vote, "alice");
    assert.equal(Object.hasOwn(spectatorState.players.alice, "ap"), false);
});

test("game updates expose only the recipient's AP changes", () => {
    const updates = [
        { player: "alice", stat: "ap", val: 2 },
        { player: "bob", stat: "ap", val: 3 },
        { player: "bob", stat: "hp", val: 1 }
    ];

    assert.deepEqual(filterUpdatesForPlayer(updates, "alice"), [
        { player: "alice", stat: "ap", val: 2 },
        { player: "bob", stat: "hp", val: 1 }
    ]);
    assert.deepEqual(filterUpdatesForPlayer(updates, null), [
        { player: "bob", stat: "hp", val: 1 }
    ]);
});

test("adding a player keeps the board dimensions and occupies a free square", () => {
    const game = new Game(["alice", "bobby"]);
    const originalDim = game.dim;
    const occupied = new Set(Object.values(game.players).map(player => player.pos.toString()));

    const player = game.addPlayer("carol");

    assert.equal(game.dim, originalDim);
    assert.equal(game.alivePlayers, 3);
    assert.equal(game.getAvailableSpaceCount(), originalDim * originalDim - 3);
    assert.ok(player);
    assert.equal(player.hp, 3);
    assert.equal(player.ap, 0);
    assert.equal(occupied.has(player.pos.toString()), false);
    assert.equal(game.grid[player.pos], "carol");
});
