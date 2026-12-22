# Project instructions

Build an original turn-based hex-board game as a Discord Activity for friends. Colonist.io is a reference for broad mechanics such as resource production, trading, building, and scoring. Use original branding, layouts, visuals, and rule text. Treat new mechanics as options until the owner chooses them.

## Project layout

- `client/src/ActivityApp.tsx` assembles the Activity screen. Keep Canvas rendering and board input in `client/src/board/`, Discord SDK sign-in in `client/src/discord/`, browser-test connections in `client/src/browserTest/`, and shared match connection, controls, and feedback in `client/src/match/`. Keep player panels with their feature styles in `client/src/players/`.
- `server/src/index.ts` routes requests. `server/src/auth/` validates match instance keys and verifies join identities. `server/src/board/` owns JSON layouts and board generation. `server/src/game/` owns gameplay rules. `server/src/rooms/` owns seat admission, WebSocket transport, persistence, and snapshot delivery.
- `shared/` holds protocol types, resource and rule constants used on both sides, and board geometry. Keep server state and hidden rule data out of the client bundle.

## Game composition and match lifecycle

- Keep rules in plain TypeScript. Keep feature validation, move handlers, and legal choices with their feature, and turn order, setup progression, and deadlines under `server/src/game/turn/`.
- Use `server/src/game/modes/defaultGame.ts` to normalize new-game and setup-draft settings. Resolve stored settings as-is. `resolveDefaultGame` builds the typed `MatchPolicy` with `matchPolicy.ts`, which selects Standard or Port Priority through `ports/portRules.ts` and adds the dry-streak rules, and passes it to the lifecycle and snapshot projector. Legacy settings without an expansion ID resolve to Standard. Pass the policy through to building, bank trading, and bot evaluation without resolving it again in those features.
- Resolve per-player rules (prices, piece limits, site restrictions, discard limit) with `rulesForPlayer` in `playerRules.ts` instead of reading settings or cheats in each feature. Keep the Cheat Mode draft, cheat-specific setup and build rules, cheat move handling, and the cheat snapshot fields in `cheatMode.ts`, and the cheat names and rule text in `shared/cheats.ts`. Setup must always leave the active player a legal site: when a cheat restriction would leave none, lift it for that placement.
- The default lifecycle owns readiness, gameplay revision and retry checks, action application, deadline transitions, and bot scheduling. The Worker validates moves and resolves random outcomes. Keep expansions optional and reuse the match lifecycle where their rules fit. Keep seat count on the match and use player collections throughout the rules and UI. Two seats are the default, with up to eight supported.
- `MatchRoom` binds commands to the admitted socket's seat and checks that the seat is still in the match. Serialize match mutations through the room. Save accepted moves before delivery, and save and deliver an expired-deadline transition before handling the arriving command. The game supplies its next wake-up, and the room persists state and schedules the alarm for the earlier of that wake-up and room expiry. Keep the two-hour expiry alarm scheduled while idle.
- `server/src/rooms/lobby.ts` decides the next game's players, host, ready states, and spectators, and every snapshot carries the result as `lobby`. The first player to join is the host. Only the host starts a game, once every player is ready, and the host and bots always count as ready. The seat count is the number of players in the lobby. A bot's difficulty is stored on its player and read by `botProfileFor`.
- Use one SQLite-backed Durable Object per match, with WebSocket hibernation between events. Preserve the stored `match` record, socket attachment shapes (including `verifiedActivity` for admitted local and Discord sockets), and public command and snapshot fields. Restore seats on reconnect and preserve action-specific revision and deduplication rules so retries cannot apply a move twice.
- `defaultGameSnapshot.ts` projects what each recipient may see. Preserve fog masking and visibility for hands, offers, and transient effects. The room selects recipients and sends the projections. Use the server's `allowedActions` for roll, build, and development purchase availability. Keep the local roll countdown, use `options` for build targets, and use `buildPreview` for display.

## Host connections and admission

- The Worker and room use the same validated instance key. `matchAdmission.ts` verifies joins before the room applies shared seat and spectator rules. Keep Discord rooms tied to verified Activity instances. Check the OAuth token's application and the user's membership in the requested instance.
- Discord sign-in supplies a WebSocket connection through the Activity API proxy. Browser-test mode supplies a local guest connection and can use the Vite HTTP bridge. Both use `useMatch` for match messages and reconnects. Browser-test connections are development-only, the HTTP bridge is registered in Vite browser mode, and local guest, God mode, and local room-prefix bot options require `LOCAL_MATCHES=true` on the Worker. `LOCAL_DEV` alone does not grant local admission.
- Keep the deployed OAuth secret and bot token in Worker secrets and keep local credentials in ignored Wrangler configuration.

## Readability and cleanup

- Name components in PascalCase and other files by what they do. Group files and assets with their feature. Keep entry points short and keep the path from an incoming action to its rule easy to trace.
- Reuse existing domain helpers when a rule or calculation is shared. Extract an abstraction when it gives callers a clear responsibility or removes meaningful duplication.
- Remove unused code, exports, styles, and obsolete paths after checking imports, assets, and compatibility requirements. Preserve behavior callers and saved matches rely on. Keep refactors focused on the task.

## Verification and hosting

- Open the repository root in WebStorm. Use each package’s lockfile and existing scripts. Run `npm ci` where a lockfile is available.
- Use `npm.cmd run dev:browser` from the root for local tests, or `npm.cmd run dev:lan` for a phone on the same network. Check the board and controls at desktop and narrow widths. From the root, run `npm.cmd --prefix server test` for the server suite and `npm.cmd --prefix client run lint` and `npm.cmd --prefix client run build` for affected client code. Use `client/node_modules/.bin/tsc.cmd --noEmit -p server/tsconfig.json` for server type checking after installing the client dependencies.
- Measure bot changes in the bot lab (`npm.cmd --prefix server run bot-lab`, see `server/bot-lab/README.md`) before keeping them. Real matches always use the default weights in `botWeights.ts`.
- For multiplayer changes, verify a valid move, out-of-turn rejection, reconnect, and setup and turn order at the affected seat counts. Verify map capacity, turn order, and reconnects at eight seats when changing seat or setup behavior. Report Discord checks that could not run locally.
- Discord’s `/` mapping points to the Pages frontend and `/api` points to the Worker. Verify the Activity launch and API calls in Discord when changing routes or authentication. `VITE_CLIENT_ID` is public configuration.
- Target Cloudflare’s free plan for private playtests. Keep idle rooms quiet and check current quotas before widening access or adding always-on services.

## References

- [Cloudflare Activity starter](https://github.com/oskvr37/discord-activity-cloudflare-starter)
- [Discord Activity development guide](https://docs.discord.com/developers/activities/building-an-activity)
- [Cloudflare Durable Objects](https://developers.cloudflare.com/durable-objects/)
