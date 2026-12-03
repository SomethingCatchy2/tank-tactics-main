This a fork of another repository. :D

# tank-tactics
Tank Tactics is an implementation of the game "Tank Turn Tactics" from [this GDC talk](https://youtu.be/t9WMNuyjm4w). I made it as close as possible to the game described in the talk, so I recommend watching it and learning the rules that way. For the people who don't want to do that, I have this guide for them.

| README Links          |      Description          |
| :-------------------- | :-----------------------: |
| [Rules](#rules) | The rules of the game. |
| [Chat](#chat) | Main, direct, and group chat. |
| [Hosting the game](#hosting-the-game)|How to host and enter the game. |

# Rules
## Goal of the game
The goal of the game is to be the last player standing. You achieve this by attacking others, forming alliances and
outsmarting your opponents with superior group strategy.

## Stats
Each player has 3 stats. They are the following:

### Health (HP)
Health (or HP) is the amount of health a player has left. Every player starts with 3 Health. You can [Attack](#attacking) players to lower their HP. HP can not be healed. Once a player's HP drops to 0, they join [the Jury](#jury) and are no longer able to interact with other players.

### Action Points (AP)
Action points (or AP) are used to [do everything in this game](#actions). Every player starts with one. You can give AP to other players. Once every in-game day, every alive player gets one more AP. You can also obtain AP through [the Jury](#jury).

### Range
Range is the distance where you can't interact with players further than that distance. Every player's range starts at 2. Range can be [upgraded](#upgrading-your-range). You can see your range as the yellow squares around you.

## Actions
There are 4 actions that are able to do in the game, and they are the following:

### Moving
Moving is changing your position. You are able to move one square in any direction (without the diagonals) per [AP](#action-points-ap).

### Attacking
Attacking is reducing another player's [HP](#health-hp). You can only attack in your [range](#range). You remove one HP from your opponent per [AP](#action-points-ap) used.

### Giving AP
You can give [AP](#action-points-ap) to players in your range. You give 1 AP per AP.

### Upgrading Your Range
You can upgrade your [range](#range). You increase your range by 1 for every 2 [AP](#action-points-ap) used.

## Jury
When a player dies, they join the jury. Everyone in the jury votes every in-game day and when the vote ends, every player with 3+ votes gets one extra [AP](#action-points-ap). If you don't vote, your vote will be wasted.

## Spectating
You can spectate. This means watching the game without being logged in.

# Chat
Signed-in players can use the main chat, start direct messages, and create group chats with other players. Messages can be up to 8,000 characters. Blocking a player hides direct messages between those players; messages in shared main and group chats remain visible.

Administrators can mute a player (they can read but not send) or revoke their chat access (they can neither read nor send). These controls are independent and reversible. Administrators can read all chat history, including direct messages, so chat is not private from the administrator. Chat history is stored with the game database; resetting clears it from the active database, but the private reset backup retains the previous data.

# Hosting the game

Tank Tactics is a single-process Node.js application. It serves the static browser UI, HTTP API, and WebSocket connection from the same server. Game and account data are stored on disk as JSON; use persistent storage and run one application instance only.

## Requirements and local setup

Use Node.js 22 or newer and pnpm. From the project root:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm test
```

Create a private `.env` file (permissions `600`) or configure the same values through your hosting provider:

```env
PORT=8080
HOST=127.0.0.1
NODE_ENV=production
DATA_DIR=./data
PUBLIC_ORIGIN=https://game.example.com
ADMIN_PASSWORD=
COOKIE_SECURE=true
USE_HTTPS=false
TRUST_PROXY=true
AP_GIVE_TIME=19:00
AP_TIME_ZONE=America/Denver
```

Generate a unique administrator secret (for example, `openssl rand -base64 36`) and put it in `ADMIN_PASSWORD`. The app refuses to start if `ADMIN_PASSWORD` is missing or weak. `PUBLIC_ORIGIN` must be the exact public origin, including `https://` and no path. `COOKIE_SECURE=true` is the production setting; for local HTTP-only development, explicitly set it to `false`. Production mode requires HTTPS at Node or `TRUST_PROXY=true` behind a TLS-terminating reverse proxy.

Run the app with:

```sh
pnpm start
```

The default listener is `127.0.0.1:8080`, intended to sit behind a reverse proxy. For Docker, the image binds inside the container and stores data in `/data`; mount persistent storage there and supply the required secrets and public origin at runtime. Do not copy `.env`, `db.json`, logs, or certificates into the image.

## Public domain and HTTPS

Point your domain's DNS record to the server's public IP, then configure a reverse proxy such as Caddy to forward the domain to `127.0.0.1:8080`. The proxy must support WebSocket upgrades for `/api/ws` and provide HTTPS. Expose only ports 80 and 443 publicly; keep port 8080 private. If hosting from home, reserve a stable local IP, forward ports 80/443 in the router, and prevent the laptop from sleeping. CGNAT may prevent direct inbound hosting.

## Data and migration

The app writes `db.json` and `log.txt` under `DATA_DIR` (the project root if unset). The directory is created privately when missing; the database and log are restricted to the service account, and database replacements are atomic. Back up the data directory with the app stopped. Do not share or commit it.

Existing accounts remain usable: legacy SHA-256 password records are upgraded to scrypt after a successful login. Existing marked scrypt records are also supported. No account data is discarded automatically. To migrate a running game, stop the old server and securely copy its database and log into the configured data directory before starting the new instance. To start fresh, use an empty data directory and retain a separate private backup of the old one.

## Administrator controls

Open `https://your-domain.example/admin` and sign in with the `ADMIN_PASSWORD` configured on the server. This is a shared administrator password rather than a separate username-based account. The browser receives a short-lived, HTTP-only administrator session cookie; the password is sent only in the sign-in request body and is not saved by the page.

The administrator page can start and end a game, grant AP, move or eliminate players, manage player profile pictures, and rename or delete accounts during registration. Renaming preserves account credentials and active sessions. Reset requires typing `RESET`, removes all player accounts and game state, and writes a private `db.json.backup` in `DATA_DIR` first. The backup contains sensitive account and session data; protect it like the database and retain an additional off-server backup if needed.

Normal players still register and sign in through the public account page. Players start with 0 AP and receive their first AP at the next configured award time. By default, AP is awarded daily at 19:00 in the `America/Denver` timezone. Set `AP_GIVE_TIME` in 24-hour `HH:mm` format and `AP_TIME_ZONE` to an IANA timezone to change the schedule. If the server is down across an award time, it grants at most one missed AP after restart.

Players start with 0 AP and receive their first AP at the next configured award time. By default, AP is awarded daily at 19:00 in the `America/Denver` timezone. Set `AP_GIVE_TIME` in 24-hour `HH:mm` format and `AP_TIME_ZONE` to an IANA timezone to change the schedule. If the server is down across an award time, it grants at most one missed AP after restart.