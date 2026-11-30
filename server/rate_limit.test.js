import test from "node:test";
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { allowRateLimit } from "./rate_limit.js";

test("rate limits count within a window and reset after it expires", () => {
    const key = `test:${crypto.randomUUID()}`;
    assert.equal(allowRateLimit(key, 2, 1000, 1000), true);
    assert.equal(allowRateLimit(key, 2, 1000, 1001), true);
    assert.equal(allowRateLimit(key, 2, 1000, 1002), false);
    assert.equal(allowRateLimit(key, 2, 1000, 2000), true);
});
