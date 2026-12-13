// README-Animationen aus der echten Oberfläche: Vite + Edge (headless) + simuliertes Backend (mock.js),
// Eingaben als echte Stift-/Maus-Ereignisse, Aufnahme als Einzelbilder (CDP captureScreenshot, virtuelle Uhr) → GIF in docs/readme/.
// Kein Screencast: der bremst den Renderer so, dass Pointer-Lücken >0,5 s die Form-Erkennung beim Schreiben auslösen.
// Aufruf: npm install && npm run record [-- szene …]   (ohne Szene: alle)
import { chromium } from "playwright-core";
import gifenc from "gifenc";
const { GIFEncoder, quantize, applyPalette } = gifenc;
import pngjs from "pngjs";
const { PNG } = pngjs;
import { createServer } from "vite";
import { mkdirSync, writeFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const OUT = fileURLToPath(new URL("../../docs/readme/", import.meta.url));
const VIEW = { width: 1200, height: 720 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Start ----------
const DOC = { zoom: 1, left: 0, top: 0, layer: 3, mouse: "lasso", pen: "pen" };
const file = (name) => ({ path: `C:\\Uni\\${name}`, ...DOC });

async function open(browser, { files = ["Mechanik.pdf"], theme = "dark", split = false, side = true, mock } = {}) {
  const page = await browser.newPage({ viewport: VIEW, locale: "de-DE", colorScheme: theme === "light" ? "light" : "dark" });
  page.on("pageerror", (e) => console.log("pageerror:", e.message));
  await page.addInitScript({ path: fileURLToPath(new URL("mock.js", import.meta.url)) });
  for (const m of [mock ?? []].flat()) await page.addInitScript({ path: fileURLToPath(new URL(m, import.meta.url)) });
  await page.addInitScript((s) => {
    if (sessionStorage.getItem("demo")) return;
    sessionStorage.setItem("demo", "1");
    localStorage.clear();
    localStorage.setItem("pdfnote.tour", "1");
    localStorage.setItem("pdfnote.settings", JSON.stringify({
      lasso: { pointerType: "pen", buttons: 2 }, eraser: { pointerType: "pen", buttons: 32 }, smooth: 0, auto: true, theme: s.theme, side: s.side,
      preload: 25, preloadHidden: 5, memMb: 1024,
    }));
    localStorage.setItem("pdfnote.session", JSON.stringify(s.session));
  }, {
    theme, side,
    session: { files: files.map(file), panes: [0, split ? 1 : null], split, side, active: 0, ratio: 0.5 },
  });
  await page.goto(url);
  await page.waitForSelector('[data-page="0"] img');
  await sleep(800);
  return page;
}

// ---------- Eingabe ----------
/** Seitenkoordinate (pt) → Bildschirm (px) */
async function at(page, index, x, y) {
  const r = await page.locator(`[data-page="${index}"]`).first().boundingBox();
  const k = r.width / 595;
  return [r.x + x * k, r.y + y * k];
}

/** Catmull-Rom durch die Stützpunkte, `n` Zwischenpunkte je Abschnitt */
function smooth(pts, n = 8) {
  if (pts.length < 3) return pts;
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((d) => 0.5 * (2 * p1[d] + (-p0[d] + p2[d]) * t + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * t2 + (-p0[d] + 3 * p1[d] - 3 * p2[d] + p3[d]) * t3)));
    }
  }
  out.push(pts.at(-1));
  return out;
}

function pointer(page) {
  let cdp;
  const send = async (type, x, y, o = {}) => {
    cdp ??= await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchMouseEvent", {
      type, x, y, button: type === "mouseMoved" && !o.down ? "none" : "left", buttons: o.down || type === "mousePressed" ? 1 : 0, clickCount: 1,
      pointerType: o.pen ? "pen" : "mouse", force: o.pen ? o.force ?? 0.5 : undefined, modifiers: o.shift ? 8 : 0,
    });
  };
  return {
    /** Strich in Bildschirm-px mit Tempo `speed` px/s; `hold` = am Ende ruhen (Form-Erkennung) */
    async stroke(pts, { pen = true, speed = 700, hold = 0, shift = false } = {}) {
      const path = [];
      for (let i = 0; i < pts.length; i++) {
        if (!i) { path.push(pts[0]); continue; }
        const [ax, ay] = pts[i - 1], [bx, by] = pts[i], n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 6));
        for (let k = 1; k <= n; k++) path.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n]);
      }
      const dt = 1000 / (speed / 6);
      await send("mouseMoved", ...path[0], { pen });
      await send("mousePressed", ...path[0], { pen, force: 0.3, shift });
      let acc = 0;
      for (let i = 1; i < path.length; i++) {
        const f = 0.45 + 0.25 * Math.sin((i / path.length) * Math.PI);
        await send("mouseMoved", ...path[i], { pen, down: true, force: f, shift });
        if ((acc += dt) >= FRAME) await tick((acc = 0, FRAME), false);
      }
      if (hold) await wait(hold);
      await send("mouseReleased", ...path.at(-1), { pen, shift });
      await tick(FRAME);
    },
    async move(x, y, ms = 400) {
      const [fx, fy] = this.pos ?? [x, y];
      const n = Math.max(1, Math.round(ms / 16));
      for (let i = 1; i <= n; i++) {
        const t = i / n, e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
        await send("mouseMoved", fx + (x - fx) * e, fy + (y - fy) * e);
        if (i % 2 === 0 || i === n) await tick(32);
      }
      this.pos = [x, y];
    },
    async click(x, y, ms = 400) {
      await this.move(x, y, ms);
      await send("mousePressed", x, y);
      await tick(80);
      await send("mouseReleased", x, y);
      await tick(FRAME);
    },
    async drag(pts, ms = 600) {
      await this.move(...pts[0]);
      await send("mousePressed", ...pts[0]);
      const path = smooth(pts, 2);
      const n = Math.max(2, Math.round(ms / 16));
      for (let i = 1; i <= n; i++) {
        const p = path[Math.round((i / n) * (path.length - 1))];
        await send("mouseMoved", ...p, { down: true });
        if (i % 2 === 0) await tick(32);
      }
      await send("mouseReleased", ...pts.at(-1));
      await tick(FRAME);
      this.pos = pts.at(-1);
    },
  };
}

/** Handschrift: einfache Schreibschrift (x nach rechts, y: 0 Grundlinie, −1 Mittellänge), Buchstaben verbunden */
const GLYPHS = {
  w: [[[0, -1], [0.2, 0], [0.45, -0.75], [0.7, 0], [0.95, -1]], 1.05],
  i: [[[0, -0.15], [0.15, -1], [0.12, -0.3], [0.22, 0], [0.38, -0.15]], 0.42, [[0.15, -1.55], [0.17, -1.5]]],
  c: [[[0.05, -0.15], [0.55, -0.85], [0.35, -1], [0.07, -0.7], [0.07, -0.2], [0.3, 0], [0.62, -0.2]], 0.7],
  h: [[[0, -0.15], [0.3, -1.6], [0.35, -2.1], [0.2, -2.05], [0.12, -1.2], [0.06, 0], [0.18, -0.75], [0.45, -1], [0.58, -0.6], [0.58, 0], [0.75, -0.15]], 0.8],
  t: [[[0, -0.15], [0.22, -1.8], [0.16, -0.3], [0.3, 0], [0.48, -0.15]], 0.55, [[-0.05, -1.15], [0.48, -1.2]]],
  g: [[[0.05, -0.15], [0.55, -0.85], [0.3, -1], [0.06, -0.7], [0.1, -0.2], [0.35, -0.15], [0.56, -0.9], [0.56, 0.4], [0.42, 0.9], [0.12, 0.85], [0.06, 0.6], [0.3, 0.3], [0.75, 0]], 0.8],
  "!": [[[0.15, -1.95], [0.1, -0.5]], 0.35, [[0.09, -0.08], [0.1, -0.02]]],
  " ": [null, 0.5],
  o: [[[0.05, -0.15], [0.5, -0.95], [0.25, -1], [0.05, -0.6], [0.2, 0], [0.48, -0.25], [0.5, -0.9], [0.75, -0.85]], 0.8],
  k: [[[0, -0.15], [0.3, -1.6], [0.35, -2.1], [0.2, -2.05], [0.12, -1.2], [0.06, 0], [0.1, -0.6], [0.5, -1], [0.55, -0.8], [0.2, -0.55], [0.5, 0], [0.7, -0.15]], 0.8],
  "✓": [[[0, -0.6], [0.3, -0.1], [0.9, -1.5]], 1],
};
async function write(ptr, text, x, y, em = 14, o = {}) {
  let cx = x, main = [];
  const flush = async () => (main.length && (await ptr.stroke(smooth(main, 6), { speed: 420, ...o })), (main = []));
  const extras = [];
  for (const ch of text) {
    const [pts, adv, extra] = GLYPHS[ch];
    if (!pts || ch === "!") await flush();
    if (pts) main.push(...pts.map(([gx, gy]) => [cx + gx * em, y + gy * em]));
    if (ch === "!") await flush();
    if (extra) extras.push(extra.map(([gx, gy]) => [cx + gx * em, y + gy * em]));
    cx += adv * em;
  }
  await flush();
  for (const e of extras) await ptr.stroke(e, { speed: 200, ...o });
}

/** grob gezeichnete Ellipse (mit Zittern), Start oben links */
const wobblyEllipse = (cx, cy, rx, ry, turns = 1.08) =>
  Array.from({ length: 28 }, (_, i) => {
    const a = -2.4 + (i / 27) * Math.PI * 2 * turns, j = 1 + 0.06 * Math.sin(i * 1.7);
    return [cx + Math.cos(a) * rx * j, cy + Math.sin(a) * ry * j];
  });

const center = async (page, sel) => {
  const r = await (typeof sel === "string" ? page.locator(sel) : sel).first().boundingBox();
  return [r.x + r.width / 2, r.y + r.height / 2];
};
const caption = (page, t) => page.evaluate((s) => window.__caption(s), t);
const key = async (page, k, ms = 250) => (await page.keyboard.press(k), wait(ms));

// ---------- Szenen ----------
const SCENES = {
  async handschrift(page) {
    const ptr = pointer(page);
    await caption(page, "Mit Stift oder Maus direkt in jede PDF schreiben");
    await wait(600);
    await key(page, "q");
    await write(ptr, "wichtig!", ...(await at(page, 0, 402, 146)), 15);
    await wait(250);
    const [ax, ay] = await at(page, 0, 396, 136), [bx, by] = await at(page, 0, 364, 140);
    await ptr.stroke(smooth([[ax, ay], [(ax + bx) / 2, ay + 5], [bx, by]]), { speed: 500 });
    await ptr.stroke([[bx + 8, by - 8], [bx, by], [bx + 10, by + 6]], { speed: 400 });
    await wait(700);

    await caption(page, "Textmarker rastet auf den Zeilen ein");
    await key(page, "Shift+q");
    const [m0x, m0y] = await at(page, 0, 64, 357), [m1x] = await at(page, 0, 527, 357);
    await ptr.stroke([[m0x, m0y + 2], [(m0x + m1x) / 2, m0y - 1], [m1x, m0y + 3]], { speed: 900 });
    await wait(900);

    await caption(page, "Form-Erkennung: Stift kurz ruhen lassen → saubere Form");
    await key(page, "w");
    const [cx, cy] = await at(page, 0, 272, 321);
    await ptr.stroke(smooth(wobblyEllipse(cx, cy, 72, 32)), { speed: 600, hold: 900 });
    await wait(500);
    await key(page, "e");
    const [r0x, r0y] = await at(page, 0, 56, 231), [r1x, r1y] = await at(page, 0, 182, 262);
    await ptr.stroke([[r0x, r0y], [r1x - 2, r0y + 3], [r1x + 2, r1y], [r0x + 3, r1y - 2], [r0x - 1, r0y + 5]], { speed: 600, hold: 900 });
    await wait(900);

    await caption(page, "Strg+S – alles steht in der PDF selbst, keine Zusatzdateien");
    await key(page, "Control+s", 2200);
  },

  async formen(page) {
    const ptr = pointer(page);
    ptr.pos = [700, 400];
    await caption(page, "Seitenleiste: Klick springt zur Seite");
    await ptr.click(...(await center(page, '[data-thumb="2"]')), 700);
    await wait(900);
    await caption(page, "Koordinatensysteme und 3D-Körper aufziehen");
    await key(page, "x");
    await ptr.drag([await at(page, 2, 90, 250), await at(page, 2, 300, 420)], 700);
    await wait(500);
    await key(page, "b");
    await ptr.drag([await at(page, 2, 350, 270), await at(page, 2, 490, 410)], 700);
    await wait(700);
    await caption(page, "Auswählen: verschieben und an den Griffen skalieren");
    await ptr.click(...(await at(page, 2, 352, 380)));
    await wait(500);
    const grips = await page.$$eval("[data-handle]", (els) => els.map((e) => { const r = e.getBoundingClientRect(); return [e.dataset.handle, r.x + r.width / 2, r.y + r.height / 2]; }));
    const g = (n) => grips.find((q) => q[0] === n)?.slice(1);
    const se = g("se") ?? g("br");
    if (se) { await ptr.drag([se, [se[0] + 40, se[1] + 40]], 600); await wait(400); }
    const c = await at(page, 2, 440, 400);
    await ptr.drag([c, [c[0] - 30, c[1] + 50]], 700);
    await wait(400);
    await key(page, "Escape", 1200);
  },

  async seiten(page) {
    const ptr = pointer(page);
    ptr.pos = [700, 400];
    await caption(page, "Seiten einfügen: leer, liniert, kariert, Punkte, Markdown …");
    await ptr.click(...(await center(page, '[aria-label="Seite einfügen"]')), 700);
    await wait(600);
    const item = page.getByRole("button", { name: "Kariert" });
    await ptr.move(...(await center(page, item)), 500);
    await item.click();
    await wait(1200);
    await ptr.click(...(await center(page, '[data-thumb="1"]')), 600);
    await wait(900);
    await caption(page, "Klicken und tippen → Textfeld");
    await key(page, "a");
    await ptr.click(...(await at(page, 1, 70, 90)));
    await wait(300);
    for (const ch of "Lösung Aufgabe 1:  D = F / s = 2 N / 0,04 m = 50 N/m") { await page.keyboard.type(ch); await tick(55); }
    await wait(500);
    await caption(page, "… und mit dem Stift weiterrechnen");
    await key(page, "Escape");
    await write(ptr, "ok ✓", ...(await at(page, 1, 90, 150)), 16);
    await wait(1200);
  },

  async tabs(page) {
    const ptr = pointer(page);
    ptr.pos = [600, 400];
    await caption(page, "Tabs und Split View: zwei PDFs nebeneinander");
    await wait(1500);
    await caption(page, "Strg+F: Volltextsuche, Enter springt zum nächsten Treffer");
    await key(page, "Control+f", 400);
    for (const ch of "Schwingung") { await page.keyboard.type(ch); await tick(70); }
    await wait(800);
    await key(page, "Enter", 700);
    await key(page, "Enter", 700);
    await key(page, "Enter", 1200);
  },
};

const OPTS = { tabs: { files: ["Mechanik.pdf", "Paper.pdf"], split: true } };

// weitere Szenen: scenes/<name>.mjs mit `export default async (page, h) => …` und optional `export const opts`
// (opts wie bei open(); `mock: "mock-<name>.js"` lädt eine Backend-Erweiterung, siehe window.__demo in mock.js)
const h = { pointer, at, write, smooth, wobblyEllipse, center, caption, key, wait, tick, sleep };
for (const f of readdirSync(new URL("scenes/", import.meta.url)).filter((f) => f.endsWith(".mjs"))) {
  const m = await import(new URL(`scenes/${f}`, import.meta.url));
  const name = f.slice(0, -4);
  SCENES[name] = (page) => m.default(page, h);
  if (m.opts) OPTS[name] = m.opts;
}

// ---------- Aufnahme → GIF ----------
// Einzelbilder mit virtueller Uhr: Live-Screencast bremst den Renderer so stark (Lücken bis 450 ms),
// dass die Form-Erkennung (Stift 500 ms ruhig) mitten im Schreiben auslöst.
const FRAME = 40;
let rec = null;
/** virtuelle Zeit `ms` weiter (real warten, wenn `real`), dann ein Bild mit dieser Dauer */
async function tick(ms, real = true) {
  if (real) await sleep(ms);
  if (!rec) return;
  const { data } = await rec.cdp.send("Page.captureScreenshot", { format: "png" });
  if (rec.frames.at(-1)?.data === data) rec.frames.at(-1).ms += ms;
  else rec.frames.push({ data, ms });
}
async function wait(ms) {
  for (let t = 0; t < ms; t += FRAME) await tick(Math.min(FRAME, ms - t));
}

async function record(page, fn) {
  rec = { cdp: await page.context().newCDPSession(page), frames: [] };
  await tick(0, false);
  await fn(page);
  await wait(1500); // Endbild stehen lassen
  const { frames } = rec;
  rec = null;
  return frames;
}

function toGif(frames, out) {
  const decoded = frames.filter((f) => f.ms > 0).map((f) => ({ px: PNG.sync.read(Buffer.from(f.data, "base64")), ms: f.ms }));
  if (process.env.DUMP) decoded.forEach((d, i) => (i % 25 === 0 || i === decoded.length - 1) && writeFileSync(`${process.env.DUMP}/${i}.png`, PNG.sync.write(d.px)));
  const { width: w, height: h } = decoded[0].px;
  // eine Palette für alle Bilder (Stichprobe), Index 255 = durchsichtig (unverändert ggü. Vorbild)
  const sample = new Uint8Array(w * h * 4 * Math.min(6, decoded.length));
  decoded.filter((_, i) => i % Math.ceil(decoded.length / 6) === 0).slice(0, 6).forEach((d, i) => sample.set(d.px.data, i * w * h * 4));
  const palette = quantize(sample, 255);
  while (palette.length < 255) palette.push([0, 0, 0]);
  palette.push([255, 0, 255]);
  const gif = GIFEncoder();
  let prev;
  decoded.forEach((d, i) => {
    const idx = applyPalette(d.px.data, palette.slice(0, 255));
    const draw = new Uint8Array(idx);
    if (prev) for (let k = 0; k < idx.length; k++) if (idx[k] === prev[k]) draw[k] = 255;
    gif.writeFrame(draw, w, h, i ? { delay: d.ms, transparent: true, transparentIndex: 255, dispose: 1 } : { palette, delay: d.ms, repeat: 0 });
    prev = idx;
  });
  gif.finish();
  writeFileSync(out, gif.bytes());
  console.log(`${out}: ${decoded.length} Bilder, ${(gif.bytes().length / 1e6).toFixed(1)} MB`);
}

// ---------- Ablauf ----------
const server = await createServer({ root, logLevel: "error", server: { port: 1420, strictPort: false } });
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ channel: "msedge" });
mkdirSync(OUT, { recursive: true });
try {
  for (const name of process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SCENES)) {
    const opts = OPTS[name] ?? {};
    const page = await open(browser, opts);
    toGif(await record(page, SCENES[name]), `${OUT}${name}.gif`);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
