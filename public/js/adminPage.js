const loginPanel = document.querySelector("#loginPanel");
const controlsPanel = document.querySelector("#controlsPanel");
const loginForm = document.querySelector("#loginForm");
const message = document.querySelector("#message");
const playersPanel = document.querySelector("#players");

function showMessage(text) {
    message.textContent = text;
}

async function request(path, values) {
    const options = { method: values ? "POST" : "GET" };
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

function addButton(card, text, className, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    if (className) button.className = className;
    button.addEventListener("click", onClick);
    card.appendChild(button);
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

    if (status === "registration") {
        addInfo(card, "Registered account");
        addButton(card, "Remove account", "danger", async () => {
            if (confirm(`Remove ${player.name}'s account? This cannot be undone.`)) {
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
    document.querySelector("#startButton").hidden = state.status !== "registration";
    document.querySelector("#endButton").hidden = state.status !== "in-game";
    playersPanel.replaceChildren(...state.players.map(player =>
        makePlayerCard(player, state.status, state.dim)));
}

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
