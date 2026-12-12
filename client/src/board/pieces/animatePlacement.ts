const dropDurationMs = 210;
// The placement clips have a short lead-in before the audible impact.
const soundLeadMs = 40;

export function animatePlacement(piece: HTMLElement, onImpact: () => void) {
  const restingTransform = piece.style.transform || "translate(-50%, -50%)";
  const drop = piece.animate([
    { transform: `translate3d(0, -144px, 0) ${restingTransform}` },
    { transform: `translate3d(0, 0, 0) ${restingTransform}` },
  ], { duration: dropDurationMs, easing: "linear" });
  let played = false;
  let frame: number;

  function playImpact() {
    if (played || !piece.isConnected) return;
    played = true;
    onImpact();
  }

  function syncImpact() {
    if (!piece.isConnected) return;
    const time = drop.currentTime;
    if (typeof time === "number" && time >= Math.max(0, dropDurationMs - soundLeadMs)) playImpact();
    else frame = requestAnimationFrame(syncImpact);
  }

  frame = requestAnimationFrame(syncImpact);
  void drop.finished.then(() => {
    cancelAnimationFrame(frame);
    if (!piece.isConnected) return;
    playImpact();
    piece.animate([
      { filter: "drop-shadow(0 0 3px currentColor) drop-shadow(0 0 1px #fff3cc)" },
      { filter: "drop-shadow(0 0 0 transparent)" },
    ], { duration: 360, easing: "ease-out" });
  }, () => cancelAnimationFrame(frame));
}
