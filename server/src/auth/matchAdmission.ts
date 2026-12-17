import {
  localBotMatchPrefix, localGodBotMatchPrefix, localGodMatchPrefix, validMatchInstance, type MatchPlayer,
} from "../../../shared/match";
import { verifyActivityPlayer } from "./verifyActivityPlayer";

export type MatchAdmissionBindings = {
  CLIENT_ID: string;
  DISCORD_BOT_TOKEN?: string;
  LOCAL_MATCHES?: string;
};

function acceptsInstance(instance: string, env: Pick<MatchAdmissionBindings, "LOCAL_MATCHES">) {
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

export type MatchAdmission = { identity: MatchPlayer; godMode: boolean; playtestBots: boolean };

export async function verifyMatchJoin(
  env: MatchAdmissionBindings, instance: string, token: string,
): Promise<MatchAdmission | undefined> {
  if (!acceptsInstance(instance, env)) return;
  if (instance.startsWith("local-")) {
    if (!/^guest:[\da-f-]{36}$/i.test(token)) return;
    return {
      identity: { id: token, name: "" },
      godMode: instance.startsWith(localGodMatchPrefix),
      playtestBots: instance.startsWith(localBotMatchPrefix) || instance.startsWith(localGodBotMatchPrefix),
    };
  }
  const identity = await verifyActivityPlayer(env, instance, token);
  if (identity) return { identity, godMode: false, playtestBots: false };
}
