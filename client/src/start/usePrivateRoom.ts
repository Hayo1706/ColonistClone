import { useCallback, useState } from "react";
import { cleanPlayerName, privateRoomPrefix, validRoomCode } from "../../../shared/match";
import { apiRootFor } from "../apiUrls";
import { devTag } from "../browserTest/devTag";
import { readLocalPreference, writeLocalPreference } from "../localPreferences";
import { webSocketMatchConnection, type MatchConnectionOptions } from "../match/matchConnection";
import { randomId } from "../match/randomId";

const nameKey = "colonist-player-name";
const tokenKey = "colonist-guest-token";
const lastRoomKey = "colonist-last-room";

let guestToken: string | undefined;

// This secret gives the browser its seat back after a refresh. Other players never see it.
function savedGuestToken() {
  if (guestToken) return guestToken;
  const saved = readLocalPreference(tokenKey);
  guestToken = typeof saved === "string" && saved.startsWith("guest:") ? saved : `guest:${randomId()}`;
  writeLocalPreference(tokenKey, guestToken);
  return guestToken;
}

function savedName() {
  const saved = readLocalPreference(nameKey);
  return typeof saved === "string" ? cleanPlayerName(saved) : "";
}

/** Reads a typed room code or a pasted invite link. */
export function parseRoomCode(input: string) {
  const code = (/[?&]room=([^&#]*)/.exec(input)?.[1] ?? input).replace(/[\s-]/g, "").toUpperCase();
  return validRoomCode(code) ? code : undefined;
}

export function inviteLink(room: string) {
  return `${location.origin}/?room=${room}`;
}

function connectTo(room: string, name: string): MatchConnectionOptions {
  return { open: webSocketMatchConnection(apiRootFor(false), privateRoomPrefix + room, savedGuestToken(), name) };
}

type PrivateRoom = {
  // The start screen step. It stays on "name" until the lobby answers.
  step: "home" | "name";
  name: string;
  room?: string;
  connection?: MatchConnectionOptions;
  // Returning to a lobby this browser was already in, so there is nothing to ask.
  resuming?: boolean;
  opening?: boolean;
  error?: string;
};

function firstStep(): PrivateRoom {
  const name = savedName();
  const invited = new URLSearchParams(location.search).get("room");
  if (invited === null) return { step: "home", name };
  const room = parseRoomCode(invited);
  if (!room) return { step: "home", name, error: "That invite link isn't valid." };
  if (name && readLocalPreference(lastRoomKey) === room) {
    return { step: "name", name, room, resuming: true, connection: connectTo(room, name) };
  }
  return { step: "name", name, room };
}

async function openRoom() {
  const response = await fetch(`${apiRootFor(false)}/rooms${devTag("god") ? "?god" : ""}`, { method: "POST", signal: AbortSignal.timeout(15_000) });
  const { code } = await response.json() as { code?: string };
  if (!response.ok || !code || !validRoomCode(code)) throw new Error("No room code");
  return code;
}

export function usePrivateRoom(enabled: boolean) {
  const [state, setState] = useState<PrivateRoom>(() => enabled ? firstStep() : { step: "home", name: "" });

  const create = useCallback(() => setState(({ name }) => ({ step: "name", name })), []);
  const back = useCallback(() => {
    history.replaceState(null, "", "/");
    setState(({ name }) => ({ step: "home", name }));
  }, []);

  const joinCode = useCallback((input: string) => {
    const room = parseRoomCode(input);
    setState(({ name }) => room ? { step: "name", name, room }
      : { step: "home", name, error: "Enter the 8-character code or the invite link." });
  }, []);

  async function submitName(typed: string) {
    const name = cleanPlayerName(typed);
    if (!name || state.opening || state.connection) return;
    writeLocalPreference(nameKey, name);
    setState((current) => ({ ...current, name, opening: true, error: undefined }));
    try {
      const room = state.room ?? await openRoom();
      writeLocalPreference(lastRoomKey, room);
      // Refreshing now returns to this lobby. Replacing the address does not reload the page.
      history.replaceState(null, "", `/?room=${room}`);
      setState((current) => ({ ...current, room, opening: false, connection: connectTo(room, name) }));
    } catch {
      setState((current) => ({ ...current, opening: false, error: "Could not open a lobby. Try again." }));
    }
  }

  // The lobby turned this player away, for example because it has closed.
  const leave = useCallback((error?: string) => {
    writeLocalPreference(lastRoomKey, null);
    history.replaceState(null, "", "/");
    setState(({ name }) => ({ step: "home", name, error }));
  }, []);

  return { ...state, create, back, joinCode, submitName, leave };
}
