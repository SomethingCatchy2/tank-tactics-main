import { Coord, crd } from "../../lib/coord.js";
import Grid from "../../lib/grid.js";

const COLOURS = {
    gridLines: "darkgrey",
    gridBackground: "white",

    normalPlayerBorder: "darkred",
    loggedInPlayerBorder: "darkblue",
    winnerBorder: "magenta",
    normalPlayerBackground: "lightgrey",
    loggedInPlayerBackground: "lightblue",
    winnerBackground: "rgb(203, 0, 203)",

    normalName: "black",
    winnerName: "darkyellow",

    hpStat: "darkred",
    apStat: "darkgreen",
    rangeStat: "darkorange",

    thisPlayerRangeBorder: "blue",
    thisPlayerRangeFill: "rgb(0, 0, 155, 0.2)", /// "orange" with opacity
    selPlayerRangeBorder: "maroon",
    selPlayerRangeFill: "rgb(155, 0, 0, 0.2)", /// "maroon" with opacity

    reachableSquareFill: "rgb(0, 0, 255, 0.3)",
    selctedSquareBorder: "black",

    currentVote: "rgb(100, 100, 255, 0.7)",
    hasntVoted: "rgb(255, 0, 0, 0.7)"
}

let ws = null;
/**
 * @type {CanvasRenderingContext2D}
*/
let ctx = null;
let width = null, height = null;
let canvasX = null, canvasY = null;

let currState = null;

let originX = null, originY = null;
let squareSide = null, gridSide = null;
let dim = null;

let selectedSquare = null;
let distsFromPlayer = null;

let errorModalOKFunction = null;
let loadingAnimationInterval = null;
let renderScheduled = false;
let reconnectDelay = 500;

function boundOrigin() {
    if (gridSide > width) {
        if (originX > 0) { originX = 0; }
        if (originX + gridSide < width) { originX = width - gridSide; }
    } else {
        originX = width / 2 - gridSide / 2;
    }
    if (gridSide > height) {
        if (originY > 0) { originY = 0; }
        if (originY + gridSide < height) { originY = height - gridSide; }
    } else {
        originY = height / 2 - gridSide / 2;
    }
}

function centerCoordinates(pos) {
    originX = width / 2 - (pos.c * squareSide) - squareSide / 2;
    originY = height / 2 - (pos.r * squareSide) - squareSide / 2;

    boundOrigin();
}

function setup() { /// drawing setup, name borrowed from p5.js
    let { x: cx, y: cy } = ctx.canvas.getBoundingClientRect();
    canvasX = cx;
    canvasY = cy;

    squareSide = Math.max(Math.min(width / dim, height / dim), 45);
    gridSide = squareSide * dim;

    if (loggedInUname && currState.players[loggedInUname].hp > 0) {
        let playerPos = currState.players[loggedInUname].pos;
        centerCoordinates(playerPos);

        distsFromPlayer = currState.grid.getDistsFromPos(playerPos);
    } else {
        let avgR = 0, avgC = 0, aliveCount = 0;
        for (const p in currState.players) {
            if (currState.players[p].pos != null) {
                avgR += currState.players[p].pos.r;
                avgC += currState.players[p].pos.c;
                aliveCount++;
            }
        }
        avgR /= aliveCount;
        avgC /= aliveCount
        centerCoordinates(new Coord(Math.round(avgR), Math.round(avgC)));
    }

}

function drawPlayer(p) {
    let x = originX + p.pos.c * squareSide, y = originY + p.pos.r * squareSide;

    ctx.fillStyle = (p.name == loggedInUname ? COLOURS.loggedInPlayerBorder : COLOURS.normalPlayerBorder);
    if (gameState == "post-game" && currState.winner == p.name) {
        ctx.fillStyle = COLOURS.winnerBorder;
    }
    ctx.fillRect(x, y, squareSide, squareSide);

    const BORDER_WIDTH = 3, MARGIN = 5;

    const left = x + BORDER_WIDTH;
    const top = y + BORDER_WIDTH;
    const right = x + squareSide - BORDER_WIDTH;
    const bottom = y + squareSide - BORDER_WIDTH;
    const middle = x + squareSide / 2;
    const innerWidth = squareSide - 2 * BORDER_WIDTH;

    ctx.fillStyle = (p.name == loggedInUname ? COLOURS.loggedInPlayerBackground : COLOURS.normalPlayerBackground);
    if (gameState == "post-game" && currState.winner == p.name) {
        ctx.fillStyle = COLOURS.winnerBackground;
    }
    ctx.fillRect(left, top, innerWidth, innerWidth);

    ctx.lineWidth = 1;
    ctx.textAlign = "center";
    ctx.font = "10px 'EB Garamond', serif";
    ctx.textBaseline = "top";
    ctx.fillStyle = COLOURS.normalName;
    let name = p.name;
    if (gameState == "post-game" && currState.winner == p.name) {
        ctx.lineWidth = 2;
        ctx.fillStyle = COLOURS.winnerName;
        name = `Win! ${p.name} WInn!`;
    }
    const NAME_CUTOFF = 10;
    if(name.length > NAME_CUTOFF){
        let arr = name = name.split('');
        arr.splice(Math.floor(name.length/2), 0, '\n');
        name = arr.join('');
    }
    name = name.split('\n');
    for(let i = 0; i < name.length; i++){
        ctx.fillText(name[i], middle, top + MARGIN + 10*i, innerWidth);
    }

    ctx.textBaseline = "bottom";

    ctx.fillStyle = COLOURS.hpStat;
    if (p.name == loggedInUname) {
        ctx.textAlign = "left";
        ctx.fillText(`Health: ${p.hp}`, left + MARGIN, bottom - MARGIN, innerWidth);

        ctx.fillStyle = COLOURS.apStat;
        ctx.textAlign = "right";
        ctx.fillText(`${p.ap} :AP`, right - MARGIN, bottom - MARGIN, innerWidth);
    } else {
        ctx.textAlign = "center";
        ctx.fillText(`Health: ${p.hp}`, middle, bottom - MARGIN, innerWidth);
    }
}

const ui = document.querySelector("div.clickedSquareUi");

function drawSelectedUi() {
    if (!loggedInUname || selectedSquare == null || ui.style.display == "") { return; }

    const dialogWidth = ui.clientWidth;
    const dialogHeight = ui.clientHeight;

    let x = originX + selectedSquare.c * squareSide + squareSide / 2 - dialogWidth / 2;
    if (x < 0) { x = originX + selectedSquare.c * squareSide; }
    else if (x + dialogWidth >= width) { x = originX + selectedSquare.c * squareSide + squareSide - dialogWidth; }
    // if(x < 5){ x = 5; }
    // else if(x + dialogWidth >= width-5){ x = width - dialogWidth - 5; }
    let y = originY + selectedSquare.r * squareSide - dialogHeight - 5;
    if (y <= 0) {
        y = originY + selectedSquare.r * squareSide + squareSide + 5;
    }

    ui.style.left = (canvasX + x) + "px";
    ui.style.top = (canvasY + y) + "px";
}

function draw() {
    ctx.fillStyle = COLOURS.gridBackground;
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = COLOURS.gridLines;
    ctx.lineWidth = 1;
    for (let i = 0; i <= dim; i++) {
        ctx.beginPath();
        ctx.moveTo(originX + i * squareSide, originY);
        ctx.lineTo(originX + i * squareSide, originY + gridSide);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(originX, originY + i * squareSide);
        ctx.lineTo(originX + gridSide, originY + i * squareSide);
        ctx.stroke();
    }

    if (loggedInUname && currState.players[loggedInUname].hp > 0) { /// highlight the player's range
        let playerPos = currState.players[loggedInUname].pos;
        let playerRange = currState.players[loggedInUname].range;

        ctx.strokeStyle = COLOURS.thisPlayerRangeBorder;
        ctx.lineWidth = 2;
        ctx.fillStyle = COLOURS.thisPlayerRangeFill;
        ctx.beginPath();
        ctx.rect(
            originX + (playerPos.c - playerRange) * squareSide,
            originY + (playerPos.r - playerRange) * squareSide,
            squareSide * (playerRange * 2 + 1),
            squareSide * (playerRange * 2 + 1)
        );
        ctx.stroke();
        ctx.fill();
        ctx.closePath();
    }
    /// highlight the selected player's range
    if (selectedSquare && currState.grid[selectedSquare] != null && currState.grid[selectedSquare] != loggedInUname) {
        let playerPos = currState.players[currState.grid[selectedSquare]].pos;
        let playerRange = currState.players[currState.grid[selectedSquare]].range;

        ctx.strokeStyle = COLOURS.selPlayerRangeBorder;
        ctx.lineWidth = 2;
        ctx.fillStyle = COLOURS.selPlayerRangeFill;
        ctx.beginPath();
        ctx.rect(
            originX + (playerPos.c - playerRange) * squareSide,
            originY + (playerPos.r - playerRange) * squareSide,
            squareSide * (playerRange * 2 + 1),
            squareSide * (playerRange * 2 + 1)
        );
        ctx.stroke();
        ctx.fill();
        ctx.closePath();
    }

    for (let r = 0; r < dim; r++) {
        for (let c = 0; c < dim; c++) {
            let x = originX + c * squareSide, y = originY + r * squareSide;
            if (loggedInUname && currState.players[loggedInUname].hp > 0) {
                /// highlight reachable
                if ((distsFromPlayer[r][c] <= currState.players[loggedInUname].ap)) {
                    ctx.fillStyle = COLOURS.reachableSquareFill;
                    ctx.fillRect(x, y, squareSide, squareSide);
                }
            }

            if (currState.grid[r][c] != null) {
                const p = currState.players[currState.grid[r][c]];
                if (p.hp > 0) {
                    drawPlayer(p);
                }
            }
            if (selectedSquare != null && selectedSquare.r == r && selectedSquare.c == c) {
                ctx.strokeStyle = COLOURS.selctedSquareBorder;
                ctx.lineWidth = 3;
                ctx.strokeRect(x, y, squareSide, squareSide);
            }
        }
    }

    if (gameState == "in-game" && loggedInUname && currState.players[loggedInUname].hp <= 0) {
        let vote = currState.players[loggedInUname].vote;
        let text;
        if (vote == null) {
            text = `YOU HAVEN'T VOTED`;
            ctx.fillStyle = COLOURS.hasntVoted;
        } else {
            text = `CURRENT VOTE: ${vote}`;
            ctx.fillStyle = COLOURS.currentVote;
        }
        ctx.lineWidth = 1;
        ctx.font = "30px 'Consolas', monospace";
        ctx.textBaseline = "top";
        ctx.textAlign = "center";
        ctx.fillText(text, width / 2, 5, width);
    }

    drawSelectedUi();
}

function updateSelectedMenu() {
    if (selectedSquare && loggedInUname && gameState == "in-game") {
        const imAlive = (currState.players[loggedInUname].hp > 0);
        const selSqOccupied = (currState.grid[selectedSquare] != null);
        const selSqIsMe = (currState.grid[selectedSquare] == loggedInUname);
        const selSqIsOtherPlayer = (selSqOccupied && currState.grid[selectedSquare] != loggedInUname);
        const selSqInRange = (imAlive && Coord.ringDist(selectedSquare, currState.players[loggedInUname].pos) <= currState.players[loggedInUname].range);
        const selSqReachable = (imAlive && distsFromPlayer[selectedSquare] <= currState.players[loggedInUname].ap);
        const ap = currState.players[loggedInUname].ap;

        let allDisabled = true;
        allDisabled &= ui.querySelector("button#moveButton").disabled = !(selSqReachable && !selSqOccupied && imAlive);
        allDisabled &= ui.querySelector("button#attackButton").disabled = !(selSqInRange && selSqIsOtherPlayer && (ap >= 1) && imAlive);
        allDisabled &= ui.querySelector("button#giveButton").disabled = !(selSqInRange && selSqIsOtherPlayer && (ap >= 1) && imAlive);
        allDisabled &= ui.querySelector("button#upgradeButton").disabled = !(selSqIsMe && (ap >= 2) && imAlive);
        allDisabled &= ui.querySelector("button#voteButton").disabled = !(selSqIsOtherPlayer && !imAlive);
        ui.style.display = (allDisabled ? "" : "block");

        if (!ui.querySelector("button#voteButton").disabled) {
            if (currState.players[loggedInUname].vote == currState.grid[selectedSquare]) {
                ui.querySelector("button#voteButton").innerHTML = "No";
            } else {
                ui.querySelector("button#voteButton").innerHTML = "Yes";
            }
        }
    } else {
        ui.querySelector("button#moveButton").disabled = true;
        ui.querySelector("button#attackButton").disabled = true;
        ui.querySelector("button#giveButton").disabled = true;
        ui.querySelector("button#upgradeButton").disabled = true;
        ui.querySelector("button#voteButton").disabled = true;
        ui.style.display = "";
    }
}

function scheduleRender() {
    if (renderScheduled) { return; }
    renderScheduled = true;
    requestAnimationFrame(() => {
        renderScheduled = false;
        if (!currState) { return; }
        draw();
        updateSelectedMenu();
    });
}

function handleClick(cx, cy) {
    const x = cx - originX, y = cy - originY;
    let pos = new Coord(Math.floor(y / squareSide), Math.floor(x / squareSide));

    if (selectedSquare != null && selectedSquare.equals(pos)) {
        selectedSquare = null;
    } else {
        selectedSquare = pos;
    }
    scheduleRender();
}

let panStartCoords = null;
let panOffset = null, originBeforePan = null;
let panningTouch = null;

function addCanvasListeners() {
    ctx.canvas.addEventListener("click", ev => {
        handleClick(ev.clientX - canvasX, ev.clientY - canvasY);
    })
    ctx.canvas.addEventListener("touchstart", ev => {
        if (ev.touches.length != 1) { return; }
        panningTouch = ev.touches[0].identifier;
        panStartCoords = { x: ev.touches[0].clientX - canvasX, y: ev.touches[0].clientY - canvasY };
        panOffset = { x: 0, y: 0 };
        originBeforePan = { x: originX, y: originY };
    });
    ctx.canvas.addEventListener("touchmove", ev => {
        ev.preventDefault();
        for (const touch of ev.changedTouches) {
            if (touch.identifier != panningTouch) { continue }
            panOffset.x = touch.clientX - canvasX - panStartCoords.x;
            panOffset.y = touch.clientY - canvasY - panStartCoords.y;
            originX = originBeforePan.x + panOffset.x;
            originY = originBeforePan.y + panOffset.y;
            boundOrigin();
            scheduleRender();
        }
    });
    ctx.canvas.addEventListener("touchcancel", ev => {
        for (const touch of ev.changedTouches) {
            if (touch.identifier != panningTouch) { continue }
            console.warn("touch canceled: ", ev);
            panningTouch = null;
            panStartCoords = null;
            panOffset = null;
            originX = originBeforePan.x;
            originY = originBeforePan.y;
            originBeforePan = null;
            boundOrigin();
            scheduleRender();
        }
    });
    ctx.canvas.addEventListener("touchend", ev => {
        for (const touch of ev.changedTouches) {
            if (touch.identifier != panningTouch) { continue }
            panningTouch = null;
            panStartCoords = null;
            panOffset = null;
            originBeforePan = null;
        }
    });
}

function parseMessage({ data }) {
    let msg;
    try {
        msg = JSON.parse(data);
    } catch (error) {
        console.error("Could not parse WebSocket message", error);
        return;
    }
    if (!msg || typeof msg != "object" || Array.isArray(msg)) {
        console.error("Received an invalid WebSocket message.");
        return;
    }
    if (msg.type == "gameState") {
        if (typeof msg.state != "string") {
            console.error("Received an invalid game state message.");
            return;
        }
        let nextState;
        try {
            nextState = JSON.parse(msg.state);
            if (!nextState || typeof nextState != "object" || Array.isArray(nextState) ||
                !Number.isInteger(nextState.dim) || nextState.dim < 1 ||
                !nextState.players || typeof nextState.players != "object" ||
                Array.isArray(nextState.players) || typeof nextState.grid != "string") {
                throw new Error("Malformed game state.");
            }
            for (const player of Object.values(nextState.players)) {
                if (!player || typeof player != "object" || Array.isArray(player)) {
                    throw new Error("Malformed player state.");
                }
                player.pos = crd(player.pos);
            }
            nextState.grid = Grid.deserialise(nextState.grid);
        } catch (error) {
            console.error("Could not parse game state", error);
            return;
        }
        currState = nextState;
        dim = currState.dim;
        reconnectDelay = 500;
        if (loadingAnimationInterval != null) {
            clearInterval(loadingAnimationInterval);
            loadingAnimationInterval = null;
        }
        setup();
    } else if (msg.type == "updates") {
        if (!Array.isArray(msg.updates) || !currState) {
            console.error("Received an invalid game update.");
            return;
        }
        msg.updates.forEach(u => {
            if (!u || typeof u.player != "string" || typeof u.stat != "string" ||
                !currState.players[u.player]) {
                console.error("Ignoring malformed game update", u);
                return;
            }
            if (u.stat == "pos") {
                let newCoord = null;
                if (u.val != null) {
                    if (!u.val || !Number.isInteger(u.val.r) || !Number.isInteger(u.val.c) ||
                        u.val.r < 0 || u.val.r >= dim || u.val.c < 0 || u.val.c >= dim) {
                        console.error("Ignoring invalid player position update", u);
                        return;
                    }
                    newCoord = crd(u.val);
                }
                if (currState.players[u.player].pos != null) {
                    currState.grid[currState.players[u.player].pos] = null;
                }
                if (u.val == null) {
                    currState.players[u.player].pos = null;
                } else {
                    currState.players[u.player].pos = newCoord;
                    currState.grid[newCoord] = u.player;
                }
                const self = currState.players[loggedInUname];
                if (self?.pos != null) {
                    distsFromPlayer = currState.grid.getDistsFromPos(self.pos);
                }
            } else {
                currState.players[u.player][u.stat] = u.val;
            }
        });
    } else if (msg.type == "winner") {
        location.href = "/list";
    } else if (msg.type == "error") {
        showErrorModal(msg.msg, null);
    }
    scheduleRender();
}

function sendGameAction(message) {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
        showErrorModal("The game is reconnecting. Please try your action again.", null);
        return false;
    }
    ws.send(JSON.stringify(message));
    return true;
}

function attackModalSubmitted() {
    const amount = Number(getActiveModalBkg().querySelector("input.amount").value);
    sendGameAction({
        "type": "attack",
        "patient": currState.grid[selectedSquare],
        "amount": amount
    });
    closeModal();
}

function giveModalSubmitted() {
    const amount = Number(getActiveModalBkg().querySelector("input.amount").value);
    sendGameAction({
        "type": "give",
        "patient": currState.grid[selectedSquare],
        "amount": amount
    });
    closeModal();
}

function upgradeModalSubmitted() {
    const amount = Number(getActiveModalBkg().querySelector("input.amount").value);
    sendGameAction({
        "type": "upgrade",
        "amount": amount
    });
    closeModal();
}

function attackButtonPressed(askAmount = false) {
    const maxAmount = currState.players[loggedInUname].ap;
    if (maxAmount < 0) { return; }
    if (!askAmount) {
        sendGameAction({
            "type": "attack",
            "patient": currState.grid[selectedSquare],
            "amount": 1
        });
        return;
    }
    const modalBkg = document.querySelector("div.modalBkg#attackModalBkg");
    modalBkg.querySelector("input.amount").max = maxAmount;
    openModal(modalBkg);
}

function giveButtonPressed(askAmount = false) {
    const maxAmount = currState.players[loggedInUname].ap;
    if (maxAmount < 0) { return; }
    if (!askAmount) {
        sendGameAction({
            "type": "give",
            "patient": currState.grid[selectedSquare],
            "amount": 1
        });
        return;
    }
    const modalBkg = document.querySelector("div.modalBkg#giveModalBkg");
    modalBkg.querySelector("input.amount").max = maxAmount;
    openModal(modalBkg);
}

function moveButtonPressed() {
    sendGameAction({
        type: "move",
        coord: selectedSquare.toString()
    });
}

function voteButtonPressed() {
    let vote = currState.grid[selectedSquare];
    if (currState.players[loggedInUname].vote == vote) {
        vote = null;
    }
    sendGameAction({
        type: "vote",
        patient: vote
    });
}

function upgradeButtonPressed(askAmount = false) {
    const maxAmount = Math.floor(currState.players[loggedInUname].ap / 2);
    if (maxAmount < 0) { return; }
    if (!askAmount) {
        sendGameAction({
            "type": "upgrade",
            "amount": 1
        });
        return;
    }
    const modalBkg = document.querySelector("div.modalBkg#upgradeModalBkg");
    modalBkg.querySelector("input.amount").max = maxAmount;
    openModal(modalBkg);
}

function addSingleAndDblClickListener(element, clickListener, dblClickListener) {
    element.addEventListener("click", ev1 => {
        if (element.bigListenerDisabled) { return; }
        element.clickedAgain = false;
        let func = () => {
            element.clickedAgain = true;
            dblClickListener();
        };
        element.addEventListener("click", func, { once: true });
        element.bigListenerDisabled = true;
        setTimeout(() => {
            element.bigListenerDisabled = false;
            if (!element.clickedAgain) {
                clickListener();
            }
            element.removeEventListener("click", func)
        }, 250);
    });
}

function addSelectedMenuListeners() {
    ui.querySelector("button#moveButton").addEventListener("click", () => { moveButtonPressed(); });
    addSingleAndDblClickListener(ui.querySelector("button#attackButton"), () => attackButtonPressed(true), () => attackButtonPressed(false));
    addSingleAndDblClickListener(ui.querySelector("button#giveButton"), () => giveButtonPressed(true), () => giveButtonPressed(false));
    addSingleAndDblClickListener(ui.querySelector("button#upgradeButton"), () => upgradeButtonPressed(true), () => upgradeButtonPressed(false));
    ui.querySelector("button#voteButton").addEventListener("click", () => { voteButtonPressed(); });
}

function addModalListeners() {
    document.querySelector("button#modalAttackButton").addEventListener("click", attackModalSubmitted);
    document.querySelector("button#modalGiveButton").addEventListener("click", giveModalSubmitted);
    document.querySelector("button#modalUpgradeButton").addEventListener("click", upgradeModalSubmitted);
    document.querySelector("div#errorModalBkg button#errorModalOKButton")
        .addEventListener("click", errorModalOKClicked);
}

function errorModalOKClicked() {
    if (typeof errorModalOKFunction == "function") {
        errorModalOKFunction();
    }
    closeModal();
}

function showErrorModal(errorText, okFunction) {
    const modalBkg = document.querySelector("div#errorModalBkg");
    modalBkg.querySelector("p.modalError").innerText = `${errorText}`;
    errorModalOKFunction = okFunction;
    openModal(modalBkg);
}

/**
 * 
 * @param {CanvasRenderingContext2D} _ctx
*/
export async function gamePageInit(_ctx, _width, _height) {
    ctx = _ctx;
    loadingAnimationInterval = setInterval(() => {
        ctx.fillStyle = COLOURS.gridBackground;
        ctx.fillRect(0, 0, width, height);

        ctx.strokeStyle = COLOURS.normalPlayerBorder;
        ctx.lineWidth = 2;
        ctx.beginPath();
        let d = new Date();
        let start = (d.getSeconds() + d.getMilliseconds() / 1000) * 5;
        ctx.arc(width / 2, height / 2, Math.min(width, height) / 5, start, start + 2, true);
        ctx.stroke();
    }, 250);

    const resizeCanvas = () => {
        const rect = ctx.canvas.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) { return; }
        width = rect.width;
        height = rect.height;
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
        const pixelWidth = Math.round(width * pixelRatio);
        const pixelHeight = Math.round(height * pixelRatio);
        if (ctx.canvas.width != pixelWidth || ctx.canvas.height != pixelHeight) {
            ctx.canvas.width = pixelWidth;
            ctx.canvas.height = pixelHeight;
        }
        ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        if (currState) {
            setup();
            scheduleRender();
        }
    };

    addCanvasListeners();
    addSelectedMenuListeners();
    addModalListeners();
    window.addEventListener("resize", resizeCanvas);
    if (typeof ResizeObserver != "undefined") {
        new ResizeObserver(resizeCanvas).observe(ctx.canvas);
    }
    resizeCanvas();

    const scheduleReconnect = () => {
        const delay = reconnectDelay + Math.random() * reconnectDelay * 0.2;
        reconnectDelay = Math.min(reconnectDelay * 2, 30_000);
        console.warn(`WebSocket disconnected; reconnecting in ${Math.round(delay)}ms.`);
        setTimeout(connectWebSocket, delay);
    };
    const connectWebSocket = () => {
        try {
            ws = new WebSocket(`${location.protocol.replace("http", "ws")}//${location.host}/api/ws`);
        } catch (error) {
            console.error("Could not open WebSocket connection", error);
            scheduleReconnect();
            return;
        }
        const currentSocket = ws;
        currentSocket.addEventListener("message", parseMessage);
        currentSocket.addEventListener("close", event => {
            if (ws !== currentSocket) { return; }
            ws = null;
            if (event.code == 1008) {
                showErrorModal("Your session has expired. Reload and sign in again.", location.reload.bind(location));
                return;
            }
            scheduleReconnect();
        });
        currentSocket.addEventListener("error", () => {
            if (currentSocket.readyState === WebSocket.OPEN) {
                currentSocket.close();
            }
        });
    };
    connectWebSocket();
}