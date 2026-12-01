# Hex board Discord Activity

An original 1v1 hex-board game for Discord. Canvas draws the island, and the Worker generates a shared board for each match. Both players see the same dice, matching tiles, and ten-second turn countdown.

## Run locally

From the repository root in PowerShell, install the dependencies once and start the browser preview:

```powershell
npm.cmd --prefix client ci
npm.cmd --prefix server ci
if (!(Test-Path server/wrangler.toml)) { Copy-Item server/wrangler.example.toml server/wrangler.toml }
npm.cmd run dev:browser
```

Open [http://127.0.0.1:5173/?match=playtest](http://127.0.0.1:5173/?match=playtest) in two separately opened tabs. The second player starts the countdown. Reload a tab to resume its seat. Use a new `match` value to start a fresh test. The browser preview uses local guest seats and the Worker on port `8787`, with no Discord credentials or tunnel.

For local Discord integration, run `npm.cmd run dev` and follow the Discord setup below.

## Customize the board

All map JSON files live in [layouts](server/src/board/layouts). The default is [classic.json](server/src/board/layouts/classic.json). In `tiles`, list rows from top to bottom and cells from left to right. The loader offsets the second, fourth, and subsequent even-numbered rows half a hex to the right. Use `null` to skip a slot, including at the start of a row. You can omit trailing empty slots.

Add a JSON file with a lowercase, hyphenated filename to [layouts](server/src/board/layouts) to add another option to New Game. Use the same layout format and add a `name` for the map picker. The next client and Worker builds include it automatically.

- `"type": "land"` draws a random resource unless you set `"resource"` to `"lumber"`, `"brick"`, `"wool"`, `"grain"`, `"ore"`, or `"desert"`. The optional map-level `"randomDeserts"` setting reserves some random land slots for deserts.
- Use `"resource": "gold"` for a tile that lets adjacent settlement and city owners choose resources when its number rolls. Gold itself is terrain and has no resource card.
- Give a cell `"labels": ["interior", "hills"]` to include it in named groups. For example, `"labelModifiers": {"interior": {"minimum": {"gold": 1}}}` guarantees at least one gold tile in the interior. Fixed terrain counts toward a group's minimum, and the loader fills remaining requirements from its random land slots.
- `"fog": true` hides a land cell. The first road to reach its corner, including a starting road, reveals it and gives its builder one matching resource if the bank has it.
- `"type": "ship"` places a harbor on water. A specific resource gives a 2:1 trade. Use `"resource": "any"` for a 3:1 trade or omit `"resource"` to draw a random harbor.
- `"type": "ocean"` includes a water hex in the board view. Unlisted coordinates are open water.
- `"type": "trader"` places a labeled marker on the water.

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
| `client/src/board/` | Board data loading, Canvas drawing, and hex geometry |
| `client/src/discord/useDiscordActivity.ts` | Embedded App SDK, sign-in, and participant updates |
| `client/src/match/` | Turn controls and match WebSocket client |
| `server/src/index.ts` | Hono Worker entry point |
| `server/src/board/` | JSON board layout and resource assignment |
| `server/src/auth/discordOAuth.ts` | Discord token exchange |
| `server/src/game/` and `server/src/rooms/` | Dice and turn rules, match storage, and WebSockets |
| `shared/board.ts` | Board types and resource names, labels, and colors |

Both players start with empty hands. For setup, Player 1 places a settlement and adjoining road, then Player 2 places two settlement-and-road pairs, then Player 1 places the final pair. Regular timed turns begin after the last road. Each roll produces one card per adjacent settlement or two per adjacent city for every matching tile. The Build & Buy panel shows the remaining pieces and their costs.

The server validates seat and turn for every action. End Turn passes play immediately, and reaching the deadline passes play automatically. The countdown pauses while either player is disconnected and resumes when both are back.

The scoreboard shows card totals and public points. Bonus Point cards count toward victory and appear in their owner's score until revealed by a win. The winning board stays visible. Use **New Game** to generate another board for the same seats and set the total hand cap and points needed to win.

## Discord setup

Create or open your app in the [Discord Developer Portal](https://discord.com/developers/applications). Enable Activities and add `https://127.0.0.1` under **OAuth2 → Redirects**.

- Create `client/.env` and set `VITE_CLIENT_ID` to the app's Application ID.
- For a local Discord sign-in test, set `CLIENT_ID` and `CLIENT_SECRET` in `server/.dev.vars`. Point the Discord mappings at HTTPS tunnels to the two local ports. [Discord local development guide](https://docs.discord.com/developers/activities/development-guides/local-development)

## Deploy to Cloudflare

Copy [wrangler.example.toml](server/wrangler.example.toml) to `server/wrangler.toml` if it doesn't exist. For an existing Worker configuration, add the `MATCHES` Durable Object binding and the SQLite migration from the example. If the Worker already has migration tags, use the next unused tag.

Sign in and create the Pages project once. If the project already exists, skip the create command.

```powershell
Push-Location client
npm.cmd exec -- wrangler login
npm.cmd exec -- wrangler pages project create discord-activity-client --production-branch main
Pop-Location
```

From the `main` branch, run `npm.cmd run deploy` to build the frontend and deploy the Worker and Pages site. Set `CLIENT_ID` and `CLIENT_SECRET` under **Cloudflare → Workers & Pages → discord-activity-server → Settings → Variables and Secrets**. Use the Discord Application ID and save the client secret as a Secret.

In **Discord → Activities → URL Mappings**, use the production hostnames from your Cloudflare dashboard without `https://`.

| Section | Path | Target |
| --- | --- | --- |
| Root Mapping | `/` | Pages frontend hostname |
| Proxy Path Mappings | `/api` | Worker hostname |

Launch the Activity from Discord to verify sign-in.
