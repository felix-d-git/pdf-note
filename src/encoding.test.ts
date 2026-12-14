import { expect, test } from "vitest";

// Quelltext als UTF-8 ohne BOM; doppelt kodierte Umlaute/Zeichen (UTF-8 als Windows-1252 gelesen, z. B. „ä“ → C3+A4) fallen hier auf (#54)
const files = import.meta.glob<string>("./**/*.{ts,tsx,css}", { query: "?raw", import: "default", eager: true });
const MOJIBAKE = /[ÃÂ][\u0080-¿]|â[\u0080-¿Œ-˜–-™]/;

test.each(Object.entries(files))("%s: UTF-8 ohne BOM und ohne Mojibake", (_, text) => {
  expect(text.charCodeAt(0)).not.toBe(0xfeff);
  expect(text).not.toMatch(MOJIBAKE);
});
