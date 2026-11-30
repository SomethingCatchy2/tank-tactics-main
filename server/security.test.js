import test from "node:test";
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import {
    constantTimeEqual,
    createPasswordRecord,
    getPublicOrigin,
    isAllowedOrigin,
    validateAdminPassword,
    validateProductionTransport,
    verifyPassword
} from "./security.js";

test("new passwords use scrypt and reject an incorrect password", async () => {
    const record = await createPasswordRecord("a-long-password-for-tests");
    assert.equal(record.passwordAlgorithm, "scrypt");
    assert.equal(record.passwordVersion, 2);
    assert.equal((await verifyPassword("a-long-password-for-tests", record)).valid, true);
    assert.equal((await verifyPassword("not-the-password", record)).valid, false);
});

test("legacy password formats authenticate and request rehashing", async () => {
    const legacyShaSalt = "legacy-salt";
    const legacySha = {
        salt: legacyShaSalt,
        passwd: crypto.createHash("sha256").update(`old-password${legacyShaSalt}`).digest("base64")
    };
    assert.deepEqual(await verifyPassword("old-password", legacySha), {
        valid: true,
        needsRehash: true
    });

    const legacyScryptSalt = "legacy-scrypt-salt";
    const legacyScrypt = {
        salt: legacyScryptSalt,
        passwd: crypto.scryptSync("old-scrypt-password", legacyScryptSalt, 64).toString("hex"),
        passwordAlgorithm: "scrypt"
    };
    assert.deepEqual(await verifyPassword("old-scrypt-password", legacyScrypt), {
        valid: true,
        needsRehash: true
    });
});

test("admin passwords must be strong and comparison handles mismatch safely", () => {
    assert.throws(() => validateAdminPassword(undefined), /ADMIN_PASSWORD/);
    assert.throws(() => validateAdminPassword("password"), /ADMIN_PASSWORD/);
    assert.throws(() => validateAdminPassword("a".repeat(40)), /ADMIN_PASSWORD/);
    assert.doesNotThrow(() => validateAdminPassword("aB3dE5gH7jK9mN2pQ4sT6vW8xY0z!@#%"));
    assert.equal(constantTimeEqual("secret-one", "secret-one"), true);
    assert.equal(constantTimeEqual("secret-one", "secret-two"), false);
    assert.equal(constantTimeEqual("secret-one", undefined), false);
});

test("public origin checks require an exact configured origin", () => {
    const previousOrigin = process.env.PUBLIC_ORIGIN;
    process.env.PUBLIC_ORIGIN = "https://game.example.test";
    try {
        assert.equal(getPublicOrigin(), "https://game.example.test");
        assert.equal(isAllowedOrigin("https://game.example.test"), true);
        assert.equal(isAllowedOrigin("https://sub.game.example.test"), false);
        assert.equal(isAllowedOrigin("http://game.example.test"), false);
        assert.equal(isAllowedOrigin(undefined), false);
    } finally {
        if (previousOrigin === undefined) {
            delete process.env.PUBLIC_ORIGIN;
        } else {
            process.env.PUBLIC_ORIGIN = previousOrigin;
        }
    }
});

test("production transport validation requires HTTPS and secure cookies", () => {
    const keys = ["NODE_ENV", "PUBLIC_ORIGIN", "USE_HTTPS", "TRUST_PROXY", "COOKIE_SECURE"];
    const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
    try {
        process.env.NODE_ENV = "production";
        process.env.PUBLIC_ORIGIN = "http://game.example.test";
        assert.throws(() => validateProductionTransport(), /HTTPS/);
        process.env.PUBLIC_ORIGIN = "https://game.example.test";
        assert.throws(() => validateProductionTransport(), /TRUST_PROXY/);
        process.env.TRUST_PROXY = "true";
        process.env.COOKIE_SECURE = "false";
        assert.throws(() => validateProductionTransport(), /COOKIE_SECURE/);
        process.env.COOKIE_SECURE = "true";
        assert.doesNotThrow(() => validateProductionTransport());
    } finally {
        for (const key of keys) {
            if (previous[key] === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = previous[key];
            }
        }
    }
});
