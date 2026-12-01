import { useEffect, useRef, useState } from "react";
import { matchConfig, type MatchSnapshot } from "../../../shared/match";
import "./turn-controls.css";

export function Countdown({ deadline, serverNow, label, onTick, warn = true }: {
  deadline: number; serverNow: number; label: string; onTick?: () => void; warn?: boolean;
}) {
  const [seconds, setSeconds] = useState(() => Math.max(0, Math.ceil((deadline - serverNow) / 1000)));
  const lastTick = useRef<number>();
  useEffect(() => {
    const endsAt = performance.now() + deadline - serverNow;
    const tick = () => setSeconds(Math.max(0, Math.ceil((endsAt - performance.now()) / 1000)));
    tick();
    const interval = setInterval(tick, 100);
    return () => clearInterval(interval);
  }, [deadline, serverNow]);
  const urgent = warn && seconds > 0 && seconds <= 10;
  useEffect(() => {
    if (onTick && urgent && lastTick.current !== seconds) {
      lastTick.current = seconds;
      onTick();
    }
  }, [seconds, onTick, urgent]);
  return <span className="turn-timer" data-urgent={urgent || undefined} role="timer" aria-label={label}>{seconds}s</span>;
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
  const gold = snapshot?.goldChoice;
  const waitingToRoll = snapshot?.rollDeadline !== undefined;
  const movingRobber = snapshot?.robberStep?.type === "move";
  const victims = snapshot?.robberStep?.type === "victim" ? snapshot.robberStep.playerIds : undefined;
  const deadline = snapshot?.rollDeadline ?? gold?.deadline ?? discard?.deadline ?? snapshot?.deadline ?? null;
  const tradePause = snapshot?.ready ? snapshot.tradePauseMs : undefined;
  const active = snapshot?.players.find(({ id }) => id === snapshot.activePlayerId);
  const winner = snapshot?.players.find(({ id }) => id === snapshot.winnerId);
  const status = !connected || !snapshot ? "Connecting to match…"
    : winner ? `${winner.name} wins · ${winner.points} points`
    : gold ? (gold.required ? (gold.source === "dryStreak" ? "Choose your dry-streak resource" : "Choose your gold resources")
      : `Waiting for ${gold.playersRemaining === 1 ? "1 player" : `${gold.playersRemaining} players`} to choose resources`)
    : !snapshot.ready ? snapshot.players.length < matchConfig.seatCount
      ? "Waiting for another player" : "Waiting for both players to reconnect"
    : snapshot.setup ? `Setup ${snapshot.setup.index + 1}/${snapshot.setup.total} · ${active?.id === snapshot.yourId
      ? `Place a ${snapshot.setup.piece}` : `${active?.name} is placing a ${snapshot.setup.piece}`}`
    : waitingToRoll ? (active?.id === snapshot.yourId ? "Roll the dice" : `Waiting for ${active?.name ?? "the other player"} to roll`)
    : discard ? discard.required > 0
      ? "Discard resource cards" : `Waiting for ${discard.playersRemaining === 1
        ? "1 player" : `${discard.playersRemaining} players`} to discard`
    : movingRobber ? active?.id === snapshot.yourId
      ? "Move the robber" : `${active?.name ?? "Other player"} is moving the robber`
    : victims ? victims.length ? "Choose a player to rob" : `${active?.name ?? "Other player"} is choosing whom to rob`
    : snapshot.developmentStep?.type === "roads" ? `Place free roads (${snapshot.developmentStep.remaining} left)`
    : snapshot.developmentStep?.type === "choose" ? "Choose resources"
    : snapshot.developmentStep?.type === "waiting" ? `${active?.name ?? "Other player"} is choosing resources`
    : canEndTurn ? "Your turn" : `${active?.name ?? "Other player"}’s turn`;

  return (
    <section className="turn-controls" aria-label="Match turn">
      <div className="turn-status">
        <strong role="status">{message ?? status}</strong>
        {connected && deadline !== null && snapshot && (
          <Countdown key={deadline} deadline={deadline} serverNow={snapshot.serverNow}
            warn={!waitingToRoll}
            onTick={!waitingToRoll && (gold ? gold.required > 0 : snapshot.ready && (discard ? discard.required > 0 : active?.id === snapshot.yourId)) ? countdownTick : undefined}
            label={waitingToRoll ? "Seconds until automatic roll" : gold ? "Resource choice seconds remaining" : discard ? "Discard seconds remaining" : movingRobber ? "Robber move seconds remaining"
              : snapshot.setup ? "Setup placement seconds remaining" : "Seconds remaining"} />
        )}
        {connected && tradePause !== undefined && (
          <span className="turn-timer" role="timer" aria-label="Turn timer paused for trades">
            {Math.ceil(tradePause / 1000)}s · Paused for trade
          </span>
        )}
      </div>
      {connected && snapshot?.ready && !!victims?.length && (
        <div className="turn-victims">
          {victims.map((id) => <button key={id} type="button" className="end-turn-button" onClick={() => chooseVictim(id)}>
            {snapshot.players.find((player) => player.id === id)?.name ?? "Player"}
          </button>)}
        </div>
      )}
    </section>
  );
}
