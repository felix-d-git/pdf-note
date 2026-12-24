// @vitest-environment jsdom
// App-Rahmen: Tabs, Öffnen-Fehler, Favoriten, neue Notiz mit Vorlage (Backend und Dokumentansicht sind Attrappen).
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import { T } from "./i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({ calls: [] as [string, Record<string, unknown>][], pick: "", fail: {} as Record<string, unknown> }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
    h.calls.push([cmd, args]);
    if (cmd === "open_pdf") {
      const p = String(args.path);
      if (p in h.fail) throw h.fail[p];
      return { sizes: p.includes("leer") ? [] : [[595, 842]], rev: 0, inserted: 0, items: [] };
    }
    if (cmd === "existing") return (args.paths as string[]).map(() => true);
    return null;
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ setTitle: async () => {}, onCloseRequested: async () => () => {} }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ message: async () => "", open: async () => h.pick, save: async () => h.pick }));
vi.mock("./DocView", async (orig) => ({ ...(await orig<typeof import("./DocView")>()), DocView: () => null }));

let host: HTMLElement;
let unmount = () => {};
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("pdfnote.tour", "1");
  h.calls.length = 0;
  h.fail = {};
  host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  act(() => root.render(<App />));
  unmount = () => {
    act(() => root.unmount());
    host.remove();
  };
});
afterEach(() => unmount());

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r))));
const all = (s: string) => [...host.querySelectorAll<HTMLElement>(s)];
const byLabel = (l: string) => host.querySelector<HTMLElement>(`[aria-label="${l}"]`) as HTMLElement;
const click = async (el: HTMLElement) => {
  act(() => el.click());
  await settle();
};
const openFile = async (p: string) => {
  h.pick = p;
  await click(byLabel(T.open));
};
const key = (el: Element, k: string) => act(() => void el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })));

test("Tabs: Rolle, Auswahl, Pfeiltasten, benanntes Schließen, Mittelklick", async () => {
  await openFile("C:\\x\\a.pdf");
  await openFile("C:\\x\\b.pdf");
  const tabs = () => all("[role=tablist] [role=tab]");
  const state = () => tabs().map((t) => `${t.textContent} ${t.getAttribute("aria-selected")} ${t.tabIndex}`);
  expect(state()).toEqual(["a.pdf false -1", "b.pdf true 0"]);
  expect(all("[role=tab] *").filter((e) => e.matches("button,a,input"))).toEqual([]);
  key(tabs()[1] as HTMLElement, "ArrowRight");
  expect(state()).toEqual(["a.pdf true 0", "b.pdf false -1"]);
  expect(document.activeElement).toBe(tabs()[0]);
  expect(byLabel(`${T.close}: b.pdf`)).not.toBeNull();
  act(() => void tabs()[1]?.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 1 })));
  await settle();
  expect(state()).toEqual(["a.pdf true 0"]);
});

test("Favorit ist sichtbar: Akzent schlägt die Grundfarbe, Stern gefüllt", async () => {
  await openFile("C:\\x\\a.pdf");
  await click(byLabel(T.recent));
  await click(byLabel(T.fav));
  expect(byLabel(T.unfav).className).toContain("text-accent!");
  expect(byLabel(T.unfav).className).toContain("fill-current");
});

test("Esc schließt „Zuletzt geöffnet“", async () => {
  await click(byLabel(T.recent));
  expect(byLabel(T.recent).getAttribute("aria-pressed")).toBe("true");
  key(document.body, "Escape");
  expect(byLabel(T.recent).getAttribute("aria-pressed")).toBe("false");
});

test("Öffnen-Fehler: verständlich mit Dateiname, kein Zod-JSON; 0 Seiten → kein Tab, Backend geschlossen", async () => {
  const toast = () => host.querySelector("[role=status]")?.textContent ?? "";
  await openFile("C:\\x\\leer.pdf");
  expect(toast()).toContain(T.openBroken("leer.pdf"));
  expect(toast()).not.toContain("too_small");
  expect(all("[role=tab]")).toEqual([]);
  expect(h.calls.filter(([c]) => c === "close_pdf")).toHaveLength(1);
  h.fail = { "C:\\a.pdf": "MuPDF error, code: 7, message: no objects found", "C:\\b.pdf": "Nicht da (os error 2)", "C:\\c.pdf": "x (os error 5)", "C:\\d.pdf": "komisch" };
  for (const [p, want] of [["C:\\a.pdf", T.openBroken("a.pdf")], ["C:\\b.pdf", T.openNotFound("b.pdf")], ["C:\\c.pdf", T.openDenied("c.pdf")], ["C:\\d.pdf", T.openFailed("d.pdf", "komisch")]] as const) {
    await openFile(p);
    expect(toast()).toContain(want);
  }
});

test("Leeres Fenster hat Öffnen und Neu; Zuletzt-Liste nennt den Ordner", async () => {
  expect(all("button").some((b) => b.textContent === T.open)).toBe(true);
  expect(all("summary").some((b) => b.textContent === T.newShort)).toBe(true);
  await openFile("C:\\ordner\\a.pdf");
  await click(byLabel(T.recent));
  expect(host.querySelector("ul")?.textContent).toContain("C:\\ordner");
});

test("Neue Notiz-PDF mit Vorlage: Vorlagenseite statt der leeren, gespeichert, dann geöffnet", async () => {
  h.pick = "C:\\x\\n.pdf";
  await click(all("[data-close]").find((b) => b.textContent === T.squared) as HTMLElement);
  expect(h.calls.map(([c]) => c).filter((c) => c !== "existing" && c !== "startup_path"))
    .toEqual(["new_pdf", "open_pdf", "page_op", "page_op", "save_pdf", "close_pdf", "open_pdf"]);
  expect(h.calls.find(([c]) => c === "page_op")?.[1].op).toMatchObject({ op: "blank", at: 0, template: "grid" });
});

test("„Neu“ auf den Pfad eines offenen Tabs: abgelehnt, bevor new_pdf läuft (mit und ohne Vorlage)", async () => {
  await openFile("C:\\x\\a.pdf");
  h.pick = "c:/x/A.pdf";
  for (const label of [T.blank, T.squared]) {
    await click(all("[data-close]").find((b) => b.textContent === label) as HTMLElement);
  }
  expect(h.calls.filter(([c]) => c === "new_pdf")).toEqual([]);
  expect(host.querySelector("[role=status]")?.textContent).toContain(T.newOverOpen("A.pdf"));
});
