import type { DiceRoll } from "../../../../shared/match";

const faces = [[4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];

export function DryStreakCounter({ count, limit }: { count: number; limit: number }) {
  return <span className="dry-streak-counter" title="Production rolls without receiving a resource">
    Dry streak <strong>{count}/{limit}</strong>
  </span>;
}

export function DiceDisplay({ roll, pending, active, rollNow }: {
  roll?: DiceRoll | null;
  pending: boolean;
  active: boolean;
  rollNow?: () => void;
}) {
  const dice = (pending ? [0, 0] : roll?.dice ?? [5, 3]).map((die, index) => (
    <span className="die" key={index} aria-hidden="true" data-unrolled={die === 0 || undefined}>
      {faces[die - 1]?.map((pip) => (
        <span key={pip} style={{ gridRow: 1 + Math.floor(pip / 3), gridColumn: 1 + pip % 3 }} />
      ))}
    </span>
  ));
  return (
    <div className="dice-display" data-active={active || undefined} data-rolled={!pending || undefined}>
      {pending && rollNow
        ? <button className="turn-roll turn-roll--clickable" type="button" onClick={rollNow} aria-label="Roll dice">{dice}</button>
        : <div className="turn-roll" role={roll || pending ? "status" : undefined}
          aria-label={pending ? "Waiting for dice roll" : roll ? `Dice: ${roll.dice.join(" and ")}` : undefined}>{dice}</div>}
    </div>
  );
}
