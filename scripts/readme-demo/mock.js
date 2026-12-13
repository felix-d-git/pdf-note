// Simuliertes Tauri-Backend für die README-Aufnahmen (läuft als Init-Skript vor der App im Browser).
// Seiten werden hier per Canvas gezeichnet; Textpositionen kommen aus demselben Layout (Marker rastet ein, Suche trifft).
(() => {
  const A4 = [595, 842];
  const SERIF = '"Times New Roman", Georgia, serif';
  const SANS = 'Arial, "Segoe UI", sans-serif';
  const measure = new OffscreenCanvas(1, 1).getContext("2d");
  const fontOf = (l) => `${l.bold ? "bold " : ""}${l.italic ? "italic " : ""}${l.size}px ${l.sans ? SANS : SERIF}`;

  /** Fließtext umbrechen → Zeilen mit Grundlinie y */
  function para(out, text, y, o = {}) {
    const size = o.size ?? 11, x = o.x ?? 64, w = o.w ?? 467, lh = size * 1.45;
    measure.font = fontOf({ size, ...o });
    let line = "";
    for (const word of text.split(" ")) {
      const t = line ? `${line} ${word}` : word;
      if (measure.measureText(t).width > w && line) {
        out.push({ text: line, x, y, size, ...o });
        y += lh;
        line = word;
      } else line = t;
    }
    if (line) out.push({ text: line, x, y, size, ...o });
    return y + lh + (o.gap ?? 6);
  }

  const DOCS = {
    "Mechanik.pdf": [
      (L, F) => {
        L.push({ text: "Physik I – Mechanik", x: 64, y: 70, size: 10, sans: true, color: "#6b7280" });
        L.push({ text: "Kapitel 3", x: 64, y: 120, size: 13, sans: true, color: "#2563eb", bold: true });
        L.push({ text: "Harmonische Schwingungen", x: 64, y: 150, size: 24, bold: true });
        let y = para(L, "Ein Körper, der um eine stabile Ruhelage hin- und herschwingt, führt eine Schwingung aus. Wirkt eine rücktreibende Kraft, die proportional zur Auslenkung ist, so spricht man von einer harmonischen Schwingung.", 190);
        y = para(L, "3.1 Federpendel", y + 8, { size: 14, bold: true, sans: true });
        y = para(L, "Für eine Masse m an einer Feder mit der Federkonstanten D gilt nach dem Hookeschen Gesetz die Bewegungsgleichung", y);
        L.push({ text: "m · x″(t) = − D · x(t)", x: 210, y: y + 10, size: 15, italic: true });
        y += 44;
        y = para(L, "Die Lösung ist eine Sinusfunktion mit der Kreisfrequenz ω = √(D/m). Die Schwingungsdauer hängt nicht von der Amplitude ab.", y);
        F.push({ kind: "wave", x: 64, y: y + 6, w: 467, h: 150 });
        y += 176;
        L.push({ text: "Abb. 3.1: Auslenkung x(t) eines Federpendels", x: 64, y, size: 9, italic: true, color: "#4b5563" });
        para(L, "Energie: Die Gesamtenergie bleibt erhalten und wechselt periodisch zwischen kinetischer und potentieller Energie.", y + 28);
        L.push({ text: "– 12 –", x: 284, y: 800, size: 9, color: "#6b7280" });
      },
      (L, F) => {
        L.push({ text: "Physik I – Mechanik", x: 64, y: 70, size: 10, sans: true, color: "#6b7280" });
        let y = para(L, "3.2 Gedämpfte Schwingung", 120, { size: 14, bold: true, sans: true });
        y = para(L, "In realen Systemen verliert die Schwingung durch Reibung Energie. Die Amplitude nimmt exponentiell ab, die Bewegungsgleichung erhält einen Dämpfungsterm proportional zur Geschwindigkeit.", y);
        F.push({ kind: "damped", x: 64, y: y + 6, w: 467, h: 140 });
        y += 170;
        y = para(L, "3.3 Erzwungene Schwingung und Resonanz", y + 10, { size: 14, bold: true, sans: true });
        para(L, "Wird ein schwingungsfähiges System periodisch angeregt, so schwingt es nach dem Einschwingen mit der Erregerfrequenz. Nahe der Eigenfrequenz wird die Amplitude maximal: Resonanz.", y);
        L.push({ text: "– 13 –", x: 284, y: 800, size: 9, color: "#6b7280" });
      },
      (L, F) => {
        L.push({ text: "Physik I – Mechanik", x: 64, y: 70, size: 10, sans: true, color: "#6b7280" });
        let y = para(L, "Übungsaufgaben", 120, { size: 18, bold: true });
        for (const [i, t] of ["Eine Feder dehnt sich um 4 cm, wenn ein Gewicht von 2 N angehängt wird. Berechnen Sie D.", "Wie ändert sich die Schwingungsdauer, wenn die Masse vervierfacht wird?", "Skizzieren Sie x(t), v(t) und a(t) in einem gemeinsamen Diagramm."].entries())
          y = para(L, `Aufgabe ${i + 1}. ${t}`, y + 6);
        F.push({ kind: "grid", x: 64, y: y + 10, w: 467, h: 360 });
        L.push({ text: "– 14 –", x: 284, y: 800, size: 9, color: "#6b7280" });
      },
      (L) => {
        L.push({ text: "Physik I – Mechanik", x: 64, y: 70, size: 10, sans: true, color: "#6b7280" });
        let y = para(L, "Zusammenfassung", 120, { size: 18, bold: true });
        for (const t of ["Harmonische Schwingung: rücktreibende Kraft ∝ Auslenkung.", "Kreisfrequenz ω = √(D/m), unabhängig von der Amplitude.", "Dämpfung lässt die Amplitude exponentiell abklingen.", "Resonanz: maximale Amplitude nahe der Eigenfrequenz."])
          y = para(L, `•  ${t}`, y);
      },
    ],
    "Paper.pdf": [
      (L, F) => {
        L.push({ text: "Damping of mechanical oscillators", x: 64, y: 110, size: 20, bold: true });
        L.push({ text: "A. Muster, B. Beispiel", x: 64, y: 140, size: 11, italic: true, color: "#4b5563" });
        let y = para(L, "Abstract. We review the classical theory of damped and driven oscillators and compare it with measurements on a simple spring-mass system.", 180, { size: 10, x: 84, w: 427 });
        y = para(L, "1  Introduction", y + 12, { size: 13, bold: true });
        y = para(L, "Oscillations appear in nearly every field of physics. A mass on a spring is the simplest example and serves as a model for molecules, circuits and bridges alike.", y);
        F.push({ kind: "damped", x: 64, y: y + 6, w: 467, h: 130 });
        y += 160;
        para(L, "2  Model", y, { size: 13, bold: true });
      },
      (L) => { para(L, "3  Results", 110, { size: 13, bold: true }); },
    ],
  };

  const cache = new Map();
  /** Seite → Textzeilen (pt, Grundlinie) + Abbildungen; je Datei/Seite einmal */
  function layout(path, i) {
    const key = `${path}:${i}`;
    if (!cache.has(key)) {
      const L = [], F = [];
      const pages = DOCS[path.split(/[\\/]/).pop()];
      pages?.[i]?.(L, F);
      for (const l of L) {
        measure.font = fontOf(l);
        let x = l.x;
        l.boxes = [...l.text].map((ch) => {
          const w = measure.measureText(ch).width;
          const b = [x, l.y - l.size * 0.8, x + w, l.y + l.size * 0.22];
          x += w;
          return b;
        });
      }
      cache.set(key, { L, F });
    }
    return cache.get(key);
  }

  const docs = new Map(); // id → { path, sizes }
  function figure(c, f) {
    if (window.__demo.figures[f.kind]) return window.__demo.figures[f.kind](c, f);
    c.save();
    c.strokeStyle = "#9ca3af";
    c.lineWidth = 0.6;
    if (f.kind === "lined" || f.kind === "dots" || f.kind === "blank") {
      c.strokeStyle = "#c7d2e0"; c.fillStyle = "#9aa8bb";
      const g = f.kind === "lined" ? 22.7 : 14.17;
      for (let y = 56; y < 800 && f.kind !== "blank"; y += g) {
        if (f.kind === "dots") { for (let x = 42; x < 560; x += g) { c.beginPath(); c.arc(x, y, 0.8, 0, 7); c.fill(); } continue; }
        c.beginPath(); c.moveTo(f.kind === "lined" ? 0 : 42, y); c.lineTo(f.kind === "lined" ? 595 : 553, y); c.stroke();
      }
      c.restore();
      return;
    }
    if (f.kind === "grid") {
      c.strokeStyle = "#dbe3ee";
      for (let x = f.x; x <= f.x + f.w; x += 14.17) { c.beginPath(); c.moveTo(x, f.y); c.lineTo(x, f.y + f.h); c.stroke(); }
      for (let y = f.y; y <= f.y + f.h; y += 14.17) { c.beginPath(); c.moveTo(f.x, y); c.lineTo(f.x + f.w, y); c.stroke(); }
      c.restore();
      return;
    }
    const mid = f.y + f.h / 2;
    c.beginPath(); c.moveTo(f.x, mid); c.lineTo(f.x + f.w, mid); c.moveTo(f.x + 10, f.y); c.lineTo(f.x + 10, f.y + f.h); c.stroke();
    c.font = `italic 10px ${SERIF}`; c.fillStyle = "#4b5563";
    c.fillText("t", f.x + f.w - 8, mid - 5); c.fillText("x", f.x + 16, f.y + 10);
    c.strokeStyle = "#2563eb"; c.lineWidth = 1.6; c.beginPath();
    for (let k = 0; k <= 400; k++) {
      const t = k / 400, a = f.kind === "damped" ? Math.exp(-3 * t) : 1;
      const px = f.x + 10 + t * (f.w - 20), py = mid - a * Math.sin(t * Math.PI * 7) * (f.h / 2 - 12);
      if (k) c.lineTo(px, py); else c.moveTo(px, py);
    }
    c.stroke();
    if (f.kind === "damped") {
      c.setLineDash([4, 3]); c.strokeStyle = "#f97316"; c.lineWidth = 1; c.beginPath();
      for (let k = 0; k <= 100; k++) { const t = k / 100; const px = f.x + 10 + t * (f.w - 20); const py = mid - Math.exp(-3 * t) * (f.h / 2 - 12); if (k) c.lineTo(px, py); else c.moveTo(px, py); }
      c.stroke();
    }
    c.restore();
  }

  async function render({ id, index, scale }) {
    const d = docs.get(id);
    const [w, h] = d.sizes[index];
    const cv = new OffscreenCanvas(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
    const c = cv.getContext("2d");
    c.scale(scale, scale);
    c.fillStyle = "#fff";
    c.fillRect(0, 0, w, h);
    const { L, F } = pageOf(d, index);
    F.forEach((f) => figure(c, f));
    for (const l of L) {
      c.font = fontOf(l);
      c.fillStyle = l.color ?? "#111827";
      c.fillText(l.text, l.x, l.y);
    }
    return (await cv.convertToBlob({ type: "image/png" })).arrayBuffer();
  }

  // eingefügte Seiten: Vorlage statt Inhalt
  const pageOf = (d, i) => typeof d.pages[i] === "number" ? layout(d.path, d.pages[i]) : { L: [], F: [d.pages[i].tpl === "grid" ? { kind: "grid", x: 42, y: 56, w: 511, h: 742 } : { kind: d.pages[i].tpl ?? "blank" }] };
  const lines = (id, index) => pageOf(docs.get(id), index).L.map((l) => ({ text: l.text, boxes: l.boxes }));

  function search({ id, query }) {
    const q = query.toLowerCase(), hits = [];
    docs.get(id).sizes.forEach((_, page) => {
      for (const l of lines(id, page)) {
        let at = l.text.toLowerCase().indexOf(q);
        while (q && at >= 0) {
          const b = l.boxes.slice(at, at + q.length);
          hits.push({ page, rect: [b[0][0], b[0][1], b.at(-1)[2], b.at(-1)[3]] });
          at = l.text.toLowerCase().indexOf(q, at + 1);
        }
      }
    });
    return hits;
  }

  const handlers = {
    open_pdf: ({ id, path }) => {
      const n = DOCS[path.split(/[\\/]/).pop()]?.length ?? 1;
      docs.set(id, { path, sizes: Array.from({ length: n }, () => [...A4]), pages: Array.from({ length: n }, (_, i) => i) });
      return { sizes: docs.get(id).sizes, rev: 0, inserted: 0, items: [], warning: null };
    },
    render_page: render,
    text_chars: ({ id, index }) => lines(id, index),
    text_paragraphs: () => [],
    orig_objects: () => [],
    form_fields: () => [],
    links: () => [],
    outline: () => [],
    search,
    existing: ({ paths }) => paths.map(() => true),
    page_op: ({ id, op }) => {
      // nur „Seite einfügen“ wird gezeigt: Seite mit Vorlage dazu, Rest wie vorher
      const d = docs.get(id);
      if (op?.op === "blank") { d.sizes.splice(op.at, 0, [op.width, op.height]); d.pages.splice(op.at, 0, { tpl: op.template }); }
      return { sizes: d.sizes, rev: d.sizes.length, inserted: op?.op === "blank" ? 1 : 0, items: [], warning: null };
    },
    "plugin:path|resolve_directory": () => "C:\\Programme\\PDF Note",
    "plugin:window|available_monitors": () => [],
    "plugin:event|listen": () => Math.floor(Math.random() * 1e9),
  };

  const callbacks = new Map();
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
    transformCallback(cb, once) {
      const id = crypto.getRandomValues(new Uint32Array(1))[0];
      callbacks.set(id, (d) => (once && callbacks.delete(id), cb?.(d)));
      return id;
    },
    unregisterCallback: (id) => callbacks.delete(id),
    convertFileSrc: (p) => p,
    async invoke(cmd, args) {
      const h = handlers[cmd];
      if (window.__demoLog) console.log("invoke", cmd, JSON.stringify(args ?? {}).slice(0, 200));
      return h ? h(args ?? {}) : null;
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  // Erweiterungen der Szenen (mock-*.js laufen danach): eigene Demo-PDFs in DOCS, Handler ersetzen/ergänzen, eigene Abbildungen
  window.__demo = { DOCS, handlers, docs, para, layout, figures: {} };

  // sichtbarer Zeiger (Screenshots zeigen keinen Mauszeiger): Punkt folgt Maus/Stift, Ring beim Klick
  addEventListener("DOMContentLoaded", () => {
    const s = document.createElement("style");
    s.textContent = `#demo-ptr{position:fixed;z-index:2147483647;pointer-events:none;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;
      background:rgba(255,255,255,.18);border:2px solid rgba(37,99,235,.9);box-shadow:0 0 0 1px rgba(0,0,0,.35);transition:transform .12s,opacity .2s;opacity:0}
      #demo-ptr.pen{width:10px;height:10px;margin:-5px 0 0 -5px;background:rgba(37,99,235,.9);border-color:#fff}
      #demo-ptr.down{transform:scale(.75)}
      #demo-cap{position:fixed;z-index:2147483646;left:50%;bottom:28px;transform:translateX(-50%);pointer-events:none;padding:10px 20px;border-radius:12px;
      background:rgba(17,24,39,.88);color:#fff;font:600 17px Manrope Variable,Manrope,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.35);opacity:0;transition:opacity .3s}`;
    document.head.append(s);
    const p = Object.assign(document.createElement("div"), { id: "demo-ptr" });
    const cap = Object.assign(document.createElement("div"), { id: "demo-cap" });
    document.body.append(p, cap);
    const at = (e) => { p.style.left = `${e.clientX}px`; p.style.top = `${e.clientY}px`; p.style.opacity = "1"; p.classList.toggle("pen", e.pointerType === "pen"); };
    addEventListener("pointermove", at, true);
    addEventListener("pointerdown", (e) => (at(e), p.classList.add("down")), true);
    addEventListener("pointerup", () => p.classList.remove("down"), true);
    window.__caption = (t) => { if (t) cap.textContent = t; cap.style.opacity = t ? "1" : "0"; };
  });
})();
