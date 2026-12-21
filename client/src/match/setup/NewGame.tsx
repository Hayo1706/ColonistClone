import { cheatIds } from "../../../../shared/cheats";
import { PolicyLinks } from "../../PolicyLinks";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { defaultExpansionId, expansions, mapForExpansion, validExpansionId } from "../../../../shared/expansions";
import {
  botForDraftSlot, draftBotCount, dryStreakThreshold, isMatchBot, matchConfig, portCityOneToOneEnabled, validMatchSettings, validSeatCount,
  type GameSetupChange, type GameSetupDraft, type MatchPlayer, type MatchSettings,
} from "../../../../shared/match";
import { SeatPicker } from "./SeatPicker";
import { GameRules } from "./GameRules";
import { MapPicker } from "./MapPicker";
import { useReorderMotion } from "./useReorderMotion";
import { mapName } from "./mapChoices";
import { SettingRow } from "./SettingRow";
import { SetupSummary, type SummaryChip } from "./SetupSummary";
import {
  awardSliders, changedExtraSettings, gameOptions, gameSliders, matchingPresetId, minEnabledCheats, orderForPlayerCount, pieceSliders, setupPresets, sliderValue,
} from "./setupSettings";
import "./newGame.css";
import { TutorialBook } from "../tutorial/TutorialBook";
import { readLocalPreference, writeLocalPreference } from "../../localPreferences";

const gameSettingsKey = "colonist-game-settings";

function savedGameSettings() {
  const saved = readLocalPreference(gameSettingsKey);
  if (validMatchSettings(saved) && (saved.expansionId === undefined || validExpansionId(saved.expansionId))) return saved;
}

const sectionIds = {
  players: "new-game-players",
  presets: "new-game-presets",
  map: "new-game-map",
  additions: "new-game-additions",
  rules: "new-game-rules",
} as const;

function seatLineup(players: readonly MatchPlayer[], seatedPlayers: readonly MatchPlayer[], draft?: (string | null)[]) {
  const available = new Set([...players, ...seatedPlayers.filter(({ id }) => isMatchBot(id))].map(({ id }) => id));
  const retained = (draft ?? seatedPlayers.map(({ id }) => id))
    .filter((id) => id === null || available.has(id) || botForDraftSlot(id));
  const slots = Array.from({ length: matchConfig.maxSeatCount }, (_, index) => retained[index] ?? null);
  const newcomers = players.filter(({ id }) => !slots.includes(id));
  return slots.map((id) => id ?? newcomers.shift()?.id ?? null);
}

export function NewGame({ settings, players, seatedPlayers, viewerId, apiRoot, connected, required, gameStartRevision, message,
  draft, readOnly, resetRequired, change, start, triggerRef }: {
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
  triggerRef?: RefObject<HTMLButtonElement>;
  change: (change: GameSetupChange) => boolean;
  start: (settings: MatchSettings, seatCount: number, seatPlayerIds: string[], lineup: (string | null)[], confirmReset?: true) => boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const confirmation = useRef<HTMLDialogElement>(null);
  const presetGrid = useReorderMotion();
  const wasRequired = useRef(false);
  const previousGame = useRef(gameStartRevision);
  const [openCount, setOpenCount] = useState(0);
  const [preferredSettings, setPreferredSettings] = useState(savedGameSettings);
  const [presetSelection, setPresetSelection] = useState<{
    id: string;
    gameStartRevision: number | undefined;
    expectedDraftRevision: number;
  }>();
  const [pendingLineup, setPendingLineup] = useState<{
    slots: (string | null)[];
    revision: number | undefined;
    gameRevision: number | undefined;
    message: string | undefined;
  }>();
  const draftRevision = draft?.revision ?? 0;
  const activePreset = presetSelection && presetSelection.gameStartRevision === gameStartRevision &&
    draftRevision <= presetSelection.expectedDraftRevision ? presetSelection : undefined;
  const current = draft?.settings ?? preferredSettings ?? settings;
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
  const enabledCheats = current.enabledCheats ?? cheatIds;
  const missingCheats = current.cheatMode ? Math.max(0, minEnabledCheats - enabledCheats.length) : 0;
  const canStart = editable && !awaitingLineup && hasPlayer && filled && !missingCheats;
  const startBlocker = readOnly ? undefined
    : !connected ? "Reconnecting…"
    : !hasPlayer ? "Seat at least one connected player."
    : !filled ? "Fill every seat or lower the seat count."
    : missingCheats ? `Turn on ${missingCheats} more cheat${missingCheats === 1 ? "" : "s"}.`
    : awaitingLineup ? "Saving seats…"
    : undefined;
  const orderedPresets = orderForPlayerCount(setupPresets, occupied.length, ({ id }) => id === "standard/1v1 preset");
  const pressedPreset = activePreset?.id ?? matchingPresetId(current);
  const presetLabel = setupPresets.find(({ id }) => id === pressedPreset)?.label;
  const extraChanged = changedExtraSettings(current);
  const dryStreakRolls = dryStreakThreshold(current);
  const summary: SummaryChip[] = [
    { label: `${seats} players`, target: sectionIds.players },
    { label: presetLabel ?? "Custom", target: sectionIds.presets, muted: !presetLabel },
    { label: mapName(mapId), target: sectionIds.map },
    { label: `${sliderValue(current, gameSliders[0])} pts to win`, target: sectionIds.rules },
    { label: `${sliderValue(current, gameSliders[1])}s turns`, target: sectionIds.rules },
    ...dryStreakRolls > 0 ? [{ label: `Dry-Streak ${dryStreakRolls}`, target: sectionIds.additions }] : [],
    ...expansionId === "port-priority" ? [{ label: "Port Priority", target: sectionIds.additions }] : [],
    ...expansionId === "seafarers" ? [{ label: "Seafarers", target: sectionIds.additions }] : [],
    ...current.cheatMode ? [{ label: `Cheat Mode · ${enabledCheats.length}`, target: sectionIds.additions }] : [],
  ];

  useEffect(() => {
    if (!pendingLineup) return;
    if (!awaitingLineup) {
      setPendingLineup(undefined);
      return;
    }
    const timer = setTimeout(() => setPendingLineup(undefined), 5000);
    return () => clearTimeout(timer);
  }, [awaitingLineup, pendingLineup]);

  function editSetup(update: GameSetupChange) {
    if (!editable || !change(update)) return false;
    setPresetSelection(undefined);
    return true;
  }

  function changeLineup(slots: (string | null)[]) {
    if (editSetup({ seatLineup: slots })) {
      setPendingLineup({ slots, revision: draft?.revision, gameRevision: gameStartRevision, message });
    }
  }

  useLayoutEffect(() => {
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
    if (start(next, seats, players.slice(0, seats).map(({ id }) => id), lineup, confirmReset)) rememberSettings(next);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canStart) return;
    if (resetRequired) confirmation.current?.showModal();
    else startGame();
  }

  function rememberSettings(next: MatchSettings) {
    setPreferredSettings(next);
    writeLocalPreference(gameSettingsKey, next);
  }

  function changeSettings(update: Partial<MatchSettings>) {
    const next = { ...current, mapId, ...update };
    if (validMatchSettings(next) && editSetup({ settings: next })) rememberSettings(next);
  }

  function applyPreset(id: string, next: MatchSettings) {
    if (!editable || !validMatchSettings(next) || !change({ settings: next, replaceSettings: true })) return;
    rememberSettings(next);
    setPresetSelection({
      id, gameStartRevision,
      expectedDraftRevision: Math.max(draftRevision, activePreset?.expectedDraftRevision ?? 0) + 1,
    });
  }

  return (
    <div className="new-game">
      <button ref={triggerRef} type="button" className="match-settings-trigger game-settings-trigger"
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
            <TutorialBook />
          </header>
          <SetupSummary chips={summary} />
          <fieldset className="new-game-fields" disabled={!editable}>
            <fieldset id={sectionIds.players} className="new-game-settings">
              <legend>Players</legend>
              <SeatPicker key={openCount} players={[...players, ...bots]} lineup={lineup} seats={seats} apiRoot={apiRoot}
                viewerId={viewerId}
                editable={editable} changeSeats={(seatCount) => editSetup({ seatCount })}
                changeLineup={changeLineup} />
              <p className="seat-picker-help">All players should be connected.{editable && " Drag to reorder."}</p>
            </fieldset>
            <fieldset id={sectionIds.presets} className="new-game-settings">
              <legend>Presets</legend>
              <div ref={presetGrid} className="preset-grid">
                {orderedPresets.map(({ id, label, description, highlights, settings: preset }) => (
                  <button key={id} type="button" className="preset-card" aria-pressed={pressedPreset === id}
                    onClick={() => applyPreset(id, preset)}>
                    <strong>{label}</strong>
                    {description && <span>{description}</span>}
                    <small className="preset-card-highlights">{highlights}</small>
                  </button>
                ))}
              </div>
            </fieldset>
            <MapPicker id={sectionIds.map} mapIds={expansion.mapIds} playerCount={occupied.length} selected={mapId}
              select={(id) => changeSettings({ mapId: id })} />
            <GameRules id={sectionIds.additions} key={openCount} portPriority={expansionId === "port-priority"}
              seafarers={expansionId === "seafarers"}
              changeSeafarers={(enabled) => {
                const nextId = enabled ? "seafarers" : defaultExpansionId;
                changeSettings({ expansionId: nextId, mapId: mapForExpansion(nextId, mapId) });
              }}
              cheats={current.cheatMode ?? false} enabledCheats={enabledCheats} changeCheats={changeSettings}
              separateCheatOffers={current.separateCheatOffers ?? false}
              knights={draft?.previewKnights ?? false} changePreview={editSetup}
              portCityOneToOne={portCityOneToOneEnabled(current)}
              changePortCityOneToOne={(enabled) => changeSettings({ portCityOneToOne: enabled })}
              dryStreakRolls={dryStreakRolls}
              changeDryStreak={(value) => changeSettings({ dryStreakRolls: value })}
              changePortPriority={(enabled) => {
                const nextId = enabled ? "port-priority" : defaultExpansionId;
                changeSettings({ expansionId: nextId, mapId: mapForExpansion(nextId, mapId) });
              }} />
            <fieldset id={sectionIds.rules} className="new-game-settings new-game-rules">
              <legend>Rules</legend>
              <div className="setting-group">
                {gameSliders.filter(({ name }) => expansion.settings.includes(name)).map((slider) => (
                  <SettingRow key={slider.name} {...slider} value={sliderValue(current, slider)}
                    change={(value) => changeSettings({ [slider.name]: value })} />
                ))}
              </div>
              <div className="new-game-options">
                {gameOptions.filter(({ name }) => expansion.settings.includes(name)).map(({ name, label }) => (
                  <label key={name} className="new-game-option">
                    <input name={name} type="checkbox" checked={current[name] ?? false}
                      onChange={(event) => changeSettings({ [name]: event.currentTarget.checked })} />
                    {label}
                  </label>
                ))}
              </div>
              <details className="new-game-extra-settings">
                <summary>
                  Pieces and awards
                  {extraChanged > 0 && <span className="new-game-changed-count">{extraChanged} changed</span>}
                </summary>
                {[{ title: "Pieces", rows: pieceSliders }, { title: "Awards", rows: awardSliders }].map(({ title, rows }) => (
                  <div key={title} className="setting-group" role="group" aria-label={title}>
                    <h3 className="setting-group-title">{title}</h3>
                    {rows.map((slider) => (
                      <SettingRow key={slider.name} {...slider} value={sliderValue(current, slider)}
                        change={(value) => changeSettings({ [slider.name]: value })} />
                    ))}
                  </div>
                ))}
              </details>
            </fieldset>
          </fieldset>
          <PolicyLinks />
          <footer className="new-game-start-bar">
            <div className="new-game-start-status">
              {message ? <p role="alert">{message}</p> : <p role="status">{startBlocker}</p>}
            </div>
            <div className="new-game-actions">
              {(!required || readOnly) && <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>}
              <button type="submit" className="end-turn-button new-game-start" disabled={!canStart}>Start Game</button>
            </div>
          </footer>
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
