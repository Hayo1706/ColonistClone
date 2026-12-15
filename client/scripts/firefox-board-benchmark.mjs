import { spawn } from "node:child_process";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const firefox = process.argv[2] ?? "firefox";
const css = await readFile(new URL("../src/board/hex-board.css", import.meta.url), "utf8");
const { outputFiles } = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
    loader: "tsx",
    contents: `
      import React from "react";
      import { createRoot } from "react-dom/client";
      import { flushSync } from "react-dom";
      import { ActivityLog } from "./src/players/scoreboard/ActivityLog";
      const root = createRoot(document.querySelector("#log"));
      window.measureLog = (size, open) => {
        const players = [{ id: "p1", name: "Player 1" }];
        const entries = Array.from({ length: size }, (_, id) => ({
          id, turn: Math.floor(id / 3), message: "Player 1 received 2 lumber and 1 brick.",
          mentions: [{ playerId: "p1", start: 0, end: 8 }],
        }));
        const render = (turn) => flushSync(() => root.render(
          <ActivityLog entries={entries.map(entry => ({ ...entry }))} players={players} currentTurn={turn} />
        ));
        render(1);
        const toggle = document.querySelector(".activity-log button");
        if ((toggle.getAttribute("aria-expanded") === "true") !== open) flushSync(() => toggle.click());
        const start = performance.now();
        for (let turn = 2; turn < 102; turn++) render(turn);
        return { ms: +(performance.now() - start).toFixed(1), rows: document.querySelectorAll(".activity-log li").length };
      };
    `,
  },
  bundle: true,
  loader: { ".png": "dataurl" },
  write: false,
  outdir: "benchmark",
  define: { "process.env.NODE_ENV": '"production"' },
  jsx: "automatic",
});
const logScript = outputFiles.find(file => file.path.endsWith(".js")).text;
const logCss = outputFiles.find(file => file.path.endsWith(".css")).text;
const profile = await mkdtemp(join(tmpdir(), "board-firefox-"));
const html = `<!doctype html><meta charset="utf-8"><style>${css}${logCss}
body{margin:0;background:#075c95;--accent-gold:#f4d781}
#board{position:absolute;inset:0;--board-hex-radius:96px}
</style><div id="board"></div><div class="activity" id="log"></div><script src="/log.js"></script><script>
const board = document.querySelector("#board");
const reports = [];
function targets(count) {
  board.replaceChildren(...Array.from({ length: count }, (_, i) => {
    const button = document.createElement("button");
    button.className = "board-target board-target--direct";
    const ring = document.createElement("span");
    ring.className = "board-target-ring";
    button.append(ring);
    button.style.left = (40 + i % 10 * 57) + "px";
    button.style.top = (40 + Math.floor(i / 10) * 55) + "px";
    return button;
  }));
}
function sample(label, duration, pan) {
  return new Promise(resolve => {
    const frames = [];
    let start, previous;
    function frame(now) {
      start ??= now;
      if (previous !== undefined) frames.push(now - previous);
      previous = now;
      if (pan) board.style.transform = "translateX(" + Math.sin(now / 170) * 28 + "px)";
      if (now - start < duration) return requestAnimationFrame(frame);
      frames.sort((a, b) => a - b);
      reports.push({ label, frames: frames.length, p95Ms: +frames[Math.floor(frames.length * .95)].toFixed(1),
        over25ms: frames.filter(ms => ms > 25).length });
      resolve();
    }
    requestAnimationFrame(frame);
  });
}
(async () => {
  targets(8);
  await sample("fresh", 2500, true);
  await new Promise(resolve => setTimeout(resolve, 8500));
  await sample("after 11 seconds", 2500, true);
  targets(65);
  await sample("busy board", 4000, true);
  const log = { freshOpen: measureLog(8, true), lateOpen: measureLog(100, true), lateClosed: measureLog(100, false) };
  await fetch("/result", { method:"POST", body: JSON.stringify({ browser:navigator.userAgent, reports, log }) });
})();
</script>`;
let done;
const result = new Promise((resolve) => { done = resolve; });
const server = createServer(async (request, response) => {
  if (request.url === "/log.js") {
    response.writeHead(200, { "Content-Type": "text/javascript" }).end(logScript);
    return;
  }
  if (request.method === "POST" && request.url === "/result") {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    response.end();
    done(JSON.parse(Buffer.concat(chunks).toString()));
    return;
  }
  response.writeHead(200, { "Content-Type": "text/html" }).end(html);
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const browser = spawn(firefox, ["-headless", "-no-remote", "-profile", profile, `http://127.0.0.1:${server.address().port}`],
  { windowsHide: true, stdio: "ignore" });
let timeout;
try {
  const report = await Promise.race([
    result,
    new Promise((_, reject) => {
      browser.once("error", reject);
      browser.once("exit", (code) => reject(new Error(`Firefox exited before reporting (${code})`)));
      timeout = setTimeout(() => reject(new Error("Firefox did not report within 45 seconds")), 45_000);
    }),
  ]);
  console.log(JSON.stringify(report, null, 2));
} finally {
  clearTimeout(timeout);
  server.close();
  if (browser.pid && browser.exitCode === null) {
    await new Promise(resolve => {
      browser.once("exit", resolve);
      browser.kill();
    });
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
