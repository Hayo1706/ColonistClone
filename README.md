# Hex board Discord Activity

An original hex-board game for two to eight players in Discord. Canvas draws the island, and the Worker generates a shared board for each match. Players see the same dice, matching tiles, and turn countdown.

## Run locally

From the repository root in PowerShell, install the dependencies once and start the browser preview:

```powershell
npm.cmd --prefix client ci
npm.cmd --prefix server ci
if (!(Test-Path server/wrangler.toml)) { Copy-Item server/wrangler.example.toml server/wrangler.toml }
npm.cmd run dev:browser
```

Open [http://127.0.0.1:5173/?match=playtest](http://127.0.0.1:5173/?match=playtest) in separately opened tabs. In **New Game**, choose the player count and start the game. Setup begins when all selected seats are online. You can reopen a local test room to resume the same seat until the game expires. Use a new `match` value to run a separate test. The browser preview uses local guest seats and the Worker on port `8787`, with no Discord credentials or tunnel.

For local Discord integration, run `npm.cmd run dev` and follow the Discord setup below.

To test from a phone, run `npm.cmd run dev:lan` and open Vite's **Network** URL on the phone while it is on the same local network. Add `?match=phone-test` to that URL and to the desktop URL to join the same room. The frontend proxies requests to the Worker on loopback. Set `MATCH_DEV_LAN_HOST` to your computer's LAN IP before starting if you want to bind only that interface.

The local browser preview falls back to HTTP if a match WebSocket cannot open. Open `/phone` on the LAN address to join `phone-test` over HTTP immediately, or add `&transport=http` after a custom match name. Both transports can play together in the same local room.

Add `?god` to a local test URL, or `&god` when the URL already has a query. Both testers should use the flag to join the same separate test room. God mode keeps both hands stocked with ten of each resource and playable development card. Bonus Point cards are only available through normal draws.

## Customize the board

All map JSON files live in [layouts](server/src/board/layouts). The default is [classic.json](server/src/board/layouts/classic.json). In `tiles`, list rows from top to bottom and cells from left to right. The loader offsets the second, fourth, and subsequent even-numbered rows half a hex to the right. Use `null` to skip a slot, including at the start of a row. You can omit trailing empty slots.

Add a JSON file with a lowercase, hyphenated filename to [layouts](server/src/board/layouts) to add another option to New Game. Use the same layout format and add a `name` for the map picker. The next client and Worker builds include it automatically.

- `"type": "land"` draws a random resource unless you set `"resource"` to `"lumber"`, `"brick"`, `"wool"`, `"grain"`, `"ore"`, or `"desert"`. The optional map-level `"randomDeserts"` setting reserves some random land slots for deserts.
- Use `"resource": "gold"` for a tile that lets adjacent settlement and city owners choose resources when its number rolls. Gold itself is terrain and has no resource card.
- Give a land cell `"number": 6` to fix its production number instead of drawing one. A fixed number takes its token out of the random mix. Deserts can't have one.
- Give a cell `"labels": ["interior", "hills"]` to include it in named groups. For example, `"labelModifiers": {"interior": {"minimum": {"gold": 1}}}` guarantees at least one gold tile in the interior. Fixed terrain counts toward a group's minimum, and the loader fills remaining requirements from its random land slots.
- `"fog": true` hides a land cell. The first road to reach its corner, including a starting road, reveals it and gives its builder one matching resource if the bank has it.
- `"type": "ship"` places a harbor on water. A specific resource gives a 2:1 trade. Use `"resource": "any"` for a 3:1 trade or omit `"resource"` to draw a random harbor.
- `"type": "ocean"` includes a water hex in the board view. Unlisted coordinates are open water.
- `"type": "trader"` places a labeled marker on the water.
- `"type": "pirate"` marks the water hex where the Seafarers pirate starts, like a desert for the robber. Each map has one.
- `"island": 1` puts a land cell on island 1. The main island is always `0`, which is also the default, and neighbouring land cells must share an island. In Seafarers, `"bonusPoints": 2` on an island's cells awards 2 points for a player's first settlement there, unless it's one of their starting islands. An island without the tag awards nothing.
- In Seafarers, players place starting settlements on island 0 only. Set the map-level `"startIslands": [0, 1, 2, 3]` to allow starting on other islands. A starting island never pays its bonus to a player who started there.
- A fixed `"resource": "desert"` tile may touch land of another island. It then works as a border, as in a desert crossing: corners between the desert and the far island belong to the far island, and the desert belongs to the island in its own tag.
- The map-level `"fogSea": 5` turns that many random fogged land slots into hidden open sea. Revealing one adds it to the water instead of paying a resource.
- Maps that use `rows` instead of `tiles` write a land slot as a resource name such as `"random"`, or as `{ "resource": "random", "island": 1, "bonusPoints": 2 }` to tag it, and write `"sea"` or `"pirate"` for water.

Copy [moon-lagoon.json](server/src/board/layouts/moon-lagoon.json) to start with a playable map. A few example cells are shown below.

```json
{
  "name": "Example Coast",
  "tiles": [
    [
      null,
      { "type": "land" },
      { "type": "land", "resource": "ore", "fog": true }
    ],
    [
      { "type": "trader" },
      { "type": "ship", "resource": "any" },
      { "type": "ocean" }
    ]
  ]
}
```

## Project layout

| File or folder | Responsibility |
| --- | --- |
| `client/src/ActivityApp.tsx` | Activity screen and connection status |
| `client/src/board/` | Board viewport and camera, with Canvas drawing and geometry in `rendering/` and interactive overlays in `pieces/` |
| `client/src/discord/useDiscordActivity.ts` | Embedded App SDK, sign-in, and participant updates |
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

In **Discord → Activities → URL Mappings**, use the production hostnames from your Cloudflare dashboard without `https://`.

| Section | Path | Target |
| --- | --- | --- |
| Root Mapping | `/` | Pages frontend hostname |
| Proxy Path Mappings | `/api` | Worker hostname |

Launch the Activity from Discord to verify sign-in.

Use the production Pages hostname with `/terms/` and `/privacy/` for the Terms of Service and Privacy Policy URLs in the Discord Developer Portal. Both pages are included in the frontend build.
