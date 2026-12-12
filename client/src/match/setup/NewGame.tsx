import { PolicyLinks } from "../../PolicyLinks";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { defaultExpansionId, expansions, mapForExpansion } from "../../../../shared/expansions";
import {
  defaultMatchSettings, dryStreakThreshold, matchConfig, maxCardLimit, maxTurnSeconds,
  maxWinningPoints, minTurnSeconds, validMatchSettings, validSeatCount, type MatchSettings,
} from "../../../../shared/match";
import { GameRules } from "./GameRules";
import { MapPicker } from "./MapPicker";
import { SettingsSlider } from "./SettingsSlider";

const sliders = [
  { name: "maxCards", label: "Robber discard limit", min: 1, max: maxCardLimit, unit: "cards" },
  { name: "winningPoints", label: "Points to win", min: 1, max: maxWinningPoints, unit: "points" },
  { name: "turnSeconds", label: "Turn duration", min: minTurnSeconds, max: maxTurnSeconds, unit: "seconds" },
] as const;

const options = [
  { name: "balancedDice", label: "Balanced dice" },
  { name: "friendlyRobber", label: "Friendly Robber" },
] as const;

export function NewGame({ settings, seatCount, seatedPlayers, connected, required, message, start }: {
  settings: MatchSettings;
  seatCount: number;
  seatedPlayers: number;
  connected: boolean;
  required: boolean;
  message?: string;
  start: (settings: MatchSettings, seatCount: number) => boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const wasRequired = useRef(false);
  const [openCount, setOpenCount] = useState(0);
  const [draft, setDraft] = useState<MatchSettings>();
  const [pickedSeatCount, setPickedSeatCount] = useState<number>();
  const current = draft ?? settings;
  const expansionId = current.expansionId ?? defaultExpansionId;
  const expansion = expansions[expansionId];
  const mapId = mapForExpansion(expansionId, current.mapId);
  const minimumSeats = Math.max(matchConfig.seatCount, seatedPlayers);
  const seats = Math.max(pickedSeatCount ?? seatCount, minimumSeats);

  useEffect(() => {
    const element = dialog.current;
    if (required && element && !element.open) element.showModal();
    if (!required && wasRequired.current) element?.close();
    wasRequired.current = required;
  }, [required]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = { ...current, expansionId, mapId };
    if (!connected || !validMatchSettings(next) || !validSeatCount(seats) || seats < seatedPlayers) return;
    if (start(next, seats) && !required) dialog.current?.close();
  }

  return (
    <div className="new-game">
      <button type="button" className="end-turn-button" disabled={!connected} onClick={() => {
        setOpenCount((count) => count + 1);
        setDraft(undefined);
        setPickedSeatCount(undefined);
        dialog.current?.showModal();
      }}>
        New Game
      </button>
      <dialog ref={dialog} className="new-game-dialog" aria-labelledby="new-game-title"
        onCancel={(event) => { if (required) event.preventDefault(); }}>
        <form onSubmit={submit}>
          <header className="new-game-heading">
            <h2 id="new-game-title">New Game</h2>
            <p>{required ? "Choose a map and settings to start the match." : "Start a new board with the same players."}</p>
          </header>
          <SettingsSlider name="seatCount" label="Players" min={minimumSeats} max={matchConfig.maxSeatCount}
            value={seats} unit="players" change={setPickedSeatCount} />
          <GameRules key={openCount} players={seats} portPriority={expansionId === "port-priority"}
            portCityOneToOne={current.portCityOneToOne ?? true}
            changePortCityOneToOne={(enabled) => setDraft({ ...current, portCityOneToOne: enabled })}
            dryStreakRolls={dryStreakThreshold(current)}
            changeDryStreak={(value) => setDraft({ ...current, dryStreakRolls: value })}
            changePortPriority={(enabled) => {
              const nextId = enabled ? "port-priority" : defaultExpansionId;
              setDraft({ ...current, expansionId: nextId, mapId: mapForExpansion(nextId, mapId) });
            }} />
          <MapPicker mapIds={expansion.mapIds} selected={mapId}
            select={(id) => setDraft({ ...current, mapId: id })} />
          <fieldset className="new-game-settings">
            <legend>General settings</legend>
            <div className="new-game-preset-picker">
              <p>Presets fill in the game settings below. You can still edit them.</p>
              <div className="new-game-actions new-game-presets">
                {(expansionId === defaultExpansionId ? expansion.presets
                  : [...expansions[defaultExpansionId].presets, ...expansion.presets]).map(({ label, settings: preset }) => (
                  <button key={label} type="button" onClick={() => setDraft({ ...preset, expansionId, mapId, portCityOneToOne: current.portCityOneToOne })}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {sliders.filter(({ name }) => expansion.settings.includes(name)).map((slider) => (
              <SettingsSlider key={slider.name} {...slider}
                value={current[slider.name] ?? defaultMatchSettings[slider.name]}
                change={(value) => setDraft({ ...current, [slider.name]: value })} />
            ))}
            <div className="new-game-options">
              {options.filter(({ name }) => expansion.settings.includes(name)).map(({ name, label }) => (
                <label key={name} className="new-game-option">
                  <input name={name} type="checkbox" checked={current[name] ?? false}
                    onChange={(event) => setDraft({ ...current, [name]: event.currentTarget.checked })} />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="new-game-actions new-game-footer">
            {!required && <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>}
            <button type="submit" className="end-turn-button" disabled={!connected}>Start new game</button>
          </div>
          <PolicyLinks />
          {required && message && <p role="alert">{message}</p>}
        </form>
      </dialog>
    </div>
  );
}
