import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { resources, resourceTypes } from "../../../../shared/board";
import { awardMinimums, awardPoints, costs, developmentCards, type BuildKind } from "../../../../shared/match";
import { BuildingIcon } from "../../board/pieces/BuildingIcon";
import { RobberPawn } from "../../board/pieces/RobberPawn";
import { CardStack, developmentCardColor } from "../../players/cards/CardStack";
import { DevelopmentCardIcon } from "../../players/cards/DevelopmentCardIcon";
import { ResourceCardStack } from "../../players/cards/ResourceCardStack";
import { TutorialBoardExample } from "./TutorialBoardExample";
import { ClassicMapPreview } from "../setup/MapPicker";
import "./tutorial-book.css";

function BuildExample({ kind, setup = false }: { kind: Exclude<BuildKind, "ship" | "castle">; setup?: boolean }) {
  const name = kind === "road" ? "Road" : kind === "city" ? "City" : "Settlement";
  return (
    <figure className="tutorial-example">
      <ul className="card-row" aria-label={name}>
        <CardStack label={name} count={1} showCount={false} color="#d8bc85">
          {kind === "road" ? <span className="build-symbol--road" /> : <BuildingIcon kind={kind} />}
        </CardStack>
        {!setup && resourceTypes.filter((resource) => costs[kind][resource]).map((resource) =>
          <ResourceCardStack key={resource} resource={resource} count={costs[kind][resource]!} stack={false} scoreboardTooltip={false} />)}
      </ul>
      <figcaption>{setup ? "Starting settlement \u00b7 free during setup" : `${name} cost`}</figcaption>
    </figure>
  );
}

const chapters: { title: string; content: ReactNode }[][] = [
  [
    { title: "The island", content: <>
      <p>Build settlements and cities on a hex map. Dice rolls produce resources, which you can trade and spend to expand your network. Reach the match's victory-point target to win.</p>
      <figure className="tutorial-example tutorial-map-preview">
        <ClassicMapPreview />
        <figcaption>The Classic board &middot; build on corners and along edges.</figcaption>
      </figure>
    </> },
  ],
  [
    { title: "Start a match", content: <>
      <p>Choose your players, map, and rules in Game Settings. You can fill empty seats with bots or play solo.</p>
      <p>Place a settlement and then a road that touches it. After everyone places once, the order reverses for the second placement. Your second settlement collects starting resources from adjacent producing tiles.</p>
      <BuildExample kind="settlement" setup />
    </> },
    { title: "Roll and collect", content: <>
      <p>Roll at the start of your turn. Each matching tile pays one resource to adjacent settlements and two to adjacent cities. A tile with the robber produces nothing.</p>
      <figure className="tutorial-example"><ul className="card-row" aria-label="Resource cards">
        {resourceTypes.map((resource) => <ResourceCardStack key={resource} resource={resource} count={1} scoreboardTooltip={false} />)}
      </ul><figcaption>{resourceTypes.map((resource) => resources[resource].label).join(" \u00b7 ")}</figcaption></figure>
      <p>After rolling, trade, build, or play an eligible development card. Select End Turn when you're done.</p>
    </> },
    { title: "Where to build", content: <>
      <p>Build roads on empty edges connected to your network. Rival buildings block your road from continuing through that corner.</p>
      <p>Place settlements on empty corners at least two edges from every building, including your own. After setup, one of your roads must reach that corner. Cities replace your own settlements.</p>
      <TutorialBoardExample kind="settlement" />
      <BuildExample kind="road" /><BuildExample kind="settlement" /><BuildExample kind="city" />
    </> },
    { title: "Trade resources", content: <>
      <p>Select resources in your hand to open a trade, then choose what you want in return.</p>
      <figure className="tutorial-example"><ul className="card-row" aria-label="Bank trade example">
        <ResourceCardStack resource="lumber" count={4} stack={false} scoreboardTooltip={false} />
        <li aria-hidden="true">&rarr;</li>
        <ResourceCardStack resource="ore" count={1} scoreboardTooltip={false} />
      </ul><figcaption>Example bank trade</figcaption></figure>
      <p>The bank normally exchanges four matching resources for one different resource. Build on a port to get a better rate.</p>
      <p>A port is a round trade marker offshore. Its two docks connect it to two coastal corners. A settlement or city on either corner gives you that port's rate.</p>
      <TutorialBoardExample kind="port" />
    </> },
    { title: "Robber and cards", content: <>
      <p>When someone rolls seven, players above the discard limit set aside half their resources, rounded down. The active player moves the robber and can steal a random resource from an eligible neighbor.</p>
      <figure className="tutorial-example"><ul className="card-row" aria-label="Development cards">
        {(Object.keys(developmentCards) as (keyof typeof developmentCards)[]).map((card) =>
          <CardStack key={card} label={developmentCards[card]} count={1} color={developmentCardColor}><DevelopmentCardIcon card={card} /></CardStack>)}
      </ul><figcaption>Development cards</figcaption></figure>
      <p>Buy development cards from the bank. You can play one action card per turn, starting on a later turn than the one you bought it. Free Point cards count automatically.</p>
    </> },
    { title: "How to win", content: <>
      <p>Reach the victory-point target set in Game Settings. Tap your VP card to see where your points come from.</p>
      <dl className="tutorial-score-guide">
        <dt>Settlement</dt><dd>1 point</dd>
        <dt>City</dt><dd>2 points total, including the settlement it replaces</dd>
        <dt>Free Point card</dt><dd>1 point, counted automatically</dd>
        <dt>Longest Road</dt><dd>{awardPoints} points by default, with at least {awardMinimums.longestRoad} roads in one continuous route</dd>
        <dt>Largest Army</dt><dd>{awardPoints} points by default, after playing at least {awardMinimums.largestArmy} Move Robber cards</dd>
      </dl>
      <p>To take an award from its holder, beat their count. In a 10-point match, two cities, two settlements, and both awards add up to 10.</p>
    </> },
  ],
  [
    { title: "Dry-Streak Bonus", content: <>
      <p>When this rule is enabled, a streak of rolls without resources earns a resource of your choice. The streak length is set in Game Settings.</p>
      <figure className="tutorial-example"><ul className="card-row" aria-label="Example bonus">
        <ResourceCardStack resource="grain" count={1} scoreboardTooltip={false} />
      </ul><figcaption>Example reward &middot; one grain</figcaption></figure>
    </> },
    { title: "Port Priority", content: <>
      <p>A port is the round marker in the water. Follow either dock to find a corner that claims it. Build a settlement there to choose a free resource.</p>
      <TutorialBoardExample kind="port-city" />
      <p>An upgraded city at a general port lets you swap three matching resources for two.</p>
      <figure className="tutorial-example"><ul className="card-row" aria-label="Upgraded general port example">
        <ResourceCardStack resource="brick" count={3} stack={false} scoreboardTooltip={false} />
        <li aria-hidden="true">&rarr;</li>
        <ResourceCardStack resource="grain" count={2} stack={false} scoreboardTooltip={false} />
      </ul><figcaption>Example city trade at a general port</figcaption></figure>
      <p>If 2:2 city trades are enabled, a city at a specialized port can exchange two cards of that port's resource for two cards of other resources.</p>
    </> },
    { title: "Robber and dice options", content: <>
      <figure className="tutorial-example tutorial-robber"><RobberPawn /><figcaption>Friendly Robber</figcaption></figure>
      <p>Friendly Robber protects tiles bordering players with two or fewer public points. Balanced Dice draws from a shuffled set of 36 dice pairs before reshuffling.</p>
      <p>Cheat Mode and Knights Mode are previews in Game Settings.</p>
    </> },
  ],
];

export function TutorialBook() {
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [dialogHost, setDialogHost] = useState<Element | null>(null);
  const page = useRef<HTMLElement>(null);
  const titleId = useId();
  const [section, setSection] = useState(0);
  const [chapter, setChapter] = useState(0);
  const current = chapters[section][chapter];

  useLayoutEffect(() => {
    setDialogHost(trigger.current?.closest(".activity") ?? document.body);
  }, []);

  function selectChapter(next: number) {
    setChapter(next);
    if (page.current) page.current.scrollTop = 0;
  }

  return (
    <div className="tutorial-book">
      <button ref={trigger} type="button" className="match-settings-trigger tutorial-trigger" aria-label="Tutorial book"
        title="Tutorial book" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        <span className="tutorial-book-icon" aria-hidden="true" />
      </button>
      {dialogHost && createPortal(<dialog ref={dialog} className="tutorial-dialog" aria-labelledby={titleId}
        onCancel={(event) => event.stopPropagation()}>
        <header className="tutorial-header">
          <h2 id={titleId}>Tutorial book</h2>
          <button type="button" autoFocus onClick={() => dialog.current?.close()}>Close</button>
        </header>
        <nav className="tutorial-tabs" aria-label="Tutorial sections">
          {["Overview", "How to play", "Game rules"].map((label, index) =>
            <button type="button" key={label} aria-pressed={section === index} onClick={() => {
              setSection(index);
              selectChapter(0);
            }}>{label}</button>)}
        </nav>
        <div className="tutorial-spread">
          <nav className="tutorial-chapters" aria-label="Chapters">
            {chapters[section].map(({ title }, index) =>
              <button type="button" key={title} aria-current={chapter === index ? "page" : undefined}
                onClick={() => selectChapter(index)}>{title}</button>)}
          </nav>
          <article className="tutorial-page" ref={page} tabIndex={0} aria-label={current.title}>
            <h3>{current.title}</h3>
            {current.content}
          </article>
        </div>
      </dialog>, dialogHost)}
    </div>
  );
}
