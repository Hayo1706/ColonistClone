export function SettingsSlider({ name, label, min, max, value, unit, change }: {
  name: string;
  label: string;
  min: number;
  max: number;
  value: number;
  unit: string;
  change: (value: number) => void;
}) {
  const display = `${value} ${unit}`;

  return (
    <label>
      <span className="new-game-slider-heading">
        {label}
        <span aria-hidden="true">{display}</span>
      </span>
      <input name={name} type="range" min={min} max={max} value={value}
        aria-valuetext={display} onChange={(event) => change(event.currentTarget.valueAsNumber)} />
    </label>
  );
}
