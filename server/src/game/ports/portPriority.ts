import { resourceTypes, type TradeBoat } from "../../../../shared/board";
import { boatVertices } from "../../../../shared/boardGraph";
import {
  defaultBankTradeRate, portCityOneToOneEnabled, type BankTradeRates, type PortUpgrade,
} from "../../../../shared/match";
import type { MatchState } from "../turn/turns";

const generalPort = { give: 3, receive: 1 };
const specializedPort = { give: 2, receive: 1 };
const upgradedGeneralPort = { give: 3, receive: 2 };
const upgradedSpecializedPort = { give: 1, receive: 1 };

function enabled(state: MatchState) {
  return state.settings.expansionId === "port-priority";
}

export function portSettlementReward(state: MatchState, vertex: string) {
  return enabled(state) && state.board.boats?.some((boat) => boatVertices(boat).some(({ id }) => id === vertex)) ? 1 : 0;
}

function cityUpgrade(state: MatchState, boat: TradeBoat) {
  if (!enabled(state)) return;
  if (boat.resource === "any") return upgradedGeneralPort;
  if (portCityOneToOneEnabled(state.settings)) return upgradedSpecializedPort;
}

export function portTradeRate(state: MatchState, boat: TradeBoat, kind: "settlement" | "city") {
  const upgrade = kind === "city" ? cityUpgrade(state, boat) : undefined;
  return upgrade ?? (boat.resource === "any" ? generalPort : specializedPort);
}

export function portBenefitsFor(state: MatchState, playerId: string) {
  const owned = new Map(state.buildings.filter(({ ownerId }) => ownerId === playerId).map(({ vertex, kind }) => [vertex, kind]));
  const upgrades: PortUpgrade[] = [];
  const rates = Object.fromEntries(resourceTypes.map((resource) => [resource, [defaultBankTradeRate]])) as BankTradeRates;

  for (const boat of state.board.boats ?? []) {
    const buildings = boatVertices(boat).map(({ id }) => owned.get(id));
    if (!buildings.some(Boolean)) continue;
    const upgrade = buildings.includes("city") ? cityUpgrade(state, boat) : undefined;
    if (upgrade) upgrades.push({ q: boat.q, r: boat.r, rate: upgrade });

    const rate = upgrade ?? portTradeRate(state, boat, "settlement");
    const resources = boat.resource === "any" ? resourceTypes : [boat.resource];
    for (const resource of resources) {
      const available = rates[resource];
      if (!available.some(({ give, receive }) => give === rate.give && receive === rate.receive)) available.push(rate);
    }
  }

  return { rates, upgrades };
}
