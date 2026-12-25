import { PlayerAvatar } from "../PlayerAvatar";
import { TravelingDice } from "../../match/turn/TravelingDice";
import { ActivityLog } from "./ActivityLog";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CardStack, developmentCardColor, resourceBackColor } from "../cards/CardStack";
import { awardMinimums, emptyPlayerAwards, scoreCategories, type ActivityLogEntry, type PublicPlayer, type CardCounts } from "../../../../shared/match";
import { PlayerName } from "../PlayerName";
import { awardCards } from "./awardCards";
import { PlayerTile } from "./PlayerTile";
import { ResourceBank } from "./ResourceBank";
import { ScoreboardTooltip } from "./ScoreboardTooltip";
import { RobberPawn } from "../../board/pieces/RobberPawn";
import "../players-overlay.css";
import "./playerRail.css";

type PointsAnchor = { id: string; button: HTMLButtonElement };

export function Scoreboard({ players, stacked, compact, centerDice, apiRoot, viewerId, activePlayerId, bank, developmentSupply, activityLog, currentTurn, winningPoints, live, highlightRoadOwner, actions, dice, diceLayer, railTimer, railDryStreak, railBuildSupply, railTrades }: {
  players: PublicPlayer[];
  stacked: boolean;
  compact: boolean;
  centerDice: boolean;
  apiRoot: string;
  viewerId?: string;
  activePlayerId: string | null;
  bank?: CardCounts;
  developmentSupply: ReactNode;
  actions: ReactNode;
  dice?: ReactNode;
  diceLayer: HTMLDivElement | null;
  railTimer?: ReactNode;
  railDryStreak?: ReactNode;
  railBuildSupply?: ReactNode;
  railTrades?: ReactNode;
  activityLog?: ActivityLogEntry[];
  currentTurn?: number;
  winningPoints: number;
  live: boolean;
  highlightRoadOwner: (id: string | undefined) => void;
}) {
  const scoreboard = useRef<HTMLElement>(null);
  const playerList = useRef<HTMLUListElement>(null);
  const diceLine = useRef<HTMLSpanElement>(null);
  const previous = useRef<PublicPlayer[]>();
  const [openPoints, setOpenPoints] = useState<PointsAnchor>();
  const [previewPoints, setPreviewPoints] = useState<PointsAnchor>();
  const pointsTooltip = useRef<HTMLSpanElement>(null);
  const pointsAnchor = previewPoints ?? openPoints;
  const pointsPlayer = players.find(({ id }) => id === pointsAnchor?.id);
  // The dice only need a line when they travel between players.
  const showDiceLine = compact && players.length > 1;
  const activeSeat = players.findIndex(({ id }) => id === activePlayerId);

  useLayoutEffect(() => {
    if (activeSeat < 0) return;
    const list = playerList.current;
    const seat = list?.children[activeSeat];
    if (!list || !(seat instanceof HTMLElement)) return;
    const reveal = () => {
      const top = seat.offsetTop;
      const bottom = top + seat.offsetHeight;
      if (top < list.scrollTop || bottom > list.scrollTop + list.clientHeight) {
        list.scrollTo({
          top: top < list.scrollTop ? top : bottom - list.clientHeight,
          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
        });
      }
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [activeSeat]);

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

  const roadOwner = compact ? openPoints?.id : undefined;
  useEffect(() => {
    if (!roadOwner) return;
    highlightRoadOwner(roadOwner);
    return () => highlightRoadOwner(undefined);
  }, [roadOwner, highlightRoadOwner]);

  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = live ? players : undefined;
    if (!before || !live || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const { key } of awardCards) {
      const owner = players.find((player) => player.awards?.[key].held)?.id;
      if (!owner || owner === before.find((player) => player.awards?.[key].held)?.id) continue;
      const card = scoreboard.current?.querySelector(`[data-card-target="${CSS.escape(`award-${owner}-${key}`)}"] .card-face`);
      if (!card) continue;
      const restingShadow = getComputedStyle(card).boxShadow;
      card.animate([
        { boxShadow: `${restingShadow}, 0 0 0 2px #fff3ae, 0 0 14px 5px #ffd65a` },
        { boxShadow: restingShadow },
      ], { duration: 950, easing: "ease-out", fill: "backwards" });
    }
  }, [live, players]);
  function claimRequirement(key: keyof typeof awardMinimums) {
    const viewer = players.find(({ id }) => id === viewerId)?.awards?.[key];
    if (viewer?.held) return true;
    const leadingOpponent = Math.max(0, ...players.filter(({ id }) => id !== viewerId)
      .map((player) => player.awards?.[key].count ?? 0));
    const target = Math.max(awardMinimums[key], leadingOpponent + 1);
    const remaining = target - (viewer?.count ?? 0);
    const unit = key === "longestRoad" ? "connected roads" : "Robber plays";
    return `Need ${target} ${unit}${viewer && remaining > 0 ? ` (${remaining} more)` : ""}`;
  }
  const seats = compact ? players.map((player, index) => {
    const { id } = player;
    return (
      <PlayerTile key={id} player={player} seat={index} own={id === viewerId} active={id === activePlayerId}
        timer={railTimer} open={openPoints?.id === id}
        toggle={(button) => setOpenPoints((current) => current?.id === id ? undefined : { id, button })} />
    );
  }) : players.map(({ id, name, avatar, resourceCount, discardLimit, developmentCount, points, awards = emptyPlayerAwards }, index) => {
    const ownSeat = id === viewerId;
    const active = id === activePlayerId;
    const label = ownSeat ? "You" : name;
    return (
      <li className="opponent" key={id} aria-current={ownSeat ? "true" : undefined}
        data-seat-active={active || undefined}>
        <PlayerAvatar player={{ id, name, avatar }} apiRoot={apiRoot} seat={index} className="scoreboard-avatar" />
        <div className="scoreboard-identity" tabIndex={0} aria-label={active ? `${label}, active player` : label}>
          <h2><PlayerName name={active && ownSeat ? "You · Your turn" : label} seat={index} /></h2>
          <ScoreboardTooltip><strong><PlayerName name={label} seat={index} /></strong></ScoreboardTooltip>
        </div>
        <ul className="card-row" aria-label={ownSeat ? "Your card totals" : `${name}'s card totals`}>
          <CardStack label="Resources" color={resourceBackColor} count={resourceCount} faceDown
            scoreboardTooltip={discardLimit === undefined ? true : `Discard limit: ${discardLimit}`}
            animationTarget={!ownSeat ? `player-${id}-resources` : undefined} />
          <CardStack label="Development" color={developmentCardColor} count={developmentCount} faceDown scoreboardTooltip />
          {awardCards.map(({ key, label, color }) => {
            const { count, held } = awards[key];
            const requirement = claimRequirement(key);
            const tooltip = key === "largestArmy"
              ? `${count} Robber ${count === 1 ? "card" : "cards"} played${typeof requirement === "string" ? `. ${requirement}` : ""}`
              : requirement;
            return (
              <CardStack key={key} label={label} color={color}
                count={count}
                animationTarget={`award-${id}-${key}`}
                inspect={key === "longestRoad" ? (card) => highlightRoadOwner(card ? id : undefined) : undefined}
                showCount muted={false} dimFace={!held} scoreboardTooltip={tooltip}>
                {key === "longestRoad" ? <span className="scoreboard-award-road" aria-hidden="true" />
                  : <span className="scoreboard-award-army"><RobberPawn /></span>}
              </CardStack>
            );
          })}
          <li className="scoreboard-points" data-points-player={id}>
            <button type="button" className="card-face scoreboard-points-trigger"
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
              <span className="scoreboard-points-label" aria-hidden="true">VP</span>
              <strong>{points}</strong>
            </button>
          </li>
        </ul>
        {active && railTimer && <div className="player-rail-clock">{railTimer}</div>}
      </li>
    );
  });
  const breakdown = pointsPlayer?.scoreBreakdown ?? pointsPlayer?.finalScore;
  const history = activityLog && <ActivityLog entries={activityLog} players={players} currentTurn={currentTurn} tradeDock={!compact} />;
  return (
    <aside ref={scoreboard} className="scoreboard card-bar" aria-label="Scoreboard"
      data-stacked={stacked || undefined}>
      <div className="scoreboard-rail">
        <section className="rail-section rail-settings" aria-label="Settings">{actions}</section>
        <div className="scoreboard-roster rail-section">
          <ul ref={playerList} className="opponent-list" aria-label="Players"
            onScroll={() => {
              setOpenPoints(undefined);
              setPreviewPoints(undefined);
            }}>
            {seats}
          </ul>
          {showDiceLine && <span ref={diceLine} className="dice-line" aria-hidden="true" />}
        </div>
        <div className="scoreboard-center">
          <ResourceBank counts={bank} developmentSupply={developmentSupply} />
          {railDryStreak && <div className="scoreboard-dice">{railDryStreak}</div>}
        </div>
        {compact && history && <div className="scoreboard-side">{history}</div>}
        {railBuildSupply && <div className="rail-section rail-build">{railBuildSupply}</div>}
      </div>
      {((!compact && history) || railTrades) && (
        <div className="scoreboard-side" data-trade-dock>
          {!compact && history}
          {railTrades}
        </div>
      )}
      {activeSeat >= 0 && dice && diceLayer && createPortal(
        <TravelingDice seat={activeSeat} center={centerDice} seats={playerList} line={showDiceLine ? diceLine : undefined}>{dice}</TravelingDice>,
        diceLayer,
      )}
      {pointsPlayer && createPortal(
        <span ref={pointsTooltip} className="info-tooltip card-info-tooltip" id={`points-breakdown-${pointsPlayer.id}`}>
          {compact && <span className="player-details-name">
            <PlayerAvatar player={pointsPlayer} apiRoot={apiRoot} seat={players.indexOf(pointsPlayer)} className="player-details-avatar" />
            <PlayerName name={pointsPlayer.name} seat={players.indexOf(pointsPlayer)} />
          </span>}
          <strong>{pointsPlayer.points} / {winningPoints} VP</strong>
          {breakdown && (
            <span className="scoreboard-points-breakdown">
              {scoreCategories.filter(([key]) => breakdown[key] !== undefined &&
                (key !== "freePoints" || pointsPlayer.id === viewerId || pointsPlayer.finalScore))
                .map(([key, label]) => <span key={key}><span>{label}</span> <b>{breakdown[key]}</b></span>)}
            </span>
          )}
          {compact && <span className="scoreboard-points-breakdown">
            <span><span>Resources</span> <b>{pointsPlayer.resourceCount}</b></span>
            {pointsPlayer.discardLimit !== undefined && <span><span>Discard limit</span> <b>{pointsPlayer.discardLimit}</b></span>}
            <span><span>Development cards</span> <b>{pointsPlayer.developmentCount}</b></span>
            {awardCards.map(({ key, label }) => {
              const { count, held } = pointsPlayer.awards?.[key] ?? emptyPlayerAwards[key];
              const requirement = claimRequirement(key);
              return <Fragment key={key}>
                <span><span>{key === "longestRoad" ? "Road length" : "Robbers played"}</span> <b>{count}{held && ` · ${label}`}</b></span>
                {!held && typeof requirement === "string" && <small>{label}: {requirement}</small>}
              </Fragment>;
            })}
          </span>}
        </span>,
        document.body,
      )}
    </aside>
  );
}
