const scrollEdge = 48;

export function scrollSeatRow(scroller: HTMLElement, x: number) {
  const { left, right } = scroller.getBoundingClientRect();
  const pressure = x < left + scrollEdge ? (x - left - scrollEdge) / scrollEdge
    : x > right - scrollEdge ? (x - right + scrollEdge) / scrollEdge : 0;
  const before = scroller.scrollLeft;
  scroller.scrollLeft += Math.max(-1, Math.min(1, pressure)) * 14;
  return scroller.scrollLeft !== before;
}
