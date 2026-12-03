async function _login() {
    let uname = document.querySelector("div.modalBkg.active input.uname").value
        .normalize("NFC").trim().replace(/\s+/gu, " ");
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

    let uname = document.querySelector("div.modalBkg.active input.uname").value
        .normalize("NFC").trim().replace(/\s+/gu, " ");
    let passwd = document.querySelector("div.modalBkg.active input.passwd").value;

    if (!uname || !passwd) {
        modalError.innerText = "I am going to need a user name and password please.";
        return;
    }

    let unameRegex = /^[\p{L}\p{M}\p{N} _.'’\-]+$/u;
    if ([...uname].length > 100 || !unameRegex.test(uname)) {
        let errorMsg = "Name gotta be less than 100 characters. and we only permit letters, numbers, spaces, apostrophes, hyphens, periods, and underscores. if you have a complaint, bring it to our manager.";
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
    document.querySelector("button#ticketRegisterButton")?.addEventListener("click", () => {
        openModal(document.querySelector("div#registerModalBkg"));
    });
    document.querySelector("button#unregisterButton")?.addEventListener("click", _unregister);
    setupPlayerColorControls();
    setupProfileImageControls();
}

let ticketRegistrationRefreshTimer = null;

function setupTicketRegistration() {
    if (loggedInUname !== null) { return; }
    refreshTicketRegistration();
    if (ticketRegistrationRefreshTimer === null) {
        ticketRegistrationRefreshTimer = window.setInterval(refreshTicketRegistration, 15000);
    }
}

async function refreshTicketRegistration() {
    if (loggedInUname !== null) { return; }
    const button = document.querySelector("#ticketRegisterButton");
    const status = document.querySelector("#ticketRegistrationStatus");
    if (!button || !status) { return; }

    try {
        const response = await fetch(`${location.origin}/api/registration-tickets`);
        if (!response.ok) {
            throw new Error(await response.text() || "Could not check game registration.");
        }
        const { available } = await response.json();
        if (!Number.isSafeInteger(available) || available < 0) {
            throw new Error("The server returned an invalid ticket count.");
        }
        if (available > 0) {
            button.hidden = false;
            status.textContent = `${available} registration slot(s) are open for the current game.`;
            status.hidden = false;
        } else {
            button.hidden = true;
            status.hidden = true;
        }
    } catch (error) {
        status.textContent = error.message;
        status.hidden = false;
    }
}

function setPlayerColorStatus(message, isError = false) {
    const status = document.querySelector("#playerColorStatus");
    if (!status) { return; }
    status.textContent = message;
    status.dataset.error = String(isError);
}

function setupPlayerColorControls() {
    const input = document.querySelector("#playerColorInput");
    if (!input) { return; }
    const saveButton = document.querySelector("#savePlayerColorButton");
    const resetButton = document.querySelector("#resetPlayerColorButton");

    async function updateColor(color) {
        saveButton.disabled = true;
        resetButton.disabled = true;
        setPlayerColorStatus(color === null ? "yay randommm color! i set it now." : "I save this.");
        try {
            const response = await fetch("/api/player-color", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ color })
            });
            if (!response.ok) {
                throw new Error(await response.text() || "I can't save the color. (cus I'm a burnt table cloth)");
            }
            const result = await response.json();
            setPlayerColorStatus(result.color ? "okay, I saved it." : "random is color now");
        } catch (error) {
            setPlayerColorStatus(error.message, true);
        } finally {
            saveButton.disabled = false;
            resetButton.disabled = false;
        }
    }

    saveButton.addEventListener("click", () => updateColor(input.value));
    resetButton.addEventListener("click", () => updateColor(null));

    fetch("/api/player-color/state")
        .then(async response => {
            if (!response.ok) {
                throw new Error(await response.text() || "I can't load your color rn.");
            }
            return response.json();
        })
        .then(({ color }) => {
            if (color) {
                input.value = color;
                setPlayerColorStatus("your color, is yeah.");
            } else {
                setPlayerColorStatus("your random is color.");
            }
        })
        .catch(error => setPlayerColorStatus(error.message, true));
}

const MAX_PROFILE_IMAGE_BYTES = 2 * 1024 * 1024;
let profileImagePreviewUrl = null;

function profileImageUrl(username, version) {
    return `/api/profile-image?${new URLSearchParams({ player: username, v: version })}`;
}

function setProfileImageStatus(message, isError = false) {
    const status = document.querySelector("#profileImageStatus");
    if (!status) { return; }
    status.textContent = message;
    status.dataset.error = String(isError);
}

function revokeProfileImagePreviewUrl() {
    if (profileImagePreviewUrl) {
        URL.revokeObjectURL(profileImagePreviewUrl);
        profileImagePreviewUrl = null;
    }
}

function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.addEventListener("load", () => {
            if (typeof reader.result === "string") {
                resolve(reader.result);
            } else {
                reject(new Error("That picture won't due. I can't read it. it's uncomperhenable."));
            }
        }, { once: true });
        reader.addEventListener("error", () => {
            reject(reader.error || new Error("I am illiterate, and that picture needed me to read. I am unable to read that picture."));
        }, { once: true });
        reader.readAsDataURL(file);
    });
}

function setupProfileImageControls() {
    const input = document.querySelector("#profileImageInput");
    if (!input) { return; }

    const preview = document.querySelector("#profileImagePreview");
    const saveButton = document.querySelector("#saveProfileImageButton");
    const removeButton = document.querySelector("#removeProfileImageButton");

    input.addEventListener("change", () => {
        revokeProfileImagePreviewUrl();
        const file = input.files?.[0];
        saveButton.disabled = !file;
        if (!file) { return; }
        if (!["image/png", "image/jpeg"].includes(file.type)) {
            input.value = "";
            saveButton.disabled = true;
            setProfileImageStatus("Choose a PNG or JPEG picture.", true);
            return;
        }
        if (file.size > MAX_PROFILE_IMAGE_BYTES) {
            input.value = "";
            saveButton.disabled = true;
            setProfileImageStatus("OH MY 潜山市, that file is more than 2MB so I am physically unable to use it now.", true);
            return;
        }

        profileImagePreviewUrl = URL.createObjectURL(file);
        preview.src = profileImagePreviewUrl;
        preview.hidden = false;
        setProfileImageStatus("Preview selected picture, then save it.");
    });

    saveButton.addEventListener("click", async () => {
        const file = input.files?.[0];
        if (!file) { return; }
        saveButton.disabled = true;
        removeButton.disabled = true;
        setProfileImageStatus("Saving profile picture...");
        try {
            const dataUrl = await readFileAsDataUrl(file);
            const response = await fetch("/api/profile-image", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ dataUrl })
            });
            if (!response.ok) {
                throw new Error(await response.text() || "I refuse to save this profile picture. Not sure why tho");
            }
            const { version } = await response.json();
            revokeProfileImagePreviewUrl();
            preview.src = profileImageUrl(loggedInUname, version);
            preview.hidden = false;
            removeButton.hidden = false;
            input.value = "";
            setProfileImageStatus("Profile picture saved.");
        } catch (error) {
            setProfileImageStatus(error.message, true);
        } finally {
            saveButton.disabled = !input.files?.length;
            removeButton.disabled = false;
        }
    });

    removeButton.addEventListener("click", async () => {
        removeButton.disabled = true;
        saveButton.disabled = true;
        setProfileImageStatus("Removing profile picture...");
        try {
            const response = await fetch("/api/profile-image", { method: "DELETE" });
            if (!response.ok) {
                throw new Error(await response.text() || "nah, I can't get rid of your profile picture. too tired right now.");
            }
            revokeProfileImagePreviewUrl();
            preview.removeAttribute("src");
            preview.hidden = true;
            removeButton.hidden = true;
            input.value = "";
            setProfileImageStatus("Profile picture removed.");
        } catch (error) {
            setProfileImageStatus(error.message, true);
        } finally {
            saveButton.disabled = !input.files?.length;
            removeButton.disabled = removeButton.hidden;
        }
    });

    fetch("/api/profile-image/state")
        .then(async response => {
            if (!response.ok) {
                throw new Error(await response.text() || "I don't feel like loading your profile picture right now.");
            }
            return response.json();
        })
        .then(({ version }) => {
            if (!version) { return; }
            preview.src = profileImageUrl(loggedInUname, version);
            preview.hidden = false;
            removeButton.hidden = false;
        })
        .catch(error => setProfileImageStatus(error.message, true));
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
            throw new Error("The server returned an invalid AP award time. It should arrive at 7pm tho");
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