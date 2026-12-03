import * as crypto from "node:crypto";
import { saveDB } from "./db.js";
import Game from "./game.js";
import { getProfileImageVersion } from "./profile_image.js";
import { getPlayerNameColor } from "./player_color.js";

export const MAX_CHAT_MESSAGE_LENGTH = 8000;
const MESSAGE_PAGE_SIZE = 100;

export class ChatError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function chatData() {
    return db.chat;
}

export function syncJuryChatMembers() {
    const conversation = chatData().conversations.jury;
    const members = Object.values(Game.instance?.players || {})
        .filter(player => player.hp <= 0)
        .map(player => player.name);
    if (members.length === conversation.members.length &&
        members.every((member, index) => member === conversation.members[index])) {
        return false;
    }
    conversation.members = members;
    conversation.updatedAt = Date.now();
    saveDB();
    return true;
}

export function getChatRestrictions(uname) {
    const restriction = Object.hasOwn(chatData().restrictions, uname)
        ? chatData().restrictions[uname]
        : null;
    return {
        muted: restriction?.muted === true,
        accessRevoked: restriction?.accessRevoked === true
    };
}

function assertChatAccess(uname) {
    if (!Object.hasOwn(db.accounts, uname)) {
        throw new ChatError(401, "Sign in to use chat.");
    }
    if (getChatRestrictions(uname).accessRevoked) {
        throw new ChatError(403, "Your chat access has been removed by an administrator.");
    }
}

function isBlocked(first, second) {
    const blocks = chatData().blocks;
    return (Object.hasOwn(blocks, first) && blocks[first].includes(second)) ||
        (Object.hasOwn(blocks, second) && blocks[second].includes(first));
}

function getConversation(conversationId) {
    if (typeof conversationId !== "string" ||
        !Object.hasOwn(chatData().conversations, conversationId)) {
        throw new ChatError(404, "That chat does not exist.");
    }
    return chatData().conversations[conversationId];
}

function canAccessConversation(uname, conversation) {
    if (conversation.type === "main") {
        return Object.hasOwn(db.accounts, uname);
    }
    if (conversation.type === "jury") {
        return conversation.members.includes(uname) &&
            Game.instance?.players?.[uname]?.hp <= 0;
    }
    if (!conversation.members.includes(uname)) {
        return false;
    }
    return conversation.type !== "dm" || !isBlocked(...conversation.members);
}

function assertCanAccessConversation(uname, conversationId) {
    syncJuryChatMembers();
    assertChatAccess(uname);
    const conversation = getConversation(conversationId);
    if (!canAccessConversation(uname, conversation)) {
        throw new ChatError(403, "You do not have access to that chat.");
    }
    return conversation;
}

function getConversationName(conversation, uname) {
    if (conversation.type === "main") {
        return "Main chat";
    }
    if (conversation.type === "dm") {
        return conversation.members.find(member => member !== uname) || "Direct message";
    }
    return conversation.name;
}

function conversationSummary(conversation, uname) {
    if (conversation.type === "jury" && uname !== null &&
        !canAccessConversation(uname, conversation)) {
        return {
            id: conversation.id,
            type: conversation.type,
            name: conversation.name,
            members: [],
            updatedAt: 0,
            lastMessage: null,
            locked: true
        };
    }
    const messages = chatData().messages[conversation.id] || [];
    const lastMessage = messages.at(-1);
    return {
        id: conversation.id,
        type: conversation.type,
        name: getConversationName(conversation, uname),
        members: [...conversation.members],
        updatedAt: conversation.updatedAt,
        lastMessage: lastMessage
            ? {
                sender: lastMessage.sender,
                text: lastMessage.text.slice(0, 100),
                sentAt: lastMessage.sentAt
            }
            : null
    };
}

export function getChatState(uname) {
    syncJuryChatMembers();
    assertChatAccess(uname);
    const restrictions = getChatRestrictions(uname);
    const players = Object.keys(db.accounts)
        .filter(player => player !== uname)
        .map(player => ({
            name: player,
            profileImageVersion: getProfileImageVersion(player),
            blocked: Object.hasOwn(chatData().blocks, uname) &&
                chatData().blocks[uname].includes(player),
            canMessage: !getChatRestrictions(player).accessRevoked && !isBlocked(uname, player)
        }));
    const conversations = Object.values(chatData().conversations)
        .filter(conversation => conversation.type === "jury" ||
            canAccessConversation(uname, conversation))
        .map(conversation => conversationSummary(conversation, uname))
        .sort((a, b) => a.type === "main" ? -1 : b.type === "main" ? 1 : b.updatedAt - a.updatedAt);
    return {
        username: uname,
        nameColors: Object.fromEntries(
            Object.keys(db.accounts).map(player => [player, getPlayerNameColor(player)])
        ),
        profileImages: Object.fromEntries(
            Object.keys(db.accounts).map(player => [player, getProfileImageVersion(player)])
        ),
        players,
        blockedUsers: [...(chatData().blocks[uname] || [])],
        muted: restrictions.muted,
        accessRevoked: restrictions.accessRevoked,
        maxMessageLength: MAX_CHAT_MESSAGE_LENGTH,
        conversations
    };
}

function getMessagePage(messages, beforeId) {
    let end = messages.length;
    if (beforeId) {
        const beforeIndex = messages.findIndex(message => message.id === beforeId);
        if (beforeIndex < 0) {
            throw new ChatError(400, "The chat history cursor is invalid.");
        }
        end = beforeIndex;
    }
    const start = Math.max(0, end - MESSAGE_PAGE_SIZE);
    return {
        messages: messages.slice(start, end),
        hasMore: start > 0
    };
}

export function getChatMessages(uname, conversationId, beforeId) {
    const conversation = assertCanAccessConversation(uname, conversationId);
    return {
        ...getMessagePage(chatData().messages[conversation.id] || [], beforeId),
        conversation: conversationSummary(conversation, uname)
    };
}

function createConversation(type, name, members) {
    const id = crypto.randomUUID();
    const createdAt = Date.now();
    const conversation = { id, type, name, members, createdAt, updatedAt: createdAt };
    chatData().conversations[id] = conversation;
    chatData().messages[id] = [];
    return conversation;
}

export function createDirectConversation(uname, target) {
    assertChatAccess(uname);
    if (typeof target !== "string" || !Object.hasOwn(db.accounts, target) || target === uname) {
        throw new ChatError(400, "Choose another registered player.");
    }
    if (getChatRestrictions(target).accessRevoked) {
        throw new ChatError(403, "That player cannot use chat right now.");
    }
    if (isBlocked(uname, target)) {
        throw new ChatError(403, "A block is active between you and that player.");
    }

    const members = [uname, target].sort();
    let conversation = Object.values(chatData().conversations).find(candidate =>
        candidate.type === "dm" && candidate.members.length === 2 &&
        candidate.members.every(member => members.includes(member)));
    if (!conversation) {
        conversation = createConversation("dm", "", members);
        saveDB();
    }
    return conversationSummary(conversation, uname);
}

export function createGroupConversation(uname, name, memberNames) {
    assertChatAccess(uname);
    if (typeof name !== "string" || name.trim().length < 1 || name.trim().length > 60) {
        throw new ChatError(400, "Group names must be between 1 and 60 characters.");
    }
    if (!Array.isArray(memberNames) || memberNames.length < 1 || memberNames.length > 99 ||
        memberNames.some(member => typeof member !== "string")) {
        throw new ChatError(400, "Choose between 1 and 99 players for a group.");
    }

    const members = [...new Set([uname, ...memberNames])];
    if (members.length !== memberNames.length + 1 ||
        memberNames.some(member => !Object.hasOwn(db.accounts, member) || member === uname)) {
        throw new ChatError(400, "Group members must be different registered players.");
    }
    for (const member of memberNames) {
        if (getChatRestrictions(member).accessRevoked) {
            throw new ChatError(403, "One of the people you picked... is banned from using chat. I won't tell who though hehe");
        }
        if (isBlocked(uname, member)) {
            throw new ChatError(403, "A block is active with one of the selected players.");
        }
    }

    const conversation = createConversation("group", name.trim(), members);
    saveDB();
    return conversationSummary(conversation, uname);
}

export function leaveGroupConversation(uname, conversationId) {
    const conversation = assertCanAccessConversation(uname, conversationId);
    if (conversation.type !== "group") {
        throw new ChatError(400, "Are you trying to leave? Foolish, and impossible. (can't leave chats that aren't groups)");
    }

    conversation.members = conversation.members.filter(member => member !== uname);
    conversation.updatedAt = Date.now();
    saveDB();
    return conversationSummary(conversation, uname);
}

export function setChatBlock(uname, target, blocked) {
    assertChatAccess(uname);
    if (typeof target !== "string" || !Object.hasOwn(db.accounts, target) || target === uname ||
        typeof blocked !== "boolean") {
        throw new ChatError(400, "Choose another registered player and a valid block setting.");
    }

    const blocks = chatData().blocks;
    const current = new Set(Object.hasOwn(blocks, uname) ? blocks[uname] : []);
    if (blocked) {
        current.add(target);
    } else {
        current.delete(target);
    }
    if (current.size) {
        blocks[uname] = [...current];
    } else {
        delete blocks[uname];
    }
    saveDB();
    return [...current];
}

export function setChatRestrictions(uname, restrictions) {
    if (!Object.hasOwn(db.accounts, uname) ||
        typeof restrictions?.muted !== "boolean" ||
        typeof restrictions?.accessRevoked !== "boolean") {
        throw new ChatError(400, "Provide valid chat restrictions for a registered player.");
    }

    if (restrictions.muted || restrictions.accessRevoked) {
        chatData().restrictions[uname] = {
            muted: restrictions.muted,
            accessRevoked: restrictions.accessRevoked
        };
    } else {
        delete chatData().restrictions[uname];
    }
    saveDB();
    return getChatRestrictions(uname);
}

export function removeChatUser(uname) {
    delete chatData().blocks[uname];
    delete chatData().restrictions[uname];
    for (const [blocker, blockedUsers] of Object.entries(chatData().blocks)) {
        const remaining = blockedUsers.filter(blockedUser => blockedUser !== uname);
        if (remaining.length) {
            chatData().blocks[blocker] = remaining;
        } else {
            delete chatData().blocks[blocker];
        }
    }
    const jury = chatData().conversations.jury;
    jury.members = jury.members.filter(member => member !== uname);
}

export function renameChatUser(previousName, newName) {
    const blocks = chatData().blocks;
    if (Object.hasOwn(blocks, previousName)) {
        blocks[newName] = blocks[previousName];
        delete blocks[previousName];
    }
    for (const blockedUsers of Object.values(blocks)) {
        for (let index = 0; index < blockedUsers.length; index++) {
            if (blockedUsers[index] === previousName) {
                blockedUsers[index] = newName;
            }
        }
    }

    const restrictions = chatData().restrictions;
    if (Object.hasOwn(restrictions, previousName)) {
        restrictions[newName] = restrictions[previousName];
        delete restrictions[previousName];
    }
    for (const conversation of Object.values(chatData().conversations)) {
        conversation.members = conversation.members.map(member =>
            member === previousName ? newName : member);
    }
    for (const messages of Object.values(chatData().messages)) {
        for (const message of messages) {
            if (message.sender === previousName) {
                message.sender = newName;
            }
        }
    }
}

export function postChatMessage(uname, conversationId, text) {
    const conversation = assertCanAccessConversation(uname, conversationId);
    if (getChatRestrictions(uname).muted) {
        throw new ChatError(403, "You have lost your first amendment rights in this chat. Sorry pall.");
    }
    if (typeof text !== "string" || text.trim().length === 0) {
        throw new ChatError(400, "Chat messages cannot be empty.");
    }
    if (text.length > MAX_CHAT_MESSAGE_LENGTH) {
        throw new ChatError(413, `Chiillll out! ${MAX_CHAT_MESSAGE_LENGTH} characters is plenty! You don't need more than that.`);
    }

    const message = {
        id: crypto.randomUUID(),
        conversationId: conversation.id,
        sender: uname,
        text,
        sentAt: Date.now()
    };
    chatData().messages[conversation.id].push(message);
    conversation.updatedAt = message.sentAt;
    saveDB();
    return message;
}

export function getChatRecipients(conversationId) {
    syncJuryChatMembers();
    const conversation = getConversation(conversationId);
    return conversation.type === "main" ? Object.keys(db.accounts) : [...conversation.members];
}

export function canReceiveChat(uname, conversationId) {
    syncJuryChatMembers();
    const conversation = chatData().conversations[conversationId];
    return Boolean(
        conversation &&
        !getChatRestrictions(uname).accessRevoked &&
        canAccessConversation(uname, conversation)
    );
}

export function notifyChatUser(uname) {
    return {
        type: "chatAccess",
        ...getChatRestrictions(uname)
    };
}

export function getAdminChatConversations() {
    return Object.values(chatData().conversations)
        .map(conversation => conversationSummary(conversation, null))
        .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getAdminChatMessages(conversationId, beforeId) {
    const conversation = getConversation(conversationId);
    return {
        ...getMessagePage(chatData().messages[conversation.id] || [], beforeId),
        conversation: conversationSummary(conversation, null)
    };
}
