// The numbers bots score moves with, gathered in one place so simulated games can tune them.
// Scores are in pips: the dice combinations out of 36 that pay a tile.
export const defaultBotWeights = {
  // A victory point, in pips.
  point: 9.776,
  // Points weigh this much more for each point the bot holds past 4.
  lateGamePoint: 0.05,
  // How much more the bot wants a resource it does not produce at all.
  missingResource: 1.3,
  // Early on wood and brick matter more, later ore and grain.
  expandResource: 0.7948,
  cityResource: 1.15,

  // Site values.
  fogTile: 0.5214,
  robberTile: 0.55,
  gold: 1.3,
  goldVariety: 0.8,
  newResource: 1.59,
  islandPoint: 1.4,
  portReward: 1.5,
  anyHarbor: 0.35,
  anyHarborFlow: 1 / 14,
  resourceHarbor: 0.7,
  resourceHarborFlow: 1 / 4,
  upgradeHarbor: 0.4952,

  // Routes.
  roadDecay: 0.9679,
  shipDecay: 0.9333,
  fogDiscovery: 4,
  takeLongestRoad: 0.85,
  keepLongestRoad: 0.3911,

  // Goals.
  developmentCard: 7.694,
  armyRace: 2.646,
  developmentScout: 2.5,
  lateDevelopment: 0.6,
  cardCost: 0.0656,
  // Build a goal that is nearly as good as the best one when it is already affordable.
  readyShare: 0.814,
  // Smallest value worth spending spare cards on.
  spareValue: 6.09,

  // Setup.
  setupNewResource: 1.8,
  setupRepeatNumber: 0.6251,
  setupFirstHarbor: 0.7876,
  setupWoodBrick: 0.7,
  setupOtherCard: 0.2704,
  setupCoast: 0.8,
  setupRoom: 0.1053,

  // Robber.
  robberOwnTile: 1.6,
  robberThreat: 0.5,
  robberSteal: 1.805,

  // Development cards.
  guardBurden: 3.018,
  guardTarget: 8.938,
  takeAllPlay: 4.132,
  roadCrewRoute: 9,

  // Estimates how long a goal takes from the bot's income of each resource it lacks, blended with its
  // total income. 0 uses total income only, 1 uses per-resource income only.
  incomeAware: 0.425,

  // How much the first setup site counts the best site likely left for the second (0 = off).
  setupForesight: 0,
  // How much a site or route the leader is heading for is worth to take first, per pip of the site (0 = off).
  blockLeader: 0,
  // Counts other players' likely hidden Victory Point cards toward their points (0 = only public points).
  hiddenPoints: 1,
  // Near the end, how far goals are judged by the points they bring per round rather than by their value
  // (0 = off), and how many points from winning the end begins.
  endgameFocus: 0.5,
  endgameReach: 3,

  // Commitment to one way of winning: how far goal values lean toward upgrading or spreading out (0 = off),
  // the push toward upgrading once there is no room left to settle, and how much more it commits to the
  // way that already offers the better goal. Off: in tests it neither helped nor hurt.
  strategyLean: 0,
  noRoomLean: 0.4783,
  commitLean: 0,

  // Trades with players: the gain a bot needs before it accepts.
  acceptTrade: 0.8175,
};

export type BotWeights = typeof defaultBotWeights;

// The bot lab gives each seat its own weights to compare them. Real matches always use the defaults.
let labWeights: ((playerId: string) => Partial<BotWeights> | undefined) | undefined;

export function setLabWeights(weightsFor: typeof labWeights) {
  labWeights = weightsFor;
}

export function botWeightsFor(playerId: string): BotWeights {
  const changes = labWeights?.(playerId);
  return changes ? { ...defaultBotWeights, ...changes } : defaultBotWeights;
}
