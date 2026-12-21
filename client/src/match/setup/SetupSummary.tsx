export type SummaryChip = { label: string; target: string; muted?: boolean };

function jumpTo(id: string) {
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.getElementById(id)?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
}

export function SetupSummary({ chips }: { chips: readonly SummaryChip[] }) {
  return (
    <ul className="setup-summary" aria-label="Game summary">
      {chips.map(({ label, target, muted }) => (
        <li key={label}>
          <button type="button" className="setup-summary-chip" data-muted={muted || undefined}
            onClick={() => jumpTo(target)}>{label}</button>
        </li>
      ))}
    </ul>
  );
}
