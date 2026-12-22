// Reads the bot weights, with the comment above each, from botWeights.ts, and writes tuned values back.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { defaultBotWeights, type BotWeights } from "../src/game/bots/botWeights";
import type { WeightInfo } from "./experiments";

// npm runs the lab from the server folder.
const weightsPath = resolve(process.cwd(), "src/game/bots/botWeights.ts");
const weightLine = /^(\s+)(\w+): (-?[\d.]+),(.*)$/;

export function readWeights(): WeightInfo[] {
  const lines = readFileSync(weightsPath, "utf8").split(/\r?\n/);
  const notes = new Map<string, string>();
  let comment: string[] = [];
  for (const line of lines) {
    const match = weightLine.exec(line);
    if (match) {
      notes.set(match[2], comment.join(" "));
      continue;
    }
    const text = /^\s+\/\/ ?(.*)$/.exec(line);
    if (text) comment.push(text[1]);
    else comment = [];
  }
  return (Object.keys(defaultBotWeights) as (keyof BotWeights)[]).map((name) => ({
    name, value: defaultBotWeights[name], note: notes.get(name) ?? "",
  }));
}

// Replaces the numbers in defaultBotWeights, keeping comments and line endings. Restart the lab to use them.
export function writeWeights(changes: Partial<BotWeights>) {
  const text = readFileSync(weightsPath, "utf8");
  const start = text.indexOf("export const defaultBotWeights");
  const end = text.indexOf("\n};", start);
  const before = text.slice(0, start);
  const block = text.slice(start, end).split("\n").map((line) => {
    const match = weightLine.exec(line.replace(/\r$/, ""));
    if (!match || !(match[2] in changes)) return line;
    const value = Number(changes[match[2] as keyof BotWeights]);
    if (!Number.isFinite(value)) return line;
    return `${match[1]}${match[2]}: ${Number(value.toFixed(4))},${match[4]}${line.endsWith("\r") ? "\r" : ""}`;
  }).join("\n");
  writeFileSync(weightsPath, before + block + text.slice(end));
}
