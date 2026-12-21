import { diceCombinations, type ProductionNumber } from "../../../../shared/board";

const badgeSize = 0.66;
const rimWidth = 0.032;

export function drawProductionBadge(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  value: ProductionNumber,
) {
  const halfSize = badgeSize / 2;
  const rim = new Path2D();
  rim.roundRect(x - halfSize, y - halfSize, badgeSize, badgeSize, 0.12);
  const innerSize = badgeSize - rimWidth * 2;
  const face = new Path2D();
  face.roundRect(x - innerSize / 2, y - innerSize / 2, innerSize, innerSize, 0.095);
  const hot = value === 6 || value === 8;

  context.save();
  const deviceScale = context.getTransform().a;
  context.shadowColor = "rgba(28, 21, 12, 0.32)";
  context.shadowBlur = deviceScale * 0.05;
  context.shadowOffsetY = deviceScale * 0.03;
  // A thin lip, lit from the top left.
  const lip = context.createLinearGradient(x - halfSize, y - halfSize, x + halfSize, y + halfSize);
  lip.addColorStop(0, "#ffffff");
  lip.addColorStop(1, "#d9cdb0");
  context.fillStyle = lip;
  context.fill(rim);

  context.shadowColor = "transparent";
  const paper = context.createRadialGradient(x - 0.08, y - 0.16, 0.02, x, y, halfSize * 1.25);
  paper.addColorStop(0, "#ffffff");
  paper.addColorStop(0.6, "#fffbf0");
  paper.addColorStop(1, "#f1e8d2");
  context.fillStyle = paper;
  context.fill(face);

  const ink = hot ? "#c70000" : "#014204";
  // Give the browser a normal font size before scaling the glyphs to board units.
  const fontSize = 40;
  const textScale = 0.40 / fontSize;
  context.save();
  context.translate(x, y - 0.065);
  context.scale(textScale, textScale);
  context.font = `${fontSize}px "Luckiest Guy", "Arial Black", sans-serif`;
  const maxWidth = (badgeSize - 0.12) / textScale;
  // An embossed edge under the numeral.
  context.fillStyle = hot ? "#7a0000" : "#002a03";
  context.fillText(String(value), 0, 1.3, maxWidth);
  context.fillStyle = ink;
  context.fillText(String(value), 0, 0, maxWidth);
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
  context.fillStyle = ink;
  context.fill();
  context.restore();
}
