import { useEffect, useRef, useState, type MouseEvent } from "react";

export function useCardTapPreview(preview?: (card: HTMLElement | null) => void, confirmOnSecondTap = false) {
  const [active, setActive] = useState<HTMLElement>();
  const touch = useRef(false);

  useEffect(() => {
    if (!active || !preview) return;
    const dismiss = () => {
      setActive(undefined);
      preview(null);
    };
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || !active.contains(event.target)) dismiss();
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("scroll", dismiss, true);
    };
  }, [active, preview]);

  return {
    onPointerDownCapture: (event: { pointerType: string }) => {
      touch.current = event.pointerType === "touch";
    },
    onClickCapture: (event: MouseEvent<HTMLElement>) => {
      const tapped = touch.current && event.detail > 0;
      touch.current = false;
      if (!tapped || !preview) return;
      if (active) {
        setActive(undefined);
        preview(null);
        return;
      }
      if (confirmOnSecondTap) {
        event.preventDefault();
        event.stopPropagation();
      }
      setActive(event.currentTarget);
      preview(event.currentTarget);
    },
  };
}
