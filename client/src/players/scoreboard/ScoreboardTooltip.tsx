import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export function ScoreboardTooltip({ children }: { children: ReactNode }) {
  const marker = useRef<HTMLSpanElement>(null);
  const popup = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const anchor = marker.current?.parentElement;
    if (!anchor) return;
    let hovered = false;
    let focused = false;
    const enter = (event: PointerEvent) => {
      hovered = event.pointerType !== "touch";
      setVisible(hovered || focused);
    };
    const leave = () => {
      hovered = false;
      setVisible(focused);
    };
    const focus = (event: FocusEvent) => {
      focused = event.target instanceof Element && event.target.matches(":focus-visible");
      setVisible(hovered || focused);
    };
    const blur = () => {
      focused = false;
      setVisible(hovered);
    };
    anchor.addEventListener("pointerenter", enter);
    anchor.addEventListener("pointerleave", leave);
    anchor.addEventListener("focusin", focus);
    anchor.addEventListener("focusout", blur);
    return () => {
      anchor.removeEventListener("pointerenter", enter);
      anchor.removeEventListener("pointerleave", leave);
      anchor.removeEventListener("focusin", focus);
      anchor.removeEventListener("focusout", blur);
    };
  }, []);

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
        <span ref={popup} className="info-tooltip" aria-hidden="true">{children}</span>, document.body)}
    </>
  );
}
