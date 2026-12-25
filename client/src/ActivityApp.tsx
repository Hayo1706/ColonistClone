import { CheatChoices } from "./match/cheats/CheatChoices";
import { apiRootFor } from "./apiUrls";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { HexBoard } from "./board/HexBoard";
import { useDiscordActivity } from "./discord/useDiscordActivity";
import { StartBackdrop } from "./start/StartBackdrop";
import { StartScreen } from "./start/StartScreen";
import { useLingering } from "./start/useLingering";
import { inviteLink, usePrivateRoom } from "./start/usePrivateRoom";
import { devTag } from "./browserTest/devTag";
import { useBrowserTestMatch } from "./browserTest/useBrowserTestMatch";
import { Scoreboard } from "./players/scoreboard/Scoreboard";
import { PlayerRailTimer } from "./players/scoreboard/PlayerRailTimer";
import { ResourcePicker, type DiscardSources, type ResourcePick } from "./players/hand/ResourcePicker";
import { BuildSupply, DevelopmentSupplyCard } from "./players/build/BuildSupply";
import { TradeComposer } from "./players/trade/TradeComposer";
import { TradeOffers } from "./players/trade/TradeOffers";
import { createPlayerCardView } from "./players/playerPreview";
import { cardTypes, type Card } from "../../shared/cards";
import { defaultMatchSettings, dryStreakThreshold, matchConfig, type BuildKind, type LobbySnapshot, type CardCounts } from "../../shared/match";
import { TurnControls } from "./match/turn/TurnControls";
import { useMatch } from "./match/useMatch";
import { NewGame } from "./match/setup/NewGame";
import { MatchMenu } from "./match/settings/MatchMenu";
import { MatchSettingsButton } from "./match/settings/MatchSettingsButton";
import { TutorialBook } from "./match/tutorial/TutorialBook";
import { DiceDisplay, DryStreakCounter } from "./match/turn/DiceDisplay";
import { useCenteredDice } from "./match/turn/useCenteredDice";
import { CardFlights } from "./match/feedback/CardFlights";
import { useGameSounds } from "./match/feedback/useGameSounds";
import { VictoryDialog } from "./match/feedback/VictoryDialog";
import { handBeforeArrivals } from "./match/feedback/cardArrivals";
import "./players/mobileActivity.css";

const emptyLobby: LobbySnapshot = { players: [], readyIds: [], spectators: [] };
// As long as the fade in start.css.
const backdropFadeMs = 450;
const compactRailQuery = "(width < 960px), (pointer: coarse) and (height <= 600px)";
const boardPreviewQuery = "(max-width: 300px), (max-height: 200px), (max-width: 480px) and (max-height: 280px)";

function ConnectionStatus({ message }: { message?: string }) {
  return (
    <>
      <span className="match-connection-emblem" data-loading={!message || undefined}>
        <img className="match-connection-logo" src={`${import.meta.env.BASE_URL}match-logo.png`} alt="" />
      </span>
      <p>{message ?? "Connecting to match…"}</p>
    </>
  );
}

export function ActivityApp() {
  const inDiscord = new URLSearchParams(window.location.search).has("frame_id");
  const [boardPreview, setBoardPreview] = useState(() => inDiscord && matchMedia(boardPreviewQuery).matches);
  useEffect(() => {
    if (!inDiscord) return;
    const query = matchMedia(boardPreviewQuery);
    const update = () => setBoardPreview(query.matches);
    query.addEventListener("change", update);
    update();
    return () => query.removeEventListener("change", update);
  }, [inDiscord]);
  const apiRoot = apiRootFor(inDiscord);
  const { authError, user, participants, matchConnection } = useDiscordActivity(inDiscord);
  const [browserTesting] = useState(() => !inDiscord && devTag("test"));
  const browserTest = useBrowserTestMatch(browserTesting);
  const inBrowser = !inDiscord && !browserTesting;
  const privateRoom = usePrivateRoom(inBrowser);
  const match = useMatch(inDiscord ? matchConnection : browserTesting ? browserTest?.connection : privateRoom.connection);
  const { act, canEndTurn, canRoll } = match;
  const { leave: leaveRoom } = privateRoom;
  useEffect(() => {
    if (inBrowser && match.refused) leaveRoom(match.message);
  }, [inBrowser, leaveRoom, match.refused, match.message]);
  useEffect(() => {
    function endTurn(event: KeyboardEvent) {
      if (event.code !== "Space" || event.repeat || event.defaultPrevented || event.altKey || event.ctrlKey ||
          event.metaKey || event.shiftKey || boardPreview || (!canRoll && !canEndTurn) || document.querySelector("dialog[open]") ||
          (event.target instanceof HTMLElement && (event.target.isContentEditable ||
            event.target.closest("button, input, select, textarea, a, [role=button]")))) return;
      event.preventDefault();
      if (canRoll) act({ type: "roll" });
      else act({ type: "end" });
    }
    window.addEventListener("keydown", endTurn);
    return () => window.removeEventListener("keydown", endTurn);
  }, [act, boardPreview, canEndTurn, canRoll]);
  const { snapshot } = match;
  const chooseVictim = (playerId: string) => match.act({ type: "chooseRobberVictim", playerId });
  const connecting = !match.connected;
  const lobby = snapshot?.awaitingNewGame === true;
  // One board stays behind the start screen, the connection status and New Game, until a match is shown.
  const beforeMatch = !boardPreview && (!snapshot || lobby);
  const backdropPresent = useLingering(beforeMatch, backdropFadeMs);
  const startOpen = inBrowser && !snapshot && !privateRoom.resuming;
  const spectator = snapshot?.spectator === true;
  const victoryDialog = useRef<HTMLDialogElement>(null);
  const gameSettingsTrigger = useRef<HTMLButtonElement>(null);
  const activity = useRef<HTMLElement>(null);
  const boardEntranceCover = useRef<HTMLDivElement>(null);
  const gameStartRevision = snapshot?.gameStartRevision;
  useLayoutEffect(() => {
    const cover = boardEntranceCover.current;
    if (!cover || connecting || lobby || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const entrance = cover.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: "ease-out" });
    return () => entrance.cancel();
  }, [connecting, lobby, gameStartRevision]);
  const highlightHand = useCallback(() => {
    const highlight = activity.current?.querySelector(".hand-turn-highlight");
    if (!highlight) return;
    for (const animation of highlight.getAnimations()) animation.cancel();
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    highlight.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: reducedMotion ? 450 : 1150,
      easing: reducedMotion ? "steps(1, end)" : "ease-in",
    });
  }, []);
  const { countdownTick, pieceLanded, robberLanded, cardLanded, soundVolume, changeSoundVolume } = useGameSounds(snapshot, match.connected, highlightHand);
  const activePlayerId = match.connected && snapshot?.ready && !snapshot.awaitingNewGame && !snapshot.winnerId
    ? snapshot.activePlayerId : null;
  const yourTurn = activePlayerId !== null && activePlayerId === snapshot?.yourId;
  const [picked, setPicked] = useState<{ kind: BuildKind; revision: number }>();
  const [highlightedRoadOwner, setHighlightedRoadOwner] = useState<string>();
  const [diceLayer, setDiceLayer] = useState<HTMLDivElement | null>(null);
  const [tradeDraft, setTradeDraft] = useState<{ turn: number; give: CardCounts }>();
  const closeTrade = useCallback(() => setTradeDraft(undefined), []);
  const pendingDiscard = useRef<{ rollId: number; sources: DiscardSources }>();
  if (tradeDraft && snapshot && (tradeDraft.turn !== snapshot.turn || snapshot.setup || snapshot.winnerId)) {
    setTradeDraft(undefined);
  }
  const tradeGive = tradeDraft?.give;
  const pickedKind = snapshot && picked?.revision === snapshot.revision ? picked.kind : undefined;
  // A setup road or a Road Building road can be a ship instead in Seafarers.
  const routeStep = snapshot?.setup?.piece === "road" || snapshot?.developmentStep?.type === "roads";
  const selection = match.canAct && snapshot
    ? routeStep && pickedKind === "ship" ? "ship"
      : snapshot.setup?.piece ?? (snapshot.developmentStep?.type === "roads" ? "road" : pickedKind)
    : undefined;
  // In Seafarers a starting road or Road Building road can be a ship, so the board offers both and
  // a side where both fit shows the Road / Ship menu, unless a piece was picked in the build menu.
  const routeChoice = !!selection && routeStep && pickedKind === undefined && snapshot?.ships !== undefined;
  const boardSelection = routeChoice ? undefined : selection;
  const seatedUser = snapshot?.players.find(({ id }) => id === snapshot.yourId);
  const preview = createPlayerCardView(snapshot ?? matchConfig, seatedUser ?? user, snapshot?.players ?? participants);
  const hand = snapshot ? handBeforeArrivals(snapshot.hand, match.cardMovements) : preview.hand;
  const players = snapshot?.players ?? preview.players;
  const developmentCardCount = hand ? Object.values(hand.development).filter(count => count > 0).length : 0;
  const handDividerCount = Number(!!snapshot?.yourCheat) + Number(developmentCardCount > 0);
  const cheatReady = match.connected && (!!snapshot?.cheatReady ||
    snapshot?.yourCheat?.id === "developmentScout" && !!snapshot.allowedActions.buyDevelopment);
  const [compactRail, setCompactRail] = useState(() => matchMedia(compactRailQuery).matches);
  useEffect(() => {
    const query = matchMedia(compactRailQuery);
    const update = () => setCompactRail(query.matches);
    query.addEventListener("change", update);
    update();
    return () => query.removeEventListener("change", update);
  }, []);
  const { centerDice, deferRollFeedback } = useCenteredDice(snapshot, yourTurn);
  const stackedScoreboard = compactRail ||
    Math.max(snapshot?.seatCount ?? matchConfig.seatCount, players.length) > 2;
  // On a phone held upright the players sit in one row, or two when there are many.
  const seatRows = players.length > 4 ? 2 : 1;
  const dryStreak = snapshot?.dryStreak === undefined ? undefined
    : { count: snapshot.dryStreak, limit: dryStreakThreshold(snapshot.settings) };
  const hasHand = !spectator && !!hand;
  useEffect(() => {
    const bottom = activity.current?.querySelector<HTMLElement>(".match-bottom");
    const controls = bottom?.querySelector(".match-bottom-controls");
    if (!bottom || !controls) return;
    const update = () => bottom.style.setProperty("--resource-picker-clearance", `${controls.getBoundingClientRect().height}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(controls);
    return () => {
      observer.disconnect();
      bottom.style.removeProperty("--resource-picker-clearance");
    };
  }, [boardPreview, connecting]);

  // Both returns below keep these first, so React carries the same board and start screen across them.
  const beforeMatchLayers = <>
    {backdropPresent && <StartBackdrop open={beforeMatch} />}
    {inBrowser && backdropPresent && <StartScreen open={startOpen} lobby={privateRoom} message={match.message} />}
  </>;

  if (connecting) {
    return (
      <>
        {beforeMatchLayers}
        {!startOpen && <main className="match-connection" data-over-board={backdropPresent || undefined}>
          <div className="match-connection-status" role="status"><ConnectionStatus message={authError ?? browserTest?.error ?? match.message} /></div>
        </main>}
      </>
    );
  }

  function changeTradeGive(resource: Card, amount: number) {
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
  const resourceChoice = snapshot?.resourceChoice;
  const resourcePick: ResourcePick | undefined = discard
    ? { id: `discard-${discard.rollId}`, kind: "discard", required: discard.required }
    : resourceChoice?.required
      ? { id: `resource-choice-${resourceChoice.id}`, kind: resourceChoice.source ?? "gold", required: resourceChoice.required }
      : development && snapshot
        ? { id: `development-${snapshot.turn}`, kind: development.card, required: development.required }
        : undefined;

  const buildSupply = hasHand && (
    <BuildSupply snapshot={snapshot} selection={selection} canAct={match.canAct}
      select={(kind) => {
        if (snapshot && (!snapshot.setup || routeStep && (kind === "road" || kind === "ship"))) {
          setPicked(selection === kind ? undefined : { kind, revision: snapshot.revision });
        }
      }} buy={() => match.act({ type: "buyDevelopment" })} />
  );
  const tradeOffers = snapshot && !spectator && (
    <TradeOffers offers={snapshot.tradeOffers}
      players={snapshot.players} viewerId={snapshot.yourId} apiRoot={apiRoot} hand={snapshot.hand.resources}
      replyTargets={match.connected ? snapshot.tradeReplyTargets : undefined} serverNow={snapshot.serverNow}
      reply={(offerId, reply, partnerId) => match.act({ type: "replyTrade", offerId, reply, partnerId })} />
  );

  return (<>
    {beforeMatchLayers}
    <main ref={activity} className="activity" data-your-turn={yourTurn && !snapshot?.setup}
      data-player-rail
      data-discord={inDiscord || undefined}
      data-board-preview={boardPreview || undefined}
      data-card-picker-open={(!!snapshot?.cheatDraft && !snapshot.yourCheat || !!snapshot?.developmentPurchaseOptions) || undefined}
      data-reverse-setup={snapshot?.setup && snapshot.setup.index >= snapshot.seatCount ? true : undefined}
      data-lobby={lobby || undefined}
      data-stacked-scoreboard={stackedScoreboard || undefined}
      style={{
        "--seat-count": Math.max(1, players.length),
        "--seat-rows": seatRows,
        "--seat-columns": Math.max(1, Math.ceil(players.length / seatRows)),
      } as CSSProperties}>
      {!boardPreview && <div className="match-bars">
        <Scoreboard players={players} stacked={stackedScoreboard} compact={compactRail}
          centerDice={centerDice} diceLayer={diceLayer}
          apiRoot={apiRoot} viewerId={snapshot?.yourId} activePlayerId={activePlayerId}
          bank={snapshot?.resourceBank} activityLog={snapshot?.activityLog} currentTurn={snapshot?.turn}
          developmentSupply={<DevelopmentSupplyCard snapshot={snapshot} canAct={hasHand && match.canAct}
            buy={() => match.act({ type: "buyDevelopment" })} />}
          dice={snapshot && !snapshot.setup && (snapshot.roll || snapshot.rollDeadline !== undefined) && (
            <DiceDisplay roll={snapshot.roll} pending={snapshot.rollDeadline !== undefined}
              rollNow={match.canRoll ? () => match.act({ type: "roll" }) : undefined} />
          )}
          railDryStreak={dryStreak && <DryStreakCounter {...dryStreak} />}
          railTimer={snapshot && activePlayerId && <PlayerRailTimer snapshot={snapshot} />}
          railBuildSupply={!compactRail && buildSupply}
          railTrades={tradeOffers}
          highlightRoadOwner={setHighlightedRoadOwner}
          winningPoints={snapshot?.settings.winningPoints ?? defaultMatchSettings.winningPoints}
          live={match.connected && snapshot?.ready === true}
          actions={<MatchMenu>
            <MatchSettingsButton volume={soundVolume} changeVolume={changeSoundVolume} />
            {(spectator || hand) && (
              <NewGame triggerRef={gameSettingsTrigger} settings={snapshot?.settings ?? defaultMatchSettings} connected={match.connected}
                lobby={snapshot?.lobby ?? emptyLobby}
                viewerId={snapshot?.spectatorId ?? snapshot?.yourId}
                apiRoot={apiRoot}
                inviteUrl={privateRoom.room && inviteLink(privateRoom.room)}
                required={snapshot?.awaitingNewGame === true} gameStartRevision={snapshot?.gameStartRevision} message={match.message}
                draft={snapshot?.gameSetupDraft}
                resetRequired={!!snapshot && !snapshot.awaitingNewGame && !snapshot.winnerId}
                change={(change) => match.act({ type: "updateGameSetup", change })}
                setReady={(ready) => match.act({ type: "setReady", ready })}
                setSpectating={(playerId, spectating) => match.act({ type: "setSpectating", playerId, spectating })}
                start={(settings, confirmReset) => match.act({ type: "newGame", settings, confirmReset,
                  setupRevision: snapshot?.gameSetupDraft?.revision ?? 0 })} />
            )}
            <TutorialBook />
          </MatchMenu>} />
      </div>}
      {snapshot && (!lobby || boardPreview) ? (
        <section className="board-panel" aria-label="Match board">
          <HexBoard key={gameStartRevision} board={snapshot.board} rolledNumber={snapshot.rollDeadline === undefined ? snapshot.roll?.total : undefined}
            robberLanded={robberLanded}
            openTrade={!boardPreview && snapshot.allowedActions.bankTrade && match.canStartTrade
              ? () => setTradeDraft((current) => current ?? { turn: snapshot.turn, give: {} }) : undefined}
            pieces={{
            snapshot,
            pieceLanded,
            highlightedRoadOwner,
            pulseRoll: !boardPreview && centerDice ? undefined : match.newRoll,
            hideProductionShade: !boardPreview && centerDice,
            connected: match.connected,
            selection: boardPreview ? undefined : boardSelection,
            routeChoice: !boardPreview && routeChoice,
            directBuild: !boardPreview && match.canEndTurn && !snapshot.setup,
            moveRobber: !boardPreview && match.canMoveRobber ? (target) => match.act({ type: "moveRobber", target }) : undefined,
            chooseVictim: !boardPreview && match.connected && snapshot.allowedActions.chooseRobberVictim ? chooseVictim : undefined,
            selectTarget: (kind, target) => match.act({ type: "build", kind, target }),
            moveShip: !boardPreview ? (from, to) => match.act({ type: "moveShip", from, to }) : undefined,
          }} />
          <div ref={boardEntranceCover} className="board-entrance-cover" aria-hidden="true" />
        </section>
      ) : (
        <section className="board-panel" aria-label="Waiting for match board" />
      )}
      {!boardPreview && <div className="match-bottom" style={hand ? {
        "--hand-card-count": cardTypes.length + Number(!!snapshot?.yourCheat) + developmentCardCount,
        "--hand-divider-count": handDividerCount,
      } as CSSProperties : undefined}>
        <div className="match-bottom-controls">
          <div className="match-turn-bar">
            {!spectator && hand && yourTurn && <button type="button" className="end-turn-button match-end-turn" disabled={!match.canEndTurn}
              onClick={() => match.act({ type: "end" })}>
              End Turn
            </button>}
          </div>
          <TurnControls {...match} countdownTick={countdownTick}
            chooseVictim={chooseVictim} />
          {compactRail && buildSupply}
        </div>
        {!spectator && hand && <div className="match-footer">
          <ResourcePicker hand={hand} request={resourcePick} bank={snapshot?.resourceBank}
            cheat={snapshot?.yourCheat} cheatReady={cheatReady} completedRounds={snapshot?.completedRollRounds}
            enabled={discard ? match.canDiscard : resourceChoice ? match.canChooseResources : match.canChooseDevelopment}
            tradeResource={match.canStartTrade ? (resource) => changeTradeGive(resource, 1) : undefined}
            tradeGive={tradeGive}
            developmentAvailability={match.developmentAvailability} playDevelopment={(card) => match.act({ type: "playDevelopment", card })}
            confirm={(cards, sources) => {
              if (discard) {
                pendingDiscard.current = { rollId: discard.rollId, sources };
                match.act({ type: "discard", rollId: discard.rollId, cards });
              } else if (resourceChoice?.required) {
                match.act({ type: "chooseResources", id: resourceChoice.id, cards });
              } else {
                match.act({ type: "chooseDevelopment", cards });
              }
            }}>
            {tradeGive && snapshot && (
              <TradeComposer give={tradeGive} hand={hand.resources} bank={snapshot.resourceBank}
                rates={snapshot.bankTradeRates} limits={snapshot.tradeLimits}
                canOffer={match.canStartTrade && !!snapshot.allowedActions.offerTrade}
                canTradeWithBank={match.canStartTrade && !!snapshot.allowedActions.bankTrade}
                changeGive={changeTradeGive} submit={match.act} close={closeTrade} />
            )}
          </ResourcePicker>
        </div>}
      </div>}
      {!boardPreview && snapshot && <CheatChoices snapshot={snapshot} connected={match.connected} act={match.act} />}
      {boardPreview && !spectator && (snapshot?.cheatDraft || snapshot?.developmentPurchaseOptions || lobby || yourTurn || match.canDiscard || match.canChooseResources ||
        match.canChooseDevelopment || Object.keys(snapshot?.tradeReplyTargets ?? {}).length > 0) &&
        <p className="board-preview-prompt" role="status">Expand to continue</p>}
      <CardFlights cheatDraftOpen={!boardPreview && !!snapshot?.cheatDraft && !snapshot.yourCheat}
        selectedCheat={snapshot?.yourCheat?.id} cardMovements={match.cardMovements} deferRollFeedback={!boardPreview && deferRollFeedback}
        landResourceCard={match.landResourceCard}
        cardLanded={cardLanded}
        consumeCardMovements={match.consumeCardMovements} pendingDiscard={pendingDiscard} />
      <div ref={setDiceLayer} className="dice-layer" />
      {match.connected && !(inBrowser && !privateRoom.resuming) && <div className="match-connection match-connection-exit"
        data-over-board={backdropPresent || undefined} aria-hidden="true">
        <div className="match-connection-status"><ConnectionStatus /></div>
      </div>}
      {!boardPreview && snapshot?.winnerId && <VictoryDialog winnerId={snapshot.winnerId} players={snapshot.players} apiRoot={apiRoot}
        statistics={snapshot.statistics} rollCounts={snapshot.rollCounts} lastRolledTurn={snapshot.roll?.turn ?? 0}
        dialog={victoryDialog} openNewGame={() => gameSettingsTrigger.current?.click()} />}
    </main>
  </>);
}
