import test from "node:test";
import assert from "node:assert/strict";
import Grid from "./grid.js";
import { Coord } from "./coord.js";

test("grid proxy reads and writes bounded coordinate keys", () => {
    const grid = new Grid(2);
    grid["1,0"] = "player";

    assert.equal(grid["1,0"], "player");
    assert.equal(grid["-1,0"], undefined);
});

test("grid distance search returns correct distances within bounds", () => {
    const grid = new Grid(2);
    const distances = grid.getDistsFromPos(new Coord(0, 0));

    assert.equal(distances["0,0"], 0);
    assert.equal(distances["1,1"], 2);
});
