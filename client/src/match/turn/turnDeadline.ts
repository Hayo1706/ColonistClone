import type { MatchSnapshot } from "../../../../shared/match";

export function turnDeadline(snapshot?: MatchSnapshot) {
  const discard = snapshot?.robberStep?.type === "discard" ? snapshot.robberStep : undefined;
  const step = snapshot?.developmentStep;
  const picking = step && step.type !== "roads" ? step.deadline : undefined;
  return snapshot?.rollDeadline ?? snapshot?.resourceChoice?.deadline ?? discard?.deadline ?? picking ?? snapshot?.deadline ?? null;
}
