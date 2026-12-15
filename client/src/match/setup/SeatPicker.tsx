import { useEffect, useRef, useState } from "react";
import { botForDraftSlot, isMatchBot, matchConfig, type MatchPlayer } from "../../../../shared/match";
import { PlayerAvatar } from "../../players/PlayerAvatar";
import { SettingsSlider } from "./SettingsSlider";
import { useSeatTileMotion } from "./useSeatTileMotion";
import { useSeatTouchDrag } from "./useSeatTouchDrag";
import { scrollSeatRow } from "./seatDragScrolling";

type SeatDrag = { id: string; to: number };

function insert<T>(lineup: T[], id: T, to: number) {
  const from = lineup.indexOf(id);
  if (from < 0 || from === to) return lineup;
  const next = [...lineup];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

export function SeatPicker({ players, lineup, seats, viewerId, apiRoot, editable, changeSeats, changeLineup }: {
  players: readonly MatchPlayer[];
  lineup: (string | null)[];
  seats: number;
  viewerId?: string;
  apiRoot: string;
  editable: boolean;
  changeSeats: (seats: number) => void;
  changeLineup: (lineup: (string | null)[]) => void;
}) {
  const [preview, setPreview] = useState<SeatDrag>();
  const dragged = useRef<SeatDrag>();
  const scroller = useRef<HTMLDivElement>(null);
  const mouseScroll = useRef<{ x: number; frame: number }>();
  const { track, overlay } = useSeatTileMotion();
  const slots = lineup.map((_, index) => index);
  const visualOrder = preview ? insert(slots, lineup.indexOf(preview.id), preview.to) : slots;
  const people = new Map(players.map((player) => [player.id, player]));

  useEffect(() => stopMouseScroll, []);

  function pointDrag(clientX: number) {
    const drag = dragged.current;
    const row = track.current;
    if (!drag || !row) return;
    const x = clientX - row.getBoundingClientRect().left;
    const to = Array.from(row.querySelectorAll<HTMLLIElement>("[data-seat-tile]"))
      .filter((tile) => tile.dataset.seatTile !== drag.id && x > tile.offsetLeft + tile.offsetWidth / 2).length;
    if (to !== drag.to) {
      dragged.current = { id: drag.id, to };
      setPreview(dragged.current);
    }
  }

  function stopMouseScroll() {
    if (mouseScroll.current) cancelAnimationFrame(mouseScroll.current.frame);
    mouseScroll.current = undefined;
  }

  function scrollDuringMouseDrag(x: number) {
    if (mouseScroll.current) {
      mouseScroll.current.x = x;
      return;
    }
    const scroll = { x, frame: 0 };
    const tick = () => {
      if (scroller.current && scrollSeatRow(scroller.current, scroll.x)) pointDrag(scroll.x);
      scroll.frame = requestAnimationFrame(tick);
    };
    mouseScroll.current = scroll;
    scroll.frame = requestAnimationFrame(tick);
  }

  const touch = useSeatTouchDrag({
    start(id, to) {
      dragged.current = { id, to };
      setPreview(dragged.current);
    },
    move: pointDrag,
    finish(commit) {
      if (commit && dragged.current) changeLineup(insert(lineup, dragged.current.id, dragged.current.to));
      finishDrag();
    },
  });

  function addBot(index: number) {
    const occupants = lineup.flatMap((id) => {
      const player = id && (people.get(id) ?? botForDraftSlot(id));
      return player ? [player] : [];
    });
    const bot = Array.from({ length: matchConfig.maxSeatCount }, (_, seat) => `bot:${seat + 1}`)
      .find((id) => {
        const candidate = botForDraftSlot(id);
        return candidate && !occupants.some((player) => player.id === candidate.id || player.name === candidate.name);
      });
    if (bot) changeLineup(lineup.map((id, seat) => seat === index ? bot : id));
  }

  function finishDrag() {
    stopMouseScroll();
    dragged.current = undefined;
    setPreview(undefined);
  }

  return (
    <div ref={scroller} className="seat-picker-scroll">
      <div className="seat-picker">
        <SettingsSlider name="seatCount" label="Seats" min={matchConfig.minSeatCount} max={matchConfig.maxSeatCount}
          value={seats} unit={seats === 1 ? "player" : "players"} change={changeSeats} />
        <div className="seat-tile-row">
          <ul ref={track} className="player-seat-track" aria-label="Seat preview"
            onPointerDownCapture={() => { touch.suppressClick.current = false; }}
            onDragOver={(event) => {
              const drag = dragged.current;
              if (!drag || !lineup.includes(drag.id)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              pointDrag(event.clientX);
              scrollDuringMouseDrag(event.clientX);
            }}
            onDragLeave={(event) => {
              if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) stopMouseScroll();
            }}
            onDrop={(event) => {
              const drag = dragged.current;
              if (!drag) return;
              event.preventDefault();
              changeLineup(insert(lineup, drag.id, drag.to));
              finishDrag();
            }}>
            {lineup.map((id, originalIndex) => {
              const index = visualOrder.indexOf(originalIndex);
              const occupant = id ? people.get(id) ?? botForDraftSlot(id) : undefined;
              const label = occupant ? occupant.id === viewerId ? "You" : occupant.name : "Empty seat";
              const bot = occupant && isMatchBot(occupant.id);
              const status = index < seats ? `Player ${index + 1}` : "Spectator";
              return (
                <li key={id ?? `empty-${originalIndex}`} className="player-seat-slot" data-seat-tile={id ?? ""}
                  style={{ gridColumnStart: index + 1 }}
                  data-selected={index < seats} data-empty={!occupant} data-dragged={!!id && preview?.id === id || undefined}>
                  <div className="player-seat-card">
                      <button type="button" className="player-seat-tile" draggable={editable && !!occupant}
                      aria-label={occupant ? `${status}: ${label}`
                        : `Add bot to seat ${index + 1}`}
                      aria-keyshortcuts={id ? "ArrowLeft ArrowRight" : undefined}
                      onClick={(event) => {
                        if (event.detail > 0 && touch.suppressClick.current) {
                          touch.suppressClick.current = false;
                          return;
                        }
                          if (editable && !id) addBot(index);
                      }}
                        onKeyDown={editable && id ? (event) => {
                        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                        event.preventDefault();
                        const destination = Math.max(0, Math.min(lineup.length - 1, index + (event.key === "ArrowLeft" ? -1 : 1)));
                        changeLineup(insert(lineup, id, destination));
                      } : undefined}
                        onTouchStart={editable && id ? (event) => touch.hold(event, id, index) : undefined}
                      onDragStart={(event) => {
                        const tile = event.currentTarget.closest(".player-seat-card");
                          if (!editable || !id || !tile) return;
                        const bounds = tile.getBoundingClientRect();
                        event.dataTransfer.setDragImage(tile, event.clientX - bounds.left, event.clientY - bounds.top);
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("text/plain", "Move seat");
                        const drag = { id, to: index };
                        dragged.current = drag;
                        requestAnimationFrame(() => {
                          if (dragged.current === drag) setPreview(drag);
                        });
                      }}
                      onDragEnd={finishDrag}>
                      {occupant ? <PlayerAvatar player={occupant} apiRoot={apiRoot} seat={index} className="player-seat-avatar" />
                        : <span className="player-seat-plus" aria-hidden="true">+</span>}
                      <span className="player-seat-name" title={occupant?.name}>{label}</span>
                    </button>
                    {bot && <button className="player-seat-remove" type="button" aria-label={`Remove ${occupant.name}`}
                      onClick={() => changeLineup(lineup.filter((seat) => seat !== id))}>×</button>}
                  </div>
                  <span className="player-seat-status" aria-hidden="true">{occupant && status}</span>
                </li>
              );
            })}
          </ul>
          <ul ref={overlay} className="seat-tile-overlay" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}
