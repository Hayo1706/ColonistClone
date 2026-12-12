# Project instructions

Build an original turn-based hex-board game as a Discord Activity for friends. Colonist.io is a reference for broad mechanics such as resource production, trading, building, and scoring. Use original branding, layouts, visuals, and rule text. Treat new mechanics as options until the owner chooses them.

## Project layout

- `client/src/ActivityApp.tsx` assembles the Activity screen. Keep Canvas rendering and board input in `client/src/board/`, the Discord SDK and sign-in in `client/src/discord/`, and match controls and feedback in `client/src/match/`. Keep player panels with their feature styles in `client/src/players/`.
- `server/src/index.ts` routes requests. `server/src/auth/` handles Discord identity and Activity membership. `server/src/board/` owns JSON layouts and board generation. `server/src/game/` owns gameplay rules. `server/src/rooms/` owns admission, WebSocket transport, persistence, and player-specific snapshots.
- `shared/` holds protocol types, resource and rule constants used on both sides, and board geometry. Keep server state and hidden rule data out of the client bundle.

## Architecture and expansions

- Keep rules in plain TypeScript and give each feature ownership of its command validation, move handlers, and legal choices. Keep turn order, setup, and deadlines under `server/src/game/turn/`.
- The Worker checks sessions, seats, revisions, turns, and action legality. It resolves random outcomes and saves accepted moves before broadcasting. The client sends requests and renders the Worker’s allowed actions and targets. Each snapshot exposes only what its recipient may see.
- Keep the seat count on each match and use player collections throughout the rules and UI. Two seats are the default, with up to eight supported. An expansion should define its own optional rules or configuration and reuse the match lifecycle. Test map capacity, turn order, and reconnects at the highest supported seat count.
- Use one SQLite-backed Durable Object per match, with WebSocket hibernation between events. Preserve stored matches through compatible state changes. Restore seats on reconnect and prevent command retries from applying a move twice. Keep the two-hour expiry alarm scheduled while a match is idle.
- Keep Discord rooms tied to verified Activity instances. Local guest joining, God mode, and the HTTP fallback belong to browser test mode. Keep the deployed OAuth secret and bot token in Worker secrets and keep local credentials in ignored Wrangler configuration.

## Readability and cleanup

- Name components in PascalCase and other files by what they do. Group files and assets with their feature. Keep entry points short and keep the path from an incoming action to its rule easy to trace.
- Reuse existing domain helpers when a rule or calculation is shared. Extract an abstraction when it gives callers a clear responsibility or removes meaningful duplication.
- Remove unused code, exports, styles, and obsolete paths after checking imports, assets, and compatibility requirements. Preserve behavior callers and saved matches rely on. Keep refactors focused on the task.

## Verification and hosting

- Open the repository root in WebStorm. Use each package’s lockfile and existing scripts. Run `npm ci` where a lockfile is available.
- Use `npm.cmd run dev:browser` from the root for local tests, or `npm.cmd run dev:lan` for a phone on the same network. Run the existing checks for affected packages and check the board and controls at desktop and narrow widths.
- For multiplayer changes, verify a valid move, out-of-turn rejection, reconnect, and setup and turn order at the affected seat counts. Report Discord checks that could not run locally.
- Discord’s `/` mapping points to the Pages frontend and `/api` points to the Worker. Verify the Activity launch and API calls in Discord when changing routes or authentication. `VITE_CLIENT_ID` is public configuration.
- Target Cloudflare’s free plan for private playtests. Keep idle rooms quiet and check current quotas before widening access or adding always-on services.

## References

- [Cloudflare Activity starter](https://github.com/oskvr37/discord-activity-cloudflare-starter)
- [Discord Activity development guide](https://docs.discord.com/developers/activities/building-an-activity)
- [Cloudflare Durable Objects](https://developers.cloudflare.com/durable-objects/)
