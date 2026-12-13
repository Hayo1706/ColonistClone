import { PlayerAvatar } from "../PlayerAvatar";
import { ActivityLog } from "./ActivityLog";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CardStack, developmentCardColor, resourceBackColor } from "../cards/CardStack";
import { awardMinimums, emptyPlayerAwards, scoreCategories, type ActivityLogEntry, type PublicPlayer, type ResourceCounts } from "../../../../shared/match";
import { PlayerName } from "../PlayerName";
import { ResourceBank } from "./ResourceBank";
import { ScoreboardTooltip } from "./ScoreboardTooltip";
import { RobberPawn } from "../../board/pieces/RobberPawn";
import "../players-overlay.css";

const awardCards = [
  { key: "longestRoad", label: "Longest Road", color: "#dca871" },
  { key: "largestArmy", label: "Largest Army", color: "#ce8579" },
] as const;

type PointsAnchor = { id: string; button: HTMLButtonElement };

export function Scoreboard({ players, seatCount, apiRoot, viewerId, activePlayerId, bank, activityLog, winningPoints, live, highlightRoadOwner }: {
  players: PublicPlayer[];
  seatCount: number;
  apiRoot: string;
  viewerId?: string;
  activePlayerId: string | null;
  bank?: ResourceCounts;
  activityLog?: ActivityLogEntry[];
  winningPoints: number;
  live: boolean;
  highlightRoadOwner: (id: string | undefined) => void;
}) {
  const scoreboard = useRef<HTMLElement>(null);
  const previous = useRef<PublicPlayer[]>();
  const [openPoints, setOpenPoints] = useState<PointsAnchor>();
  const [previewPoints, setPreviewPoints] = useState<PointsAnchor>();
  const pointsTooltip = useRef<HTMLSpanElement>(null);
  const pointsAnchor = previewPoints ?? openPoints;
  const pointsPlayer = players.find(({ id }) => id === pointsAnchor?.id);

  useLayoutEffect(() => {
    const tooltip = pointsTooltip.current;
    if (!pointsAnchor || !tooltip) return;
    const place = () => {
      const { left, width, top, bottom } = pointsAnchor.button.getBoundingClientRect();
      const tooltipHeight = tooltip.offsetHeight;
      const gap = 6;
      const edge = 8;
      const below = bottom + gap + tooltipHeight <= window.innerHeight - edge;
      tooltip.style.top = `${Math.max(edge, below ? bottom + gap : top - gap - tooltipHeight)}px`;
      tooltip.style.left = `${Math.max(edge, Math.min(left + (width - tooltip.offsetWidth) / 2,
        window.innerWidth - tooltip.offsetWidth - edge))}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [pointsAnchor, pointsPlayer, winningPoints]);

  useEffect(() => {
    if (openPoints === undefined) return;
    function dismissOutside(event: PointerEvent) {
      const points = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-points-player]") : null;
      if (points?.dataset.pointsPlayer !== openPoints?.id) setOpenPoints(undefined);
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
  const seats = players.map(({ id, name, avatar, resourceCount, developmentCount, points, awards = emptyPlayerAwards }, index) => {
    const ownSeat = id === viewerId;
    const active = id === activePlayerId;
    const label = ownSeat ? "You" : name;
    return (
      <li className="opponent" key={id} aria-current={ownSeat ? "true" : undefined}
        data-seat-active={active || undefined}>
        <PlayerAvatar player={{ id, name, avatar }} apiRoot={apiRoot} seat={index} className="scoreboard-avatar" />
        <div className="scoreboard-identity" tabIndex={0} aria-label={active ? `${label}, active player` : label}>
          <h2><PlayerName name={label} seat={index} /></h2>
          <ScoreboardTooltip><strong><PlayerName name={label} seat={index} /></strong></ScoreboardTooltip>
        </div>
        <span className="scoreboard-points" data-points-player={id}>
          <button type="button" className="scoreboard-points-trigger"
            aria-label={`${label}, ${points} of ${winningPoints} points to win`}
            aria-controls={pointsAnchor?.id === id ? `points-breakdown-${id}` : undefined}
            aria-expanded={pointsAnchor?.id === id}
            onPointerEnter={({ pointerType, currentTarget }) => {
              if (pointerType === "mouse") setPreviewPoints({ id, button: currentTarget });
            }}
            onPointerLeave={({ currentTarget }) => {
              if (!currentTarget.matches(":focus-visible")) setPreviewPoints(undefined);
            }}
            onFocus={({ currentTarget }) => {
              if (currentTarget.matches(":focus-visible")) setPreviewPoints({ id, button: currentTarget });
            }}
            onBlur={() => setPreviewPoints(undefined)}
            onClick={({ currentTarget }) => {
              const button = currentTarget;
              setOpenPoints((current) => current?.id === id ? undefined : { id, button });
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              setOpenPoints(undefined);
              setPreviewPoints(undefined);
            }}>
            {points}
          </button>
        </span>
        <ul className="card-row" aria-label={ownSeat ? "Your card totals" : `${name}'s card totals`}>
          <CardStack label="Resources" color={resourceBackColor} count={resourceCount} faceDown scoreboardTooltip
            animationTarget={!ownSeat ? `player-${id}-resources` : undefined} />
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
    );
  });
  const breakdown = pointsPlayer?.scoreBreakdown ?? pointsPlayer?.finalScore;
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
      <ul className="opponent-list" aria-label="Players" onScroll={() => {
        setOpenPoints(undefined);
        setPreviewPoints(undefined);
      }}>{seats}</ul>
      {pointsPlayer && createPortal(
        <span ref={pointsTooltip} className="info-tooltip" id={`points-breakdown-${pointsPlayer.id}`}>
          <strong>{pointsPlayer.points} / {winningPoints}</strong>
          <span>Victory points to win</span>
          {breakdown && (
            <span className="scoreboard-points-breakdown">
              {scoreCategories.filter(([key]) => key !== "freePoints" || pointsPlayer.id === viewerId || pointsPlayer.finalScore)
                .map(([key, label]) => <span key={key}><span>{label}</span> <b>{breakdown[key]}</b></span>)}
            </span>
          )}
        </span>,
        document.body,
      )}
    </aside>
  );
}
