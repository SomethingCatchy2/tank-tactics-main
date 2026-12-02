import { saveDB } from "./db.js";

const PLAYER_COLOR_PATTERN = /^#[\da-f]{6}$/i;

export function isValidPlayerColor(color) {
    return typeof color === "string" && PLAYER_COLOR_PATTERN.test(color);
}

export function getPlayerNameColor(uname) {
    const color = globalThis.db?.accounts?.[uname]?.nameColor;
    return isValidPlayerColor(color) ? color : null;
}

export function setPlayerNameColor(uname, color) {
    if (color !== null && !isValidPlayerColor(color)) {
        throw new TypeError("Player name colors must be six-digit hexadecimal colors.");
    }

    const account = globalThis.db.accounts[uname];
    const hadPreviousColor = Object.hasOwn(account, "nameColor");
    const previousColor = account.nameColor;
    if (color === null) {
        delete account.nameColor;
    } else {
        account.nameColor = color;
    }

    try {
        saveDB();
    } catch (error) {
        if (hadPreviousColor) {
            account.nameColor = previousColor;
        } else {
            delete account.nameColor;
        }
        throw error;
    }

    return getPlayerNameColor(uname);
}
