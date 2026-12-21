// Pans the real board in headless Firefox and reports frame times.
// Usage: node scripts/firefox-pan-benchmark.mjs [path-to-firefox]
// Pans right after load and again after idling, at two zoom levels. Set PAN_VARIANTS=HEAD,working
// to also run the camera code from HEAD, and PAN_HEADED=1 to watch it in a visible window.
import { spawn, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const defaultFirefox = ["C:\\Program Files\\Mozilla Firefox\\firefox.exe", "C:\\Program Files (x86)\\Mozilla Firefox\\firefox.exe"]
  .find((path) => existsSync(path)) ?? "firefox";
const firefox = process.argv[2] ?? defaultFirefox;
const clientDir = fileURLToPath(new URL("..", import.meta.url));

const entry = `
  import React from "react";
  import { createRoot } from "react-dom/client";
  import { HexBoard } from "./src/board/HexBoard";
  import { tileVertices } from "../shared/boardGraph";
  import { latticePoint } from "./src/board/rendering/hexGeometry";
  import { getBoardView } from "./src/board/rendering/drawBoard";
  const terrains = ["grain", "lumber", "ore", "brick", "wool"];
  const numbers = [2, 3, 4, 5, 6, 8, 9, 10, 11, 12];
  const tiles = [];
  let i = 0;
  for (let q = -3; q <= 3; q++) for (let r = -3; r <= 3; r++) if (Math.abs(q + r) <= 3)
    tiles.push({ q, r, terrain: terrains[i++ % 5], productionNumber: numbers[i % 10] });
  const board = { tiles, traders: [] };
  Element.prototype.setPointerCapture = function () {};
  Element.prototype.hasPointerCapture = function () { return true; };
  createRoot(document.querySelector("#root")).render(
    <section className="board-panel" style={{ position: "fixed", inset: 0 }}><HexBoard board={board} /></section>);
  window.addPieces = () => {
    const viewport = document.querySelector(".board-viewport"), frame = document.querySelector(".board-frame");
    const vb = viewport.getBoundingClientRect(), fb = frame.getBoundingClientRect();
    const view = getBoardView(board, vb.width, fb.height);
    const layer = document.createElement("div");
    layer.className = "board-pieces";
    layer.style.cssText = "inset-block-start:" + (fb.top - vb.top) + "px;--board-hex-radius:" + view.scale + "px";
    const seen = new Set();
    let n = 0;
    for (const tile of tiles) for (const v of tileVertices(tile)) {
      if (seen.has(v.id)) continue;
      seen.add(v.id);
      const p = latticePoint(v);
      const el = document.createElement(n % 3 ? "button" : "span");
      el.style.left = view.originX + p.x * view.scale + "px";
      el.style.top = view.originY + p.y * view.scale + "px";
      if (n % 3) {
        el.className = "board-target board-target--direct";
        el.innerHTML = '<span class="board-target-ring"></span>';
      } else {
        el.className = "board-building";
        el.style.width = view.scale * 0.44 + "px";
        el.style.color = ["#d33", "#36c", "#eee", "#e90"][n % 4];
        el.innerHTML = n % 2 ? '<span class="building-icon building-icon--settlement"><span class="settlement-gable"></span></span>'
          : '<span class="building-icon building-icon--city"></span>';
      }
      layer.append(el);
      n++;
    }
    document.querySelector(".board-scene").append(layer);
  };
`;

async function bundle(variant) {
  const head = variant === "HEAD" ? execFileSync("git", ["show", "HEAD:client/src/board/useBoardCamera.ts"], { cwd: clientDir, encoding: "utf8" }) : undefined;
  const { outputFiles } = await build({
    stdin: { resolveDir: clientDir, loader: "tsx", contents: entry },
    bundle: true, write: false, outdir: "benchmark", jsx: "automatic",
    loader: { ".png": "dataurl", ".woff2": "dataurl" },
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: head ? [{
      name: "head-camera",
      setup(b) {
        b.onLoad({ filter: /useBoardCamera\.ts$/ }, () => ({ contents: head, loader: "ts" }));
      },
    }] : [],
  });
  return {
    js: outputFiles.find((file) => file.path.endsWith(".js")).text,
    css: outputFiles.find((file) => file.path.endsWith(".css"))?.text ?? "",
  };
}

const page = (variant) => `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/${variant}.css">
<style>body{margin:0;--accent-gold:#f4d781}</style><div id="root"></div><script src="/${variant}.js"></script><script>
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const frame = () => new Promise((r) => requestAnimationFrame(r));
function pointer(type, x, y) {
  document.querySelector(".board-viewport").dispatchEvent(new PointerEvent(type,
    { pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons: 1, clientX: x, clientY: y, bubbles: true, cancelable: true }));
}
async function key(k) {
  const v = document.querySelector(".board-viewport");
  v.focus();
  v.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  await frame(); await frame();
}
async function pan(label, ms) {
  pointer("pointerdown", 600, 400);
  const frames = [];
  let start, previous, step = 0;
  await new Promise((resolve) => {
    function tick(now) {
      start ??= now;
      if (previous !== undefined) frames.push(now - previous);
      previous = now;
      // Two moves per frame, like a high rate mouse.
      for (let k = 0; k < 2; k++) {
        step++;
        pointer("pointermove", 600 + Math.sin(step / 18) * 160, 400 + Math.cos(step / 23) * 90);
      }
      if (now - start < ms) requestAnimationFrame(tick); else resolve();
    }
    requestAnimationFrame(tick);
  });
  pointer("pointerup", 600, 400);
  frames.sort((a, b) => a - b);
  return { label, frames: frames.length, p50Ms: +frames[frames.length >> 1].toFixed(1),
    p95Ms: +frames[Math.floor(frames.length * 0.95)].toFixed(1), over25ms: frames.filter((f) => f > 25).length };
}
(async () => {
  await wait(1500);
  window.addPieces();
  const reports = [];
  // Pan right after load, then again after the page has sat idle, to catch slowdowns that build up.
  for (const [label, idleMs] of [["fresh", 0], ["after 12 s", 12000], ["after 24 s", 12000]]) {
    await wait(idleMs);
    reports.push({ zoom: 1, ...(await pan(label, 2500)) });
  }
  await key("=" ); await key("="); await key("="); await key("="); await key("=");
  await wait(500);
  reports.push({ zoom: 3, ...(await pan("zoomed", 2500)) });
  await wait(12000);
  reports.push({ zoom: 3, ...(await pan("zoomed after 12 s", 2500)) });
  document.querySelectorAll(".board-target").forEach((el) => el.remove());
  await wait(12000);
  reports.push({ zoom: 3, ...(await pan("zoomed, no build spots, after 12 s", 2500)) });
  await fetch("/result", { method: "POST", body: JSON.stringify({ variant: "${variant}", reports }) });
})();
</script>`;

const bundles = { working: await bundle("working"), HEAD: await bundle("HEAD") };
const results = [];
for (const variant of process.env.PAN_VARIANTS?.split(",") ?? ["working"]) {
  let done;
  const result = new Promise((resolve) => { done = resolve; });
  const server = createServer(async (request, response) => {
    const [name, ext] = request.url.slice(1).split(".");
    if (bundles[name] && (ext === "js" || ext === "css")) {
      response.writeHead(200, { "Content-Type": ext === "js" ? "text/javascript" : "text/css" }).end(bundles[name][ext]);
      return;
    }
    if (request.method === "POST" && request.url === "/result") {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      response.end();
      done(JSON.parse(Buffer.concat(chunks).toString()));
      return;
    }
    response.writeHead(200, { "Content-Type": "text/html" }).end(page(variant));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const profile = await mkdtemp(join(tmpdir(), "pan-firefox-"));
  const browser = spawn(firefox, [...(process.env.PAN_HEADED ? [] : ["-headless"]), "-no-remote", "-profile", profile, "--width", "1280", "--height", "800",
    `http://127.0.0.1:${server.address().port}`], { windowsHide: true, stdio: "ignore" });
  let timeout;
  try {
    results.push(await Promise.race([result, new Promise((_, reject) => {
      browser.once("error", reject);
      // A visible Firefox hands off to its main process and its launcher exits at once, so only
      // treat an early exit as a failure in headless mode.
      if (!process.env.PAN_HEADED) browser.once("exit", (code) => reject(new Error(`Firefox exited before reporting (${code})`)));
      timeout = setTimeout(() => reject(new Error("Firefox did not report within 120 seconds")), 120_000);
    })]));
  } finally {
    clearTimeout(timeout);
    server.close();
    if (browser.pid && browser.exitCode === null) await new Promise((resolve) => { browser.once("exit", resolve); browser.kill(); });
    // A visible Firefox can outlive the launcher and keep the profile locked; leave it for the OS then.
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
}
for (const { variant, reports } of results) for (const r of reports) console.log(JSON.stringify({ variant, ...r }));
