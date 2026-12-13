import type { DiceRoll } from "../../../../shared/match";

const faces = [[4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];

export function DiceDisplay({ roll, pending, rollNow, dryStreak }: {
  roll?: DiceRoll | null;
  pending: boolean;
  rollNow?: () => void;
  dryStreak?: { count: number; limit: number };
}) {
  if (!roll) return null;
  const dice = roll.dice.map((die, index) => (
    <span className="die" key={index} aria-hidden="true">
      {faces[die - 1].map((pip) => (
        <span key={pip} style={{ gridRow: 1 + Math.floor(pip / 3), gridColumn: 1 + pip % 3 }} />
      ))}
    </span>
  ));
  return (
    <div className="dice-display">
      {pending && rollNow
        ? <button className="turn-roll turn-roll--clickable" type="button" onClick={rollNow} aria-label="Roll dice">{dice}</button>
        : <div className="turn-roll" role="status" aria-label={`Dice: ${roll.dice.join(" and ")}`}>{dice}</div>}
      {dryStreak && (
        <span className="dry-streak-counter" title="Production rolls without receiving a resource">
          Dry streak <strong>{dryStreak.count}/{dryStreak.limit}</strong>
        </span>
      )}
    </div>
  );
}
