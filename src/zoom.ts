/** Zoom-Faktor je Wheel-Ereignis: proportional zu deltaY (Touchpad-Pinch = viele kleine Ereignisse, Mausrad-Raste ≈ ±16 %). */
const K = 0.01, MAX_DELTA = 15;
const LINE_PX = 16;

export function wheelFactor(deltaY: number, deltaMode = 0): number {
  const d = deltaMode === 1 ? deltaY * LINE_PX : deltaY;
  return Math.exp(-Math.max(-MAX_DELTA, Math.min(MAX_DELTA, d)) * K);
}

/**
 * Scroll-Korrektur (eine Achse) nach dem Zoomen: Seite liegt jetzt bei `pageAt` (Bildschirm-px), der gemerkte Seitenpunkt `u`
 * (CSS-px bei Zoom 1) soll wieder unter dem Zeiger `p` stehen. Über die Seite statt über den Container gerechnet,
 * weil Seitenabstände und Rand nicht mitskalieren.
 */
export const anchorShift = (pageAt: number, u: number, zoom: number, p: number) => pageAt + u * zoom - p;

/** Zoomgrenzen der App */
export const clampZoom = (z: number) => Math.min(6, Math.max(0.2, z));

/** Rand um die Seiten (p-6 links+rechts bzw. oben+unten) */
const PAD = 48;
/** „Seitenbreite" bzw. mit `whole` „Ganze Seite": sichtbarer Bereich in CSS-px, Seite in pt */
export const fitZoom = ([vw, vh]: [number, number], [pw, ph]: [number, number], whole = false) =>
  clampZoom(Math.min((vw - PAD) / pw, whole ? (vh - PAD) / ph : Infinity));

/** Eingabe „150", „150 %", „87,5%" → Zoom-Faktor in den App-Grenzen; alles andere `null` (verwerfen) */
export function parseZoom(s: string): number | null {
  const n = Number(/^\s*(\d+(?:[.,]\d+)?)\s*%?\s*$/.exec(s)?.[1]?.replace(",", "."));
  return n > 0 ? clampZoom(n / 100) : null;
}
