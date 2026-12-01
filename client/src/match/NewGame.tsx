import { useRef, useState, type FormEvent } from "react";
import { MapPicker } from "./MapPicker";
import {
  defaultMatchSettings, dryStreakThreshold, duelMatchSettings, maxCardLimit, maxDryStreakRolls, maxTurnSeconds,
  maxWinningPoints, minTurnSeconds, validMatchSettings, type MatchSettings,
} from "../../../shared/match";

export function NewGame({ settings, connected, start }: {
  settings: MatchSettings;
  connected: boolean;
  start: (settings: MatchSettings) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [preset, setPreset] = useState<MatchSettings>();
  const [mapId, setMapId] = useState<string>();
  const initial = preset ?? settings;
  const turnSeconds = initial.turnSeconds ?? defaultMatchSettings.turnSeconds;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = {
      maxCards: Number(form.get("maxCards")),
      winningPoints: Number(form.get("winningPoints")),
      turnSeconds: Number(form.get("turnSeconds")),
      balancedDice: form.has("balancedDice"),
      friendlyRobber: form.has("friendlyRobber"),
      dryStreakRolls: Number(form.get("dryStreakRolls")),
      mapId: String(form.get("map") ?? "") || undefined,
    };
    if (!connected || !validMatchSettings(next)) return;
    start(next);
    dialog.current?.close();
  }

  return (
    <div className="new-game">
      <button type="button" className="end-turn-button" disabled={!connected} onClick={() => {
        setPreset(undefined);
        setMapId(settings.mapId);
        dialog.current?.showModal();
      }}>
        New Game
      </button>
      <dialog ref={dialog} className="new-game-dialog" aria-labelledby="new-game-title">
        <form key={JSON.stringify(initial)} onSubmit={submit}>
          <header className="new-game-heading">
            <h2 id="new-game-title">New Game</h2>
            <p>Start a new board with the same players.</p>
          </header>
          <MapPicker selected={mapId} select={setMapId} />
          <div className="new-game-actions new-game-presets">
            <button type="button" onClick={() => setPreset(defaultMatchSettings)}>Standard settings</button>
            <button type="button" onClick={() => setPreset(duelMatchSettings)}>1v1 preset</button>
          </div>
          <div className="new-game-settings">
            <SettingsSlider name="maxCards" label="Robber discard limit" min={1} max={maxCardLimit} initial={initial.maxCards} unit="cards" />
            <SettingsSlider name="winningPoints" label="Points to win" min={1} max={maxWinningPoints} initial={initial.winningPoints} unit="points" />
            <SettingsSlider name="turnSeconds" label="Turn duration" min={minTurnSeconds} max={maxTurnSeconds} initial={turnSeconds} unit="seconds" />
            <SettingsSlider name="dryStreakRolls" label="Dry-Streak Bonus" min={0} max={maxDryStreakRolls}
              initial={dryStreakThreshold(initial)} unit="rolls" offAtZero />
            <div className="new-game-options">
              <label className="new-game-option"><input name="balancedDice" type="checkbox" defaultChecked={initial.balancedDice} /> Balanced dice</label>
              <label className="new-game-option"><input name="friendlyRobber" type="checkbox" defaultChecked={initial.friendlyRobber} /> Friendly Robber</label>
            </div>
          </div>
          <div className="new-game-actions new-game-footer">
            <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
            <button type="submit" className="end-turn-button" disabled={!connected}>Start new game</button>
          </div>
        </form>
      </dialog>
    </div>
  );
}

function SettingsSlider({ name, label, min, max, initial, unit, offAtZero }: {
  name: string;
  label: string;
  min: number;
  max: number;
  initial: number;
  unit: string;
  offAtZero?: boolean;
}) {
  const [value, setValue] = useState(initial);
  const display = offAtZero && value === 0 ? "Off" : `${value} ${unit}`;

  return (
    <label>
      <span className="new-game-slider-heading">
        {label}
        <span aria-hidden="true">{display}</span>
      </span>
      <input name={name} type="range" min={min} max={max} value={value}
        aria-valuetext={display} onChange={(event) => setValue(event.currentTarget.valueAsNumber)} />
    </label>
  );
}
