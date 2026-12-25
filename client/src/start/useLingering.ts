import { useEffect, useState } from "react";

/** Stays true for a while after `open` turns false, so the element can finish fading out. */
export function useLingering(open: boolean, durationMs: number) {
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);
  useEffect(() => {
    if (open || !present) return;
    const timer = setTimeout(() => setPresent(false), durationMs);
    return () => clearTimeout(timer);
  }, [open, present, durationMs]);
  return present;
}
