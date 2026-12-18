import { useId, useState, type ReactNode } from "react";
import { matchSettingsBounds, minEnabledDryStreakRolls, type GameSetupChange } from "../../../../shared/match";
import { InlineResourceCard } from "../../players/cards/InlineResourceCard";
import { SettingsSlider } from "./SettingsSlider";
import "./gameRules.css";

const abilities: readonly {
  name: string;
  detail: string;
  requiresDevelopmentCards?: boolean;
  players?: number;
}[] = [
  { name: "Adjacent settlements", detail: "Build settlements next to existing settlements." },
  { name: "Independent roads", detail: "Build roads over rival roads or away from your network." },
  { name: "Cheaper cities", detail: "Pay one fewer resource to build a city." },
  { name: "Cheaper settlements", detail: "Pay one fewer resource to build a settlement." },
  { name: "Choose a development card", detail: "Choose which development card to buy.", requiresDevelopmentCards: true },
  { name: "Build a city directly", detail: "Once per game, build a city without a settlement." },
  { name: "Double turns", detail: "Take double turns. 4 players only.", players: 4 },
  { name: "Trade rebate", detail: "On your turn, the bank returns the first card you give up in a trade." },
  { name: "Free point card", detail: "Gain a point card when you are one point from winning.", requiresDevelopmentCards: true },
  { name: "Move the robber before rolling", detail: "If the robber is on one of your tiles, move it one tile away before rolling." },
  { name: "Ignore the discard limit", detail: "Keep your hand when a seven is rolled." },
  { name: "Free road", detail: "Place one free road at any point in the game." },
  { name: "Swap a 6 and a 9", detail: "Change a 6 to a 9 or a 9 to a 6." },
  { name: "4-for-2 trades", detail: "Trade four resources for two." },
];

function abilityUnavailable(ability: typeof abilities[number], knights: boolean, players: number) {
  if (knights && ability.requiresDevelopmentCards) return "Knights Mode replaces development cards.";
  if (ability.players && ability.players !== players) return "Requires exactly 4 players.";
}

export function GameRules({ portPriority, changePortPriority, portCityOneToOne, changePortCityOneToOne,
  players, dryStreakRolls, changeDryStreak, cheats, knights, assignment, changePreview }: {
  portPriority: boolean;
  changePortPriority: (enabled: boolean) => void;
  portCityOneToOne: boolean;
  changePortCityOneToOne: (enabled: boolean) => void;
  players: number;
  dryStreakRolls: number;
  changeDryStreak: (rolls: number) => void;
  cheats: boolean;
  knights: boolean;
  assignment: "random" | "choose";
  changePreview: (change: GameSetupChange) => void;
}) {
  const [lastDryStreak, setLastDryStreak] = useState(3);
  const replacedAbilities = abilities.filter((ability) => ability.requiresDevelopmentCards).length;

  return (
    <fieldset className="game-rules">
      <legend>Additions</legend>
      <div className="game-rule-grid">
        <GameRule title="Dry-Streak Bonus" description="Get a resource during a dry streak."
          checked={dryStreakRolls > 0} change={(enabled) => {
            if (!enabled) setLastDryStreak(dryStreakRolls);
            changeDryStreak(enabled ? lastDryStreak : 0);
          }}
          settings={
            <SettingsSlider name="dryStreakRolls" label="Rolls without resources" min={minEnabledDryStreakRolls} max={matchSettingsBounds.dryStreakRolls.max}
              value={dryStreakRolls} unit="rolls" change={changeDryStreak} />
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
        <div hidden>
          <GameRule title="Cheat Mode" description="Start with a unique ability." preview
            checked={cheats} change={(enabled) => changePreview({ previewCheats: enabled })}
            settings={
              <>
                <label>
                  Starting ability
                  <select value={assignment} onChange={(event) =>
                    changePreview({ previewAssignment: event.currentTarget.value === "choose" ? "choose" : "random" })}>
                    <option value="random">Random assignment</option>
                    <option value="choose">Choose 1 of 3</option>
                  </select>
                </label>
                <RuleDetails title="Preview ability pool">
                  <ul className="game-rule-abilities">
                    {abilities.map((ability) => {
                      const reason = abilityUnavailable(ability, knights, players);
                      return (
                        <li key={ability.name}>
                          <strong>{ability.name}</strong>
                          <p>{ability.detail}</p>
                          {reason && <p className="game-rule-unavailable">Unavailable · {reason}</p>}
                        </li>
                      );
                    })}
                  </ul>
                </RuleDetails>
              </>
            }>
            <p>Each ability changes a specific game rule. The available abilities depend on the enabled rules and player count.</p>
          </GameRule>
          <GameRule title="Knights Mode" description="Play with knights on the board." preview
            checked={knights} change={(enabled) => changePreview({ previewKnights: enabled })}>
            <p>Spend <InlineResourceCard resource="grain" />, <InlineResourceCard resource="ore" />, and <InlineResourceCard resource="wool" /> to place a knight on a tile you border. Placing a knight on the robber’s tile drives the robber away.</p>
            <p>Sacrifice a knight to remove a rival knight on an adjacent tile.</p>
          </GameRule>
          <div role="status" className="game-rule-unavailable">
            {knights && cheats && `${replacedAbilities} Cheat Mode abilities are unavailable because Knights Mode replaces development cards.`}
          </div>
        </div>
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
    <>
      <div className="game-rule">
        <label className="game-rule-toggle">
          <input type="checkbox" checked={checked} onChange={(event) => change(event.currentTarget.checked)} />
          <span><strong>{title}</strong>{preview && <small className="game-rule-preview">Preview</small>}<span className="game-rules-note">{description}</span></span>
        </label>
        <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
          <summary aria-controls={id}>{title} details</summary>
        </details>
      </div>
      <div className="game-rule-panels">
        {settings && <RuleReveal expanded={checked}>
          <div className="game-rule-options">{settings}</div>
        </RuleReveal>}
        <RuleReveal id={id} expanded={expanded}>
          <div className="game-rule-details">{children}</div>
        </RuleReveal>
      </div>
    </>
  );
}

function RuleDetails({ title, children }: { title: string; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  return (
    <>
      <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
        <summary aria-controls={id}>{title}</summary>
      </details>
      <RuleReveal id={id} expanded={expanded}>{children}</RuleReveal>
    </>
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
