/** Fehler aus dem Backend in der Oberflächensprache (#66); Unbekanntes unverändert */
export function errText(e: unknown): string {
  return String(e);
}
