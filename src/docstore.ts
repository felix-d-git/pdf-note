import { useCallback, useSyncExternalStore } from "react";

/**
 * Dokumentzustand, den mehrere Ansichten derselben PDF teilen (Split View: gleiche PDF in beiden Hälften).
 * Je Dokument-id ein Eintrag; Zoom/Scroll/Werkzeug bleiben je Ansicht in React-State.
 */
interface Entry { state: unknown; subs: Set<() => void> }
const docs = new Map<number, Entry>();

const entry = (id: number, init: () => unknown) => {
  let e = docs.get(id);
  if (!e) docs.set(id, (e = { state: init(), subs: new Set() }));
  return e;
};

function update(id: number, f: (s: unknown) => unknown) {
  const e = docs.get(id);
  if (!e) return;
  e.state = f(e.state);
  e.subs.forEach((cb) => cb());
}

export function useDoc<T>(id: number, init: () => T): [T, (f: (s: T) => T) => void] {
  const sub = useCallback((cb: () => void) => {
    const e = entry(id, init);
    e.subs.add(cb);
    return () => void e.subs.delete(cb);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps -- init nur beim ersten Anlegen
  const state = useSyncExternalStore(sub, () => entry(id, init).state as T);
  const set = useCallback((f: (s: T) => T) => update(id, f as (s: unknown) => unknown), [id]);
  return [state, set];
}

/** Aktueller Stand außerhalb des Renderns (Warteschlange rechnet nie mit dem Closure-Stand); `undefined` = Tab zu */
export const peekDoc = <T>(id: number) => docs.get(id)?.state as T | undefined;

/**
 * Eine Warteschlange je Dokument (beide Split-Ansichten): Seitenoperationen, Feldwerte, Undo/Redo und Speichern laufen
 * nacheinander. `fails` zählt verworfene/gescheiterte Eingaben, `shape` Änderungen an Seitenzahl/-reihenfolge.
 */
export interface Queue { tail: Promise<unknown>; n: number; fails: number; shape: number; travel: number }
export const newQueue = (): Queue => ({ tail: Promise.resolve(), n: 0, fails: 0, shape: 0, travel: 0 });
export function run<T>(q: Queue, task: () => Promise<T>): Promise<T> {
  q.n++;
  const p = q.tail.then(task);
  const done = () => void q.n--;
  q.tail = p.then(done, done);
  return p;
}
export const idle = async (q: Queue) => {
  while (q.n) await q.tail;
};

/** Diese Operationen gelten auch nach anderen Änderungen noch, solange die Seiten dieselben sind */
const BY_PAGE = new Set(["field", "rotate", "rotatePages", "ocr", "blank", "insertFile", "paste", "markdown"]);
/** ändert Seitenzahl/-reihenfolge → Seitennummern wartender Operationen stimmen nicht mehr */
export const reshapes = (op: { op: string; insert?: boolean }) =>
  ["blank", "insertFile", "paste", "deletePages", "move", "formText"].includes(op.op) || (op.op === "markdown" && !!op.insert);
/** Stand beim Auslösen (`base`) gegen Stand beim Ausführen: `true` = Indizes/Koordinaten passen nicht mehr */
export const staleOp = (op: { op: string }, base: { rev: number; shape: number }, now: { rev: number; shape: number }) =>
  now.shape !== base.shape || (!BY_PAGE.has(op.op) && now.rev !== base.rev);

/** Tab geschlossen → Zustand vergessen (die id wird nicht wiederverwendet) */
export const dropDoc = (id: number) => void docs.delete(id);
