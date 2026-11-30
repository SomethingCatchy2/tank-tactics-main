import * as crypto from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(crypto.scrypt);
const SCRYPT_PARAMS = Object.freeze({ N: 1 << 14, r: 8, p: 1, keyLength: 64 });
const MAX_SCRYPT_MEMORY = 64 * 1024 * 1024;
const LEGACY_SHA256 = "sha256";

export function validateAdminPassword(password) {
    if (typeof password !== "string" || password.length < 32 ||
        /^(password|yourpassword|change.?me|admin)$/i.test(password) ||
        new Set(password).size < 8) {
        throw new Error("ADMIN_PASSWORD must be a unique secret of at least 32 characters.");
    }
}

export function constantTimeEqual(left, right) {
    if (typeof left !== "string" || typeof right !== "string") {
        return false;
    }
    const leftDigest = crypto.createHash("sha256").update(left).digest();
    const rightDigest = crypto.createHash("sha256").update(right).digest();
    return crypto.timingSafeEqual(leftDigest, rightDigest);
}

export async function createPasswordRecord(password) {
    const salt = crypto.randomBytes(16);
    const hash = await scrypt(password, salt, SCRYPT_PARAMS.keyLength, {
        N: SCRYPT_PARAMS.N,
        r: SCRYPT_PARAMS.r,
        p: SCRYPT_PARAMS.p,
        maxmem: MAX_SCRYPT_MEMORY
    });
    return {
        salt: salt.toString("hex"),
        passwd: hash.toString("hex"),
        passwordAlgorithm: "scrypt",
        passwordVersion: 2,
        passwordParams: { ...SCRYPT_PARAMS }
    };
}

function equalHash(expected, actual) {
    if (typeof expected !== "string" || typeof actual !== "string") {
        return false;
    }
    const expectedBytes = Buffer.from(expected);
    const actualBytes = Buffer.from(actual);
    if (expectedBytes.length !== actualBytes.length) {
        return false;
    }
    return crypto.timingSafeEqual(expectedBytes, actualBytes);
}

async function verifyScryptPassword(password, account) {
    if (!/^(?:[a-f0-9]{2})+$/i.test(account.passwd || "") ||
        typeof account.salt !== "string" || account.salt.length > 256 ||
        (account.passwordVersion === 2 && !/^(?:[a-f0-9]{2})+$/i.test(account.salt))) {
        return false;
    }
    const params = account.passwordParams || {};
    const N = params.N ?? SCRYPT_PARAMS.N;
    const r = params.r ?? SCRYPT_PARAMS.r;
    const p = params.p ?? SCRYPT_PARAMS.p;
    const keyLength = account.passwd.length / 2;
    if (!Number.isInteger(N) || N < 2 || N > (1 << 18) ||
        (N & (N - 1)) !== 0 ||
        !Number.isInteger(r) || r < 1 || r > 16 ||
        !Number.isInteger(p) || p < 1 || p > 4 ||
        keyLength < 16 || keyLength > 128 ||
        128 * N * r > MAX_SCRYPT_MEMORY) {
        return false;
    }

    const saltCandidates = account.passwordVersion === 2
        ? [Buffer.from(account.salt, "hex")]
        : [Buffer.from(account.salt, "utf8"), Buffer.from(account.salt, "hex")];
    for (const salt of saltCandidates) {
        const hash = await scrypt(password, salt, keyLength, {
            N,
            r,
            p,
            maxmem: MAX_SCRYPT_MEMORY
        });
        if (equalHash(account.passwd, hash.toString("hex"))) {
            return true;
        }
    }
    return false;
}

export async function verifyPassword(password, account) {
    if (typeof password !== "string" || typeof account !== "object" || account == null) {
        return { valid: false, needsRehash: false };
    }

    if (account.passwordAlgorithm === "scrypt") {
        const valid = await verifyScryptPassword(password, account);
        return { valid, needsRehash: valid && account.passwordVersion !== 2 };
    }

    if (account.passwordAlgorithm) {
        return { valid: false, needsRehash: false };
    }

    const legacyHash = crypto.createHash(LEGACY_SHA256)
        .update(password + account.salt)
        .digest("base64");
    const valid = equalHash(account.passwd, legacyHash);
    return { valid, needsRehash: valid };
}

export function getAdminPasswordConfig() {
    const password = process.env.ADMIN_PASSWORD;
    validateAdminPassword(password);
    return password;
}

export function getPublicOrigin() {
    const port = process.env.PORT || "8080";
    const protocol = process.env.USE_HTTPS === "true" ? "https" : "http";
    const configured = process.env.PUBLIC_ORIGIN || `${protocol}://localhost:${port}`;
    let origin;
    try {
        const parsed = new URL(configured);
        if (parsed.username || parsed.password || parsed.pathname !== "/" ||
            parsed.search || parsed.hash) {
            throw new Error();
        }
        origin = parsed.origin;
    } catch {
        throw new Error("PUBLIC_ORIGIN must be an origin such as https://game.example.com.");
    }
    return origin;
}

export function isAllowedOrigin(origin) {
    if (typeof origin !== "string") {
        return false;
    }
    try {
        return new URL(origin).origin === getPublicOrigin();
    } catch {
        return false;
    }
}

export function validateProductionTransport() {
    if (process.env.NODE_ENV !== "production") {
        return;
    }
    if (!getPublicOrigin().startsWith("https://")) {
        throw new Error("Production deployments require PUBLIC_ORIGIN to use HTTPS.");
    }
    if (process.env.USE_HTTPS !== "true" && process.env.TRUST_PROXY !== "true") {
        throw new Error("Production deployments must use HTTPS directly or set TRUST_PROXY=true behind a TLS proxy.");
    }
    if (process.env.COOKIE_SECURE === "false") {
        throw new Error("Production deployments must keep COOKIE_SECURE enabled.");
    }
}
