import { diceCombinations, type ProductionNumber } from "../../../../shared/board";

const badgeSize = 0.66;

export function drawProductionBadge(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  value: ProductionNumber,
) {
  const halfSize = badgeSize / 2;
  const badge = new Path2D();
  badge.roundRect(x - halfSize, y - halfSize, badgeSize, badgeSize, 0.1);

  context.save();
  const deviceScale = context.getTransform().a;
  context.shadowColor = "rgba(28, 21, 12, 0.4)";
  context.shadowBlur = deviceScale * 0.055;
  context.shadowOffsetY = deviceScale * 0.035;
  context.fillStyle = "#fff";
  context.fill(badge);

  context.shadowColor = "transparent";
  context.fillStyle = value === 6 || value === 8 ? "#c70000" : "#014204";

  // Give the browser a normal font size before scaling the glyphs to board units.
  const fontSize = 40;
  const textScale = 0.40 / fontSize;
  context.save();
  context.translate(x, y - 0.065);
  context.scale(textScale, textScale);
  context.font = `${fontSize}px "Luckiest Guy", "Arial Black", sans-serif`;
  context.fillText(String(value), 0, 0, (badgeSize - 0.12) / textScale);
  context.restore();

  const dotCount = diceCombinations(value);
  const dotRadius = 0.027;
  const dotY = y + 0.19;
  context.beginPath();
  for (let index = 0; index < dotCount; index++) {
    const dotX = x + (index - (dotCount - 1) / 2) * 0.081;
    context.moveTo(dotX + dotRadius, dotY);
    context.arc(dotX, dotY, dotRadius, 0, Math.PI * 2);
  }
  context.fill();
  context.restore();
}
