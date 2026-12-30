/* eslint-disable react-hooks/immutability, react-hooks/refs -- Zwischenablage ist bewusst modulweit, Refs nur in Ereignissen; früher wegen try/finally ohnehin nicht analysiert */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { message, open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import {
  ArrowDown, ArrowUp, ArrowUpRight, ChevronDown, ChevronUp, LoaderCircle, Maximize, MoveHorizontal, ClipboardPaste, Copy, CopyPlus, Scissors, Axis3d, BetweenHorizontalStart, Box, Bookmark, BookmarkPlus, Circle, Crosshair, File, FileCode,
  FileImage, Flame, FileOutput, FilePenLine, FilePlus, Files, Grid3x3, Grip, ImagePlus, Printer, ListIndentDecrease, TextCursorInput,
  CheckCheck, PencilRuler, ScanSearch, Ellipsis, ListIndentIncrease, LocateFixed, Lock, LockOpen, Palette, PanelLeftClose, PanelLeftOpen, Paperclip, Plus, Redo2, RotateCw,
  Rows3, Save, ScanText, Signature, Slash, Square, SquareX, Tags, Trash, Type, Undo2, X, ZoomIn, ZoomOut, type LucideIcon,
} from "lucide-react";
import { z } from "zod";
import {
  afterDeleteMany, afterInsert, inkOrder, STROKES, afterMove, afterRotate, box, cropItem, DEFAULT_PRESET, fromData, imageItem, imageMime, ItemData, kindLayer,
  isPara, layerOf, makeSpace, moveItem, newId, PARA0, constrain, SHAPE_OPTS, shapeProps, TAG_COLOR, TAGS, textRect, thumbPick, toData, unionBox, type Item, type Layer, type Pen, type Preset, type ShapeOpts, type Tag,
} from "./ink";
import { idle, newQueue, peekDoc, reshapes, run, staleOp, useDoc, type Queue } from "./docstore";
import { onlyActivates } from "./tabs";
import { BTN as btn, Dialog, FIELD, IconBtn, Menu, MenuItem, on, pwProblem, Toast, useFit, useOutside } from "./ui";
import { T, tip } from "./i18n";
import { BAR_TOOLS, comboOf, KEYS, keyMap, LAYERS, QUICK, TOOL_LABELS } from "./keys";
import { LOCK_EVENT, lockedLayers, setLayerLocked } from "./layers";
import { OPT_TOOLS, ShapeOptions } from "./ShapeOptions";
import * as ol from "./outline";
import { errText } from "./errors";
import type { DocStart } from "./session";
import { NewFieldZ, PageView, type Proposal, TAG_ICON, Thumb, type Cmd, type Hit, type NewField, type OrigEdit, type ParaMove, type TextEdit, type TextSel } from "./PageView";
import { afterShape, deviceTools, initTools, loadPalettes, loadSign, nthPen, pickColor, pickTool, SHAPE_TOOLS, storePalettes, storeSign, type Settings, type Sign, type Tool } from "./settings";
import { SignPad } from "./SignPad";
import { printPages } from "./print";
import { PenBar } from "./PenBar";
import { anchorShift, clampZoom, fitZoom, parseZoom, wheelFactor } from "./zoom";
import { formulas, type Formula } from "./math";
import { MdEditor } from "./MdEditor";
import { FormTextDialog } from "./FormTextDialog";
import { setView } from "./render";
import { accessDenied } from "./openError";

const Sizes = z.array(z.tuple([z.number().positive(), z.number().positive()])).min(1);
export const PageState = z.object({
  sizes: Sizes, rev: z.number().int().nonnegative(), inserted: z.number().int().nonnegative(), items: z.array(ItemData),
  warning: z.string().nullish(),
});
const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const WHEEL_MS = 150;
/** Seiten-Zwischenablage liegt im Backend (für alle Tabs); hier nur, ob etwas drin ist */
let pageClip = false;
const SearchHit = z.object({ page: z.number().int(), rect: z.array(z.number()).length(4) });
type SearchHit = z.infer<typeof SearchHit>;
const SEARCH_AGAIN_MS = 300;
/** Index in `hits`, der der bisherigen Stelle `old` entspricht: der erste ab dort, sonst der letzte */
const samePlace = (hits: SearchHit[], old?: SearchHit) => {
  if (!old) return hits.length ? 0 : -1;
  const i = hits.findIndex((h) => h.page > old.page || (h.page === old.page && (h.rect[1] ?? 0) >= (old.rect[1] ?? 0)));
  return i < 0 ? hits.length - 1 : i;
};
const NO_HITS: Hit[] = [];
/** Backend-Ereignis je erkannter Seite */
const OcrProgress = z.object({ id: z.number().int(), done: z.number().int().nonnegative(), total: z.number().int().positive() });
// ponytail: feste Handballen-Schwellen, je nach Gerät nachjustieren
const PALM_MS = 500; // so lange nach dem letzten Stiftereignis zählt Finger als Handballen
const PALM_PX = 40; // breitere Berührung = Handballen
const A4: [number, number] = [595, 842];

/** Ein Stand für Undo/Redo: Objekte + Seitenstand im Backend (rev) + Seitengrößen. */
export interface Snap {
  items: Item[]; rev: number; sizes: [number, number][];
  /** Original beim Öffnen passwortgeschützt (nur das Merkmal, nie das Passwort) */
  encrypted?: boolean;
  /** aus der Zwischensicherung (#67): gilt von Anfang an als ungespeichert */
  restored?: boolean;
}
interface History { list: Snap[]; at: number }
/** `encrypted` = die Datei, zu der das Dokument gerade gehört, ist passwortgeschützt */
interface DocState { hist: History; saved: Snap; version: number; q: Queue; encrypted: boolean }
const top = (h: History) => h.list[h.at] ?? EMPTY;
const HISTORY_MAX = 200;
const EMPTY: Snap = { items: [], rev: 0, sizes: [] };
/** Stift aktiv = gleiche Farbe + Breite (Leiste speichert Werte, keine Ids) */
const same = (a: Preset, b: Preset) => a.size === b.size && a.color.every((c, k) => c === b.color[k]);
/** Neuer Undo-Schritt; ohne echte Änderung (gleiche Objekte, gleicher Seitenstand) bleibt alles, sonst gälte die PDF als geändert. */
export const push = (h: History, s: Snap): History => {
  const cur = h.list[h.at];
  if (cur && s.rev === cur.rev && s.sizes === cur.sizes && s.items.length === cur.items.length && s.items.every((it, k) => it === cur.items[k])) return h;
  const list = [...h.list.slice(0, h.at + 1), s].slice(-HISTORY_MAX);
  return { list, at: list.length - 1 };
};
export const toSnap = (r: z.infer<typeof PageState>): Snap => ({ items: r.items.map(fromData), rev: r.rev, sizes: r.sizes });

/**
 * Zwischenablage über alle Tabs: Kopieren in einer PDF, Einfügen in einer anderen.
 * `text` = was beim Kopieren als Text in die System-Zwischenablage ging; steht dort noch dasselbe → eigene Objekte einfügen.
 */
const clip: { items: Item[]; text: string | null } = { items: [], text: null };

/** Werkzeug wählt seine Ebene; Auswahl, Radierer (außer auf 1) und Link behalten die aktuelle */
const TOOL_LAYER: Partial<Record<Tool, Layer>> = { pen: 3, marker: 3, line: 2, arrow: 2, rect: 2, ellipse: 2, axes: 2, solid: 2, form: 1, sign: 2, initials: 2 };
const LAYER_EDGE: Record<Layer, string> = { 1: "var(--ink-3)", 2: "var(--accent-deep)", 3: "var(--accent)" };
const SHAPES: [Item["kind"], LucideIcon, string][] = [
  ["rect", Square, T.rect], ["ellipse", Circle, T.ellipse], ["line", Slash, T.line], ["arrow", ArrowUpRight, T.arrow], ["axes", Axis3d, T.axes], ["solid", Box, T.solid],
];
/** Einmal-Modi ohne eigenes Symbol in der Leiste: solange aktiv, markierte Schaltfläche + Hinweis */
const MODES: Partial<Record<Tool, [LucideIcon, string, string]>> = {
  redact: [SquareX, T.redact, T.redactHint], space: [BetweenHorizontalStart, T.space, T.spaceHint],
  sign: [Signature, T.sign, T.signPlace], initials: [Type, T.initials, T.signPlace],
};
const PAGE_KINDS: [string, LucideIcon, string][] = [["blank", File, T.blank], ["lined", Rows3, T.lined], ["grid", Grid3x3, T.squared], ["dots", Grip, T.dots]];

/** Feldnamen entdoppeln, auch gegen vorhandene (`taken`); Punkte lehnt das Backend ab */
export function uniqueNames(fields: [number, NewField][], taken: string[]): [number, NewField][] {
  const used = new Set(taken);
  return fields.map(([page, f]) => {
    const base = f.name.replaceAll(".", "").trim() || T.fieldDefault;
    let name = base;
    for (let i = 2; used.has(name); i++) name = `${base} ${i}`;
    used.add(name);
    return [page, { ...f, name }];
  });
}
const RARE_TOOLS: Tool[] = ["axes", "solid", "form", "link"];
/** Objekt ganz in die Seite schieben (Unterschrift/Bild am Rand) */
export function inPage(it: Item, [w, h]: [number, number]): Item {
  const b = box(it);
  return moveItem(it, Math.max(-b.x0, Math.min(0, w - b.x1)), Math.max(-b.y0, Math.min(0, h - b.y1)));
}
const inField = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;
const readUrl = (b: Blob) => new Promise<string>((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result));
  r.onerror = () => rej(r.error ?? new Error(T.readFailed));
  r.readAsDataURL(b);
});
/** Bild aus der Zwischenablage → Base64; PNG/JPEG unverändert, andere Formate (GIF, SVG, BMP …) als PNG. */
async function blobToB64(b: Blob): Promise<string> {
  let url = await readUrl(b);
  if (!imageMime(url.slice(url.indexOf(",") + 1))) {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement("canvas");
    [c.width, c.height] = [img.naturalWidth, img.naturalHeight];
    c.getContext("2d")?.drawImage(img, 0, 0);
    url = c.toDataURL("image/png");
  }
  return url.slice(url.indexOf(",") + 1);
}

/** Was App von einem Dokument braucht (Speichern-Nachfrage beim Schließen/Beenden). */
export interface DocApi {
  save: () => Promise<void>;
  /** alle Seiten mit dem ungespeicherten Stand drucken; speichert und ändert nichts */
  print: () => Promise<void>;
  /** Vor dem Schließen: offenes Feld übernehmen, Warteschlange abwarten. `true` = ungespeichert, `null` = dabei ging etwas schief */
  leave: () => Promise<boolean | null>;
  /** Bild an Bildschirmstelle (client px) einfügen; ohne Stelle mittig. false = keine eigene Seite dort */
  dropImage: (b64: string, x?: number, y?: number) => Promise<boolean>;
  /** Ansicht für die Sitzung (Seite/Scroll, Zoom, Ebene, Werkzeug je Gerät) */
  state: () => DocStart;
}

/**
 * Ein offenes Dokument mit eigenem Undo, Zoom, Scroll und Werkzeug. Bleibt gemountet, solange der Tab offen ist;
 * Seitenbilder plant render.ts (sichtbar ± `preload`, versteckt ± `preloadHidden`, Speichergrenze).
 */
export function DocView({ id, view, path, init, start, visible, active, marked, settings, style, apis, sideOpen, onSide, onDirty, onSavedAs, onFocus }: {
  /** `start` = Ansicht aus der letzten Sitzung, sonst Seitenbreite */
  id: number; view: string; path: string; init: Snap; start?: DocStart; visible: boolean; active: boolean; marked: boolean; settings: Settings;
  style: CSSProperties; apis: Map<string, DocApi>; sideOpen: boolean; onSide: () => void;
  onDirty: (id: number, dirty: boolean) => void; onFocus: () => void;
  /** „Speichern unter“: das Dokument gehört jetzt zur Datei `path` */
  onSavedAs: (id: number, path: string) => void;
}) {
  // Undo, Speicherstand, Seitenstand und Warteschlange teilt sich jede Ansicht dieses Dokuments (gleiche PDF in beiden Hälften)
  const [doc, setDoc] = useDoc(id, (): DocState => ({ hist: { list: [init], at: 0 }, saved: init.restored ? { ...init } : init, version: 0, q: newQueue(), encrypted: !!init.encrypted }));
  const { hist, saved, version, encrypted } = doc;
  const setHist = (f: (h: History) => History) => setDoc((d) => ({ ...d, hist: f(d.hist) }));
  const setSaved = (s: Snap) => setDoc((d) => ({ ...d, saved: s }));
  const setVersion = (f: (v: number) => number) => setDoc((d) => ({ ...d, version: f(d.version) }));
  const [zoom, setZoom] = useState(start?.zoom ?? 1);
  /** Werkzeug der Maus (bei `settings.auto`) bzw. aller Geräte; `penTool` = Werkzeug des Stifts bei `auto` */
  const [tools, setTools] = useState(() => ({
    ...initTools(settings.auto), ...(start ? { mouse: start.mouse, pen: start.pen } : { pen: loadPalettes().last?.kind ?? "pen" }),
  }));
  const { mouse: tool, pen: penTool, locked } = tools;
  const setTool = (t: Tool) => setTools((s) => ({ ...s, mouse: t }));
  /** Tippen bei ausgewähltem Textfeld: PageView je Seite öffnet das Feld mit dem Zeichen am Ende */
  const typers = useRef(new Map<number, (id: number, ch: string) => void>()).current;
  const [layer, setLayer] = useState<Layer>(start?.layer ?? 2);
  /** gesperrte Ebenen dieses Dokuments (gerätelokal, `layers.ts`) */
  const [locks, setLocks] = useState(() => lockedLayers(path));
  const toggleLock = (l: Layer) => {
    setLayerLocked(path, l, !locks.includes(l));
    if (l === layer) clearSel();
  };
  // Split mit derselben PDF: Sperre der anderen Hälfte sofort übernehmen (auch eigene Änderung kommt hierüber)
  useEffect(() => {
    const sync = () => setLocks(lockedLayers(path));
    sync();
    window.addEventListener(LOCK_EVENT, sync);
    return () => window.removeEventListener(LOCK_EVENT, sync);
  }, [path]);
  /** markierter PDF-Text (Ebene 1), gilt nur für den Stand `v` */
  const [textSel, setTextSel] = useState<TextSel & { page: number; v: number } | null>(null);
  const [pal, setPal] = useState(loadPalettes);
  useEffect(() => storePalettes(pal), [pal]);
  const [preset, setPreset] = useState<Preset>(() => {
    const p = (pal.last?.kind === "pen" ? pal.last : undefined) ?? pal.pens.find((x) => x.kind === "pen" && same(x, DEFAULT_PRESET)) ?? nthPen(pal.pens, "pen", 0) ?? DEFAULT_PRESET;
    return { color: p.color, size: p.size };
  });
  const [marker, setMarker] = useState<Preset>(() => {
    const m = (pal.last?.kind === "marker" ? pal.last : undefined) ?? nthPen(pal.pens, "marker", 0) ?? DEFAULT_PRESET;
    return { color: m.color, size: m.size };
  });
  /** Formen-/Koordinatensystem-Optionen: gelten fürs nächste Aufziehen (Sitzungszustand) */
  const [opts, setOpts] = useState<ShapeOpts>(SHAPE_OPTS);
  /** Werkzeug, dessen Optionen per Rechtsklick offen sind */
  const [optsFor, setOptsFor] = useState<Tool>();
  const optsPop = useRef<HTMLDivElement>(null);
  // Klick daneben schließt
  useOutside(!!optsFor, (t) => !!optsPop.current?.contains(t), () => setOptsFor(undefined));
  useFit(optsPop, optsFor);
  const [selection, setSelection] = useState<{ page: number; ids: number[] }>({ page: -1, ids: [] });
  const [current, setCurrent] = useState(0);
  /** Formular-Werkzeug: Ausfüllen (Standard) oder Felder bearbeiten */
  const [formEdit, setFormEdit] = useState(false);
  /** erkannte Felder; gelten nur für den Seitenstand `v` */
  const [detected, setDetected] = useState<{ v: number; list: Proposal[] }>();
  const [jump, setJump] = useState("");
  /** Meldung als Toast; weg bei ✕, nach 6 s, bei Undo/Redo und bei der nächsten erfolgreichen Änderung */
  const [error, setError] = useState<string>();
  const closeError = useCallback(() => setError(undefined), []);
  /** Suche: `null` = zu; Treffer gelten nur für den Stand `v`, `done` = zuletzt gesuchter Begriff */
  const [find, setFind] = useState<{ q: string; done: string | null; hits: SearchHit[]; at: number; v: number; of?: Item[] } | null>(null);
  const findInput = useRef<HTMLInputElement>(null);
  /** Link-Werkzeug: gezogener Quell-Bereich, wartet auf Klick ins Ziel */
  const [linkFrom, setLinkFrom] = useState<{ page: number; rect: [number, number, number, number] }>();
  // Werkzeugwechsel bricht einen angefangenen Link ab
  if (linkFrom && tool !== "link") setLinkFrom(undefined);
  const [drop, setDrop] = useState<{ from: number; to: number }>();
  const [side, setSide] = useState<"pages" | "marks" | "tags">("pages");
  /** Tag-Übersicht: Filter (leer = alle) */
  const [tagFilter, setTagFilter] = useState<Tag[]>([]);
  const [marks, setMarks] = useState<ol.Mark[]>([]);
  const [markSel, setMarkSel] = useState(-1);
  const [renaming, setRenaming] = useState(-1);
  /** Markdown-Quelltext der aktuellen Seite (`null` = keine Markdown-Seite) und offener Editor. */
  const [md, setMd] = useState<string | null>(null);
  // `from` = Inhalt beim Öffnen (abweichend = ungespeichert), `shape` = Seitenstand, zu dem `page` gehört
  const [mdEdit, setMdEdit] = useState<{ page: number; source: string; insert: boolean; orig?: string; from: string; shape: number }>();
  const mdRef = useRef(mdEdit);
  useLayoutEffect(() => void (mdRef.current = mdEdit), [mdEdit]);
  const mdApply = useRef<Promise<boolean>>(null);
  const [formText, setFormText] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  // Passwort nur in diesem Zustand, verworfen beim Schließen des Dialogs
  /** Adresse, die nach Rückfrage im Standard-Browser geöffnet wird */
  const [openUrl, setOpenUrl] = useState<string>();
  const [saveDlg, setSaveDlg] = useState<{ flat: boolean; encrypt: boolean; pw: string; pw2: string; error?: string }>();
  /** OCR läuft bzw. wird abgebrochen */
  const [ocr, setOcr] = useState<"run" | "cancel">();
  const [ocrAt, setOcrAt] = useState<{ done: number; total: number }>();
  const ocrOn = !!ocr;
  useEffect(() => {
    if (!ocrOn) return;
    const un = listen("ocr-progress", (e) => {
      const p = OcrProgress.safeParse(e.payload);
      if (p.success && p.data.id === id) setOcrAt(p.data);
    }).catch(() => undefined);
    return () => void un.then((f) => f?.());
  }, [ocrOn, id]);
  /** Abbruch auch, solange die Texterkennung noch in der Warteschlange steht */
  const ocrStop = useRef(false);
  const first = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  const thumbNav = useRef<HTMLElement>(null);
  const scrollPos = useRef({ left: start?.left ?? 0, top: start?.top ?? 0 });
  /** markierte Miniaturen; gelten nur für den Seitenstand `v` (Seitenoperation/Undo hebt die Markierung auf) */
  const [thumbSel, setThumbSel] = useState<{ v: number; sel: number[]; anchor: number }>({ v: -1, sel: [], anchor: 0 });
  /** Zeichenfeld für Unterschrift/Initialen offen; `place` = danach gleich platzieren */
  const [signPad, setSignPad] = useState<{ kind: keyof Sign; place: boolean }>();
  const [tmenu, setTmenu] = useState<{ x: number; y: number; md?: string | null }>();
  const thumbDrag = useRef<{ from: number; x: number; y: number; moved: boolean }>(null);

  const snap = hist.list[hist.at] ?? EMPTY;
  const { items, sizes } = snap;
  const dirty = snap !== saved;
  // gesperrte Ebenen hier zentral aus der Auswahl: Löschen, Verschieben, Ändern sehen sie nie (Original-Objekte = Ebene 1)
  const selIds = selection.ids.filter((i) => {
    const it = items.find((x) => x.id === i);
    return !locks.includes(it ? layerOf(it) : 1);
  });
  const selItems = items.filter((it) => it.page === selection.page && selIds.includes(it.id));

  const edit = (f: (items: Item[]) => Item[]) => {
    setError(undefined);
    setHist((h) => {
      const s = h.list[h.at] ?? EMPTY;
      return push(h, { ...s, items: f(s.items) });
    });
  };
  const clearSel = () => setSelection({ page: -1, ids: [] });
  const switchLayer = (l: Layer) => {
    if (l === layer) return;
    setLayer(l);
    clearSel();
    setTextSel(null);
  };
  /** Farbfeld: Werkzeug + Farbe + Ebene 3 in einem Klick */
  const quick = (kind: "pen" | "marker", i: number, dev: "pen" | "mouse" = "mouse") => {
    const c = nthPen(pal.pens, kind, i);
    if (c) choosePen(c, dev);
  };
  const choosePen = (c: Pen, dev: "pen" | "mouse") => {
    const r = pickColor({ tools, preset, marker }, c, dev, settings.auto);
    setTools(r.tools);
    setPreset(r.preset);
    setMarker(r.marker);
    switchLayer(TOOL_LAYER[c.kind] ?? 3);
  };
  // zuletzt genutzten Stift/Marker merken (gerätelokal): Rücksprung beim Gerätewechsel und nach Neustart
  const pt = settings.auto ? tools.pen : tools.mouse;
  const penNow = pt === "pen" || pt === "marker" ? pt : undefined;
  const lastPen = penNow && { kind: penNow, ...(penNow === "pen" ? preset : marker) };
  if (lastPen && !(pal.last && pal.last.kind === lastPen.kind && same(pal.last, lastPen))) setPal({ ...pal, last: lastPen });
  /** Gerätewechsel: Stift → Ebene 3 + letzter Stift/Marker, Maus → eigenes Werkzeug (Standard Auswahl) + dessen Ebene, sonst 2 (Hovern genügt) */
  const device = useRef<"pen" | "mouse">("mouse");
  const deviceEvent = (e: React.PointerEvent) => {
    if (e.pointerType === "touch") return;
    const d = e.pointerType === "pen" ? "pen" : "mouse";
    if (d === device.current) return;
    device.current = d;
    if (settings.auto) setTools((s) => deviceTools(s, d, pal.last?.kind ?? "pen"));
    switchLayer(d === "pen" ? 3 : (settings.auto && TOOL_LAYER[tool]) || 2);
  };
  const chooseTool = (t: Tool, dev: "pen" | "mouse" = "mouse") => {
    setTools((s) => pickTool(s, t, dev, settings.auto));
    const l = TOOL_LAYER[t] ?? (t === "eraser" && layer === 1 ? 3 : undefined);
    if (l) switchLayer(l);
  };

  const peek = () => peekDoc<DocState>(id);
  /** Stand, auf den sich die Seitennummern/Koordinaten einer jetzt ausgelösten Operation beziehen */
  const mark = () => {
    const d = peek();
    return { rev: d ? top(d.hist).rev : 0, shape: d?.q.shape ?? 0 };
  };
  const unsaved = () => {
    const d = peek();
    return !!d && top(d.hist) !== d.saved;
  };
  const mdChanged = () => !!mdRef.current && mdRef.current.source !== mdRef.current.from;
  /** offenes Eingabefeld dieser Ansicht übernehmen (Textfeld, Absatz, Formularfeld übernehmen beim Verlassen) */
  const flush = () => {
    const a = document.activeElement;
    if (a instanceof HTMLElement && root.current?.contains(a) && inField(a)) a.blur();
  };

  async function write(force = false): Promise<void> {
    const d = peek();
    if (!d) return;
    const s = top(d.hist), fails = d.q.fails;
    if (s === d.saved) return;
    try {
      await invoke("save_pdf", { id, items: inkOrder(s.items).map(toData), target: null, flat: false, force });
      setSaved(s);
      if (d.q.fails === fails) setError(undefined);
    } catch (e) {
      if (!force && String(e) === "EXTERN_GEAENDERT") {
        const r = await message(T.extern, { title: "PDF Note", kind: "warning", buttons: { ok: T.saveAnyway, cancel: T.cancel } });
        if (r === T.saveAnyway) return write(true);
        setError(T.notSavedExtern);
      } else if (accessDenied(e)) {
        // „Speichern unter“ anbieten; der Stand bleibt ungespeichert, Schließen bricht ab
        setError(undefined);
        openSaveAs(T.saveDenied(fileName(path)));
      } else if (String(e) === "NUR_SPEICHERN_UNTER") {
        openSaveAs();
        setError(T.saveAsOnly);
      } else setError(T.saveFailed(errText(e)));
      throw e;
    }
  }

  /** Erfüllt sich erst, wenn wirklich alles gespeichert ist; sonst Fehler (Schließen bricht dann ab). */
  async function save(): Promise<void> {
    const q = peek()?.q;
    if (!q) return;
    const fails = q.fails;
    flush();
    if (mdChanged() && !(await saveMarkdown())) throw new Error(T.mdNotApplied);
    do await run(q, () => write());
    while (q.n || unsaved());
    if (q.fails !== fails) throw new Error(T.inputNotApplied);
  }

  const [printAt, setPrintAt] = useState<{ done: number; total: number }>();

  /** Drucken (#108): offene Eingaben übernehmen wie beim Speichern, dann druckt das Backend aus einer Kopie */
  async function print(): Promise<void> {
    try {
      await printPages(async () => {
        const q = peek()?.q;
        if (!q) return null;
        const fails = q.fails;
        flush();
        if (mdChanged() && !(await saveMarkdown())) return null;
        await idle(q);
        if (q.fails !== fails) {
          setError(T.inputNotApplied);
          return null;
        }
        setPrintAt({ done: 0, total: 0 });
        // nur die Kopie steht in der Warteschlange; Rendern hält keine Bearbeitung auf
        return run(q, async () => {
          const d = peek();
          if (!d) return null;
          return z.array(z.tuple([z.number().positive(), z.number().positive()])).parse(
            await invoke("print_prepare", { id, items: inkOrder(top(d.hist).items).map(toData) }));
        });
      }, async (index) => {
        const png = await invoke<ArrayBuffer>("print_page", { id, index });
        return peek() ? png : null;
      }, setPrintAt);
    } catch (e) {
      if (peek()) setError(T.printFailed(errText(e)));
    }
  }

  async function leave(): Promise<boolean | null> {
    const q = peek()?.q;
    if (!q) return false;
    const fails = q.fails;
    flush();
    await idle(q);
    return q.fails !== fails ? null : unsaved() || mdChanged();
  }

  /** Geschütztes Original: Verschlüsseln vorbelegt, das Passwort wird neu eingegeben */
  const openSaveAs = (error?: string) => setSaveDlg({ flat: false, encrypt: encrypted, pw: "", pw2: "", error });

  /** Speichern unter: neue Datei, optional mit Passwort; der Tab wechselt dorthin. Eingebrannt = Export, der Tab bleibt. */
  async function saveAs() {
    const q = peek()?.q;
    if (!q || !saveDlg) return;
    const { flat, encrypt, pw, pw2 } = saveDlg;
    const bad = encrypt ? pwProblem(pw, pw2) : undefined;
    if (bad) return setSaveDlg({ ...saveDlg, error: bad });
    const suffix = flat ? T.suffixFlat : encrypt ? T.suffixEncrypted : T.suffixCopy;
    const target = await saveDialog({ filters: [{ name: "PDF", extensions: ["pdf"] }], defaultPath: path.replace(/\.pdf$/i, "") + suffix + ".pdf" });
    if (!target) return;
    // die offene Datei bleibt unberührt: eingebrannt wären Objekte doppelt, Passwort gilt nur für die neue Datei
    if (target.toLowerCase() === path.toLowerCase()) return setSaveDlg({ ...saveDlg, error: T.ownTarget });
    flush();
    if (mdChanged() && !(await saveMarkdown())) return;
    try {
      await run(q, async () => {
        const s = top(peek()?.hist ?? hist);
        // `true`: das Backend gehört jetzt zur neuen Datei; gespeichert ist `s`, spätere Änderungen bleiben offen
        if (await invoke("save_pdf", { id, items: inkOrder(s.items).map(toData), target, flat, force: false, password: encrypt ? pw : null }) === true) {
          for (const l of [1, 2, 3] as const) setLayerLocked(target, l, locks.includes(l));
          setDoc((d) => ({ ...d, saved: s, encrypted: encrypt }));
          onSavedAs(id, target);
        }
      });
      setSaveDlg(undefined);
      setError(undefined);
    } catch (e) {
      const error = String(e) === "ZIEL_OFFEN" ? T.targetOpen : accessDenied(e) ? T.saveDenied(fileName(target)) : T.saveAsFailed(errText(e));
      setSaveDlg({ ...saveDlg, error });
    }
  }

  /** Getippten Text, der nicht übernommen werden kann, nicht wegwerfen */
  const rescue = (text: string) => void navigator.clipboard?.writeText(text).catch(() => {});

  /**
   * Seitenoperation im Backend; Objekte werden mit umnummeriert, Objekte einer eingefügten PDF kommen dazu.
   * Läuft schon etwas, wartet sie; passt `base` dann nicht mehr, gibt es eine Meldung statt einer Wirkung.
   */
  function pageOp(
    op: { op: string; insert?: boolean; edit?: TextEdit } & Record<string, unknown>,
    remap: (items: Item[], inserted: number) => Item[], keepSel = false, base = mark(),
  ): Promise<boolean> {
    const q = peek()?.q;
    if (!q) return Promise.resolve(false);
    const fails = q.fails;
    return run(q, async () => {
      if (!peek()) return false;
      const fail = (msg: string) => {
        q.fails++;
        const text = op.edit?.text;
        if (text) rescue(text);
        setError(text ? `${msg} ${T.textLost}` : msg);
        return false;
      };
      if (staleOp(op, base, mark())) return fail(T.opStale);
      // abgebrochen ist keine verlorene Eingabe: kein `q.fails`
      const cancelled = () => (setError(T.ocrCancelled), false);
      if (op.op === "ocr" && ocrStop.current) return cancelled();
      try {
        let cmd = invoke.bind(null, "page_op", { id, op });
        if (op.op === "formText") cmd = invoke.bind(null, "form_text", { id, at: op.at, text: op.text });
        if (op.op === "formCreate") {
          // Namen gegen alle vorhandenen Felder entdoppeln (hier in der Warteschlange, damit nichts dazwischenkommt)
          const taken: string[] = [];
          const d = peek();
          for (let i = 0; d && i < top(d.hist).sizes.length; i++) {
            taken.push(...z.array(z.object({ name: z.string() })).parse(await invoke("form_fields", { id, index: i })).map((f) => f.name));
          }
          cmd = invoke.bind(null, "form_create", { id, fields: uniqueNames(op.fields as [number, NewField][], taken) });
        }
        const r = PageState.parse(await cmd());
        setHist((h) => push(h, {
          items: [...remap(top(h).items, r.inserted), ...r.items.map(fromData)], rev: r.rev, sizes: r.sizes,
        }));
        if (reshapes(op)) q.shape++;
        setVersion((v) => v + 1);
        // Original-Objekte nur verschoben/skaliert/gedreht: Indizes bleiben → Auswahl bleibt
        if (!keepSel) clearSel();
        if (r.warning) setError(r.warning === "UNDO_GEKUERZT" ? T.undoCut : T.hint(errText(r.warning)));
        else if (q.fails === fails) setError(undefined);
        return true;
      } catch (e) {
        if (String(e) === "OCR_ABGEBROCHEN") return cancelled();
        if (op.op === "insertFile" && String(e) === "PASSWORT_NOETIG") return fail(T.insertEncrypted(fileName(String(op.path))));
        return fail(op.op === "newField" ? errText(e) : T.pageOpFailed(errText(e)));
      }
    });
  }

  const setField = (page: number, xref: number, value: string) => void pageOp({ op: "field", page, xref, value }, (its) => its);

  const proposals = detected?.v === version ? detected.list : [];
  /** Vorschläge holen (schreibt nichts), in der Warteschlange, damit sie zum Seitenstand passen */
  const detectFields = (all: boolean) => {
    const q = peek()?.q;
    if (!q) return;
    const base = mark();
    const pages = all ? sizes.map((_, i) => i) : [current];
    chooseTool("form");
    setDetected(undefined);
    void run(q, async () => {
      if (mark().shape !== base.shape) return setError(T.opStale);
      try {
        const list: Proposal[] = [];
        for (const page of pages) {
          for (const f of z.array(NewFieldZ).parse(await invoke("form_detect", { id, index: page }))) list.push({ id: list.length, page, f });
        }
        const d = peek();
        if (!d) return;
        if (!list.length) return setError(T.noFields);
        setError(undefined);
        setDetected({ v: d.version, list });
      } catch (e) {
        setError(`${T.detect}: ${errText(e)}`);
      }
    });
  };
  /** Vorschläge als Felder anlegen (ein Undo-Schritt); sie verschwinden erst, wenn es geklappt hat */
  const createFields = async (take: Proposal[]) => {
    const v = version;
    if (!(await pageOp({ op: "formCreate", fields: take.map(({ page, f }) => [page, f]) }, (its) => its))) return;
    setDetected((d) => (d?.v === v ? { v: v + 1, list: d.list.filter((x) => !take.some((t) => t.id === x.id)) } : d));
  };
  const onProposal = (pid: number, a: "accept" | "reject" | NewField) => {
    const one = proposals.find((x) => x.id === pid);
    if (!one) return;
    if (a === "accept") return void createFields([one]);
    setDetected({ v: version, list: a === "reject" ? proposals.filter((x) => x.id !== pid) : proposals.map((x) => (x.id === pid ? { ...x, f: a } : x)) });
  };
  const insertBlank = (template?: string) => {
    const at = Math.min(current + 1, sizes.length);
    const [width, height] = sizes[current] ?? A4;
    void pageOp({ op: "blank", at, width, height, template }, (its) => afterInsert(its, at, 1));
  };
  const createFormText = async (text: string) => {
    const at = Math.min(current + 1, sizes.length);
    const ok = await pageOp({ op: "formText", at, text }, (its, n) => afterInsert(its, at, n));
    if (ok) requestAnimationFrame(() => goTo(at));
    return ok;
  };
  const openMd = (page: number, source: string, insert: boolean) =>
    ({ page, source, insert, orig: insert ? undefined : source, from: source, shape: peek()?.q.shape ?? 0 });
  async function applyMd(): Promise<boolean> {
    const m = mdRef.current;
    if (!m) return true;
    const { page, source, insert, orig, shape } = m;
    const close = () => {
      mdRef.current = undefined;
      setMdEdit(undefined);
      return true;
    };
    if (source === orig) return close();
    // Fehler → Editor bleibt offen, Text geht nicht verloren
    let fs: Formula[] = [];
    try {
      fs = await formulas(source);
    } catch {
      // ohne MathJax: Formeln roh als Code
    }
    const op = { op: "markdown", page, source, insert, formulas: fs };
    if (!(await pageOp(op, (its) => (insert ? afterInsert(its, page, 1) : its), false, { rev: 0, shape }))) return false;
    if (insert) requestAnimationFrame(() => goTo(page));
    // während des Wartens weitergetippt → Editor bleibt mit dem neuen Text offen
    const later = mdRef.current;
    if (!later || later.source === source) return close();
    mdRef.current = { ...later, insert: false, orig: source, from: source, shape: peek()?.q.shape ?? 0 };
    setMdEdit(mdRef.current);
    return true;
  }
  /** nie zweimal gleichzeitig (Fertig, dann sofort Schließen → Seite doppelt) */
  const saveMarkdown = () => (mdApply.current ??= applyMd().finally(() => void (mdApply.current = null)));

  // Lesezeichen + Markdown-Quelltext nach jeder Seitenoperation/Undo neu lesen
  useEffect(() => {
    let live = true;
    invoke("outline", { id }).then((r) => live && setMarks(z.array(ol.Mark).parse(r)), (e: unknown) => live && setError(`${T.marks}: ${errText(e)}`));
    return () => void (live = false);
  }, [id, version]);
  useEffect(() => {
    let live = true;
    invoke("page_markdown", { id, index: current }).then((r) => live && setMd(z.string().nullable().parse(r)), () => live && setMd(null));
    return () => void (live = false);
  }, [id, version, current]);
  /** Geänderte Liste als Seitenoperation (Undo-fähig); `sel` = danach gewählter Eintrag. */
  const setOutline = async (next: ol.Mark[], sel = markSel) => {
    if (next === marks) return false;
    setMarkSel(sel);
    const ok = await pageOp({ op: "outline", marks: next }, (its) => its);
    if (ok) setMarks(next); // sofort, nicht erst nach dem Neulesen (Umbenennen-Feld direkt danach)
    return ok;
  };
  const insertFile = async (at: number, name: string, extensions: string[]) => {
    const base = mark();
    const p = await openDialog({ filters: [{ name, extensions }] });
    if (typeof p === "string") await pageOp({ op: "insertFile", at, path: p }, (its, n) => afterInsert(its, at, n), false, base);
  };
  const rotate = () => {
    const k = current, h = sizes[k]?.[1] ?? A4[1];
    void pageOp({ op: "rotate", index: k }, (its) => afterRotate(its, k, h));
  };
  const tsel = thumbSel.v === version ? thumbSel.sel : [];
  const tmax = Math.max(...tsel);
  const deletePages = (ks: number[], base = mark()) => {
    if (ks.length && ks.length < sizes.length) void pageOp({ op: "deletePages", indices: ks }, (its) => afterDeleteMany(its, ks), false, base);
  };
  const rotatePages = (ks: number[]) =>
    void pageOp({ op: "rotatePages", indices: ks }, (its) => ks.reduce((all, k) => afterRotate(all, k, sizes[k]?.[1] ?? A4[1]), its));
  const copyPages = (ks: number[], base = mark()): Promise<boolean> => {
    const q = peek()?.q;
    if (!q) return Promise.resolve(false);
    return run(q, async () => {
      const d = peek();
      if (!d) return false;
      if (q.shape !== base.shape) {
        setError(T.opStale);
        return false;
      }
      try {
        await invoke("copy_pages", { id, pages: ks, items: inkOrder(top(d.hist).items.filter((it) => ks.includes(it.page))).map(toData) });
        pageClip = true;
        return true;
      } catch (e) {
        setError(T.copyFailed(errText(e)));
        return false;
      }
    });
  };
  /** Einfügen nach Seite `after` (Zwischenablage aus beliebigem Dokument) */
  const pastePages = (after: number, base = mark()) => pageOp({ op: "paste", at: after + 1 }, (its, n) => afterInsert(its, after + 1, n), false, base);
  const cutPages = async (ks: number[]) => {
    const base = mark();
    if (ks.length < sizes.length && (await copyPages(ks, base))) deletePages(ks, base);
  };
  const duplicatePages = async (ks: number[]) => {
    const base = mark();
    if (await copyPages(ks, base)) await pastePages(Math.max(...ks), base);
  };
  const clickThumb = (i: number) => (e: React.MouseEvent) => {
    setThumbSel({ v: version, sel: thumbPick(tsel, thumbSel.anchor, i, e.ctrlKey || e.metaKey, e.shiftKey), anchor: e.shiftKey ? thumbSel.anchor : i });
    if (!e.ctrlKey && !e.metaKey && !e.shiftKey) goTo(i);
  };
  /** Leiste läuft nicht mit (User 12.11.2026): erst dieser Knopf holt die Miniatur der aktuellen Seite ins Bild und markiert sie. */
  const showCurrent = () => {
    setThumbSel({ v: version, sel: [current], anchor: current });
    thumbNav.current?.querySelector(`[data-thumb="${current}"]`)?.scrollIntoView({ block: "center" });
  };
  const mdOf = (index: number) => invoke("page_markdown", { id, index }).then((r) => z.string().nullable().parse(r), () => null);
  const menuThumb = (i: number) => (e: React.MouseEvent) => {
    e.preventDefault();
    if (!tsel.includes(i)) setThumbSel({ v: version, sel: [i], anchor: i });
    const at = { x: e.clientX, y: e.clientY };
    setTmenu(at);
    void mdOf(i).then((md) => setTmenu((m) => (m && m.x === at.x && m.y === at.y ? { ...m, md } : m)));
  };
  /** Doppelklick (Lasso) auf eine Markdown-Seite öffnet den Editor. */
  const dblPage = (e: React.MouseEvent) => {
    const pg = e.target instanceof Element && !e.target.closest("textarea,input,[contenteditable]") ? e.target.closest("[data-page]") : null;
    const i = Number(pg?.getAttribute("data-page") ?? NaN);
    if ((tool !== "lasso" && penTool !== "lasso") || !Number.isInteger(i)) return;
    void mdOf(i).then((md) => md !== null && setMdEdit((m) => m ?? openMd(i, md, false)));
  };
  useOutside(!!tmenu, (t) => !!t.closest("[data-tmenu]"), () => setTmenu(undefined));
  const tmenuPop = useRef<HTMLDivElement>(null);
  useFit(tmenuPop, tmenu);
  const movePage = (from: number, to: number) => void pageOp({ op: "move", from, to }, (its) => afterMove(its, from, to));

  /** Undo/Redo: Seitenstand im Backend mitziehen, wenn er sich unterscheidet. */
  function travel(dir: 1 | -1) {
    const d = peek();
    if (!d) return;
    const q = d.q;
    const step = async () => {
      const h = peek()?.hist;
      if (!h) return;
      const from = top(h), to = h.at + dir, target = h.list[to];
      if (!target) return;
      if (target.rev !== from.rev) {
        try {
          await invoke("goto_rev", { id, rev: target.rev });
        } catch (e) {
          return setError(T.undoFailed(errText(e)));
        }
        const now = peek();
        if (!now) return;
        // während des Ladens gezeichnet → der Strich zählt: Backend zurück, Undo verwerfen
        if (top(now.hist) !== from) {
          try {
            await invoke("goto_rev", { id, rev: from.rev });
            setVersion((v) => v + 1);
            return setError(T.undoAborted);
          } catch (e) {
            // Backend bleibt auf dem Zielstand → Verlauf folgt ihm, der Strich liegt unter Wiederholen
            setError(`${T.undo}: ${errText(e)}`);
          }
        } else setError(undefined);
        q.shape++;
        setVersion((v) => v + 1);
      } else setError(undefined);
      setHist((x) => ({ ...x, at: to }));
      clearSel();
    };
    // reine Objekt-Schritte sofort, auch während eine Seitenoperation läuft
    if (!q.travel && d.hist.list[d.hist.at + dir]?.rev === top(d.hist).rev) return void step();
    q.travel++;
    void run(q, step).finally(() => q.travel--);
  }

  /**
   * Seitenpunkt unter (x, y) (Bildschirm-px, beim aktuellen Zoom) merken. Rückgabe zoomt auf `nz` (synchron gerendert) und
   * scrollt so, dass der Punkt unter (x2, y2) steht — Zoom am Zeiger, gerechnet über die Seite (Abstände skalieren nicht).
   */
  function zoomAnchor(x: number, y: number) {
    const pages = [...scroller.current?.querySelectorAll<HTMLElement>("[data-page]") ?? []];
    const pg = pages.find((p) => p.getBoundingClientRect().bottom >= y) ?? pages.at(-1), r = pg?.getBoundingClientRect();
    const i = pg?.dataset.page, ux = r ? (x - r.left) / zoom : 0, uy = r ? (y - r.top) / zoom : 0;
    return (nz: number, x2 = x, y2 = y) => {
      flushSync(() => setZoom(nz));
      const el = scroller.current, b = el?.querySelector(`[data-page="${i}"]`)?.getBoundingClientRect();
      if (el && b) el.scrollBy(anchorShift(b.left, ux, nz, x2), anchorShift(b.top, uy, nz, y2));
    };
  }

  /** Tasten/Knöpfe: Zoom um die Mitte des sichtbaren Bereichs */
  function applyZoom(z: number) {
    const el = scroller.current;
    const nz = clampZoom(z);
    if (!el || nz === zoom) return;
    const b = el.getBoundingClientRect();
    zoomAnchor(b.left + b.width / 2, b.top + b.height / 2)(nz);
  }

  /** „Seitenbreite" (breiteste Seite) bzw. „Ganze Seite" (aktuelle) — gemessen am eigenen Bereich, im Split also an der Hälfte */
  function fit(whole: boolean) {
    const el = scroller.current, page = sizes[current];
    if (!el?.clientWidth || !page) return;
    applyZoom(fitZoom([el.clientWidth, el.clientHeight], whole ? page : [Math.max(...sizes.map(([w]) => w)), page[1]], whole));
    if (whole) goTo(current);
  }

  /** Zur Seite springen; mit `y` (pt) die Stelle ins obere Drittel holen. */
  function goTo(i: number, y?: number) {
    const el = scroller.current, pg = el?.querySelector(`[data-page="${i}"]`);
    if (!el || !pg) return;
    if (y === undefined) return pg.scrollIntoView({ block: "start" });
    el.scrollTo({ top: el.scrollTop + pg.getBoundingClientRect().top - el.getBoundingClientRect().top + y * zoom - el.clientHeight / 3 });
  }

  /** Volltextsuche ohne Index: PDF-Text im Backend, eigene Textfelder hier. `keep` = Nachsuchen: Stelle halten, nicht scrollen. */
  async function search(q: string, keep = false) {
    const t = q.trim();
    if (!t) return setFind({ q, done: q, hits: [], at: -1, v: version });
    try {
      const pdf = z.array(SearchHit).parse(await invoke("search", { id, query: t }));
      const low = t.toLowerCase();
      // ponytail: eigene Textfelder als ganze Box markiert, nicht das Wort
      const own = items.filter((it) => it.kind === "text" && it.text.toLowerCase().includes(low)).map((it) => {
        const b = box(it);
        return { page: it.page, rect: [b.x0, b.y0, b.x1, b.y1] };
      });
      const hits = [...pdf, ...own].sort((a, b) => a.page - b.page || (a.rect[1] ?? 0) - (b.rect[1] ?? 0));
      const res = { done: q, hits, at: hits.length ? 0 : -1, v: version, of: items };
      if (keep) {
        // inzwischen geschlossen oder neu gesucht → verwerfen; getippter, noch nicht gesuchter Begriff bleibt
        return setFind((f) => (f && f.done === q ? { ...f, ...res, at: samePlace(hits, f.hits[f.at]) } : f));
      }
      setFind({ q, ...res });
      if (hits[0]) goTo(hits[0].page, hits[0].rect[1]);
    } catch (e) {
      setError(T.searchFailed(errText(e)));
    }
  }
  function step(d: number) {
    if (find && find.v !== version) return void search(find.q);
    if (!find?.hits.length) return;
    const at = (find.at + d + find.hits.length) % find.hits.length;
    const h = find.hits[at];
    setFind({ ...find, at });
    if (h) goTo(h.page, h.rect[1]);
  }
  /** Enter/Pfeilknöpfe: geänderter Begriff sucht zuerst, sonst zum nächsten/vorigen Treffer */
  const seek = (d: number) => {
    if (!find) return;
    if (find.done !== find.q || find.v !== version) void search(find.q);
    else step(d);
  };
  // offene Suche nach Änderungen (Objekte, Seiten, Undo) entprellt wiederholen
  const stale = !!find?.done?.trim() && (find.v !== version || find.of !== items);
  useEffect(() => {
    const q = find?.done;
    if (!stale || !q) return;
    const t = setTimeout(() => void search(q, true), SEARCH_AGAIN_MS);
    return () => clearTimeout(t);
  }, [stale, find?.done, items, version]); // eslint-disable-line react-hooks/exhaustive-deps -- `search` liest genau diesen Stand
  // bis dahin: nach Seitenoperation/Undo passen die Treffer nicht mehr → ausblenden
  const hits = find && find.v === version ? find.hits : [];

  /** Neue Objekte hinzufügen, auswählen, Lasso auf ihrer Ebene aktiv → gleich verschiebbar. */
  function place(all: Item[], keepTool = false) {
    // Ebenen-Sperre: nichts in gesperrte Ebenen einfügen
    const added = all.filter((it) => !locks.includes(layerOf(it)));
    const [first] = added;
    if (!first) return;
    const page = first.page;
    edit((its) => [...its, ...added]);
    switchLayer(layerOf(first));
    // Auswahl nur innerhalb einer Ebene (eingefügte Objekte können gemischt sein)
    setSelection({ page, ids: added.filter((it) => layerOf(it) === layerOf(first)).map((it) => it.id) });
    if (!keepTool) setTool("lasso");
  }

  /** Mitte des sichtbaren Teils der aktuellen Seite in pt. */
  function viewCenter(): [page: number, x: number, y: number, w: number, h: number] | null {
    if (!sizes.length) return null;
    const page = Math.min(current, sizes.length - 1);
    const [w, h] = sizes[page] ?? A4;
    const pr = scroller.current?.querySelector(`[data-page="${page}"]`)?.getBoundingClientRect();
    const vr = scroller.current?.getBoundingClientRect();
    if (!pr || !vr) return [page, w / 2, h / 2, w, h];
    const clamp = (v: number, max: number) => Math.min(max * 0.9, Math.max(max * 0.1, v));
    return [page, clamp(((vr.left + vr.right) / 2 - pr.left) / zoom, w), clamp(((vr.top + vr.bottom) / 2 - pr.top) / zoom, h), w, h];
  }

  /** `at`: linke obere Ecke an diese Stelle (Rechtsklick-Menü), sonst 10 pt versetzt */
  function paste(at?: [page: number, x: number, y: number]) {
    if (!clip.items.length || !sizes.length) return;
    const page = at?.[0] ?? Math.min(current, sizes.length - 1);
    const b = unionBox(clip.items);
    const [dx, dy] = at ? [at[1] - b.x0, at[2] - b.y0] : [10, 10];
    const pasted = clip.items.map((it) => ({ ...moveItem(it, dx, dy), id: newId(), page }));
    clip.items = pasted; // nochmal einfügen → weiter versetzt
    place(pasted);
  }

  async function insertImage(b64: string, at?: [page: number, x: number, y: number]) {
    const c = viewCenter();
    if (!c) return;
    const [page, x, y] = at ?? c;
    const [w, h] = sizes[page] ?? A4;
    const img = new Image();
    img.src = `data:${imageMime(b64) ?? "image/png"};base64,${b64}`;
    await img.decode();
    // 1 px = 0,75 pt (96 dpi); höchstens 80 % der kürzeren Seitenkante
    place([inPage(imageItem(page, b64, img.naturalWidth * 0.75, img.naturalHeight * 0.75, x, y, 0.8 * Math.min(w, h)), [w, h])]);
  }

  /** gespeicherte Unterschrift → Werkzeug (Klick platziert), sonst erst zeichnen */
  const startSign = (kind: keyof Sign) => (loadSign()[kind] ? chooseTool(kind) : setSignPad({ kind, place: true }));

  /** Unterschrift/Initialen mittig um (x, y): höchstens 150 bzw. 50 pt breit, Bild-Objekt (verschieb-/skalierbar) */
  async function placeSign(kind: keyof Sign, page: number, x: number, y: number) {
    const b64 = loadSign()[kind];
    if (!b64) return;
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    place([inPage(imageItem(page, b64, img.naturalWidth, img.naturalHeight, x, y, kind === "sign" ? 150 : 50), sizes[page] ?? A4)], true); // zurück zum vorigen Werkzeug (`onSign`)
  }

  /** ohne `at` mittig in der Ansicht, mit `at` linke obere Ecke dort */
  function insertText(text: string, at?: [page: number, x: number, y: number], extra?: Pick<Item, "tag" | "color">) {
    const c = viewCenter();
    const ctx = document.createElement("canvas").getContext("2d");
    if (!c || !ctx) return;
    const [page, x, y] = at ?? c;
    const t = text.replace(/\r\n?/g, "\n").slice(0, 100_000);
    const points = textRect(ctx, t, pal.text, 0, 0);
    const [, [bw, bh] = [0, 0]] = points;
    let top = at ? y : y - bh / 2;
    const left = at ? x : x - bw / 2;
    // Tag aus dem Menü (ohne Klickstelle) rutscht unter vorhandenen eigenen Text
    if (extra?.tag && !at) {
      for (const b of items.filter((it) => it.page === page && it.kind === "text").map(box).sort((a, b) => a.y0 - b.y0)) {
        if (b.x0 < left + bw && b.x1 > left && b.y0 < top + bh && b.y1 > top) top = b.y1 + 2;
      }
    }
    place([moveItem({
      id: newId(), page, kind: "text", color: preset.color, opacity: 1, size: pal.text, simulated: false, points, text: t, ...extra,
    }, left, top)]);
  }

  /** Tag = Text mit fester Farbe und Wort (andere Viewer sehen das Wort als FreeText); Text bleibt editierbar */
  const insertTag = (tag: Tag, at?: [number, number, number]) => insertText(T.tag[tag], at, { tag, color: TAG_COLOR[tag] });

  function insertShape(kind: Item["kind"]) {
    const c = viewCenter();
    if (!c) return;
    const [page, x, y] = c;
    const [dx, dy] = kind === "line" || kind === "arrow" ? [60, 0] : constrain(kind, opts, [0, 0, 0], [60, 40, 0]);
    place([{
      id: newId(), page, kind, color: preset.color, opacity: 1, size: preset.size, simulated: false,
      points: [[x - dx, y - dy, 0.5], [x + dx, y + dy, 0.5]], text: "", ...shapeProps(kind, opts),
    }]);
  }

  async function insertImageFile(at?: [page: number, x: number, y: number]) {
    const p = await openDialog({ filters: [{ name: T.imageFilter, extensions: ["png", "jpg", "jpeg"] }] });
    if (typeof p !== "string") return;
    try {
      await insertImage(await invoke<string>("read_image", { path: p }), at);
    } catch (e) {
      setError(T.imageFailed(errText(e)));
    }
  }

  /** Drop aus dem Explorer: Seite unter (x, y) suchen; versteckte Tabs haben leere Rechtecke → kein Treffer. */
  async function dropImage(b64: string, x?: number, y?: number) {
    if (x === undefined || y === undefined) {
      await insertImage(b64);
      return true;
    }
    for (const el of scroller.current?.querySelectorAll<HTMLElement>("[data-page]") ?? []) {
      const r = el.getBoundingClientRect();
      if (r.width && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        await insertImage(b64, [Number(el.dataset.page), (x - r.left) / zoom, (y - r.top) / zoom]);
        return true;
      }
    }
    return false;
  }

  /** Original-Objekte der PDF ändern; eigene Objekte ersetzen (`next`) bzw. entfernen (`drop`) im selben Schritt. */
  const origOp = (page: number, edits: OrigEdit[], next: Item[], drop: number[] = [], paras?: ParaMove) =>
    void pageOp(
      paras ? { op: "layer1", page, edits, paras: paras.i, dx: paras.dx, dy: paras.dy, delete: !!paras.del } : { op: "orig", page, edits },
      (its) => its.filter((it) => !drop.includes(it.id)).map((it) => next.find((n) => n.id === it.id) ?? it),
      // Absätze: Reihenfolge ändert sich → Auswahl fällt weg
      !paras && !drop.length && edits.every((e) => "matrix" in e));

  const removeSel = (ownOnly = false) => {
    const orig = selIds.filter((i) => i < 0 && !isPara(i)).map((i) => ({ index: -1 - i }));
    const paras = selIds.filter(isPara).map((i) => PARA0 - i);
    // Original-Objekte nur auf Ebene 1: sonst unsichtbar ausgewählt
    if ((orig.length || paras.length) && !ownOnly && layer === 1) {
      return origOp(selection.page, orig, [], selItems.map((it) => it.id), paras.length ? { i: paras, dx: 0, dy: 0, del: true } : undefined);
    }
    if (!selItems.length) return;
    const ids = new Set(selItems.map((it) => it.id));
    edit((its) => its.filter((it) => !ids.has(it.id)));
    clearSel();
  };

  /** Kopieren/Ausschneiden (Strg+C/X und Menü): interne Zwischenablage füllen; Ergebnis = Text fürs System, null = nichts */
  const copySel = (cut: boolean): string | null => {
    // markierter PDF-Text (auch OCR) → nur Text; Ausschneiden geht nicht
    if (!selItems.length && textSel?.text && textSel.v === version) {
      clip.text = null;
      return textSel.text;
    }
    if (!selItems.length) return null;
    clip.items = selItems;
    clip.text = selItems.map((it) => it.text).filter(Boolean).join("\n");
    if (cut) removeSel(true); // Original-Objekte nicht in der Zwischenablage → nicht ausschneiden
    return clip.text;
  };

  /** Einfügen aus dem Menü (kein paste-Event): System-Zwischenablage lesen wie Strg+V; ohne Leserecht die interne */
  async function pasteAt(at?: [page: number, x: number, y: number]) {
    let list: ClipboardItems;
    try {
      list = await navigator.clipboard.read();
    } catch {
      return paste(at);
    }
    for (const ci of list) {
      const type = ci.types.find((t) => t.startsWith("image/"));
      if (type) {
        try {
          return await insertImage(await blobToB64(await ci.getType(type)), at);
        } catch (err) {
          return setError(T.imageFailed(errText(err)));
        }
      }
      if (!ci.types.includes("text/plain")) continue;
      const text = await (await ci.getType("text/plain")).text();
      if (clip.items.length && text === clip.text) return paste(at);
      if (text.trim()) return insertText(text, at);
    }
    paste(at);
  }

  /** Nach vorn/hinten = Zeichenreihenfolge; nur unter Objekten derselben Seite und Ebene */
  function order(front: boolean) {
    const [one] = selItems;
    if (!one) return;
    const ids = new Set(selItems.map((it) => it.id));
    const peer = (it: Item) => !ids.has(it.id) && it.page === one.page && layerOf(it) === layerOf(one);
    const reorder = (all: Item[]) => {
      const rest = all.filter((it) => !ids.has(it.id));
      const k = front ? rest.findLastIndex(peer) + 1 : rest.findIndex(peer);
      return [...rest.slice(0, k), ...all.filter((it) => ids.has(it.id)), ...rest.slice(k)];
    };
    // schon ganz vorn/hinten (oder allein) → kein leerer Undo-Schritt
    if (!items.some(peer) || reorder(items).every((it, i) => it === items[i])) return;
    edit(reorder);
  }

  function pageCmd(page: number, c: Cmd, at?: [number, number]) {
    const where = at && ([page, ...at] as [number, number, number]);
    switch (c) {
      case "cut":
      case "copy": {
        const t = copySel(c === "cut");
        if (t !== null) void navigator.clipboard.writeText(t).catch(() => {});
        break;
      }
      case "paste": return void pasteAt(where);
      case "delete": return removeSel();
      case "front":
      case "back": return order(c === "front");
      case "image": return void insertImageFile(where);
      case "space": return chooseTool("space");
      case "redact": return chooseTool("redact");
      case "notes": return switchLayer(3);
      default: return insertTag(c, where);
    }
  }

  /** Kontextmenü-Taste/Umschalt+F10: Menü an der Auswahl bzw. Ansichtsmitte (synthetisches contextmenu an der Seite) */
  function openMenu() {
    const c = viewCenter();
    const page = selection.page >= 0 ? selection.page : c?.[0] ?? 0;
    const el = scroller.current?.querySelector(`[data-page="${page}"]`);
    if (!el) return;
    const b = selItems.length ? unionBox(selItems) : null;
    const [w, h] = sizes[page] ?? A4;
    const [x, y] = b ? [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2] : c?.[0] === page ? [c[1], c[2]] : [w / 2, h / 2];
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + x * zoom, clientY: r.top + y * zoom }));
  }

  useEffect(() => {
    apis.set(view, { save, print, leave, dropImage, state: () => ({ zoom, ...scrollPos.current, layer, mouse: tool, pen: penTool }) });
  });
  useEffect(() => () => void apis.delete(view), [apis, view]);
  useEffect(() => onDirty(id, dirty), [onDirty, id, dirty]);

  // Beim Öffnen auf Seitenbreite zoomen (wiederhergestellte Sitzung behält ihren Zoom)
  useLayoutEffect(() => {
    if (start) return;
    setZoom(fitZoom([scroller.current?.clientWidth || 800, 0], [Math.max(...init.sizes.map(([w]) => w)), 1]));
  }, [init, start]);

  // Versteckt verliert das Element seine Scroll-Position → beim Wiederanzeigen zurücksetzen
  useLayoutEffect(() => {
    if (visible) scroller.current?.scrollTo(scrollPos.current.left, scrollPos.current.top);
  }, [visible]);

  // Seitenbilder: Ansicht beim Render-Speicher anmelden (Vorladen/Verwerfen in render.ts)
  useEffect(() => {
    setView(view, { doc: id, center: current, sizes, scale: zoom * devicePixelRatio, dpr: devicePixelRatio, version, shown: visible });
  }, [view, id, current, sizes, zoom, version, visible]);
  useEffect(() => () => setView(view, null), [view]);

  // Tastatur nur für die aktive Hälfte: Strg+S/Strg+Umschalt+S, Strg+Z/Y, Strg+A, Entf, Esc, Strg +/− Zoom,
  // Werkzeug-Kürzel ohne Strg. Strg+C/X/V laufen über die copy/cut/paste-Ereignisse unten (System-Zwischenablage).
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const c = comboOf(e);
      // Strg+S wirkt auch in Eingabefeldern und Editoren (save übernimmt deren Inhalt zuerst)
      if (c === KEYS.save) {
        e.preventDefault();
        void save().catch(() => {});
        return;
      }
      if (inField(e.target) || e.altKey || e.metaKey) return;
      // Tippen bei genau einem ausgewählten Textfeld → Cursor ans Ende, Zeichen einfügen (statt Werkzeug-Kürzel)
      const [one] = selItems;
      if (!e.ctrlKey && e.key.length === 1 && selItems.length === 1 && one?.kind === "text") {
        e.preventDefault();
        typers.get(selection.page)?.(one.id, e.key);
        return;
      }
      const nudge = (dx: number, dy: number, n: number) => () =>
        edit((all) => all.map((it) => it.page === selection.page && selIds.includes(it.id) ? moveItem(it, dx * n, dy * n) : it));
      const act = keyMap([
        [KEYS.saveAs, openSaveAs],
        [KEYS.undo, () => void travel(-1)],
        [KEYS.redo, () => void travel(1)],
        [KEYS.selectAll, () => {
          const page = Math.min(current, sizes.length - 1);
          setTool("lasso");
          if (locks.includes(layer)) return;
          if (layer !== 1) return setSelection({ page, ids: items.filter((it) => it.page === page && layerOf(it) === layer).map((it) => it.id) });
          const v = version;
          Promise.all([invoke<number[][]>("orig_objects", { id, index: page }), invoke<unknown[]>("text_paragraphs", { id, index: page })]).then(
            ([b, ps]) => v === version && setSelection({ page, ids: [...b.map((_, i) => -1 - i), ...ps.map((_, i) => PARA0 - i)] }), () => {});
        }],
        [KEYS.zoomIn, () => applyZoom(zoom * 1.2)],
        [KEYS.zoomOut, () => applyZoom(zoom / 1.2)],
        [KEYS.fitWidth, () => fit(false)],
        [KEYS.search, () => {
          setFind((f) => f ?? { q: "", done: null, hits: [], at: -1, v: version });
          requestAnimationFrame(() => findInput.current?.select());
        }],
        [KEYS.del, () => (tsel.length && document.activeElement?.closest("[data-thumb]") ? deletePages(tsel) : removeSel())],
        [KEYS.escape, () => {
          if (mode) leaveMode();
          setLinkFrom(undefined);
          setTools((s) => ({ ...s, locked: false, mouse: settings.auto ? "lasso" : s.mouse }));
          clearSel();
          setTextSel(null);
        }],
        [KEYS.image, () => void insertImageFile()],
        [KEYS.rotate, rotate],
        [KEYS.menu, openMenu],
        ...TOOL_LABELS.map(([t, , , key]): [string, () => void] => [key, () => chooseTool(t)]),
        ...LAYERS.map(([l]): [string, () => void] => [String(l), () => switchLayer(l)]),
        ...QUICK.map(([kind, i, , key]): [string, () => void] => [key, () => quick(kind, i)]),
        // Pfeiltasten schieben eigene ausgewählte Objekte (Umschalt = 10 pt)
        ...(selItems.length ? ([["←", -1, 0], ["→", 1, 0], ["↑", 0, -1], ["↓", 0, 1]] as const).flatMap(([key, dx, dy]): [string, () => void][] =>
          [[key, nudge(dx, dy, 1)], [`Umschalt+${key}`, nudge(dx, dy, 10)]]) : []),
      ]);
      const f = act[c];
      if (f) {
        e.preventDefault();
        f();
      }
    };
    const onCopy = (e: ClipboardEvent) => {
      if (inField(e.target) || !e.clipboardData) return;
      const t = copySel(e.type === "cut");
      if (t === null) return;
      e.preventDefault();
      e.clipboardData.setData("text/plain", t);
    };
    // Reihenfolge: Bild → eigene Objekte (Text unverändert seit dem Kopieren) → Text als Textfeld
    const onPaste = (e: ClipboardEvent) => {
      const d = e.clipboardData;
      if (inField(e.target) || !d) return;
      e.preventDefault();
      const file = [...d.files].find((f) => f.type.startsWith("image/"));
      if (file) {
        return void blobToB64(file).then(insertImage).catch((err: unknown) => setError(T.imageFailed(errText(err))));
      }
      const text = d.getData("text/plain");
      if (clip.items.length && text === clip.text) return paste();
      if (text.trim()) insertText(text);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCopy);
    document.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCopy);
      document.removeEventListener("paste", onPaste);
    };
  });

  // Strg+Mausrad und Touchpad-Pinch (Wheel + ctrlKey) zoomen um den Zeiger (nicht-passiv, sonst zoomt WebView2 die ganze Oberfläche).
  // Vorschau per CSS-Transform; Neu-Rendern (setZoom) erst nach WHEEL_MS Ruhe. Ohne Strg scrollt der Container selbst (deltaX + deltaY).
  const content = useRef<HTMLDivElement>(null);
  const pct = useRef<HTMLInputElement>(null);
  const wz = useRef<{ z0: number; z: number; cx: number; cy: number; commit: (nz: number) => void; timer: number }>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const b = el.getBoundingClientRect();
      const w = wz.current ??= {
        z0: zoom, z: zoom, commit: zoomAnchor(e.clientX, e.clientY),
        cx: el.scrollLeft + e.clientX - b.left, cy: el.scrollTop + e.clientY - b.top, timer: 0,
      };
      w.z = clampZoom(w.z * wheelFactor(e.deltaY, e.deltaMode));
      // Prozentanzeige läuft live mit (ohne Re-Render); beim Übernehmen baut React das Feld neu (key)
      if (pct.current) pct.current.value = `${Math.round(w.z * 100)} %`;
      if (content.current) {
        content.current.style.transformOrigin = `${w.cx}px ${w.cy}px`;
        content.current.style.transform = `scale(${w.z / w.z0})`;
      }
      clearTimeout(w.timer);
      w.timer = window.setTimeout(() => {
        wz.current = null;
        if (content.current) content.current.style.transform = "";
        w.commit(w.z);
      }, WHEEL_MS);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  // Finger: 1 = scrollen, 2 = Pinch-Zoom um den Fingermittelpunkt + verschieben. Stift/Maus zeichnen in PageView.
  // Palm-Rejection: solange der Stift aufliegt (und PALM_MS danach) und bei breiter Auflage zählen Finger nicht.
  const touches = useRef(new Map<number, { x: number; y: number }>());
  /** Abstand und Zoom beim Aufsetzen, dazu der Anker auf den Seitenpunkt unter dem Mittelpunkt */
  const pinch = useRef<{ d: number; z: number; commit: (nz: number, x: number, y: number) => void }>(null);
  const pen = useRef({ down: false, at: -Infinity });
  const fingers = () => [...touches.current.values()];
  const dist = () => {
    const [a, b] = fingers();
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  /** Mittelpunkt der zwei Finger (Bildschirm-px) */
  const mid = () => {
    const [a, b] = fingers();
    return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : { x: 0, y: 0 };
  };
  const penEvent = (e: React.PointerEvent) => {
    if (e.pointerType !== "pen") return;
    if (e.type === "pointerdown") {
      // Stift setzt auf → laufende Finger-Geste (Handballen) abbrechen
      touches.current.clear();
      pinch.current = null;
    }
    pen.current = { down: e.type === "pointerdown" || (pen.current.down && e.type === "pointermove"), at: performance.now() };
  };
  const touchDown = (e: React.PointerEvent) => {
    if (e.pointerType !== "touch") return;
    if (pen.current.down || performance.now() - pen.current.at < PALM_MS || e.width > PALM_PX) return;
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const m = mid();
    pinch.current = touches.current.size === 2 ? { d: dist(), z: zoom, commit: zoomAnchor(m.x, m.y) } : null;
  };
  const touchMove = (e: React.PointerEvent) => {
    const t = touches.current.get(e.pointerId);
    if (!t) return;
    const dx = e.clientX - t.x, dy = e.clientY - t.y;
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pc = pinch.current, el = scroller.current;
    if (pc && pc.d > 0) {
      const m = mid();
      pc.commit(clampZoom((pc.z * dist()) / pc.d), m.x, m.y);
    } else if (touches.current.size === 1) el?.scrollBy(-dx, -dy);
  };
  const touchUp = (e: React.PointerEvent) => {
    touches.current.delete(e.pointerId);
    pinch.current = null;
  };

  // Vorschaubilder per Zeiger umsortieren (HTML5-Drag&Drop geht in Tauri bei aktivem Datei-Drop nicht)
  const thumbDown = (i: number) => (e: React.PointerEvent) => {
    if (e.pointerType === "touch" || e.buttons !== 1) return;
    thumbDrag.current = { from: i, x: e.clientX, y: e.clientY, moved: false };
  };
  const navMove = (e: React.PointerEvent) => {
    const d = thumbDrag.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) {
      d.moved = true;
      // Capture erst beim Ziehen, sonst landet der Klick auf <nav> statt auf dem Vorschaubild
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    if (!d.moved) return;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-thumb]");
    setDrop(el ? { from: d.from, to: Number(el.dataset.thumb) } : undefined);
  };
  const navUp = () => {
    const d = thumbDrag.current;
    thumbDrag.current = null;
    if (d?.moved && drop && drop.to !== d.from) movePage(d.from, drop.to);
    setDrop(undefined);
  };

  const onScroll = () => {
    const el = scroller.current;
    if (!el || !visible) return;
    scrollPos.current = { left: el.scrollLeft, top: el.scrollTop };
    const mid = el.scrollTop + el.clientHeight / 3;
    const pages = el.querySelectorAll<HTMLElement>("[data-page]");
    let i = 0;
    pages.forEach((p, n) => p.offsetTop <= mid && (i = n));
    setCurrent(i);
  };

  const sep = <span className="mx-1 h-5 w-px bg-line" />;
  const mode = MODES[tool];
  const leaveMode = () => setTools((s) => afterShape({ ...s, locked: false }));
  const mk = tool === "marker";
  const pick = mk ? marker : preset;
  const setPick = mk ? setMarker : setPreset;
  const hex = (c: Preset["color"]) => "#" + c.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");

  return (
    <div
      ref={root}
      className={`min-w-0 flex-col border-t-2 ${marked ? "border-accent" : "border-transparent"} ${visible ? "flex" : "hidden"}`}
      style={style}
      onPointerMoveCapture={deviceEvent}
      onPointerDownCapture={(e) => {
        deviceEvent(e);
        // erster Maus-Klick in die inaktive Hälfte aktiviert nur diese (Klick folgt nicht); Stift/Finger wirken sofort
        first.current = onlyActivates(active, e.pointerType);
        if (first.current) e.stopPropagation();
        onFocus();
      }}
      onClickCapture={(e) => {
        if (first.current) e.stopPropagation();
        first.current = false;
      }}
    >
      <div className="flex flex-wrap items-center gap-1 border-b border-line bg-surface px-3 py-1.5">
        <IconBtn icon={sideOpen ? PanelLeftClose : PanelLeftOpen} label={T.sidebar} onClick={onSide} aria-pressed={sideOpen} />
        <IconBtn icon={Save} label={T.save} keys={KEYS.save} onClick={() => void save().catch(() => {})} disabled={!dirty} />
        <IconBtn icon={FileOutput} label={T.saveAs} keys={KEYS.saveAs} onClick={() => openSaveAs()} />
        <IconBtn icon={Printer} label={T.print} keys={KEYS.print} onClick={() => void print()} />
        {sep}
        <IconBtn icon={Undo2} label={T.undo} keys={KEYS.undo} onClick={() => void travel(-1)} disabled={hist.at === 0} />
        <IconBtn icon={Redo2} label={T.redo} keys={KEYS.redo} onClick={() => void travel(1)} disabled={hist.at >= hist.list.length - 1} />
        {sep}
        {/* Bei „Automatisch wechseln": Rahmen = Maus-Werkzeug, Punkt = Stift-Werkzeug; Doppelklick auf Form = Schloss */}
        {/* Rechtsklick auf ein Werkzeug mit Optionen: wählt es und öffnet die Optionen */}
        {/* seltene Werkzeuge stehen im Menü und erscheinen in der Leiste, solange sie aktiv sind */}
        {BAR_TOOLS.filter(([t]) => !RARE_TOOLS.includes(t) || tool === t || (settings.auto && penTool === t)).map(([t, icon, label, key]) => (
          <span key={t} className="relative inline-flex">
          <IconBtn
            icon={icon}
            label={label}
            keys={key}
            className={`${btn} relative${settings.auto ? (tool === t ? " ring-1 ring-inset ring-accent text-ink" : "") : on(tool === t)}`}
            onClick={(e) => chooseTool(t, (e.nativeEvent as PointerEvent).pointerType === "pen" ? "pen" : "mouse")}
            onDoubleClick={() => SHAPE_TOOLS.includes(t) && setTools((s) => ({ ...s, locked: true }))}
            onContextMenu={(e) => {
              if (!OPT_TOOLS.includes(t)) return;
              e.preventDefault();
              if (tool !== t) chooseTool(t);
              setOptsFor(t);
            }}
          >
            {locked && (tool === t || (settings.auto && penTool === t)) && <Lock size={10} aria-label={T.locked} className="absolute bottom-0.5 right-0.5" />}
            {settings.auto && penTool === t && <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-pill bg-accent" aria-label={T.penMark} />}
          </IconBtn>
          {optsFor === t && (
            <div ref={optsPop} role="dialog" aria-label={label} className="absolute left-0 top-full z-30 mt-1 flex w-60 flex-col gap-2 rounded-sm border border-line bg-surface p-3 text-sm text-ink shadow-raised">
              <span className="font-medium">{label}</span>
              <ShapeOptions tool={t} o={opts} set={setOpts} />
            </div>
          )}
          </span>
        ))}
        <Menu icon={Ellipsis} label={T.moreTools}>
          {BAR_TOOLS.filter(([t]) => RARE_TOOLS.includes(t)).map(([t, icon, label, key]) => (
            <MenuItem key={t} icon={icon} label={label} keys={key} onClick={() => chooseTool(t)} />
          ))}
        </Menu>
        {sep}
        {/* Ebenen: große Ein-Klick-Felder (Nummer + Inhaltsicon), Schloss direkt daneben */}
        {LAYERS.map(([l, icon, label]) => (
          <span key={l} className={`inline-flex items-center rounded-xs ring-1 ring-inset ring-line${on(layer === l)}`}>
            <IconBtn icon={icon} label={label} keys={String(l)} className={`${btn} h-9 gap-1 px-2`} onClick={() => switchLayer(l)} aria-pressed={layer === l}>
              <span className="font-mono text-sm">{l}</span>
            </IconBtn>
            <IconBtn icon={locks.includes(l) ? Lock : LockOpen} label={locks.includes(l) ? T.layerUnlock : T.layerLock} aria-pressed={locks.includes(l)}
              className={`${btn} px-1 ${locks.includes(l) ? "text-ink" : ""}`} onClick={() => toggleLock(l)} />
          </span>
        ))}
        <Menu icon={Plus} label={T.insert} keys={KEYS.paste}>
          <MenuItem icon={ImagePlus} label={T.imageFile} onClick={() => void insertImageFile()} />
          <MenuItem icon={Type} label={T.textBox} onClick={() => insertText("Text")} />
          {SHAPES.map(([k, icon, l]) => <MenuItem key={k} icon={icon} label={l} onClick={() => insertShape(k)} />)}
          <MenuItem icon={BetweenHorizontalStart} label={T.space} onClick={() => chooseTool("space")} />
          <MenuItem icon={SquareX} label={T.redact} onClick={() => chooseTool("redact")} />
          <MenuItem icon={Signature} label={T.sign} onClick={() => startSign("sign")} />
          <MenuItem icon={Type} label={T.initials} onClick={() => startSign("initials")} />
          <MenuItem icon={FilePenLine} label={T.signEdit} onClick={() => setSignPad({ kind: "sign", place: false })} />
          {TAGS.map((t) => <MenuItem key={t} icon={TAG_ICON[t]} label={T.tagSet(T.tag[t])} onClick={() => insertTag(t)} />)}
        </Menu>
        {sep}
        {/* nur Stifte + Marker: Rahmen = Maus, Punkt = Stift */}
        <PenBar
          pens={pal.pens} auto={settings.auto}
          act={(c, d) => (d === "pen" ? penTool : tool) === c.kind && same(c, c.kind === "pen" ? preset : marker)}
          onPick={choosePen}
          onEdit={(old, next) => {
            // bearbeiteter aktiver Stift zeichnet sofort mit den neuen Werten
            const cur = old.kind === "pen" ? preset : marker;
            if (next && same(old, cur)) (old.kind === "pen" ? setPreset : setMarker)({ color: next.color, size: next.size });
          }}
          onPens={(pens) => setPal((p) => ({ ...p, pens }))}
        />
        {/* Zahnrad: Stärke/Farbe stufenlos, wirkt sofort aufs aktive Werkzeug (gespeicherte Stifte: Rechtsklick in der Leiste) */}
        <Menu icon={Palette} label={T.style} panel="w-56 gap-2 p-3">
            <label className="flex flex-col gap-1">
              {tool === "lasso" ? `${T.textSize} ${pal.text} pt` : `${T.size} ${pick.size.toFixed(1)}`}
              <input type="range" aria-label={T.size} className="h-6"
                min={tool === "lasso" ? 6 : 0.5} max={tool === "lasso" ? 72 : mk ? 40 : 20} step={tool === "lasso" ? 1 : 0.1}
                value={tool === "lasso" ? pal.text : pick.size}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (tool === "lasso") setPal((p) => ({ ...p, text: v }));
                  else setPick({ ...pick, size: v });
                }} />
            </label>
            <label className="flex items-center justify-between">
              {T.color}
              <input type="color" aria-label={T.color} value={hex(pick.color)}
                onChange={(e) => {
                  const n = parseInt(e.target.value.slice(1), 16);
                  setPick({ ...pick, color: [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255] });
                }} />
            </label>
            <ShapeOptions tool={OPT_TOOLS.includes(tool) ? tool : penTool} o={opts} set={setOpts} />
        </Menu>
        {sep}
        <Menu icon={FilePlus} label={T.pageAdd}>
          {PAGE_KINDS.map(([k, icon, l]) => <MenuItem key={k} icon={icon} label={l} onClick={() => insertBlank(k === "blank" ? undefined : k)} />)}
          <MenuItem icon={FileCode} label={T.markdownPage}
            onClick={() => setMdEdit(openMd(Math.min(current + 1, sizes.length), `# ${T.title}\n\n`, true))} />
          <MenuItem icon={TextCursorInput} label={T.formText} onClick={() => setFormText(true)} />
          {md !== null && <MenuItem icon={FilePenLine} label={T.markdownEdit} onClick={() => setMdEdit(openMd(current, md, false))} />}
          <MenuItem icon={Paperclip} label={T.appendPdf} onClick={() => void insertFile(sizes.length, "PDF", ["pdf"])} />
          <MenuItem icon={FileImage} label={T.imagePage} onClick={() => void insertFile(Math.min(current + 1, sizes.length), T.imageFilter, ["png", "jpg", "jpeg"])} />
          <MenuItem icon={RotateCw} label={T.rotate} keys={KEYS.rotate} onClick={rotate} />
          <MenuItem icon={ScanSearch} label={T.detectPage} onClick={() => detectFields(false)} />
          <MenuItem icon={ScanSearch} label={T.detectAll} onClick={() => detectFields(true)} />
          <MenuItem icon={ScanText} label={T.ocr} disabled={!!ocr} onClick={() => {
            ocrStop.current = false;
            setOcr("run");
            setOcrAt(undefined);
            void pageOp({ op: "ocr" }, (its) => its).finally(() => setOcr(undefined));
          }} />
        </Menu>
        {tool === "form" || (settings.auto && penTool === "form") ? (
          <>
            <IconBtn icon={PencilRuler} label={T.editFields} className={btn + on(formEdit)} aria-pressed={formEdit} onClick={() => setFormEdit((x) => !x)} />
            <Menu icon={ScanSearch} label={T.detect}>
              <MenuItem icon={ScanSearch} label={T.detectPage} onClick={() => detectFields(false)} />
              <MenuItem icon={ScanSearch} label={T.detectAll} onClick={() => detectFields(true)} />
            </Menu>
            {proposals.length > 0 && (
              <span role="status" className="flex items-center gap-1 text-sm text-accent">
                <IconBtn icon={CheckCheck} label={T.acceptAll(proposals.length)} text onClick={() => void createFields(proposals)} />
                <IconBtn icon={X} label={T.discardAll} onClick={() => setDetected(undefined)} />
              </span>
            )}
          </>
        ) : null}
        {printAt && (
          <span role="status" title={T.printPreparing} className="flex items-center gap-1 whitespace-nowrap text-sm text-accent">
            <LoaderCircle size={14} aria-hidden className="animate-spin" />
            <span className="sr-only">{T.printPreparing}</span>
            {printAt.total > 0 && <span aria-hidden>{printAt.done}/{printAt.total}</span>}
          </span>
        )}
        {ocr && (
          <span role="status" title={ocrAt ? `${T.ocrRunning} ${T.ocrPage(ocrAt.done, ocrAt.total)}` : T.ocrRunning} className="flex items-center gap-1 whitespace-nowrap text-sm text-accent">
            <LoaderCircle size={14} aria-hidden className="animate-spin" />
            {/* kurz sichtbar (eine Zeile bei 1280 px), voller Text für Tooltip und Screenreader */}
            <span className="sr-only">{T.ocrRunning}{ocrAt && ` ${T.ocrPage(ocrAt.done, ocrAt.total)}`}</span>
            {ocrAt && <span aria-hidden>{ocrAt.done}/{ocrAt.total}</span>}
            <IconBtn icon={X} label={T.ocrCancel} disabled={ocr === "cancel"} onClick={() => {
              ocrStop.current = true;
              setOcr("cancel");
              void invoke("cancel_ocr", { id }).catch(() => {});
            }} />
          </span>
        )}
        {sep}
        <IconBtn icon={ZoomOut} label={T.zoomOut} keys={KEYS.zoomOut} onClick={() => applyZoom(zoom / 1.2)} />
        {/* Enter übernimmt, Esc/Verlassen verwirft; `key` setzt den angezeigten Wert bei jedem Zoomwechsel neu */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const z = parseZoom(pct.current?.value ?? "");
            pct.current?.blur();
            if (z !== null) applyZoom(z);
          }}
        >
          <input
            key={zoom}
            ref={pct}
            defaultValue={`${Math.round(zoom * 100)} %`}
            inputMode="decimal"
            aria-label={T.zoomValue}
            title={T.zoomValue}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => (e.currentTarget.value = e.currentTarget.defaultValue)}
            onKeyDown={(e) => e.key === "Escape" && e.currentTarget.blur()}
            className="w-14 rounded-xs border border-line bg-sunken px-1 py-0.5 text-center font-mono text-xs text-ink"
          />
        </form>
        <Menu icon={ChevronDown} label={T.zoomMenu}>
          <MenuItem icon={MoveHorizontal} label={T.fitWidth} keys={KEYS.fitWidth} onClick={() => fit(false)} />
          <MenuItem icon={Maximize} label={T.fitPage} onClick={() => fit(true)} />
        </Menu>
        <IconBtn icon={ZoomIn} label={T.zoomIn} keys={KEYS.zoomIn} onClick={() => applyZoom(zoom * 1.2)} />
        <form
          className="flex items-center gap-1 text-sm text-ink-2"
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(jump);
            if (n >= 1 && sizes.length) goTo(Math.min(n, sizes.length) - 1);
            if (n > sizes.length) setError(T.pageTooHigh(sizes.length));
            setJump("");
          }}
        >
          <input
            value={jump}
            onChange={(e) => setJump(e.target.value)}
            placeholder={String(current + 1)}
            inputMode="numeric"
            aria-label={T.page}
            title={T.page}
            className="w-12 rounded-xs border border-line bg-sunken px-1.5 py-0.5 text-center font-mono text-xs text-ink"
          />
          / {sizes.length}
        </form>
        {find && (
          <form
            className="flex items-center gap-1 text-sm text-ink-2"
            onSubmit={(e) => {
              e.preventDefault();
              seek(1);
            }}
          >
            <input
              ref={findInput}
              autoFocus
              value={find.q}
              onChange={(e) => setFind({ ...find, q: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Escape") setFind(null);
                else if (e.key === "Enter" && e.shiftKey) {
                  e.preventDefault();
                  seek(-1);
                }
              }}
              placeholder={`${T.search} …`}
              aria-label={T.search}
              title={tip(T.search, "Strg+F")}
              className="w-40 rounded-xs border border-line bg-sunken px-1.5 py-0.5 text-xs text-ink"
            />
            <span role="status" className="min-w-14 font-mono text-xs">{find.done === null ? "" : find.done.trim() && find.v === version && !hits.length ? T.noMatch : `${find.at + 1}/${hits.length}`}</span>
            <IconBtn icon={ChevronUp} label={T.searchPrev} keys="Umschalt+Enter" onClick={() => seek(-1)} />
            <IconBtn icon={ChevronDown} label={T.searchNext} keys="Enter" onClick={() => seek(1)} />
            <IconBtn icon={X} label={T.searchClose} keys={KEYS.escape} onClick={() => setFind(null)} />
          </form>
        )}
        {mode && (
          <span className="flex items-center gap-1 text-sm text-accent">
            <IconBtn icon={mode[0]} label={mode[1]} keys={KEYS.escape} text aria-pressed className={btn + on(true)} onClick={leaveMode} />
            <span role="status">{mode[2]}</span>
          </span>
        )}
        {tool === "link" && linkFrom && <span className="text-sm text-accent">{T.linkTarget}</span>}
      </div>
      <div className="relative flex min-h-0 flex-1">
        {sideOpen && <div className="flex shrink-0 flex-col border-r border-line bg-sunken">
        <div className="flex gap-1 border-b border-line p-1">
          <IconBtn icon={Files} label={T.pages} className={btn + on(side === "pages") + " flex-1 justify-center"} onClick={() => setSide("pages")} />
          <IconBtn icon={Bookmark} label={T.marks} className={btn + on(side === "marks") + " flex-1 justify-center"} onClick={() => setSide("marks")} />
          <IconBtn icon={Tags} label={T.tags} className={btn + on(side === "tags") + " flex-1 justify-center"} onClick={() => setSide("tags")} />
        </div>
        {side === "tags" ? (
          <div className="flex min-h-0 w-56 flex-1 flex-col">
            <div className="flex gap-0.5 border-b border-line p-1" role="group" aria-label={T.tagFilter}>
              {TAGS.map((t) => (
                <IconBtn key={t} icon={TAG_ICON[t]} label={T.tag[t]} aria-pressed={tagFilter.includes(t)} className={btn + on(tagFilter.includes(t))}
                  onClick={() => setTagFilter((f) => (f.includes(t) ? f.filter((x) => x !== t) : [...f, t]))} />
              ))}
            </div>
            <ul data-scroll className="flex-1 overflow-y-auto py-1 text-sm">
              {(() => {
                const list = items.filter((it) => it.tag && (!tagFilter.length || tagFilter.includes(it.tag)))
                  .sort((a, b) => a.page - b.page || (a.points[0]?.[1] ?? 0) - (b.points[0]?.[1] ?? 0));
                if (!list.length) return <li className="px-3 py-2 text-ink-2">{T.noTags}</li>;
                return list.map((it) => {
                  const Icon = TAG_ICON[it.tag ?? "important"];
                  return (
                    <li key={it.id} className={`px-2 ${selection.ids.includes(it.id) ? "bg-accent-soft" : ""}`}>
                      <button className="flex w-full items-center gap-1.5 py-0.5 text-left text-ink-2 hover:text-ink" title={`${it.text} – ${T.page} ${it.page + 1}`}
                        onClick={() => {
                          switchLayer(layerOf(it));
                          goTo(it.page, it.points[0]?.[1]);
                          setSelection({ page: it.page, ids: [it.id] });
                        }}>
                        <Icon size={14} className="shrink-0" style={{ color: `rgb(${it.color.map((v) => Math.round(v * 255)).join(",")})` }} />
                        <span className="min-w-0 flex-1 truncate">{it.text.split("\n")[0] || "–"}</span>
                        <span className="font-mono text-xs text-ink-3">{it.page + 1}</span>
                      </button>
                    </li>
                  );
                });
              })()}
            </ul>
          </div>
        ) : side === "marks" ? (
          <div className="flex min-h-0 w-56 flex-1 flex-col">
            <div className="flex flex-wrap gap-0.5 border-b border-line p-1">
              <IconBtn
                icon={BookmarkPlus}
                label={T.markAdd}
                onClick={() => {
                  const [next, i] = ol.add(marks, `${T.page} ${current + 1}`, current);
                  void setOutline(next, i).then((ok) => ok && setRenaming(i));
                }}
              />
              <IconBtn icon={ArrowUp} label={T.up} disabled={markSel < 0} onClick={() => void setOutline(...ol.moveUp(marks, markSel))} />
              <IconBtn icon={ArrowDown} label={T.down} disabled={markSel < 0} onClick={() => void setOutline(...ol.moveDown(marks, markSel))} />
              <IconBtn icon={ListIndentDecrease} label={T.outdent} disabled={markSel < 0} onClick={() => void setOutline(...ol.outdent(marks, markSel))} />
              <IconBtn icon={ListIndentIncrease} label={T.indent} disabled={markSel < 0} onClick={() => void setOutline(ol.indent(marks, markSel))} />
              <IconBtn icon={LocateFixed} label={T.markTarget} disabled={markSel < 0}
                onClick={() => void setOutline(marks.map((m, k) => (k === markSel ? { ...m, page: current } : m)))} />
              <IconBtn icon={Trash} label={T.del} disabled={markSel < 0} onClick={() => void setOutline(ol.remove(marks, markSel), -1)} />
            </div>
            <ul data-scroll className="flex-1 overflow-y-auto py-1 text-sm">
              {marks.length === 0 && <li className="px-3 py-2 text-ink-2">{T.noMarks}</li>}
              {marks.map((m, i) => (
                <li key={i} style={{ paddingLeft: 8 + 14 * m.level }} className={`pr-2 ${i === markSel ? "bg-accent-soft" : ""}`}>
                  {renaming === i ? (
                    <input
                      autoFocus
                      defaultValue={m.title}
                      aria-label={T.title}
                      className="w-full rounded-xs border border-line bg-surface px-1 text-ink"
                      onKeyDown={(e) => {
                        if (e.key === "Enter") e.currentTarget.blur();
                        // Esc: alten Titel zurück, dann blur → onBlur speichert nichts
                        if (e.key === "Escape") {
                          e.currentTarget.value = m.title;
                          e.currentTarget.blur();
                        }
                      }}
                      onBlur={(e) => {
                        const t = e.currentTarget.value.trim();
                        setRenaming(-1);
                        if (t && t !== m.title) void setOutline(marks.map((x, k) => (k === i ? { ...x, title: t } : x)));
                      }}
                    />
                  ) : (
                    <button
                      className="w-full truncate py-0.5 text-left text-ink-2 hover:text-ink"
                      title={m.page >= 0 ? `${m.title} – ${T.page} ${m.page + 1}` : m.title}
                      onClick={() => {
                        setMarkSel(i);
                        if (m.page >= 0) goTo(m.page);
                      }}
                      onDoubleClick={() => setRenaming(i)}
                    >{m.title || "–"}</button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : (
        <div className="flex min-h-0 w-40 flex-1 flex-col">
        <div className="flex gap-0.5 border-b border-line p-1">
          <IconBtn icon={Crosshair} label={T.toCurrent} onClick={showCurrent} />
        </div>
        <nav
          ref={thumbNav}
          data-scroll
          className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto border-r border-line bg-sunken py-3"
          onPointerMove={navMove}
          onPointerUp={navUp}
          onPointerCancel={navUp}
        >
          {sizes.map((s, i) => (
            <Thumb
              key={i}
              doc={id}
              index={i}
              size={s}
              active={i === current}
              selected={tsel.includes(i)}
              dropMark={drop?.to === i && i !== drop.from ? (i < drop.from ? "before" : "after") : undefined}
              onPointerDown={thumbDown(i)}
              onClick={clickThumb(i)}
              onContextMenu={menuThumb(i)}
            />
          ))}
          {tmenu && tsel.length > 0 && (
            <div ref={tmenuPop} data-tmenu role="menu" className="fixed z-30 flex flex-col rounded-sm border border-line bg-surface p-0.5 shadow-raised"
              style={{ left: Math.min(tmenu.x, innerWidth - 180), top: Math.min(tmenu.y, innerHeight - 200) }}
              onClick={() => setTmenu(undefined)}>
              <IconBtn icon={Trash} label={T.del} keys="Entf" text role="menuitem" className={btn + " px-2"} disabled={tsel.length >= sizes.length} onClick={() => deletePages(tsel)} />
              <IconBtn icon={Scissors} label={T.cut} text role="menuitem" className={btn + " px-2"} disabled={tsel.length >= sizes.length} onClick={() => void cutPages(tsel)} />
              <IconBtn icon={Copy} label={T.copy} text role="menuitem" className={btn + " px-2"} onClick={() => void copyPages(tsel)} />
              <IconBtn icon={ClipboardPaste} label={T.paste} text role="menuitem" className={btn + " px-2"} disabled={!pageClip} onClick={() => void pastePages(tmax)} />
              <IconBtn icon={CopyPlus} label={T.duplicate} text role="menuitem" className={btn + " px-2"} onClick={() => void duplicatePages(tsel)} />
              <IconBtn icon={RotateCw} label={T.rotate90} text role="menuitem" className={btn + " px-2"} onClick={() => rotatePages(tsel)} />
              {tsel.length === 1 && tmenu.md != null && (
                <IconBtn icon={FilePenLine} label={T.markdownEdit} text role="menuitem" className={btn + " px-2"}
                  onClick={() => tmenu.md != null && setMdEdit(openMd(tmax, tmenu.md, false))} />
              )}
            </div>
          )}
        </nav>
        </div>
        )}
        </div>}
        {openUrl && (
          <Dialog title={T.openBrowser} ok={T.open} onOk={() => { void invoke("open_url", { url: openUrl }).catch(() => {}); setOpenUrl(undefined); }} onCancel={() => setOpenUrl(undefined)}>
            <div className="break-all font-mono text-xs text-muted">{openUrl}</div>
          </Dialog>
        )}
        {saveDlg && (
          <Dialog title={T.saveAs} ok={T.chooseTarget} onOk={() => void saveAs()} onCancel={() => setSaveDlg(undefined)}>
            <div className="flex gap-1">
              <IconBtn icon={Flame} label={T.burnIn} aria-pressed={saveDlg.flat} className={btn + on(saveDlg.flat)}
                onClick={() => setSaveDlg({ ...saveDlg, flat: !saveDlg.flat, error: undefined })} />
              <IconBtn icon={Lock} label={T.encrypt} aria-pressed={saveDlg.encrypt} className={btn + on(saveDlg.encrypt)}
                onClick={() => setSaveDlg({ ...saveDlg, encrypt: !saveDlg.encrypt, error: undefined })} />
            </div>
            {encrypted && !saveDlg.encrypt && <div role="alert" className="font-semibold text-red-400">{T.plainCopy}</div>}
            {saveDlg.encrypt && <>
              <input type="password" autoFocus aria-label={T.password} placeholder={T.password} className={FIELD} value={saveDlg.pw}
                onChange={(e) => setSaveDlg({ ...saveDlg, pw: e.target.value, error: undefined })} />
              <input type="password" aria-label={T.passwordRepeat} placeholder={T.passwordRepeat} className={FIELD} value={saveDlg.pw2}
                onChange={(e) => setSaveDlg({ ...saveDlg, pw2: e.target.value, error: undefined })} />
            </>}
            {saveDlg.error && <div role="alert" className="text-red-400">{saveDlg.error}</div>}
          </Dialog>
        )}
        {formText && <FormTextDialog error={error} onCreate={createFormText} onClose={() => setFormText(false)} />}
        {mdEdit && (
          <MdEditor
            title={mdEdit.insert ? T.mdPageAfter(mdEdit.page) : T.mdPage(mdEdit.page + 1)}
            source={mdEdit.source}
            onChange={(source) => setMdEdit({ ...mdEdit, source })}
            onApply={() => void saveMarkdown()}
            onCancel={() => setMdEdit(undefined)}
          />
        )}
        <main
          ref={scroller}
          data-scroll
          className="flex-1 overflow-auto"
          // aktive Ebene als farbiger Seitenrand (Inset-Schatten scrollt nicht mit)
          style={{ touchAction: "none", boxShadow: `inset 4px 0 0 ${LAYER_EDGE[layer]}` }}
          onScroll={onScroll}
          onPointerDownCapture={penEvent}
          onPointerMoveCapture={penEvent}
          onPointerUpCapture={penEvent}
          onPointerCancelCapture={penEvent}
          onPointerDown={touchDown}
          onPointerMove={touchMove}
          onPointerUp={touchUp}
          onPointerCancel={touchUp}
          onContextMenu={(e) => e.preventDefault()}
          onDoubleClick={dblPage}
        >
          <div ref={content} className="flex w-max min-w-full flex-col gap-4 p-6">
            {sizes.map((s, i) => (
              <PageView
                key={i}
                doc={id}
                index={i}
                size={s}
                zoom={zoom}
                version={version}
                formEdit={formEdit}
                proposals={proposals.filter((x) => x.page === i)}
                onProposal={onProposal}
                items={items.filter((x) => x.page === i)}
                selected={selection.page === i ? selIds : []}
                tool={tool}
                penTool={settings.auto ? penTool : tool}
                typers={typers}
                preset={preset}
                marker={marker}
                opts={opts}
                textSize={pal.text}
                settings={settings}
                layer={layer}
                locked={(l) => locks.includes(l)}
                onLayer={switchLayer}
                textSel={textSel?.page === i && textSel.v === version ? textSel : null}
                onTextSel={(t) => {
                  clearSel();
                  setTextSel(t && { ...t, page: i, v: version });
                }}
                onAdd={(it, raw) => {
                  // Stift-/Marker-Striche immer Ebene 3, egal mit welchem Gerät und auf welcher Ebene gezeichnet
                  const add = (x: Item) => ({ ...x, layer: x.layer ?? (STROKES.includes(x.kind) ? 3 : layer === 1 ? kindLayer(x.kind) : layer) });
                  if (!raw) return edit((all) => [...all, add(it)]);
                  // erkannte Form ersetzt den Freihand-Strich in einem zweiten Schritt → Strg+Z holt ihn zurück; sie bleibt auf dessen Ebene
                  edit((all) => [...all, add(raw)]);
                  edit((all) => all.map((x) => (x.id === raw.id ? { ...it, layer: add(raw).layer } : x)));
                }}
                onShape={(it) => {
                  const x = { ...it, layer: layer === 1 ? kindLayer(it.kind) : layer };
                  edit((all) => [...all, x]);
                  switchLayer(layerOf(x));
                  setTextSel(null);
                  setSelection({ page: i, ids: [it.id] });
                  setTools(afterShape);
                }}
                onRemove={(ids) => edit((all) => all.filter((it) => !ids.includes(it.id)))}
                onCut={(parts) => edit((all) => all.flatMap((it) => parts.get(it.id) ?? [it]))}
                onReplace={(next) => edit((all) => all.map((it) => next.find((n) => n.id === it.id) ?? it))}
                onCrop={(cid, f) => {
                  const img = items.find((it) => it.id === cid);
                  if (img) invoke<string>("crop_image", { image: img.image, frac: f })
                    .then((b64) => edit((all) => all.map((it) => it.id === cid ? cropItem(it, f, b64) : it)))
                    .catch((e: unknown) => setError(T.cropFailed(errText(e))));
                }}
                onSelect={(page, ids) => {
                  setTextSel(null);
                  setSelection({ page, ids });
                }}
                onOrig={(edits, next, paras) => origOp(i, edits, next, [], paras)}
                onText={(edit: TextEdit) => void pageOp({ op: "text", page: i, edit }, (its) => its)}
                onField={(xref, value) => setField(i, xref, value)}
                onLost={(t) => {
                  rescue(t);
                  setError(T.textLost);
                }}
                onNewField={(field: NewField) => void pageOp({ op: "newField", page: i, field }, (its) => its)}
                hits={hits.length ? hits.flatMap((h, k) => h.page === i ? [{ rect: h.rect, active: k === find?.at }] : []) : NO_HITS}
                linking={tool === "link" && !!linkFrom}
                onLinkFrom={(rect) => setLinkFrom({ page: i, rect })}
                onLinkTo={(x, y) => {
                  if (!linkFrom) return;
                  setLinkFrom(undefined);
                  void pageOp({ op: "link", from: linkFrom.page, rect: linkFrom.rect, to: i, x, y }, (its) => its);
                }}
                onJump={goTo}
                onOpenUrl={setOpenUrl}
                onUnlink={(n) => void pageOp({ op: "unlink", page: i, n }, (its) => its)}
                onDeleteField={(xref) => void pageOp({ op: "deleteField", page: i, xref }, (its) => its)}
                onPlaceField={(xref, rect) => void pageOp({ op: "placeField", page: i, xref, rect }, (its) => its)}
                onCmd={(c, at) => pageCmd(i, c, at)}
                onSpace={(y, dy) => {
                  setTools(afterShape);
                  // Seite wird im Backend zerschnitten und verlängert; eigene Objekte darunter rücken mit (ein Undo-Schritt)
                  if (dy >= 1) void pageOp({ op: "space", page: i, y, dy }, (its) => {
                    const moved = makeSpace(its, i, y, dy);
                    return its.map((it) => moved.find((n) => n.id === it.id) ?? it);
                  });
                }}
                onNotice={setError}
                onSign={(k, x, y) => {
                  setTools(afterShape);
                  void placeSign(k, i, x, y);
                }}
                onRedact={async (r) => {
                  setTools(afterShape);
                  if (!r) return;
                  const base = mark();
                  // unumkehrbar nach dem Speichern → immer nachfragen
                  if (await message(T.redactAsk, { title: "PDF Note", kind: "warning", buttons: { ok: T.redactOk, cancel: T.cancel } }) !== T.redactOk) return;
                  // PDF-Inhalt entfernt das Backend; eigene Objekte im Bereich würden sonst darüber stehen bleiben
                  const [x0, y0, x1, y1] = r;
                  void pageOp({ op: "redact", page: i, rect: r }, (its) => its.filter((it) => {
                    if (it.page !== i) return true;
                    const b = box(it);
                    return b.x1 < x0 || b.x0 > x1 || b.y1 < y0 || b.y0 > y1;
                  }), false, base);
                }}
              />
            ))}
          </div>
        </main>
        <Toast msg={error} onClose={closeError} />
        {signPad && (
          <SignPad kind={signPad.kind} onCancel={() => setSignPad(undefined)} onSave={(k, b64) => {
            storeSign({ ...loadSign(), [k]: b64 });
            setSignPad(undefined);
            if (b64 && signPad.place) chooseTool(k);
          }} />
        )}
      </div>
    </div>
  );
}
