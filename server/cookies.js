export function getSessionUser(cookies) {
    const sessionId = cookies["session"];
    if (typeof sessionId != "string" || !sessionId) {
        return null;
    }
    const session = db.sessions[sessionId];
    if (!session || typeof session != "object" || typeof session.uname != "string" ||
        !Number.isFinite(session.expires) || session.expires <= Date.now() ||
        !db.accounts[session.uname]) {
        return null;
    }
    return session.uname;
}
export function parseCookies(cookies) {
    if (!cookies) { return {}; }
    return cookies
        .split(';')
        .map(e => e.trim())
        .map(e => {
            let a = e.split('=');
            if (a.length == 1) { a.push(true); }
            let o = {};
            o[a[0]] = a[1];
            return o;
        })
        .reduce((acc, el) => ({ ...acc, ...el }), {});
}