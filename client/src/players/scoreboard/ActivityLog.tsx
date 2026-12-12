import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ActivityLogEntry, MatchPlayer } from "../../../../shared/match";
import { PlayerName } from "../PlayerName";
import "./activityLog.css";

const desktopLogQuery = "(min-width: 651px) and (hover: hover) and (pointer: fine)";

export function ActivityLog({ entries, players }: { entries: ActivityLogEntry[]; players: MatchPlayer[] }) {
  const [desktop, setDesktop] = useState(() => matchMedia(desktopLogQuery).matches);
  const [expandedOverride, setExpandedOverride] = useState<boolean>();
  const expanded = expandedOverride ?? desktop;
  const list = useRef<HTMLOListElement>(null);
  const latest = entries[entries.length - 1]?.id;

  useEffect(() => {
    const query = matchMedia(desktopLogQuery);
    const update = () => setDesktop(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useLayoutEffect(() => {
    if (expanded && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [expanded, latest]);

  return (
    <section className="activity-log" aria-label="Match activity">
      <button type="button" aria-expanded={expanded} aria-controls="match-activity-entries"
        onClick={() => setExpandedOverride(!expanded)}>
        Activity log
        <span aria-hidden="true">{expanded ? "-" : "+"}</span>
      </button>
      <ol ref={list} id="match-activity-entries" hidden={!expanded}>
        {entries.length === 0 && <li>No activity yet.</li>}
        {entries.map((entry) => <li key={entry.id}>{activityMessage(entry, players)}</li>)}
      </ol>
    </section>
  );
}


function activityMessage({ message, mentions }: ActivityLogEntry, players: MatchPlayer[]): ReactNode {
  if (!mentions?.length) return message;
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const { playerId, start, end } of mentions) {
    parts.push(message.slice(offset, start));
    const seat = players.findIndex(({ id }) => id === playerId);
    parts.push(<strong key={start}><PlayerName name={message.slice(start, end)} seat={seat} /></strong>);
    offset = end;
  }
  parts.push(message.slice(offset));
  return parts;
}
