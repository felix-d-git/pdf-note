// Zwischensicherung gegen Absturz (#67): geänderte Dokumente verzögert sichern, nach einem Absturz anbieten.
import { invoke } from "@tauri-apps/api/core";
import { Trash2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { z } from "zod";
import type { Snap } from "./DocView";
import { peekDoc, type Queue } from "./docstore";
import { T } from "./i18n";
import { inkOrder, toData } from "./ink";
import { Dialog, IconBtn } from "./ui";

export const Offer = z.object({
  key: z.string(), path: z.string().nullable(), time: z.number(), state: z.enum(["ok", "changed", "missing", "broken"]),
});
export type Offer = z.infer<typeof Offer>;

/** Sichern so lange nach der letzten Änderung, bei Dauerarbeit spätestens nach `MAX_MS` */
export const IDLE_MS = 3000, MAX_MS = 60_000;

interface Doc { hist: { list: Snap[]; at: number }; saved: Snap; q: Queue }
interface Watch {
  snap?: Snap; changed: number;
  /** älteste noch nicht gesicherte Änderung */
  since?: number;
  /** zuletzt gesicherter Stand (+ Speicherstand: Speichern löscht die Sicherung im Backend) */
  done?: [Snap, Snap];
  busy?: boolean;
}

export function useBackup(ids: () => number[]) {
  const get = useRef(ids);
  useEffect(() => void (get.current = ids));
  useEffect(() => {
    const watch = new Map<number, Watch>();
    const timer = setInterval(() => {
      const now = Date.now();
      for (const id of get.current()) {
        const d = peekDoc<Doc>(id);
        const snap = d?.hist.list[d.hist.at];
        // laufende Operation: Objekte und Seitenstand im Backend passen gerade nicht zusammen
        if (!d || !snap || d.q.n) continue;
        const w = watch.get(id) ?? { changed: now };
        watch.set(id, w);
        if (w.busy) continue;
        if (snap === d.saved) {
          // per Undo zurück auf den gespeicherten Stand: Sicherung ist überholt
          if (w.done && w.done[1] === d.saved) void invoke("recovery_drop", { id }).catch(() => {});
          watch.delete(id);
          continue;
        }
        if (w.done?.[0] === snap && w.done[1] === d.saved) continue;
        if (w.snap !== snap) Object.assign(w, { snap, changed: now, since: w.since ?? now });
        if (now - w.changed < IDLE_MS && now - (w.since ?? now) < MAX_MS) continue;
        w.busy = true;
        // ein Fehlschlag wird bei der nächsten Änderung erneut versucht
        void invoke("recovery_write", { id, items: inkOrder(snap.items).map(toData) })
          .catch((e: unknown) => console.error("Zwischensicherung", e))
          .finally(() => Object.assign(w, { busy: false, done: [snap, d.saved], since: undefined }));
      }
    }, 1000);
    return () => clearInterval(timer);
  }, []);
}

const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** Eine Sicherung je Dialog; Enter stellt wieder her, Esc = später. Beschädigte nur behalten oder verwerfen. */
export function RecoveryDialog({ offer, onRestore, onDiscard, onLater }: { offer: Offer; onRestore: () => void; onDiscard: () => void; onLater: () => void }) {
  const broken = offer.state === "broken";
  return (
    <Dialog title={T.recoveryTitle} ok={broken ? T.later : T.restore} cancel={broken ? undefined : T.later} onOk={broken ? onLater : onRestore} onCancel={onLater}>
      {broken ? <p>{T.recoveryBroken}</p> : (
        <>
          <p title={offer.path ?? ""} className="font-semibold break-all">{fileName(offer.path ?? "")}</p>
          <p>{T.recoveryFrom(new Date(offer.time).toLocaleString())}</p>
          {offer.state !== "ok" && <p role="alert">{offer.state === "missing" ? T.recoveryMissing : T.recoveryChanged}</p>}
        </>
      )}
      <IconBtn icon={Trash2} label={T.discard} text onClick={onDiscard} />
    </Dialog>
  );
}
