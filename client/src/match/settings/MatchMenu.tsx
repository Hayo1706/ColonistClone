import { useEffect, useRef, useState, type ReactNode } from "react";

/** Holds the settings, new game and tutorial buttons. On phones they open from one menu button. */
export function MatchMenu({ children }: { children: ReactNode }) {
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) setOpen(false);
    }
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [open]);

  return (
    <div ref={menu} className="match-top-actions" data-open={open || undefined}>
      <button type="button" className="match-settings-trigger match-menu-trigger" aria-label="Menu" aria-expanded={open}
        onClick={() => setOpen(!open)}>
        <span className="match-menu-icon" aria-hidden="true" />
      </button>
      <div className="match-menu-items" onClick={() => setOpen(false)}>{children}</div>
    </div>
  );
}
