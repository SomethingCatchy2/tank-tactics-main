import * as querystring from "node:querystring";
import * as crypto from "node:crypto";
import * as url from "node:url";
import { backupDB, saveDB } from "./db.js";
import { getSessionUser, parseCookies } from "./cookies.js";
import { createPasswordRecord, constantTimeEqual, getAdminPasswordConfig, isAllowedOrigin, verifyPassword } from "./security.js";
import { allowRateLimit } from "./rate_limit.js";
import {
    broadcastGameEnded,
    broadcastGameUpdates,
    broadcastPrivateUpdates,
    broadcastChatRefresh,
    broadcastProfileImageUpdate,
    broadcastChatUserAccess,
    broadcastPlayerJoined,
    closeSessionSockets,
    renamePlayerSockets,
    resetGameSockets
} from "./ws.js";
import { broadcastPlayerListRefresh } from "./list_ws.js";
import { Coord } from "../lib/coord.js";
import Game from "./game.js";
import { beginApGivingInterval, getNextApGrantSchedule, stopApGivingInterval } from "./main.js";
import {
    ChatError,
    createDirectConversation,
    createGroupConversation,
    getAdminChatConversations,
    getAdminChatMessages,
    getChatMessages,
    getChatRestrictions,
    getChatState,
    leaveGroupConversation,
    removeChatUser,
    renameChatUser,
    setChatBlock,
    setChatRestrictions
} from "./chat.js";
import { createEmptyChatData } from "./chat_data.js";
import {
    ProfileImageError,
    getProfileImageVersion,
    readProfileImage,
    removeAllProfileImages,
    removeProfileImage,
    saveProfileImage
} from "./profile_image.js";
import {
    getPlayerNameColor,
    isValidPlayerColor,
    setPlayerNameColor
} from "./player_color.js";

const COOKIE_EXPIRY = 2 * 24 * 60 * 60 * 1000;
const ADMIN_SESSION_EXPIRY = 4 * 60 * 60 * 1000;
const RESERVED_USERNAMES = new Set(["__proto__", "constructor", "prototype"]);
const REGISTRATION_TICKET_DURATION = 48 * 60 * 60 * 1000;
const reservedRegistrationTickets = new Set();
const TEST_USER_NAMES = [
    "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
    "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen",
    "Eighteen", "Nineteen", "Twenty"
].map(number => `hahahaFish${number}`);
const genUuid = () => crypto.randomUUID();
const adminSessions = new Map();

function sessionCookie(session, expires) {
    const secure = process.env.COOKIE_SECURE !== "false" ? "; Secure" : "";
    return `session=${session}; Max-Age=${COOKIE_EXPIRY / 1000}; Expires=${expires.toUTCString()}; Path=/; HttpOnly; SameSite=Strict${secure}`;
}

function clearSessionCookie() {
    const secure = process.env.COOKIE_SECURE !== "false" ? "; Secure" : "";
    return `session=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; HttpOnly; SameSite=Strict${secure}`;
}

function listUsers() {
    const list = Object.keys(db.accounts).map(name => ({
        name,
        nameColor: getPlayerNameColor(name),
        profileImageVersion: getProfileImageVersion(name),
        hp: db.status !== "registration" ? Game.instance?.players[name]?.hp ?? 0 : 1,
        winner: db.status === "post-game" && Game.instance?.winner === name
    }));
    return { status: 200, data: JSON.stringify(list) };
}

function getRegistrationTickets() {
    const tickets = db.registrationTickets ?? [];
    if (!Array.isArray(tickets) || tickets.some(ticket =>
        !ticket || typeof ticket.id !== "string" ||
        !Number.isSafeInteger(ticket.expiresAt))) {
        throw new Error("Database registration tickets are invalid.");
    }
    const now = Date.now();
    const activeTickets = tickets.filter(ticket => ticket.expiresAt > now);
    if (activeTickets.length !== tickets.length) {
        db.registrationTickets = activeTickets;
        saveDB();
    }
    return activeTickets;
}

function createSession(uname) {
    const sessionId = genUuid();
    const expires = new Date(Date.now() + COOKIE_EXPIRY);
    db.sessions[sessionId] = { uname, expires: Number(expires) };
    saveDB();
    return { status: 204, setCookies: [sessionCookie(sessionId, expires)] };
}

function parseFormBody(req) {
    if (!req.body || !req.headers["content-type"]?.startsWith("application/x-www-form-urlencoded")) {
        return null;
    }
    return querystring.parse(req.body);
}

function parseJsonBody(req) {
    if (!req.body || req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
        return null;
    }
    try {
        return JSON.parse(req.body);
    } catch {
        return null;
    }
}

function normalizeUsername(username) {
    return typeof username === "string"
        ? username.normalize("NFC").trim().replace(/\s+/gu, " ")
        : username;
}

function isValidUsername(username) {
    return typeof username === "string" &&
        Array.from(username).length <= 100 &&
        /^[\p{L}\p{M}\p{N} _.'’\-]+$/u.test(username) &&
        !RESERVED_USERNAMES.has(username);
}

function isValidCredentials(form) {
    return form && typeof form.uname === "string" &&
        typeof form.passwd === "string" &&
        Array.from(form.uname).length > 0 && Array.from(form.uname).length <= 100 &&
        form.passwd.length > 0 && form.passwd.length <= 1024;
}

async function register(form, cookies) {
    if (getSessionUser(cookies)) {
        return { status: 400, data: "You can't register when you're logged in." };
    }
    const uname = normalizeUsername(form?.uname);
    const passwd = form?.passwd;
    if (!isValidCredentials({ uname, passwd })) {
        return { status: 400, data: "Must provide a username and password in the request body." };
    }
    if (!isValidUsername(uname)) {
        return { status: 400, data: "Username doesn't match requirements." };
    }
    if (Object.hasOwn(db.accounts, uname)) {
        return { status: 400, data: "Username is taken." };
    }
    if (passwd.length < 12) {
        return { status: 400, data: "Password should be at least 12 characters long." };
    }

    let ticket = null;
    if (db.status === "in-game") {
        if (!Game.instance || Game.instance.gameOver) {
            return { status: 409, data: "Registration is not open for this game." };
        }
        ticket = getRegistrationTickets().find(candidate =>
            !reservedRegistrationTickets.has(candidate.id));
        if (!ticket) {
            return { status: 409, data: "There are no open registration tickets." };
        }
        if (Game.instance.getAvailableSpaceCount() === 0) {
            return { status: 409, data: "There are no unoccupied spaces left on the board." };
        }
        reservedRegistrationTickets.add(ticket.id);
    } else if (db.status !== "registration") {
        return { status: 409, data: "Registration is currently closed." };
    }

    try {
        const passwordRecord = await createPasswordRecord(passwd);
        if (ticket) {
            const stillOpen = db.status === "in-game" &&
                Game.instance && !Game.instance.gameOver &&
                getRegistrationTickets().some(candidate => candidate.id === ticket.id);
            if (!stillOpen) {
                return { status: 409, data: "That registration ticket is no longer available." };
            }
            if (Object.hasOwn(db.accounts, uname)) {
                return { status: 400, data: "Username is taken." };
            }
            const player = Game.instance.addPlayer(uname);
            if (!player) {
                return { status: 409, data: "There are no unoccupied spaces left on the board." };
            }
            db.accounts[uname] = { uname, ...passwordRecord };
            db.registrationTickets = getRegistrationTickets()
                .filter(candidate => candidate.id !== ticket.id);
            saveDB();
            broadcastPlayerJoined(player);
            broadcastChatRefresh(Object.keys(db.accounts));
            broadcastPlayerListRefresh();
        } else {
            if (db.status !== "registration") {
                return { status: 409, data: "Registration is currently closed." };
            }
            db.accounts[uname] = { uname, ...passwordRecord };
            saveDB();
        }
        return createSession(uname);
    } finally {
        if (ticket) reservedRegistrationTickets.delete(ticket.id);
    }
}

async function login(form, cookies) {
    if (getSessionUser(cookies)) {
        return { status: 400, data: "You have already logged in. Not sure how you are seeing this error." };
    }
    const uname = normalizeUsername(form?.uname);
    const passwd = form?.passwd;
    if (!isValidCredentials({ uname, passwd })) {
        return { status: 400, data: "Must provide a username and password in the request body. You shouldn't be seeing this error..." };
    }
    const account = Object.hasOwn(db.accounts, uname) ? db.accounts[uname] : null;
    const verification = account
        ? await verifyPassword(passwd, account)
        : { valid: false, needsRehash: false };
    if (!verification.valid) {
        return { status: 401, data: "yeeeahhh, either your password OR your username is wrong. I'm not telling which though." };
    }

    if (verification.needsRehash) {
        Object.assign(account, await createPasswordRecord(passwd));
        saveDB();
    }
    return createSession(account.uname);
}

function logout(cookies) {
    const sessionId = cookies.session;
    if (!sessionId || !db.sessions[sessionId]) {
        return { status: 401, data: "Not logged in.", setCookies: [clearSessionCookie()] };
    }
    closeSessionSockets(sessionId);
    delete db.sessions[sessionId];
    saveDB();
    return { status: 200, data: "Removed session.", setCookies: [clearSessionCookie()] };
}

function whoami(cookies) {
    return { status: 200, data: JSON.stringify(getSessionUser(cookies)) };
}

function unregister(cookies) {
    const uname = getSessionUser(cookies);
    if (!uname) {
        return { status: 401, data: "Not logged in.", setCookies: [clearSessionCookie()] };
    }
    for (const [sessionId, session] of Object.entries(db.sessions)) {
        if (session.uname === uname) {
            closeSessionSockets(sessionId);
            delete db.sessions[sessionId];
        }
    }
    removeProfileImage(uname);
    delete db.accounts[uname];
    removeChatUser(uname);
    saveDB();
    return { status: 200, data: "Unregistered.", setCookies: [clearSessionCookie()] };
}

function startGame() {
    if (db.status !== "registration") {
        return { status: 400, data: "You can only start the game while in the registration stage." };
    }
    if (Object.keys(db.accounts).length < 2) {
        return { status: 400, data: "At least two accounts are required to start a game." };
    }

    db.status = "in-game";
    Game.instance = new Game(Object.keys(db.accounts));
    db.registrationTickets = [];
    db.firstGaveOutAP = null;
    db.lastGaveOutAP = null;
    saveDB();
    beginApGivingInterval();
    return { status: 201, data: "Game started." };
}

function adminCookie(token) {
    const expires = new Date(Date.now() + ADMIN_SESSION_EXPIRY);
    const secure = process.env.COOKIE_SECURE !== "false" ? "; Secure" : "";
    return `admin_session=${token}; Max-Age=${ADMIN_SESSION_EXPIRY / 1000}; Expires=${expires.toUTCString()}; Path=/api/admin; HttpOnly; SameSite=Strict${secure}`;
}

function clearAdminCookie() {
    const secure = process.env.COOKIE_SECURE !== "false" ? "; Secure" : "";
    return `admin_session=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/api/admin; HttpOnly; SameSite=Strict${secure}`;
}

function adminSession(cookies) {
    const token = cookies.admin_session;
    const session = typeof token === "string" ? adminSessions.get(token) : null;
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
        adminSessions.delete(token);
        return null;
    }
    return token;
}

function adminJson(status, message, additional = {}) {
    return {
        status,
        data: JSON.stringify({ message, ...additional }),
        contentType: "application/json; charset=utf-8"
    };
}

function adminLogin(form) {
    if (typeof form?.password !== "string" || form.password.length > 1024 ||
        !constantTimeEqual(form.password, getAdminPasswordConfig())) {
        return adminJson(401, "Invalid administrator password.");
    }
    const now = Date.now();
    for (const [token, session] of adminSessions) {
        if (session.expiresAt <= now) adminSessions.delete(token);
    }
    if (adminSessions.size >= 8) {
        return adminJson(429, "Too many active administrator sessions. Log out another session first.");
    }
    const token = crypto.randomBytes(32).toString("base64url");
    adminSessions.set(token, { expiresAt: now + ADMIN_SESSION_EXPIRY });
    return {
        ...adminJson(200, "Signed in."),
        setCookies: [adminCookie(token)]
    };
}

function adminState() {
    const registrationTickets = db.status === "in-game" ? getRegistrationTickets() : [];
    const availableSpaces = db.status === "in-game" && Game.instance
        ? Game.instance.getAvailableSpaceCount()
        : 0;
    const players = db.status === "registration"
        ? Object.keys(db.accounts).map(name => ({
            name,
            profileImageVersion: getProfileImageVersion(name),
            ...getChatRestrictions(name)
        }))
        : Object.values(Game.instance?.players || {}).map(player => ({
            name: player.name,
            hp: player.hp,
            ap: player.ap,
            range: player.range,
            pos: player.pos,
            profileImageVersion: getProfileImageVersion(player.name),
            ...getChatRestrictions(player.name)
        }));
    return adminJson(200, "Current game state.", {
        status: db.status,
        dim: Game.instance?.dim ?? null,
        players,
        registrationTickets,
        availableSpaces
    });
}

function adminOpenRegistrationTickets(form) {
    if (db.status !== "in-game" || !Game.instance || Game.instance.gameOver) {
        return adminJson(400, "Registration tickets can only be opened during an active game.");
    }
    const count = Number(form?.count);
    if (!Number.isSafeInteger(count) || count < 1) {
        return adminJson(400, "Choose a positive whole number of registration tickets.");
    }
    const existingTickets = getRegistrationTickets();
    const availableSpaces = Game.instance.getAvailableSpaceCount() - existingTickets.length;
    if (count > availableSpaces) {
        return adminJson(400, `Only ${Math.max(0, availableSpaces)} more registration ticket(s) fit on the current board.`);
    }

    const expiresAt = Date.now() + REGISTRATION_TICKET_DURATION;
    const tickets = Array.from({ length: count }, () => ({
        id: crypto.randomUUID(),
        expiresAt
    }));
    db.registrationTickets = [...existingTickets, ...tickets];
    saveDB();
    return adminJson(201, `Opened ${count} registration ticket(s). They expire in 48 hours.`, {
        registrationTickets: db.registrationTickets,
        availableSpaces: Game.instance.getAvailableSpaceCount()
    });
}

function adminCloseRegistrationTickets() {
    if (db.status !== "in-game") {
        return adminJson(400, "Registration tickets can only be closed during an active game.");
    }
    const tickets = getRegistrationTickets();
    db.registrationTickets = [];
    saveDB();
    return adminJson(200, `Closed ${tickets.length} registration ticket(s).`);
}

async function adminPopulateTestUsers() {
    if (db.status !== "registration") {
        return adminJson(400, "Test accounts can only be added during registration.");
    }
    const existingUsers = TEST_USER_NAMES.filter(name => Object.hasOwn(db.accounts, name));
    if (existingUsers.length) {
        return adminJson(409, "Some test usernames already exist. No accounts were added.", {
            users: existingUsers
        });
    }

    const accounts = {};
    for (const uname of TEST_USER_NAMES) {
        accounts[uname] = { uname, ...await createPasswordRecord(uname) };
    }
    Object.assign(db.accounts, accounts);
    saveDB();
    return adminJson(201, "Added 20 test accounts. Each password matches its username.", {
        users: TEST_USER_NAMES
    });
}

function chatResult(action) {
    try {
        return {
            status: 200,
            data: JSON.stringify(action()),
            contentType: "application/json; charset=utf-8"
        };
    } catch (error) {
        if (error instanceof ChatError) {
            return { status: error.status, data: error.message };
        }
        throw error;
    }
}

function playerChatResult(action) {
    if (db.status === "registration") {
        return { status: 409, data: "Chat is available after the game starts." };
    }
    return chatResult(action);
}

function adminChatRestrictions(form) {
    try {
        if (!["true", "false"].includes(form?.muted) ||
            !["true", "false"].includes(form?.accessRevoked)) {
            throw new ChatError(400, "Provide valid chat restriction settings.");
        }
        const restrictions = setChatRestrictions(form?.player, {
            muted: form?.muted === "true",
            accessRevoked: form?.accessRevoked === "true"
        });
        broadcastChatUserAccess(form.player);
        return adminJson(200, `Updated chat access for ${form.player}.`, restrictions);
    } catch (error) {
        if (error instanceof ChatError) {
            return adminJson(error.status, error.message);
        }
        throw error;
    }
}

function adminStart() {
    const result = startGame();
    return adminJson(result.status, result.data);
}

function finishAdminChanges(changes) {
    const privateChanges = changes.filter(change => change.stat === "vote");
    const publicChanges = changes.filter(change => change.stat !== "vote");
    if (Game.instance.gameOver) {
        db.status = "post-game";
        db.registrationTickets = [];
        stopApGivingInterval();
    }
    saveDB();
    broadcastGameUpdates(publicChanges);
    broadcastPrivateUpdates(privateChanges);
    if (Game.instance.gameOver) broadcastGameEnded();
}

function adminGiveAp(form) {
    if (db.status !== "in-game" || !Game.instance) {
        return adminJson(400, "A game is not currently in progress.");
    }
    const amount = Number(form?.amount);
    const attempt = Game.instance.adminGiveAp(form?.player, amount);
    if (!attempt.success) return adminJson(400, attempt.result);
    finishAdminChanges(attempt.result);
    return adminJson(200, `Granted ${amount} AP to ${form.player}.`);
}

function adminMove(form) {
    if (db.status !== "in-game" || !Game.instance) {
        return adminJson(400, "A game is not currently in progress.");
    }
    const row = Number(form?.row);
    const column = Number(form?.column);
    if (!Number.isInteger(row) || !Number.isInteger(column)) {
        return adminJson(400, "Row and column must be whole numbers.");
    }
    const attempt = Game.instance.adminMove(form?.player, new Coord(row, column));
    if (!attempt.success) return adminJson(400, attempt.result);
    finishAdminChanges(attempt.result);
    return adminJson(200, `Moved ${form.player}.`);
}

function adminKill(form) {
    if (db.status !== "in-game" || !Game.instance) {
        return adminJson(400, "A game is not currently in progress.");
    }
    const attempt = Game.instance.adminKill(form?.player);
    if (!attempt.success) return adminJson(400, attempt.result);
    finishAdminChanges(attempt.result);
    return adminJson(200, `Eliminated ${form.player}.`);
}

function adminEndGame() {
    if (db.status !== "in-game" || !Game.instance) {
        return adminJson(400, "A game is not currently in progress.");
    }
    Game.instance.gameOver = true;
    Game.instance.winner = null;
    db.status = "post-game";
    db.registrationTickets = [];
    stopApGivingInterval();
    saveDB();
    broadcastGameEnded();
    return adminJson(200, "Game ended. No winner was declared.");
}

function adminRemovePlayer(form) {
    const player = form?.player;
    if (db.status !== "registration") {
        return adminJson(400, "Accounts can only be removed during registration.");
    }
    if (typeof player !== "string" || !Object.hasOwn(db.accounts, player)) {
        return adminJson(404, "That account does not exist.");
    }
    for (const [sessionId, session] of Object.entries(db.sessions)) {
        if (session.uname === player) {
            closeSessionSockets(sessionId);
            delete db.sessions[sessionId];
        }
    }
    removeProfileImage(player);
    delete db.accounts[player];
    removeChatUser(player);
    saveDB();
    return adminJson(200, `Removed the ${player} account.`);
}

function adminRenamePlayer(form) {
    const player = form?.player;
    const newName = normalizeUsername(form?.newName);
    if (db.status !== "registration") {
        return adminJson(400, "Accounts can only be renamed during registration.");
    }
    if (typeof player !== "string" || !Object.hasOwn(db.accounts, player)) {
        return adminJson(404, "That account does not exist.");
    }
    if (!isValidUsername(newName)) {
        return adminJson(400, "The new name does not match the username requirements.");
    }
    if (newName === player) {
        return adminJson(400, "Choose a different name.");
    }
    if (Object.hasOwn(db.accounts, newName)) {
        return adminJson(409, "That username is already taken.");
    }

    for (const [sessionId, session] of Object.entries(db.sessions)) {
        if (session.uname === player) {
            session.uname = newName;
        }
    }
    renamePlayerSockets(player, newName);
    const account = db.accounts[player];
    account.uname = newName;
    db.accounts[newName] = account;
    delete db.accounts[player];
    renameChatUser(player, newName);
    saveDB();
    return adminJson(200, `Renamed ${player} to ${newName}.`);
}

function adminProfileImage(req, player, dataUrl) {
    if (typeof player !== "string" || !Object.hasOwn(db.accounts, player)) {
        return adminJson(404, "That account does not exist.");
    }
    if (!applyRateLimit(req, "profileImage", player)) {
        return adminJson(429, "Too many profile picture updates. Try again later.");
    }
    const version = saveProfileImage(player, dataUrl);
    broadcastChatRefresh(Object.keys(db.accounts));
    broadcastProfileImageUpdate(player, version);
    return adminJson(200, `Updated ${player}'s profile picture.`, { version });
}

function adminRemoveProfileImage(form) {
    const player = form?.player;
    if (typeof player !== "string" || !Object.hasOwn(db.accounts, player)) {
        return adminJson(404, "That account does not exist.");
    }
    removeProfileImage(player);
    broadcastChatRefresh(Object.keys(db.accounts));
    broadcastProfileImageUpdate(player, null);
    return adminJson(200, `Removed ${player}'s profile picture.`);
}

function adminReset(form) {
    if (form?.confirmation !== "RESET") {
        return adminJson(400, 'Type "RESET" to confirm clearing all accounts and game data.');
    }
    saveDB();
    backupDB();
    removeAllProfileImages();
    stopApGivingInterval();
    resetGameSockets();
    db.status = "registration";
    db.registrationTickets = [];
    db.accounts = {};
    db.sessions = {};
    db.gameState = null;
    db.firstGaveOutAP = null;
    db.lastGaveOutAP = null;
    db.chat = createEmptyChatData();
    Game.instance = null;
    adminSessions.clear();
    saveDB();
    return {
        ...adminJson(200, "Database reset. A private backup was saved as db.json.backup."),
        setCookies: [clearAdminCookie()]
    };
}

function rateLimitKey(req, action, scope) {
    let address = req.socket.remoteAddress || "unknown";
    if (process.env.TRUST_PROXY === "true") {
        const forwardedAddress = req.headers["x-forwarded-for"]?.split(",").at(-1)?.trim();
        if (forwardedAddress && forwardedAddress.length <= 64) {
            address = forwardedAddress;
        }
    }
    const scopedKey = typeof scope === "string" && scope.length > 0 && scope.length <= 100
        ? `:${scope}`
        : "";
    return `${action}:${address}${scopedKey}`;
}

function applyRateLimit(req, action, scope) {
    const policy = action === "login"
        ? { limit: 20, windowMs: 15 * 60 * 1000 }
        : action === "register"
            ? { limit: 12, windowMs: 60 * 60 * 1000 }
            : action === "profileImage"
                ? { limit: 10, windowMs: 15 * 60 * 1000 }
                : action === "playerColor"
                    ? { limit: 30, windowMs: 5 * 60 * 1000 }
                    : action === "adminLogin"
                        ? { limit: 5, windowMs: 15 * 60 * 1000 }
                        : { limit: 5, windowMs: 15 * 60 * 1000 };
    return allowRateLimit(rateLimitKey(req, action, scope), policy.limit, policy.windowMs);
}

/**
 * @param {url.UrlWithStringQuery} parsed
 * @param {import("node:http").IncomingMessage} req
 * @param {import("node:http").ServerResponse} res
 */
export default async function apiEndpoint(parsed, req, res) {
    const endpoint = parsed.pathname.slice(5);
    const cookies = parseCookies(req.headers.cookie);
    let result;

    try {
        const isMutation = ["POST", "PUT", "PATCH", "DELETE"].includes(req.method);
        const isAdminMutation = (endpoint.startsWith("admin/") || endpoint === "startGame") && isMutation;
        if (isAdminMutation && !isAllowedOrigin(req.headers.origin)) {
            result = { status: 403, data: "Request origin is not allowed." };
        } else if (isMutation && req.headers.origin && !isAllowedOrigin(req.headers.origin)) {
            result = { status: 403, data: "Request origin is not allowed." };
        } else if (endpoint.startsWith("admin/") && endpoint !== "admin/login" &&
            isMutation && !adminSession(cookies)) {
            result = {
                ...adminJson(401, "Administrator sign-in required."),
                setCookies: [clearAdminCookie()]
            };
        } else if (endpoint === "list_users" && req.method === "GET") {
            result = listUsers();
        } else if (endpoint === "registration-tickets" && req.method === "GET") {
            const available = db.status === "in-game" && Game.instance && !Game.instance.gameOver
                ? getRegistrationTickets().filter(ticket => !reservedRegistrationTickets.has(ticket.id)).length
                : 0;
            result = {
                status: 200,
                data: JSON.stringify({ available }),
                contentType: "application/json; charset=utf-8"
            };
        } else if (endpoint === "register" && req.method === "POST" &&
            ["registration", "in-game"].includes(db.status)) {
            const form = parseFormBody(req);
            if (!applyRateLimit(req, "register")) {
                result = { status: 429, data: "Allllllright, I am not letting anymore people register for a few minutes. Come back later." };
            } else {
                result = await register(form, cookies);
            }
        } else if (endpoint === "register" && req.method === "POST") {
            result = { status: 409, data: "Registration is currently closed." };
        } else if (endpoint === "login" && req.method === "POST") {
            const form = parseFormBody(req);
            const uname = normalizeUsername(form?.uname);
            if (!applyRateLimit(req, "login", uname)) {
                result = { status: 429, data: "OKAY OAKY chill out. Look bud, you've got your user/password wrong like 50 times in a row. I ain't letting do anything for a couple minutes." };
            } else {
                result = await login(form, cookies);
            }
        } else if (endpoint === "logout" && req.method === "DELETE") {
            result = logout(cookies);
        } else if (endpoint === "whoami" && req.method === "GET") {
            result = whoami(cookies);
        } else if (endpoint === "profile-image/state" && req.method === "GET") {
            const uname = getSessionUser(cookies);
            result = uname
                ? {
                    status: 200,
                    data: JSON.stringify({ version: getProfileImageVersion(uname) }),
                    contentType: "application/json; charset=utf-8"
                }
                : { status: 401, data: "Sign in to manage your profile picture." };
        } else if (endpoint === "player-color/state" && req.method === "GET") {
            const uname = getSessionUser(cookies);
            result = uname
                ? {
                    status: 200,
                    data: JSON.stringify({ color: getPlayerNameColor(uname) }),
                    contentType: "application/json; charset=utf-8"
                }
                : { status: 401, data: "Sign in to manage your name color." };
        } else if (endpoint === "player-color" && req.method === "PUT") {
            const uname = getSessionUser(cookies);
            const body = parseJsonBody(req);
            if (!uname) {
                result = { status: 401, data: "Sign in to change your name color." };
            } else if (!body || (body.color !== null && !isValidPlayerColor(body.color))) {
                result = { status: 400, data: "Please choose a real life for real cool color. I can't do that one specifically." };
            } else if (!applyRateLimit(req, "playerColor")) {
                result = { status: 429, data: "STOP. you have changed the color like a million times. Come back like 5 minutes if really need to change it again." };
            } else {
                const color = setPlayerNameColor(uname, body.color);
                broadcastChatRefresh(Object.keys(db.accounts));
                result = {
                    status: 200,
                    data: JSON.stringify({ color }),
                    contentType: "application/json; charset=utf-8"
                };
            }
        } else if (endpoint === "public-profile-image" && req.method === "GET") {
            const params = new URLSearchParams(parsed.query || "");
            const player = params.get("player");
            if (typeof player !== "string" || !Object.hasOwn(db.accounts, player)) {
                result = { status: 404, data: "Profile picture not found." };
            } else {
                const image = readProfileImage(player, params.get("v"));
                result = image
                    ? {
                        status: 200,
                        data: image.data,
                        contentType: image.contentType,
                        cacheControl: "public, max-age=3600, immutable"
                    }
                    : { status: 404, data: "Profile picture not found." };
            }
        } else if (endpoint === "profile-image" && req.method === "GET") {
            const uname = getSessionUser(cookies);
            const params = new URLSearchParams(parsed.query || "");
            const player = params.get("player");
            if (!uname) {
                result = { status: 401, data: "Sign in to view profile pictures." };
            } else if (typeof player !== "string" || !Object.hasOwn(db.accounts, player)) {
                result = { status: 404, data: "Profile picture not found." };
            } else {
                const image = readProfileImage(player, params.get("v"));
                result = image
                    ? {
                        status: 200,
                        data: image.data,
                        contentType: image.contentType,
                        cacheControl: "private, max-age=3600, immutable"
                    }
                    : { status: 404, data: "Profile picture not found." };
            }
        } else if (endpoint === "profile-image" && req.method === "PUT") {
            const uname = getSessionUser(cookies);
            const body = parseJsonBody(req);
            if (!uname) {
                result = { status: 401, data: "if you sign in, your can add a profile." };
            } else if (!body || typeof body.dataUrl !== "string") {
                result = { status: 400, data: "I need a PNG or JPG. I can't read other files. (I'm british)" };
            } else if (!applyRateLimit(req, "profileImage")) {
                result = { status: 429, data: "Chill out please. That's enough changes to your profile picture." };
            } else {
                const version = saveProfileImage(uname, body.dataUrl);
                broadcastChatRefresh(Object.keys(db.accounts));
                broadcastProfileImageUpdate(uname, version);
                result = {
                    status: 200,
                    data: JSON.stringify({ version }),
                    contentType: "application/json; charset=utf-8"
                };
            }
        } else if (endpoint === "profile-image" && req.method === "DELETE") {
            const uname = getSessionUser(cookies);
            if (!uname) {
                result = { status: 401, data: "Sign in to remove your profile picture." };
            } else {
                removeProfileImage(uname);
                broadcastChatRefresh(Object.keys(db.accounts));
                broadcastProfileImageUpdate(uname, null);
                result = { status: 200, data: "Profile picture removed." };
            }
        } else if (endpoint === "unregister" && req.method === "DELETE" && db.status === "registration") {
            result = unregister(cookies);
        } else if (endpoint === "getGameState" && req.method === "GET") {
            result = { status: 200, data: db.status };
        } else if (endpoint === "nextApGrant" && req.method === "GET") {
            result = db.status === "in-game"
                ? {
                    status: 200,
                    data: JSON.stringify(getNextApGrantSchedule()),
                    contentType: "application/json; charset=utf-8"
                }
                : { status: 409, data: "the game isn't going yet." };
        } else if (endpoint === "chat/state" && req.method === "GET") {
            const uname = getSessionUser(cookies);
            result = uname
                ? playerChatResult(() => getChatState(uname))
                : { status: 401, data: "Sign in to use chat." };
        } else if (endpoint === "chat/messages" && req.method === "GET") {
            const uname = getSessionUser(cookies);
            const params = new URLSearchParams(parsed.query || "");
            result = uname
                ? playerChatResult(() => getChatMessages(
                    uname,
                    params.get("conversationId"),
                    params.get("before")
                ))
                : { status: 401, data: "Sign in to use chat." };
        } else if (endpoint === "chat/dm" && req.method === "POST") {
            const uname = getSessionUser(cookies);
            const form = parseFormBody(req);
            result = uname
                ? playerChatResult(() => {
                    const conversation = createDirectConversation(uname, form?.target);
                    broadcastChatRefresh(conversation.members);
                    return conversation;
                })
                : { status: 401, data: "Sign in to use chat." };
        } else if (endpoint === "chat/group" && req.method === "POST") {
            const uname = getSessionUser(cookies);
            const form = parseFormBody(req);
            result = uname
                ? playerChatResult(() => {
                    let members;
                    try {
                        members = JSON.parse(form?.members || "");
                    } catch {
                        throw new ChatError(400, "Choose valid group members.");
                    }
                    const conversation = createGroupConversation(uname, form?.name, members);
                    broadcastChatRefresh(conversation.members);
                    return conversation;
                })
                : { status: 401, data: "Sign in to use chat." };
        } else if (endpoint === "chat/leave" && req.method === "POST") {
            const uname = getSessionUser(cookies);
            const form = parseFormBody(req);
            result = uname
                ? playerChatResult(() => {
                    const conversation = leaveGroupConversation(uname, form?.conversationId);
                    broadcastChatRefresh([...conversation.members, uname]);
                    return conversation;
                })
                : { status: 401, data: "Sign in to use chat." };
        } else if (endpoint === "chat/block" && req.method === "POST") {
            const uname = getSessionUser(cookies);
            const form = parseFormBody(req);
            result = uname
                ? playerChatResult(() => {
                    const blocked = form?.blocked === "true"
                        ? true
                        : form?.blocked === "false"
                            ? false
                            : null;
                    const blockedUsers = setChatBlock(uname, form?.target, blocked);
                    broadcastChatRefresh([uname, form.target]);
                    return { blockedUsers };
                })
                : { status: 401, data: "Sign in to use chat." };
        } else if (endpoint === "admin/session" && req.method === "GET") {
            result = adminJson(200, "Session status.", { authenticated: Boolean(adminSession(cookies)) });
        } else if (endpoint === "admin/login" && req.method === "POST") {
            if (!applyRateLimit(req, "adminLogin")) {
                result = adminJson(429, "Too many administrator sign-in attempts. Try again later.");
            } else {
                result = adminLogin(parseFormBody(req));
            }
        } else if (endpoint === "admin/state" && req.method === "GET") {
            if (!adminSession(cookies)) {
                result = adminJson(401, "Administrator sign-in required.");
            } else {
                result = adminState();
            }
        } else if (endpoint === "admin/chat-restrictions" && req.method === "POST") {
            result = adminChatRestrictions(parseFormBody(req));
        } else if (endpoint === "admin/chat/conversations" && req.method === "GET") {
            result = adminSession(cookies)
                ? adminJson(200, "Chat conversations.", {
                    conversations: getAdminChatConversations()
                })
                : adminJson(401, "Administrator sign-in required.");
        } else if (endpoint === "admin/chat/messages" && req.method === "GET") {
            if (!adminSession(cookies)) {
                result = adminJson(401, "Administrator sign-in required.");
            } else {
                const params = new URLSearchParams(parsed.query || "");
                result = chatResult(() => getAdminChatMessages(
                    params.get("conversationId"),
                    params.get("before")
                ));
            }
        } else if (endpoint === "admin/logout" && req.method === "POST") {
            adminSessions.delete(cookies.admin_session);
            result = {
                ...adminJson(200, "Signed out."),
                setCookies: [clearAdminCookie()]
            };
        } else if (endpoint === "admin/start" && req.method === "POST") {
            result = adminStart();
        } else if (endpoint === "admin/registration-tickets" && req.method === "POST") {
            result = adminOpenRegistrationTickets(parseFormBody(req));
        } else if (endpoint === "admin/registration-tickets/close" && req.method === "POST") {
            result = adminCloseRegistrationTickets();
        } else if (endpoint === "admin/populate-test-users" && req.method === "POST") {
            result = await adminPopulateTestUsers();
        } else if (endpoint === "admin/end" && req.method === "POST") {
            result = adminEndGame();
        } else if (endpoint === "admin/ap" && req.method === "POST") {
            result = adminGiveAp(parseFormBody(req));
        } else if (endpoint === "admin/move" && req.method === "POST") {
            result = adminMove(parseFormBody(req));
        } else if (endpoint === "admin/kill" && req.method === "POST") {
            result = adminKill(parseFormBody(req));
        } else if (endpoint === "admin/remove-player" && req.method === "POST") {
            result = adminRemovePlayer(parseFormBody(req));
        } else if (endpoint === "admin/rename-player" && req.method === "POST") {
            result = adminRenamePlayer(parseFormBody(req));
        } else if (endpoint === "admin/profile-image" && req.method === "PUT") {
            const body = parseJsonBody(req);
            result = body && typeof body.player === "string" && typeof body.dataUrl === "string"
                ? adminProfileImage(req, body.player, body.dataUrl)
                : adminJson(400, "Provide a player and a valid profile picture.");
        } else if (endpoint === "admin/profile-image" && req.method === "DELETE") {
            result = adminRemoveProfileImage(parseFormBody(req));
        } else if (endpoint === "admin/reset" && req.method === "POST") {
            result = adminReset(parseFormBody(req));
        } else if (endpoint.startsWith("admin/")) {
            result = adminJson(404, "Administrator endpoint not found.");
        } else if (endpoint === "startGame" && req.method === "POST") {
            result = { status: 404, data: "Use the administrator control panel to start the game." };
        } else {
            result = { status: 404, data: "Error 404: Not found." };
        }
    } catch (error) {
        if (error instanceof ProfileImageError) {
            result = { status: error.status, data: error.message };
        } else {
            console.error("API operation failed:", error.message);
            result = { status: 500, data: "The request could not be completed." };
        }
    }

    res.setHeader("Cache-Control", result.cacheControl || "no-store");
    if (result.setCookies) {
        res.setHeader("Set-Cookie", result.setCookies);
    }
    if (result.contentType) {
        res.setHeader("Content-Type", result.contentType);
    }
    res.writeHead(result.status);
    res.end(result.data ?? "");
}
