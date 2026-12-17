import { useEffect, useState } from "react";
import { localBotMatchPrefix, localGodBotMatchPrefix, localGodMatchPrefix } from "../../../shared/match";
import { apiRootFor } from "../apiUrls";
import { webSocketMatchConnection, type MatchConnectionOptions, type OpenMatchConnection } from "../match/matchConnection";
import { randomId } from "../match/randomId";
import { connectLocalMatchHttp } from "./localMatchHttp";

let localGuestToken: string | undefined;

function localSession() {
  const params = new URLSearchParams(location.search);
  const room = params.get("match") ?? (location.pathname === "/phone" ? "phone-test" : "preview");
  const god = params.get("god");
  const godMode = god === "" || god === "1" || god === "true";
  const botSetting = params.get("bots");
  const bots = botSetting === "" || botSetting === "1" || botSetting === "true";
  const prefix = godMode ? (bots ? localGodBotMatchPrefix : localGodMatchPrefix) : (bots ? localBotMatchPrefix : "local-");
  const instance = prefix + (/^[\w-]{1,110}$/.test(room) ? room : "preview");
  const key = "colonist-guest";
  if (!localGuestToken) {
    try {
      localGuestToken = sessionStorage.getItem(key) ?? `guest:${randomId()}`;
      sessionStorage.setItem(key, localGuestToken);
    } catch {
      // Some browser views block storage. Keep the guest seat for this page session.
      localGuestToken ??= `guest:${randomId()}`;
    }
  }
  return { instance, token: localGuestToken };
}

function browserTestConnection(): MatchConnectionOptions {
  const { instance, token } = localSession();
  const openHttp: OpenMatchConnection = (onMessage, onClose) =>
    connectLocalMatchHttp(randomId(), instance, token, onMessage, onClose);
  if (location.pathname === "/phone" || new URLSearchParams(location.search).get("transport") === "http") {
    return { open: openHttp };
  }
  return { open: webSocketMatchConnection(apiRootFor(false), instance, token), fallback: openHttp };
}

export function useBrowserTestMatch(enabled: boolean) {
  const [session, setSession] = useState<{ connection?: MatchConnectionOptions; error?: string }>();
  useEffect(() => {
    if (!import.meta.env.DEV || !enabled) return;
    try {
      setSession({ connection: browserTestConnection() });
    } catch {
      setSession({ error: "Could not start a browser guest session. Open the link in your phone’s browser." });
    }
  }, [enabled]);
  return import.meta.env.DEV && enabled ? session : undefined;
}
