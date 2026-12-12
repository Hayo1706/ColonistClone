import { PlayerAvatar } from "../PlayerAvatar";
import { ActivityLog } from "./ActivityLog";
import { useEffect, useRef, useState } from "react";
import { CardStack, developmentCardColor, resourceBackColor } from "../cards/CardStack";
import { awardMinimums, emptyPlayerAwards, scoreCategories, type ActivityLogEntry, type PublicPlayer, type ResourceCounts } from "../../../../shared/match";
import { PlayerName } from "../PlayerName";
import { ResourceBank } from "./ResourceBank";
import { RobberPawn } from "../../board/pieces/RobberPawn";
import "../players-overlay.css";

const awardCards = [
  { key: "longestRoad", label: "Longest Road", color: "#dca871" },
  { key: "largestArmy", label: "Largest Army", color: "#ce8579" },
] as const;

export function Scoreboard({ players, seatCount, apiRoot, viewerId, bank, activityLog, winningPoints, live, highlightRoadOwner }: {
  players: PublicPlayer[];
  seatCount: number;
  apiRoot: string;
  viewerId?: string;
  bank?: ResourceCounts;
  activityLog?: ActivityLogEntry[];
  winningPoints: number;
  live: boolean;
  highlightRoadOwner: (id: string | undefined) => void;
}) {
  const scoreboard = useRef<HTMLElement>(null);
  const previous = useRef<PublicPlayer[]>();
  const [openPoints, setOpenPoints] = useState<string>();

  useEffect(() => {
    if (openPoints === undefined) return;
    function dismissOutside(event: PointerEvent) {
      const points = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-points-player]") : null;
      if (points?.dataset.pointsPlayer !== openPoints) setOpenPoints(undefined);
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    return () => document.removeEventListener("pointerdown", dismissOutside, true);
  }, [openPoints]);

  useEffect(() => {
    const before = previous.current;
    previous.current = live ? players : undefined;
    if (!before || !live || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const { key } of awardCards) {
      const owner = players.find((player) => player.awards?.[key].held)?.id;
      if (!owner || owner === before.find((player) => player.awards?.[key].held)?.id) continue;
      const card = scoreboard.current?.querySelector(`[data-card-target="${CSS.escape(`award-${owner}-${key}`)}"] .card-face`);
      card?.animate([
        { boxShadow: "0 0 0 2px #fff3ae, 0 0 14px 5px #ffd65a" },
        { boxShadow: "0 0 0 0 #fff3ae00, 0 0 0 0 #ffd65a00" },
      ], { duration: 950, easing: "ease-out" });
    }
  }, [live, players]);
  function claimRequirement(key: keyof typeof awardMinimums) {
    const viewer = players.find(({ id }) => id === viewerId)?.awards?.[key];
    if (viewer?.held) return true;
    const leadingOpponent = Math.max(0, ...players.filter(({ id }) => id !== viewerId)
      .map((player) => player.awards?.[key].count ?? 0));
    const target = Math.max(awardMinimums[key], leadingOpponent + 1);
    const remaining = target - (viewer?.count ?? 0);
    const unit = key === "longestRoad" ? "connected roads" : "Robber cards played";
    return `Need ${target} ${unit}${viewer && remaining > 0 ? ` (${remaining} more)` : ""}`;
  }
  const seats = players.map(({ id, name, avatar, resourceCount, developmentCount, points, scoreBreakdown, finalScore, awards = emptyPlayerAwards }, index) => (
    <li className="opponent" key={id} aria-current={id === viewerId ? "true" : undefined}>
      <PlayerAvatar player={{ id, name, avatar }} apiRoot={apiRoot} seat={index} className="scoreboard-avatar" />
      <div className="scoreboard-identity" tabIndex={0} aria-label={name}>
        <h2><PlayerName name={name} seat={index} /></h2>
        <span className="scoreboard-points-tooltip" aria-hidden="true"><strong><PlayerName name={name} seat={index} /></strong></span>
      </div>
      <span className="scoreboard-points" data-points-player={id} data-open={openPoints === id || undefined}>
        <button type="button" className="scoreboard-points-trigger"
          aria-label={`${name}, ${points} of ${winningPoints} points to win`}
          aria-controls={`points-breakdown-${id}`} aria-expanded={openPoints === id}
          onClick={() => setOpenPoints((current) => current === id ? undefined : id)}
          onKeyDown={(event) => { if (event.key === "Escape") setOpenPoints(undefined); }}>
          {points}
        </button>
        <span className="scoreboard-points-tooltip" id={`points-breakdown-${id}`}>
          <strong>{points} / {winningPoints}</strong>
          <span>Victory points to win</span>
          {(scoreBreakdown ?? finalScore) && (
            <span className="scoreboard-points-breakdown">
              {scoreCategories.filter(([key]) => key !== "freePoints" || id === viewerId || finalScore)
                .map(([key, label]) => (
                  <span key={key}><span>{label}</span> <b>{(scoreBreakdown ?? finalScore)?.[key]}</b></span>
                ))}
            </span>
          )}
        </span>
      </span>
      <ul className="card-row" aria-label={`${name}'s card totals`}>
        <CardStack label="Resources" color={resourceBackColor} count={resourceCount} faceDown scoreboardTooltip
          animationTarget={viewerId && id !== viewerId ? `player-${id}-resources` : undefined} />
        <CardStack label="Development" color={developmentCardColor} count={developmentCount} faceDown scoreboardTooltip />
        {awardCards.map(({ key, label, color }) => {
          const { count, held } = awards[key];
          return (
            <CardStack key={key} label={label} color={color} count={count}
              animationTarget={`award-${id}-${key}`}
              inspect={key === "longestRoad" ? (card) => highlightRoadOwner(card ? id : undefined) : undefined}
              stack={false} showCount muted={false} dimFace={!held} scoreboardTooltip={claimRequirement(key)}>
              {key === "longestRoad" ? <span className="scoreboard-award-road" aria-hidden="true" />
                : <span className="scoreboard-award-army"><RobberPawn /></span>}
            </CardStack>
          );
        })}
      </ul>
    </li>
  ));
  return (
    <aside ref={scoreboard} className="scoreboard card-bar" aria-label="Scoreboard"
      data-stacked={Math.max(seatCount, players.length) > 2 || undefined}>
      <div className="scoreboard-bank">
        <ResourceBank counts={bank} />
        {activityLog && (
          <div className="scoreboard-side">
            <ActivityLog entries={activityLog} players={players} />
          </div>
        )}
      </div>
      <ul className="opponent-list" aria-label="Players">{seats}</ul>
    </aside>
  );
}
