import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export function ScoreboardTooltip({ children, confirmOnSecondTap = false }: {
  children: ReactNode;
  confirmOnSecondTap?: boolean;
}) {
  const marker = useRef<HTMLSpanElement>(null);
  const popup = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const anchor = marker.current?.parentElement;
    if (!anchor) return;
    let hovered = false;
    let focused = false;
    let tapped = false;
    let touch = false;
    const update = () => setVisible(hovered || focused || tapped);
    const enter = (event: PointerEvent) => {
      hovered = event.pointerType !== "touch";
      update();
    };
    const leave = () => {
      hovered = false;
      update();
    };
    const focus = (event: FocusEvent) => {
      focused = event.target instanceof Element && event.target.matches(":focus-visible");
      update();
    };
    const blur = () => {
      focused = false;
      update();
    };
    const down = (event: PointerEvent) => {
      touch = event.pointerType === "touch";
    };
    const click = (event: MouseEvent) => {
      if (touch && event.detail > 0) {
        if (!tapped && confirmOnSecondTap) {
          event.preventDefault();
          event.stopPropagation();
        }
        tapped = !tapped;
        update();
      }
      touch = false;
    };
    const dismiss = () => {
      if (!tapped) return;
      tapped = false;
      update();
    };
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || !anchor.contains(event.target)) dismiss();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    anchor.addEventListener("pointerenter", enter);
    anchor.addEventListener("pointerleave", leave);
    anchor.addEventListener("focusin", focus);
    anchor.addEventListener("focusout", blur);
    anchor.addEventListener("pointerdown", down);
    anchor.addEventListener("click", click);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      anchor.removeEventListener("pointerenter", enter);
      anchor.removeEventListener("pointerleave", leave);
      anchor.removeEventListener("focusin", focus);
      anchor.removeEventListener("focusout", blur);
      anchor.removeEventListener("pointerdown", down);
      anchor.removeEventListener("click", click);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("scroll", dismiss, true);
    };
  }, [confirmOnSecondTap]);

  useLayoutEffect(() => {
    const anchor = marker.current?.parentElement;
    const element = popup.current;
    if (!anchor || !element) return;
    function place() {
      if (!anchor || !element) return;
      const { left, top, bottom, width } = anchor.getBoundingClientRect();
      const edge = 8;
      const gap = 6;
      const height = element.offsetHeight;
      element.style.left = `${Math.max(edge, Math.min(left + (width - element.offsetWidth) / 2,
        window.innerWidth - element.offsetWidth - edge))}px`;
      element.style.top = `${Math.max(edge, bottom + gap + height <= window.innerHeight - edge
        ? bottom + gap : top - gap - height)}px`;
    }
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [visible, children]);

  return (
    <>
      <span ref={marker} hidden />
      {visible && createPortal(
        <span ref={popup} className="info-tooltip card-info-tooltip" aria-hidden="true">{children}</span>,
        marker.current?.closest("dialog") ?? document.body)}
    </>
  );
}
