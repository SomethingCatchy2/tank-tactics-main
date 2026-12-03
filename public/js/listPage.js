const socket = new WebSocket(`${location.protocol.replace("http", "ws")}//${location.host}/api/list-ws`);
socket.addEventListener("message", event => {
    try {
        if (JSON.parse(event.data).type === "playersChanged") {
            location.reload();
        }
    } catch (error) {
        console.error("Could not read the player list update.", error);
    }
});
let confettiCanvas = null;
let confettiContext = null;
let confettiParticles = [];
let confettiFrame = null;
const MAX_CONFETTI_PARTICLES = 24000;
const CONFETTI_PARTICLES_PER_BURST = 120;

function randomDarkColor() {
    const channel = () => Math.floor(Math.random() * 200);
    return `rgb(${channel()}, ${channel()}, ${channel()})`;
}

function setCanvasSize() {
    if (!confettiCanvas) return;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    confettiCanvas.width = Math.floor(window.innerWidth * pixelRatio);
    confettiCanvas.height = Math.floor(window.innerHeight * pixelRatio);
    confettiContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
}

function ensureConfettiCanvas() {
    if (confettiCanvas) return;
    confettiCanvas = document.createElement("canvas");
    confettiCanvas.setAttribute("aria-hidden", "true");
    confettiCanvas.style.position = "fixed";
    confettiCanvas.style.inset = "0";
    confettiCanvas.style.width = "100vw";
    confettiCanvas.style.height = "100vh";
    confettiCanvas.style.pointerEvents = "none";
    confettiCanvas.style.zIndex = "9999";
    document.body.append(confettiCanvas);
    confettiContext = confettiCanvas.getContext("2d");
    setCanvasSize();
}

function animateConfetti() {
    confettiContext.clearRect(0, 0, window.innerWidth, window.innerHeight);
    confettiParticles = confettiParticles.filter(particle =>
        particle.y < window.innerHeight + 20 && particle.age < 360);
    for (const particle of confettiParticles) {
        particle.x += particle.velocityX;
        particle.y += particle.velocityY;
        particle.velocityY += 0.12;
        particle.rotation += particle.rotationSpeed;
        particle.age++;

        confettiContext.save();
        confettiContext.translate(particle.x, particle.y);
        confettiContext.rotate(particle.rotation);
        confettiContext.fillStyle = particle.color;
        confettiContext.fillRect(-particle.width / 2, -particle.height / 2,
            particle.width, particle.height);
        confettiContext.restore();
    }
    if (confettiParticles.length) {
        confettiFrame = requestAnimationFrame(animateConfetti);
    } else {
        confettiFrame = null;
    }
}

function throwConfetti() {
    ensureConfettiCanvas();
    const colors = ["#f94144", "#f3722c", "#f9c74f", "#90be6d", "#43aa8b", "#577590"];
    const particlesToAdd = Math.min(CONFETTI_PARTICLES_PER_BURST, MAX_CONFETTI_PARTICLES);
    const overflow = Math.max(0, confettiParticles.length + particlesToAdd - MAX_CONFETTI_PARTICLES);
    if (overflow) confettiParticles.splice(0, overflow);
    for (let index = 0; index < particlesToAdd; index++) {
        confettiParticles.push({
            x: Math.random() * window.innerWidth,
            y: -Math.random() * window.innerHeight * 0.25,
            velocityX: (Math.random() - 0.5) * 5,
            velocityY: 2 + Math.random() * 4,
            rotation: Math.random() * Math.PI,
            rotationSpeed: (Math.random() - 0.5) * 0.2,
            width: 5 + Math.random() * 6,
            height: 7 + Math.random() * 8,
            color: colors[Math.floor(Math.random() * colors.length)],
            age: 0
        });
    }
    if (confettiFrame === null) {
        confettiFrame = requestAnimationFrame(animateConfetti);
    }
}

window.addEventListener("resize", setCanvasSize);
socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (message.type === "confetti") {
        throwConfetti();
    }
});

(async () => {
    const list = await (await fetch(`${location.origin}/api/list_users`)).json();
    const ul = document.querySelector("ul#userlist");
    if (list.length === 0) {
        const paragraph = document.createElement("p");
        paragraph.classList.add("listIsEmptyMessage");
        paragraph.textContent = "No players registered yet.";
        ul.replaceWith(paragraph);
    }
    await getLoggedInUser();
    await getGameState();

    list.sort((a, b) => b.hp - a.hp).forEach(player => {
        const li = document.createElement("li");
        const name = document.createElement("span");
        const isDead = gameState !== "registration" && player.hp <= 0;

        if (player.profileImageVersion) {
            const avatar = document.createElement("img");
            avatar.src = `/api/public-profile-image?${new URLSearchParams({
                player: player.name,
                v: player.profileImageVersion
            })}`;
            avatar.alt = "";
            avatar.width = 24;
            avatar.height = 24;
            avatar.style.objectFit = "cover";
            avatar.style.verticalAlign = "middle";
            avatar.style.marginRight = "6px";
            if (isDead) {
                avatar.style.filter = "grayscale(100%)";
            }
            li.appendChild(avatar);
        }

        name.textContent = player.name;
        if (player.name === window.loggedInUname) {
            name.textContent += " (You)";
        }
        name.addEventListener("click", () => {
            if (socket.readyState === WebSocket.OPEN) {
                socket.send(JSON.stringify({ type: "confetti", target: player.name }));
            }
        });
        name.style.color = isDead ? "#000" : player.nameColor || randomDarkColor();
        li.appendChild(name);

        if (isDead) {
            li.classList.add("playerList-dead");
        } else if (gameState === "post-game" && player.winner) {
            li.classList.add("playerList-winner");
        }
        ul.appendChild(li);
    });
})();
