import { useCallback, useEffect, useRef, useState } from "react";
import type { MatchAction, MatchCommand, MatchMessage, MatchSnapshot } from "../../../shared/match";
import type { CardFlight } from "./cardArrivals";
import type { Resource } from "../../../shared/board";

type Session = { instance: string; token: string };

function localSession(): Session {
  const room = new URLSearchParams(location.search).get("match");
  const instance = room && /^[\w-]{1,110}$/.test(room) ? `local-${room}` : "local-preview";
  const key = "colonist-guest";
  const token = sessionStorage.getItem(key) ?? `guest:${crypto.randomUUID()}`;
  sessionStorage.setItem(key, token);
  return { instance, token };
}

export function useMatch(inDiscord: boolean, session?: Session) {
  const socketRef = useRef<WebSocket | null>(null);
  const [snapshot, setSnapshot] = useState<MatchSnapshot>();
  const [newRoll, setNewRoll] = useState<MatchSnapshot>();
  const [cardMovements, setCardMovements] = useState<CardFlight[]>([]);
  const [connected, setConnected] = useState(false);
  const [message, setMessage] = useState<string>();

  useEffect(() => {
    const identity = inDiscord ? session : import.meta.env.DEV ? localSession() : undefined;
    if (!identity) return;
    let active = true;
    let retry: ReturnType<typeof setTimeout>;
    const { instance, token } = identity;
    const endpoint = new URL(`${inDiscord ? "/.proxy" : ""}/api/match/${encodeURIComponent(instance)}`, location.href);
    endpoint.protocol = endpoint.protocol === "https:" ? "wss:" : "ws:";

    function connect() {
      let receivedSnapshot = false;
      let lastRollTurn: number | undefined;
      let lastBoard: { signature: string; board: MatchSnapshot["board"] } | undefined;
      const socket = new WebSocket(endpoint);
      socketRef.current = socket;
      socket.onopen = () => {
        if (active) socket.send(JSON.stringify({ type: "join", token } satisfies MatchCommand));
      };
      socket.onmessage = ({ data }) => {
        if (!active) return;
        const update = JSON.parse(data) as MatchMessage;
        if (update.type === "snapshot") {
          // Keep the canvas from repainting when a move leaves the board layout unchanged.
          const signature = JSON.stringify(update.board);
          if (lastBoard?.signature === signature) {
            update.board = lastBoard.board;
          } else {
            lastBoard = { signature, board: update.board };
          }
          const animateRoll = receivedSnapshot && !!update.roll && update.roll.turn !== lastRollTurn;
          if (receivedSnapshot && update.roll?.turn !== lastRollTurn) setNewRoll(update.roll ? update : undefined);
          if (update.gameStarted) setCardMovements([]);
          if (receivedSnapshot && ((animateRoll && update.roll?.payouts?.length) || update.cardMovement || update.tradeMovement ||
              update.setupPayouts?.length || update.discoveryPayouts?.length || update.takeAllMovements?.length ||
              update.takeTwoCards || update.goldCards)) {
            setCardMovements((pending) => [...pending, { ...update, animateRoll }]);
          }
          lastRollTurn = update.roll?.turn;
          receivedSnapshot = true;
          setSnapshot(update);
          setConnected(true);
          setMessage(undefined);
        } else {
          setMessage(update.message);
        }
      };
      socket.onclose = ({ code }) => {
        if (!active) return;
        setConnected(false);
        setNewRoll(undefined);
        setCardMovements([]);
        if (code !== 1008) retry = setTimeout(connect, 1500);
      };
    }

    connect();
    return () => {
      active = false;
      clearTimeout(retry);
      socketRef.current?.close();
      socketRef.current = null;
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

  const ready = connected && snapshot?.ready === true && !snapshot.winnerId;
  const active = ready && snapshot.activePlayerId === snapshot.yourId;
  const canRoll = active && snapshot.rollDeadline !== undefined;
  const canAct = active && !canRoll && !snapshot.robberStep && !snapshot.goldChoice &&
    (!snapshot.developmentStep || snapshot.developmentStep.type === "roads");
  const turnOpen = snapshot && (snapshot.deadline !== null || snapshot.tradePauseMs !== undefined);
  const canEndTurn = canAct && !!turnOpen;
  const developmentAvailability = connected ? snapshot?.developmentAvailability ?? {} : {};
  const canDiscard = ready && snapshot.robberStep?.type === "discard" && snapshot.robberStep.required > 0;
  const canMoveRobber = active && snapshot.robberStep?.type === "move" && snapshot.deadline !== null;
  const canChooseDevelopment = active && snapshot.developmentStep?.type === "choose";
  const canChooseGold = connected && !!snapshot?.goldChoice?.required;
  const canAcceptTrade = ready && !snapshot.setup && !snapshot.robberStep && !snapshot.goldChoice && !snapshot.developmentStep && !!turnOpen;
  const canStartTrade = canAcceptTrade && active;
  const canDeclineTrade = connected && !!snapshot && !snapshot.winnerId;

  function act(action: MatchAction) {
    const socket = socketRef.current;
    const allowed = action.type === "discard" ? canDiscard
      : action.type === "roll" ? canRoll
      : action.type === "moveRobber" ? canMoveRobber
      : action.type === "chooseRobberVictim" ? active && snapshot.robberStep?.type === "victim" && snapshot.deadline !== null
      : action.type === "chooseDevelopment" ? canChooseDevelopment
      : action.type === "chooseGold" ? canChooseGold
      : action.type === "playDevelopment" ? canEndTurn && developmentAvailability[action.card] === "ready"
      : action.type === "buyDevelopment" ? canEndTurn && snapshot?.canBuyDevelopment === true
      : action.type === "bankTrade" || action.type === "offerTrade" ? canStartTrade
      : action.type === "replyTrade" ? (action.reply === "decline" ? canDeclineTrade
        : action.reply === "accept" ? canAcceptTrade : canStartTrade)
      : action.type === "newGame" || canAct;
    if (snapshot && connected && allowed && socket?.readyState === WebSocket.OPEN) {
      const command = action.type === "buyDevelopment" ? { ...action, purchaseId: crypto.randomUUID() } : action;
      socket.send(JSON.stringify({ ...command, revision: snapshot.revision } satisfies MatchCommand));
      return true;
    }
    return false;
  }

  return {
    snapshot, newRoll, cardMovements, consumeCardMovements, landResourceCard, connected, message, canAct, canEndTurn, canRoll,
    canDiscard, canMoveRobber, canChooseDevelopment, canChooseGold, canStartTrade, canAcceptTrade, canDeclineTrade, developmentAvailability, act,
  };
}
