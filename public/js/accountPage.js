function showAccountRequestFailure(element, error) {
    console.error("Account request failed", error);
    element.innerText = "Could not contact the server. Please try again.";
}

async function _login() {
    const activeModal = document.querySelector("div.modalBkg.active");
    const modalError = activeModal.querySelector("p.modalError");
    let uname = activeModal.querySelector("input.uname").value;
    let passwd = activeModal.querySelector("input.passwd").value;

    if (!uname || !passwd) {
        modalError.innerText = "You must include both username and password.";
        return;
    }

    try {
        const resp = await fetch(`${location.origin}/api/login`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
            body: new URLSearchParams({ uname, passwd })
        });
        if (resp.ok) {
            location.reload();
            return;
        }
        modalError.innerText = await resp.text() || `Login failed (${resp.status}).`;
    } catch (error) {
        showAccountRequestFailure(modalError, error);
    }
}

async function _register() {
    let modalError = getActiveModalBkg().querySelector("p.modalError");

    let uname = document.querySelector("div.modalBkg.active input.uname").value;
    let passwd = document.querySelector("div.modalBkg.active input.passwd").value;

    if (!uname || !passwd) {
        modalError.innerText = "You must include both username and password.";
        return;
    }

    let unameRegex = /^[\w-_]{4,20}$/;
    if (!unameRegex.test(uname)) {
        let errorMsg = "Username must be between 4 and 20 characters must consist of english letters, numbers, \'-\' or \'_\'.";
        return modalError.innerText = errorMsg;
    }

    if (passwd.length < 8) {
        return modalError.innerText = "Password should be minimum 8 characters long.";
    }

    try {
        const resp = await fetch(`${location.origin}/api/register`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
            body: new URLSearchParams({ uname, passwd })
        });
        if (resp.ok) {
            location.reload();
            return;
        }
        modalError.innerText = await resp.text() || `Registration failed (${resp.status}).`;
    } catch (error) {
        showAccountRequestFailure(modalError, error);
    }
}

async function _unregister() {
    let confirmUnregister = await new Promise((resolve, reject) => {
        const modalBkg = document.querySelector("div#confirmUnregisterModalBkg");
        modalBkg.querySelector("button#confirmUnregisterModalOKButton").addEventListener("click", () => { closeModal(); resolve(true); }, { once: true });
        modalBkg.querySelector("button#confirmUnregisterModalCancelButton").addEventListener("click", () => { closeModal(); resolve(false); }, { once: true });
        openModal(modalBkg);
    });
    if (!confirmUnregister) { return; }
    const accountError = document.querySelector("#accountError");
    try {
        const response = await fetch(`${location.origin}/api/unregister`, { method: "DELETE" });
        if (!response.ok) {
            accountError.innerText = await response.text() || `Unregister failed (${response.status}).`;
            return;
        }
        location.reload();
    } catch (error) {
        showAccountRequestFailure(accountError, error);
    }
}

async function _logout() {
    const accountError = document.querySelector("#accountError");
    try {
        const response = await fetch(`${location.origin}/api/logout`, { method: "DELETE" });
        if (!response.ok) {
            accountError.innerText = await response.text() || `Logout failed (${response.status}).`;
            return;
        }
        location.reload();
    } catch (error) {
        showAccountRequestFailure(accountError, error);
    }
}

function setupListeners() {
    document.querySelector("button#modalLogInButton")?.addEventListener("click", _login);
    document.querySelector("button#logOutButton")?.addEventListener("click", _logout);

    document.querySelector("button#modalRegisterButton")?.addEventListener("click", _register);
    document.querySelector("button#unregisterButton")?.addEventListener("click", _unregister);
}