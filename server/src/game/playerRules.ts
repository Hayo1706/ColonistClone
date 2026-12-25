import { buildingSiteAllowed, castleUnlocked, cheatFor, surpriseAvailable } from "./cheatMode";
import type { BoardTile, Resource } from "../../../shared/board";
import { cardTypes, type Card } from "../../../shared/cards";
import { availableEffect, type EffectUse, type PlayerEffect } from "./playerEffects";
import { awardPoints, buildKinds, costs, defaultBankTradeRate, dryStreakThreshold, matchConfig,
  type BankTradeRates, type BuildKind, type Building, type PortUpgrade, type CardCounts } from "../../../shared/match";
import { portsForPlayer, type PortRules } from "./ports/portRules";
import type { MatchState } from "./turn/turns";
import { seafarersEnabled } from "./seafarers/seafarersMatch";

export type Purchase = {
  cost: CardCounts;
  effect?: EffectUse;
};

type BankTerms = {
  rates: BankTradeRates;
  upgrades: PortUpgrade[];
  effectForTrade?: (give: CardCounts, receive: CardCounts) => Readonly<PlayerEffect> | undefined;
};

// Resolve against the current board and seat. Never persist derived rules in the match.
export function rulesForPlayer(state: MatchState, playerId: string) {
  const { settings } = state;
  const cheat = cheatFor(state, playerId);
  const active = state.players[state.activeSeat]?.id === playerId;
  const effect = (key: string) => availableEffect(state, playerId, key);

  // The target is absent for the general price list. Quote again for each actual site.
  function purchase(kind: keyof typeof costs, target?: string): Purchase {
    if (target !== undefined && state.setup) return { cost: {} };
    // Road Building pays for roads, and for ships in Seafarers.
    if (target !== undefined && (kind === "road" || kind === "ship") && active && state.roadBuildingRemaining) {
      return { cost: {}, effect: "roadCrew" };
    }
    return { cost: costs[kind] };
  }

  function bankTerms(ports: PortRules): BankTerms {
    const rates = Object.fromEntries(cardTypes.map(resource => [resource, [defaultBankTradeRate]])) as BankTradeRates;
    return portsForPlayer(ports, state, playerId).applyRates(rates);
  }

  // How much one building takes from its tile per roll. Gold pays this many free choices.
  function production({ building }: { building: Building; tile: BoardTile }) {
    return building.kind === "castle" ? 3 : building.kind === "city" ? 2 : 1;
  }

  return {
    playerId,
    effect,
    purchase,
    bankTerms,
    get costs() {
      const prices = {
        settlement: purchase("settlement").cost,
        road: purchase("road").cost,
        ship: purchase("ship").cost,
        city: purchase("city").cost,
        castle: purchase("castle").cost,
        development: purchase("development").cost,
      };
      return prices.development === costs.development && buildKinds.every(kind => prices[kind] === costs[kind])
        ? costs : prices;
    },
    canPlaceCity(vertex: string, existing?: Building) {
      if (!existing) return surpriseAvailable(state, playerId, "city") && buildingSiteAllowed(state.board, vertex);
      return existing.ownerId === playerId && existing.kind === "settlement";
    },
    freePlacement(kind: BuildKind, vertex: string, existing?: Building) {
      return !state.setup && !existing && surpriseAvailable(state, playerId, kind) &&
        (kind === "settlement" || buildingSiteAllowed(state.board, vertex));
    },
    // Tijssens' Castle upgrades the player's own city once it unlocks.
    canPlaceCastle(existing?: Building) {
      return existing?.ownerId === playerId && existing.kind === "city" && castleUnlocked(state, playerId);
    },
    canBuildNextToNeighbor: cheat?.id === "crowdedCorner" && !cheat.used,
    chooseDevelopmentPurchase: cheat?.id === "developmentScout",
    production,
    // The cards a building collects from a resource tile. A mode may split them over several kinds.
    producedCards({ building, tile, resource }: { building: Building; tile: BoardTile; resource: Resource }): { card: Card; count: number }[] {
      return [{ card: resource, count: production({ building, tile }) }];
    },
    limits: {
      settlement: settings.maxSettlements ?? matchConfig.supply.settlement,
      city: settings.maxCities ?? matchConfig.supply.city,
      castle: cheat?.id === "tijssensCastle" ? matchConfig.supply.castle : 0,
      road: settings.maxRoads ?? matchConfig.supply.road,
      ship: seafarersEnabled(settings) ? matchConfig.supply.ship : 0,
    },
    // Seafarers: how many open ships the player may sail each turn.
    shipMovesPerTurn: 1,
    discardLimit: cheat?.discardLimit ?? settings.maxCards,
    requireSettlementGap: true,
    friendlyRobber: settings.friendlyRobber,
    dryStreakRolls: dryStreakThreshold(settings),
    longestRoadPoints: settings.longestRoadPoints ?? awardPoints,
    largestArmyPoints: settings.largestArmyPoints ?? awardPoints,
    ports(ports: PortRules) {
      return portsForPlayer(ports, state, playerId);
    },
  };
}

export type PlayerRules = ReturnType<typeof rulesForPlayer>;
