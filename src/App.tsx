import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { message, open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { ArrowLeftRight, CircleHelp, Columns2, File, FileWarning, FolderOpen, Grid3x3, History, Keyboard, Monitor, Moon, NotebookPen, Plus, Settings as Gear, Star, Sun, TextAlignJustify, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { z } from "zod";
import { dropDoc } from "./docstore";
import { errText } from "./errors";
import { DocView, PageState, toSnap, type DocApi, type Snap } from "./DocView";
import { CmdPalette, Help } from "./help";
import { T } from "./i18n";
import { comboOf, KEYS, keyMap } from "./keys";
import { openError } from "./openError";
import { firstFile, fromSession, loadSession, storeSession, toSession, type DocStart, type Session } from "./session";
import { addRecent, applyTheme, captureBinding, describe, loadRecent, loadSettings, storeRecent, toggleFav, type Recent, LIMITS, storeSettings, type Settings } from "./settings";
import { Offer, RecoveryDialog, useBackup } from "./recovery";
import { setLimits } from "./render";
import {
  activeId, closeTab, cycle, EMPTY_TABS, focus, moveTab, openTab, samePath, pickDoc, setDirty, setPath, show, toggleSplit, toPane, viewActive, type Pane, type Tab,
} from "./tabs";
import { Tour, tourSeen } from "./tour";
import { BTN as btn, Dialog, FIELD, IconBtn, Menu, MenuItem, NumField, on, pwProblem, Toast, useEscape, useFit, useOutside, HIT_PX } from "./ui";

const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;
/** Sitzung einmal je Programmstart wiederherstellen (StrictMode führt Effekte doppelt aus); Öffnen wartet darauf */
let restored: Promise<void> | undefined;
/** danach die Explorer-PDF – erst dann Pfade aus zweitem Start, sonst wird die zuletzt fertig geladene aktiv */
let started: Promise<void> | undefined;
const NO_VIEW: DocStart = { zoom: 1, left: 0, top: 0, layer: 2, mouse: "lasso", pen: "pen" };

export default function App() {
  const [state, setState] = useState(EMPTY_TABS);
  const [inits, setInits] = useState(new Map<number, Snap>());
  /** Ansicht je Dokument aus der letzten Sitzung */
  const [starts, setStarts] = useState(new Map<number, DocStart>());
  /** beim Wiederherstellen nicht mehr gefundene Dateien (Hinweis-Symbol) */
  const [missing, setMissing] = useState<string[]>([]);
  const [help, setHelp] = useState(false);
  const [palette, setPalette] = useState(false);
  const [tour, setTour] = useState(() => !tourSeen());
  const [ratio, setRatio] = useState(0.5);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [showSettings, setShowSettings] = useState(false);
  const settingsPop = useRef<HTMLDivElement>(null);
  useOutside(showSettings, (t) => !!settingsPop.current?.contains(t), () => setShowSettings(false));
  const [showRecent, setShowRecent] = useState(false);
  const [recent, setRecentState] = useState(loadRecent);
  useEscape(showRecent, () => setShowRecent(false));
  useFit(settingsPop, showSettings);
  const setRecent = (f: (r: Recent) => Recent) => setRecentState((r) => {
    const n = f(r);
    storeRecent(n);
    return n;
  });
  const onSavedAs = useCallback((id: number, path: string) => {
    setState((s) => setPath(s, id, path));
    setRecent((x) => addRecent(x, path));
  }, []);
  const [capture, setCapture] = useState<"lasso" | "eraser">();
  const [error, setError] = useState<string>();
  const closeError = useCallback(() => setError(undefined), []);
  const [pwAsk, setPwAsk] = useState<{ file: string; wrong: boolean; done: (pw: string | null) => void }>();
  /** Tab-Ziehen: Ziel in der Tab-Leiste (`to`) oder Hälfte im Split View (`pane`) */
  const [drop, setDrop] = useState<{ from: number; to?: number; pane?: Pane }>();
  /** Seitenleiste im Split View: startet eingeklappt, Symbol holt sie zurück (ändert nicht die gespeicherte Wahl) */
  const [splitSide, setSplitSide] = useState({ split: false, open: false });
  if (splitSide.split !== state.split) setSplitSide({ split: state.split, open: false });
  const nextId = useRef(1);
  const opening = useRef<string[]>([]);
  /** Sitzung erst speichern, wenn sie vollständig wiederhergestellt ist */
  const sessionReady = useRef(false);
  /** geschlossene Dokumente: die Wiederherstellung setzt sie nicht wieder ein */
  const closed = useRef(new Set<number>());
  /** Schließen-Rückfrage läuft (sie wartet auf Operationen → kein zweites Schließen daneben) */
  const leaving = useRef(false);
  /** Zwischensicherungen eines abgestürzten Laufs (#67), eine nach der anderen */
  const [offers, setOffers] = useState<Offer[]>([]);
  /** Beenden beschlossen: nichts mehr sichern */
  const quitting = useRef(false);
  /** je Ansicht: `${id}`, zweite Ansicht derselben PDF `${id}b` */
  const [apis] = useState(() => new Map<string, DocApi>());
  const split = useRef<HTMLDivElement>(null);
  /** trägt --r/--r2 für Hälften und ihre Tab-Leisten */
  const root = useRef<HTMLDivElement>(null);
  const tabDrag = useRef<{ from: number; x: number; y: number; moved: boolean }>(null);

  const { tabs, panes } = state;
  const current = tabs.find((t) => t.id === activeId(state));
  // Für Listener, die nur einmal registriert werden
  const live = useRef<{
    tabs: Tab[]; state: typeof state; ratio: number; side: boolean; openPath: (p: string) => Promise<void>; restore: () => Promise<void>; saveSession: () => Promise<void>;
    confirmLeave: (t: Tab) => Promise<boolean>; dropImages: (ps: string[], x: number, y: number) => Promise<void>;
  }>({
    tabs, state, ratio, side: false, openPath: async () => {}, restore: async () => {}, saveSession: async () => {}, confirmLeave: async () => true, dropImages: async () => {},
  });

  const onDirty = useCallback((id: number, dirty: boolean) => setState((s) => setDirty(s, id, dirty)), []);

  /** Tab sichtbar machen, damit Rückfrage und Fehlermeldung zu sehen sind */
  const reveal = (id: number) => setState((s) => (s.panes[0] === id || (s.split && s.panes[1] === id) ? s : show(s, id)));

  /** true = weitermachen (gespeichert oder verworfen), false = abbrechen */
  async function confirmLeave(t: Tab) {
    // beide Ansichten derselben PDF: jede kann ein offenes Feld oder einen Markdown-Editor haben
    const views = [String(t.id), `${t.id}b`].flatMap((k) => apis.get(k) ?? []);
    const left: (boolean | null)[] = [];
    for (const v of views) left.push(await v.leave());
    if (!left.includes(true) && !left.includes(null)) return true;
    reveal(t.id);
    if (left.includes(null)) return false;
    const r = await message(T.unsaved(fileName(t.path)), {
      title: "PDF Note", kind: "warning", buttons: { yes: T.save, no: T.discard, cancel: T.cancel },
    });
    if (r !== T.save) return r === T.discard;
    try {
      for (const v of views) await v.save();
      return true;
    } catch {
      return false;
    }
  }

  /** Bilder aus dem Explorer: auf die Seite unter (x, y) (auch im geteilten Fenster), sonst mittig ins aktive Dokument. */
  async function dropImages(paths: string[], x: number, y: number) {
    for (const p of paths) {
      try {
        const b64 = await invoke<string>("read_image", { path: p });
        const hit = await Promise.all([...apis.values()].map((a) => a.dropImage(b64, x, y)));
        if (!hit.includes(true) && current) await apis.get(String(current.id))?.dropImage(b64);
      } catch (e) {
        setError(T.imageFailed(errText(e)));
      }
    }
  }

  async function close(t: Tab) {
    if (leaving.current) return;
    leaving.current = true;
    const ok = await confirmLeave(t).finally(() => void (leaving.current = false));
    if (!ok) return;
    closed.current.add(t.id);
    setState((s) => closeTab(s, t.id));
    dropDoc(t.id);
    setInits((m) => {
      const n = new Map(m);
      n.delete(t.id);
      return n;
    });
    void invoke("close_pdf", { id: t.id });
  }

  // Passwort-Abfragen nacheinander (mehrere verschlüsselte PDFs gleichzeitig gezogen)
  const pwQueue = useRef<Promise<unknown>>(Promise.resolve());
  function askPassword(file: string, wrong: boolean): Promise<string | null> {
    const p = pwQueue.current
      .then(() => new Promise<string | null>((done) => setPwAsk({ file, wrong, done })))
      .finally(() => setPwAsk(undefined));
    pwQueue.current = p.catch(() => {});
    return p;
  }

  /** PDF ins Backend laden; Passwort fragen, bis es passt. `undefined` = abgebrochen, Fehler werden geworfen. */
  async function load(p: string) {
    const id = nextId.current++;
    // Öffnen-Passwort lebt nur im RAM (hier + Backend)
    let password: string | null = null;
    for (;;) {
      try {
        const raw = await invoke("open_pdf", { id, path: p, password });
        try {
          // das Backend fragt nur bei geschützten Dateien nach einem Passwort
          return { id, snap: { ...toSnap(PageState.parse(raw)), encrypted: password !== null } };
        } catch (e) {
          // unbrauchbar (z. B. 0 Seiten): nicht im Backend offen lassen
          void invoke("close_pdf", { id });
          throw e;
        }
      } catch (e) {
        if (String(e) !== "PASSWORT_NOETIG" && String(e) !== "PASSWORT_FALSCH") throw e;
        password = await askPassword(fileName(p), String(e) === "PASSWORT_FALSCH");
        if (password === null) return;
      }
    }
  }

  async function openPath(p: string) {
    await restored;
    const hit = live.current.tabs.find((t) => samePath(t.path, p));
    if (hit) return setState((s) => show(s, hit.id));
    // gleiche Datei kurz nacheinander (Start-Pfad + Drop) → nur einmal öffnen
    if (opening.current.some((o) => samePath(o, p))) return;
    opening.current.push(p);
    try {
      const r = await load(p);
      if (!r) return;
      setInits((m) => new Map(m).set(r.id, r.snap));
      setState((s) => openTab(s, r.id, p));
      setRecent((x) => addRecent(x, p));
      setError(undefined);
    } catch (e) {
      setError(openError(fileName(p), e));
    } finally {
      opening.current = opening.current.filter((o) => o !== p);
    }
  }

  /**
   * Letzte Sitzung: fehlende/unlesbare Dateien still auslassen (Hinweis-Symbol), Passwort-Abbruch lässt den Tab weg.
   * Schneller Start: zuerst nur die Datei der aktiven Hälfte anzeigen, die übrigen Tabs danach.
   */
  async function restore() {
    const s = loadSession();
    if (!s) return void (sessionReady.current = true);
    const gone: string[] = [];
    const got: ({ id: number; snap: Snap } | undefined)[] = [];
    const apply = (ss: Session) => {
      const kept = s.files.map((_, i) => {
        const g = got[i];
        return g && !closed.current.has(g.id) ? g : undefined;
      });
      const next = fromSession(ss, kept.map((g) => g?.id));
      setInits((m) => new Map([...m, ...kept.flatMap((g) => (g ? [[g.id, g.snap] as const] : []))]));
      setStarts(new Map(got.flatMap((g, i) => (g && s.files[i] ? [[g.id, s.files[i]] as const] : []))));
      // schon sichtbarer Tab kann inzwischen bearbeitet sein → dirty behalten
      setState((st) => ({ ...next, tabs: next.tabs.map((t) => st.tabs.find((o) => o.id === t.id) ?? t) }));
      // Öffnen danach (Explorer-Start) sieht die Tabs schon vor dem nächsten Rendern
      live.current.tabs = next.tabs;
    };
    const loadAt = async (i: number) => {
      const f = s.files[i];
      if (f && !(i in got)) got[i] = await load(f.path).catch(() => void gone.push(fileName(f.path)));
    };
    const first = firstFile(s);
    await loadAt(first);
    if (got[first]) apply({ ...s, split: false, active: 0, panes: [first, null] });
    for (let i = 0; i < s.files.length; i++) await loadAt(i);
    apply(s);
    setRatio(s.ratio);
    setSplitSide({ split: s.split, open: s.side });
    setMissing(gone);
    sessionReady.current = true;
  }

  /** Sitzung beim Beenden: Tabs + Ansicht je Dokument, Fenster (maximiert/minimiert → Größe davor) */
  async function saveSession() {
    // Schließen während des Ladens: alte Sitzung behalten
    if (!sessionReady.current) return;
    const w = getCurrentWindow();
    let win = loadSession()?.win;
    try {
      if (!(await w.isMinimized())) {
        // setSize setzt die Innengröße, setPosition die äußere Lage
        const [pos, size, max] = await Promise.all([w.outerPosition(), w.innerSize(), w.isMaximized()]);
        const cur = { x: pos.x, y: pos.y, w: size.width, h: size.height, max: false };
        win = max ? { ...(win ?? cur), max: true } : cur;
      }
    } catch {
      // Fenster nicht abfragbar → letzte Lage behalten
    }
    const { state: st, ratio: r, side } = live.current;
    storeSession(toSession(st, r, (id) => apis.get(String(id))?.state() ?? NO_VIEW, win, side));
  }

  async function pickFile() {
    const p = await openDialog({ filters: [{ name: "PDF", extensions: ["pdf"] }] });
    if (typeof p === "string") await openPath(p);
  }

  /** Vorlage auf die leere Seite: Vorlagenseite davor einfügen (vorhandene Seitenoperation), leere löschen, speichern. */
  async function applyTemplate(path: string, template: string) {
    const id = nextId.current++;
    await invoke("open_pdf", { id, path, password: null });
    try {
      await invoke("page_op", { id, op: { op: "blank", at: 0, width: 595, height: 842, template } });
      await invoke("page_op", { id, op: { op: "delete", index: 1 } });
      await invoke("save_pdf", { id, items: [], target: null, flat: false, force: false, password: null });
    } finally {
      void invoke("close_pdf", { id });
    }
  }

  /** Neue Notiz-PDF (eine A4-Seite, `template` wie beim Seiteneinfügen) anlegen und öffnen. */
  async function newFile(template?: "lined" | "grid") {
    let p;
    try {
      p = await saveDialog({ defaultPath: T.notesFile, filters: [{ name: "PDF", extensions: ["pdf"] }] });
      if (!p) return;
      // eine offene Datei nie mit einer leeren (Vorlage) überschreiben
      const path = p;
      await restored;
      if ([...live.current.tabs.map((t) => t.path), ...opening.current].some((o) => samePath(o, path))) return setError(T.newOverOpen(fileName(path)));
      await invoke("new_pdf", { path: p });
      if (template) await applyTemplate(p, template);
    } catch (e) {
      return setError(T.createFailed(errText(e)));
    }
    await openPath(p);
  }

  useBackup(() => (leaving.current || quitting.current ? [] : live.current.tabs.map((t) => t.id)));

  /** Sicherung als ungespeicherte Änderung zum Originalpfad öffnen. */
  async function recover(o: Offer) {
    setOffers((l) => l.slice(1));
    const hit = live.current.tabs.find((t) => o.path !== null && samePath(t.path, o.path));
    // ungespeicherte Arbeit im offenen Tab nie ersetzen; die Sicherung bleibt für später
    if (hit?.dirty) return setError(T.recoveryBusy(fileName(hit.path)));
    const id = nextId.current++;
    try {
      const r = z.object({ path: z.string(), state: PageState }).parse(await invoke("recovery_open", { id, key: o.key }));
      if (hit) {
        closed.current.add(hit.id);
        dropDoc(hit.id);
        void invoke("close_pdf", { id: hit.id });
      }
      setInits((m) => new Map(m).set(id, { ...toSnap(r.state), restored: true }));
      setState((s) => openTab(hit ? closeTab(s, hit.id) : s, id, r.path));
    } catch (e) {
      setError(T.recoveryFailed(errText(e)));
    }
  }

  function discard(o: Offer) {
    setOffers((l) => l.slice(1));
    void invoke("recovery_discard", { key: o.key }).catch((e: unknown) => setError(errText(e)));
  }

  const updateSettings = (s: Settings) => {
    setSettings(s);
    storeSettings(s);
  };
  useEffect(() => setLimits({ near: settings.preload, far: settings.preloadHidden, mb: settings.memMb }), [settings.preload, settings.preloadHidden, settings.memMb]);

  useEffect(() => {
    live.current = { tabs, state, ratio, side: splitSide.open, openPath, restore, saveSession, confirmLeave, dropImages };
  });

  // Ansicht: System folgt Windows auch während die App läuft
  useLayoutEffect(() => {
    applyTheme(settings.theme);
    if (settings.theme !== "system") return;
    const mq = matchMedia("(prefers-color-scheme: light)");
    const f = () => applyTheme("system");
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, [settings.theme]);

  // Titel mit * bei ungespeicherten Änderungen (aktiver Tab)
  useEffect(() => {
    void getCurrentWindow().setTitle(`${current?.dirty ? "* " : ""}${current ? `${fileName(current.path)} – ` : ""}PDF Note`);
  }, [current]);

  // Einmalig: „Öffnen mit" (auch bei laufender App), Drag & Drop, Beenden fragt für jedes ungespeicherte Dokument
  useEffect(() => {
    // erst die letzte Sitzung, dann die per Explorer übergebene PDF als aktiver Tab
    restored ??= live.current.restore().catch(() => {});
    const ready = restored;
    started ??= ready
      .then(() => invoke<string | null>("startup_path"))
      .then((p) => (p ? live.current.openPath(p) : undefined))
      .catch(() => {});
    const later = started;
    void later
      .then(() => invoke("recovery_list"))
      .then((l) => setOffers(z.array(Offer).parse(l ?? [])))
      .catch((e: unknown) => setError(T.recoveryFailed(errText(e))));
    const un = [
      // zweiter Start (Explorer-Doppelklick) bei laufender App → Pfad kommt von dort
      listen<string>("open-path", (e) => void later.then(() => live.current.openPath(e.payload))),
      getCurrentWebview().onDragDropEvent((e) => {
        if (e.payload.type !== "drop") return;
        const ext = (x: string) => x.toLowerCase().split(".").pop() ?? "";
        for (const p of e.payload.paths.filter((x) => ext(x) === "pdf")) void live.current.openPath(p);
        // Position in physischen Pixeln → CSS-Pixel
        const { x, y } = e.payload.position;
        void live.current.dropImages(e.payload.paths.filter((p) => ["png", "jpg", "jpeg"].includes(ext(p))), x / devicePixelRatio, y / devicePixelRatio);
      }),
      getCurrentWindow().onCloseRequested(async (e) => {
        if (leaving.current) return e.preventDefault();
        leaving.current = true;
        try {
          for (const t of live.current.tabs) {
            if (!(await live.current.confirmLeave(t))) return e.preventDefault();
          }
          await live.current.saveSession();
          // alles gespeichert oder verworfen → keine Sicherung zurücklassen
          quitting.current = true;
          await invoke("recovery_drop_open").catch(() => {});
        } finally {
          leaving.current = false;
        }
      }),
    ];
    return () => un.forEach((u) => void u.then((f) => f()));
    // liest alles über live.current
  }, []);

  // Stifttaste lernen: nächstes Ereignis mit gedrückter Zusatztaste
  useEffect(() => {
    if (!capture) return;
    const on = (e: PointerEvent) => {
      const b = captureBinding(e);
      if (!b) return;
      e.preventDefault();
      e.stopPropagation();
      updateSettings({ ...settings, [capture]: b });
      setCapture(undefined);
    };
    window.addEventListener("pointerdown", on, true);
    window.addEventListener("pointermove", on, true);
    return () => {
      window.removeEventListener("pointerdown", on, true);
      window.removeEventListener("pointermove", on, true);
    };
  });

  // Tastatur: Öffnen, Schließen, Tab wechseln, Hilfe; dokumentbezogene Tasten in DocView
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const act = keyMap([
        [KEYS.open, () => void pickFile()],
        [KEYS.close, () => void (current && close(current))],
        [KEYS.nextTab, () => setState((s) => cycle(s, 1))],
        [KEYS.prevTab, () => setState((s) => cycle(s, -1))],
        [KEYS.help, () => setHelp(true)],
        [KEYS.palette, () => setPalette(true)],
      ]);
      const k = comboOf(e);
      const f = act[k];
      if (f) {
        e.preventDefault();
        f();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Drucken (#108) in der Capture-Phase: auch in Dialogen und Editoren nie der WebView2-Druck der Oberfläche
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.key.toLowerCase() !== "p") return;
      e.preventDefault(); // auch ohne Dokument und bei Strg+Umschalt+P (Systemdialog)
      const id = activeId(state);
      if (comboOf(e) !== KEYS.print || e.repeat || id === undefined) return;
      // gleiche PDF in beiden Hälften: die rechte Ansicht heißt `${id}b`
      const right = state.split && state.active === 1 && panes[0] === panes[1];
      void apis.get(right ? `${id}b` : String(id))?.print();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  // aktiven Tab in die Leiste(n) scrollen
  useEffect(() => {
    root.current?.querySelectorAll("[data-tab] [aria-selected=true]").forEach((el) => el.parentElement?.scrollIntoView?.({ block: "nearest", inline: "nearest" }));
  }, [panes, state.split, tabs.length]);

  /** Pfeiltasten/Pos1/Ende in der Tab-Leiste: wählen und Fokus mitnehmen */
  const tabKey = (i: number, pane?: Pane) => (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const n = tabs.length;
    const j = ({ ArrowLeft: (i + n - 1) % n, ArrowRight: (i + 1) % n, Home: 0, End: n - 1 } as Record<string, number>)[e.key];
    const t = j === undefined ? undefined : tabs[j];
    if (!t) return;
    e.preventDefault();
    e.stopPropagation();
    setState((s) => (pane === undefined ? show(s, t.id) : pickDoc(s, t.id, pane)));
    e.currentTarget.closest("[role=tablist]")?.querySelector<HTMLElement>(`[data-tab="${j}"] [role=tab]`)?.focus();
  };

  // Tabs per Zeiger umsortieren (wie Vorschaubilder: HTML5-Drag&Drop geht in Tauri bei aktivem Datei-Drop nicht)
  const tabDown = (i: number) => (e: React.PointerEvent) => {
    if (e.buttons === 1) tabDrag.current = { from: i, x: e.clientX, y: e.clientY, moved: false };
  };
  const barMove = (e: React.PointerEvent) => {
    const d = tabDrag.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) {
      d.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    if (!d.moved) return;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-tab]");
    if (el) return setDrop({ from: d.from, to: Number(el.dataset.tab) });
    // im Split View: auf eine Hälfte ziehen
    const r = split.current?.getBoundingClientRect();
    const inside = r && state.split && e.clientY > r.top && e.clientY < r.bottom && e.clientX > r.left && e.clientX < r.right;
    setDrop(inside ? { from: d.from, pane: e.clientX < r.left + r.width * ratio ? 0 : 1 } : undefined);
  };
  const barUp = (e: React.PointerEvent) => {
    const d = tabDrag.current;
    tabDrag.current = null;
    const t = d && tabs[d.from];
    if (d?.moved && drop?.to !== undefined && drop.to !== d.from) setState((s) => moveTab(s, d.from, drop.to ?? d.from));
    // Strg beim Loslassen: in beiden Hälften zeigen
    if (d?.moved && t && drop?.pane !== undefined) setState((s) => toPane(s, t.id, drop.pane ?? 0, e.ctrlKey));
    setDrop(undefined);
  };

  // Trennlinie ziehen: nur CSS-Variable setzen (kein React-Render je Bewegung → bleibt flüssig über Seitenbildern),
  // beim Loslassen übernehmen
  const ratioAt = (e: React.PointerEvent) => {
    const r = split.current?.getBoundingClientRect();
    return r ? Math.min(0.8, Math.max(0.2, (e.clientX - r.left) / r.width)) : ratio;
  };
  const dividerMove = (e: React.PointerEvent) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const r = ratioAt(e);
    root.current?.style.setProperty("--r", String(r));
    root.current?.style.setProperty("--r2", String(1 - r));
  };
  const dividerUp = (e: React.PointerEvent) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) setRatio(ratioAt(e));
  };

  const newMenu = (text?: string) => (
    <Menu icon={NotebookPen} label={T.newFile} text={text}>
      <MenuItem icon={File} label={T.blank} onClick={() => void newFile()} />
      <MenuItem icon={TextAlignJustify} label={T.lined} onClick={() => void newFile("lined")} />
      <MenuItem icon={Grid3x3} label={T.squared} onClick={() => void newFile("grid")} />
    </Menu>
  );

  const paneOf = (id: number): Pane | undefined =>
    panes[0] === id ? 0 : state.split && panes[1] === id ? 1 : undefined;
  const paneStyle = (p: Pane) => ({ order: p * 2, flex: `${state.split ? `var(--r${p === 0 ? "" : "2"})` : 1} 1 0` });
  const sideOpen = state.split ? splitSide.open : settings.side;
  const toggleSide = () => (state.split ? setSplitSide((s) => ({ ...s, open: !s.open })) : updateSettings({ ...settings, side: !settings.side }));
  const view = (t: Tab, p: Pane, dup: boolean) => {
    const init = inits.get(t.id);
    return init && (
      <DocView
        key={dup ? `${t.id}b` : t.id}
        id={t.id}
        view={dup ? `${t.id}b` : String(t.id)}
        path={t.path}
        init={init}
        start={starts.get(t.id)}
        visible={dup || paneOf(t.id) !== undefined}
        active={viewActive(state, p, dup || paneOf(t.id) !== undefined)}
        marked={state.split && p === state.active}
        settings={settings}
        style={paneStyle(p)}
        apis={apis}
        sideOpen={sideOpen}
        onSide={toggleSide}
        onDirty={onDirty}
        onSavedAs={onSavedAs}
        onFocus={() => paneOf(t.id) !== undefined && setState((s) => focus(s, p))}
      />
    );
  };

  /** Tab-Leiste: ohne `pane` die eine Leiste im Kopf, sonst die einer Split-Hälfte (zeigt alle Dokumente, Klick nur für diese Hälfte) */
  const tabBar = (pane?: Pane) => (
    <div role="tablist" aria-label={T.openDocs} className="flex min-w-0 flex-1 gap-1 overflow-x-auto" onPointerMove={barMove} onPointerUp={barUp} onPointerCancel={() => {
      tabDrag.current = null;
      setDrop(undefined);
    }}>
      {tabs.map((t, i) => {
        // ohne Split: Hälfte 0; mit Split: nur das Dokument dieser Leiste
        const shown = pane === undefined ? paneOf(t.id) !== undefined : panes[pane] === t.id;
        const lit = shown && (pane ?? 0) === state.active;
        // roving tabindex: nur der gezeigte Tab der Leiste (sonst der erste) liegt in der Tab-Reihenfolge
        const any = pane === undefined ? paneOf(activeId(state) ?? -1) !== undefined : panes[pane] !== undefined;
        const stop = (any ? shown : i === 0) ? 0 : -1;
        const mark = drop?.to === i && i !== drop.from ? (i < drop.from ? " border-l-accent" : " border-r-accent") : "";
        return (
          <div
            key={t.id}
            role="presentation"
            data-tab={i}
            title={t.path}
            onPointerDown={tabDown(i)}
            onClick={() => setState((s) => (pane === undefined ? show(s, t.id) : pickDoc(s, t.id, pane)))}
            // Mittelklick schließt; ohne preventDefault startet WebView2 den Bildlauf
            onMouseDown={(e) => e.button === 1 && e.preventDefault()}
            onAuxClick={(e) => e.button === 1 && void close(t)}
            className={`flex shrink-0 cursor-default items-center gap-1 rounded-xs border-2 border-transparent py-0.5 pr-1 pl-2.5 text-sm select-none ${
              lit ? "bg-raised text-ink" : shown ? "bg-surface text-ink-2" : "text-ink-2 hover:bg-surface"
            }${mark}`}
          >
            <button type="button" role="tab" aria-selected={shown} tabIndex={stop} className="max-w-48 cursor-default truncate rounded-xs" onKeyDown={tabKey(i, pane)}>
              {t.dirty && <span className="text-accent">* </span>}{fileName(t.path)}
            </button>
            <IconBtn
              icon={X}
              label={`${T.close}: ${fileName(t.path)}`}
              keys={KEYS.close}
              tabIndex={stop}
              className="rounded-xs p-1 text-ink-3 hover:bg-line hover:text-ink"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                void close(t);
              }}
            />
          </div>
        );
      })}
    </div>
  );

  return (
    <div ref={root} className="flex h-full flex-col" style={{ "--r": ratio, "--r2": 1 - ratio } as React.CSSProperties}>
      <Toast msg={error} onClose={closeError} className="fixed" />
      <header className="relative flex items-center gap-1 border-b border-line bg-sunken px-2 py-1">
        {newMenu()}
        <IconBtn icon={FolderOpen} label={T.open} keys={KEYS.open} onClick={() => void pickFile()} />
        <IconBtn icon={History} label={T.recent} className={btn + on(showRecent)} aria-pressed={showRecent} onClick={() => setShowRecent((s) => !s)} />
        {state.split ? <div className="flex-1" /> : tabBar()}
        <IconBtn icon={Columns2} label={T.split} className={btn + on(state.split)} aria-pressed={state.split} onClick={() => setState(toggleSplit)} />
        <IconBtn icon={ArrowLeftRight} label={T.auto} className={btn + on(settings.auto)} aria-pressed={settings.auto}
          onClick={() => updateSettings({ ...settings, auto: !settings.auto })} />
        <IconBtn icon={Gear} label={T.settings} className={btn + on(showSettings)} aria-pressed={showSettings} onClick={() => setShowSettings((s) => !s)} />
        <IconBtn icon={CircleHelp} label={T.help} keys={KEYS.help} className={btn + on(help)} aria-pressed={help} onClick={() => setHelp(true)} />
        {missing.length > 0 && (
          <IconBtn icon={FileWarning} label={T.missing(missing.join(", "))} className={btn + " text-accent!"} onClick={() => setMissing([])} />
        )}
        {showRecent && (
          <div className="absolute top-full left-3 z-10 mt-1 w-96 rounded-sm border border-line bg-raised p-2 text-sm text-ink-2 shadow-raised">
            <RecentList r={recent} onFav={(p) => setRecent((x) => toggleFav(x, p))} onOpen={(p) => {
              setShowRecent(false);
              void openPath(p);
            }} />
          </div>
        )}
        {showSettings && (
          <div ref={settingsPop} className="absolute top-full right-3 z-10 mt-1 flex w-80 flex-col gap-3 rounded-sm border border-line bg-raised p-4 text-sm text-ink-2 shadow-raised">
            <div className="flex items-center justify-between gap-2">
              {T.view}
              <div className="flex gap-1" role="radiogroup" aria-label={T.view}>
                {([["light", Sun, T.light], ["dark", Moon, T.dark], ["system", Monitor, T.system]] as const).map(([k, icon, l]) => (
                  <IconBtn key={k} icon={icon} label={l} role="radio" aria-checked={settings.theme === k} className={btn + on(settings.theme === k)}
                    onClick={() => updateSettings({ ...settings, theme: k })} />
                ))}
              </div>
            </div>
            {(["lasso", "eraser"] as const).map((k) => (
              <div key={k} className="flex items-center justify-between gap-2">
                <span>{k === "lasso" ? T.keyLasso : T.keyEraser}: <span className="font-mono text-xs text-ink">{capture === k ? T.pressKey : describe(settings[k])}</span></span>
                <IconBtn icon={Keyboard} label={T.learn} className={btn + on(capture === k)} aria-pressed={capture === k}
                  onClick={() => setCapture(capture === k ? undefined : k)} />
              </div>
            ))}
            <label className="flex flex-col gap-1">
              {T.smooth}: <span className="font-mono text-xs text-ink">{settings.smooth ? settings.smooth.toFixed(1) : T.off}</span>
              <input
                type="range" min={0} max={0.9} step={0.1} value={settings.smooth}
                onChange={(e) => updateSettings({ ...settings, smooth: Number(e.target.value) })}
                className="accent-accent"
              />
            </label>
            {(["preload", "preloadHidden", "memMb"] as const).map((k) => (
              <label key={k} className="flex items-center justify-between gap-2">
                {T[k]}
                <NumField {...LIMITS[k]} value={settings[k]} className={FIELD + " w-20 font-mono text-xs"} onCommit={(n) => updateSettings({ ...settings, [k]: n })} />
              </label>
            ))}
          </div>
        )}
      </header>
      {state.split && (
        <div className="flex border-b border-line bg-sunken">
          {([0, 1] as const).map((p) => (
            <div
              key={p}
              aria-label={p === 0 ? T.paneLeft : T.paneRight}
              style={paneStyle(p)}
              className={`flex min-w-0 items-center gap-1 border-t-2 px-2 py-1 ${state.active === p ? "border-accent" : "border-transparent"}`}
            >
              {tabBar(p)}
              <IconBtn icon={Plus} label={T.open} className={btn} onClick={() => {
                setState((s) => focus(s, p));
                void pickFile();
              }} />
            </div>
          ))}
          <div className="w-2 shrink-0" style={{ order: 1 }} />
        </div>
      )}
      {/* Alle Dokumente bleiben gemountet (eigener Undo/Zoom/Scroll); Position per CSS-order, damit
          Wechsel zwischen den Hälften nichts neu mountet. */}
      <div ref={split} className="relative flex min-h-0 flex-1">
        {tabs.map((t) => view(t, paneOf(t.id) ?? 0, false))}
        {/* gleiche PDF in beiden Hälften: zweite Ansicht, teilt Undo/Speicherstand über den Dokument-Speicher */}
        {state.split && panes[0] !== undefined && panes[0] === panes[1] && tabs.filter((t) => t.id === panes[1]).map((t) => view(t, 1, true))}
        {([0, 1] as const).filter((p) => (p === 0 || state.split) && panes[p] === undefined).map((p) => (
          <div
            key={`leer-${p}`}
            style={paneStyle(p)}
            onPointerDownCapture={() => setState((s) => focus(s, p))}
            className={`grid min-w-0 place-items-center border-t-2 text-center text-ink-2 ${state.split && state.active === p ? "border-accent" : "border-transparent"}`}
          >
            <div className="flex w-96 max-w-full flex-col gap-4">
              <p>
                {T.empty}
                <br />
                <span className="text-sm text-ink-3">{T.emptyHint}</span>
              </p>
              <div className="flex justify-center gap-2">
                <IconBtn icon={FolderOpen} label={T.open} keys={KEYS.open} text className={btn + " border border-line px-3"} onClick={() => void pickFile()} />
                {newMenu(T.newShort)}
              </div>
              <RecentList r={recent} onFav={(p) => setRecent((x) => toggleFav(x, p))} onOpen={(p) => void openPath(p)} />
            </div>
          </div>
        ))}
        {state.split && (
          <div
            role="separator"
            aria-label={T.divider}
            className="relative z-20 w-2 shrink-0 cursor-col-resize bg-line select-none hover:bg-accent"
            style={{ order: 1, touchAction: "none" }}
            title={T.divider}
            onPointerDown={(e) => {
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={dividerMove}
            onPointerUp={dividerUp}
            onLostPointerCapture={() => setRatio(Number(root.current?.style.getPropertyValue("--r")) || ratio)}
          >
            {/* 24 px Greiffläche; links schmal, dort liegt die Bildlaufleiste der linken Hälfte */}
            <span data-hit className="absolute inset-y-0" style={{ left: -4, right: 8 - HIT_PX + 4 }} />
          </div>
        )}
        {drop?.pane !== undefined && (
          <div
            className="pointer-events-none absolute inset-y-0 z-30 border-2 border-accent bg-accent-soft opacity-60"
            style={drop.pane === 0 ? { left: 0, width: `${ratio * 100}%` } : { left: `${ratio * 100}%`, right: 0 }}
          />
        )}
      </div>
      {palette && <CmdPalette onClose={() => setPalette(false)} />}
      {help && <Help onClose={() => setHelp(false)} onTour={() => {
        setHelp(false);
        setTour(true);
      }} />}
      {tour && <Tour onEnd={() => setTour(false)} />}
      {offers[0] && !pwAsk && (
        <RecoveryDialog key={offers[0].key} offer={offers[0]} onRestore={() => offers[0] && void recover(offers[0])}
          onDiscard={() => offers[0] && discard(offers[0])} onLater={() => setOffers((l) => l.slice(1))} />
      )}
      {pwAsk && <PasswordPrompt {...pwAsk} />}
    </div>
  );
}

/** Favoriten zuerst, dann zuletzt geöffnet; Dateien, die es nicht mehr gibt, nur ausblenden (Laufwerk kann zurückkommen). */
function RecentList({ r, onOpen, onFav }: { r: Recent; onOpen: (p: string) => void; onFav: (p: string) => void }) {
  const all = [...r.fav, ...r.recent.filter((p) => !r.fav.some((f) => samePath(f, p)))];
  const [there, setThere] = useState<boolean[]>([]);
  const key = all.join("\n");
  useEffect(() => {
    let live = true;
    invoke<boolean[]>("existing", { paths: key ? key.split("\n") : [] }).then((b) => live && setThere(b), () => live && setThere([]));
    return () => {
      live = false;
    };
  }, [key]);
  const shown = all.filter((_, i) => there[i]);
  if (!shown.length) return null;
  return (
    <ul aria-label={T.recent} className="flex flex-col text-left text-sm">
      {shown.map((p) => {
        const fav = r.fav.some((f) => samePath(f, p));
        return (
          <li key={p} className="flex items-center gap-1">
            <IconBtn icon={Star} label={fav ? T.unfav : T.fav} aria-pressed={fav} className={btn + (fav ? " text-accent! [&_svg]:fill-current" : "")} onClick={() => onFav(p)} />
            <button type="button" title={p} className="min-w-0 flex-1 rounded-xs px-2 py-1 text-left text-ink hover:bg-sunken" onClick={() => onOpen(p)}>
              <span className="block truncate">{fileName(p)}</span>
              <span className="block truncate text-xs text-ink-3">{p.slice(0, -fileName(p).length - 1)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Passwort-Abfrage beim Öffnen; `done(null)` = Abbrechen (kein Tab). */
function PasswordPrompt({ file, wrong, done }: { file: string; wrong: boolean; done: (pw: string | null) => void }) {
  const [pw, setPw] = useState("");
  const [bad, setBad] = useState<string>();
  return (
    <Dialog title={T.pwFor(file)} ok={T.unlock} onCancel={() => done(null)} onOk={() => {
      const b = pwProblem(pw);
      if (b) setBad(b);
      else done(pw);
    }}>
      <input type="password" autoFocus aria-label={T.password} placeholder={T.password} className={FIELD} value={pw}
        onChange={(e) => {
          setPw(e.target.value);
          setBad(undefined);
        }} />
      {(bad ?? wrong) && <div role="alert" className="text-red-400">{bad ?? T.pwWrong}</div>}
    </Dialog>
  );
}
