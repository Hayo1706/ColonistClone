import { useEffect, useState } from "react";
import type { MatchSnapshot } from "../../../../shared/match";

const resultHoldMs = 2000;

export function useCenteredDice(snapshot: MatchSnapshot | undefined, enabled: boolean) {
  const turn = enabled && snapshot ? `${snapshot.gameStartRevision}:${snapshot.turn}` : undefined;
  const waiting = turn !== undefined && snapshot?.rollDeadline !== undefined;
  const rolled = snapshot?.roll != null && snapshot.roll.turn === snapshot.turn;
  const [presentedTurn, setPresentedTurn] = useState<string>();

  useEffect(() => {
    if (waiting) {
      setPresentedTurn(turn);
      return;
    }
    if (turn === undefined || presentedTurn !== turn || !rolled) return;
    const timer = setTimeout(() => setPresentedTurn(undefined), resultHoldMs);
    return () => clearTimeout(timer);
  }, [presentedTurn, rolled, turn, waiting]);

  return waiting || (turn !== undefined && presentedTurn === turn && rolled);
}
