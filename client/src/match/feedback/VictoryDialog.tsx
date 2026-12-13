import { PlayerName } from "../../players/PlayerName";
import { PlayerAvatar } from "../../players/PlayerAvatar";
import { useEffect, type CSSProperties, type RefObject } from "react";
import { scoreCategories, type PublicPlayer } from "../../../../shared/match";
import { seatColor } from "../seatColors";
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
    <figure className="victory-dice">
      <figcaption><strong>Dice rolls</strong> <span>{total} recorded</span></figcaption>
      {total > 0 ? <>
        <div className="victory-dice-legend"><span>Actual</span><span>Expected with two dice</span></div>
        <ol className="victory-dice-bars" aria-label="Actual and expected rolls by dice total">
          {bars.map(({ number, actual, expected }) => (
            <li key={number} title={`${number} · ${actual} actual, ${expected.toFixed(1)} expected`}
              aria-label={`${number}, ${actual} actual, ${expected.toFixed(1)} expected`}>
              <div className="victory-dice-column" aria-hidden="true">
                <span className="victory-dice-expected" style={{ height: `${100 * expected / peak}%` }} />
                <span className="victory-dice-actual" style={{ height: `${100 * actual / peak}%` }} />
              </div>
              <span aria-hidden="true">{number}</span>
            </li>
          ))}
        </ol>
      </> : <small>No dice rolls recorded.</small>}
      {total < lastRolledTurn && <small>Earlier rolls from this match are unavailable.</small>}
    </figure>
  );
}

export function VictoryDialog({ winnerId, players, rollCounts = {}, lastRolledTurn, apiRoot, dialog }: {
  winnerId: string; players: PublicPlayer[]; rollCounts?: Record<number, number>; lastRolledTurn: number;
  dialog: RefObject<HTMLDialogElement>;
  apiRoot: string;
}) {
  const winnerSeat = players.findIndex(({ id }) => id === winnerId);
  const winner = players[winnerSeat];

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, [dialog, winnerId]);

  return (
    <dialog ref={dialog} className="victory-dialog" aria-labelledby="victory-title">
      <div className="victory-confetti" aria-hidden="true">
        {confetti.map((style, index) => <span key={index} style={style} />)}
      </div>
      {winner && <PlayerAvatar player={winner} apiRoot={apiRoot} seat={winnerSeat} className="victory-avatar" />}
      <h2 id="victory-title"><PlayerName name={winner?.name ?? "Player"} seat={winnerSeat} /> wins!</h2>
      <div className="victory-table-scroll" role="region" aria-label="Final scores" tabIndex={0}>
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
            {scoreCategories.map(([category, label]) => (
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
      <DiceHistory counts={rollCounts} lastRolledTurn={lastRolledTurn} />
      <button type="button" className="end-turn-button" onClick={() => dialog.current?.close()}>View board</button>
    </dialog>
  );
}
