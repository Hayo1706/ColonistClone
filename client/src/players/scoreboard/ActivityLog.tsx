import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { resourceTypes, type Resource } from "../../../../shared/board";
import type { ActivityLogEntry, MatchPlayer } from "../../../../shared/match";
import { PlayerName } from "../PlayerName";
import { InlineResourceCard } from "../cards/InlineResourceCard";
import "./activityLog.css";

const desktopLogQuery = "(min-width: 651px) and (hover: hover) and (pointer: fine)";
const boardSpace = 160;
const resourceCountPattern = new RegExp(`\\b(\\d+) (${resourceTypes.join("|")})\\b`, "g");

export function ActivityLog({ entries, players }: { entries: ActivityLogEntry[]; players: MatchPlayer[] }) {
  const [desktop, setDesktop] = useState(() => matchMedia(desktopLogQuery).matches);
  const [expandedOverride, setExpandedOverride] = useState<boolean>();
  const [fits, setFits] = useState(true);
  const expanded = fits && (expandedOverride ?? desktop);
  const toggle = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const latest = entries[entries.length - 1]?.id;

  useEffect(() => {
    const query = matchMedia(desktopLogQuery);
    const update = () => setDesktop(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useLayoutEffect(() => {
    const button = toggle.current;
    const logBody = body.current;
    const entries = list.current;
    const activity = button?.closest(".activity");
    if (!button || !logBody || !entries || !activity) return;
    const footer = activity.querySelector(".match-bottom");
    const controls = activity.querySelector(".turn-controls");
    let trades: Element | null = null;
    const update = () => {
      const bottom = footer?.getBoundingClientRect().top ?? activity.getBoundingClientRect().bottom;
      const controlsHeight = controls ? controls.getBoundingClientRect().height + 8 : 0;
      const header = button.getBoundingClientRect();
      const entriesHeight = entries.getBoundingClientRect().height;
      const expandedBottom = header.bottom + entriesHeight;
      const tradeBounds = trades?.getBoundingClientRect();
      const overlaps = tradeBounds && tradeBounds.left < header.right && tradeBounds.right > header.left &&
        tradeBounds.top < expandedBottom && tradeBounds.bottom > header.top;
      logBody.style.setProperty("--activity-entries-height", `${entriesHeight}px`);
      setFits(!overlaps && bottom - controlsHeight >= expandedBottom + boardSpace);
    };
    const observer = new ResizeObserver(update);
    for (const element of [activity, button, entries, footer, controls,
      activity.querySelector(".opponent-list"), activity.querySelector(".resource-bank")]) {
      if (element) observer.observe(element);
    }
    const observeTrades = () => {
      const next = activity.querySelector(":scope > .trade-offers");
      if (trades === next) return;
      if (trades) observer.unobserve(trades);
      trades = next;
      if (trades) observer.observe(trades);
      update();
    };
    observeTrades();
    update();
    const children = new MutationObserver(observeTrades);
    children.observe(activity, { childList: true });
    return () => {
      children.disconnect();
      observer.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    if (expanded && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [expanded, latest]);

  return (
    <section className="activity-log" aria-label="Match activity">
      <button ref={toggle} type="button" aria-expanded={expanded} aria-controls="match-activity-entries" disabled={!fits}
        onClick={() => setExpandedOverride(!expanded)}>
        Activity log
        <span aria-hidden="true">{expanded ? "-" : "+"}</span>
      </button>
      <div ref={body} className="activity-log-body" aria-hidden={!expanded} data-collapsed={!expanded || undefined}>
        <ol ref={list} id="match-activity-entries">
          {entries.length === 0 && <li>No activity yet.</li>}
          {entries.map((entry) => <li key={entry.id}>{activityMessage(entry, players)}</li>)}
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
