import { cheatIds } from "../../../../shared/cheats";
import { PolicyLinks } from "../../PolicyLinks";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { defaultExpansionId, expansions, mapForExpansion, validExpansionId } from "../../../../shared/expansions";
import {
  botForDraftSlot, dryStreakThreshold, portCityOneToOneEnabled, portPriorityEnabled, validMatchSettings,
  type GameSetupChange, type GameSetupDraft, type LobbySnapshot, type MatchSettings,
} from "../../../../shared/match";
import { InviteLink } from "./InviteLink";
import { SeatPicker } from "./SeatPicker";
import { LobbySpectators } from "./LobbySpectators";
import { Additions, GameModes } from "./GameRules";
import { MapPicker } from "./MapPicker";
import { useReorderMotion } from "./useReorderMotion";
import { SettingRow } from "./SettingRow";
import {
  awardSliders, changedExtraSettings, gameOptions, gameSliders, matchingPresetId, minEnabledCheats, orderForPlayerCount, pieceSliders, setupPresets, sliderValue,
} from "./setupSettings";
import "./newGame.css";
import { TutorialBook } from "../tutorial/TutorialBook";
import { readLocalPreference, writeLocalPreference } from "../../localPreferences";

const gameSettingsKey = "colonist-game-settings";

function savedGameSettings() {
  const saved = readLocalPreference(gameSettingsKey);
  if (!validMatchSettings(saved)) return;
  if (saved.expansionId === undefined || validExpansionId(saved.expansionId)) return saved;
}

export function NewGame({ settings, lobby, viewerId, apiRoot, inviteUrl, connected, required, gameStartRevision, message,
  draft, resetRequired, change, setReady, setSpectating, start, triggerRef }: {
  settings: MatchSettings;
  lobby: LobbySnapshot;
  viewerId?: string;
  apiRoot: string;
  // Only private browser lobbies have a link to share.
  inviteUrl?: string;
  connected: boolean;
  required: boolean;
  gameStartRevision?: number;
  message?: string;
  draft?: GameSetupDraft;
  resetRequired: boolean;
  triggerRef?: RefObject<HTMLButtonElement>;
  change: (change: GameSetupChange) => boolean;
  setReady: (ready: boolean) => void;
  setSpectating: (playerId: string, spectating: boolean) => void;
  start: (settings: MatchSettings, confirmReset?: true) => boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const confirmation = useRef<HTMLDialogElement>(null);
  const stepDown = useRef<HTMLDialogElement>(null);
  const presetGrid = useReorderMotion();
  const latestChange = useRef(change);
  const wasRequired = useRef(false);
  const previousGame = useRef(gameStartRevision);
  const [openCount, setOpenCount] = useState(0);
  const [preferredSettings, setPreferredSettings] = useState<MatchSettings | undefined>(savedGameSettings);
  const [presetSelection, setPresetSelection] = useState<{
    id: string;
    gameStartRevision: number | undefined;
    expectedDraftRevision: number;
  }>();
  const [pendingLineup, setPendingLineup] = useState<{
    slots: string[];
    revision: number | undefined;
    gameRevision: number | undefined;
    message: string | undefined;
  }>();
  const draftRevision = draft?.revision ?? 0;
  const activePreset = presetSelection && presetSelection.gameStartRevision === gameStartRevision &&
    draftRevision <= presetSelection.expectedDraftRevision ? presetSelection : undefined;
  const current = draft?.settings ?? (lobby.hostId === viewerId ? preferredSettings : undefined) ?? settings;
  const expansionId = current.expansionId ?? defaultExpansionId;
  const expansion = expansions[expansionId];
  const mapId = mapForExpansion(expansionId, current.mapId);
  const awaitingLineup = pendingLineup && connected && pendingLineup.revision === draft?.revision &&
    pendingLineup.gameRevision === gameStartRevision && pendingLineup.message === message;
  // Show a moved or added seat right away, before the server confirms it.
  const players = awaitingLineup ? pendingLineup.slots.flatMap((id) =>
    lobby.players.find((player) => player.id === id) ?? botForDraftSlot(id) ?? []) : lobby.players;
  const seated = lobby.players.some(({ id }) => id === viewerId);
  const isHost = viewerId !== undefined && lobby.hostId === viewerId;
  const isReady = viewerId !== undefined && lobby.readyIds.includes(viewerId);
  const editable = connected && seated;
  const waitingFor = lobby.players.filter(({ id }) => !lobby.readyIds.includes(id));
  const hostName = lobby.players.find(({ id }) => id === lobby.hostId)?.name;
  const nextHostName = lobby.players.find(({ id }) => id === lobby.nextHostId)?.name;
  const enabledCheats = current.enabledCheats ?? cheatIds;
  const missingCheats = current.cheatMode ? Math.max(0, minEnabledCheats - enabledCheats.length) : 0;
  const canStart = editable && isHost && !awaitingLineup && !waitingFor.length && !missingCheats;
  const status = !connected ? "Reconnecting…"
    : !seated ? "You're spectating the next game."
    : !isHost ? isReady ? `Waiting for ${hostName ?? "the host"} to start.` : "Press Ready when you're set."
    : waitingFor.length ? `Waiting for ${waitingFor.map(({ name }) => name).join(", ")} to be ready.`
    : missingCheats ? `Turn on ${missingCheats} more cheat${missingCheats === 1 ? "" : "s"}.`
    : awaitingLineup ? "Saving seats…"
    : undefined;
  const orderedPresets = orderForPlayerCount(setupPresets, players.length, ({ id }) => id === "standard/1v1 preset");
  const pressedPreset = activePreset?.id ?? matchingPresetId(current);
  const extraChanged = changedExtraSettings(current);
  const dryStreakRolls = dryStreakThreshold(current);
  useEffect(() => {
    if (!pendingLineup) return;
    if (!awaitingLineup) {
      setPendingLineup(undefined);
      return;
    }
    const timer = setTimeout(() => setPendingLineup(undefined), 5000);
    return () => clearTimeout(timer);
  }, [awaitingLineup, pendingLineup]);

  useLayoutEffect(() => { latestChange.current = change; }, [change]);

  function editSetup(update: GameSetupChange) {
    if (!editable || !change(update)) return false;
    setPresetSelection(undefined);
    return true;
  }

  function changeLineup(slots: string[]) {
    if (editSetup({ seatLineup: slots })) {
      setPendingLineup({ slots, revision: draft?.revision, gameRevision: gameStartRevision, message });
    }
  }

  useLayoutEffect(() => {
    const element = dialog.current;
    if (required && element && !element.open) element.showModal();
    if (!required && (wasRequired.current || previousGame.current !== gameStartRevision)) {
      confirmation.current?.close();
      element?.close();
    }
    if (!isHost) {
      confirmation.current?.close();
      stepDown.current?.close();
    }
    wasRequired.current = required;
    previousGame.current = gameStartRevision;
  }, [required, gameStartRevision, isHost]);

  // Share the host's remembered settings, so players see the rules they are getting ready for.
  const shareSettings = required && editable && isHost && !draft?.settings && preferredSettings !== undefined;
  useEffect(() => {
    if (shareSettings) latestChange.current({ settings: preferredSettings, replaceSettings: true });
  }, [shareSettings, preferredSettings]);

  function startGame(confirmReset?: true) {
    const next = { ...current, expansionId, mapId };
    if (!canStart || !validMatchSettings(next)) return;
    // Only save them. Changing the shared settings now would send an update for a game that has already started.
    if (start(next, confirmReset)) writeLocalPreference(gameSettingsKey, next);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canStart) return;
    if (resetRequired) confirmation.current?.showModal();
    else startGame();
  }

  function spectate(playerId: string) {
    if (playerId === viewerId && isHost) stepDown.current?.showModal();
    else setSpectating(playerId, true);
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
        New Game
      </button>
      <dialog ref={dialog} className="new-game-dialog" aria-labelledby="new-game-title"
        onCancel={(event) => { if (required) event.preventDefault(); }}>
        <form onSubmit={submit}>
          <header className="new-game-heading">
            <div>
              <h2 id="new-game-title">New Game</h2>
              {!seated && <p>Spectating</p>}
            </div>
            <TutorialBook />
          </header>
          <fieldset className="new-game-settings">
            <legend>Players</legend>
            {inviteUrl && <InviteLink url={inviteUrl} />}
            <SeatPicker key={openCount} players={players} hostId={lobby.hostId} readyIds={lobby.readyIds}
              viewerId={viewerId} apiRoot={apiRoot} editable={editable} changeLineup={changeLineup}
              changeDifficulty={(botId, difficulty) => editSetup({ botDifficulty: { botId, difficulty } })}
              setReady={setReady} spectate={spectate} />
            {editable && <p className="seat-picker-help">Press + to add a bot. Drag to reorder.</p>}
            <LobbySpectators lobby={lobby} viewerId={viewerId} apiRoot={apiRoot} connected={connected}
              takeSeat={(playerId) => setSpectating(playerId, false)} />
          </fieldset>
          <fieldset className="new-game-fields" disabled={!editable}>
            <fieldset className="new-game-settings">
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
            <GameModes key={`modes-${openCount}`} seafarers={expansionId === "seafarers"}
              changeSeafarers={(enabled) => {
                const nextId = enabled ? "seafarers" : defaultExpansionId;
                changeSettings({ expansionId: nextId, mapId: mapForExpansion(nextId, mapId) });
              }}
              knights={draft?.previewKnights ?? false} changePreview={editSetup} />
            <MapPicker mapIds={expansion.mapIds} playerCount={players.length} selected={mapId}
              select={(id) => changeSettings({ mapId: id })} />
            <Additions key={`additions-${openCount}`} portPriority={portPriorityEnabled(current)}
              changePortPriority={(enabled) => changeSettings({ portPriority: enabled })}
              cheats={current.cheatMode ?? false} enabledCheats={enabledCheats} changeCheats={changeSettings}
              separateCheatOffers={current.separateCheatOffers ?? false}
              portCityOneToOne={portCityOneToOneEnabled(current)}
              changePortCityOneToOne={(enabled) => changeSettings({ portCityOneToOne: enabled })}
              dryStreakRolls={dryStreakRolls}
              changeDryStreak={(value) => changeSettings({ dryStreakRolls: value })} />
            <fieldset className="new-game-settings new-game-rules">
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
              {message ? <p role="alert">{message}</p> : <p role="status">{status}</p>}
            </div>
            <div className="new-game-actions">
              {!required && <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>}
              {isHost ? <button type="submit" className="end-turn-button new-game-start" disabled={!canStart}>Start Game</button>
                : seated && <button type="button" className={isReady ? undefined : "end-turn-button new-game-start"}
                  aria-pressed={isReady} disabled={!connected} onClick={() => setReady(!isReady)}>{isReady ? "Cancel ready" : "Ready"}</button>}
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
      <dialog ref={stepDown} className="new-game-dialog new-game-confirmation"
        aria-labelledby="step-down-title" aria-describedby="step-down-description">
        <h2 id="step-down-title">Give up host?</h2>
        <p id="step-down-description">
          If you spectate, you stop being the host. {nextHostName ? `${nextHostName} becomes the host.`
            : "The next player to take a seat becomes the host."}
        </p>
        <div className="new-game-actions new-game-footer">
          <button type="button" autoFocus onClick={() => stepDown.current?.close()}>Cancel</button>
          <button type="button" className="end-turn-button" disabled={!connected} onClick={() => {
            stepDown.current?.close();
            if (viewerId !== undefined) setSpectating(viewerId, true);
          }}>Spectate</button>
        </div>
      </dialog>
    </div>
  );
}
