import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const profile = await mkdtemp(join(tmpdir(), "firefox-match-"));
const headed = process.argv.includes("--headed");
const skipEntrance = process.argv.includes("--skip-entrance");
const coldBrowser = process.argv.includes("--cold-browser");
const profileOption = process.argv.find((argument) => argument.startsWith("--profile-output="));
const profileOutput = profileOption && resolve(profileOption.slice("--profile-output=".length));
const args = process.argv.slice(2).filter((argument) =>
  !["--headed", "--skip-entrance", "--cold-browser", profileOption].includes(argument));
const browser = spawn(args[0] ?? "firefox",
  [...(headed ? [] : ["-headless"]), "-no-remote", "-profile", profile, "--remote-debugging-port", "0",
    "--width", "1280", "--height", "800"],
  {
    windowsHide: true, stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, ...(profileOutput && {
      MOZ_PROFILER_STARTUP: "1",
      MOZ_PROFILER_STARTUP_INTERVAL: "1",
      MOZ_PROFILER_STARTUP_FILTERS: "GeckoMain,Compositor,Renderer,RenderBackend",
      MOZ_PROFILER_SHUTDOWN: profileOutput,
    }) },
  });
let socket;
try {
  const endpoint = await new Promise((resolve, reject) => {
    let output = "";
    browser.stderr.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/WebDriver BiDi listening on (ws:\/\/[^\s]+)/);
      if (match) resolve(match[1]);
    });
    browser.once("error", reject);
    browser.once("exit", () => reject(new Error(output)));
  });
  socket = new WebSocket(`${endpoint}/session`);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let id = 0;
  const calls = new Map();
  socket.addEventListener("message", ({ data }) => {
    const reply = JSON.parse(data);
    const call = calls.get(reply.id);
    if (!call) return;
    calls.delete(reply.id);
    if (reply.type === "error") call.reject(new Error(reply.message));
    else call.resolve(reply.result);
  });
  function send(method, params) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Timed out: ${method}`)), 8000);
      calls.set(++id, {
        resolve: (value) => { clearTimeout(timeout); resolve(value); },
        reject: (error) => { clearTimeout(timeout); reject(error); },
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  await send("session.new", { capabilities: {} });
  const { context } = await send("browsingContext.create", { type: "tab" });
  // Keep Firefox's own startup tasks out of the fresh-match measurement.
  if (!coldBrowser) await sleep(10000);
  await send("browsingContext.navigate", { context,
    url: `${args[1] ?? "http://127.0.0.1:5173"}/?god=1&match=firefox-pan-${Date.now()}`, wait: "complete" });
  async function evaluate(expression) {
    const result = await send("script.evaluate", { expression, target: { context }, awaitPromise: true });
    if (result.type === "exception") throw new Error(result.exceptionDetails.text);
    return result.result.value;
  }
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await evaluate(`Boolean(document.querySelector(".new-game-start:enabled"))`)) break;
    if (attempt === 99) throw new Error(await evaluate("document.body.innerText"));
    await sleep(100);
  }
  const pointerMove = (x, y, duration = 0) => ({ type: "pointerMove", x, y, duration, origin: "viewport" });
  if (!coldBrowser) {
    // Load the WebDriver mouse helper while the lobby is still open.
    await send("input.performActions", { context, actions: [{ type: "pointer", id: "mouse",
      parameters: { pointerType: "mouse" }, actions: [pointerMove(630, 400)] }] });
  }
  if (skipEntrance) {
    await evaluate(`(() => {
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        return animate.call(this, frames, this.matches(".board-panel, .board-entrance-cover") ? 0 : options);
      };
    })()`);
  }
  await evaluate(`document.querySelector(".new-game-start").click()`);
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await evaluate(`Boolean(document.querySelector(".board-target"))`)) break;
    if (attempt === 99) throw new Error(await evaluate("document.body.innerText"));
    await sleep(50);
  }
  await evaluate(`(() => {
    window.canvasClears = 0;
    window.canvasDraws = [];
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    const restore = CanvasRenderingContext2D.prototype.restore;
    let depth = 0;
    let started;
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      if (this.canvas.matches(".board-scene canvas")) {
        window.canvasClears++;
        started = performance.now();
      }
      return clear.apply(this, args);
    };
    const save = CanvasRenderingContext2D.prototype.save;
    CanvasRenderingContext2D.prototype.save = function () {
      if (started !== undefined && this.canvas.matches(".board-scene canvas")) depth++;
      return save.call(this);
    };
    CanvasRenderingContext2D.prototype.restore = function () {
      restore.call(this);
      if (started !== undefined && this.canvas.matches(".board-scene canvas") && --depth === 0) {
        window.canvasDraws.push({ end: performance.now(), ms: performance.now() - started });
        started = undefined;
      }
    };
  })()`);
  async function sample(label) {
    await evaluate(`(() => {
      performance.mark("match-gesture-${label}-start");
      window.sampleFrames = [];
      window.canvasClears = 0;
      window.canvasDraws = [];
      let previous = performance.now();
      function tick(now) {
        window.sampleFrames.push({ end: now, ms: Math.max(0, now - previous) });
        previous = now;
        window.frameHandle = requestAnimationFrame(tick);
      }
      window.frameHandle = requestAnimationFrame(tick);
    })()`);
    await send("input.performActions", { context, actions: [{ type: "pointer", id: "mouse",
      parameters: { pointerType: "mouse" }, actions: [pointerMove(630, 400), { type: "pointerDown", button: 0 },
        pointerMove(780, 470, 450), pointerMove(630, 400, 450), { type: "pointerUp", button: 0 }] }] });
    await send("input.performActions", { context, actions: [{ type: "wheel", id: "wheel", actions: [
      { type: "scroll", x: 630, y: 400, deltaX: 0, deltaY: -450, duration: 450, origin: "viewport" },
      { type: "pause", duration: 160 },
      { type: "scroll", x: 630, y: 400, deltaX: 0, deltaY: 450, duration: 450, origin: "viewport" },
    ] }] });
    await sleep(200);
    return JSON.parse(await evaluate(`(() => {
      cancelAnimationFrame(window.frameHandle);
      performance.mark("match-gesture-${label}-end");
      const samples = window.sampleFrames.slice(1);
      const frames = samples.map(({ ms }) => ms).sort((a, b) => a - b);
      const worst = samples.reduce((longest, sample) => sample.ms > longest.ms ? sample : longest);
      const slowFramesAfterDraw = samples.filter(({ end, ms }) => ms > 25 &&
        canvasDraws.some(draw => draw.end >= end - ms && draw.end <= end + 1)).length;
      return JSON.stringify({ frames: frames.length, p95Ms: frames[Math.floor(frames.length * .95)],
        worstMs: worst.ms, worstAtMs: worst.end - samples[0].end,
        over25ms: frames.filter(ms => ms > 25).length, canvasClears,
        canvasDrawMs: canvasDraws.map(draw => draw.ms), slowFramesAfterDraw, targets: document.querySelectorAll(".board-target").length });
    })()`));
  }
  const fresh = await sample("fresh");
  await sleep(15000);
  const later = await sample("later");
  const dot = JSON.parse(await evaluate(`(() => {
    const targets = [...document.querySelectorAll(".board-target")];
    const distance = target => {
      const rect = target.getBoundingClientRect();
      return Math.hypot(rect.left + rect.width / 2 - innerWidth / 2, rect.top + rect.height / 2 - innerHeight / 2);
    };
    const target = targets.sort((a, b) => distance(a) - distance(b))[0];
    const ring = target.querySelector(".board-target-ring");
    const dot = getComputedStyle(target, "::after");
    return JSON.stringify({ target: target.dataset.buildTarget, dotLeft: dot.left, dotTop: dot.top,
      dotTranslate: dot.translate, dotSize: [dot.width, dot.height],
      ringLeft: getComputedStyle(ring).left, ringTop: getComputedStyle(ring).top,
      ringTranslate: getComputedStyle(ring).translate });
  })()`));
  console.log(JSON.stringify({ browser: await evaluate("navigator.userAgent"), headed, skipEntrance, coldBrowser, fresh, later, dot }, null, 2));
  if (profileOutput) {
    const exited = new Promise((resolve) => browser.once("exit", resolve));
    await send("browser.close", {}).catch(() => undefined);
    await exited;
  }
} finally {
  socket?.close();
  if (browser.pid && browser.exitCode === null) {
    await new Promise(resolve => {
      browser.once("exit", resolve);
      browser.kill();
    });
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
