import { PlayerName } from "../../players/PlayerName";
import { PlayerAvatar } from "../../players/PlayerAvatar";
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";
import { scoreCategories, type MatchStatistics, type PublicPlayer } from "../../../../shared/match";
import { seatColor } from "../seatColors";
import { VictoryStatistics } from "./VictoryStatistics";
import { formatDuration } from "./formatDuration";
import { ScoreboardTooltip } from "../../players/scoreboard/ScoreboardTooltip";
import "./victory-dialog.css";

const confettiColors = ["#f4d781", "#ed4738", "#3276ef", "#80d9a4", "#bc8ae7"];
const confetti = Array.from({ length: 44 }, (_, index) => ({
  "--confetti-x": `${(index * 37) % 100}%`,
  "--confetti-drift": `${(index * 59) % 160 - 80}px`,
  "--confetti-delay": `${(index % 10) * 47}ms`,
  "--confetti-duration": `${1.28 + (index % 7) * 0.11}s`,
  "--confetti-color": confettiColors[index % confettiColors.length],
}) as CSSProperties);

function DiceHistory({ counts, lastRolledTurn }: { counts: Record<number, number>; lastRolledTurn: number }) {
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const bars = Array.from({ length: 11 }, (_, index) => index + 2).map((number) => ({
    number, actual: counts[number] ?? 0, expected: total * (6 - Math.abs(number - 7)) / 36,
  }));
  const peak = Math.max(1, ...bars.map(({ actual, expected }) => Math.max(actual, expected)));
  return (
    <figure className="victory-dice" aria-labelledby="victory-rolls">
      <figcaption>{total} recorded</figcaption>
      {total > 0 ? <>
        <div className="victory-dice-legend"><span>Actual</span><span>Expected with two dice</span></div>
        <div className="victory-horizontal-scroll" role="region" aria-label="Dice roll chart" tabIndex={0}>
          <ol className="victory-dice-bars" aria-label="Actual and expected rolls by dice total">
            {bars.map(({ number, actual, expected }) => (
              <li key={number} tabIndex={0}
                aria-label={`${number}, ${actual} actual, ${expected.toFixed(1)} expected`}>
                <div className="victory-dice-column" aria-hidden="true">
                  <span className="victory-dice-expected" style={{ height: `${100 * expected / peak}%` }} />
                  <span className="victory-dice-actual" style={{ height: `${100 * actual / peak}%` }} />
                </div>
                <span aria-hidden="true">{number}</span>
                <ScoreboardTooltip>
                  <strong>Rolled {number}</strong>
                  <span>{actual} actual · {expected.toFixed(1)} expected</span>
                </ScoreboardTooltip>
              </li>
            ))}
          </ol>
        </div>
      </> : <small>No dice rolls recorded.</small>}
      {total < lastRolledTurn && <small>Earlier rolls from this match are unavailable.</small>}
    </figure>
  );
}

export function VictoryDialog({ winnerId, players, statistics, rollCounts = {}, lastRolledTurn, apiRoot, dialog, openNewGame }: {
  winnerId: string; players: PublicPlayer[]; statistics?: MatchStatistics; rollCounts?: Record<number, number>; lastRolledTurn: number;
  dialog: RefObject<HTMLDialogElement>;
  apiRoot: string;
  openNewGame: () => void;
}) {
  const winnerSeat = players.findIndex(({ id }) => id === winnerId);
  const winner = players[winnerSeat];
  const matchDuration = statistics?.startedAt !== undefined && statistics.finishedAt !== undefined
    ? statistics.finishedAt - statistics.startedAt : undefined;

  const [open, setOpen] = useState(true);
  const viewBoard = useRef<HTMLButtonElement>(null);
  // Where View board sat when the screen closed, so the reopen button appears in exactly that spot.
  const [boardButtonSpot, setBoardButtonSpot] = useState<CSSProperties>();

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    setOpen(true);
  }, [dialog, winnerId]);

  // Keep the victory screen and its View board button above the player's hand.
  useEffect(() => {
    const root = document.documentElement;
    const hand = document.querySelector<HTMLElement>(".match-footer");
    if (!hand) return;
    const measure = () => root.style.setProperty("--victory-hand-space",
      `${Math.max(0, window.innerHeight - hand.getBoundingClientRect().top)}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(hand);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      root.style.removeProperty("--victory-hand-space");
    };
  }, []);

  // Read while the dialog is still showing; once closed it has no layout.
  const rememberBoardButtonSpot = () => {
    const spot = viewBoard.current?.getBoundingClientRect();
    if (spot?.width) setBoardButtonSpot({
      insetInlineStart: spot.left + spot.width / 2, insetBlockStart: spot.top, insetBlockEnd: "auto",
    });
  };

  const close = () => {
    rememberBoardButtonSpot();
    dialog.current?.close();
  };

  const reopen = () => {
    dialog.current?.showModal();
    setOpen(true);
  };

  return (<>
    <dialog ref={dialog} className="victory-dialog" aria-labelledby="victory-title" onCancel={rememberBoardButtonSpot}
      onClose={() => setOpen(false)}>
      <div className="victory-confetti" aria-hidden="true">
        {confetti.map((style, index) => <span key={index} style={style} />)}
      </div>
      <header className="victory-header">
        {winner && <PlayerAvatar player={winner} apiRoot={apiRoot} seat={winnerSeat} className="victory-avatar" />}
        <div className="victory-heading">
          <h2 id="victory-title"><PlayerName name={winner?.name ?? "Player"} seat={winnerSeat} /> wins!</h2>
          {matchDuration !== undefined && <p className="victory-duration">Match lasted {formatDuration(matchDuration)}</p>}
        </div>
      </header>
      <nav className="victory-section-menu" aria-label="Victory sections">
        {[
          ["victory-points", "Points"],
          ["victory-rolls", "Dice rolls"],
          ["victory-statistics", "Player statistics"],
        ].map(([id, label]) => (
          <a key={id} href={`#${id}`} onClick={(event) => {
            const heading = dialog.current?.querySelector<HTMLHeadingElement>(`#${id}`);
            if (!heading) return;
            event.preventDefault();
            heading.focus({ preventScroll: true });
            heading.scrollIntoView({ block: "start", inline: "nearest" });
          }}>{label}</a>
        ))}
      </nav>
      <div className="victory-results" role="region" aria-label="Match results" tabIndex={0}
        style={{ "--victory-player-count": players.length } as CSSProperties}>
        <section className="victory-section" aria-labelledby="victory-points">
          <h3 className="victory-section-title" id="victory-points" tabIndex={-1}>Points</h3>
          <div className="victory-horizontal-scroll" role="region" aria-label="Points table" tabIndex={0}>
            <table className="victory-table" aria-label="Final score breakdown">
              <thead>
                <tr>
                  <th scope="col">Points from</th>
                  {players.map(({ id, name }, index) => (
                    <th key={id} scope="col" style={{ "--winner-seat-color": seatColor(index) } as CSSProperties}>
                      <span className="victory-seat" aria-hidden="true" /><PlayerName name={name} seat={index} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {scoreCategories.filter(([category]) => players.some(({ finalScore }) => finalScore?.[category] !== undefined))
                  .map(([category, label]) => (
                  <tr key={category}>
                    <th scope="row">{label}</th>
                    {players.map(({ id, finalScore }) => <td key={id}>{finalScore?.[category] ?? "–"}</td>)}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Total</th>
                  {players.map(({ id, points }) => <td key={id} data-winner={id === winnerId || undefined}>{points}</td>)}
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
        <section className="victory-section" aria-labelledby="victory-rolls">
          <h3 className="victory-section-title" id="victory-rolls" tabIndex={-1}>Dice rolls</h3>
          <DiceHistory counts={rollCounts} lastRolledTurn={lastRolledTurn} />
        </section>
        <section className="victory-section" aria-labelledby="victory-statistics">
          <h3 className="victory-section-title" id="victory-statistics" tabIndex={-1}>Player statistics</h3>
          <VictoryStatistics statistics={statistics} players={players} />
        </section>
      </div>
      <footer className="victory-actions">
        <button ref={viewBoard} type="button" className="end-turn-button victory-view-board"
          onClick={close}>View board</button>
        <button type="button" className="end-turn-button victory-new-game" onClick={() => {
          close();
          openNewGame();
        }}>New Game</button>
      </footer>
    </dialog>
    {!open && createPortal(
      <button type="button" className="end-turn-button victory-board-toggle" style={boardButtonSpot} onClick={reopen}>
        Victory screen
      </button>,
      document.body,
    )}
  </>);
}
