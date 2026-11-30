import { clearInvalidSessions } from "./db.js";

export function getValidSession(sessionId) {
    if (typeof sessionId !== "string" || !sessionId) {
        return null;
    }
    const session = db.sessions[sessionId];
    if (!session || session.expires <= Date.now() || !Object.hasOwn(db.accounts, session.uname)) {
        return null;
    }
    return { sessionId, uname: session.uname };
}

export function getSessionUser(cookies) {
    clearInvalidSessions();
    return getValidSession(cookies.session)?.uname ?? null;
}

export function parseCookies(cookies) {
    if (!cookies) { return {}; }
    const parsed = {};
    for (const pair of cookies.split(";")) {
        const separator = pair.indexOf("=");
        if (separator === -1) {
            continue;
        }
        const name = pair.slice(0, separator).trim();
        if (name) {
            parsed[name] = pair.slice(separator + 1).trim();
        }
    }
    return parsed;
}