import { useLayoutEffect, useState } from "react";
import type { MatchSnapshot } from "../../../../shared/match";

const resultHoldMs = 500;
export const diceDockDurationMs = 500;

export function useCenteredDice(snapshot: MatchSnapshot | undefined, enabled: boolean) {
  const turn = enabled && snapshot ? `${snapshot.gameStartRevision}:${snapshot.turn}` : undefined;
  const waiting = turn !== undefined && snapshot?.rollDeadline !== undefined;
  const rolled = snapshot?.roll != null && snapshot.roll.turn === snapshot.turn;
  const [presentedTurn, setPresentedTurn] = useState<string>();
  const [leaving, setLeaving] = useState(false);

  useLayoutEffect(() => {
    if (waiting) {
      setPresentedTurn(turn);
      setLeaving(false);
      return;
    }
    if (turn === undefined || presentedTurn !== turn || !rolled) return;
    const timer = setTimeout(() => {
      if (leaving) setPresentedTurn(undefined);
      else if (matchMedia("(prefers-reduced-motion: reduce)").matches) setPresentedTurn(undefined);
      else setLeaving(true);
    }, leaving ? diceDockDurationMs : resultHoldMs);
    return () => clearTimeout(timer);
  }, [leaving, presentedTurn, rolled, turn, waiting]);

  const deferRollFeedback = turn !== undefined && presentedTurn === turn && rolled && !waiting;
  return { centerDice: waiting || (deferRollFeedback && !leaving), deferRollFeedback };
}
