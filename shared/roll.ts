export const rollWindowMs = 5000;

export function canRollBeforeDeadline(
  ready: boolean,
  activePlayerId: string | null | undefined,
  playerId: string,
  deadline: number | undefined,
  now: number,
) {
  return ready && activePlayerId === playerId && deadline !== undefined && now < deadline;
}
