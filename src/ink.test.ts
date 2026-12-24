import { expect, test } from "vitest";
import {
  afterDelete, afterDeleteMany, afterInsert, corner, KINDS, localPoint, refit, axesLines, cutStroke, afterMove, afterRotate, box, cropDrag, constrain, cropItem, dashPattern, hitTest, imageItem, imageMime, inPolygon, ItemData, fromData, layerOf, movedIndex, curve,
  recognize, rotateItem, smoothCurve, dragShape, savedWidth, scaleItem, SHAPE_OPTS, shapeProps, solidLines, thumbPick, toData, type InkPoint, type Item, type Kind,
} from "./ink";

const s = (p: number, simulated = false): Item => ({
  id: 1, page: 0, kind: "ink", color: [0, 0, 0], opacity: 1, size: 2, simulated, points: [[0, 0, p], [5, 5, p]], text: "",
});
const it = (kind: Kind, points: [number, number][], page = 0): Item => ({
  ...s(0.5), kind, page, points: points.map(([x, y]): InkPoint => [x, y, 0.5]),
});

test("gespeicherte Breite folgt dem mittleren Druck", () => {
  expect(savedWidth(s(0.5))).toBeCloseTo(2);
  expect(savedWidth(s(1))).toBeCloseTo(3);
  expect(savedWidth(s(0))).toBeCloseTo(1);
  expect(savedWidth(s(0, true))).toBe(2);
  expect(savedWidth({ ...s(1), kind: "rect" })).toBe(2);
});

test("Treffer je Objektart", () => {
  const line = it("line", [[0, 0], [100, 0]]);
  expect(hitTest(line, 50, 2, 1)).toBe(true);
  expect(hitTest(line, 50, 5, 1)).toBe(false);
  const rect = it("rect", [[0, 0], [100, 50]]);
  expect(hitTest(rect, 100, 25, 1)).toBe(true);
  expect(hitTest(rect, 50, 25, 1)).toBe(false); // innen leer
  const ell = it("ellipse", [[0, 0], [100, 50]]);
  expect(hitTest(ell, 50, 0, 1)).toBe(true);
  expect(hitTest(ell, 50, 25, 1)).toBe(false);
  // gefüllt (auch nach Strg+S + Neu-Öffnen): Fläche trifft, außerhalb nicht
  const fill: [number, number, number] = [0, 0.8, 0];
  const back = (x: Item) => fromData(ItemData.parse(JSON.parse(JSON.stringify(toData(x)))));
  expect(hitTest(back({ ...rect, fill }), 50, 25, 1)).toBe(true);
  expect(hitTest(back({ ...rect, fill }), 150, 25, 1)).toBe(false);
  expect(hitTest(back({ ...ell, fill }), 50, 25, 1)).toBe(true);
  expect(hitTest(back({ ...ell, fill }), 2, 2, 1)).toBe(false);
  const text = { ...it("text", [[10, 10], [60, 30]]), text: "x" };
  expect(hitTest(text, 30, 20, 0)).toBe(true);
  expect(hitTest(text, 70, 20, 0)).toBe(false);
  expect(hitTest(it("ink", [[5, 5]]), 6, 6, 1)).toBe(true);
  // Tag bleibt nach Speichern + Neu-Öffnen erhalten
  expect(back({ ...text, tag: "task" }).tag).toBe("task");
  expect(back(text).tag).toBeUndefined();
});

test("Punkt im Lasso", () => {
  const sq: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]];
  expect(inPolygon(5, 5, sq)).toBe(true);
  expect(inPolygon(15, 5, sq)).toBe(false);
});

test("Skalieren nimmt Breite mit", () => {
  const r = scaleItem(it("rect", [[10, 10], [20, 20]]), 10, 10, 2);
  expect(r?.points.map(([x, y]) => [x, y])).toEqual([[10, 10], [30, 30]]);
  expect(r.size).toBe(4);
});

test("Seitenoperationen nummerieren Objekte um", () => {
  const items = [0, 1, 2].map((p) => it("line", [[0, 0], [1, 1]], p));
  expect(afterInsert(items, 1, 2).map((i) => i.page)).toEqual([0, 3, 4]);
  expect(afterDelete(items, 1).map((i) => i.page)).toEqual([0, 1]);
  expect(afterMove(items, 0, 2).map((i) => i.page)).toEqual([2, 0, 1]);
  expect(afterMove(items, 2, 0).map((i) => i.page)).toEqual([1, 2, 0]);
  // jede Verschiebung bleibt eine Permutation
  for (let f = 0; f < 4; f++)
    for (let t = 0; t < 4; t++)
      expect(new Set([0, 1, 2, 3].map((p) => movedIndex(p, f, t))).size).toBe(4);
  // 90° im Uhrzeigersinn, Höhe 100: oben links → oben rechts
  const r = afterRotate([it("line", [[0, 0], [10, 20]])], 0, 100)[0];
  expect(r?.points.map(([x, y]) => [x, y])).toEqual([[100, 0], [80, 10]]);
});

test("Seite viermal drehen: alle Objektarten wieder wie am Anfang; Text und Bild drehen mit", () => {
  const all = KINDS.map((k) => it(k, [[10, 20], [50, 30]]));
  let r = all;
  for (const h of [200, 100, 200, 100]) r = afterRotate(r, 0, h);
  expect(r).toEqual(all);
  const t = afterRotate([it("text", [[10, 20], [50, 30]])], 0, 100)[0] as Item;
  expect(t.rot).toBe(90);
  expect(box(t)).toEqual({ x0: 70, y0: 10, x1: 80, y1: 50 }); // Fläche wie die mitgedrehte Seite
  expect(corner(t)).toEqual([80, 10]);
  expect(localPoint(t, 78, 13).map(Math.round)).toEqual([3, 2]);
  // Feld wächst beim Tippen: die Ecke bleibt stehen
  expect(corner(refit(t, [[0, 0, 0.5], [90, 40, 0.5]])).map(Math.round)).toEqual([80, 10]);
});

test("Speicherform passt zur Lade-Prüfung", () => {
  const d = toData(it("arrow", [[1, 2], [3, 4]]));
  const back = fromData(ItemData.parse(d));
  expect(back.points).toEqual(d.points);
  expect(() => ItemData.parse({ ...d, kind: "bogus" })).toThrow();
  expect(() => ItemData.parse({ ...d, points: [[NaN, 0, 0]] })).toThrow();
});

test("Ebene: gespeichert, alte Objekte ohne Angabe nach Art", () => {
  expect(toData(it("arrow", [[1, 2], [3, 4]])).layer).toBe(2);
  expect(toData({ ...it("arrow", [[1, 2], [3, 4]]), layer: 3 }).layer).toBe(2); // Formen immer Ebene 2
  expect(toData({ ...it("text", [[1, 2], [3, 4]]), layer: 2 }).layer).toBe(2);
  const old = { ...toData(it("marker", [[1, 2], [3, 4]])), layer: undefined };
  expect(fromData(ItemData.parse(old)).layer).toBe(3);
  expect(fromData(ItemData.parse({ ...old, kind: "rect", layer: 7 })).layer).toBe(2);
  expect([layerOf(it("ink", [[0, 0]])), layerOf(it("text", [[0, 0]])), layerOf(it("image", [[0, 0]]))]).toEqual([3, 3, 2]);
});

test("Bild-Objekt: mittig, Seitenverhältnis bleibt, auf max begrenzt; Format am Base64-Anfang", () => {
  const it = imageItem(2, "iVBORw0KGgoAAA", 400, 200, 100, 100, 100);
  expect(it.points.map(([x, y]) => [x, y])).toEqual([[50, 75], [150, 125]]);
  expect(box(it)).toEqual({ x0: 50, y0: 75, x1: 150, y1: 125 });
  expect(toData(it).image).toBe("iVBORw0KGgoAAA");
  expect(imageMime(it.image ?? "")).toBe("image/png");
  expect(imageMime("/9j/4AAQ")).toBe("image/jpeg");
  expect(imageMime("R0lGOD")).toBeNull();
});

const round = (b: object) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, Math.round(v as number) + 0]));

test("Bild drehen: Box umschließt die gedrehten Ecken, Mitte wandert mit", () => {
  const img = { ...it("image", [[0, 0], [40, 20]]), image: "x" };
  const r = rotateItem(img, 20, 10, 90); // um die eigene Mitte
  expect(r.rot).toBe(90);
  expect(round(box(r))).toEqual({ x0: 10, y0: -10, x1: 30, y1: 30 });
  const o = rotateItem(img, 0, 0, -90); // um den Ursprung: Mitte (20,10) → (10,-20)
  expect(o.rot).toBe(270);
  expect(round(box({ ...o, rot: 0 }))).toEqual({ x0: -10, y0: -30, x1: 30, y1: -10 });
  expect(hitTest(r, 20, 28, 1)).toBe(true);
  // nicht-uniform skalieren: Breite mit geometrischem Mittel
  expect(scaleItem(it("rect", [[0, 0], [10, 10]]), 0, 0, 4, 1).size).toBeCloseTo(2 * 2);
});

test("Highlight trifft nur seine Zeilenrechtecke", () => {
  const h = it("highlight", [[0, 0], [100, 10], [0, 20], [30, 30]]);
  expect(hitTest(h, 50, 5, 0)).toBe(true);
  expect(hitTest(h, 80, 25, 0)).toBe(false);
  expect(layerOf(h)).toBe(3);
});

test("Zuschnitt: Griffe begrenzt, Ausschnitt bleibt an seiner Stelle (auch gedreht)", () => {
  expect(cropDrag([0, 0, 1, 1], "se", -0.3, -0.2)).toEqual([0, 0, 0.7, 0.8]);
  expect(cropDrag([0, 0, 1, 1], "w", -0.5, 0.4)).toEqual([0, 0, 1, 1]); // nicht über den Rand, n/s unberührt
  const [l, , r] = cropDrag([0.2, 0, 0.4, 1], "e", -1, 0);
  expect(r - l).toBeCloseTo(0.05); // Mindestgröße
  const img = it("image", [[0, 0], [40, 20]]);
  expect(cropItem(img, [0.5, 0, 1, 1], "B").points).toEqual([[20, 0, 0.5], [40, 20, 0.5]]);
  // 90° im Uhrzeigersinn: rechte Bildhälfte liegt unten
  const c = cropItem({ ...img, rot: 90 }, [0.5, 0, 1, 1], "B");
  expect(c.points.flatMap((p) => [p[0], p[1]]).map((v) => Math.round(v))).toEqual([10, 10, 30, 30]);
  expect(c.rot).toBe(90);
  expect(c.image).toBe("B");
});

test("Koordinatensystem: xy 2 Achsen + 2 Spitzen, xyz 3 + 3, Gitter nur mit Schalter", () => {
  const a = it("axes", [[0, 0], [200, 150]]);
  expect(axesLines(a).axes).toHaveLength(4);
  expect(axesLines(a).grid).toHaveLength(0);
  expect(axesLines({ ...a, xyz: true }).axes).toHaveLength(6);
  const g = axesLines({ ...a, grid: true }).grid;
  expect(g.length).toBeGreaterThan(4);
  // Gitter bleibt im Rahmen
  expect(g.flat().every(([x, y]) => x >= 0 && x <= 200 && y >= 0 && y <= 150)).toBe(true);
});

test("xyz-Gitter: ohne planes y-z-Rückwand (alt), xz und alle Ebenen; JSON abwärtskompatibel", () => {
  const a = { ...it("axes", [[0, 0], [200, 200]]), xyz: true, grid: true };
  const yz = axesLines(a).grid, xz = axesLines({ ...a, planes: "xz" }).grid, all = axesLines({ ...a, planes: "all" }).grid;
  expect(yz.length).toBeGreaterThan(0);
  expect(xz.length).toBeGreaterThan(0);
  expect(all.length).toBeGreaterThan(Math.max(yz.length, xz.length));
  // alte Datei ohne neue Felder liest sich, neue Felder bleiben erhalten
  const old = ItemData.parse({ ...toData(a), planes: undefined });
  expect(fromData(old).planes).toBeUndefined();
  expect(fromData(ItemData.parse(toData({ ...a, planes: "all", dash: "dot" })))).toMatchObject({ planes: "all", dash: "dot" });
  // neue Wände: alt `xz` = linke Wand (Y-Z), alt `all` = alle drei; walls schlägt planes
  const w = (walls: ("xy" | "xz" | "yz")[]) => axesLines({ ...a, walls, planes: "xz" }).grid;
  expect(w(["yz"])).toEqual(xz);
  expect(w(["xy"])).toEqual(yz);
  expect(w(["xy", "xz", "yz"])).toEqual(all);
  expect(w([])).toEqual([]);
  // Boden unter der x-Achse, linke Wand links der y-Achse
  const o = axesLines(a).axes[0]?.[0] ?? [0, 0];
  expect(w(["xz"]).flat().every(([, y]) => y >= o[1] - 1e-6)).toBe(true);
  expect(w(["yz"]).flat().every(([x]) => x <= o[0] + 1e-6)).toBe(true);
  expect(fromData(ItemData.parse(toData({ ...a, walls: ["xz"] })))).toMatchObject({ walls: ["xz"] });
  // xy-System ignoriert planes
  expect(axesLines({ ...a, xyz: false, planes: "xz" }).grid).toEqual(axesLines({ ...a, xyz: false }).grid);
});

test("Optionen: Quadrat/Kreis/Würfel erzwingen gleiche Seiten, Optionen landen im Element", () => {
  const o = { ...SHAPE_OPTS, square: true };
  expect(constrain("rect", o, [10, 10, 0.5], [40, -10, 0.5])).toEqual([40, -20, 0.5]);
  expect(constrain("ellipse", o, [0, 0, 0.5], [40, 10, 0.5])).toEqual([40, 10, 0.5]);
  expect(constrain("solid", { ...SHAPE_OPTS, solid: "cube" }, [0, 0, 0.5], [-5, 30, 0.5])).toEqual([-30, 30, 0.5]);
  expect(shapeProps("axes", { ...SHAPE_OPTS, xyz: true, walls: ["yz", "xy"] })).toEqual({ xyz: true, grid: true, walls: ["xy", "yz"] });
  expect(shapeProps("axes", { ...SHAPE_OPTS, xyz: true })).toEqual({ xyz: true, grid: false });
  expect(shapeProps("axes", { ...SHAPE_OPTS, grid: true })).toEqual({ xyz: false, grid: true });
  expect(constrain("solid", { ...SHAPE_OPTS, solid: "sphere" }, [0, 0, 0.5], [-5, 30, 0.5])).toEqual([-30, 30, 0.5]);
  expect(shapeProps("rect", { ...SHAPE_OPTS, fill: [1, 0, 0], dash: "dash" })).toEqual({ dash: "dash", fill: [1, 0, 0] });
  expect(shapeProps("line", { ...SHAPE_OPTS, fill: [1, 0, 0] })).toEqual({});
  expect(dashPattern("dash", 2)).toEqual([6, 4]);
  expect(dashPattern(undefined, 2)).toEqual([]);
});

test("Körper: Kanten im Rahmen, verdeckte getrennt, Treffer auf Kante", () => {
  for (const solid of ["cuboid", "cube", "cylinder"] as const) {
    const k = { ...it("solid", [[0, 0], [100, 80]]), solid };
    const { vis, hid } = solidLines(k);
    expect(vis.length).toBeGreaterThan(0);
    expect(hid.length).toBeGreaterThan(0);
    expect([...vis, ...hid].flat().every(([x, y]) => x >= -1e-9 && x <= 100 + 1e-9 && y >= -1e-9 && y <= 80 + 1e-9)).toBe(true);
    expect(hitTest(k, 0, 50, 2)).toBe(true);
    expect(hitTest(k, 50, 40, 2)).toBe(false);
  }
});

test("Mehrfachauswahl der Miniaturen und Löschen mehrerer Seiten", () => {
  expect(thumbPick([], 0, 2, false, false)).toEqual([2]);
  expect(thumbPick([2], 2, 4, true, false)).toEqual([2, 4]);
  expect(thumbPick([2, 4], 4, 2, true, false)).toEqual([4]);
  expect(thumbPick([2], 2, 0, false, true)).toEqual([0, 1, 2]);
  const items = [0, 1, 2, 3].map((p) => it("line", [[0, 0], [1, 1]], p));
  expect(afterDeleteMany(items, [1, 2]).map((i) => i.page)).toEqual([0, 1]);
  expect(afterDeleteMany(items, [0, 3]).map((i) => i.page)).toEqual([0, 1]);
});

// Aufgezeichnete Handschrift (pt, ~1 pt Abstand wie Pointer-Events): Schleife, spitze Ecke „N", i-Punkt
const track = (pts: [number, number][], p: (t: number) => number = () => 0.5): InkPoint[] => {
  const out: InkPoint[] = [];
  pts.slice(1).forEach(([x, y], i) => {
    const [x0, y0] = pts[i] ?? [x, y], n = Math.max(1, Math.ceil(Math.hypot(x - x0, y - y0)));
    for (let k = i ? 1 : 0; k <= n; k++) out.push([x0 + ((x - x0) * k) / n, y0 + ((y - y0) * k) / n, 0]);
  });
  return out.map(([x, y], i) => [x, y, p(i / out.length)]);
};
const loop = track(Array.from({ length: 41 }, (_, i): [number, number] => [20 + i * 0.6 + 8 * Math.sin((i / 40) * 2 * Math.PI * 1.2), 20 - 8 * Math.cos((i / 40) * 2 * Math.PI * 1.2)]));
const N = track([[0, 30], [0, 0], [12, 30], [12, 0]], (t) => 0.3 + 0.6 * t);
const dot: InkPoint[] = [[5, 5, 0.6], [5.2, 5.1, 0.6]];
const segDist = ([x = 0, y = 0]: number[], [ax = 0, ay = 0]: number[], [bx = 0, by = 0]: number[]) => {
  const [dx, dy] = [bx - ax, by - ay], l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
};
const toEdge = (q: number[], poly: number[][]) => Math.min(...poly.map((a, i) => segDist(q, a, poly[(i + 1) % poly.length] ?? a)));
const hausdorff = (a: number[][], b: number[][]) => Math.max(...a.map((q) => toEdge(q, b)), ...b.map((q) => toEdge(q, a)));

// Gerenderte Kurve (quadratische Bézier durch die Mittelpunkte) als Polygon, 8 Schritte je Segment
const flatten = (pts: InkPoint[]) => {
  const { start, segs } = curve(pts), out: number[][] = [start];
  let a = start;
  for (const [c, e] of segs) {
    for (let k = 1; k <= 8; k++) {
      const t = k / 8, u = 1 - t;
      out.push([u * u * a[0] + 2 * u * t * c[0] + t * t * e[0], u * u * a[1] + 2 * u * t * c[1] + t * t * e[1]]);
    }
    a = e;
  }
  return out;
};
const openDist = (q: number[], poly: number[][]) => Math.min(...poly.slice(1).map((b, i) => segDist(q, poly[i] ?? b, b)));
const turns = (p: number[][]) => p.slice(2).flatMap(([cx = 0, cy = 0], i) => {
  const [[ax = 0, ay = 0] = [], [bx = 0, by = 0] = []] = [p[i], p[i + 1]];
  if (Math.hypot(cx - bx, cy - by) < 1e-9 || Math.hypot(bx - ax, by - ay) < 1e-9) return [];
  const d = Math.abs(Math.atan2(cy - by, cx - bx) - Math.atan2(by - ay, bx - ax));
  return [(Math.min(d, 2 * Math.PI - d) * 180) / Math.PI];
});
// Kreis r = 6 pt, Stiftabstand ~0,15 pt, Digitizer-Rauschen ±0,03 pt (wie gemessen)
const rnd = (() => { let v = 1; return () => ((v = (v * 16807) % 2147483647) / 2147483647) - 0.5; })();
const circle = Array.from({ length: 251 }, (_, i): InkPoint => {
  const a = (i / 250) * 2 * Math.PI;
  return [20 + 6 * Math.cos(a) + rnd() * 0.06, 20 + 6 * Math.sin(a) + rnd() * 0.06, 0.5];
});

test("Handschrift: Kreisbogen ohne Knicke (Richtungswechsel je Teilstück < 10°)", () => {
  const t = turns(flatten(circle));
  // Polygonzug der Eingabe knickt bis 42°, der alte perfect-freehand-Umriss bis 180°
  expect(Math.max(...t)).toBeLessThan(10);
});

test("Handschrift: kurzer Strich (< 5 mm) und Ecken liegen ≤ 0,5 pt an den Eingabepunkten, Breite konstant", () => {
  const short = track([[0, 0], [3, 4], [8, 1], [11, 6]]); // < 14 pt
  for (const points of [short, loop, N, dot]) {
    const f = flatten(points);
    expect(Math.max(...points.map((q) => openDist(q, f)))).toBeLessThanOrEqual(0.5);
    expect(Math.max(...f.map((q) => openDist(q, points)))).toBeLessThanOrEqual(0.5);
  }
  expect(savedWidth({ ...s(0.5), points: short })).toBe(2);
});

test("Handschrift: Speichern (Rust rundet auf 0,01) → Neu-Öffnen erhält die Form", () => {
  for (const points of [circle, loop, N, dot]) {
    const st: Item = { ...s(0.5), size: 2.2, points };
    const saved = JSON.parse(JSON.stringify(toData(st)), (_, v: unknown) => (typeof v === "number" ? Math.round(v * 100) / 100 : v));
    const back = fromData(ItemData.parse(saved));
    expect(hausdorff(flatten(back.points), flatten(points))).toBeLessThan(0.05);
    expect(savedWidth(back)).toBeCloseTo(savedWidth(st), 2);
  }
}, 30_000); // Hausdorff-Vergleich dauert unter paralleler Last > 5 s

test("Form-Erkennung: Linie, Pfeil, Dreieck, Rechteck, Kreis, Ellipse aus wackligen Freihand-Zügen", () => {
  // Zug durch Eckpunkte, 20 Zwischenpunkte je Kante, leichtes Zittern (±0,8 pt)
  const wob = (i: number) => Math.sin(i * 1.7) * 0.8;
  const path = (...c: [number, number][]): InkPoint[] => c.slice(1).flatMap((b, k) => {
    const a = c[k] ?? b;
    return Array.from({ length: 20 }, (_, i): InkPoint => [a[0] + ((b[0] - a[0]) * i) / 20 + wob(i + k), a[1] + ((b[1] - a[1]) * i) / 20 - wob(i), 0.4 + (i % 3) * 0.1]);
  }).concat([[...(c.at(-1) ?? [0, 0]), 0.5]]);
  const ring = (rx: number, ry: number): InkPoint[] => Array.from({ length: 80 }, (_, i): InkPoint => [100 + rx * Math.cos(i / 12.6 + 0.3) + wob(i), 100 + ry * Math.sin(i / 12.6 + 0.3), 0.5]);
  const kind = (p: InkPoint[]) => recognize(p).kind;
  const rec = recognize;
  expect(kind(path([0, 0], [100, 30]))).toBe("line");
  expect(kind(path([0, 0], [50, 40], [100, 0]))).toBe("curve"); // offener Haken → geglättete Kurve
  // Linie bevorzugt: zwei kleine Wellen (±9 pt auf 120 pt) sind Zittern, keine Kurve
  expect(kind(Array.from({ length: 60 }, (_, i): InkPoint => [i * 2, Math.sin((i / 59) * 4 * Math.PI) * 9, 0.5]))).toBe("line");
  expect(kind(path([0, 0], [100, 0], [85, -10], [100, 0], [85, 10]))).toBe("arrow");
  expect(kind(path([0, 0], [100, 0], [50, 80], [2, 3]))).toBe("triangle");
  expect(kind(path([50, 0], [100, 0], [100, 60], [0, 60], [0, 0], [48, 2]))).toBe("rect"); // Start mitten auf der Kante
  expect(kind(ring(50, 50))).toBe("ellipse");
  const r = rec(path([0, 0], [100, 0], [100, 60], [0, 60], [1, 2])).points;
  expect([new Set(r.map((q) => q[0])).size, new Set(r.map((q) => q[1])).size, r.length]).toEqual([2, 2, 8]); // achsparallel, geschlossen (Ecken doppelt → spitz)
  const c = rec(ring(50, 50)).points, e = rec(ring(60, 30)).points;
  const radii = (q: InkPoint[]) => q.map(([x, y]) => Math.hypot(x - 100, y - 100));
  expect(Math.max(...radii(c)) - Math.min(...radii(c))).toBeLessThan(1.5); // Kreis bleibt rund
  expect(Math.max(...e.map((q) => q[0])) - Math.min(...e.map((q) => q[0]))).toBeGreaterThan(110); // Ellipse behält Form
  expect(new Set(c.map((q) => q[2])).size).toBe(1); // gleichmäßiger Druck
});

test("Form-Erkennung: gerader Pfeil in Varianten, gebogener Pfeil nicht", () => {
  const wob = (i: number) => Math.sin(i * 1.7) * 0.8;
  const path = (...c: [number, number][]): InkPoint[] => c.slice(1).flatMap((b, k) => {
    const a = c[k] ?? b;
    return Array.from({ length: 20 }, (_, i): InkPoint => [a[0] + ((b[0] - a[0]) * i) / 20 + wob(i + k), a[1] + ((b[1] - a[1]) * i) / 20 - wob(i), 0.5]);
  }).concat([[...(c.at(-1) ?? [0, 0]), 0.5]]);
  const kind = (p: InkPoint[]) => recognize(p).kind;
  expect(kind(path([0, 0], [100, 0], [85, -10], [100, 0], [85, 10]))).toBe("arrow"); // Haken hin und zurück
  expect(kind(path([0, 0], [100, 0], [88, -8]))).toBe("arrow"); // nur ein Haken
  expect(kind(path([0, 0], [100, 0], [86, -9], [86, 9], [100, 0]))).toBe("arrow"); // Dreieck-Spitze
  expect(kind(path([10, 90], [40, 60], [70, 30], [95, 5], [80, 6], [95, 5], [94, 20]))).toBe("arrow"); // schräg
  // Schaft mit 3 pt Zittern über 120 pt bleibt gerade
  const shaky: InkPoint[] = Array.from({ length: 60 }, (_, i): InkPoint => [i * 2, Math.sin(i * 0.9) * 3, 0.5]);
  expect(kind([...shaky, ...path([118, 0], [104, -10], [118, 0], [104, 10]).slice(1)])).toBe("arrow");
  const a = recognize(path([0, 0], [100, 0], [85, -10], [100, 0], [85, 10]))?.points ?? [];
  expect(a).toHaveLength(8); // Spitze und Haken-Enden doppelt → spitz
  expect(a[1]?.[0]).toBeCloseTo(100, -1); // Spitze vorn
  // gebogener Schaft (Viertelkreis) + Spitze → kein Pfeil
  const arc: InkPoint[] = Array.from({ length: 40 }, (_, i): InkPoint => [100 * Math.sin((i / 39) * 1.57), 100 - 100 * Math.cos((i / 39) * 1.57), 0.5]);
  expect(kind([...arc, ...path([100, 100], [92, 86], [100, 100], [86, 94]).slice(1)])).not.toBe("arrow");
});

test("Form-Erkennung: Wurzelzeichen mit und ohne Anstrich, Dach waagrecht", () => {
  const path = (...c: [number, number][]): InkPoint[] => c.slice(1).flatMap((b, k) => {
    const a = c[k] ?? b;
    return Array.from({ length: 15 }, (_, i): InkPoint => [a[0] + ((b[0] - a[0]) * i) / 15 + Math.sin(i * 1.3) * 0.6, a[1] + ((b[1] - a[1]) * i) / 15, 0.5]);
  }).concat([[...(c.at(-1) ?? [0, 0]), 0.5]]);
  const r1 = recognize(path([0, 50], [8, 45], [20, 80], [40, 0], [120, 3]));
  const r2 = recognize(path([8, 45], [20, 80], [42, 2], [110, -2]));
  expect(r1?.kind).toBe("root");
  expect(r2?.kind).toBe("root");
  for (const r of [r1, r2]) {
    const q = r?.points ?? [];
    expect(q.at(-1)?.[1]).toBe(q.at(-2)?.[1]); // Dach exakt waagrecht
  }
  expect(r1?.points).toHaveLength(8);
  // ✓-Haken (kein Dach) und Funktionsgraphen sind keine Wurzel
  expect(recognize(path([0, 40], [15, 60], [50, 0])).kind).toBe("curve");
});

test("Funktionsgraphen: werden zur geglätteten Kurve, keine Linie", () => {
  const graph = (f: (x: number) => number) => Array.from({ length: 120 }, (_, i): InkPoint => [i, f(i) + Math.sin(i * 2.1) * 1.2, 0.5]);
  const para = (x: number) => 20 + ((x - 60) ** 2) / 50, ex = (x: number) => 100 - (Math.exp(x / 26) - 1), ln = (x: number) => 100 - 18 * Math.log(1 + x);
  for (const f of [para, ex, ln]) {
    const raw = graph(f);
    expect(recognize(raw).kind).toBe("curve");
    // Abstand zur echten Kurve (nicht senkrecht: am steilen Rand zählt sonst jede Querverschiebung vielfach)
    const ideal = Array.from({ length: 1191 }, (_, i) => [i / 10, f(i / 10)] as const);
    const sm = smoothCurve(raw), dev = (p: InkPoint[]) => Math.max(...p.slice(4, -4).map(([x, y]) => Math.min(...ideal.map(([u, v]) => Math.hypot(x - u, y - v)))));
    expect(sm[0]?.slice(0, 2)).toEqual(raw[0]?.slice(0, 2)); // Enden fest
    expect(sm.at(-1)?.slice(0, 2)).toEqual(raw.at(-1)?.slice(0, 2));
    expect(dev(sm)).toBeLessThan(dev(raw)); // weniger Zittern …
    expect(dev(sm)).toBeLessThan(2); // … Verlauf bleibt
  }
});

test("Erkannte Form weiterziehen: skaliert um Mitte bzw. Startpunkt", () => {
  const ring: InkPoint[] = Array.from({ length: 9 }, (_, i): InkPoint => [100 + 50 * Math.cos(i * Math.PI / 4), 100 + 50 * Math.sin(i * Math.PI / 4), 0.5]);
  const big = dragShape("ellipse", ring, [150, 100], [200, 100]);
  expect(Math.hypot((big[3]?.[0] ?? 0) - 100, (big[3]?.[1] ?? 0) - 100)).toBeCloseTo(100);
  const arrow: InkPoint[] = [[0, 0, 0.5], [100, 0, 0.5], [85, -8, 0.5], [100, 0, 0.5], [85, 8, 0.5]];
  const half = dragShape("arrow", arrow, [85, 8], [42.5, 4]);
  expect(half[0]).toEqual([0, 0, 0.5]);
  expect(half[1]?.[0]).toBeCloseTo(50);
  expect(dragShape("root", arrow, [85, 8], [0, 0])[1]?.[0]).toBeGreaterThan(0); // nie auf null zusammenfallen
});

test("B1 cutStroke: Mitte raus → zwei Teile mit Schnittpunkten auf dem Kreis; daneben null; ganz drin []; Teile überleben Speichern → Laden", () => {
  const pts: InkPoint[] = [[0, 0, 0.25], [100, 0, 0.75]]; // Druck linear: 0.25 + x/200
  expect(cutStroke(pts, 50, 0, 10)).toEqual([[[0, 0, 0.25], [40, 0, 0.45]], [[60, 0, 0.55], [100, 0, 0.75]]]);
  expect(cutStroke(pts, 50, 20, 10)).toBeNull();
  expect(cutStroke(pts, 50, 0, 80)).toEqual([]);
  expect(cutStroke(pts, 0, 0, 10)).toEqual([[[10, 0, 0.3], [100, 0, 0.75]]]); // Anfang weg
  expect(cutStroke([[5, 5, 0.5]], 5, 6, 2)).toEqual([]); // Punkt
  // Kreis zwischen zwei Stützpunkten eines mehrteiligen Strichs
  expect(cutStroke([[0, 0, 0.5], [10, 0, 0.5], [10, 100, 0.5]], 10, 50, 5)?.map((f) => f.map((q) => q.map((v) => +v.toFixed(9))))).toEqual([[[0, 0, 0.5], [10, 0, 0.5], [10, 45, 0.5]], [[10, 55, 0.5], [10, 100, 0.5]]]);
  const part = { ...s(0.5), points: [[60, 0, 0.44], [100, 0, 0.6]] as InkPoint[] };
  const back = fromData(ItemData.parse(JSON.parse(JSON.stringify(toData(part)))));
  expect(back.points).toEqual(part.points);
});

test("Marker liegen unter Stift-Strichen, Formen behalten ihre Reihenfolge; Formen immer Ebene 2", async () => {
  const { inkOrder, layerOf } = await import("./ink");
  const o = (id: number, kind: Item["kind"], page = 0) => ({ ...it(kind, [[0, 0], [1, 1]]), id, page });
  const order = inkOrder([o(1, "rect"), o(2, "ink"), o(3, "marker"), o(4, "ink", 1), o(5, "highlight", 1), o(6, "image")]).map((x) => x.id);
  expect(order).toEqual([1, 3, 2, 5, 4, 6]);
  expect(layerOf({ kind: "rect", layer: 3 })).toBe(2);
  expect(layerOf({ kind: "text", layer: 2 })).toBe(2);
  expect(layerOf({ kind: "ink" })).toBe(3);
});
