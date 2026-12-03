const chatShell = document.querySelector("#chatShell");
const chatUnavailable = document.querySelector("#chatUnavailable");
const chatStatus = document.querySelector("#chatStatus");
const chatMenu = document.querySelector("#chatMenu");
const chatMenuButton = document.querySelector("#chatMenuButton");
const createChatMenu = document.querySelector("#createChatMenu");
const createChatButton = document.querySelector("#createChatButton");
const conversationTitle = document.querySelector("#conversationTitle");
const roomRestriction = document.querySelector("#roomRestriction");
const leaveGroupButton = document.querySelector("#leaveGroupButton");
const mainConversation = document.querySelector("#mainConversation");
const juryConversation = document.querySelector("#juryConversation");
const directConversations = document.querySelector("#directConversations");
const groupConversations = document.querySelector("#groupConversations");
const messagesList = document.querySelector("#messages");
const emptyMessages = document.querySelector("#emptyMessages");
const loadOlderButton = document.querySelector("#loadOlderButton");
const messageInput = document.querySelector("#messageInput");
const sendButton = document.querySelector("#sendButton");
const characterCount = document.querySelector("#characterCount");
const dmPlayer = document.querySelector("#dmPlayer");
const blockedPlayers = document.querySelector("#blockedPlayers");
const groupPlayers = document.querySelector("#groupPlayers");
const nameContextMenu = document.querySelector("#nameContextMenu");
const nameContextAction = document.querySelector("#nameContextAction");
const playerColors = new Map();

let chatState = null;
let selectedConversationId = null;
let contextTarget = null;
let socket = null;
let reconnectTimer = null;
let reconnectDelay = 1000;
let pageClosing = false;
let historyLoading = false;
let queuedHistoryReload = false;
let pendingLiveMessages = [];
let displayedMessageIds = new Set();

function randomDarkColor() {
    return `hsl(${Math.floor(Math.random() * 360)} 70% 25%)`;
}

function randomHoverColor() {
    return `hsl(${Math.floor(Math.random() * 360)} 90% 22%)`;
}

function getPlayerColors(username) {
    const chosenColor = chatState?.nameColors?.[username];
    if (chosenColor) {
        return { name: chosenColor };
    }
    if (!playerColors.has(username)) {
        playerColors.set(username, {
            name: `hsl(${Math.floor(Math.random() * 360)} 50% 50%)`
        });
    }
    return playerColors.get(username);
}

chatShell.style.setProperty("--selected-chat-color", randomDarkColor());

const hoverHighlightSelector = [
    ".conversation-button:not(:disabled)",
    "#loadOlderButton",
    ".send-button:not(:disabled)",
    ".icon-button",
    ".chat-popover button",
    ".leave-group-button"
].join(", ");

function randomizeHoverHighlight(event) {
    const target = event.target.closest(hoverHighlightSelector);
    if (!target || !chatShell.contains(target) || target.contains(event.relatedTarget)) { return; }
    target.style.setProperty("--chat-hover-background", randomHoverColor());
}

chatShell.addEventListener("pointerover", randomizeHoverHighlight);
chatShell.addEventListener("focusin", randomizeHoverHighlight);

function showStatus(text) {
    if (chatShell.hidden) {
        chatUnavailable.textContent = text;
        chatUnavailable.hidden = !text;
    } else {
        chatStatus.textContent = text;
        chatUnavailable.hidden = true;
    }
}

async function request(path, values) {
    const options = {};
    if (values) {
        options.method = "POST";
        options.headers = { "Content-Type": "application/x-www-form-urlencoded" };
        options.body = new URLSearchParams(values);
    }

    const response = await fetch(path, options);
    const contentType = response.headers.get("content-type") || "";
    const result = contentType.includes("application/json")
        ? await response.json()
        : await response.text();
    if (!response.ok) {
        throw new Error(typeof result === "string" ? result : result.message || "Chat request failed.");
    }
    return result;
}

function openDialog(dialog) {
    if (!dialog.open) {
        dialog.showModal();
    }
}

function closePopover(popover) {
    popover.hidden = true;
}

function updateEmptyState() {
    emptyMessages.hidden = messagesList.children.length > 0;
}

function openNameContextMenu(username, event) {
    contextTarget = username;
    const player = chatState?.players.find(item => item.name === username);
    nameContextAction.textContent = player?.blocked ? `Unblock ${username}` : `Block ${username}`;
    nameContextMenu.style.left = `${Math.max(8, Math.min(event.clientX, window.innerWidth - 205))}px`;
    nameContextMenu.style.top = `${Math.max(8, Math.min(event.clientY, window.innerHeight - 55))}px`;
    nameContextMenu.hidden = false;
}

function makeMessageElement(message) {
    const item = document.createElement("li");
    item.className = "chat-message";
    const colors = getPlayerColors(message.sender);
    item.style.setProperty("--player-name-color", colors.name);
    if (message.sender === chatState?.username) {
        item.classList.add("own-message");
    }

    const profileImageVersion = chatState?.profileImages?.[message.sender];
    if (profileImageVersion) {
        const avatar = document.createElement("img");
        avatar.className = "chat-avatar";
        avatar.alt = "";
        avatar.loading = "lazy";
        avatar.decoding = "async";
        avatar.src = `/api/profile-image?${new URLSearchParams({
            player: message.sender,
            v: profileImageVersion
        })}`;
        item.append(avatar);
    }

    const bubble = document.createElement("article");
    bubble.className = "chat-message-bubble";
    const header = document.createElement("header");
    const sender = document.createElement("button");
    sender.type = "button";
    sender.className = "chat-sender";
    sender.textContent = message.sender;
    if (message.sender !== chatState?.username) {
        sender.title = "Right-click to block or unblock this player";
        sender.addEventListener("contextmenu", event => {
            event.preventDefault();
            openNameContextMenu(message.sender, event);
        });
    } else {
        sender.disabled = true;
    }
    const time = document.createElement("time");
    time.dateTime = new Date(message.sentAt).toISOString();
    time.textContent = new Date(message.sentAt).toLocaleString();
    header.append(sender, time);

    const text = document.createElement("p");
    text.textContent = marked.parse(message.text);
    bubble.append(header, text);
    item.append(bubble);
    item.dataset.messageId = message.id;
    return item;
}

function appendMessage(message) {
    if (displayedMessageIds.has(message.id)) { return; }
    const nearBottom = messagesList.scrollHeight - messagesList.scrollTop - messagesList.clientHeight < 50;
    displayedMessageIds.add(message.id);
    messagesList.append(makeMessageElement(message));
    updateEmptyState();
    if (nearBottom) {
        messagesList.scrollTop = messagesList.scrollHeight;
    }
}

async function loadMessages(before = null) {
    if (!selectedConversationId) { return; }
    if (chatState.conversations.find(item => item.id === selectedConversationId)?.locked) { return; }
    if (historyLoading) {
        queuedHistoryReload = true;
        return;
    }
    historyLoading = true;
    loadOlderButton.disabled = true;
    const loadingConversationId = selectedConversationId;
    try {
        const params = new URLSearchParams({ conversationId: loadingConversationId });
        if (before) { params.set("before", before); }
        const result = await request(`/api/chat/messages?${params}`);
        if (selectedConversationId !== loadingConversationId) { return; }

        const messages = [...result.messages];
        if (!before) {
            const pending = pendingLiveMessages
                .filter(message => message.conversationId === loadingConversationId);
            pendingLiveMessages = pendingLiveMessages
                .filter(message => message.conversationId !== loadingConversationId);
            for (const message of pending) {
                if (!messages.some(existing => existing.id === message.id)) {
                    messages.push(message);
                }
            }
            messages.sort((a, b) => a.sentAt - b.sentAt);
            messagesList.replaceChildren();
            displayedMessageIds = new Set();
            for (const message of messages) {
                appendMessage(message);
            }
        } else {
            const oldHeight = messagesList.scrollHeight;
            const olderElements = messages
                .filter(message => !displayedMessageIds.has(message.id))
                .map(message => makeMessageElement(message));
            for (const element of olderElements) {
                displayedMessageIds.add(element.dataset.messageId);
            }
            messagesList.prepend(...olderElements);
            messagesList.scrollTop += messagesList.scrollHeight - oldHeight;
            const pending = pendingLiveMessages
                .filter(message => message.conversationId === loadingConversationId);
            pendingLiveMessages = pendingLiveMessages
                .filter(message => message.conversationId !== loadingConversationId);
            for (const message of pending) {
                appendMessage(message);
            }
        }

        loadOlderButton.hidden = !result.hasMore;
        updateEmptyState();
        if (!before) {
            messagesList.scrollTop = messagesList.scrollHeight;
        }
    } catch (error) {
        showStatus(error.message);
    } finally {
        historyLoading = false;
        loadOlderButton.disabled = false;
        const reloadQueued = queuedHistoryReload;
        queuedHistoryReload = false;
        if (reloadQueued && selectedConversationId !== loadingConversationId) {
            loadMessages();
        }
    }
}

function renderConversationList() {
    mainConversation.replaceChildren();
    juryConversation.replaceChildren();
    directConversations.replaceChildren();
    groupConversations.replaceChildren();

    function makeConversationButton(conversation, player = null) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "conversation-button";
        if (conversation?.id === selectedConversationId) {
            button.classList.add("selected");
        }
        if (player) {
            button.classList.add("direct-conversation-button");
            button.disabled = !player.canMessage;
            if (chatState.profileImages?.[player.name]) {
                const avatar = document.createElement("img");
                avatar.className = "conversation-avatar";
                avatar.alt = "";
                avatar.loading = "lazy";
                avatar.decoding = "async";
                avatar.src = `/api/profile-image?${new URLSearchParams({
                    player: player.name,
                    v: chatState.profileImages[player.name]
                })}`;
                button.append(avatar);
            }
        }
        button.addEventListener("click", () => {
            if (conversation) {
                selectConversation(conversation.id);
            } else if (player) {
                openDirectConversation(player.name);
            }
        });

        const details = document.createElement("span");
        if (player) {
            details.className = "conversation-details";
        }
        const title = document.createElement("span");
        title.className = "conversation-title";
        title.textContent = player
            ? `${player.name}${player.canMessage ? "" : " (unavailable)"}`
            : conversation.name;
        details.append(title);
        if (conversation?.lastMessage) {
            const preview = document.createElement("span");
            preview.className = "conversation-preview";
            preview.textContent = `${conversation.lastMessage.sender}: ${conversation.lastMessage.text}`;
            details.append(preview);
        }
        button.append(details);
        return button;
    }

    for (const conversation of chatState.conversations) {
        if (conversation.type === "main") {
            mainConversation.append(makeConversationButton(conversation));
        } else if (conversation.type === "jury") {
            juryConversation.append(makeConversationButton(conversation));
        } else if (conversation.type === "group") {
            groupConversations.append(makeConversationButton(conversation));
        }
    }

    const directByPlayer = new Map(chatState.conversations
        .filter(conversation => conversation.type === "dm")
        .map(conversation => [
            conversation.members.find(member => member !== chatState.username),
            conversation
        ]));
    const listedPlayers = new Set(chatState.players.map(player => player.name));
    for (const player of chatState.players) {
        directConversations.append(makeConversationButton(directByPlayer.get(player.name), player));
    }
    for (const conversation of chatState.conversations) {
        if (conversation.type === "dm" &&
            !listedPlayers.has(conversation.members.find(member => member !== chatState.username))) {
            directConversations.append(makeConversationButton(conversation));
        }
    }

    for (const [container, emptyText] of [
        [directConversations, "No players available"],
        [groupConversations, "No group chats yet"]
    ]) {
        if (!container.childElementCount) {
            const empty = document.createElement("p");
            empty.className = "conversation-empty";
            empty.textContent = emptyText;
            container.append(empty);
        }
    }
}

function renderPlayerControls() {
    const currentDmTarget = dmPlayer.value;
    dmPlayer.replaceChildren();
    groupPlayers.replaceChildren();

    for (const player of chatState.players) {
        const dmOption = document.createElement("option");
        dmOption.value = player.name;
        dmOption.textContent = player.canMessage ? player.name : `${player.name} (unavailable)`;
        dmOption.disabled = !player.canMessage;
        dmPlayer.append(dmOption);

        if (player.canMessage) {
            const label = document.createElement("label");
            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.name = "member";
            checkbox.value = player.name;
            label.append(checkbox, document.createTextNode(` ${player.name}`));
            groupPlayers.append(label);
        }
    }

    if (chatState.players.some(player => player.name === currentDmTarget)) {
        dmPlayer.value = currentDmTarget;
    }
    if (!dmPlayer.value && dmPlayer.options.length) {
        dmPlayer.selectedIndex = 0;
    }

    blockedPlayers.replaceChildren();
    if (!chatState.blockedUsers.length) {
        const empty = document.createElement("li");
        empty.textContent = "You haven't blocked anyone.";
        blockedPlayers.append(empty);
    }
    for (const username of chatState.blockedUsers) {
        const item = document.createElement("li");
        const name = document.createElement("span");
        name.textContent = username;
        const unblockButton = document.createElement("button");
        unblockButton.type = "button";
        unblockButton.textContent = "Unblock";
        unblockButton.addEventListener("click", () => updateBlock(username, false));
        item.append(name, unblockButton);
        blockedPlayers.append(item);
    }

    const availableCount = chatState.players.filter(player => player.canMessage).length;
    document.querySelector("#groupForm button[type=submit]").disabled =
        groupPlayers.querySelectorAll("input:checked").length < 1;
    document.querySelector("#dmForm button[type=submit]").disabled = availableCount === 0;
    document.querySelector("#openDmDialog").disabled = availableCount === 0;
    document.querySelector("#openGroupDialog").disabled = availableCount < 1;
    createChatButton.disabled = availableCount < 1;
}

function updateComposer() {
    const selectedConversation = chatState?.conversations.find(
        conversation => conversation.id === selectedConversationId
    );
    const disabled = !chatState || chatState.muted || !selectedConversationId ||
        selectedConversation?.locked ||
        socket?.readyState !== WebSocket.OPEN;
    messageInput.disabled = disabled;
    sendButton.disabled = disabled;
    messageInput.maxLength = chatState?.maxMessageLength || 8000;
    characterCount.textContent = `${messageInput.value.length} / ${chatState?.maxMessageLength || 8000}`;
}

function renderRestrictions() {
    roomRestriction.hidden = !chatState.muted;
    roomRestriction.textContent = chatState.muted ? "you have lost your 1st amendment rights." : "";
    if (chatState.muted) {
        showStatus("You are muted from sending messages, but can still read chat.");
    } else {
        showStatus(socket?.readyState === WebSocket.OPEN
            ? "Connected to chat."
            : "Connecting to chat...");
    }
    updateComposer();
}

async function refreshState(reloadMessages = true) {
    const previousConversationId = selectedConversationId;
    chatState = await request("/api/chat/state");
    chatUnavailable.hidden = true;
    chatShell.hidden = false;
    renderPlayerControls();

    if (!chatState.conversations.some(conversation => conversation.id === previousConversationId)) {
        selectedConversationId = "main";
    }
    renderConversationList();
    renderRestrictions();
    if (reloadMessages && selectedConversationId) {
        await selectConversation(selectedConversationId);
    }
}

async function selectConversation(conversationId) {
    const conversation = chatState.conversations.find(item => item.id === conversationId);
    if (!conversation) { return; }
    selectedConversationId = conversationId;
    leaveGroupButton.hidden = conversation.type !== "group";
    leaveGroupButton.disabled = false;
    conversationTitle.textContent = conversation.type === "group"
        ? `${conversation.name} (${conversation.members.join(", ")})`
        : conversation.name;
    chatShell.classList.remove("sidebar-open");
    closePopover(chatMenu);
    closePopover(createChatMenu);
    closePopover(nameContextMenu);
    chatMenuButton.setAttribute("aria-expanded", "false");
    createChatButton.setAttribute("aria-expanded", "false");
    renderConversationList();
    loadOlderButton.hidden = true;
    displayedMessageIds = new Set();
    messagesList.replaceChildren();
    emptyMessages.textContent = conversation.locked
        ? "Don't worry about this for now. Jury isn't important for ya yet :D"
        : "Gee, it sure is boring around here. rvJpiCjVrw0";
    updateEmptyState();
    if (!conversation.locked) {
        await loadMessages();
    }
    updateComposer();
}

async function openDirectConversation(target) {
    try {
        const conversation = await request("/api/chat/dm", { target });
        await refreshState(false);
        await selectConversation(conversation.id);
    } catch (error) {
        showStatus(error.message);
    }
}

async function updateBlock(target, blocked) {
    try {
        await request("/api/chat/block", {
            target,
            blocked: String(blocked)
        });
        closePopover(nameContextMenu);
        await refreshState();
        showStatus(blocked ? `Blocked ${target}.` : `Unblocked ${target}.`);
    } catch (error) {
        showStatus(error.message);
    }
}

function connectSocket() {
    if (pageClosing) { return; }
    socket = new WebSocket(`${location.protocol.replace("http", "ws")}//${location.host}/api/ws`);
    socket.addEventListener("open", () => {
        reconnectDelay = 1000;
        if (!chatState.muted) {
            showStatus("Connected to chat.");
        }
        updateComposer();
        loadMessages();
    });
    socket.addEventListener("message", async event => {
        let message;
        try {
            message = JSON.parse(event.data);
        } catch {
            showStatus("Received an invalid chat update.");
            return;
        }
        if (message.type === "chatMessage") {
            if (historyLoading) {
                pendingLiveMessages.push(message.message);
            } else if (message.message.conversationId === selectedConversationId) {
                appendMessage(message.message);
            }
            try {
                await refreshState(false);
            } catch (error) {
                showStatus(error.message);
            }
        } else if (message.type === "chatError") {
            showStatus(message.message);
        } else if (message.type === "chatRefresh") {
            try {
                await refreshState();
            } catch (error) {
                showStatus(error.message);
            }
        } else if (message.type === "chatAccess") {
            try {
                await refreshState();
            } catch (error) {
                chatState = null;
                chatShell.hidden = true;
                messagesList.replaceChildren();
                updateComposer();
                showStatus(error.message);
            }
        }
    });
    socket.addEventListener("close", () => {
        updateComposer();
        if (!pageClosing) {
            showStatus("Chat disconnected. Reconnecting...");
            reconnectTimer = setTimeout(connectSocket, reconnectDelay);
            reconnectDelay = Math.min(reconnectDelay * 2, 15000);
        }
    });
    socket.addEventListener("error", () => {
        showStatus("Chat connection problem. Reconnecting...");
    });
}

document.querySelector("#dmForm").addEventListener("submit", async event => {
    event.preventDefault();
    const dmError = document.querySelector("#dmError");
    dmError.hidden = true;
    try {
        const conversation = await request("/api/chat/dm", { target: dmPlayer.value });
        document.querySelector("#dmDialog").close();
        await refreshState(false);
        await selectConversation(conversation.id);
    } catch (error) {
        dmError.textContent = error.message;
        dmError.hidden = false;
    }
});

leaveGroupButton.addEventListener("click", async () => {
    const conversation = chatState?.conversations.find(item => item.id === selectedConversationId);
    if (conversation?.type !== "group" ||
        !window.confirm(`Leave "${conversation.name}"? Why?! You don't wanna be in "${conversation.name}"!?!?!?`)) {
        return;
    }
    leaveGroupButton.disabled = true;
    try {
        await request("/api/chat/leave", { conversationId: conversation.id });
        await refreshState();
        showStatus(`You left ${conversation.name}.`);
    } catch (error) {
        leaveGroupButton.disabled = false;
        showStatus(error.message);
    }
});

document.querySelector("#groupForm").addEventListener("submit", async event => {
    event.preventDefault();
    const members = Array.from(groupPlayers.querySelectorAll("input:checked"), input => input.value);
    const groupError = document.querySelector("#groupError");
    groupError.hidden = true;
    try {
        const conversation = await request("/api/chat/group", {
            name: document.querySelector("#groupName").value,
            members: JSON.stringify(members)
        });
        document.querySelector("#groupName").value = "";
        groupPlayers.querySelectorAll("input").forEach(input => { input.checked = false; });
        document.querySelector("#groupForm button[type=submit]").disabled = true;
        document.querySelector("#groupDialog").close();
        await refreshState(false);
        await selectConversation(conversation.id);
    } catch (error) {
        groupError.textContent = error.message;
        groupError.hidden = false;
    }
});

groupPlayers.addEventListener("change", () => {
    document.querySelector("#groupForm button[type=submit]").disabled =
        groupPlayers.querySelectorAll("input:checked").length < 1;
});

document.querySelector("#sendForm").addEventListener("submit", event => {
    event.preventDefault();
    if (!chatState || !socket || socket.readyState !== WebSocket.OPEN) {
        showStatus("Chat is not connected yet. Please try again.");
        return;
    }
    if (!messageInput.value.trim()) {
        showStatus("Chat messages cannot be empty.");
        return;
    }
    if (messageInput.value.length > chatState.maxMessageLength) {
        showStatus(`Messages are limited to ${chatState.maxMessageLength} characters.`);
        return;
    }
    socket.send(JSON.stringify({
        type: "chatSend",
        conversationId: selectedConversationId,
        text: messageInput.value
    }));
    messageInput.value = "";
    updateComposer();
    messageInput.focus();
});

chatMenuButton.addEventListener("click", () => {
    closePopover(createChatMenu);
    createChatButton.setAttribute("aria-expanded", "false");
    chatMenu.hidden = !chatMenu.hidden;
    chatMenuButton.setAttribute("aria-expanded", String(!chatMenu.hidden));
});

createChatButton.addEventListener("click", () => {
    closePopover(chatMenu);
    chatMenuButton.setAttribute("aria-expanded", "false");
    createChatMenu.hidden = !createChatMenu.hidden;
    createChatButton.setAttribute("aria-expanded", String(!createChatMenu.hidden));
});

document.querySelector("#openGroupDialog").addEventListener("click", () => {
    closePopover(createChatMenu);
    createChatButton.setAttribute("aria-expanded", "false");
    document.querySelector("#groupError").hidden = true;
    openDialog(document.querySelector("#groupDialog"));
});

document.querySelector("#openDmDialog").addEventListener("click", () => {
    closePopover(createChatMenu);
    createChatButton.setAttribute("aria-expanded", "false");
    document.querySelector("#dmError").hidden = true;
    openDialog(document.querySelector("#dmDialog"));
});

document.querySelector("#openBlockedDialog").addEventListener("click", () => {
    closePopover(chatMenu);
    chatMenuButton.setAttribute("aria-expanded", "false");
    openDialog(document.querySelector("#blockedDialog"));
});

document.querySelector("#mobileSidebarButton").addEventListener("click", () => {
    chatShell.classList.add("sidebar-open");
});

document.querySelector(".chat-room").addEventListener("click", event => {
    if (!event.target.closest("#mobileSidebarButton")) {
        chatShell.classList.remove("sidebar-open");
    }
});

document.querySelectorAll("[data-close-dialog]").forEach(button => {
    button.addEventListener("click", () => button.closest("dialog").close());
});

nameContextAction.addEventListener("click", () => {
    const player = chatState?.players.find(item => item.name === contextTarget);
    if (player) {
        updateBlock(player.name, !player.blocked);
    }
});

document.addEventListener("pointerdown", event => {
    if (!chatMenu.contains(event.target) && event.target !== chatMenuButton &&
        !chatMenuButton.contains(event.target)) {
        closePopover(chatMenu);
        chatMenuButton.setAttribute("aria-expanded", "false");
    }
    if (!createChatMenu.contains(event.target) && event.target !== createChatButton &&
        !createChatButton.contains(event.target)) {
        closePopover(createChatMenu);
        createChatButton.setAttribute("aria-expanded", "false");
    }
    if (!nameContextMenu.contains(event.target)) {
        closePopover(nameContextMenu);
    }
});

document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
        closePopover(chatMenu);
        closePopover(createChatMenu);
        closePopover(nameContextMenu);
        chatShell.classList.remove("sidebar-open");
        chatMenuButton.setAttribute("aria-expanded", "false");
        createChatButton.setAttribute("aria-expanded", "false");
    }
});

messageInput.addEventListener("input", updateComposer);
loadOlderButton.addEventListener("click", () => {
    const firstMessage = messagesList.firstElementChild;
    if (firstMessage) {
        loadMessages(firstMessage.dataset.messageId);
    }
});

try {
    const [username, gameState] = await Promise.all([getLoggedInUser(), getGameState()]);
    if (!username || gameState === "registration") {
        location.replace("/account");
    } else {
        await refreshState();
        connectSocket();
    }
} catch (error) {
    chatState = null;
    chatShell.hidden = true;
    messagesList.replaceChildren();
    updateComposer();
    showStatus(error.message);
}

window.addEventListener("pagehide", () => {
    pageClosing = true;
    clearTimeout(reconnectTimer);
    socket?.close();
}, { once: true });
