import {
  cleanPlayerName, localBotMatchPrefix, localGodBotMatchPrefix, localGodMatchPrefix, privateRoomPrefix,
  validMatchInstance, validRoomCode, type MatchPlayer,
} from "../../../shared/match";
import { verifyActivityPlayer } from "./verifyActivityPlayer";
import type { DevelopmentOptions } from "../rooms/newGame";

export type MatchAdmissionBindings = {
  CLIENT_ID: string;
  DISCORD_BOT_TOKEN?: string;
  LOCAL_MATCHES?: string;
};

const guestToken = /^guest:[\da-f-]{36}$/i;

export function isPrivateRoom(instance: string) {
  return instance.startsWith(privateRoomPrefix) && validRoomCode(instance.slice(privateRoomPrefix.length));
}

// Everyone in a room sees every player ID, so a browser guest's ID must not reveal the token that proves
// who they are.
async function guestId(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token.toLowerCase()));
  return `guest-${Array.from(new Uint8Array(digest, 0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function acceptsInstance(instance: string, env: Pick<MatchAdmissionBindings, "LOCAL_MATCHES">) {
  if (instance.startsWith(privateRoomPrefix)) return isPrivateRoom(instance);
  return validMatchInstance(instance) && (!instance.startsWith("local-") || env.LOCAL_MATCHES === "true");
}

export function matchInstanceForRequest(request: Request, env: Pick<MatchAdmissionBindings, "LOCAL_MATCHES">) {
  const part = new URL(request.url).pathname.split("/").at(-1) ?? "";
  let instance: string;
  try {
    instance = decodeURIComponent(part);
  } catch {
    return;
  }
  return acceptsInstance(instance, env) ? instance : undefined;
}

export type MatchAdmission = { identity: MatchPlayer; development?: DevelopmentOptions };

export async function verifyMatchJoin(
  env: MatchAdmissionBindings, instance: string, token: string, name = "",
): Promise<MatchAdmission | undefined> {
  if (!acceptsInstance(instance, env)) return;
  if (isPrivateRoom(instance)) {
    if (!guestToken.test(token)) return;
    return { identity: { id: await guestId(token), name: cleanPlayerName(name) } };
  }
  if (instance.startsWith("local-")) {
    if (!guestToken.test(token)) return;
    return {
      identity: { id: token, name: "" },
      development: {
        instantBots: true,
        godMode: instance.startsWith(localGodMatchPrefix),
        playtestBots: instance.startsWith(localBotMatchPrefix) || instance.startsWith(localGodBotMatchPrefix),
      },
    };
  }
  const identity = await verifyActivityPlayer(env, instance, token);
  if (identity) return { identity };
}
