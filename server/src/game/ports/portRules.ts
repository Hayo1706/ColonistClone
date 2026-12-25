import type { Board, TradeBoat } from "../../../../shared/board";
import { cardTypes } from "../../../../shared/cards";
import { boatVertices } from "../../../../shared/boardGraph";
import { isCity, portCityOneToOneEnabled, portPriorityEnabled, type MatchSettings, type BankTradeRate, type BankTradeRates, type Building, type PortUpgrade, type ResourceChoiceSource } from "../../../../shared/match";

export type PortRules = {
  settlementReward: number;
  generalCityRate?: BankTradeRate;
  specializedCityRate?: BankTradeRate;
};

const standardPorts: PortRules = { settlementReward: 0 };
const priorityPorts: PortRules = {
  settlementReward: 1,
  generalCityRate: { give: 3, receive: 2 },
  specializedCityRate: { give: 2, receive: 2 },
};
const priorityPortsWithoutSpecializedUpgrade: PortRules = { ...priorityPorts, specializedCityRate: undefined };

export function resolvePortRules(settings: MatchSettings) {
  if (!portPriorityEnabled(settings)) return standardPorts;
  // The stored flag controls whether specialized cities get the upgrade.
  return portCityOneToOneEnabled(settings) ? priorityPorts : priorityPortsWithoutSpecializedUpgrade;
}

const generalPort = { give: 3, receive: 1 };
const specializedPort = { give: 2, receive: 1 };

function portSettlementReward(rules: PortRules, board: Board, vertex: string) {
  if (!rules.settlementReward) return 0;
  const atPort = board.boats?.some((boat) => boatVertices(boat).some(({ id }) => id === vertex));
  return atPort ? rules.settlementReward : 0;
}

function cityUpgrade(rules: PortRules, boat: TradeBoat) {
  return boat.resource === "any" ? rules.generalCityRate : rules.specializedCityRate;
}

function baseRate(boat: TradeBoat) {
  return boat.resource === "any" ? generalPort : specializedPort;
}

function portTradeRate(rules: PortRules, boat: TradeBoat, kind: Building["kind"]) {
  return kind !== "settlement" ? cityUpgrade(rules, boat) ?? baseRate(boat) : baseRate(boat);
}

function portBenefitsFor(rules: PortRules, state: { board: Board; buildings: Building[] }, playerId: string, rates: BankTradeRates) {
  const owned = new Map(state.buildings.filter(({ ownerId }) => ownerId === playerId).map(({ vertex, kind }) => [vertex, kind]));
  const upgrades: PortUpgrade[] = [];

  for (const boat of state.board.boats ?? []) {
    const buildings = boatVertices(boat).map(({ id }) => owned.get(id));
    if (!buildings.some(Boolean)) continue;
    const upgrade = buildings.some((kind) => kind && isCity({ kind })) ? cityUpgrade(rules, boat) : undefined;
    if (upgrade) upgrades.push({ q: boat.q, r: boat.r, rate: upgrade });

    const rate = upgrade ?? baseRate(boat);
    const resources = boat.resource === "any" ? cardTypes : [boat.resource];
    for (const resource of resources) {
      const available = rates[resource];
      if (!available.some(({ give, receive }) => give === rate.give && receive === rate.receive)) available.push(rate);
    }
  }

  return { rates, upgrades };
}

export function portsForPlayer(rules: PortRules, state: { board: Board; buildings: Building[] }, playerId: string) {
  return {
    applyRates: (rates: BankTradeRates) => portBenefitsFor(rules, state, playerId, rates),
    tradeRate: (boat: TradeBoat, kind: Building["kind"]) => portTradeRate(rules, boat, kind),
    settlementReward: (vertex: string) => portSettlementReward(rules, state.board, vertex),
    settlementChoice(vertex: string, gold = 0) {
      const bonus = portSettlementReward(rules, state.board, vertex);
      if (!bonus && !gold) return;
      const source: ResourceChoiceSource | undefined = bonus ? (gold ? "portAndGold" : "portPriority") : undefined;
      return { claims: { [playerId]: gold + bonus }, source };
    },
  };
}
