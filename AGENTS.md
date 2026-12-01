# Project instructions

Build an original turn-based hex-board game as a Discord Activity for friends. Colonist.io is a reference for broad mechanics such as resource production, trading, building, and scoring. Use original branding, board layouts, visuals, and rule text. Treat new mechanics as options until the owner chooses them.

Start with 1v1. When adding match logic, keep the supported seat count in match configuration and represent players as a collection so later formats can add seats.

## Current milestone

- Draw the original, full-screen board on Canvas. Keep land five hexes wide by default, water unlabeled, and traders labeled where the JSON places them. Let the Worker assign resources to random slots.
- Use `npm.cmd run dev:browser` from the repo root to start the frontend and Worker for local browser testing.
- Keep the working Discord sign-in available inside the Activity. Keep gameplay rules, room creation, and move handling for later milestones.

## Repository layout

- `client/src/ActivityApp.tsx` assembles the Activity screen. `client/src/board/` loads and renders the board. `client/src/discord/` contains the Embedded App SDK integration and sign-in status.
- `server/src/index.ts` is the Hono Worker entry point. `server/src/board/` owns the board layout and resource assignment. `server/src/auth/` handles the Discord OAuth token exchange.
- `shared/board.ts` defines the board data and resource names, labels, and colors used by the Worker and the client.
- Name UI components in PascalCase and name other TypeScript files by what they do. Keep feature styles alongside their components. Add folders as their first implementations land.
- Open the repository root in WebStorm. Use each package's lockfile and existing scripts. Run `npm ci` where a lockfile is available.
- Discord's root mapping `/` points to the Pages frontend. The proxy path `/api` points to the Worker. Verify the Activity launch and API calls in Discord when changing routes or authentication.
- `VITE_CLIENT_ID` is public configuration. Keep the Discord client secret in local Wrangler secret configuration and deployed Worker secrets. Keep secrets out of Git, frontend variables, and logs.

## Multiplayer architecture

- When multiplayer work starts, add `server/src/game/` for game state and rules and `server/src/rooms/` for persistence and WebSocket transport. Introduce shared protocol types when both client and server need them.
- Keep the rules in plain TypeScript. The client renders player-visible state and sends move requests. The server checks sessions, seats, turns, and move legality, generates random outcomes, and gives each player only the state they can see.
- Use one SQLite-backed Durable Object per match, with WebSocket hibernation between moves. Persist accepted moves before broadcasting. Restore seats and send the latest snapshot on reconnect. Prevent retries from applying a move twice.
- For the first multiplayer playtest, get two signed-in testers into one room, apply a valid move, reject an out-of-turn move, and reopen the Activity to verify that the seat and board persist.

## Verification and hosting

- Run the existing checks for affected packages. Check the board at desktop and narrow widths. Report Discord checks that could not run locally.
- Target Cloudflare's free plan for private playtests. Keep idle rooms quiet and check current quotas before widening access or adding always-on services.

## References

- [Cloudflare Activity starter](https://github.com/oskvr37/discord-activity-cloudflare-starter)
- [Discord Activity development guide](https://docs.discord.com/developers/activities/building-an-activity)
- [Cloudflare Durable Objects](https://developers.cloudflare.com/durable-objects/)
