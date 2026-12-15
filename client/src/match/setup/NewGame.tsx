import { PolicyLinks } from "../../PolicyLinks";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { defaultExpansionId, expansions, mapForExpansion } from "../../../../shared/expansions";
import {
  botForDraftSlot, defaultMatchSettings, draftBotCount, dryStreakThreshold, isMatchBot, matchConfig, matchSettingsBounds, portCityOneToOneEnabled, validMatchSettings, validSeatCount,
  type GameSetupChange, type GameSetupDraft, type MatchPlayer, type MatchSettings,
} from "../../../../shared/match";
import { SeatPicker } from "./SeatPicker";
import { GameRules } from "./GameRules";
import { MapPicker } from "./MapPicker";
import { SettingsSlider } from "./SettingsSlider";

const sliders = [
  { name: "maxCards", label: "Robber discard limit", ...matchSettingsBounds.maxCards, unit: "cards" },
  { name: "winningPoints", label: "Points to win", ...matchSettingsBounds.winningPoints, unit: "points" },
  { name: "turnSeconds", label: "Turn duration", ...matchSettingsBounds.turnSeconds, unit: "seconds" },
] as const;

const options = [
  { name: "balancedDice", label: "Balanced dice" },
  { name: "friendlyRobber", label: "Friendly Robber" },
] as const;

function seatLineup(players: readonly MatchPlayer[], seatedPlayers: readonly MatchPlayer[], draft?: (string | null)[]) {
  const available = new Set([...players, ...seatedPlayers.filter(({ id }) => isMatchBot(id))].map(({ id }) => id));
  const retained = (draft ?? seatedPlayers.map(({ id }) => id))
    .filter((id) => id === null || available.has(id) || botForDraftSlot(id));
  const slots = Array.from({ length: matchConfig.maxSeatCount }, (_, index) => retained[index] ?? null);
  const newcomers = players.filter(({ id }) => !slots.includes(id));
  return slots.map((id) => id ?? newcomers.shift()?.id ?? null);
}

export function NewGame({ settings, players, seatedPlayers, viewerId, apiRoot, connected, required, gameStartRevision, message,
  draft, readOnly, resetRequired, change, start }: {
  settings: MatchSettings;
  players: readonly MatchPlayer[];
  seatedPlayers: readonly MatchPlayer[];
  viewerId?: string;
  apiRoot: string;
  connected: boolean;
  required: boolean;
  gameStartRevision?: number;
  message?: string;
  draft?: GameSetupDraft;
  readOnly: boolean;
  resetRequired: boolean;
  change: (change: GameSetupChange) => boolean;
  start: (settings: MatchSettings, seatCount: number, seatPlayerIds: string[], lineup: (string | null)[], confirmReset?: true) => boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const confirmation = useRef<HTMLDialogElement>(null);
  const wasRequired = useRef(false);
  const previousGame = useRef(gameStartRevision);
  const [openCount, setOpenCount] = useState(0);
  const [pendingLineup, setPendingLineup] = useState<{
    slots: (string | null)[];
    revision: number | undefined;
    gameRevision: number | undefined;
    message: string | undefined;
  }>();
  const current = draft?.settings ?? settings;
  const expansionId = current.expansionId ?? defaultExpansionId;
  const expansion = expansions[expansionId];
  const mapId = mapForExpansion(expansionId, current.mapId);
  const awaitingLineup = pendingLineup && connected && !readOnly && pendingLineup.revision === draft?.revision &&
    pendingLineup.gameRevision === gameStartRevision && pendingLineup.message === message;
  const confirmedLineup = seatLineup(players, seatedPlayers, draft?.seatLineup);
  const slots = awaitingLineup ? seatLineup(players, seatedPlayers, pendingLineup.slots) : confirmedLineup;
  const occupied = slots.filter((id) => id !== null);
  const botCountChanged = awaitingLineup && draftBotCount(slots) !== draftBotCount(confirmedLineup);
  const manualSeats = botCountChanged ? undefined : draft?.seatCount;
  const seats = manualSeats ?? Math.max(matchConfig.minSeatCount, occupied.length);
  const lineup = manualSeats === undefined ? [...occupied, ...slots.filter((id) => id === null)] : slots;
  const bots = seatedPlayers.filter(({ id }) => isMatchBot(id));
  const selectedLineup = lineup.slice(0, seats);
  const hasPlayer = selectedLineup.some((id) => players.some((player) => player.id === id));
  const filled = selectedLineup.every((id) => id !== null);
  const editable = connected && !readOnly;
  const canStart = editable && !awaitingLineup && hasPlayer && filled;

  useEffect(() => {
    if (!pendingLineup) return;
    if (!awaitingLineup) {
      setPendingLineup(undefined);
      return;
    }
    const timer = setTimeout(() => setPendingLineup(undefined), 5000);
    return () => clearTimeout(timer);
  }, [awaitingLineup, pendingLineup]);

  function changeLineup(slots: (string | null)[]) {
    if (change({ seatLineup: slots })) {
      setPendingLineup({ slots, revision: draft?.revision, gameRevision: gameStartRevision, message });
    }
  }

  useEffect(() => {
    const element = dialog.current;
    if (required && !readOnly && element && !element.open) element.showModal();
    if (!required && (wasRequired.current || previousGame.current !== gameStartRevision)) {
      confirmation.current?.close();
      element?.close();
    }
    if (readOnly) confirmation.current?.close();
    wasRequired.current = required && !readOnly;
    previousGame.current = gameStartRevision;
  }, [required, gameStartRevision, readOnly]);

  function startGame(confirmReset?: true) {
    const next = { ...current, expansionId, mapId };
    if (!canStart || !validMatchSettings(next) || !validSeatCount(seats)) return;
    start(next, seats, players.slice(0, seats).map(({ id }) => id), lineup, confirmReset);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canStart) return;
    if (resetRequired) confirmation.current?.showModal();
    else startGame();
  }

  function changeSettings(settings: Partial<MatchSettings>) {
    if (editable) change({ settings });
  }

  const gameActions = (
    <>
      {(!required || readOnly) && <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>}
      <button type="submit" className="end-turn-button new-game-start" disabled={!canStart}>Start Game</button>
    </>
  );

  return (
    <div className="new-game">
      <button type="button" className="match-settings-trigger game-settings-trigger"
        aria-haspopup="dialog" disabled={!connected} onClick={() => {
        setOpenCount((count) => count + 1);
        dialog.current?.showModal();
      }}>
        Game Settings
      </button>
      <dialog ref={dialog} className="new-game-dialog" aria-labelledby="new-game-title"
        onCancel={(event) => { if (required && !readOnly) event.preventDefault(); }}>
        <form onSubmit={submit}>
          <header className="new-game-heading">
            <div>
              <h2 id="new-game-title">New Game</h2>
              {readOnly && <p>Spectating</p>}
            </div>
            <div className="new-game-actions new-game-heading-actions">{gameActions}</div>
          </header>
          <fieldset className="new-game-fields" disabled={!editable}>
            <fieldset className="new-game-settings">
              <legend>Players</legend>
              <SeatPicker key={openCount} players={[...players, ...bots]} lineup={lineup} seats={seats} apiRoot={apiRoot}
                viewerId={viewerId}
                editable={editable} changeSeats={(seatCount) => change({ seatCount })}
                changeLineup={changeLineup} />
              <p className="seat-picker-help">All players should be connected.{editable && " Drag to reorder."}</p>
              {!hasPlayer && <p>Include a connected player in the selected seats.</p>}
            </fieldset>
            <MapPicker mapIds={expansion.mapIds} selected={mapId}
              select={(id) => changeSettings({ mapId: id })} />
            <GameRules key={openCount} players={seats} portPriority={expansionId === "port-priority"}
              cheats={draft?.previewCheats ?? false} knights={draft?.previewKnights ?? false}
              assignment={draft?.previewAssignment ?? "random"} changePreview={change}
              portCityOneToOne={portCityOneToOneEnabled(current)}
              changePortCityOneToOne={(enabled) => changeSettings({ portCityOneToOne: enabled })}
              dryStreakRolls={dryStreakThreshold(current)}
              changeDryStreak={(value) => changeSettings({ dryStreakRolls: value })}
              changePortPriority={(enabled) => {
                const nextId = enabled ? "port-priority" : defaultExpansionId;
                changeSettings({ expansionId: nextId, mapId: mapForExpansion(nextId, mapId) });
              }} />
            <fieldset className="new-game-settings">
              <legend>General settings</legend>
              <div className="new-game-preset-picker">
                <p>Presets fill in the game settings below. You can still edit them.</p>
                <div className="new-game-actions new-game-presets">
                  {(expansionId === defaultExpansionId ? expansion.presets
                    : [...expansions[defaultExpansionId].presets, ...expansion.presets]).map(({ label, settings: preset }) => (
                    <button key={label} type="button" onClick={() => changeSettings({ dryStreakRolls: dryStreakThreshold(preset), ...preset })}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {sliders.filter(({ name }) => expansion.settings.includes(name)).map((slider) => (
                <SettingsSlider key={slider.name} {...slider}
                  value={current[slider.name] ?? defaultMatchSettings[slider.name]}
                  change={(value) => changeSettings({ [slider.name]: value })} />
              ))}
              <div className="new-game-options">
                {options.filter(({ name }) => expansion.settings.includes(name)).map(({ name, label }) => (
                  <label key={name} className="new-game-option">
                    <input name={name} type="checkbox" checked={current[name] ?? false}
                      onChange={(event) => changeSettings({ [name]: event.currentTarget.checked })} />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
          </fieldset>
          <div className="new-game-actions new-game-footer">{gameActions}</div>
          <PolicyLinks />
          {message && <p role="alert">{message}</p>}
        </form>
      </dialog>
      <dialog ref={confirmation} className="new-game-dialog new-game-confirmation"
        aria-labelledby="new-game-confirmation-title" aria-describedby="new-game-confirmation-description">
        <h2 id="new-game-confirmation-title">Are you sure?</h2>
        <p id="new-game-confirmation-description">The game will be reset.</p>
        <div className="new-game-actions new-game-footer">
          <button type="button" autoFocus onClick={() => confirmation.current?.close()}>Cancel</button>
          <button type="button" className="end-turn-button" disabled={!canStart} onClick={() => {
            confirmation.current?.close();
            startGame(true);
          }}>Reset game</button>
        </div>
      </dialog>
    </div>
  );
}
