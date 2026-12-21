import { useCallback, useEffect, useRef } from "react";
import type { BuildKind, MatchSnapshot } from "../../../../shared/match";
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
import pop1 from "./sounds/pop1.mp3";
import pop2 from "./sounds/Pop2.mp3";
import pop3 from "./sounds/Pop3.mp3";
import { defaultSoundVolume, useSoundPlayer } from "./useSoundPlayer";

const diceSounds = [diceRoll1, diceRoll2, diceRoll3, diceRoll4];
const placementSounds = { road: placeRoad, city: placeCity, settlement: placeSettlement };
const cardSounds = [pop1, pop2, pop3];
// Largest army reuses the longest road sound: its own file is cut off while still loud.
const awardSounds = [longestRoad];

const gameSounds = [
  ...diceSounds, ...cardSounds, ...Object.values(placementSounds), ...awardSounds, clockTick, discardNotification,
  gameStarted, moveRobber, victory, yourTurn,
];

export function useGameSounds(snapshot: MatchSnapshot | undefined, connected: boolean, highlightHand: () => void) {
  const { play, stop, soundVolume, changeSoundVolume } = useSoundPlayer(gameSounds, awardSounds);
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
        if (!snapshot.spectator && snapshot.ready && snapshot.activePlayerId === snapshot.yourId) highlightHand();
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
    if (armyHolder && armyHolder !== previousArmyHolder) play(longestRoad);

    if (snapshot.winnerId) {
      if (!before.winnerId) play(victory);
      return;
    }
    const regularTurn = !snapshot.setup && (before.setup || before.turn !== snapshot.turn);
    const setupTurn = snapshot.setup && before.setup && before.activePlayerId !== snapshot.activePlayerId;
    if (!snapshot.spectator && (regularTurn || setupTurn) && snapshot.activePlayerId === snapshot.yourId) {
      highlightHand();
      play(yourTurn, 2);
    }
    if (snapshot.roll && snapshot.roll.turn !== before.roll?.turn) {
      play(diceSounds[(snapshot.roll.turn - 1) % diceSounds.length], 0.38);
    }
    const discard = snapshot.robberStep;
    if (discard?.type === "discard" && discard.required > 0 &&
        (before.robberStep?.type !== "discard" || before.robberStep.rollId !== discard.rollId)) play(discardNotification);
  }, [connected, snapshot, play, stop, highlightHand]);

  const countdownTick = useCallback(() => play(clockTick, 0.35), [play]);
  const pieceLanded = useCallback((kind: BuildKind) => {
    play(placementSounds[kind === "ship" ? "road" : kind === "castle" ? "city" : kind]);
  }, [play]);
  const robberLanded = useCallback(() => play(moveRobber), [play]);
  const cardLanded = useCallback(() => {
    play(cardSounds[Math.floor(Math.random() * cardSounds.length)], 200 * defaultSoundVolume, 0.06);
  }, [play]);
  return { countdownTick, pieceLanded, robberLanded, cardLanded, soundVolume, changeSoundVolume };
}
