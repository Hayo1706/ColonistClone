import type { CSSProperties, ReactNode } from "react";
import { cardStackDepth } from "./cardStackDepth";
import { ScoreboardTooltip } from "../scoreboard/ScoreboardTooltip";
import { useCardTapPreview } from "./useCardTapPreview";

export const developmentCardColor = "#8d65ba";
export const resourceBackColor = "#b9ccd8";

export type CardStackProps = {
  label: string;
  color: string;
  count: number;
  faceDown?: boolean;
  children?: ReactNode;
  controls?: ReactNode;
  animationTarget?: string;
  action?: { label: string; run: () => void; disabled?: boolean; pressed?: boolean; onRightClick?: () => void };
  stack?: boolean;
  showCount?: boolean;
  muted?: boolean;
  inspect?: (card: HTMLElement | null) => void;
  details?: string;
  scoreboardTooltip?: boolean | string;
  dimFace?: boolean;
};

export function CardStack({
  label, color, count, faceDown, children, controls, animationTarget, action, stack = true, showCount, muted, inspect, details, scoreboardTooltip, dimFace,
}: CardStackProps) {
  const layers = stack ? Math.max(0, count - 1) : 0;
  const depth = stack ? cardStackDepth(count) : 0;
  const description = `${label}: ${count}`;
  const style = { "--card-color": color, "--stack-depth": `min(${depth}px, var(--stack-depth-limit, 18px))` } as CSSProperties;
  const onRightClick = action?.onRightClick;
  const tapPreview = useCardTapPreview(inspect, !!action && !action.disabled);
  const content = (
    <>
      {faceDown ? <span className="card-question">?</span> : children}
      {(faceDown || showCount || count > 0) && <span className="card-quantity">{count}</span>}
    </>
  );

  return (
    <li
      aria-label={inspect && details && (!action || action.disabled) ? `${description}. ${details}` : action ? undefined : description}
      aria-description={typeof scoreboardTooltip === "string" ? scoreboardTooltip : undefined}
      data-card-target={animationTarget}
      title={inspect || scoreboardTooltip !== undefined ? undefined : description}
      data-dim-face={dimFace || undefined}
      className={`card-stack${(muted ?? (count === 0 && !faceDown)) ? " card-stack--empty" : ""}`}
      style={style}
      {...tapPreview}
      tabIndex={(scoreboardTooltip || inspect) && (!action || action.disabled) ? 0 : undefined}
      onPointerEnter={inspect ? (event) => {
        if (event.pointerType === "mouse") inspect(event.currentTarget);
      } : undefined}
      onPointerLeave={inspect ? () => inspect(null) : undefined}
      onFocus={inspect ? (event) => {
        if (event.target.matches(":focus-visible")) inspect(event.currentTarget);
      } : undefined}
      onBlur={inspect ? () => inspect(null) : undefined}
      onKeyDown={inspect ? (event) => {
        if (event.key === "Escape") inspect(null);
      } : undefined}
    >
      <div className="card-pile" aria-hidden={action ? undefined : true} onContextMenu={onRightClick && ((event) => {
        event.preventDefault();
        onRightClick();
      })}>
        {Array.from({ length: layers }, (_, index) => {
          const fraction = (layers - index) / layers;
          return (
            <span
              key={index}
              className="card-layer"
              aria-hidden="true"
              style={{ transform: `translate(calc(var(--stack-depth) * ${fraction}), calc(var(--stack-depth) * ${-fraction / 2}))` }}
            />
          );
        })}
        {action
          ? <button type="button" className="card-face card-action" aria-label={`${action.label} (${count})`}
              aria-description={details} aria-pressed={action.pressed}
              style={action.disabled && (onRightClick || inspect || scoreboardTooltip) ? { pointerEvents: "none" } : undefined}
              disabled={action.disabled} onClick={action.run}>{content}</button>
          : <div className="card-face">{content}</div>}
      </div>
      {scoreboardTooltip && <ScoreboardTooltip>
        <strong>{label}: {count}</strong>
        {typeof scoreboardTooltip === "string" && <span>{scoreboardTooltip}</span>}
      </ScoreboardTooltip>}
      {controls}
      {faceDown && <span className="card-caption" aria-hidden="true">{label}</span>}
    </li>
  );
}
