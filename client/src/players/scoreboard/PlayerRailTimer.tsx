import { minSetupTurnSeconds, type MatchSnapshot } from "../../../../shared/match";
import { rollWindowMs } from "../../../../shared/roll";
import { Countdown } from "../../match/turn/TurnControls";
import { turnDeadline } from "../../match/turn/turnDeadline";

export function PlayerRailTimer({ snapshot }: { snapshot: MatchSnapshot }) {
  const deadline = turnDeadline(snapshot);
  const turnMs = snapshot.settings.turnSeconds * 1000;
  const rolling = snapshot.rollDeadline !== undefined;
  const pausedMs = rolling ? undefined : snapshot.pausedTurnRemainingMs ?? snapshot.tradePauseMs;
  if (deadline === null && pausedMs === undefined) return null;
  const durationMs = snapshot.setup ? Math.max(minSetupTurnSeconds * 1000, turnMs) : turnMs + rollWindowMs;
  return <Countdown deadline={deadline ?? snapshot.serverNow + (pausedMs ?? 0)} serverNow={snapshot.serverNow}
    label={rolling ? "Seconds until automatic roll" : deadline === null ? "Turn timer paused" : "Active turn seconds remaining"}
    paused={deadline === null} warn={!rolling && deadline !== null}
    progress={{ durationMs, reservedMs: rolling ? turnMs : 0, pausedMs }} />;
}
