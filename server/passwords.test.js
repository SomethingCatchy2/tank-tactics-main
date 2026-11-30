import test from "node:test";
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { genSalt, hashPassword, verifyPassword } from "./passwords.js";

test("scrypt password hashes verify with the correct password only", async () => {
    const salt = genSalt();
    const passwd = await hashPassword("correct horse battery", salt);
    const account = { salt, passwd, passwordAlgorithm: "scrypt" };

    assert.equal(await verifyPassword(account, "correct horse battery"), true);
    assert.equal(await verifyPassword(account, "wrong password"), false);
});

test("legacy password hashes remain verifiable for transparent migration", async () => {
    const salt = "legacy-salt";
    const passwd = crypto.createHash("sha256")
        .update("correct horse battery" + salt)
        .digest("base64");

    assert.equal(await verifyPassword({ salt, passwd }, "correct horse battery"), true);
    assert.equal(await verifyPassword({ salt, passwd }, "wrong password"), false);
});
