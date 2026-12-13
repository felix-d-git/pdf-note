// Backend-Erweiterung für die Szene "markdown": Demo-Skript "Skript.pdf", Markdown-Seiten (page_markdown, markdown_preview,
// page_op "markdown"), Absatz-Bearbeitung der Original-PDF (text_paragraphs, page_op "text"). Läuft nach mock.js.
(() => {
  const { DOCS, handlers, docs, para, layout } = window.__demo;
  const SERIF = '"Times New Roman", Georgia, serif', SANS = 'Arial, "Segoe UI", sans-serif';
  const measure = new OffscreenCanvas(1, 1).getContext("2d");
  const fontOf = (l) => `${l.bold ? "bold " : ""}${l.italic ? "italic " : ""}${l.size}px ${l.sans ? SANS : SERIF}`;
  let rev = 100;

  // Absatz mit Id markieren (text_paragraphs gruppiert danach)
  const P = (L, par, text, y, o = {}) => {
    const n = L.length, r = para(L, text, y, o);
    for (let k = n; k < L.length; k++) L[k].par = par;
    return r;
  };
  const boxesOf = (l) => {
    measure.font = fontOf(l);
    let x = l.x;
    l.boxes = [...l.text].map((ch) => { const w = measure.measureText(ch).width; const b = [x, l.y - l.size * 0.8, x + w, l.y + l.size * 0.22]; x += w; return b; });
  };

  DOCS["Skript.pdf"] = [
    (L, F) => {
      L.push({ text: "Schwingungslehre – Vorlesungsskript", x: 64, y: 70, size: 10, sans: true, color: "#6b7280" });
      L.push({ text: "Gedämpfte Schwingung", x: 64, y: 130, size: 24, bold: true });
      let y = P(L, 0, "Ein Federpendel schwingt mit der Periodendauer T = 2,0 s, wenn an der Feder eine Masse von 0,5 kg hängt. Die Amplitude nimmt dabei pro Periode um etwa 10 % ab.", 172);
      y = P(L, 1, "Im Versuch wurde die Dämpfung durch Reibung in der Luft bestimmt; die Messwerte liegen im Anhang.", y + 6);
      F.push({ kind: "damped", x: 64, y: y + 10, w: 467, h: 150 });
      L.push({ text: "Abb. 1: Abklingende Auslenkung x(t)", x: 64, y: y + 188, size: 9, italic: true, color: "#4b5563" });
    },
  ];

  // ---------- Absätze der Original-PDF ----------
  const pageNo = (id, i) => docs.get(id).pages[i];
  handlers.text_paragraphs = ({ id, index }) => {
    const n = pageNo(id, index);
    if (typeof n !== "number") return [];
    const by = new Map();
    for (const l of layout(docs.get(id).path, n).L) if (l.par !== undefined) (by.get(l.par) ?? by.set(l.par, []).get(l.par)).push(l);
    return [...by.values()].map((ls) => ({
      bbox: [ls[0].x, ls[0].y - ls[0].size * 0.8, ls[0].x + 467, ls.at(-1).y + ls[0].size * 0.22],
      text: ls.map((l) => l.text).join(" "), font: ls[0].sans ? "sans" : "serif", size: ls[0].size, color: [0.067, 0.094, 0.153],
    }));
  };
  // Absatztext ersetzen: gleiche Stelle, neu umbrochen
  function editPara(id, page, edit) {
    const { L } = layout(docs.get(id).path, pageNo(id, page));
    const pars = [...new Set(L.filter((l) => l.par !== undefined).map((l) => l.par))];
    const par = pars[edit.para];
    const at = L.findIndex((l) => l.par === par), first = L[at];
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- text/boxes/par werden bewusst weggelassen
    const { text, y, boxes, par: _p, ...o } = first;
    const fresh = [];
    P(fresh, par, edit.text, y, o);
    fresh.forEach(boxesOf);
    window.__demoEdits = [...(window.__demoEdits ?? []), edit.text];
    L.splice(at, L.filter((l) => l.par === par).length, ...fresh);
  }

  // ---------- Markdown-Seiten ----------
  /** TeX-Formel (PDF-Operatoren, 1/1000 em, y nach oben) auf dem Canvas; `f` füllt jeweils einen Pfad */
  function drawFormula(c, f, x, base, em) {
    const s = em / 1000;
    let p = new Path2D(), n = [];
    for (const t of f.ops.split(/\s+/)) {
      if (/^-?[\d.]/.test(t)) { n.push(Number(t)); continue; }
      const X = (i) => x + n[i] * s, Y = (i) => base - n[i] * s;
      if (t === "m") p.moveTo(X(0), Y(1));
      else if (t === "l") p.lineTo(X(0), Y(1));
      else if (t === "c") p.bezierCurveTo(X(0), Y(1), X(2), Y(3), X(4), Y(5));
      else if (t === "h") p.closePath();
      else if (t === "f") { c.fill(p); p = new Path2D(); }
      n.length = 0;
    }
  }

  function drawMd(c, src, fs, W) {
    c.fillStyle = "#fff"; c.fillRect(0, 0, W, 1200);
    c.fillStyle = "#111827";
    let y = 70;
    const X = 48;
    for (const raw of src.split(/\r?\n/)) {
      const line = raw.trim();
      let m;
      if (!line) { y += 8; continue; }
      if ((m = line.match(/^(#{1,2})\s+(.*)/))) {
        const size = m[1] === "#" ? 26 : 18;
        c.font = `bold ${size}px ${SANS}`; c.fillText(m[2], X, y + size * 0.4); y += size * 1.6;
      } else if ((m = line.match(/^[-*]\s+(.*)/))) {
        c.font = `13px ${SERIF}`; c.fillText("•", X + 4, y); c.fillText(m[1], X + 20, y); y += 22;
      } else if ((m = line.match(/^\$\$(.*)\$\$$/))) {
        const tex = m[1].trim(), f = fs.find((q) => q.display && q.tex === tex), em = 20;
        if (f) { drawFormula(c, f, (W - f.w * em / 1000) / 2, y + 8 + f.h * em / 1000, em); y += (f.h + f.d) * em / 1000 + 22; }
        else { c.font = `italic 15px ${SERIF}`; c.fillText(tex, X + 20, y + 8); y += 30; }
      } else {
        const L = [];
        y = para(L, line, y, { size: 12, x: X, w: W - 2 * X, gap: 2 });
        for (const l of L) { c.font = fontOf(l); c.fillText(l.text, l.x, l.y); }
      }
    }
  }
  const png = async (w, h, scale, fn) => {
    const cv = new OffscreenCanvas(Math.round(w * scale), Math.round(h * scale)), c = cv.getContext("2d");
    c.scale(scale, scale);
    fn(c);
    return (await cv.convertToBlob({ type: "image/png" })).arrayBuffer();
  };

  handlers.markdown_preview = ({ source, formulas: fs = [], scale = 1 }) => png(595, 520, scale, (c) => drawMd(c, source, fs, 595));
  handlers.page_markdown = ({ id, index }) => docs.get(id).pages[index]?.md ?? null;
  const render = handlers.render_page;
  handlers.render_page = ({ id, index, scale }) => {
    const pg = docs.get(id).pages[index];
    return pg?.md === undefined ? render({ id, index, scale }) : png(595, 842, scale, (c) => drawMd(c, pg.md, pg.fs, 595));
  };
  const pageOp = handlers.page_op;
  handlers.page_op = (a) => {
    const { id, op } = a, d = docs.get(id);
    if (op?.op !== "markdown" && op?.op !== "text") return pageOp(a);
    if (op.op === "text") editPara(id, op.page, op.edit);
    else if (op.insert) { d.sizes.splice(op.page, 0, [595, 842]); d.pages.splice(op.page, 0, { md: op.source, fs: op.formulas }); }
    else d.pages[op.page] = { md: op.source, fs: op.formulas };
    return { sizes: d.sizes, rev: ++rev, inserted: op.op === "markdown" && op.insert ? 1 : 0, items: [], warning: null };
  };
})();
