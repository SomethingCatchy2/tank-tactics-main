async function _login() {
    let uname = document.querySelector("div.modalBkg.active input.uname").value;
    let passwd = document.querySelector("div.modalBkg.active input.passwd").value;

    if (!uname || !passwd) {
        document.querySelector("div.modalBkg.active p.modalError").innerText = "you gotta give a username and password.";
        return;
    }

    let resp = await fetch(`${location.origin}/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ uname, passwd })
    });
    if (resp.ok) { location.reload(); }
    let text = await resp.text();
    document.querySelector("div.modalBkg.active p.modalError").innerText = text;
}

async function _register() {
    let modalError = getActiveModalBkg().querySelector("p.modalError");

    let uname = document.querySelector("div.modalBkg.active input.uname").value;
    let passwd = document.querySelector("div.modalBkg.active input.passwd").value;

    if (!uname || !passwd) {
        modalError.innerText = "I am going to need a user name and password please.";
        return;
    }

    let unameRegex = /^[\w-_]{4,20}$/;
    if (!unameRegex.test(uname)) {
        let errorMsg = "Username must be between 4 and 20 characters must consist of english letters, numbers, \'-\' or \'_\'.";
        return modalError.innerText = errorMsg;
    }

    if (passwd.length < 12) {
        return modalError.innerText = "Password needs be minimum 12 units many big thank you.";
    }

    let resp = await fetch(`${location.origin}/api/register`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ uname, passwd })
    });
    if (resp.ok) { location.reload(); }
    let text = await resp.text();
    modalError.innerText = text;
}

async function _unregister() {
    let confirmUnregister = await new Promise((resolve, reject) => {
        const modalBkg = document.querySelector("div#confirmUnregisterModalBkg");
        modalBkg.querySelector("button#confirmUnregisterModalOKButton").addEventListener("click", () => { closeModal(); resolve(true); }, { once: true });
        modalBkg.querySelector("button#confirmUnregisterModalCancelButton").addEventListener("click", () => { closeModal(); resolve(false); }, { once: true });
        openModal(modalBkg);
    });
    if (!confirmUnregister) { return; }
    await fetch(`${location.origin}/api/unregister`, { method: "DELETE" });
    location.reload();
}

async function _logout() {
    await fetch(`${location.origin}/api/logout`, { method: "DELETE" });
    location.reload();
}

function setupListeners() {
    document.querySelector("button#modalLogInButton")?.addEventListener("click", _login);
    document.querySelector("button#logOutButton")?.addEventListener("click", _logout);

    document.querySelector("button#modalRegisterButton")?.addEventListener("click", _register);
    document.querySelector("button#unregisterButton")?.addEventListener("click", _unregister);
}

function randomDarkColor() {
    return `hsl(${Math.floor(Math.random() * 360)} 100% 30%)`;
}

function renderRandomColoredText(element, text) {
    const previousCharacters = Array.from(element.children);
    const characters = Array.from(text, (character, index) => {
        const previousCharacter = previousCharacters[index];
        if (previousCharacter?.textContent === character) {
            return previousCharacter;
        }

        const span = document.createElement("span");
        span.textContent = character;
        span.style.color = randomDarkColor();
        span.setAttribute("aria-hidden", "true");
        return span;
    });
    element.replaceChildren(...characters);
}

async function setupApCountdown() {
    const countdown = document.querySelector(".apCountdown");
    if (!countdown) { return; }
    const label = countdown.querySelector(".apCountdownLabel");
    const value = countdown.querySelector(".apCountdownValue");
    const labelText = "Next AP in:";
    renderRandomColoredText(label, labelText);
    const renderValue = text => {
        renderRandomColoredText(value, text);
        countdown.setAttribute("aria-label", `${labelText} ${text}`);
    };
    countdown.hidden = false;
    renderValue("loading...");

    try {
        const response = await fetch(`${location.origin}/api/nextApGrant`);
        if (!response.ok) {
            throw new Error(`Could not load the next AP award time (${response.status}).`);
        }
        const { nextApAt, serverTime } = await response.json();
        if (!Number.isFinite(nextApAt) || !Number.isFinite(serverTime)) {
            throw new Error("The server returned an invalid AP award time.");
        }

        const loadedAt = performance.now();
        const updateCountdown = () => {
            const remainingSeconds = Math.max(
                0,
                Math.ceil((nextApAt - serverTime - (performance.now() - loadedAt)) / 1000)
            );
            if (remainingSeconds === 0) {
                if (timer) { clearInterval(timer); }
                renderValue("updating...");
                setupApCountdown();
                return false;
            }

            const days = Math.floor(remainingSeconds / 86400);
            const hours = Math.floor((remainingSeconds % 86400) / 3600);
            const minutes = Math.floor((remainingSeconds % 3600) / 60);
            const seconds = remainingSeconds % 60;
            const time = `${days > 0 ? `${days}d ` : ""}${String(hours).padStart(2, "0")}:` +
                `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
            renderValue(time);
            return true;
        };
        let timer;
        if (updateCountdown()) {
            timer = setInterval(updateCountdown, 1000);
        }
    } catch (error) {
        console.error(error);
        renderValue("unavailable.");
    }
}