import { PlayerName } from "../../players/PlayerName";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { MatchSnapshot } from "../../../../shared/match";
import { turnDeadline } from "./turnDeadline";
import "./turn-controls.css";

export function Countdown({ deadline, serverNow, label, onTick, warn = true, paused = false, progress }: {
  deadline: number; serverNow: number; label: string; onTick?: () => void; warn?: boolean; paused?: boolean;
  progress?: { durationMs: number; reservedMs?: number; pausedMs?: number };
}) {
  const [remaining, setRemaining] = useState(() => Math.max(0, deadline - serverNow));
  const seconds = Math.ceil(remaining / 1000);
  const lastTick = useRef<number>();
  useLayoutEffect(() => {
    if (paused) {
      setRemaining(Math.max(0, deadline - serverNow));
      return;
    }
    const endsAt = performance.now() + deadline - serverNow;
    const tick = () => setRemaining(Math.max(0, endsAt - performance.now()));
    tick();
    const interval = setInterval(tick, 100);
    return () => clearInterval(interval);
  }, [deadline, paused, serverNow]);
  const urgent = warn && seconds > 0 && seconds <= 10;
  useEffect(() => {
    if (onTick && urgent && lastTick.current !== seconds) {
      lastTick.current = seconds;
      onTick();
    }
  }, [seconds, onTick, urgent]);
  const progressRemaining = progress?.pausedMs ?? remaining + (progress?.reservedMs ?? 0);
  return <span className="turn-timer" data-urgent={urgent || undefined} data-paused={paused || undefined} role="timer" aria-label={label}
    style={progress ? { "--rail-progress": 1 - Math.min(1, progressRemaining / progress.durationMs) } as CSSProperties : undefined}>
    {seconds}s{paused && " · Paused"}
    {progress && <svg className="turn-timer-border" aria-hidden="true"><rect /><rect pathLength={1} /></svg>}
  </span>;
}

export function TurnControls({ snapshot, connected, message, canEndTurn, chooseVictim, countdownTick }: {
  snapshot?: MatchSnapshot;
  connected: boolean;
  message?: string;
  canEndTurn: boolean;
  chooseVictim: (playerId: string) => void;
  countdownTick: () => void;
}) {
  const discard = snapshot?.robberStep?.type === "discard" ? snapshot.robberStep : undefined;
  const resourceChoice = snapshot?.resourceChoice;
  const waitingToRoll = snapshot?.rollDeadline !== undefined;
  const movingRobber = snapshot?.robberStep?.type === "move";
  const victims = snapshot?.robberStep?.type === "victim" ? snapshot.robberStep.playerIds : undefined;
  const deadline = turnDeadline(snapshot);
  const tradePause = snapshot?.ready ? snapshot.tradePauseMs : undefined;
  const activeSeat = snapshot?.players.findIndex(({ id }) => id === snapshot.activePlayerId) ?? -1;
  const winnerSeat = snapshot?.players.findIndex(({ id }) => id === snapshot.winnerId) ?? -1;
  const active = snapshot?.players[activeSeat];
  const winner = snapshot?.players[winnerSeat];
  const waitingForResources = snapshot?.players.flatMap(({ id, name }, seat) =>
    resourceChoice?.playerIds?.includes(id) ? [{ id, name, seat }] : []) ?? [];
  const activeName = active ? <PlayerName name={active.name} seat={activeSeat} /> : "Other player";
  const unfilledSeats = snapshot ? snapshot.seatCount - snapshot.players.length : 0;
  const status = !connected || !snapshot ? "Connecting to match"
    : snapshot.awaitingNewGame ? (snapshot.spectator ? "Waiting for players to start the game" : "Choose game settings")
    : snapshot.cheatDraft ? "Waiting for players to choose cheats"
    : winner ? <><PlayerName name={winner.name} seat={winnerSeat} /> wins ({winner.points} points)</>
    : resourceChoice ? (resourceChoice.required ? (resourceChoice.source === "dryStreak" ? "Choose your dry-streak resource"
      : resourceChoice.source === "portPriority" ? "Choose your free port resource"
      : resourceChoice.source === "portAndGold" ? "Choose your port and gold resources" : "Choose your gold resources")
      : <>Waiting for {waitingForResources.length === 0 ? "players" : waitingForResources.map(({ id, name, seat }, index) => (
        <Fragment key={id}>
          {index === 0 ? "" : index === waitingForResources.length - 1 ? " and " : ", "}
          <PlayerName name={name} seat={seat} />
        </Fragment>
      ))} to choose resources</>)
    : !snapshot.ready ? unfilledSeats > 0
      ? `Waiting for ${unfilledSeats} more ${unfilledSeats === 1 ? "player" : "players"}` : "Waiting for players to reconnect"
    : snapshot.setup ? <>Setup {snapshot.setup.index + 1}/{snapshot.setup.total} · {active?.id === snapshot.yourId
      ? `Place a ${snapshot.setup.piece}` : <>{activeName} is placing a {snapshot.setup.piece}</>}</>
    : waitingToRoll ? (active?.id === snapshot.yourId ? "Roll the dice" : <>Waiting for {activeName} to roll</>)
    : discard ? discard.required > 0
      ? "Discard resource cards" : `Waiting for ${discard.playersRemaining === 1
        ? "1 player" : `${discard.playersRemaining} players`} to discard`
    : movingRobber ? active?.id === snapshot.yourId
      ? snapshot.ships ? "Move the robber or the pirate" : "Move the robber"
      : <>{activeName} is moving the {snapshot.ships ? "robber or the pirate" : "robber"}</>
    : victims ? victims.length ? "Choose a player to rob" : <>{activeName} is choosing whom to rob</>
    : snapshot.developmentStep?.type === "roads" ? `Place free roads (${snapshot.developmentStep.remaining} left)`
    : snapshot.developmentStep?.type === "choose" ? "Choose resources"
    : snapshot.developmentStep?.type === "waiting" ? <>{activeName} is choosing resources</>
    : canEndTurn ? "Your turn" : snapshot.roll?.turn === snapshot.turn ? <>{activeName} rolled {snapshot.roll.total}</>
    : <>{activeName} is playing</>;

  return (
    <section className="turn-controls" aria-label="Match turn">
      <div className="turn-status">
        <strong className="turn-status-title" role="status">{snapshot?.spectator && "Spectating · "}{message ?? status}</strong>
        {connected && deadline !== null && snapshot && (
          <Countdown key={deadline} deadline={deadline} serverNow={snapshot.serverNow}
            warn={!waitingToRoll}
            onTick={!waitingToRoll && (resourceChoice ? resourceChoice.required > 0 : snapshot.ready && (discard ? discard.required > 0 : active?.id === snapshot.yourId)) ? countdownTick : undefined}
            label={waitingToRoll ? "Seconds until automatic roll" : resourceChoice || snapshot.developmentStep?.type === "choose" ? "Resource choice seconds remaining" : discard ? "Discard seconds remaining" : movingRobber ? "Robber move seconds remaining"
              : snapshot.setup ? "Setup placement seconds remaining" : "Seconds remaining"} />
        )}
        {connected && tradePause !== undefined && (
          <span className="turn-timer" role="timer" aria-label="Turn timer paused for trades">
            {Math.ceil(tradePause / 1000)}s · Paused
          </span>
        )}
      </div>
      {connected && snapshot?.ready && !!victims?.length && (
        <div className="turn-victims">
          {snapshot.players.map(({ id, name }, seat) => victims.includes(id) && (
            <button key={id} type="button" className="end-turn-button" onClick={() => chooseVictim(id)}>
              <PlayerName name={name} seat={seat} />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
