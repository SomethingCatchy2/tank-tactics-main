import { appendPrivateLog } from "./data_paths.js";
import Queue from "../lib/queue.js";
import {Coord, crd} from "../lib/coord.js";
const { ringDist } = Coord;
import Grid from "../lib/grid.js";
import { shuffleArray, humanTimestamp } from "../lib/util.js";

export function filterUpdatesForPlayer(updates, forPlayer) {
    return updates.filter(change => change.stat != "ap" || change.player == forPlayer);
}

/**
 * 
 * @param {number} count 
 * @param {number} dim 
 * @returns {Coord[]};
 */
function spreadPlayers(count, dim) {
    /// algoritum za opredelqne poziciite na count igracha v pole dim na dim
    let possible = Array(dim * dim).fill(null).map((_, idx) => crd(Math.floor(idx / dim), idx % dim));
    shuffleArray(possible);
    return possible.slice(0, count);
}

const FAIL = err => ({ success: false, result: err });
/**
 * 
 * @param {change[]} changes 
 * @param {string} event 
 * @returns {{success: boolean, result: change[]}}
 */
const SUCCEED = (changes, event, writeLog=true) => {
    if(writeLog) appendPrivateLog(`[${humanTimestamp()}] ${event}\r\n`);
    return { success: true, result: changes };
};

export default class Game {
    static instance = null;
    constructor(users) {
        if (arguments.length == 0) { return; } // intended to create an empty object to use with deserialise
        // this.dim = 2 * Math.ceil(Math.sqrt(users.length)) + 1;
        this.dim = Math.ceil(users.length); /// original was twenty two by twenty two
        this.grid = new Grid(this.dim);
        let positions = spreadPlayers(users.length, this.dim);
        this.players = Object.create(null);
        this.alivePlayers = users.length;
        users.forEach((uname, idx) => {
            this.players[uname] = {
                name: uname,
                hp: 3,
                ap: 0,
                range: 2,
                pos: positions[idx],
                vote: null
            };
            this.grid[positions[idx]] = uname;
        });
        this.gameOver = false;
        this.winner = null;
    }
    getAvailableSpaceCount() {
        let count = 0;
        for (let r = 0; r < this.dim; r++) {
            for (let c = 0; c < this.dim; c++) {
                if (this.grid[crd(r, c)] == null) count++;
            }
        }
        return count;
    }
    addPlayer(uname) {
        if (this.gameOver || typeof uname !== "string" ||
            Object.hasOwn(this.players, uname)) {
            return null;
        }
        const available = [];
        for (let r = 0; r < this.dim; r++) {
            for (let c = 0; c < this.dim; c++) {
                const pos = crd(r, c);
                if (this.grid[pos] == null) available.push(pos);
            }
        }
        if (!available.length) return null;

        shuffleArray(available);
        const player = {
            name: uname,
            hp: 3,
            ap: 0,
            range: 2,
            pos: available[0],
            vote: null
        };
        this.players[uname] = player;
        this.grid[player.pos] = uname;
        this.alivePlayers++;
        return player;
    }
    static deserialise(str) {
        let obj = JSON.parse(str);
        let ret = new Game();
        ret.dim = obj.dim;
        ret.alivePlayers = obj.alivePlayers;
        ret.gameOver = obj.gameOver;
        ret.winner = obj.winner;
        ret.players = obj.players;
        ret.grid = Grid.deserialise(obj.grid);
        Object.keys(ret.players).forEach(p => {
            let pos = crd(ret.players[p].pos);
            ret.players[p].pos = pos;
        });
        return ret;
    }
    serialise() {
        let obj = {
            dim: this.dim,
            alivePlayers: this.alivePlayers,
            gameOver: this.gameOver,
            winner: this.winner,
            players: this.players,
            grid: this.grid.serialise()
        }
        return JSON.stringify(obj);
    }
    serialiseForClient(forPlayer=null){ /// anonymise player votes
        let obj = {
            dim: this.dim,
            alivePlayers: this.alivePlayers,
            gameOver: this.gameOver,
            winner: this.winner,
            players: Object.fromEntries(
                Object.entries(this.players).map(([name, player]) => [name, { ...player }])
            ),
            grid: this.grid.serialise()
        }
        for (const [name, player] of Object.entries(obj.players)) {
            const profileImageVersion = globalThis.db?.accounts?.[name]?.profileImage?.id;
            if (typeof profileImageVersion === "string" && /^[a-f0-9]{32}$/.test(profileImageVersion)) {
                player.profileImageVersion = profileImageVersion;
            }
        }
        for(const uname in obj.players){
            if(uname != forPlayer){
                obj.players[uname].vote = null;
                delete obj.players[uname].ap;
            }
        }
        return JSON.stringify(obj);
    }
    _win(winner) {
        this.winner = winner;
        this.gameOver = true;
    }
    adminGiveAp(player, amount) {
        const target = this.players[player];
        if (this.gameOver) return FAIL("The game has already ended.");
        if (!target || target.hp <= 0) return FAIL("That player is not alive.");
        if (!Number.isSafeInteger(amount) || amount < 1 || amount > 10000 ||
            target.ap + amount > 1000000) {
            return FAIL("AP grant must be between 1 and 10,000 and keep the total below 1,000,000.");
        }
        target.ap += amount;
        return SUCCEED(this._changes(player, ["ap"]), `Administrator granted ${amount} AP to ${player}`);
    }
    adminMove(player, pos) {
        const target = this.players[player];
        if (this.gameOver) return FAIL("The game has already ended.");
        if (!target || target.hp <= 0) return FAIL("That player is not alive.");
        if (!pos || !Number.isInteger(pos.r) || !Number.isInteger(pos.c) || !pos.inBounds(this.dim)) {
            return FAIL("That space is outside of the board.");
        }
        if (this.grid[pos] != null) return FAIL("That space is occupied.");
        this.grid[target.pos] = null;
        this.grid[pos] = player;
        target.pos = pos;
        return SUCCEED(this._changes(player, ["pos"]), `Administrator moved ${player} to ${pos}`);
    }
    adminKill(player) {
        const target = this.players[player];
        if (this.gameOver) return FAIL("The game has already ended.");
        if (!target || target.hp <= 0) return FAIL("That player is not alive.");

        target.hp = 0;
        this.alivePlayers--;
        const changes = this._changes(player, ["hp"]);
        if (target.pos != null) {
            this.grid[target.pos] = null;
            target.pos = null;
            changes.push(...this._changes(player, ["pos"]));
        }
        for (const uname in this.players) {
            if (this.players[uname].vote === player) {
                this.players[uname].vote = null;
                changes.push(...this._changes(uname, ["vote"]));
            }
        }
        if (this.alivePlayers <= 1) {
            const winner = Object.values(this.players).find(candidate => candidate.hp > 0);
            this._win(winner?.name ?? null);
        }
        return SUCCEED(changes, `Administrator eliminated ${player}`);
    }
    /**
     * 
     * @param {Coord} from 
     * @param {Coord} to 
     * @returns {number}
     */
    _routeDist(from, to) {
        /// bfs
        let dists = new Grid(this.dim, Infinity);
        let front = new Queue();
        front.push({ pos: from, dist: 0 });
        while (dists[to] == Infinity && !front.isEmpty) {
            const { pos, dist } = front.pop();
            if (dist < dists[pos]) {
                dists[pos] = dist;
                pos.getNeigh()
                    .filter(e => e.inBounds(this.dim))
                    .filter(e => this.grid[e] == null)
                    .forEach(e => front.push({ pos: e, dist: dist + 1 }));
            }
        }
        return dists[to];
    }
    /**
     * 
     * @param {string} player 
     * @param {string[]} stats 
     * @typedef {{player: string, stat: string, val}} change
     * @returns {change[]}
     */
    _changes(player, stats) {
        let ret = [];
        stats.forEach(s => {
            ret.push({
                player: player,
                stat: s,
                val: this.players[player][s]
            });
        });
        return ret;
    }
    _move(agent, pos, routeLen) {
        this.grid[this.players[agent].pos] = null;
        this.grid[pos] = agent;
        this.players[agent].ap -= routeLen;
        this.players[agent].pos = pos;
        return [...this._changes(agent, ["ap", "pos"])];
    }
    tryMove(agent, pos) {
        if (this.players[agent].hp <= 0) return FAIL("You're dead.");
        if (!pos.inBounds(this.dim)) return FAIL("That space is outside of the board.");
        if (this.grid[pos] != null) return FAIL("That space is occupied.");
        let routeLen = this._routeDist(this.players[agent].pos, pos);
        if (routeLen > this.players[agent].ap) return FAIL("Not enough AP to go that far.");

        let changes = this._move(agent, pos, routeLen);
        return SUCCEED(changes, `${agent} moved to ${pos}`);
    }
    _attack(agent, patient, amount) {
        this.players[agent].ap -= amount;
        this.players[patient].hp -= amount;
        let killChanges = [];
        if (this.players[patient].hp <= 0) {
            this.alivePlayers--;
            for (const uname in this.players) {
                if(this.players[uname].vote == patient){ this.players[uname].vote = null; }
            }
            this.grid[this.players[patient].pos] = null;
            this.players[patient].pos = null;
            killChanges = this._changes(patient, ["pos"]);
            if (this.alivePlayers == 1) {
                this._win(agent);
            }
        }
        return [...this._changes(agent, ["ap"]), ...this._changes(patient, ["hp"]), ...killChanges];
    }
    tryAttack(agent, patient, amount) {
        if (this.players[agent].hp <= 0) return FAIL("You're dead.");
        if (!this.players[patient]) return FAIL("That player doesn't exist.");
        if(this.players[patient].hp <= 0) return FAIL("This player is already dead.");
        if (amount <= 0) return FAIL("You need to deal a positive amount of damage.");
        if (amount > this.players[agent].ap) return FAIL("Not enough AP to attack that much.");
        if (ringDist(this.players[agent].pos, this.players[patient].pos) > this.players[agent].range)
            return FAIL("Player is out of your range.");
        if (amount > this.players[patient].hp)
            return FAIL("You can't over-attack (attack for more hp than your opponent has).");

        let changes = this._attack(agent, patient, amount);
        return SUCCEED(changes, `${agent} attacked ${patient} for ${amount} HP`);
    }
    _give(agent, patient, amount) {
        this.players[agent].ap -= amount;
        this.players[patient].ap += amount;
        return [...this._changes(agent, ["ap"]), ...this._changes(patient, ["ap"])];
    }
    tryGive(agent, patient, amount) {
        if (this.players[agent].hp <= 0) return FAIL("You're dead.");
        if (!this.players[patient]) return FAIL("That player doesn't exist.");
        if(this.players[patient].hp <= 0) return FAIL("This player is dead.");
        if (amount <= 0) return FAIL("You need to give a positive amount of AP.");
        if (amount > this.players[agent].ap) return FAIL("Not enough AP to give that much.");
        if (ringDist(this.players[agent].pos, this.players[patient].pos) > this.players[agent].range)
            return FAIL("Player is out of your range.");
        let changes = this._give(agent, patient, amount);
        return SUCCEED(changes, `${agent} gave ${amount} AP to ${patient}`);
    }
    _upgrade(agent, amount) {
        this.players[agent].ap -= amount * 2;
        this.players[agent].range += amount;
        return [...this._changes(agent, ["ap", "range"])];
    }
    tryUpgrade(agent, amount) {
        if (this.players[agent].hp <= 0) return FAIL("You're dead.");
        if (amount <= 0) return FAIL("Upgrade amount must be positive.");
        if (amount * 2 > this.players[agent].ap) return FAIL("Not enough AP to upgrade your range that much.");
        let changes = this._upgrade(agent, amount);
        return SUCCEED(changes, `${agent} upgraded their range by ${amount}`);
    }
    _vote(agent, patient) {
        this.players[agent].vote = patient;
        return [...this._changes(agent, ["vote"])];
    }
    tryVote(agent, patient) {
        if (this.players[agent].hp > 0) return FAIL("You can't vote when still alive.");
        if (patient != null) {
            if (!this.players[patient]) return FAIL("That player doesn't exist.");
            if (this.players[patient].hp <= 0) return FAIL("That player is also dead.");
        }
        let changes = this._vote(agent, patient);
        return SUCCEED(changes, `${agent} changed their vote to ${patient}`);
    }
    giveOutAP() {
        let voteChangedPlayers = new Set(), apChangedPlayers = new Set();
        /// votes
        let counts = {};
        for (const uname in this.players) { counts[uname] = 0; }
        for(const uname in this.players){
            const p = this.players[uname];
            if(p.hp > 0 || p.vote == null){ continue; }
            counts[p.vote]++;
            this.players[p.name].vote = null;
            voteChangedPlayers.add(p.name);
        }
        for (const uname in counts) {
            if (counts[uname] >= 3) {
                this.players[uname].ap++;
                apChangedPlayers.add(uname);
            }
        }
        /// regular
        for (const uname in this.players) {
            if (this.players[uname].hp > 0) {
                this.players[uname].ap++;
                apChangedPlayers.add(uname);
            }
        }

        let voteChangesNested = Array.from(voteChangedPlayers).map(p => this._changes(p, ["vote"]));
        let apChangesNested = Array.from(apChangedPlayers).map(p => this._changes(p, ["ap"]));

        return {
            vote: SUCCEED(voteChangesNested.flat(), `AP was given out and votes were reset`),
            ap: SUCCEED(apChangesNested.flat(), `AP was given out and votes were reset`, false)
        };
    }
}
