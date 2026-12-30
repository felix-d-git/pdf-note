import { Check, X, type LucideIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ComponentType, type InputHTMLAttributes, type ReactNode, type RefObject } from "react";
import { T, tip } from "./i18n";

export const BTN = "inline-flex items-center gap-1.5 rounded-xs p-1.5 text-sm text-ink-2 hover:bg-raised hover:text-ink disabled:opacity-40";
export const on = (b: boolean) => (b ? " bg-accent-soft text-ink" : "");

/** Meldung unten rechts im nächsten positionierten Rahmen: ✕ schließt, nach 6 s von selbst weg. `onClose` stabil halten. */
export function Toast({ msg, onClose, className = "absolute" }: { msg?: string; onClose: () => void; className?: string }) {
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(onClose, 6000);
    return () => clearTimeout(t);
  }, [msg, onClose]);
  if (!msg) return null;
  return (
    <div role="status" className={`${className} right-3 bottom-3 z-20 flex max-w-sm items-start gap-1 rounded-sm border border-line bg-raised py-1 pr-1 pl-3 text-sm text-ink-2 shadow-raised`}>
      <span className="py-0.5">{msg}</span>
      <IconBtn icon={X} label={T.close} className="shrink-0 rounded-xs p-1 hover:bg-sunken hover:text-ink" onClick={onClose} />
    </div>
  );
}

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon | ComponentType<{ size?: number; "aria-hidden"?: boolean }>; label: string; keys?: string; text?: boolean };

/** Symbol-Knopf: Tooltip „Name (Taste)", aria-label = Name; `text` zeigt den Namen zusätzlich (Menüs, Dialoge). */
export function IconBtn({ icon: I, label, keys, text, className = BTN, children, ...p }: Props) {
  return (
    <button type="button" title={tip(label, keys)} aria-label={label} className={className} {...p}>
      <I size={16} aria-hidden />
      {text && label}
      {children}
    </button>
  );
}

/** offene Popover in Öffnungsreihenfolge: Esc schließt nur das innerste */
const escStack: (() => void)[] = [];
function onEscape(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  // Fenster-Capture: die Werkzeug-Kürzel dahinter sehen diese Taste nicht
  e.preventDefault();
  e.stopPropagation();
  escStack[escStack.length - 1]?.();
}

/** Esc schließt das offene Popover, der Fokus geht zurück zum Auslöser (= fokussiert beim Öffnen). */
export function useEscape(open: boolean, close: () => void) {
  const cb = useRef(close);
  useEffect(() => void (cb.current = close));
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement;
    const h = () => {
      cb.current();
      if (back instanceof HTMLElement && back.isConnected) back.focus();
    };
    escStack.push(h);
    addEventListener("keydown", onEscape, true);
    return () => {
      escStack.splice(escStack.indexOf(h), 1);
      if (!escStack.length) removeEventListener("keydown", onEscape, true);
    };
  }, [open]);
}

/** Zahlenfeld: frei tippen; bei Enter, Fokusverlust und Schließen auf [min, max] begrenzt übernehmen, Esc = alter Wert. */
export function NumField({ value, min, max, onCommit, ...p }: Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "min" | "max"> & { value: number; min: number; max: number; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState<string>();
  const commit = () => {
    if (draft === undefined) return;
    setDraft(undefined);
    const n = Number(draft);
    if (draft.trim() && Number.isFinite(n)) onCommit(Math.min(max, Math.max(min, Math.round(n))));
  };
  // Klick daneben nimmt dem Feld den Fokus nicht (useOutside), erst das Abbauen übernimmt dann
  const cb = useRef(commit);
  useEffect(() => void (cb.current = commit));
  useEffect(() => () => cb.current(), []);
  // nur mit offener Eingabe: liegt dann über dem Popover, das erst beim nächsten Esc schließt
  useEscape(draft !== undefined, () => setDraft(undefined));
  return (
    <input {...p} type="number" min={min} max={max} value={draft ?? value} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()} />
  );
}

/** Popover im Fenster halten: seitlich hineinschieben; ist es höher als der Platz darunter, begrenzen und scrollen. */
export function useFit(ref: RefObject<HTMLElement | null>, open: unknown) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (open === undefined || open === false || !el) return;
    const fit = () => {
      Object.assign(el.style, { marginLeft: "", maxHeight: "", overflowY: "" });
      const r = el.getBoundingClientRect();
      const { clientWidth: w, clientHeight: h } = document.documentElement;
      const dx = Math.max(8 - r.left, Math.min(0, w - 8 - r.right));
      if (dx) el.style.marginLeft = `${dx}px`;
      // nur dann scrollen: sonst würde ein Unter-Popover (Farbfeld) abgeschnitten
      const room = Math.max(96, h - r.top - 8);
      if (r.height > room) Object.assign(el.style, { maxHeight: `${room}px`, overflowY: "auto" });
    };
    fit();
    addEventListener("resize", fit);
    return () => removeEventListener("resize", fit);
  }, [ref, open]);
}

/**
 * Offenes Popover: ein Tipp außerhalb von `inside` schließt es nur – der Tipp (samt folgendem Klick)
 * erreicht nichts darunter, auch nicht den Auslöser; erneuter Tipp auf den Auslöser schließt also.
 * Esc schließt ebenfalls (`useEscape`).
 */
export function useOutside(open: boolean, inside: (t: Element) => boolean, close: () => void) {
  const cb = useRef({ inside, close });
  useEffect(() => void (cb.current = { inside, close }));
  useEscape(open, close);
  useEffect(() => {
    if (!open) return;
    const swallow = (e: Event) => {
      e.stopPropagation();
      e.preventDefault();
    };
    const down = (e: PointerEvent) => {
      if (e.target instanceof Element && cb.current.inside(e.target)) return;
      swallow(e);
      cb.current.close();
      addEventListener("click", swallow, { capture: true, once: true });
      // kein Klick gefolgt (gezogen/abgebrochen): Sperre nach dem Loslassen lösen
      const release = () => {
        removeEventListener("pointerup", release, true);
        removeEventListener("pointercancel", release, true);
        setTimeout(() => removeEventListener("click", swallow, true));
      };
      addEventListener("pointerup", release, true);
      addEventListener("pointercancel", release, true);
    };
    addEventListener("pointerdown", down, true);
    return () => removeEventListener("pointerdown", down, true);
  }, [open]);
}

/** Aufklappmenü hinter einem Symbol; Klick auf einen Eintrag mit `data-close` schließt es. */
export function Menu({ icon: I, label, keys, text, panel = "min-w-44 p-1", children }: { icon: LucideIcon; label: string; keys?: string; text?: string; panel?: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  useOutside(open, (t) => !!ref.current?.contains(t), () => ref.current?.removeAttribute("open"));
  const pop = useRef<HTMLDivElement>(null);
  useFit(pop, open);
  return (
    <details
      ref={ref}
      className="relative"
      onToggle={(e) => setOpen(e.currentTarget.open)}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest("[data-close]")) return;
        // Fokus auf den Auslöser, damit ein folgender Dialog dorthin zurückkehrt (nicht, wenn der Eintrag ihn woanders hingesetzt hat)
        if (pop.current?.contains(document.activeElement)) ref.current?.querySelector("summary")?.focus();
        ref.current?.removeAttribute("open");
      }}
    >
      <summary className={BTN + " list-none cursor-pointer"} title={tip(label, keys)} aria-label={label}>
        <I size={16} aria-hidden />
        {text}
      </summary>
      <div ref={pop} className={`absolute left-0 top-full z-20 mt-1 flex flex-col gap-1 rounded-xs border border-line bg-surface text-sm shadow-lg ${panel}`}>
        {children}
      </div>
    </details>
  );
}

export const MenuItem = (p: Omit<Props, "text">) => <IconBtn data-close text className={BTN + " w-full whitespace-nowrap px-2 text-left [&>svg]:shrink-0"} {...p} />;

/** Passwort wie im Backend: 1–127 Byte (MuPDF-Grenze), kein Nullzeichen; `repeat` = zweite Eingabe. */
export const pwProblem = (pw: string, repeat = pw) =>
  !pw || pw.includes("\0") || new TextEncoder().encode(pw).length > 127 ? T.pwRule : pw !== repeat ? T.pwMismatch : undefined;

/** Fokus beim Schließen zurück zum Auslöser (nach Esc stünde er sonst auf BODY) */
export function useReturnFocus(ref: React.RefObject<HTMLElement | null>) {
  // Auslöser vor dem ersten Rendern merken (autoFocus im Inhalt kommt vor den Effekten)
  const [back] = useState(() => document.activeElement);
  useEffect(() => {
    const el = ref.current;
    return () =>
      queueMicrotask(() => {
        if (!el?.isConnected && back instanceof HTMLElement && back.isConnected && document.activeElement === document.body) back.focus();
      });
  }, [ref, back]);
}

/** Modaler Dialog: Enter = `onOk`, Esc = `onCancel`; Tasten erreichen die Fenster-Kürzel nicht (kein Strg+W darunter). */
export function Dialog({ title, ok, onOk, onCancel, children, wide, cancel = T.cancel, okKeys = "Enter" }: { title: string; ok: string; onOk: () => void; onCancel: () => void; children: ReactNode; wide?: boolean; cancel?: string; okKeys?: string }) {
  const ref = useRef<HTMLFormElement>(null);
  useReturnFocus(ref);
  // Fokus in den Dialog, sonst wirken Esc/Enter nicht und Tasten landen bei den Fenster-Kürzeln
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();
  }, []);
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30">
      <form
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal
        aria-label={title}
        className={`flex ${wide ? "w-[37rem]" : "w-80"} flex-col gap-2 rounded-xs border border-line bg-surface p-3 text-sm text-ink shadow-raised outline-none`}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") onCancel();
        }}
        onSubmit={(e) => {
          e.preventDefault();
          onOk();
        }}
      >
        <div className="font-semibold">{title}</div>
        {children}
        <div className="flex justify-end gap-2">
          <IconBtn icon={X} label={cancel} keys="Esc" text onClick={onCancel} />
          <IconBtn type="submit" icon={Check} label={ok} keys={okKeys} text className={BTN + on(true)} />
        </div>
      </form>
    </div>
  );
}

export const FIELD = "rounded-xs border border-line bg-sunken px-2 py-1 text-ink";

/** Kleinste Greiffläche eines Griffs (px) */
export const HIT_PX = 24;

/**
 * Unsichtbare Trefferfläche über einem sichtbaren Griff (Kantenlänge `size`, `border` px Rand). `side` = Richtung(en) nach außen
 * ("n", "se" …): dorthin wächst die Fläche, nach innen nie über den sichtbaren Griff hinaus – kleine Objekte bleiben greifbar.
 */
export function Hit({ side, size, border = 1 }: { side: string; size: number; border?: number }) {
  // Abstände zählen ab dem Innenrand, daher `border` dazu
  const out = -(HIT_PX - size + border), mid = -((HIT_PX - size) / 2 + border), flush = -border;
  const axis = (a: string, b: string) => (side.includes(a) ? [out, flush] : side.includes(b) ? [flush, out] : [mid, mid]);
  const [top, bottom] = axis("n", "s"), [left, right] = axis("w", "e");
  return <span data-hit className="absolute" style={{ top, bottom, left, right }} />;
}
