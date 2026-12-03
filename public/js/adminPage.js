const loginPanel = document.querySelector("#loginPanel");
const controlsPanel = document.querySelector("#controlsPanel");
const loginForm = document.querySelector("#loginForm");
const message = document.querySelector("#message");
const playersPanel = document.querySelector("#players");
const chatConversationSelect = document.querySelector("#chatConversation");
const chatMessages = document.querySelector("#chatMessages");
const loadOlderChatMessages = document.querySelector("#loadOlderChatMessages");
let registrationTicketCountdown = null;

function showMessage(text) {
    message.textContent = text;
}

function formatTicketCountdown(expiresAt) {
    const remaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
    const days = Math.floor(remaining / 86400);
    const hours = Math.floor((remaining % 86400) / 3600);
    const minutes = Math.floor((remaining % 3600) / 60);
    const seconds = remaining % 60;
    return `${days}d ${String(hours).padStart(2, "0")}:` +
        `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function renderRegistrationTickets(tickets, availableSpaces) {
    const panel = document.querySelector("#lateRegistrationPanel");
    const amountInput = document.querySelector("#registrationTicketAmount");
    const openButton = document.querySelector("#openRegistrationTicketsButton");
    const closeButton = document.querySelector("#closeRegistrationTicketsButton");
    const ticketCount = document.querySelector("#registrationTicketCount");
    const ticketCapacity = document.querySelector("#registrationTicketCapacity");
    const expirations = document.querySelector("#registrationTicketExpirations");
    panel.hidden = document.querySelector("#gameStatus").textContent !== "in-game";

    if (registrationTicketCountdown) {
        clearInterval(registrationTicketCountdown);
        registrationTicketCountdown = null;
    }

    const remainingCapacity = Math.max(0, availableSpaces - tickets.length);
    ticketCount.textContent = String(tickets.length);
    ticketCapacity.textContent = String(remainingCapacity);
    amountInput.max = String(remainingCapacity);
    amountInput.disabled = remainingCapacity === 0;
    openButton.disabled = remainingCapacity === 0;
    closeButton.hidden = tickets.length === 0;

    const groups = new Map();
    for (const ticket of tickets) {
        groups.set(ticket.expiresAt, (groups.get(ticket.expiresAt) || 0) + 1);
    }
    const rows = [...groups.entries()].sort(([first], [second]) => first - second)
        .map(([expiresAt, count]) => {
            const row = document.createElement("li");
            const update = () => {
                row.textContent = `${count} ticket(s) expire in ${formatTicketCountdown(expiresAt)}.`;
            };
            update();
            return { row, expiresAt, update };
        });
    expirations.replaceChildren(...rows.map(({ row }) => row));

    if (rows.length) {
        registrationTicketCountdown = setInterval(() => {
            rows.forEach(({ update }) => update());
            if (rows.some(({ expiresAt }) => expiresAt <= Date.now())) {
                clearInterval(registrationTicketCountdown);
                registrationTicketCountdown = null;
                loadState().catch(error => showMessage(error.message));
            }
        }, 1000);
    }
}

async function request(path, values, method = values ? "POST" : "GET") {
    const options = { method };
    if (values) {
        options.headers = { "Content-Type": "application/x-www-form-urlencoded" };
        options.body = new URLSearchParams(values);
    }
    const response = await fetch(`/api/admin/${path}`, options);
    const result = response.headers.get("content-type")?.includes("application/json")
        ? await response.json()
        : { message: await response.text() };
    if (!response.ok) {
        throw new Error(result.message || "The request could not be completed.");
    }
    return result;
}

async function requestJson(path, method, values) {
    const response = await fetch(`/api/admin/${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values)
    });
    const result = response.headers.get("content-type")?.includes("application/json")
        ? await response.json()
        : { message: await response.text() };
    if (!response.ok) {
        throw new Error(result.message || "The request could not be completed.");
    }
    return result;
}

function showSignedOut() {
    loginPanel.hidden = false;
    controlsPanel.hidden = true;
}

function addInfo(card, text) {
    const paragraph = document.createElement("p");
    paragraph.textContent = text;
    card.appendChild(paragraph);
}

function addForm(card, labelText, fields, onSubmit) {
    const form = document.createElement("form");
    const label = document.createElement("label");
    label.textContent = labelText;
    form.appendChild(label);

    for (const field of fields) {
        const input = document.createElement("input");
        input.type = "number";
        input.name = field.name;
        input.min = String(field.min);
        input.max = String(field.max);
        input.step = "1";
        input.required = true;
        input.setAttribute("aria-label", field.label);
        if (field.value !== undefined && field.value !== null) {
            input.value = String(field.value);
        }
        form.appendChild(input);
    }

    const button = document.createElement("button");
    button.type = "submit";
    button.textContent = labelText;
    form.appendChild(button);
    form.addEventListener("submit", async event => {
        event.preventDefault();
        await onSubmit(Object.fromEntries(new FormData(form)));
    });
    card.appendChild(form);
}

function addTextForm(card, labelText, name, value, onSubmit) {
    const form = document.createElement("form");
    const label = document.createElement("label");
    label.textContent = labelText;
    const input = document.createElement("input");
    input.type = "text";
    input.name = name;
    input.value = value;
    input.maxLength = 100;
    input.required = true;
    label.append(input);
    form.append(label);
    const button = document.createElement("button");
    button.type = "submit";
    button.textContent = "Rename";
    form.append(button);
    form.addEventListener("submit", async event => {
        event.preventDefault();
        await onSubmit(Object.fromEntries(new FormData(form)));
    });
    card.append(form);
}

function addButton(card, text, className, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    if (className) button.className = className;
    button.addEventListener("click", onClick);
    card.appendChild(button);
}

function addChatRestrictionControls(card, player) {
    const section = document.createElement("section");
    section.className = "chat-restrictions";
    const heading = document.createElement("h4");
    heading.textContent = "Chat privileges";
    section.append(heading);

    const muted = document.createElement("input");
    muted.type = "checkbox";
    muted.checked = player.muted;
    const accessRevoked = document.createElement("input");
    accessRevoked.type = "checkbox";
    accessRevoked.checked = player.accessRevoked;

    const addToggle = (input, labelText) => {
        const label = document.createElement("label");
        label.append(input, document.createTextNode(labelText));
        section.append(label);
    };
    addToggle(muted, "Muted (can read, cannot send)");
    addToggle(accessRevoked, "Chat access removed (cannot read or send)");

    const updateRestrictions = async () => {
        muted.disabled = true;
        accessRevoked.disabled = true;
        try {
            const result = await request("chat-restrictions", {
                player: player.name,
                muted: String(muted.checked),
                accessRevoked: String(accessRevoked.checked)
            });
            showMessage(result.message);
        } catch (error) {
            showMessage(error.message);
        }
        try {
            await loadState();
        } catch (error) {
            showMessage(error.message);
            showSignedOut();
        }
    };
    muted.addEventListener("change", updateRestrictions);
    accessRevoked.addEventListener("change", updateRestrictions);
    card.append(section);
}

function readImageAsDataUrl(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.addEventListener("load", () => {
            if (typeof reader.result === "string") {
                resolve(reader.result);
            } else {
                reject(new Error("Could not read the selected profile picture."));
            }
        }, { once: true });
        reader.addEventListener("error", () => {
            reject(reader.error || new Error("Could not read the selected profile picture."));
        }, { once: true });
        reader.readAsDataURL(file);
    });
}

function addProfileImageControls(card, player) {
    const section = document.createElement("section");
    section.className = "profile-image-controls";
    const heading = document.createElement("h4");
    heading.textContent = "Profile picture";
    const preview = document.createElement("img");
    preview.alt = `${player.name}'s profile picture`;
    preview.width = 64;
    preview.height = 64;
    preview.hidden = !player.profileImageVersion;
    if (player.profileImageVersion) {
        preview.src = `/api/public-profile-image?${new URLSearchParams({
            player: player.name,
            v: player.profileImageVersion
        })}`;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg";
    input.setAttribute("aria-label", `Choose a profile picture for ${player.name}`);
    const saveButton = document.createElement("button");
    saveButton.type = "button";
    saveButton.textContent = "Save profile picture";
    saveButton.disabled = true;
    input.addEventListener("change", () => {
        saveButton.disabled = !input.files?.length;
    });
    saveButton.addEventListener("click", async () => {
        const file = input.files?.[0];
        if (!file) return;
        if (!["image/png", "image/jpeg"].includes(file.type)) {
            showMessage("Choose a PNG or JPEG profile picture.");
            return;
        }
        saveButton.disabled = true;
        try {
            const dataUrl = await readImageAsDataUrl(file);
            await requestJson("profile-image", "PUT", { player: player.name, dataUrl });
            showMessage(`Updated ${player.name}'s profile picture.`);
            await loadState();
        } catch (error) {
            showMessage(error.message);
            saveButton.disabled = false;
        }
    });
    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.className = "danger";
    removeButton.textContent = "Remove profile picture";
    removeButton.hidden = !player.profileImageVersion;
    removeButton.addEventListener("click", async () => {
        if (!confirm(`Remove ${player.name}'s profile picture?`)) return;
        removeButton.disabled = true;
        try {
            await request("profile-image", { player: player.name }, "DELETE");
            showMessage(`Removed ${player.name}'s profile picture.`);
            await loadState();
        } catch (error) {
            showMessage(error.message);
            removeButton.disabled = false;
        }
    });
    section.append(heading, preview, input, saveButton, removeButton);
    card.append(section);
}

async function perform(path, values) {
    try {
        const result = await request(path, values);
        showMessage(result.message);
        if (path === "reset" || path === "logout") {
            showSignedOut();
            return;
        }
        await loadState();
    } catch (error) {
        showMessage(error.message);
    }
}

function makePlayerCard(player, status, dim) {
    const card = document.createElement("article");
    card.className = "player";
    const heading = document.createElement("h3");
    heading.textContent = player.name;
    card.appendChild(heading);
    addProfileImageControls(card, player);
    addChatRestrictionControls(card, player);

    if (status === "registration") {
        addInfo(card, "Registered account");
        addTextForm(card, "Rename account", "newName", player.name,
            values => perform("rename-player", { ...values, player: player.name }));
        addButton(card, "Delete account", "danger", async () => {
            if (confirm(`Delete ${player.name}'s account? This cannot be undone.`)) {
                await perform("remove-player", { player: player.name });
            }
        });
        return card;
    }

    const position = player.pos ? `${player.pos.r}, ${player.pos.c}` : "eliminated";
    addInfo(card, `HP: ${player.hp} · AP: ${player.ap} · Range: ${player.range} · Position: ${position}`);
    if (status !== "in-game" || player.hp <= 0) return card;

    addForm(card, "Grant AP", [
        { name: "amount", label: "AP to grant", min: 1, max: 10000, value: 1 }
    ], values => perform("ap", { ...values, player: player.name }));

    addForm(card, "Move player (row, column)", [
        {
            name: "row",
            label: "Row",
            min: 0,
            max: Math.max(0, dim - 1),
            value: player.pos?.r ?? 0
        },
        {
            name: "column",
            label: "Column",
            min: 0,
            max: Math.max(0, dim - 1),
            value: player.pos?.c ?? 0
        }
    ], values => perform("move", { ...values, player: player.name }));

    addButton(card, "Eliminate player", "danger", async () => {
        if (confirm(`Eliminate ${player.name} from this game?`)) {
            await perform("kill", { player: player.name });
        }
    });
    return card;
}

async function loadState() {
    const state = await request("state");
    loginPanel.hidden = true;
    controlsPanel.hidden = false;
    document.querySelector("#gameStatus").textContent = state.status;
    document.querySelector("#registrationOnlyNote").hidden = state.status === "registration";
    document.querySelector("#startButton").hidden = state.status !== "registration";
    document.querySelector("#endButton").hidden = state.status !== "in-game";
    document.querySelector("#testUsersPanel").hidden = state.status !== "registration";
    renderRegistrationTickets(state.registrationTickets || [], state.availableSpaces || 0);
    playersPanel.replaceChildren(...state.players.map(player =>
        makePlayerCard(player, state.status, state.dim)));
    await loadChatConversations();
}

function makeAdminMessageElement(message) {
    const item = document.createElement("li");
    item.className = "admin-chat-message";
    item.dataset.messageId = message.id;
    const header = document.createElement("header");
    const sender = document.createElement("span");
    sender.textContent = message.sender;
    const time = document.createElement("time");
    time.dateTime = new Date(message.sentAt).toISOString();
    time.textContent = new Date(message.sentAt).toLocaleString();
    header.append(sender, time);
    const text = document.createElement("div");
    text.textContent = message.text;
    item.append(header, text);
    return item;
}

async function loadAdminChatMessages(before = null) {
    const conversationId = chatConversationSelect.value;
    if (!conversationId) {
        chatMessages.replaceChildren();
        loadOlderChatMessages.hidden = true;
        return;
    }

    const params = new URLSearchParams({ conversationId });
    if (before) { params.set("before", before); }
    try {
        const result = await request(`chat/messages?${params}`);
        if (!before) {
            chatMessages.replaceChildren(...result.messages.map(makeAdminMessageElement));
        } else {
            const oldHeight = chatMessages.scrollHeight;
            const displayed = new Set(Array.from(chatMessages.children, item => item.dataset.messageId));
            const older = result.messages
                .filter(item => !displayed.has(item.id))
                .map(makeAdminMessageElement);
            chatMessages.prepend(...older);
            chatMessages.scrollTop += chatMessages.scrollHeight - oldHeight;
        }
        loadOlderChatMessages.hidden = !result.hasMore;
        if (!before) {
            chatMessages.scrollTop = chatMessages.scrollHeight;
        }
    } catch (error) {
        showMessage(error.message);
    }
}

async function loadChatConversations() {
    const selected = chatConversationSelect.value;
    try {
        const result = await request("chat/conversations");
        chatConversationSelect.replaceChildren();
        for (const conversation of result.conversations) {
            const option = document.createElement("option");
            option.value = conversation.id;
            const type = conversation.type === "main" ? "Main" :
                conversation.type === "dm" ? "Direct" : "Group";
            option.textContent = `${type}: ${conversation.name} (${conversation.members.join(", ")})`;
            chatConversationSelect.append(option);
        }
        if (result.conversations.some(conversation => conversation.id === selected)) {
            chatConversationSelect.value = selected;
        }
        await loadAdminChatMessages();
    } catch (error) {
        showMessage(error.message);
    }
}

chatConversationSelect.addEventListener("change", () => loadAdminChatMessages());
document.querySelector("#refreshChatArchive").addEventListener("click", loadChatConversations);
loadOlderChatMessages.addEventListener("click", () => {
    const firstMessage = chatMessages.firstElementChild;
    if (firstMessage) {
        loadAdminChatMessages(firstMessage.dataset.messageId);
    }
});

loginForm.addEventListener("submit", async event => {
    event.preventDefault();
    const passwordInput = loginForm.elements.password;
    try {
        const result = await request("login", { password: passwordInput.value });
        passwordInput.value = "";
        showMessage(result.message);
        await loadState();
    } catch (error) {
        passwordInput.value = "";
        showMessage(error.message);
    }
});

document.querySelector("#startButton").addEventListener("click", async () => {
    if (confirm("Start a game with all currently registered accounts?")) {
        await perform("start", {});
    }
});

document.querySelector("#endButton").addEventListener("click", async () => {
    if (confirm("End the current game immediately? No winner will be declared.")) {
        await perform("end", {});
    }
});

document.querySelector("#registrationTicketForm").addEventListener("submit", async event => {
    event.preventDefault();
    const count = document.querySelector("#registrationTicketAmount").value;
    await perform("registration-tickets", { count });
});

document.querySelector("#closeRegistrationTicketsButton").addEventListener("click", async () => {
    if (confirm("Close all unused registration tickets?")) {
        await perform("registration-tickets/close", {});
    }
});

document.querySelector("#populateTestUsersButton").addEventListener("click", async () => {
    if (confirm("Add 20 test accounts? Their passwords will match their usernames.")) {
        await perform("populate-test-users", {});
    }
});

document.querySelector("#resetButton").addEventListener("click", async () => {
    const confirmation = prompt('This removes every account and game. Type "RESET" to continue.');
    if (confirmation === "RESET") {
        await perform("reset", { confirmation });
    } else if (confirmation !== null) {
        showMessage('Reset cancelled. The confirmation must be exactly "RESET".');
    }
});

document.querySelector("#logoutButton").addEventListener("click", () => perform("logout", {}));

try {
    const session = await request("session");
    if (session.authenticated) {
        await loadState();
    } else {
        showSignedOut();
    }
} catch (error) {
    showMessage(error.message);
}
