import { resourceTypes, type Board, type TradeBoat } from "../../../../shared/board";
import { boatVertices } from "../../../../shared/boardGraph";
import { defaultBankTradeRate, portCityOneToOneEnabled, type MatchSettings, type BankTradeRate, type BankTradeRates, type Building, type PortUpgrade } from "../../../../shared/match";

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
  if (settings.expansionId !== "port-priority") return standardPorts;
  // The stored flag controls whether specialized cities get the upgrade.
  return portCityOneToOneEnabled(settings) ? priorityPorts : priorityPortsWithoutSpecializedUpgrade;
}

const generalPort = { give: 3, receive: 1 };
const specializedPort = { give: 2, receive: 1 };

export function portSettlementReward(rules: PortRules, board: Board, vertex: string) {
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

export function portTradeRate(rules: PortRules, boat: TradeBoat, kind: Building["kind"]) {
  return kind === "city" ? cityUpgrade(rules, boat) ?? baseRate(boat) : baseRate(boat);
}

export function portBenefitsFor(rules: PortRules, state: { board: Board; buildings: Building[] }, playerId: string) {
  const owned = new Map(state.buildings.filter(({ ownerId }) => ownerId === playerId).map(({ vertex, kind }) => [vertex, kind]));
  const upgrades: PortUpgrade[] = [];
  const rates = Object.fromEntries(resourceTypes.map((resource) => [resource, [defaultBankTradeRate]])) as BankTradeRates;

  for (const boat of state.board.boats ?? []) {
    const buildings = boatVertices(boat).map(({ id }) => owned.get(id));
    if (!buildings.some(Boolean)) continue;
    const upgrade = buildings.includes("city") ? cityUpgrade(rules, boat) : undefined;
    if (upgrade) upgrades.push({ q: boat.q, r: boat.r, rate: upgrade });

    const rate = upgrade ?? baseRate(boat);
    const resources = boat.resource === "any" ? resourceTypes : [boat.resource];
    for (const resource of resources) {
      const available = rates[resource];
      if (!available.some(({ give, receive }) => give === rate.give && receive === rate.receive)) available.push(rate);
    }
  }

  return { rates, upgrades };
}
