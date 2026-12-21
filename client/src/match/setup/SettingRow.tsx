export function SettingRow({ name, label, min, max, value, defaultValue, unit, short, change }: {
  name: string;
  label: string;
  min: number;
  max: number;
  value: number;
  defaultValue: number;
  unit: string;
  short: string;
  change: (value: number) => void;
}) {
  const changed = value !== defaultValue;
  return (
    <div className="setting-row" data-changed={changed || undefined}>
      <label className="setting-row-control">
        <span className="setting-row-label">{label}</span>
        <input name={name} type="range" min={min} max={max} value={value}
          aria-valuetext={`${value} ${unit}`} onChange={(event) => change(event.currentTarget.valueAsNumber)} />
        <span className="setting-row-value" aria-hidden="true">{value}{short && <small> {short}</small>}</span>
      </label>
      <button type="button" className="setting-row-reset" disabled={!changed} onClick={() => change(defaultValue)}
        aria-label={`Reset ${label} to ${defaultValue} ${unit}`} title={`Reset to ${defaultValue}`}>↺</button>
    </div>
  );
}
