import { apiRootFor } from "../apiUrls";
import { useEffect, useState } from "react";
import {
  DiscordSDK,
  Events,
  type Types,
} from "@discord/embedded-app-sdk";
import type { PlayerIdentity } from "../players/playerPreview";
import { webSocketMatchConnection, type MatchConnectionOptions } from "../match/matchConnection";

type Participants = Types.GetActivityInstanceConnectedParticipantsResponse;
type DiscordUser = Pick<Participants["participants"][number], "id" | "username" | "global_name" | "nickname" | "avatar">;

let discordSdk: DiscordSDK | undefined;

function toPlayerIdentity(user: DiscordUser): PlayerIdentity {
  return { id: user.id, name: user.nickname || user.global_name || user.username, avatar: user.avatar ?? undefined };
}

export function useDiscordActivity(enabled: boolean) {
  const [authError, setAuthError] = useState<string>();
  const [user, setUser] = useState<PlayerIdentity>();
  const [participants, setParticipants] = useState<PlayerIdentity[]>([]);
  const [matchConnection, setMatchConnection] = useState<MatchConnectionOptions>();

  useEffect(() => {
    if (!enabled) return;

    const controller = new AbortController();
    const { signal } = controller;
    const apiRoot = apiRootFor(true);
    let failureMessage = "Could not connect to Discord.";
    let unsubscribe: (() => void) | undefined;

    async function connect() {
      const clientId = import.meta.env.VITE_CLIENT_ID;
      if (!clientId) {
        failureMessage = "Discord sign-in requires VITE_CLIENT_ID.";
        throw new Error("Missing Discord application ID");
      }

      const sdk = (discordSdk ??= new DiscordSDK(clientId));
      await sdk.ready();
      if (signal.aborted) return;

      failureMessage = "Discord authorization failed. Check the app settings and try again.";
      const { code } = await sdk.commands.authorize({
        client_id: clientId,
        response_type: "code",
        state: "",
        prompt: "none",
        scope: ["identify"],
      });
      if (signal.aborted) return;
      if (!code) throw new Error("Missing authorization code");

      failureMessage = "Token exchange failed. Check the /api URL mapping and Worker credentials.";
      const response = await fetch(`${apiRoot}/token`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      if (!response.ok) {
        failureMessage = `Token exchange failed (HTTP ${response.status}). Check the /api mapping and Worker credentials.`;
        throw new Error("Token endpoint returned an error");
      }
      const { access_token } = (await response.json()) as { access_token: string };
      if (signal.aborted) return;
      if (!access_token) throw new Error("Missing access token");

      failureMessage = "Discord rejected the sign-in. Relaunch the Activity and try again.";
      const auth = await sdk.commands.authenticate({ access_token });
      if (signal.aborted) return;
      setUser(toPlayerIdentity(auth.user));
      setMatchConnection({ open: webSocketMatchConnection(apiRoot, sdk.instanceId, access_token) });

      let receivedUpdate = false;
      const readParticipants = (update: Participants) =>
        update.participants.filter(({ bot }) => !bot).map(toPlayerIdentity);
      const updateParticipants = (update: Participants) => {
        if (signal.aborted) return;
        receivedUpdate = true;
        setParticipants(readParticipants(update));
      };
      unsubscribe = () => {
        void sdk
          .unsubscribe(Events.ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE, updateParticipants)
          .catch(() => {});
      };
      // Presence can fail independently of sign-in.
      void sdk
        .subscribe(Events.ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE, updateParticipants)
        .catch(() => {});
      void sdk.commands.getInstanceConnectedParticipants().then((snapshot) => {
        if (!signal.aborted && !receivedUpdate) setParticipants(readParticipants(snapshot));
      }, () => {});
    }

    void connect().catch((error: unknown) => {
      if (signal.aborted) return;
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? error.code
          : undefined;
      const details = typeof code === "number" ? ` (Discord error ${code})` : "";
      setAuthError(failureMessage + details);
    });

    return () => {
      controller.abort();
      unsubscribe?.();
    };
  }, [enabled]);

  return { authError, user, participants, matchConnection };
}
