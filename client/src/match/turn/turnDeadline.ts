import type { MatchSnapshot } from "../../../../shared/match";

export function turnDeadline(snapshot?: MatchSnapshot) {
  const discard = snapshot?.robberStep?.type === "discard" ? snapshot.robberStep : undefined;
  return snapshot?.rollDeadline ?? snapshot?.resourceChoice?.deadline ?? discard?.deadline ?? snapshot?.deadline ?? null;
}
