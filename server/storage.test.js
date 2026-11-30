import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { writeFileAtomically } from "./storage.js";

test("atomically replaces a file without leaving a temporary file", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "tank-tactics-storage-"));
    const filePath = path.join(directory, "db.json");

    try {
        await fs.writeFile(filePath, "old");
        await writeFileAtomically(filePath, "new");

        assert.equal(await fs.readFile(filePath, "utf8"), "new");
        assert.deepEqual(await fs.readdir(directory), ["db.json"]);
    } finally {
        await fs.rm(directory, { recursive: true, force: true });
    }
});
