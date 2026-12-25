# Hex board Discord Activity

An original hex-board game for two to eight players in Discord or a web browser. Canvas draws the island, and the Worker generates a shared board for each match. Players see the same dice, matching tiles, and turn countdown.

## Run locally

From the repository root in PowerShell, install the dependencies once and start the browser preview:

```powershell
npm.cmd --prefix client ci
npm.cmd --prefix server ci
if (!(Test-Path server/wrangler.toml)) { Copy-Item server/wrangler.example.toml server/wrangler.toml }
npm.cmd run dev:browser
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). The local game works like the published one. You open a private lobby first, and bots take a moment before each move. The browser preview uses the Worker on port `8787`, with no Discord credentials or tunnel.

For quick tests, open [http://127.0.0.1:5173/?test](http://127.0.0.1:5173/?test), or add `&test` when the link already has a query. This skips the start screen, joins a shared test room, and makes bots move instantly. Every separately opened tab is another player. Add `&match=name` to use a separate room. You can reopen a test room to resume the same seat until the game expires.

For local Discord integration, run `npm.cmd run dev` and follow the Discord setup below.

To test from a phone, run `npm.cmd run dev:lan` and open Vite's **Network** URL on the phone while it is on the same local network. Open the same **Network** URL on the desktop, so that **Copy invite** gives a link that works on the phone. The frontend proxies requests to the Worker on loopback. Set `MATCH_DEV_LAN_HOST` to your computer's LAN IP before starting if you want to bind only that interface.

A test room falls back to HTTP if a match WebSocket cannot open. Open `/phone?test` on the LAN address to join the `phone-test` room over HTTP immediately, or add `&transport=http` to another test link. Both transports can play together in the same test room.

Add `?god` before opening a private lobby to give everyone in that lobby God mode. In a test link, add `&god` for every tester, because it joins a separate room. God mode keeps all hands stocked with ten of each resource and playable development card. Bonus Point cards are only available through normal draws. These link options only work in development. The published site and Worker ignore them.

## Private lobbies in a browser

**Private lobby** asks for a name and opens a lobby with a code, and **Copy invite** in New Game copies its link. Anyone with the link can join. The name and a secret guest key stay in the browser, so refreshing returns the player to their seat. Two tabs in one browser are the same player, so use a private window to test a second one.

The board behind the start screen is a saved match in [showcaseMatch.json](client/src/start/showcaseMatch.json).

## Customize the board

All map JSON files live in [layouts](server/src/board/layouts). The default is [classic.json](server/src/board/layouts/classic.json). To add another map to New Game, copy one of them to a new lowercase, hyphenated filename and change its `name`. The next client and Worker builds include it automatically.

`map` draws the board, with one list per row from top to bottom and one item per hex from left to right:

```json
{
  "name": "Example Coast",
  "islandPoints": {"1": 2},
  "map": [
    ["",         "sea",      "port",     "sea",      "sea",      "sea"],
          ["sea",      "random",   "ore",      "any port", "gold 1",   "sea"],
    ["",         "sea",      "fog",      "sea",      "random 1", "sea"],
          ["",         "sea",      "sea",      "pirate",   "sea",      ""]
  ]
}
```

Every second row sits half a hex to the right. The indentation only shows that in the file and has no effect on the board. All rows need the same number of items, so fill open spots with `""`. A wrong row length or a misspelled hex gives an error that names the row.

| Hex | Meaning |
| --- | --- |
| `"lumber"`, `"brick"`, `"wool"`, `"grain"`, `"ore"` | Land with that resource. |
| `"random"` | Land that draws a random resource. |
| `"gold"` | Lets adjacent settlement and city owners choose resources when its number rolls. Gold is terrain and has no resource card. |
| `"desert"` | Land that produces nothing. |
| `"fog"`, `"fog ore"` | Hidden land, random or with a fixed resource. The first road to reach its corner, including a starting road, reveals it and gives its builder one matching resource if the bank has it. |
| `"ore 1"`, `"random 1"`, `"fog 1"` | The same land on island 1. Land without an island number is on the main island, `0`. |
| `"random hills"`, `"fog hills"` | Land in a group that you name yourself. See `groupMinimum` below. |
| `"grain roll 6"`, `"grain 1 roll 6"` | Land with a fixed production number, which comes out of the random mix. Deserts can't have one. |
| `"port"`, `"any port"`, `"lumber port"` | A random harbor, a 3:1 harbor, and a 2:1 harbor for one resource. |
| `"sea"` | A water hex in the board view. A map without any treats every open hex beside the land as sea. |
| `"pirate"` | The water hex where the Seafarers pirate starts, like a desert for the robber. Each map has one. |
| `"trader"` | A labeled marker on the water. |
| `""` | No hex. |

Neighbouring land must be on the same island. The exception is a `"desert"`, which may touch another island and then works as a border, as in a desert crossing: corners between the desert and the far island belong to the far island, and the desert belongs to its own island.

These optional settings go next to `map`:

- `"randomDeserts": 1` turns that many random tiles into deserts.
- `"minimum": {"ore": 3}` guarantees at least that many tiles of a terrain on the whole map. Fixed terrain counts, and random tiles fill the rest.
- `"fogMinimum": {"gold": 1}` does the same among the fogged tiles only.
- `"groupMinimum": {"hills": {"gold": 1}}` does the same among the tiles you mark with that name, such as `"random hills"`. A name is one lowercase word that has no other meaning on a map. A tile can be in several groups, as in `"random hills coast"`. The name comes before the island number, as in `"random hills 1"`.
- `"fogSea": 5` turns that many random fogged tiles into hidden open sea. Revealing one adds it to the water instead of paying a resource. Tiles in a group never become sea.
- `"islandPoints": {"1": 2}` awards 2 points in Seafarers for a player's first settlement on island 1, unless it's one of their starting islands. Other islands award nothing.
- `"startIslands": [0, 1, 2]` lists the islands where players may place starting settlements in Seafarers. Without it, they start on island 0. A starting island never pays its points to a player who started there.

## Project layout

| File or folder | Responsibility |
| --- | --- |
| `client/src/ActivityApp.tsx` | Activity screen and connection status |
| `client/src/board/` | Board viewport and camera, with Canvas drawing and geometry in `rendering/` and interactive overlays in `pieces/` |
| `client/src/discord/useDiscordActivity.ts` | Embedded App SDK, sign-in, and participant updates |
| `client/src/start/` | Start screen, private lobbies for browser players, and the darkened board behind them and New Game |
| `client/functions/api/` | Forwards `/api` on the public website to the Worker |
| `client/src/match/` | Match WebSocket client, with map and game setup in `setup/`, dice and timers in `turn/`, and animations and audio in `feedback/` |
| `client/src/players/` | Card components, player hand, build panel, scoreboard, and trading, each in its own folder |
| `server/src/index.ts` | Hono Worker entry point |
| `server/src/board/` | JSON board layout and resource assignment |
| `server/src/auth/discordOAuth.ts` | Discord token exchange |
| `server/src/game/` | Match rules, with turn flow, resources, and scoring grouped in their own folders |
| `server/src/rooms/` | Match storage, WebSockets, and per-player snapshots |
| `shared/board.ts` | Board types and resource names, labels, and colors |

### Finding the match rules

| Feature | Start here | Related code |
| --- | --- | --- |
| Robber | [robber.ts](server/src/game/robber.ts) handles discards, legal tiles and victims, and theft. | [turns.ts](server/src/game/turn/turns.ts) starts the phase on a seven. [development.ts](server/src/game/development.ts) starts it when a player uses a Guard. |
| Trading | [trading.ts](server/src/game/trading.ts) handles bank exchanges, offers, and replies. | [shared/match.ts](shared/match.ts) defines the trade types and harbor-rate calculations. The [trade UI](client/src/players/trade) displays offers and assembles requests. |
| Resources | [production.ts](server/src/game/resources/production.ts) handles payouts. [resourceBank.ts](server/src/game/resources/resourceBank.ts) computes bank stock and handles resource count validation and payments. | [gold.ts](server/src/game/resources/gold.ts) handles resource choices. [dryStreak.ts](server/src/game/resources/dryStreak.ts) tracks rolls without production for the bonus. |
| Turn order and deadlines | [turns.ts](server/src/game/turn/turns.ts) advances setup, resolves rolls, advances seats, and handles expired deadlines. | [building.ts](server/src/game/building.ts) awards setup resources. [applyMatchAction.ts](server/src/game/turn/applyMatchAction.ts) checks which actions the current phase permits and routes commands to their handlers. |

[MatchRoom.ts](server/src/rooms/MatchRoom.ts) checks the player's seat and revision, processes any expired deadline, applies the move, and saves accepted changes before broadcasting. [matchSnapshot.ts](server/src/rooms/matchSnapshot.ts) prepares each player's view, including the actions and targets the client can show.

Players start with empty hands. Each player places a settlement and adjoining road in seat order, then places a second pair in reverse order. Regular timed turns begin after the last road. Each roll produces one card per adjacent settlement or two per adjacent city for every matching tile. The Build & Buy panel shows the remaining pieces and their costs. On touchscreens, double-tap an empty part of the board to reset the camera.

The server validates seat and turn for every action. End Turn passes play immediately, and reaching the deadline passes play automatically. The countdown pauses when a seated player disconnects and resumes when all seats are online. Each match stores its seat count. New rooms default to two seats and support up to eight.

Local and Discord matches expire two hours after **Start new game**, even if players are still connected. The Worker then deletes the saved game. A room where no game has been started expires two hours after it is created.

The scoreboard shows card totals and public points. Bonus Point cards count toward victory and appear in their owner's score until revealed by a win. The winning board stays visible. Use **New Game** to generate another board for the same seats and set the total hand cap and points needed to win.

## Discord setup

Create or open your app in the [Discord Developer Portal](https://discord.com/developers/applications). Enable Activities and add `https://127.0.0.1` under **OAuth2 → Redirects**.

- Set `VITE_CLIENT_ID` in `client/.env` to the application's public ID.
- For local Discord testing, set `CLIENT_ID`, `CLIENT_SECRET`, and `DISCORD_BOT_TOKEN` in the ignored `server/.dev.vars` file. Get the client secret from **OAuth2** and the bot token from **Bot** in the same Discord application. Keep both credentials out of Git and client settings.
- Point the Discord mappings at HTTPS tunnels to the two local ports. [Discord local development guide](https://docs.discord.com/developers/activities/development-guides/local-development)
- Start the Activity from the launcher in a Discord voice call. The first verified player creates the match automatically. Friends use **Join Activity** in that call and share its match. The Worker checks that each signed-in player is on Discord's participant list for the same Activity instance. A separate launch has a separate match. [Discord Activity instance verification](https://docs.discord.com/developers/activities/development-guides/multiplayer-experience#using-the-activity-instance-api)

## Deploy to Cloudflare

Copy [wrangler.example.toml](server/wrangler.example.toml) to `server/wrangler.toml` if it doesn't exist. For an existing Worker configuration, add the `MATCHES` Durable Object binding and the SQLite migration from the example. If the Worker already has migration tags, use the next unused tag.

Sign in and create the Pages project once. If the project already exists, skip the create command.

```powershell
Push-Location client
npm.cmd exec -- wrangler login
npm.cmd exec -- wrangler pages project create discord-activity-client --production-branch main
Pop-Location
```

From the `main` branch, run `npm.cmd run deploy` to build the frontend and deploy the Worker and Pages site. Set `CLIENT_ID`, `CLIENT_SECRET`, and `DISCORD_BOT_TOKEN` under **Cloudflare → Workers & Pages → discord-activity-server → Settings → Variables and Secrets**. Use the Discord Application ID and save the client secret as a Secret.

The website reaches the Worker through the `GAME_SERVER` service binding in [client/wrangler.toml](client/wrangler.toml). If your Pages project or Worker has another name, change it there.

In **Discord → Activities → URL Mappings**, use the production hostnames from your Cloudflare dashboard without `https://`.

| Section | Path | Target |
| --- | --- | --- |
| Root Mapping | `/` | Pages frontend hostname |
| Proxy Path Mappings | `/api` | Worker hostname |

Launch the Activity from Discord to verify sign-in.

Use the production Pages hostname with `/terms/` and `/privacy/` for the Terms of Service and Privacy Policy URLs in the Discord Developer Portal. Both pages are included in the frontend build.
