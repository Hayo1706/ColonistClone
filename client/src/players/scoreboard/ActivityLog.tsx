import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { resourceTypes, type Resource } from "../../../../shared/board";
import type { ActivityLogEntry, MatchPlayer } from "../../../../shared/match";
import { PlayerName } from "../PlayerName";
import { InlineResourceCard } from "../cards/InlineResourceCard";
import "./activityLog.css";

const desktopLogQuery = "(min-width: 651px) and (hover: hover) and (pointer: fine)";
const resourceCountPattern = new RegExp(`\\b(\\d+) (${resourceTypes.join("|")})\\b`, "g");

export function ActivityLog({ entries, players, currentTurn, tradeDock = false }: {
  entries: ActivityLogEntry[];
  players: MatchPlayer[];
  currentTurn?: number;
  tradeDock?: boolean;
}) {
  const [expanded, setExpanded] = useState(() => matchMedia(desktopLogQuery).matches);
  const [crowded, setCrowded] = useState(false);
  const temporarilyCollapsed = tradeDock && crowded;
  const open = expanded && !temporarilyCollapsed;
  const toggle = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const latest = entries[entries.length - 1]?.id;

  useLayoutEffect(() => {
    const button = toggle.current;
    const logBody = body.current;
    const entries = list.current;
    const activity = button?.closest(".activity");
    if (!button || !logBody || !entries || !activity) return;
    const footer = activity.querySelector(".match-bottom");
    const dock = tradeDock ? button.closest("[data-trade-dock]") : null;
    let trades: HTMLElement | null = null;
    const tradeSlots = new Set<Element>();
    const update = () => {
      const header = button.getBoundingClientRect();
      if (dock) {
        const available = dock.getBoundingClientRect().bottom - header.bottom - 1;
        logBody.style.setProperty("--activity-entries-limit", `${Math.max(0, available)}px`);
        const logHeight = entries.offsetHeight;
        const gap = Number.parseFloat(getComputedStyle(dock).rowGap) || 0;
        const tradeHeight = trades ? trades.scrollHeight + trades.offsetHeight - trades.clientHeight : 0;
        setCrowded(!!trades && logHeight + gap + tradeHeight > available + 1);
        logBody.style.setProperty("--activity-entries-height", `${logHeight}px`);
        return;
      }
      const bottom = footer?.getBoundingClientRect().top ?? activity.getBoundingClientRect().bottom;
      const tradeBounds = trades?.getBoundingClientRect();
      const overlaps = tradeBounds && tradeBounds.left < header.right && tradeBounds.right > header.left &&
        tradeBounds.top > header.bottom;
      const limit = overlaps ? Math.min(bottom, tradeBounds.top) : bottom;
      logBody.style.setProperty("--activity-entries-limit", `${Math.max(0, limit - header.bottom - 8)}px`);
      logBody.style.setProperty("--activity-entries-height", `${entries.getBoundingClientRect().height}px`);
    };
    const observer = new ResizeObserver(update);
    for (const element of [activity, dock, button, entries, footer,
      activity.querySelector(".opponent-list"), activity.querySelector(".resource-bank")]) {
      if (element) observer.observe(element);
    }
    const observeTrades = () => {
      const next = (dock ?? activity).querySelector<HTMLElement>(":scope > .trade-offers");
      if (trades !== next) {
        if (trades) observer.unobserve(trades);
        trades = next;
        if (trades) observer.observe(trades);
      }
      if (dock) {
        const slots = new Set(trades?.querySelectorAll(".trade-offer-slot"));
        for (const slot of tradeSlots) {
          if (!slots.has(slot)) {
            observer.unobserve(slot);
            tradeSlots.delete(slot);
          }
        }
        for (const slot of slots) {
          if (!tradeSlots.has(slot)) {
            tradeSlots.add(slot);
            observer.observe(slot);
          }
        }
      }
      update();
    };
    observeTrades();
    update();
    const children = new MutationObserver(observeTrades);
    children.observe(dock ?? activity, { childList: true, subtree: !!dock });
    return () => {
      children.disconnect();
      observer.disconnect();
    };
  }, [tradeDock]);

  useLayoutEffect(() => {
    if (open && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [open, latest]);

  return (
    <section className="activity-log" aria-label="Match activity">
      <button ref={toggle} type="button" aria-expanded={open} aria-controls="match-activity-entries"
        disabled={temporarilyCollapsed} title={temporarilyCollapsed ? "Trade offers are using the available space" : undefined}
        onClick={() => setExpanded((open) => !open)}>
        Activity log
        <span aria-hidden="true">{open ? "-" : "+"}</span>
      </button>
      <div ref={body} className="activity-log-body" aria-hidden={!open} data-collapsed={!open || undefined}>
        <ol ref={list} id="match-activity-entries">
          {entries.length === 0 && <li>No activity yet.</li>}
          {entries.map((entry, index) => {
            const turnEnded = entry.turn !== undefined && currentTurn !== undefined &&
              entry.turn < currentTurn && entries[index + 1]?.turn !== entry.turn;
            return <li key={entry.id} data-turn-end={turnEnded || undefined}>{activityMessage(entry, players)}</li>;
          })}
        </ol>
      </div>
    </section>
  );
}


function activityMessage({ message, mentions }: ActivityLogEntry, players: MatchPlayer[]): ReactNode {
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const { playerId, start, end } of mentions ?? []) {
    parts.push(<Fragment key={`text-${offset}`}>{resourceText(message.slice(offset, start))}</Fragment>);
    const seat = players.findIndex(({ id }) => id === playerId);
    parts.push(<strong key={start}><PlayerName name={message.slice(start, end)} seat={seat} /></strong>);
    offset = end;
  }
  parts.push(<Fragment key={`text-${offset}`}>{resourceText(message.slice(offset))}</Fragment>);
  return parts;
}

function resourceText(text: string): ReactNode {
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const match of text.matchAll(resourceCountPattern)) {
    const [phrase, count, resource] = match;
    parts.push(text.slice(offset, match.index));
    parts.push(
      <span key={match.index} className="activity-resource">
        {count} <InlineResourceCard resource={resource as Resource} />
      </span>,
    );
    offset = match.index + phrase.length;
  }
  parts.push(text.slice(offset));
  return parts;
}
