import * as crypto from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(crypto.scrypt);
const PASSWORD_HASH_LENGTH = 64;

export function genSalt() {
    return crypto.randomBytes(16).toString("hex");
}

export async function hashPassword(password, salt) {
    const hash = await scrypt(password, salt, PASSWORD_HASH_LENGTH);
    return Buffer.from(hash).toString("hex");
}

export async function verifyPassword(account, password) {
    if (!account || typeof password != "string") {
        return false;
    }

    if (account.passwordAlgorithm == "scrypt") {
        if (typeof account.salt != "string" || typeof account.passwd != "string") {
            return false;
        }
        const expected = Buffer.from(account.passwd, "hex");
        if (expected.length != PASSWORD_HASH_LENGTH) {
            return false;
        }
        const actual = Buffer.from(await hashPassword(password, account.salt), "hex");
        return crypto.timingSafeEqual(actual, expected);
    }

    if (account.passwordAlgorithm != null || typeof account.salt != "string" ||
        typeof account.passwd != "string") {
        return false;
    }
    const expected = Buffer.from(account.passwd, "base64");
    const actual = crypto.createHash("sha256").update(password + account.salt).digest();
    return expected.length == actual.length && crypto.timingSafeEqual(actual, expected);
}
