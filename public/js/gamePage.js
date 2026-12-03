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

    hpStat: "#ffe2e2",
    apStat: "#e1ffe2",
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
let pixelRatio = 1;

let currState = null;
const profileImages = new Map();

let originX = null, originY = null;
let baseSquareSide = null, squareSide = null, gridSide = null;
let zoom = 1;
let dim = null;
let hasUserAdjustedBoard = false;

let selectedSquare = null;
let distsFromPlayer = null;

let errorModalOKFunction = null;
let resizeObserver = null;
let pixelRatioQuery = null;
let gameStateTimeout = null;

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
    const fitSide = Math.min(width / dim, height / dim);
    baseSquareSide = Math.max(fitSide, 45);
    zoom = Math.min(1, fitSide / baseSquareSide);
    squareSide = baseSquareSide * zoom;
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
        if (aliveCount) {
            avgR /= aliveCount;
            avgC /= aliveCount;
            centerCoordinates(new Coord(Math.round(avgR), Math.round(avgC)));
        } else {
            originX = width / 2 - gridSide / 2;
            originY = height / 2 - gridSide / 2;
        }
    }
    boundOrigin();
}

function resizeCanvas() {
    if (!ctx) return;
    const container = ctx.canvas.parentElement;
    const rect = container.getBoundingClientRect();
    const previousWidth = width;
    const previousHeight = height;
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    ctx.canvas.style.width = `${width}px`;
    ctx.canvas.style.height = `${height}px`;
    canvasX = rect.left;
    canvasY = rect.top;
    pixelRatio = window.devicePixelRatio || 1;
    ctx.canvas.width = Math.max(1, Math.round(width * pixelRatio));
    ctx.canvas.height = Math.max(1, Math.round(height * pixelRatio));
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

    if (currState && dim) {
        if (!hasUserAdjustedBoard) {
            setup();
            draw();
            return;
        }
        const fitSide = Math.min(width / dim, height / dim);
        baseSquareSide = Math.max(fitSide, 45);
        squareSide = baseSquareSide * zoom;
        gridSide = squareSide * dim;
        originX += (width - previousWidth) / 2;
        originY += (height - previousHeight) / 2;
        boundOrigin();
        draw();
    }
}

function observePixelRatio() {
    if (pixelRatioQuery) {
        if (pixelRatioQuery.removeEventListener) {
            pixelRatioQuery.removeEventListener("change", onPixelRatioChange);
        } else {
            pixelRatioQuery.removeListener(onPixelRatioChange);
        }
    }
    if (!window.matchMedia) return;
    pixelRatioQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    if (pixelRatioQuery.addEventListener) {
        pixelRatioQuery.addEventListener("change", onPixelRatioChange, { once: true });
    } else {
        pixelRatioQuery.addListener(onPixelRatioChange);
    }
}

function onPixelRatioChange() {
    resizeCanvas();
    observePixelRatio();
}

function setZoom(nextZoom, focusX = width / 2, focusY = height / 2, userInitiated = true) {
    if (!dim || !baseSquareSide) return;
    const minZoom = Math.min(0.15, Math.min(width / dim, height / dim) / baseSquareSide);
    const boundedZoom = Math.max(minZoom, Math.min(5, nextZoom));
    if (boundedZoom === zoom || !squareSide) return;
    const boardX = (focusX - originX) / squareSide;
    const boardY = (focusY - originY) / squareSide;
    zoom = boundedZoom;
    if (userInitiated) hasUserAdjustedBoard = true;
    squareSide = baseSquareSide * zoom;
    gridSide = squareSide * dim;
    originX = focusX - boardX * squareSide;
    originY = focusY - boardY * squareSide;
    boundOrigin();
    draw();
    updateSelectedMenu();
}

function fitBoard() {
    if (!dim) return;
    const fitSide = Math.min(width / dim, height / dim);
    setZoom(Math.min(1, fitSide / baseSquareSide), width / 2, height / 2, false);
    hasUserAdjustedBoard = false;
}

function getProfileImage(player) {
    const version = player.profileImageVersion;
    if (!version) {
        profileImages.delete(player.name);
        return null;
    }

    const cached = profileImages.get(player.name);
    if (cached?.version === version) {
        return cached.image.complete && cached.image.naturalWidth > 0 ? cached.image : null;
    }

    const image = new Image();
    const entry = { version, image };
    profileImages.set(player.name, entry);
    image.addEventListener("load", () => {
        if (profileImages.get(player.name) === entry) { draw(); }
    });
    image.addEventListener("error", () => {
        console.error(`Could not load the profile picture for ${player.name}.`);
    }, { once: true });
    image.src = `/api/profile-image?${new URLSearchParams({
        player: player.name,
        v: version
    })}`;
    return null;
}

function wrapPlayerName(text, maxWidth, maxLines, font) {
    ctx.font = font;
    const characters = Array.from(text);
    const lines = [];
    let current = "";
    let truncated = false;

    for (const character of characters) {
        if (!current && character === " ") { continue; }
        let candidate = current + character;
        while (ctx.measureText(candidate).width > maxWidth && current) {
            const lastSpace = current.lastIndexOf(" ");
            if (lastSpace >= 0) {
                lines.push(current.slice(0, lastSpace));
                current = current.slice(lastSpace + 1);
            } else {
                const currentCharacters = Array.from(current);
                lines.push(currentCharacters.slice(0, -1).join(""));
                current = currentCharacters.at(-1) ?? "";
            }
            if (lines.length >= maxLines) {
                truncated = true;
                break;
            }
            candidate = current + character;
        }
        if (truncated) { break; }
        current = candidate;
    }

    if (current && !truncated) { lines.push(current.trim()); }
    if (lines.length > maxLines) {
        lines.length = maxLines;
        truncated = true;
    }
    if (truncated && lines.length) {
        let lastLine = Array.from(lines[maxLines - 1]);
        while (lastLine.length && ctx.measureText(`${lastLine.join("")}…`).width > maxWidth) {
            lastLine.pop();
        }
        lines[maxLines - 1] = `${lastLine.join("")}…`;
    }
    return lines;
}

function drawPlayer(p) {
    const x = originX + p.pos.c * squareSide;
    const y = originY + p.pos.r * squareSide;
    const isWinner = gameState === "post-game" && currState.winner === p.name;
    const isCurrentPlayer = p.name === loggedInUname;
    const borderColor = isWinner
        ? COLOURS.winnerBorder
        : isCurrentPlayer ? COLOURS.loggedInPlayerBorder : COLOURS.normalPlayerBorder;
    const backgroundColor = isWinner
        ? COLOURS.winnerBackground
        : isCurrentPlayer ? COLOURS.loggedInPlayerBackground : COLOURS.normalPlayerBackground;
    const BORDER_WIDTH = 3;
    const left = x + BORDER_WIDTH;
    const top = y + BORDER_WIDTH;
    const innerWidth = squareSide - BORDER_WIDTH * 2;
    const middle = x + squareSide / 2;
    const bottom = y + squareSide - BORDER_WIDTH;

    ctx.fillStyle = borderColor;
    ctx.fillRect(x, y, squareSide, squareSide);
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(left, top, innerWidth, innerWidth);

    const profileImage = getProfileImage(p);
    if (profileImage) {
        const sourceSize = Math.min(profileImage.naturalWidth, profileImage.naturalHeight);
        const sourceX = (profileImage.naturalWidth - sourceSize) / 2;
        const sourceY = (profileImage.naturalHeight - sourceSize) / 2;
        ctx.drawImage(
            profileImage,
            sourceX, sourceY, sourceSize, sourceSize,
            left, top, innerWidth, innerWidth
        );
    }

    const viewportSize = Math.min(width, height);
    const nameFontSize = Math.max(8, Math.min(20, squareSide * 0.06, viewportSize * 0.025));
    const nameLineHeight = nameFontSize * 1.15;
    const nameFont = `${nameFontSize}px 'EB Garamond', serif`;
    const nameAreaHeight = innerWidth * 0.4;
    const maxNameLines = Math.max(1, Math.min(5, Math.floor((nameAreaHeight - 4) / nameLineHeight)));
    const displayedName = isWinner ? `Win! ${p.name} WInn!` : p.name;
    const nameLines = wrapPlayerName(displayedName, innerWidth - 8, maxNameLines, nameFont);
    const namePanelHeight = nameLines.length * nameLineHeight + 4;

    ctx.fillStyle = "rgba(0, 0, 0, 0.72)";
    ctx.fillRect(left, top, innerWidth, namePanelHeight);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = nameFont;
    ctx.fillStyle = isWinner ? "#fff17a" : "#ffffff";
    for (let i = 0; i < nameLines.length; i++) {
        ctx.fillText(nameLines[i], middle, top + 2 + nameLineHeight * (i + 0.5), innerWidth - 8);
    }

    const statsFontSize = Math.max(7, Math.min(16, nameFontSize * 0.85));
    const statsLineHeight = statsFontSize * 1.2;
    const compactStats = innerWidth < 95;
    const statsLineCount = isCurrentPlayer && compactStats ? 2 : 1;
    const statsPanelHeight = statsLineCount * statsLineHeight + 4;
    const statsPanelTop = bottom - statsPanelHeight;
    ctx.fillStyle = "rgba(0, 0, 0, 0.76)";
    ctx.fillRect(left, statsPanelTop, innerWidth, statsPanelHeight);
    ctx.font = `${statsFontSize}px 'EB Garamond', serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    if (compactStats) {
        ctx.fillStyle = COLOURS.hpStat;
        ctx.fillText(`HP: ${p.hp}`, middle, statsPanelTop + statsLineHeight / 2 + 2, innerWidth - 6);
        if (isCurrentPlayer) {
            ctx.fillStyle = COLOURS.apStat;
            ctx.fillText(`AP: ${p.ap}`, middle, statsPanelTop + statsLineHeight * 1.5 + 2, innerWidth - 6);
        }
    } else {
        ctx.fillStyle = COLOURS.hpStat;
        if (isCurrentPlayer) {
            ctx.textAlign = "left";
            ctx.fillText(`Health: ${p.hp}`, left + 4, statsPanelTop + statsPanelHeight / 2, innerWidth / 2 - 6);
            ctx.fillStyle = COLOURS.apStat;
            ctx.textAlign = "right";
            ctx.fillText(`AP: ${p.ap}`, left + innerWidth - 4, statsPanelTop + statsPanelHeight / 2, innerWidth / 2 - 6);
        } else {
            ctx.textAlign = "center";
            ctx.fillText(`Health: ${p.hp}`, middle, statsPanelTop + statsPanelHeight / 2, innerWidth - 8);
        }
    }

    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, squareSide - 1, squareSide - 1);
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

    ui.style.left = canvasX + x + "px";
    ui.style.top = canvasY + y + "px";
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

function handleClick(cx, cy) {
    if (!currState || !dim || !squareSide) return;
    const x = cx - originX, y = cy - originY;
    let pos = new Coord(Math.floor(y / squareSide), Math.floor(x / squareSide));
    if (!pos.inBounds(dim)) return;

    if (selectedSquare != null && selectedSquare.equals(pos)) {
        selectedSquare = null;
    } else {
        selectedSquare = pos;
    }
    updateSelectedMenu();

    draw();
}

let activePointer = null;
const activePointers = new Map();
let pinchGesture = null;

function addCanvasListeners() {
    const canvas = ctx.canvas;
    canvas.addEventListener("pointerdown", event => {
        if (!currState || !dim) return;
        if (event.pointerType === "mouse" && event.button !== 0) return;
        const point = { x: event.clientX, y: event.clientY };
        activePointers.set(event.pointerId, point);
        canvas.setPointerCapture(event.pointerId);
        if (activePointers.size === 2) {
            const [first, second] = [...activePointers.values()];
            pinchGesture = {
                distance: Math.hypot(second.x - first.x, second.y - first.y),
                zoom
            };
            activePointer = null;
            canvas.classList.remove("is-panning");
            return;
        }
        activePointer = {
            id: event.pointerId,
            startX: point.x,
            startY: point.y,
            originX,
            originY,
            moved: false
        };
    });
    canvas.addEventListener("pointermove", event => {
        if (activePointers.has(event.pointerId)) {
            activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        }
        if (pinchGesture && activePointers.size >= 2) {
            const [first, second] = [...activePointers.values()];
            const distance = Math.hypot(second.x - first.x, second.y - first.y);
            if (pinchGesture.distance > 0) {
                setZoom(
                    pinchGesture.zoom * distance / pinchGesture.distance,
                    (first.x + second.x) / 2 - canvasX,
                    (first.y + second.y) / 2 - canvasY
                );
            }
            return;
        }
        if (!activePointer || event.pointerId !== activePointer.id) return;
        const deltaX = event.clientX - activePointer.startX;
        const deltaY = event.clientY - activePointer.startY;
        if (!activePointer.moved && Math.hypot(deltaX, deltaY) > 4) {
            activePointer.moved = true;
            hasUserAdjustedBoard = true;
            canvas.classList.add("is-panning");
        }
        if (!activePointer.moved) return;
        originX = activePointer.originX + deltaX;
        originY = activePointer.originY + deltaY;
        boundOrigin();
        draw();
    });
    const finishPointer = event => {
        if (pinchGesture) {
            activePointers.delete(event.pointerId);
            if (activePointers.size < 2) {
                pinchGesture = null;
                const remaining = activePointers.entries().next().value;
                if (remaining) {
                    const [id, point] = remaining;
                    activePointer = {
                        id,
                        startX: point.x,
                        startY: point.y,
                        originX,
                        originY,
                        moved: true
                    };
                    canvas.classList.add("is-panning");
                } else {
                    activePointer = null;
                    canvas.classList.remove("is-panning");
                }
            }
            return;
        }
        if (!activePointer || event.pointerId !== activePointer.id) return;
        const pointer = activePointer;
        activePointer = null;
        activePointers.delete(event.pointerId);
        canvas.classList.remove("is-panning");
        if (!pointer.moved) {
            handleClick(event.clientX - canvasX, event.clientY - canvasY);
        }
    };
    canvas.addEventListener("pointerup", finishPointer);
    canvas.addEventListener("pointercancel", event => {
        activePointers.delete(event.pointerId);
        pinchGesture = null;
        activePointer = null;
        canvas.classList.remove("is-panning");
    });
    canvas.addEventListener("wheel", event => {
        if (event.ctrlKey) return;
        event.preventDefault();
        const factor = Math.exp(-event.deltaY * 0.001);
        setZoom(zoom * factor, event.clientX - canvasX, event.clientY - canvasY);
    }, { passive: false });

    document.querySelector("#zoomInButton").addEventListener("click", () => setZoom(zoom * 1.2));
    document.querySelector("#zoomOutButton").addEventListener("click", () => setZoom(zoom / 1.2));
    document.querySelector("#fitBoardButton").addEventListener("click", fitBoard);
}

function parseMessage({ data }) {
    let msg = JSON.parse(data);
    if (msg.type == "gameState") {
        currState = JSON.parse(msg.state);
        for (const p in currState.players) {
            const oldPos = currState.players[p].pos;
            currState.players[p].pos = crd(oldPos);
        }
        currState.grid = Grid.deserialise(currState.grid);
        dim = currState.dim;
        setup();
        clearTimeout(gameStateTimeout);
        document.querySelector("#boardStatus").hidden = true;
    } else if (msg.type == "playerJoined") {
        const player = { ...msg.player, pos: crd(msg.player.pos) };
        currState.players[player.name] = player;
        currState.grid[player.pos] = player.name;
        currState.alivePlayers++;
        if (loggedInUname && currState.players[loggedInUname]?.pos) {
            distsFromPlayer = currState.grid.getDistsFromPos(currState.players[loggedInUname].pos);
        }
    } else if (msg.type == "updates") {
        msg.updates.forEach(u => {
            if (u.stat == "pos") {
                currState.grid[currState.players[u.player].pos] = null;
                if (u.val == null) {
                    currState.players[u.player].pos = null;
                } else {
                    const newCoord = crd(u.val);
                    currState.players[u.player].pos = newCoord;
                    currState.grid[newCoord] = u.player;
                }
                if (loggedInUname != null && currState.players[loggedInUname].pos != null) {
                    distsFromPlayer = currState.grid.getDistsFromPos(currState.players[loggedInUname].pos);
                }
            } else {
                currState.players[u.player][u.stat] = u.val;
            }
        });
    } else if (msg.type == "winner") {
        location.href = "/list";
    } else if (msg.type == "reset") {
        location.href = "/account";
    } else if (msg.type == "profileImage" && currState?.players[msg.player]) {
        currState.players[msg.player].profileImageVersion = msg.version;
        profileImages.delete(msg.player);
    } else if (msg.type == "error") {
        showErrorModal(msg.msg, null);
    }
    draw();
    updateSelectedMenu();
}

function attackModalSubmitted() {
    const amount = Number(getActiveModalBkg().querySelector("input.amount").value);
    ws.send(JSON.stringify({
        "type": "attack",
        "patient": currState.grid[selectedSquare],
        "amount": amount
    }));
    closeModal();
}

function giveModalSubmitted() {
    const amount = Number(getActiveModalBkg().querySelector("input.amount").value);
    ws.send(JSON.stringify({
        "type": "give",
        "patient": currState.grid[selectedSquare],
        "amount": amount
    }));
    closeModal();
}

function upgradeModalSubmitted() {
    const amount = Number(getActiveModalBkg().querySelector("input.amount").value);
    ws.send(JSON.stringify({
        "type": "upgrade",
        "amount": amount
    }));
    closeModal();
}

function attackButtonPressed(askAmount = false) {
    const maxAmount = currState.players[loggedInUname].ap;
    if (maxAmount < 0) { return; }
    if (!askAmount) {
        ws.send(JSON.stringify({
            "type": "attack",
            "patient": currState.grid[selectedSquare],
            "amount": 1
        }));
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
        ws.send(JSON.stringify({
            "type": "give",
            "patient": currState.grid[selectedSquare],
            "amount": 1
        }));
        return;
    }
    const modalBkg = document.querySelector("div.modalBkg#giveModalBkg");
    modalBkg.querySelector("input.amount").max = maxAmount;
    openModal(modalBkg);
}

function moveButtonPressed() {
    ws.send(JSON.stringify({
        type: "move",
        coord: selectedSquare.toString()
    }));
}

function voteButtonPressed() {
    let vote = currState.grid[selectedSquare];
    if (currState.players[loggedInUname].vote == vote) {
        vote = null;
    }
    ws.send(JSON.stringify({
        type: "vote",
        patient: vote
    }));
}

function upgradeButtonPressed(askAmount = false) {
    const maxAmount = Math.floor(currState.players[loggedInUname].ap / 2);
    if (maxAmount < 0) { return; }
    if (!askAmount) {
        ws.send(JSON.stringify({
            "type": "upgrade",
            "amount": 1
        }));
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
    resizeCanvas();
    window.addEventListener("resize", resizeCanvas);
    if (window.ResizeObserver) {
        resizeObserver = new ResizeObserver(resizeCanvas);
        resizeObserver.observe(ctx.canvas.parentElement);
    }
    observePixelRatio();

    document.querySelector("button#modalAttackButton").addEventListener("click", attackModalSubmitted);
    document.querySelector("button#modalGiveButton").addEventListener("click", giveModalSubmitted);
    document.querySelector("button#modalUpgradeButton").addEventListener("click", upgradeModalSubmitted);
    document.querySelector("div#errorModalBkg button#errorModalOKButton")
        .addEventListener("click", errorModalOKClicked);

    let loadingAnimationInterval = setInterval(() => {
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

    ws = new WebSocket(`${location.protocol.replace("http", "ws")}//${location.host}/api/ws`);
    let fatalErrorShown = false;
    const showBoardError = message => {
        if (fatalErrorShown) return;
        fatalErrorShown = true;
        clearInterval(loadingAnimationInterval);
        clearTimeout(gameStateTimeout);
        const status = document.querySelector("#boardStatus");
        status.textContent = message;
        status.hidden = false;
        showErrorModal(message, location.reload.bind(location));
    };
    ws.addEventListener("message", event => {
        try {
            parseMessage(event);
        } catch (error) {
            console.error("Could not process game board data.", error);
            showBoardError("The game board data could not be loaded. Please reload the page.");
        }
    });
    ws.addEventListener("error", () => {
        showBoardError("Could not connect to the game. Please reload the page.");
    });
    ws.addEventListener("close", () => {
        showBoardError("The game connection closed. Please reload the page.");
    });
    gameStateTimeout = setTimeout(() => {
        if (!currState) {
            showBoardError("The game board is taking too long to load. Please reload the page.");
        }
    }, 15000);
    ws.addEventListener("open", () => {
        clearInterval(loadingAnimationInterval);

        addCanvasListeners();
        addSelectedMenuListeners();
    });
}