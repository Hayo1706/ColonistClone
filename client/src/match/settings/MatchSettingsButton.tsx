import { useId, useRef } from "react";
import { CreditsDialog } from "./CreditsDialog";
import "./match-settings.css";

export function MatchSettingsButton({ volume, changeVolume }: {
  volume: number;
  changeVolume: (volume: number) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const credits = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  return (
    <div className="match-settings">
      <button type="button" className="match-settings-trigger" aria-label="Settings" aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}>
        <span className="match-settings-gear" aria-hidden="true" />
        <span className="match-menu-label">Settings</span>
      </button>
      <dialog ref={dialog} className="match-settings-dialog" aria-labelledby={titleId}>
        <form method="dialog">
          <h2 id={titleId}>Settings</h2>
          <label>
            <span>Volume <span aria-hidden="true">{volume}%</span></span>
            <input type="range" min={0} max={100} value={volume} aria-valuetext={`${volume}%`}
              onChange={(event) => changeVolume(event.currentTarget.valueAsNumber)} />
          </label>
          <div className="match-settings-buttons">
            <button type="button" onClick={() => credits.current?.showModal()}>Credits</button>
            <button type="submit">Done</button>
          </div>
        </form>
      </dialog>
      <CreditsDialog ref={credits} />
    </div>
  );
}
