// @vitest-environment jsdom
// Datenverlust-Regressionen (#64, #84, #87, #89): Speichern, Undo und Auswahl bei laufender Operation bzw. Sperre.
import { message, open, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DocView, inPage, type DocApi, type Snap } from "./DocView";
import { dropDoc } from "./docstore";
import { T } from "./i18n";
import { imageItem, type Item } from "./ink";
import type { PageView } from "./PageView";
import { DEFAULT_SETTINGS } from "./settings";

type Call = { cmd: string; args: Record<string, unknown>; done: (v: unknown) => void; fail: (e: unknown) => void };
const calls = vi.hoisted(() => [] as Call[]);
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args: Record<string, unknown>) => new Promise((done, fail) => calls.push({ cmd, args, done, fail })),
}));
const events = vi.hoisted(() => ({} as Record<string, (e: { payload: unknown }) => void>));
const unlisten = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/event", () => ({ listen: async (name: string, f: (e: { payload: unknown }) => void) => ((events[name] = f), unlisten) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn(), message: vi.fn() }));
const page = vi.hoisted(() => ({} as { p: ComponentProps<typeof PageView> }));
vi.mock("./PageView", async (orig) => ({
  ...(await orig<typeof import("./PageView")>()),
  PageView: (p: ComponentProps<typeof PageView>) => ((page.p = p), null),
  Thumb: () => null,
}));

const stroke = (id: number): Item => ({ id, page: 0, kind: "ink", color: [0, 0, 0], size: 2, points: [[1, 1, 0.5], [9, 9, 0.5]], text: "", opacity: 1, simulated: false });
const state = (rev: number) => ({ sizes: [[600, 800]], rev, inserted: 0, items: [] });
const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const sent = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const answer = async (cmd: string, v: unknown) => {
  const c = sent(cmd).at(-1);
  act(() => c?.done(v));
  await tick();
};
const key = (k: string, ctrlKey = false) => act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: k, ctrlKey, bubbles: true })));

let root: Root;
let host: HTMLDivElement;
const apis = new Map<string, DocApi>();
const savedAs = vi.fn();
const dirty = vi.fn();
const mount = (items: Item[] = [], encrypted = false) => {
  const init: Snap = { items, rev: 0, sizes: [[600, 800]], encrypted };
  root = createRoot(host);
  act(() => root.render(<DocView id={1} view="1" path="a.pdf" init={init} visible active marked={false} settings={DEFAULT_SETTINGS} style={{}}
    apis={apis} sideOpen={false} onSide={() => {}} onDirty={dirty} onSavedAs={savedAs} onFocus={() => {}} />));
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  Element.prototype.scrollTo = () => {};
  localStorage.clear();
  calls.length = 0;
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  dropDoc(1);
  vi.unstubAllGlobals();
});

test("#84 Speichern wartet auf die laufende Seitenoperation und schreibt den aktuellen Stand", async () => {
  mount();
  act(() => void page.p.onSpace(10, 20));
  let saved = false;
  const p = apis.get("1")?.save().then(() => (saved = true));
  await tick();
  act(() => page.p.onAdd(stroke(5)));
  expect(sent("save_pdf")).toHaveLength(0);
  expect(saved).toBe(false);
  await answer("page_op", state(1));
  expect(sent("save_pdf")[0]?.args.items).toHaveLength(1);
  expect(saved).toBe(false);
  await answer("save_pdf", null);
  await p;
  expect(saved).toBe(true);
});

test("#87 zweite Seitenoperation wartet; mit veralteten Koordinaten gibt es eine Meldung statt eines Aufrufs", async () => {
  mount();
  act(() => page.p.onSpace(10, 20));
  act(() => page.p.onSpace(30, 20));
  await tick();
  expect(sent("page_op")).toHaveLength(1);
  await answer("page_op", state(1));
  expect(sent("page_op")).toHaveLength(1);
  expect(host.textContent).toContain(T.opStale);
});

test("#64 Strich während Rückgängig: Strich bleibt, Backend geht zurück auf seinen Stand", async () => {
  mount();
  act(() => page.p.onSpace(10, 20));
  await tick();
  await answer("page_op", state(1));
  key("z", true);
  await tick();
  expect(sent("goto_rev")[0]?.args.rev).toBe(0);
  act(() => page.p.onAdd(stroke(5)));
  await answer("goto_rev", null);
  expect(sent("goto_rev")[1]?.args.rev).toBe(1);
  await answer("goto_rev", null);
  expect(page.p.items.map((i) => i.id)).toEqual([5]);
});

test("#89 gesperrte Ebene: Entf lässt ausgewählte Objekte stehen", () => {
  localStorage.setItem("pdfnote.locks", JSON.stringify({ "a.pdf": [3] }));
  mount([stroke(5)]);
  act(() => page.p.onSelect(0, [5]));
  expect(page.p.selected).toEqual([]);
  key("Delete");
  expect(page.p.items).toHaveLength(1);
});

test("#86 geänderter Markdown-Editor zählt beim Schließen als ungespeichert", async () => {
  mount();
  expect(await apis.get("1")?.leave()).toBe(false);
  act(() => host.querySelector<HTMLButtonElement>(`button[aria-label^="${T.markdownPage}"]`)?.click());
  const ta = host.querySelector("textarea") as HTMLTextAreaElement;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(ta, "# neu");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(await apis.get("1")?.leave()).toBe(true);
});

const press = (label: string) => act(() => host.querySelector<HTMLButtonElement>(`button[aria-label^="${label}"]`)?.click());

test("#101 Schwärzen-Modus ist sichtbar, Esc beendet ihn", () => {
  mount();
  press(T.redact);
  expect(host.textContent).toContain(T.redactHint);
  key("Escape");
  expect(host.textContent).not.toContain(T.redactHint);
});

test("#101 nach dem Platzieren der Unterschrift gilt wieder das vorige Werkzeug", async () => {
  vi.stubGlobal("Image", class { naturalWidth = 10; naturalHeight = 10; decode = () => Promise.resolve(); });
  localStorage.setItem("pdfnote.sign", JSON.stringify({ sign: "AAAA" }));
  mount();
  key("r");
  key("Escape");
  key("p");
  press(T.sign);
  expect(page.p.tool).toBe("sign");
  act(() => page.p.onSign("sign", 50, 50));
  await tick();
  expect(page.p.items).toHaveLength(1);
  expect(page.p.tool).toBe("pen");
});

test("#101 zu hohe Seitenzahl meldet die Seitenzahl des Dokuments", () => {
  mount();
  const input = host.querySelector<HTMLInputElement>(`input[aria-label="${T.page}"]`) as HTMLInputElement;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "99");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => input.form?.requestSubmit());
  expect(host.textContent).toContain(T.pageTooHigh(1));
});

test("#77 geschütztes Original: Verschlüsseln vorbelegt, Passwort leer, Abschalten warnt", () => {
  mount([], true);
  press(T.saveAs);
  const lock = () => host.querySelector(`button[aria-label="${T.encrypt}"]`) as HTMLButtonElement;
  expect(lock().getAttribute("aria-pressed")).toBe("true");
  expect([...host.querySelectorAll<HTMLInputElement>('input[type="password"]')].map((i) => i.value)).toEqual(["", ""]);
  expect(host.textContent).not.toContain(T.plainCopy);
  act(() => lock().click());
  expect(host.textContent).toContain(T.plainCopy);
});

const fail = async (cmd: string, e: string) => {
  const c = sent(cmd).at(-1);
  act(() => c?.fail(e));
  await tick();
};

test("Warnung UNDO_GEKUERZT erscheint als verständlicher Hinweis", async () => {
  mount();
  act(() => page.p.onSpace(10, 20));
  await tick();
  await answer("page_op", { ...state(1), warning: "UNDO_GEKUERZT" });
  expect(host.textContent).toContain(T.undoCut);
  expect(host.textContent).not.toContain("UNDO_GEKUERZT");
});

test("#80 laufende OCR ist abbrechbar; Abbruch ist kein Fehler", async () => {
  mount();
  press(T.ocr);
  await tick();
  press(T.ocrCancel);
  expect(sent("cancel_ocr")[0]?.args).toEqual({ id: 1 });
  expect(host.querySelector<HTMLButtonElement>(`button[aria-label="${T.ocrCancel}"]`)?.disabled).toBe(true);
  await fail("page_op", "OCR_ABGEBROCHEN");
  expect(host.textContent).toContain(T.ocrCancelled);
  expect(host.textContent).not.toContain("fehlgeschlagen");
});

test("passwortgeschützte Datei beim Einfügen: Meldung mit Dateiname", async () => {
  vi.mocked(open).mockResolvedValue("C:\\x\\geheim.pdf");
  mount();
  press(T.appendPdf);
  await tick();
  await fail("page_op", "PASSWORT_NOETIG");
  expect(host.textContent).toContain(T.insertEncrypted("geheim.pdf"));
});

test("#93 Speichern mit Schreibschutz: Meldung und Speichern unter, Änderungen bleiben", async () => {
  mount();
  act(() => page.p.onAdd(stroke(5)));
  const p = apis.get("1")?.save().catch(() => "abgebrochen");
  await tick();
  await fail("save_pdf", "Zugriff verweigert (os error 5)");
  expect(await p).toBe("abgebrochen");
  expect(host.textContent).toContain(T.saveDenied("a.pdf"));
  expect(host.querySelector(`[role="dialog"][aria-label="${T.saveAs}"]`)).not.toBeNull();
  expect(await apis.get("1")?.leave()).toBe(true);
});

test("#105: Unterschrift/Bild am Rand wird in die Seite geschoben", () => {
  const it = imageItem(0, "x", 100, 40, 590, 5, 150);
  expect(inPage(it, [595, 842]).points.map(([x, y]) => [x, y])).toEqual([[495, 0], [595, 40]]);
});

test("#67 wiederhergestellter Stand ist ungespeichert; Speichern bei geändertem Original führt zu „Speichern unter“", async () => {
  root = createRoot(host);
  const init: Snap = { items: [stroke(1)], rev: 0, sizes: [[600, 800]], restored: true };
  act(() => root.render(<DocView id={1} view="1" path="a.pdf" init={init} visible active marked={false} settings={DEFAULT_SETTINGS} style={{}}
    apis={apis} sideOpen={false} onSide={() => {}} onDirty={dirty} onSavedAs={savedAs} onFocus={() => {}} />));
  const p = apis.get("1")?.save().catch(() => "abgebrochen");
  await tick();
  const c = sent("save_pdf").at(-1);
  act(() => c?.fail("NUR_SPEICHERN_UNTER"));
  expect(await p).toBe("abgebrochen");
  await tick();
  expect(host.querySelector("[role=dialog]")?.getAttribute("aria-label")).toBe(T.saveAs);
});

const vorschlag = (name: string) => ({ kind: "text", name, rect: [10, 10, 80, 30], options: [] });
const detect = async () => {
  press(T.detectPage);
  await tick();
  await answer("form_detect", [vorschlag("Ort"), vorschlag("Ort"), vorschlag("a.b")]);
};

test("#60 Alle übernehmen: ein form_create, Namen auch gegen vorhandene Felder entdoppelt", async () => {
  mount();
  await detect();
  expect(page.p.proposals).toHaveLength(3);
  press(T.acceptAll(3));
  await tick();
  await answer("form_fields", [{ name: "Ort" }]);
  expect(sent("form_create")).toHaveLength(1);
  expect((sent("form_create")[0]?.args.fields as [number, { name: string }][]).map(([p, f]) => [p, f.name])).toEqual([[0, "Ort 2"], [0, "Ort 3"], [0, "ab"]]);
  await answer("form_create", state(1));
  expect(page.p.proposals).toHaveLength(0);
});

test("#60 Einzeln übernehmen behält den Rest; anderer Seitenstand verwirft die Vorschläge; leer meldet sich", async () => {
  mount();
  await detect();
  act(() => page.p.onProposal?.(0, "accept"));
  await tick();
  await answer("form_fields", []);
  await answer("form_create", state(1));
  expect(page.p.proposals?.map((x) => x.id)).toEqual([1, 2]);
  act(() => page.p.onSpace(10, 20));
  await tick();
  await answer("page_op", state(2));
  expect(page.p.proposals).toHaveLength(0);
  press(T.detectPage);
  await tick();
  await answer("form_detect", []);
  expect(host.textContent).toContain(T.noFields);
});

test("ZIEL_OFFEN: Fehler im „Speichern unter“-Dialog, er bleibt offen, Änderungen bleiben", async () => {
  vi.mocked(saveDialog).mockResolvedValue("C:\\x\\b.pdf");
  mount();
  act(() => page.p.onAdd(stroke(5)));
  press(T.saveAs);
  const dlg = () => host.querySelector(`[role="dialog"][aria-label="${T.saveAs}"]`);
  act(() => [...(dlg()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.includes(T.chooseTarget))?.click());
  await tick();
  await fail("save_pdf", "ZIEL_OFFEN");
  expect(dlg()?.textContent).toContain(T.targetOpen);
  expect(await apis.get("1")?.leave()).toBe(true);
});

test("#101 OCR zeigt die Seite x/y; fremde Dokumente und unbrauchbare Daten zählen nicht; danach abgemeldet", async () => {
  unlisten.mockClear();
  mount();
  press(T.ocr);
  await tick();
  const emit = (payload: unknown) => act(() => events["ocr-progress"]?.({ payload }));
  emit({ id: 1, done: 2, total: 7 });
  emit({ id: 2, done: 3, total: 7 });
  emit({ id: 1, done: "x", total: 7 });
  expect(host.textContent).toContain(`${T.ocrRunning} ${T.ocrPage(2, 7)}`);
  await answer("page_op", state(1));
  expect(host.textContent).not.toContain(T.ocrRunning);
  expect(unlisten).toHaveBeenCalled();
});

test("#68 Rückgängig/Wiederholen: Backend-Stand zieht mit; schlägt das fehl, bleibt der Stand", async () => {
  mount();
  act(() => page.p.onAdd(stroke(5)));
  act(() => page.p.onSpace(10, 20));
  await tick();
  await answer("page_op", state(1));
  key("z", true);
  await tick();
  await fail("goto_rev", "kaputt");
  expect(host.textContent).toContain(T.undoFailed("kaputt"));
  key("z", true);
  await tick();
  await answer("goto_rev", null);
  expect(sent("goto_rev").at(-1)?.args.rev).toBe(0);
  key("y", true);
  await tick();
  await answer("goto_rev", null);
  expect(sent("goto_rev").at(-1)?.args.rev).toBe(1);
  expect(page.p.items).toHaveLength(1);
});

test("#68 extern geänderte Datei: Abbrechen speichert nicht, „Trotzdem speichern“ erzwingt", async () => {
  vi.mocked(message).mockResolvedValueOnce(T.cancel).mockResolvedValueOnce(T.saveAnyway);
  mount();
  act(() => page.p.onAdd(stroke(5)));
  const first = apis.get("1")?.save().catch(() => "abgebrochen");
  await tick();
  await fail("save_pdf", "EXTERN_GEAENDERT");
  expect(await first).toBe("abgebrochen");
  expect(host.textContent).toContain(T.notSavedExtern);
  const second = apis.get("1")?.save();
  await tick();
  await fail("save_pdf", "EXTERN_GEAENDERT");
  expect(sent("save_pdf").at(-1)?.args.force).toBe(true);
  await answer("save_pdf", null);
  await second;
  expect(await apis.get("1")?.leave()).toBe(false);
});

test("#68 fehlgeschlagene Seitenoperation: Meldung, Objekte und Stand bleiben", async () => {
  mount([stroke(5)]);
  act(() => page.p.onSpace(10, 20));
  await tick();
  await fail("page_op", "kaputt");
  expect(host.textContent).toContain(T.pageOpFailed("kaputt"));
  expect(page.p.items).toHaveLength(1);
  expect(await apis.get("1")?.leave()).toBe(false);
});

test("Suche offen: nach Objekt-Änderung und Undo wird neu gesucht, die Trefferstelle bleibt", async () => {
  const label = (id: number, y: number): Item => ({ ...stroke(id), kind: "text", text: "Haus", points: [[10, y, 0.5], [60, y + 10, 0.5]] });
  mount([label(1, 10), label(2, 100), label(3, 200)]);
  const later = () => act(async () => void (await new Promise((r) => setTimeout(r, 400))));
  const status = () => host.querySelector('[role="status"].font-mono')?.textContent;
  key("f", true);
  const input = host.querySelector<HTMLInputElement>(`input[aria-label="${T.search}"]`) as HTMLInputElement;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "haus");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => input.form?.requestSubmit());
  await answer("search", []);
  act(() => input.form?.requestSubmit());
  expect(status()).toBe("2/3");
  act(() => page.p.onSelect(0, [1]));
  key("Delete");
  await later();
  await answer("search", []);
  expect(status()).toBe("1/2");
  key("z", true);
  await later();
  await answer("search", []);
  expect(status()).toBe("2/3");
  // Suche zu → nichts tun
  press(T.searchClose);
  const n = sent("search").length;
  act(() => page.p.onSelect(0, [2]));
  key("Delete");
  await later();
  expect(sent("search")).toHaveLength(n);
});

test("Speichern unter: Dokument gehört zur neuen Datei und ist gespeichert; spätere Änderungen und Export nicht", async () => {
  savedAs.mockClear();
  mount([], true);
  const lock = () => host.querySelector<HTMLButtonElement>(`button[aria-label="${T.encrypt}"]`);
  const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text);
  const saveAs = async (target: string, flat: boolean, meanwhile?: () => void) => {
    vi.mocked(saveDialog).mockResolvedValueOnce(target);
    press(T.saveAs);
    if (lock()?.getAttribute("aria-pressed") === "true") act(() => lock()?.click());
    if (flat) press(T.burnIn);
    act(() => button(T.chooseTarget)?.click());
    await tick();
    meanwhile?.();
    await answer("save_pdf", !flat);
  };
  act(() => page.p.onAdd(stroke(5)));
  await saveAs("flach.pdf", true);
  expect(sent("save_pdf")).toHaveLength(1);
  expect(savedAs).not.toHaveBeenCalled();
  expect(dirty).toHaveBeenLastCalledWith(1, true);
  await saveAs("b.pdf", false);
  expect(savedAs).toHaveBeenLastCalledWith(1, "b.pdf");
  expect(dirty).toHaveBeenLastCalledWith(1, false);
  // die neue Datei ist unverschlüsselt → nicht mehr vorbelegt
  press(T.saveAs);
  expect(lock()?.getAttribute("aria-pressed")).toBe("false");
  expect(host.textContent).not.toContain(T.plainCopy);
  act(() => button(T.cancel)?.click());
  await saveAs("c.pdf", false, () => act(() => page.p.onAdd(stroke(6))));
  expect(savedAs).toHaveBeenLastCalledWith(1, "c.pdf");
  expect(dirty).toHaveBeenLastCalledWith(1, true);
});

test("#108 Drucken: alle Seiten im Druck-Container, genau ein Druckdialog, danach aufgeräumt; nichts gespeichert", async () => {
  const sheets: string[] = [];
  vi.stubGlobal("CSSStyleSheet", class { replaceSync(css: string) { sheets.push(css); } });
  Object.defineProperty(document, "adoptedStyleSheets", { configurable: true, writable: true, value: [] });
  let urls = 0;
  const revoke = vi.fn();
  Object.assign(URL, { createObjectURL: () => `blob:${++urls}`, revokeObjectURL: revoke });
  HTMLImageElement.prototype.decode = async () => {};
  const print = vi.fn(() => {
    const imgs = [...document.querySelectorAll<HTMLImageElement>("body > #print-pages img")];
    expect(imgs.map((i) => [i.getAttribute("src"), i.style.width])).toEqual([["blob:1", "600pt"], ["blob:2", "842pt"]]);
  });
  vi.stubGlobal("print", print);
  mount([stroke(5)]);
  act(() => void apis.get("1")?.print());
  await tick();
  act(() => void apis.get("1")?.print()); // während des Aufbaus: ignoriert
  await tick();
  expect(sent("print_prepare")).toHaveLength(1);
  expect(sent("print_prepare")[0]?.args.items).toHaveLength(1);
  await answer("print_prepare", [[600, 800], [842, 595]]);
  await answer("print_page", new ArrayBuffer(1));
  await answer("print_page", new ArrayBuffer(1));
  expect(sent("print_page").map((c) => c.args.index)).toEqual([0, 1]);
  expect(print).toHaveBeenCalledTimes(1);
  expect(sheets[0]).toContain("@page s1 { size: 842pt 595pt; margin: 0 }");
  act(() => void window.dispatchEvent(new Event("afterprint")));
  expect(document.getElementById("print-pages")).toBeNull();
  expect(revoke.mock.calls).toEqual([["blob:1"], ["blob:2"]]);
  expect(sent("save_pdf")).toHaveLength(0);
  expect(page.p.items).toHaveLength(1);
});
