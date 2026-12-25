import { useCallback, useEffect, useRef, useState } from "react";
import { canAcceptTrade } from "../../../shared/trading";
import type { MatchAction, MatchCommand, MatchMessage, MatchSnapshot } from "../../../shared/match";
import type { MatchConnection, MatchConnectionOptions, OpenMatchConnection } from "./matchConnection";
import { randomId } from "./randomId";
import type { CardFlight } from "./feedback/cardArrivals";
import type { Card } from "../../../shared/cards";

const firstRetryMs = 1_000;
const maxRetryMs = 30_000;

// Exponential backoff with jitter, so clients dropped together (after a deploy) don't rejoin together.
// Every rejoin is verified with Discord, which rate-limits bursts.
function retryDelay(failures: number) {
  const ceiling = Math.min(maxRetryMs, firstRetryMs * 2 ** failures);
  return ceiling / 2 + Math.random() * ceiling / 2;
}

export function useMatch(connection?: MatchConnectionOptions) {
  const connectionRef = useRef<MatchConnection | null>(null);
  const [received, setReceived] = useState<{ snapshot: MatchSnapshot; at: number }>();
  const snapshot = received?.snapshot;
  const [expiredRoll, setExpiredRoll] = useState<MatchSnapshot>();
  const [newRoll, setNewRoll] = useState<MatchSnapshot>();
  const [cardMovements, setCardMovements] = useState<CardFlight[]>([]);
  const [connected, setConnected] = useState(false);
  const [message, setMessage] = useState<string>();
  // The server turned this player away, so there is no point in retrying.
  const [refused, setRefused] = useState(false);

  useEffect(() => {
    setConnected(false);
    setReceived(undefined);
    setExpiredRoll(undefined);
    setNewRoll(undefined);
    setCardMovements([]);
    setMessage(undefined);
    setRefused(false);

    if (!connection) return;
    let active = true;
    let retry: ReturnType<typeof setTimeout>;
    let joinTimeout: ReturnType<typeof setTimeout>;
    let failures = 0;

    function connect(open: OpenMatchConnection, fallback?: OpenMatchConnection) {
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
          failures = 0;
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
        if (code === 1008) {
          setRefused(true);
          return;
        }
        const next = receivedSnapshot ? undefined : fallback;
        setMessage((previous) => next ? "Trying the local HTTP connection…" : previous ?? (receivedSnapshot
          ? "Match connection lost. Reconnecting…"
          : "Could not open the match connection. Retrying…"));
        const delay = next ? 0 : retryDelay(failures);
        if (!next) failures += 1;
        retry = setTimeout(() => next ? connect(next) : connect(open, fallback), delay);
      }

      connectionRef.current = open(handleMessage, handleClose);

      joinTimeout = setTimeout(() => {
        if (!active || ended || receivedSnapshot) return;
        setMessage("The match connection timed out. Retrying…");
        connectionRef.current?.close();
        handleClose(1011);
      }, 12_000);
    }

    connect(connection.open, connection.fallback);
    return () => {
      active = false;
      clearTimeout(retry);
      clearTimeout(joinTimeout);
      connectionRef.current?.close();
      connectionRef.current = null;
    };
  }, [connection]);

  const consumeCardMovements = useCallback((revision: number) => {
    setCardMovements((pending) => pending.filter((update) => update.revision !== revision));
  }, []);
  const landResourceCard = useCallback((revision: number, resource: Card) => {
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
  const canRoll = actions?.roll === true && snapshot !== expiredRoll;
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
    // The server decides who may change the next game, and spectators can take a seat in it.
    const preparesNextGame = action.type === "newGame" || action.type === "updateGameSetup" ||
      action.type === "setReady" || action.type === "setSpectating";
    if (snapshot.spectator && !preparesNextGame) return false;
    const now = snapshot.serverNow + (performance.now() - at);
    if (action.type === "roll") {
      if (!canRoll || (snapshot.rollDeadline !== undefined && now >= snapshot.rollDeadline)) return false;
    } else if (action.type === "replyTrade") {
      const replyTargets = snapshot.tradeReplyTargets?.[action.offerId];
      if (!replyTargets?.replies.includes(action.reply)) return false;
      if (action.reply === "confirm" && (!action.partnerId || !replyTargets.confirmPlayerIds.includes(action.partnerId))) return false;
      if (action.reply === "accept") {
        const offer = snapshot.tradeOffers?.find(({ id }) => id === action.offerId);
        if (!offer || now >= offer.expiresAt ||
            !canAcceptTrade(offer, snapshot.yourId, snapshot.hand.resources)) return false;
      }
    } else if (!preparesNextGame && !actions?.[action.type]) {
      return false;
    }
    if (action.type === "build" && !snapshot.options[action.kind].includes(action.target)) return false;

    const command = action.type === "buyDevelopment" ? { ...action, purchaseId: randomId() } : action;
    return connection.send(JSON.stringify({ ...command, revision: snapshot.revision } satisfies MatchCommand));
  }

  return {
    snapshot, newRoll, cardMovements, consumeCardMovements, landResourceCard, connected, message, refused, canAct, canEndTurn, canRoll,
    canDiscard, canMoveRobber, canChooseDevelopment, canChooseResources, canStartTrade, developmentAvailability, act,
  };
}
