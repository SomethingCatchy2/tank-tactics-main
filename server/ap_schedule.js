const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

function parseDailyTime(value) {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
    if (!match) {
        throw new Error(`Invalid AP_GIVE_TIME "${value}"; expected HH:mm in 24-hour time.`);
    }
    return { hour: Number(match[1]), minute: Number(match[2]) };
}

function createFormatter(timeZone) {
    try {
        return new Intl.DateTimeFormat("en-US", {
            timeZone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hourCycle: "h23"
        });
    } catch {
        throw new Error(`Invalid AP_TIME_ZONE "${timeZone}". Use a valid IANA timezone.`);
    }
}

function getLocalParts(timestamp, formatter) {
    const parts = Object.fromEntries(
        formatter.formatToParts(new Date(timestamp))
            .filter(part => part.type != "literal")
            .map(part => [part.type, Number(part.value)])
    );
    return {
        year: parts.year,
        month: parts.month,
        day: parts.day,
        hour: parts.hour,
        minute: parts.minute,
        second: parts.second
    };
}

function addCalendarDays(date, days) {
    const result = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
    return {
        year: result.getUTCFullYear(),
        month: result.getUTCMonth() + 1,
        day: result.getUTCDate()
    };
}

function sameDate(a, b) {
    return a.year == b.year && a.month == b.month && a.day == b.day;
}

function getWallTimeTimestamp(date, time, formatter) {
    const targetTimestamp = Date.UTC(date.year, date.month - 1, date.day, time.hour, time.minute);
    let guess = targetTimestamp;

    for (let i = 0; i < 4; i++) {
        const local = getLocalParts(guess, formatter);
        const localAsUtc = Date.UTC(
            local.year, local.month - 1, local.day,
            local.hour, local.minute, local.second
        );
        const correction = targetTimestamp - localAsUtc;
        if (correction == 0) {
            return guess;
        }
        guess += correction;
    }

    const resolved = getLocalParts(guess, formatter);
    if (sameDate(resolved, date) && resolved.hour == time.hour && resolved.minute == time.minute) {
        return guess;
    }

    // If a DST change skips the requested wall time, use the first valid minute after it.
    let earliest = null;
    const requestedMinute = time.hour * 60 + time.minute;
    for (let timestamp = targetTimestamp - 18 * HOUR_MS;
        timestamp <= targetTimestamp + 18 * HOUR_MS;
        timestamp += MINUTE_MS) {
        const local = getLocalParts(timestamp, formatter);
        if (!sameDate(local, date)) {
            continue;
        }
        const localMinute = local.hour * 60 + local.minute;
        if (localMinute < requestedMinute) {
            continue;
        }
        if (!earliest || localMinute < earliest.localMinute ||
            (localMinute == earliest.localMinute && timestamp < earliest.timestamp)) {
            earliest = { timestamp, localMinute };
        }
    }
    if (earliest) {
        return earliest.timestamp;
    }
    throw new Error("Could not resolve the configured AP award time in the selected timezone.");
}

export function validateApSchedule(time, timeZone) {
    parseDailyTime(time);
    createFormatter(timeZone);
}

export function getNextApGrantAt(now, time, timeZone) {
    const parsedTime = parseDailyTime(time);
    const formatter = createFormatter(timeZone);
    const today = getLocalParts(now, formatter);
    const date = { year: today.year, month: today.month, day: today.day };
    let scheduledAt = getWallTimeTimestamp(date, parsedTime, formatter);
    if (scheduledAt <= now) {
        scheduledAt = getWallTimeTimestamp(addCalendarDays(date, 1), parsedTime, formatter);
    }
    return scheduledAt;
}

export function getMostRecentApGrantAt(now, time, timeZone) {
    const parsedTime = parseDailyTime(time);
    const formatter = createFormatter(timeZone);
    const today = getLocalParts(now, formatter);
    const date = { year: today.year, month: today.month, day: today.day };
    let scheduledAt = getWallTimeTimestamp(date, parsedTime, formatter);
    if (scheduledAt > now) {
        scheduledAt = getWallTimeTimestamp(addCalendarDays(date, -1), parsedTime, formatter);
    }
    return scheduledAt;
}
