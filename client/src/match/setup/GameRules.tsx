import type { CheatId } from "../../../../shared/cheats";
import { CheatPicker, CheatRuleList, type CheatChange } from "./CheatPicker";
import { minEnabledCheats } from "./setupSettings";
import { useId, useState, type ReactNode } from "react";
import { matchSettingsBounds, minEnabledDryStreakRolls, type GameSetupChange } from "../../../../shared/match";
import { InlineResourceCard } from "../../players/cards/InlineResourceCard";
import { SettingRow } from "./SettingRow";
import "./gameRules.css";
import "../cheats/cheats.css";

export function GameModes({ seafarers, changeSeafarers, knights, changePreview }: {
  seafarers: boolean;
  changeSeafarers: (enabled: boolean) => void;
  knights: boolean;
  changePreview: (change: GameSetupChange) => void;
}) {
  return (
    <fieldset className="game-rules">
      <legend>Game modes</legend>
      <div className="game-rule-list">
        <GameRule title="Seafarers" description="Sail ships between islands and claim gold fields."
          checked={seafarers} change={changeSeafarers}>
          <p>Build a ship for <InlineResourceCard resource="lumber" /> and <InlineResourceCard resource="wool" /> on a side of a sea hex next to your building or ship. A setup road may be a ship instead.</p>
          <ul>
            <li>Once a turn, sail a ship at the open end of a route to another free side. Ships built this turn wait.</li>
            <li>Roads and ships join into one trade route at your own buildings.</li>
            <li>Gold fields pay one resource of your choice.</li>
            <li>Your first settlement on an island away from your setup settlements earns the points the map lists for that island.</li>
            <li>Moving the robber onto a sea hex moves the pirate instead. Like the robber, it steals a card from a player with a ship or a building beside it, and it blocks ships there.</li>
          </ul>
        </GameRule>
        <div hidden>
          <GameRule title="Knights Mode" description="Play with knights on the board." preview
            checked={knights} change={(enabled) => changePreview({ previewKnights: enabled })}>
            <p>Spend <InlineResourceCard resource="grain" />, <InlineResourceCard resource="ore" />, and <InlineResourceCard resource="wool" /> to place a knight on a tile you border. Placing a knight on the robber’s tile drives the robber away.</p>
            <p>Sacrifice a knight to remove a rival knight on an adjacent tile.</p>
          </GameRule>
        </div>
      </div>
    </fieldset>
  );
}

export function Additions({ portPriority, changePortPriority, portCityOneToOne, changePortCityOneToOne,
  dryStreakRolls, changeDryStreak, cheats, enabledCheats, separateCheatOffers, changeCheats }: {
  portPriority: boolean;
  changePortPriority: (enabled: boolean) => void;
  portCityOneToOne: boolean;
  changePortCityOneToOne: (enabled: boolean) => void;
  dryStreakRolls: number;
  changeDryStreak: (rolls: number) => void;
  cheats: boolean;
  enabledCheats: CheatId[];
  separateCheatOffers: boolean;
  changeCheats: (update: CheatChange) => void;
}) {
  const [lastDryStreak, setLastDryStreak] = useState(3);

  return (
    <fieldset className="game-rules">
      <legend>Additions</legend>
      <div className="game-rule-list">
        <GameRule title="Dry-Streak Bonus" description="Get a resource during a dry streak."
          checked={dryStreakRolls > 0} change={(enabled) => {
            if (!enabled) setLastDryStreak(dryStreakRolls);
            changeDryStreak(enabled ? lastDryStreak : 0);
          }}
          settings={
            <SettingRow name="dryStreakRolls" label="Rolls without resources" min={minEnabledDryStreakRolls} max={matchSettingsBounds.dryStreakRolls.max}
              value={dryStreakRolls} defaultValue={3} unit="rolls" short="rolls" change={changeDryStreak} />
          }>
          <p>Choose one resource after the configured number of consecutive rolls without receiving resources.</p>
        </GameRule>
        <GameRule title="Port Priority" description="Improve the benefits of building at ports."
          checked={portPriority} change={changePortPriority}
          settings={
            <label className="game-rule-toggle">
              <input type="checkbox" checked={portCityOneToOne}
                onChange={(event) => changePortCityOneToOne(event.currentTarget.checked)} />
              Allow 2:2 city trades at specialized ports
            </label>
          }>
          <p>Build a settlement at a port to take one resource of your choice. A city improves that port’s trade rate.</p>
          <ul>
            <li>General port · Trade 3 matching resources for 2 resources.</li>
            <li>Specialized port · Trade 1 of the port’s resource for 1 resource.</li>
          </ul>
        </GameRule>
        <GameRule title="Cheat Mode" description="Each player picks a cheat before setup."
          checked={cheats} change={(enabled) => changeCheats({ cheatMode: enabled })}
          settings={<CheatPicker enabledCheats={enabledCheats} separateCheatOffers={separateCheatOffers} changeCheats={changeCheats} />}>
          <p>Before setup, each player picks one of three random cheats from the ones you turn on. Turn on at least {minEnabledCheats}.</p>
          <CheatRuleList />
        </GameRule>
      </div>
    </fieldset>
  );
}

function GameRule({ title, description, checked, change, children, settings, preview }: {
  title: string;
  description: string;
  checked: boolean;
  change: (checked: boolean) => void;
  children: ReactNode;
  settings?: ReactNode;
  preview?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  return (
    <div className="game-rule" data-on={checked || undefined}>
      <div className="game-rule-row">
        <label className="game-rule-toggle">
          <input type="checkbox" checked={checked} onChange={(event) => change(event.currentTarget.checked)} />
          <span><strong>{title}</strong>{preview && <small className="game-rule-preview">Preview</small>}<span className="game-rules-note">{description}</span></span>
        </label>
        <details className="game-rule-info" onToggle={(event) => setExpanded(event.currentTarget.open)}>
          <summary aria-controls={id} title={`${title} details`}>
            <span className="game-rule-info-label">{title} details</span>
            <span aria-hidden="true">i</span>
          </summary>
        </details>
      </div>
      <RuleReveal id={id} expanded={expanded}>
        <div className="game-rule-details">{children}</div>
      </RuleReveal>
      {settings && <RuleReveal expanded={checked}>
        <div className="game-rule-options">{settings}</div>
      </RuleReveal>}
    </div>
  );
}

function RuleReveal({ id, expanded, children }: { id?: string; expanded: boolean; children: ReactNode }) {
  return (
    <div id={id} className="game-rule-reveal" data-expanded={expanded} aria-hidden={!expanded}>
      <div className="game-rule-reveal-content" ref={(element) => { if (element) element.inert = !expanded; }}>
        {children}
      </div>
    </div>
  );
}
