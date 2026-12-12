export function cardStackDepth(count: number) {
  const layers = Math.max(0, count - 1);
  // Keep long stacks compact while giving each card a separate edge.
  return 18 * layers / (layers + 3);
}
