import { describe, expect, it, vi } from "vitest";
import { _test, COARSE, DEFAULT_LIMITS, evict, HIDDEN_MS, pageKey, plan, pngBytes, setLimits, setView, thumbKey, type Entry, type View } from "./render";

const L = { near: 25, far: 5, mb: 1024 };
const sizes = Array.from({ length: 300 }, () => [595, 842] as [number, number]);
const view = (o: Partial<View> = {}): View => ({ doc: 1, center: 150, sizes, scale: 1.5, dpr: 1, version: 0, shown: true, ...o });
const entry = (o: Partial<Entry> = {}): Entry => ({ url: "u", scale: 1.5, version: 0, bytes: 100, used: 0, ...o });

describe("render plan", () => {
  it("sichtbare Seite: erst grob, dann scharf, dann Umgebung und Miniaturen", () => {
    const { jobs } = plan([view()], new Map(), L, true);
    expect(jobs[0]).toMatchObject({ key: pageKey(1, 148), scale: 1.5 * COARSE });
    const sharp = jobs.findIndex((j) => j.key === pageKey(1, 150) && j.scale === 1.5);
    expect(jobs.findIndex((j) => j.key === pageKey(1, 150) && j.scale < 1.5)).toBeLessThan(sharp);
    expect(sharp).toBeLessThan(jobs.findIndex((j) => j.key === pageKey(1, 160)));
    expect(jobs.findIndex((j) => j.key === pageKey(1, 175))).toBeLessThan(jobs.findIndex((j) => j.key === thumbKey(1, 0)));
  });

  it("Zoom: vorhandenes Bild mit alter Skalierung → nur scharf neu, kein grob", () => {
    const { jobs } = plan([view({ scale: 3 })], new Map([[pageKey(1, 150), entry()]]), L, true);
    expect(jobs.filter((j) => j.key === pageKey(1, 150))).toEqual([expect.objectContaining({ scale: 3 })]);
  });

  it("aktiv ±25, versteckt ±5, Miniaturen nur für sichtbare Tabs", () => {
    const { wanted } = plan([view(), view({ doc: 2, shown: false })], new Map(), L, true);
    expect(wanted.has(pageKey(1, 125)) && wanted.has(pageKey(1, 175))).toBe(true);
    expect(wanted.has(pageKey(1, 124)) || wanted.has(pageKey(1, 176))).toBe(false);
    expect(wanted.has(pageKey(2, 145)) && !wanted.has(pageKey(2, 144))).toBe(true);
    expect(wanted.has(thumbKey(1, 299)) && !wanted.has(thumbKey(2, 0))).toBe(true);
  });

  it("Springen: Seiten außerhalb des neuen Fensters werden nicht mehr geplant (= abgebrochen)", () => {
    const { jobs } = plan([view({ center: 10 })], new Map(), L, true);
    expect(jobs.some((j) => j.key === pageKey(1, 150))).toBe(false);
  });

  it("über der Grenze: nur noch sichtbare Seiten", () => {
    const { jobs } = plan([view()], new Map(), L, false);
    expect(jobs.every((j) => Math.abs(Number(j.key.split(":")[1]) - 150) <= 2)).toBe(true);
  });

  it("Split mit selbem Dokument: jede Seite nur einmal", () => {
    const { jobs } = plan([view(), view()], new Map(), L, true);
    expect(new Set(jobs.map((j) => `${j.key}@${j.scale}`)).size).toBe(jobs.length);
  });
});

describe("zwei Ansichten desselben Dokuments", () => {
  it("#68 weit auseinander: beide Fenster werden geplant und keines verdrängt das andere", () => {
    const views = [view({ center: 10 }), view({ center: 250 })];
    const { wanted, jobs } = plan(views, new Map(), L, true);
    for (const i of [10, 250]) expect(jobs.some((j) => j.key === pageKey(1, i))).toBe(true);
    const have = new Map([10, 250].map((i) => [pageKey(1, i), entry()]));
    expect(evict(have, wanted, new Set([1]), 1000)).toEqual([]);
  });
});

describe("render plan, zwei Zooms", () => {
  it("Split mit verschiedenem Zoom: nach dem Rendern bleibt nichts zu tun (#88)", () => {
    const views = [view({ scale: 1 }), view({ scale: 2 })];
    const done = new Map<string, Entry>();
    for (const j of plan(views, done, L, true).jobs) done.set(j.key, entry({ scale: j.scale }));
    expect(plan(views, done, L, true).jobs).toEqual([]);
    expect(done.get(pageKey(1, 150))?.scale).toBe(2);
  });
});

describe("render evict", () => {
  it("versteckter/geschlossener Tab: Ungewolltes sofort weg, sichtbarer Tab: LRU bis unter die Grenze", () => {
    const e = new Map([
      ["1:0", entry({ used: 1 })],
      ["1:1", entry({ used: 3 })],
      ["1:2", entry({ used: 2 })],
      ["2:0", entry()],
      ["2:1", entry()],
    ]);
    expect(evict(e, new Set(["1:2", "2:0"]), new Set([1]), 1000).sort()).toEqual(["2:1"]);
    expect(evict(e, new Set(["1:2", "2:0"]), new Set([1]), 300).sort()).toEqual(["1:0", "2:1"]);
  });

  it("PNG-Kopf → dekodierte Bytes", () => {
    const b = new ArrayBuffer(24), v = new DataView(b);
    v.setUint32(16, 100);
    v.setUint32(20, 50);
    expect(pngBytes(b)).toBe(20000);
  });
});

describe("render Speicher", () => {
  it("Grenze eingehalten; versteckter Tab gibt nach HIDDEN_MS frei, sichtbare Seite bleibt; Schließen gibt alles frei", async () => {
    vi.useFakeTimers();
    let n = 0;
    const gone: string[] = [];
    URL.createObjectURL = () => `blob:${n++}`;
    URL.revokeObjectURL = (u) => void gone.push(u);
    // 1000 × 1000 px = 4 MB dekodiert
    const png = new ArrayBuffer(24), d = new DataView(png);
    d.setUint32(16, 1000);
    d.setUint32(20, 1000);
    _test.setRender(() => Promise.resolve(png));
    const settle = () => vi.advanceTimersByTimeAsync(0);
    const pages = () => [..._test.entries.keys()].filter((k) => /^1:\d/.test(k)).sort();
    const bytes = () => [..._test.entries.values()].reduce((s, e) => s + e.bytes, 0);

    // Grenze 40 MB: Umgebung wird nur bis dorthin gerendert
    setLimits({ near: 50, far: 2, mb: 40 });
    setView("a", view({ sizes: sizes.slice(0, 101), center: 50 }));
    await settle();
    expect(bytes()).toBeLessThanOrEqual(40 * 2 ** 20 + 4e6);

    setLimits(DEFAULT_LIMITS);
    setView("a", view({ center: 50, shown: false }));
    await settle();
    await vi.advanceTimersByTimeAsync(HIDDEN_MS - 1);
    expect(pages()).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(1);
    expect(pages()).toEqual(["1:49", "1:50", "1:51"]);

    setView("a", null);
    await settle();
    expect(_test.entries.size).toBe(0);
    await vi.advanceTimersByTimeAsync(1000); // Freigabe erst nach dem Bildtausch
    expect(gone).toHaveLength(n);
    vi.useRealTimers();
  });
});
