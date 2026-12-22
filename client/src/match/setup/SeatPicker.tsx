import { useEffect, useRef, useState } from "react";
import {
  botForDraftSlot, defaultBotDifficulty, harderBotDifficulty, isMatchBot, matchConfig, type BotDifficulty, type MatchPlayer,
} from "../../../../shared/match";
import { PlayerAvatar } from "../../players/PlayerAvatar";
import { useSeatTileMotion } from "./useSeatTileMotion";
import { useSeatTouchDrag } from "./useSeatTouchDrag";
import { scrollSeatRow } from "./seatDragScrolling";

const difficultyLabels: Record<BotDifficulty, string> = { easy: "Easy", normal: "Normal", hard: "Hard" };

type SeatDrag = { id: string; to: number };

function insert<T>(lineup: T[], id: T, to: number) {
  const from = lineup.indexOf(id);
  if (from < 0 || from === to) return lineup;
  const next = [...lineup];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

function SpectateIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function SeatPicker({ players, hostId, readyIds, viewerId, apiRoot, editable, changeLineup, changeDifficulty, setReady, spectate }: {
  players: readonly MatchPlayer[];
  hostId?: string;
  readyIds: readonly string[];
  viewerId?: string;
  apiRoot: string;
  editable: boolean;
  changeLineup: (lineup: string[]) => void;
  changeDifficulty: (botId: string, difficulty: BotDifficulty) => void;
  setReady: (ready: boolean) => void;
  spectate: (playerId: string) => void;
}) {
  const lineup: (string | null)[] = Array.from({ length: matchConfig.maxSeatCount }, (_, index) => players[index]?.id ?? null);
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
      if (commit && dragged.current) moveSeat(dragged.current.id, dragged.current.to);
      finishDrag();
    },
  });

  function moveSeat(id: string, to: number) {
    changeLineup(insert(lineup, id, to).filter((seat) => seat !== null));
  }

  function addBot() {
    const bot = Array.from({ length: matchConfig.maxSeatCount }, (_, seat) => botForDraftSlot(`bot:${seat + 1}`))
      .find((candidate) => candidate && !players.some(({ id, name }) => id === candidate.id || name === candidate.name));
    if (bot) changeLineup([...players.map(({ id }) => id), bot.id]);
  }

  function finishDrag() {
    stopMouseScroll();
    dragged.current = undefined;
    setPreview(undefined);
  }

  return (
    <div ref={scroller} className="seat-picker-scroll">
      <div className="seat-picker">
        <div className="seat-tile-row">
          <ul ref={track} className="player-seat-track" aria-label="Players"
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
              moveSeat(drag.id, drag.to);
              finishDrag();
            }}>
            {lineup.map((id, originalIndex) => {
              const index = visualOrder.indexOf(originalIndex);
              const occupant = id ? people.get(id) : undefined;
              const you = !!occupant && occupant.id === viewerId;
              const label = occupant ? you ? "You" : occupant.name : editable ? "Add bot" : "Empty";
              const bot = occupant && isMatchBot(occupant.id);
              const host = !!occupant && occupant.id === hostId;
              const ready = !!occupant && readyIds.includes(occupant.id);
              const difficulty = occupant?.difficulty ?? defaultBotDifficulty;
              const status = host ? "Host" : ready ? "Ready" : "Not ready";
              return (
                <li key={id ?? `empty-${originalIndex}`} className="player-seat-slot" data-seat-tile={id ?? ""}
                  style={{ gridColumnStart: index + 1 }}
                  data-ready={ready || undefined} data-empty={!occupant} data-dragged={!!id && preview?.id === id || undefined}>
                  <div className="player-seat-card">
                      <button type="button" className="player-seat-tile" draggable={editable && !!occupant}
                      aria-label={occupant ? `Seat ${index + 1}: ${label}` : "Add bot"} disabled={!occupant && !editable}
                      aria-keyshortcuts={id ? "ArrowLeft ArrowRight" : undefined}
                      onClick={(event) => {
                        if (event.detail > 0 && touch.suppressClick.current) {
                          touch.suppressClick.current = false;
                          return;
                        }
                          if (editable && !id) addBot();
                      }}
                        onKeyDown={editable && id ? (event) => {
                        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                        event.preventDefault();
                        const destination = Math.max(0, Math.min(lineup.length - 1, index + (event.key === "ArrowLeft" ? -1 : 1)));
                        moveSeat(id, destination);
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
                    {editable && bot && <button className="player-seat-corner" type="button"
                      aria-label={`Remove ${occupant.name}`} title="Remove bot"
                      onClick={() => changeLineup(players.map((player) => player.id).filter((seat) => seat !== id))}>×</button>}
                    {editable && occupant && !bot && (you || viewerId === hostId) && <button className="player-seat-corner" type="button"
                      aria-label={you ? "Become a spectator" : `Make ${occupant.name} a spectator`}
                      title={you ? "Become a spectator" : "Make spectator"}
                      onClick={() => spectate(occupant.id)}><SpectateIcon /></button>}
                  </div>
                  {bot && editable ? <button type="button" className="player-seat-action" data-difficulty={difficulty}
                    aria-label={`${occupant.name} difficulty: ${difficultyLabels[difficulty]}`} title="Change bot difficulty"
                    onClick={() => changeDifficulty(occupant.id, harderBotDifficulty(difficulty))}>{difficultyLabels[difficulty]}</button>
                    : you && !host && editable ? <button type="button" className="player-seat-action" aria-pressed={ready}
                      onClick={() => setReady(!ready)}>{ready ? "Ready ✓" : "Ready?"}</button>
                    : <span className="player-seat-status">{bot ? difficultyLabels[difficulty] : occupant && status}</span>}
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
