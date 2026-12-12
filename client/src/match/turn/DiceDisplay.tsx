import type { DiceRoll } from "../../../../shared/match";

const faces = [[4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];

export function DiceDisplay({ roll, pending, rollNow }: {
  roll?: DiceRoll | null;
  pending: boolean;
  rollNow?: () => void;
}) {
  if (!roll) return null;
  const dice = roll.dice.map((die, index) => (
    <span className="die" key={index} aria-hidden="true">
      {faces[die - 1].map((pip) => (
        <span key={pip} style={{ gridRow: 1 + Math.floor(pip / 3), gridColumn: 1 + pip % 3 }} />
      ))}
    </span>
  ));
  if (pending && rollNow) {
    return <button className="turn-roll turn-roll--clickable" type="button" onClick={rollNow} aria-label="Roll dice">{dice}</button>;
  }

  return (
    <div className="turn-roll" role="status" aria-label={`Dice: ${roll.dice.join(" and ")}`}>
      {dice}
    </div>
  );
}
