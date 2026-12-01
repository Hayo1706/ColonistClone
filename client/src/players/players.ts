import { emptyPlayerAwards, type MatchPlayer, type PrivateHand, type PublicPlayer } from "../../../shared/match";

export type PlayerIdentity = MatchPlayer;

export function createPlayerCardView(
  { seatCount }: { seatCount: number },
  user: PlayerIdentity | undefined,
  participants: PlayerIdentity[],
): { hand?: PrivateHand; players: PublicPlayer[] } {
  const byId = new Map(participants.map((participant) => [participant.id, participant]));
  if (user && !byId.has(user.id)) byId.set(user.id, user);

  const connected = [...byId.values()].sort((first, second) => first.id.localeCompare(second.id));
  const seats = Array.from({ length: seatCount }, (_, index) =>
    connected[index] ?? { id: `guest-${index + 1}`, name: `Player ${index + 1}` },
  );
  const viewerId = user?.id ?? "guest-1";
  const hand: PrivateHand | undefined = seats.some(({ id }) => id === viewerId)
    ? { resources: {}, development: {} }
    : undefined;

  return {
    hand,
    players: seats.map((identity) => ({
      ...identity,
      resourceCount: 0,
      developmentCount: 0,
      points: 0,
      awards: emptyPlayerAwards,
    })),
  };
}
