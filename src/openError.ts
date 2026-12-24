import { z } from "zod";
import { T } from "./i18n";

/** Öffnen-Fehler → verständliche Meldung. Rust liefert Windows-Texte in Systemsprache, verlässlich ist nur die Nummer. */
export function openError(file: string, e: unknown): string {
  const s = String(e);
  // Zod = Antwort unbrauchbar (z. B. keine Seite); dessen JSON nie anzeigen
  if (e instanceof z.ZodError || /mupdf/i.test(s)) return T.openBroken(file);
  if (/\(os error [23]\)/.test(s)) return T.openNotFound(file);
  if (/\(os error 5\)/.test(s)) return T.openDenied(file);
  return T.openFailed(file, s);
}
