import { canAffordBuild, canAffordDevelopment, type BuildKind, type MatchSnapshot } from "../../../shared/match";

export function canAffordMatchBuild(snapshot: MatchSnapshot, kind: BuildKind) {
  const freePiece = snapshot.developmentStep?.type === "roads" ? "road" : snapshot.setup?.piece;
  return canAffordBuild(snapshot.hand.resources, kind, freePiece);
}

export function canAffordMatchDevelopment(snapshot: MatchSnapshot) {
  return canAffordDevelopment(snapshot.hand.resources, snapshot.developmentCardsRemaining ?? 0);
}
