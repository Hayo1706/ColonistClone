import { matchSocketUrl } from "../apiUrls";
import { useCallback, useEffect, useRef, useState } from "react";
import { canRollBeforeDeadline } from "../../../shared/roll";
import { canAcceptTrade } from "../../../shared/trading";
import { canAffordMatchBuild, canAffordMatchDevelopment } from "./buildAffordability";
import { localBotMatchPrefix, localGodBotMatchPrefix, localGodMatchPrefix } from "../../../shared/match";
import type { MatchAction, MatchCommand, MatchMessage, MatchSnapshot } from "../../../shared/match";
import { connectLocalMatchHttp, type LocalMatchConnection } from "./localMatchHttp";
import type { CardFlight } from "./feedback/cardArrivals";
import type { Resource } from "../../../shared/board";

type Session = { instance: string; token: string };
let localGuestToken: string | undefined;

function randomId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();

  // LAN previews use HTTP, where randomUUID may be unavailable.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

function localSession(): Session {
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

export function useMatch(inDiscord: boolean, session?: Session) {
  const connectionRef = useRef<LocalMatchConnection | null>(null);
  const [received, setReceived] = useState<{ snapshot: MatchSnapshot; at: number }>();
  const snapshot = received?.snapshot;
  const [expiredRoll, setExpiredRoll] = useState<MatchSnapshot>();
  const [newRoll, setNewRoll] = useState<MatchSnapshot>();
  const [cardMovements, setCardMovements] = useState<CardFlight[]>([]);
  const [connected, setConnected] = useState(false);
  const [message, setMessage] = useState<string>();

  useEffect(() => {
    setConnected(false);
    setReceived(undefined);
    setExpiredRoll(undefined);
    setNewRoll(undefined);
    setCardMovements([]);
    setMessage(undefined);

    let identity: Session | undefined;
    try {
      identity = inDiscord ? session : import.meta.env.DEV ? localSession() : undefined;
    } catch {
      setMessage("Could not start a browser guest session. Open the link in your phone’s browser.");
      return;
    }
    if (!identity) return;
    let active = true;
    let retry: ReturnType<typeof setTimeout>;
    let joinTimeout: ReturnType<typeof setTimeout>;
    const { instance, token } = identity;
    const endpoint = matchSocketUrl(inDiscord, instance);
    const canUseHttp = import.meta.env.DEV && !inDiscord;
    const preferHttp = canUseHttp &&
      (location.pathname === "/phone" || new URLSearchParams(location.search).get("transport") === "http");

    function connect(useHttp: boolean) {
      let ended = false;
      let receivedSnapshot = false;
      let lastRollTurn: number | undefined;
      let lastBoard: { signature: string; board: MatchSnapshot["board"] } | undefined;
      let lastPortUpgrades: MatchSnapshot["portUpgrades"];
      function handleMessage(data: string) {
        if (!active || ended) return;
        let update: MatchMessage | null;
        try {
          update = JSON.parse(data);
        } catch {
          return;
        }
        if (!update || typeof update !== "object") return;
        if (update.type === "snapshot") {
          clearTimeout(joinTimeout);
          // Keep the canvas from repainting when a move leaves the board layout unchanged.
          const signature = JSON.stringify(update.board);
          if (lastBoard?.signature === signature) {
            update.board = lastBoard.board;
          } else {
            lastBoard = { signature, board: update.board };
          }
          const upgrades = update.portUpgrades;
          if (upgrades && lastPortUpgrades?.length === upgrades.length && upgrades.every(({ q, r, rate }, index) => {
            const previous = lastPortUpgrades?.[index];
            return previous?.q === q && previous.r === r && previous.rate === rate;
          })) {
            update.portUpgrades = lastPortUpgrades;
          } else {
            lastPortUpgrades = upgrades;
          }
          const animateRoll = receivedSnapshot && !!update.roll && update.roll.turn !== lastRollTurn;
          if (receivedSnapshot && update.roll?.turn !== lastRollTurn) setNewRoll(update.roll ? update : undefined);
          if (update.gameStarted) setCardMovements([]);
          if (receivedSnapshot && ((animateRoll && update.roll?.payouts?.length) || update.cardMovement || update.tradeMovement ||
              update.setupPayouts?.length || update.discoveryPayouts?.length || update.takeAllMovements?.length ||
              update.takeTwoCards || update.resourceChoiceCards)) {
            setCardMovements((pending) => [...pending, { ...update, animateRoll }]);
          }
          lastRollTurn = update.roll?.turn;
          receivedSnapshot = true;
          setReceived({ snapshot: update, at: performance.now() });
          setConnected(true);
          setMessage(undefined);
        } else if (update.type === "error" && typeof update.message === "string") {
          setMessage(update.message);
        }
      }

      function handleClose(code: number) {
        if (!active || ended) return;
        ended = true;
        clearTimeout(joinTimeout);
        connectionRef.current = null;
        setConnected(false);
        setNewRoll(undefined);
        setCardMovements([]);
        if (code === 1008) return;
        const fallback = canUseHttp && !useHttp && !receivedSnapshot;
        setMessage((previous) => fallback ? "Trying the local HTTP connection?" : previous ?? (receivedSnapshot
          ? "Match connection lost. Reconnecting?"
          : "Could not open the match connection. Retrying?"));
        retry = setTimeout(() => connect(useHttp || fallback), fallback ? 0 : 1500);
      }

      if (useHttp) {
        connectionRef.current = connectLocalMatchHttp(randomId(), instance, token, handleMessage, handleClose);
      } else {
        const socket = new WebSocket(endpoint.href);
        connectionRef.current = {
          send(data) {
            if (socket.readyState !== WebSocket.OPEN) return false;
            socket.send(data);
            return true;
          },
          close: () => socket.close(),
        };
        socket.onopen = () => {
          if (active && !ended) socket.send(JSON.stringify({ type: "join", token } satisfies MatchCommand));
        };
        socket.onmessage = ({ data }) => {
          if (typeof data === "string") handleMessage(data);
        };
        socket.onclose = ({ code }) => handleClose(code);
      }

      joinTimeout = setTimeout(() => {
        if (!active || ended || receivedSnapshot) return;
        setMessage("The match connection timed out. Retrying?");
        connectionRef.current?.close();
        handleClose(1011);
      }, 12_000);
    }

    connect(preferHttp);
    return () => {
      active = false;
      clearTimeout(retry);
      clearTimeout(joinTimeout);
      connectionRef.current?.close();
      connectionRef.current = null;
    };
  }, [inDiscord, session]);

  const consumeCardMovements = useCallback((revision: number) => {
    setCardMovements((pending) => pending.filter((update) => update.revision !== revision));
  }, []);
  const landResourceCard = useCallback((revision: number, resource: Resource) => {
    setCardMovements((pending) => pending.map((update) => update.revision === revision
      ? { ...update, landed: { ...update.landed, [resource]: (update.landed?.[resource] ?? 0) + 1 } }
      : update));
  }, []);

  useEffect(() => {
    if (!connected || !received) return;
    const { snapshot: update, at } = received;
    if (update.rollDeadline === undefined) return;
    const remaining = update.rollDeadline - update.serverNow - (performance.now() - at);
    const timer = setTimeout(() => setExpiredRoll(update), Math.max(0, Math.ceil(remaining)));
    return () => clearTimeout(timer);
  }, [connected, received]);

  const actions = connected ? snapshot?.allowedActions : undefined;
  const canAct = actions?.build === true || actions?.buyDevelopment === true;
  const canRoll = !!snapshot && !snapshot.spectator && connected && snapshot !== expiredRoll && !snapshot.awaitingNewGame && !snapshot.winnerId &&
    canRollBeforeDeadline(snapshot.ready, snapshot.activePlayerId, snapshot.yourId, snapshot.rollDeadline, snapshot.serverNow);
  const canEndTurn = actions?.end === true;
  const developmentAvailability = connected ? snapshot?.developmentAvailability ?? {} : {};
  const canDiscard = actions?.discard === true;
  const canMoveRobber = actions?.moveRobber === true;
  const canChooseDevelopment = actions?.chooseDevelopment === true;
  const canChooseResources = actions?.chooseResources === true;
  const canStartTrade = actions?.offerTrade === true || actions?.bankTrade === true;

  function act(action: MatchAction) {
    const connection = connectionRef.current;
    if (!received || !connected || !connection) return false;
    const { snapshot, at } = received;
    if (snapshot.spectator) return false;
    const now = snapshot.serverNow + (performance.now() - at);
    if (action.type === "roll") {
      if (!canRoll || !canRollBeforeDeadline(snapshot.ready, snapshot.activePlayerId, snapshot.yourId, snapshot.rollDeadline, now)) return false;
    } else if (action.type === "replyTrade") {
      const replyTargets = snapshot.tradeReplyTargets?.[action.offerId];
      if (!replyTargets?.replies.includes(action.reply)) return false;
      if (action.reply === "confirm" && (!action.partnerId || !replyTargets.confirmPlayerIds.includes(action.partnerId))) return false;
      if (action.reply === "accept") {
        const offer = snapshot.tradeOffers?.find(({ id }) => id === action.offerId);
        if (!offer || (offer.expiresAt !== undefined && now >= offer.expiresAt) ||
            !canAcceptTrade(offer, snapshot.yourId, snapshot.hand.resources)) return false;
      }
    } else if (!actions?.[action.type]) {
      return false;
    }
    if (action.type === "build" && (!snapshot.options[action.kind].includes(action.target) ||
        !canAffordMatchBuild(snapshot, action.kind))) return false;
    if (action.type === "buyDevelopment" && !canAffordMatchDevelopment(snapshot)) return false;

    const command = action.type === "buyDevelopment" ? { ...action, purchaseId: randomId() } : action;
    return connection.send(JSON.stringify({ ...command, revision: snapshot.revision } satisfies MatchCommand));
  }

  return {
    snapshot, newRoll, cardMovements, consumeCardMovements, landResourceCard, connected, message, canAct, canEndTurn, canRoll,
    canDiscard, canMoveRobber, canChooseDevelopment, canChooseResources, canStartTrade, developmentAvailability, act,
  };
}
