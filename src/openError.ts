import { z } from "zod";
import { errText } from "./errors";
import { T } from "./i18n";

/** Windows „Zugriff verweigert“ (Schreibschutz, fehlende Rechte) */
export const accessDenied = (e: unknown) => /\(os error 5\)/.test(String(e));

/** Öffnen-Fehler → verständliche Meldung. Rust liefert Windows-Texte in Systemsprache, verlässlich ist nur die Nummer. */
export function openError(file: string, e: unknown): string {
  const s = String(e);
  // Zod = Antwort unbrauchbar (z. B. keine Seite); dessen JSON nie anzeigen
  if (e instanceof z.ZodError || /mupdf/i.test(s)) return T.openBroken(file);
  if (/\(os error [23]\)/.test(s)) return T.openNotFound(file);
  if (accessDenied(s)) return T.openDenied(file);
  return T.openFailed(file, errText(e));
}
