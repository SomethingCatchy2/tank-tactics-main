export function createEmptyChatData() {
    const createdAt = Date.now();
    return {
        conversations: {
            main: {
                id: "main",
                type: "main",
                name: "Main chat",
                members: [],
                createdAt,
                updatedAt: createdAt
            }
        },
        messages: { main: [] },
        blocks: {},
        restrictions: {}
    };
}

export function normalizeChatData(chat) {
    const emptyChat = createEmptyChatData();
    const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
    if (chat === undefined) {
        return emptyChat;
    }
    if (!isRecord(chat) || !isRecord(chat.conversations) ||
        !isRecord(chat.messages) || !isRecord(chat.blocks) || !isRecord(chat.restrictions)) {
        throw new Error("Database chat data is invalid.");
    }
    if (!Object.hasOwn(chat.conversations, "main")) {
        chat.conversations.main = emptyChat.conversations.main;
        chat.messages.main = [];
    } else if (!isRecord(chat.conversations.main) ||
        chat.conversations.main.id !== "main" ||
        chat.conversations.main.type !== "main" ||
        !Array.isArray(chat.conversations.main.members) ||
        !Array.isArray(chat.messages.main)) {
        throw new Error("Database main chat data is invalid.");
    }
    for (const [id, conversation] of Object.entries(chat.conversations)) {
        if (!isRecord(conversation) || conversation.id !== id ||
            !["main", "dm", "group"].includes(conversation.type) ||
            !Array.isArray(conversation.members) ||
            !Array.isArray(chat.messages[id])) {
            throw new Error("Database chat conversation data is invalid.");
        }
    }
    for (const blockedUsers of Object.values(chat.blocks)) {
        if (!Array.isArray(blockedUsers) || blockedUsers.some(uname => typeof uname !== "string")) {
            throw new Error("Database chat block data is invalid.");
        }
    }
    for (const restriction of Object.values(chat.restrictions)) {
        if (!isRecord(restriction) ||
            typeof restriction.muted !== "boolean" ||
            typeof restriction.accessRevoked !== "boolean") {
            throw new Error("Database chat restriction data is invalid.");
        }
    }
    return chat;
}
