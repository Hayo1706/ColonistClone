import { useCallback, useEffect, useRef } from "react";
import type { BuildKind, MatchSnapshot } from "../../../../shared/match";
import largestArmy from "./sounds/achievement-largest-army.mp3";
import longestRoad from "./sounds/achievement-longest-road.mp3";
import clockTick from "./sounds/clock-tick.mp3";
import diceRoll1 from "./sounds/dice-roll-1.mp3";
import diceRoll2 from "./sounds/dice-roll-2.mp3";
import diceRoll3 from "./sounds/dice-roll-3.mp3";
import diceRoll4 from "./sounds/dice-roll-4.mp3";
import discardNotification from "./sounds/discard-notification.mp3";
import gameStarted from "./sounds/game-started.mp3";
import moveRobber from "./sounds/move-robber.mp3";
import placeCity from "./sounds/place-city.mp3";
import placeRoad from "./sounds/place-road.mp3";
import placeSettlement from "./sounds/place-settlement.mp3";
import victory from "./sounds/victory.mp3";
import yourTurn from "./sounds/your-turn.mp3";
import { useSoundPlayer } from "./useSoundPlayer";

const diceSounds = [diceRoll1, diceRoll2, diceRoll3, diceRoll4];
const placementSounds = { road: placeRoad, city: placeCity, settlement: placeSettlement };

const gameSounds = [
  ...diceSounds, ...Object.values(placementSounds), largestArmy, longestRoad, clockTick, discardNotification,
  gameStarted, moveRobber, victory, yourTurn,
];

export function useGameSounds(snapshot: MatchSnapshot | undefined, connected: boolean) {
  const { play, stop } = useSoundPlayer(gameSounds);
  const previous = useRef<MatchSnapshot>();
  const startRevision = useRef<number>();

  useEffect(() => {
    const before = previous.current;
    previous.current = connected && snapshot?.ready ? snapshot : undefined;
    if (!connected || !snapshot) return;
    if (snapshot.gameStarted) {
      if (startRevision.current !== snapshot.revision) {
        startRevision.current = snapshot.revision;
        stop(gameStarted);
        play(gameStarted);
      }
      return;
    }
    if (!before || !snapshot.ready || before.revision === snapshot.revision) return;

    const previousRoadHolder = before.players.find((player) => player.awards?.longestRoad.held)?.id;
    const previousArmyHolder = before.players.find((player) => player.awards?.largestArmy.held)?.id;
    const roadHolder = snapshot.players.find((player) => player.awards?.longestRoad.held)?.id;
    const armyHolder = snapshot.players.find((player) => player.awards?.largestArmy.held)?.id;
    if (roadHolder && roadHolder !== previousRoadHolder) play(longestRoad);
    if (armyHolder && armyHolder !== previousArmyHolder) play(largestArmy);

    if (snapshot.winnerId) {
      if (!before.winnerId) play(victory);
      return;
    }
    const regularTurn = !snapshot.setup && (before.setup || before.turn !== snapshot.turn);
    const setupTurn = snapshot.setup && before.setup && before.activePlayerId !== snapshot.activePlayerId;
    if ((regularTurn || setupTurn) && snapshot.activePlayerId === snapshot.yourId) play(yourTurn);
    if (snapshot.roll && snapshot.roll.turn !== before.roll?.turn) {
      play(diceSounds[(snapshot.roll.turn - 1) % diceSounds.length], 0.38);
    }
    const discard = snapshot.robberStep;
    if (discard?.type === "discard" && discard.required > 0 &&
        (before.robberStep?.type !== "discard" || before.robberStep.rollId !== discard.rollId)) play(discardNotification);
  }, [connected, snapshot, play, stop]);

  const countdownTick = useCallback(() => play(clockTick, 0.35), [play]);
  const pieceLanded = useCallback((kind: BuildKind) => {
    play(placementSounds[kind]);
  }, [play]);
  const robberLanded = useCallback(() => play(moveRobber), [play]);
  return { countdownTick, pieceLanded, robberLanded };
}
