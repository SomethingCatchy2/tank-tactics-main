import test from "node:test";
import assert from "node:assert/strict";
import { getMostRecentApGrantAt, getNextApGrantAt } from "./ap_schedule.js";

const timeZone = "America/Denver";
const format = timestamp => new Intl.DateTimeFormat("en-US", {
    timeZone,
    dateStyle: "short",
    timeStyle: "short",
    hourCycle: "h23"
}).format(new Date(timestamp));

test("schedules the next daily grant at the configured local time", () => {
    const now = Date.parse("2026-06-01T13:00:00Z"); // 7am in Denver
    const next = getNextApGrantAt(now, "19:00", timeZone);
    assert.equal(format(next), "6/1/26, 19:00");
});

test("schedules for tomorrow when today's configured time has passed", () => {
    const now = Date.parse("2026-06-02T02:00:00Z"); // 8pm in Denver
    const next = getNextApGrantAt(now, "19:00", timeZone);
    assert.equal(format(next), "6/2/26, 19:00");
});

test("finds the latest scheduled time for restart catch-up", () => {
    const now = Date.parse("2026-06-01T20:00:00Z"); // 2pm in Denver
    const latest = getMostRecentApGrantAt(now, "19:00", timeZone);
    assert.equal(format(latest), "5/31/26, 19:00");
});

test("keeps the configured wall time across daylight-saving changes", () => {
    const now = Date.parse("2026-03-08T08:00:00Z"); // 1am before Denver's spring transition
    const next = getNextApGrantAt(now, "19:00", timeZone);
    assert.equal(format(next), "3/8/26, 19:00");
});

test("moves a skipped daylight-saving wall time to the first valid minute after it", () => {
    const now = Date.parse("2026-03-08T06:00:00Z");
    const next = getNextApGrantAt(now, "02:30", timeZone);
    assert.equal(format(next), "3/8/26, 03:00");
});
