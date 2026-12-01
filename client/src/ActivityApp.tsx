import { useCallback, useEffect, useRef, useState } from "react";
import { BoardPreview } from "./board/BoardPreview";
import { HexBoard } from "./board/HexBoard";
import { DiscordActivityStatus } from "./discord/DiscordActivityStatus";
import { useDiscordActivity } from "./discord/useDiscordActivity";
import { Scoreboard } from "./players/Scoreboard";
import { ResourcePicker, type DiscardSources, type ResourcePick } from "./players/ResourcePicker";
import { BuildSupply } from "./players/BuildSupply";
import { TradeComposer } from "./players/TradeComposer";
import { TradeOffers } from "./players/TradeOffers";
import { createPlayerCardView } from "./players/players";
import type { Resource } from "../../shared/board";
import { bankTradeRates, defaultMatchSettings, dryStreakThreshold, matchConfig, type BuildKind, type ResourceCounts, type TradeOffer } from "../../shared/match";
import { TurnControls } from "./match/TurnControls";
import { useMatch } from "./match/useMatch";
import { NewGame } from "./match/NewGame";
import { DiceDisplay } from "./match/DiceDisplay";
import { ResourceFlights } from "./match/ResourceFlights";
import { useGameSounds } from "./match/useGameSounds";
import { VictoryDialog } from "./match/VictoryDialog";
import { handBeforeArrivals } from "./match/cardArrivals";

const noTradeOffers: TradeOffer[] = [];

export function ActivityApp() {
  const inDiscord = new URLSearchParams(window.location.search).has("frame_id");
  const apiRoot = inDiscord ? "/.proxy/api" : "/api";
  const { authMessage, user, participants, matchSession } = useDiscordActivity(inDiscord);
  const match = useMatch(inDiscord, matchSession);
  const { act, canEndTurn, canRoll } = match;
  useEffect(() => {
    function endTurn(event: KeyboardEvent) {
      if (event.code !== "Space" || event.repeat || event.defaultPrevented || event.altKey || event.ctrlKey ||
          event.metaKey || event.shiftKey || (!canRoll && !canEndTurn) || document.querySelector("dialog[open]") ||
          (event.target instanceof HTMLElement && (event.target.isContentEditable ||
            event.target.closest("button, input, select, textarea, a, [role=button]")))) return;
      event.preventDefault();
      if (canRoll) act({ type: "roll" });
      else act({ type: "end" });
    }
    window.addEventListener("keydown", endTurn);
    return () => window.removeEventListener("keydown", endTurn);
  }, [act, canEndTurn, canRoll]);
  const { snapshot } = match;
  const { countdownTick, pieceLanded } = useGameSounds(snapshot, match.connected);
  const [picked, setPicked] = useState<{ kind: BuildKind; revision: number }>();
  const [highlightedRoadOwner, setHighlightedRoadOwner] = useState<string>();
  const [cameraControlsTarget, setCameraControlsTarget] = useState<HTMLDivElement | null>(null);
  const [tradeDraft, setTradeDraft] = useState<{ turn: number; give: ResourceCounts }>();
  const closeTrade = useCallback(() => setTradeDraft(undefined), []);
  const pendingDiscard = useRef<{ rollId: number; sources: DiscardSources }>();
  if (tradeDraft && snapshot && (tradeDraft.turn !== snapshot.turn || snapshot.setup || snapshot.winnerId)) {
    setTradeDraft(undefined);
  }
  const tradeGive = tradeDraft?.give;
  const selection = match.canAct && snapshot
    ? snapshot.setup?.piece ?? (snapshot.developmentStep?.type === "roads" ? "road"
      : picked?.revision === snapshot.revision ? picked.kind : undefined)
    : undefined;
  const seatedUser = snapshot?.players.find(({ id }) => id === snapshot.yourId);
  const preview = createPlayerCardView(matchConfig, seatedUser ?? user, snapshot?.players ?? participants);
  const hand = snapshot ? handBeforeArrivals(snapshot.hand, match.cardMovements) : preview.hand;
  const players = snapshot?.players ?? preview.players;
  const opponents = snapshot?.players.filter(({ id }) => id !== snapshot.yourId) ?? [];
  function changeTradeGive(resource: Resource, amount: number) {
    if (!snapshot) return;
    setTradeDraft((current) => {
      const count = (current?.give[resource] ?? 0) + amount;
      const limit = hand?.resources[resource] ?? 0;
      if (amount > 0 && count > limit) return current;
      return { turn: snapshot.turn, give: { ...current?.give, [resource]: Math.max(0, count) } };
    });
  }
  const discard = snapshot?.robberStep?.type === "discard" && snapshot.robberStep.required > 0
    ? snapshot.robberStep : undefined;
  const development = snapshot?.developmentStep?.type === "choose" ? snapshot.developmentStep : undefined;
  const gold = snapshot?.goldChoice;
  const resourcePick: ResourcePick | undefined = discard
    ? { id: `discard-${discard.rollId}`, kind: "discard", required: discard.required }
    : gold?.required
      ? { id: `gold-${gold.id}`, kind: gold.source ?? "gold", required: gold.required }
      : development && snapshot
        ? { id: `development-${snapshot.turn}`, kind: development.card, required: development.required }
        : undefined;

  return (
    <main className="activity" data-your-turn={snapshot && !snapshot.setup && snapshot.activePlayerId === snapshot.yourId}>
      <div className="match-bars">
        <Scoreboard players={players} apiRoot={apiRoot} viewerId={snapshot?.yourId} bank={snapshot?.resourceBank}
          highlightRoadOwner={setHighlightedRoadOwner}
          winningPoints={snapshot?.settings.winningPoints ?? defaultMatchSettings.winningPoints}
          live={match.connected && snapshot?.ready === true} />
        <TurnControls {...match} countdownTick={countdownTick}
          chooseVictim={(playerId) => match.act({ type: "chooseRobberVictim", playerId })} />
      </div>
      {snapshot ? (
        <section className="board-panel" aria-label="Match board">
          <HexBoard board={snapshot.board} rolledNumber={snapshot.rollDeadline === undefined ? snapshot.roll?.total : undefined}
            cameraControlsTarget={cameraControlsTarget} pieces={{
            snapshot,
            pieceLanded,
            highlightedRoadOwner,
            pulseRoll: match.newRoll,
            connected: match.connected,
            selection,
            directBuild: match.canEndTurn && !snapshot.setup,
            moveRobber: match.canMoveRobber ? (target) => match.act({ type: "moveRobber", target }) : undefined,
            selectTarget: (kind, target) => match.act({ type: "build", kind, target }),
          }} />
        </section>
      ) : inDiscord || import.meta.env.DEV
        ? <section className="board-panel" aria-label="Waiting for match board" />
        : <BoardPreview endpoint={`${apiRoot}/board`} cameraControlsTarget={cameraControlsTarget} />}
      {hand && (
        <div className="match-bottom">
          <DiceDisplay roll={snapshot?.roll} pending={snapshot?.rollDeadline !== undefined}
            rollNow={match.canRoll ? () => match.act({ type: "roll" }) : undefined} />
          <div className="match-footer">
            <ResourcePicker hand={hand} request={resourcePick} bank={snapshot?.resourceBank}
              dryStreak={snapshot?.dryStreak === undefined ? undefined
                : { count: snapshot.dryStreak, limit: dryStreakThreshold(snapshot.settings) }}
              enabled={discard ? match.canDiscard : gold ? match.canChooseGold : match.canChooseDevelopment}
              tradeResource={match.canStartTrade ? (resource) => changeTradeGive(resource, 1) : undefined}
              tradeGive={tradeGive}
              developmentAvailability={match.developmentAvailability} playDevelopment={(card) => match.act({ type: "playDevelopment", card })}
              confirm={(cards, sources) => {
                if (discard) {
                  pendingDiscard.current = { rollId: discard.rollId, sources };
                  match.act({ type: "discard", rollId: discard.rollId, cards });
                } else if (gold?.required) {
                  match.act({ type: "chooseGold", id: gold.id, cards });
                } else {
                  match.act({ type: "chooseDevelopment", cards });
                }
              }}>
              {tradeGive && snapshot && (
                <TradeComposer give={tradeGive} hand={hand.resources} bank={snapshot.resourceBank}
                  rates={bankTradeRates(snapshot.board, snapshot.buildings, snapshot.yourId)}
                  opponents={opponents} enabled={match.canStartTrade}
                  removeGive={(resource) => changeTradeGive(resource, -1)} submit={match.act} close={closeTrade} />
              )}
            </ResourcePicker>
            <BuildSupply snapshot={snapshot} selection={selection} canAct={match.canAct}
              select={(kind) => {
                if (snapshot && !snapshot.setup) {
                  setPicked(selection === kind ? undefined : { kind, revision: snapshot.revision });
                }
              }}
              buy={() => match.act({ type: "buyDevelopment" })} />
          </div>
          <div className="match-bottom-actions">
            <NewGame settings={snapshot?.settings ?? defaultMatchSettings} connected={match.connected}
              start={(settings) => match.act({ type: "newGame", settings })} />
            <button type="button" className="end-turn-button match-end-turn" disabled={!match.canEndTurn}
              onClick={() => match.act({ type: "end" })}>
              End Turn
            </button>
            <div className="match-camera-controls" ref={setCameraControlsTarget} />
          </div>
        </div>
      )}
      {inDiscord && <DiscordActivityStatus message={authMessage} />}
      {snapshot && (
        <TradeOffers key={snapshot.turn} offers={snapshot.tradeOffers ?? noTradeOffers} players={snapshot.players} viewerId={snapshot.yourId}
          activePlayerId={snapshot.activePlayerId} hand={snapshot.hand.resources}
          enabled={match.canAcceptTrade} canDecline={match.canDeclineTrade} serverNow={snapshot.serverNow}
          reply={(offerId, reply) => match.act({ type: "replyTrade", offerId, reply })} />
      )}
      <ResourceFlights cardMovements={match.cardMovements}
        landResourceCard={match.landResourceCard}
        consumeCardMovements={match.consumeCardMovements} pendingDiscard={pendingDiscard} />
      {snapshot?.winnerId && <VictoryDialog winnerId={snapshot.winnerId} players={snapshot.players} apiRoot={apiRoot}
        rollCounts={snapshot.rollCounts} lastRolledTurn={snapshot.roll?.turn ?? 0} />}
    </main>
  );
}
