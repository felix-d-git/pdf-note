// WCAG 2.2 AA: gedämpfte Texte (ink-2, ink-3) mind. 4,5:1 auf allen Flächen, hell und dunkel (#95)
// @ts-expect-error ohne @types/node (nur in diesem Test)
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const css = (readFileSync as (p: string, enc: string) => string)("src/index.css", "utf8");
const lum = (hex: string) =>
  [1, 3, 5].reduce((sum, at, i) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return sum + ([0.2126, 0.7152, 0.0722][i] ?? 0) * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0);

test.each([":root {", ':root[data-theme="light"] {'])("Kontrast %s", (sel) => {
  const block = css.slice(css.indexOf(sel), css.indexOf("}", css.indexOf(sel)));
  const token = (n: string) => {
    const hex = new RegExp(`--${n}: (#[0-9A-Fa-f]{6})`).exec(block)?.[1];
    if (!hex) throw new Error(`Token --${n} fehlt`);
    return lum(hex);
  };
  for (const ink of ["ink", "ink-2", "ink-3"])
    for (const bg of ["bg", "surface", "sunken", "raised"]) {
      const [lo, hi] = [token(ink), token(bg)].sort((a, b) => a - b) as [number, number];
      expect((hi + 0.05) / (lo + 0.05), `${ink} auf ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
});
