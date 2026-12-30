import { afterEach, describe, expect, it, vi } from "vitest";
import { codes, errText } from "./errors";

const rust = import.meta.glob("../src-tauri/src/*.rs", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

afterEach(() => vi.unstubAllGlobals());

describe("errText", () => {
  it("kennt jede Kennung aus den Rust-Quellen", () => {
    const used = Object.values(rust).flatMap((s) => [...s.matchAll(/(?<!env!\()"([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)(?=[":])/g)].map((m) => m[1] ?? ""));
    expect(used.length).toBeGreaterThan(50);
    expect(used.filter((c) => !codes.includes(c))).toEqual([]);
  });

  it("übersetzt nach Sprache, setzt das Detail ein und reicht Unbekanntes durch", () => {
    vi.stubGlobal("navigator", { language: "de-DE" });
    expect(errText("UNGUELTIGE_SEITE")).toBe("Ungültige Seite");
    expect(errText("UNGUELTIGES_OBJEKT: 3")).toBe("Ungültiges Objekt auf Seite 3");
    expect(errText("OCR_ERKANNT: 2\nOCR_LEER: 1")).toBe("Text auf 2 Seite(n) erkannt; Auf 1 Seite(n) ohne Text nichts erkannt");
    vi.stubGlobal("navigator", { language: "en-US" });
    expect(errText("BILD_NICHT_LESBAR: x: y")).toBe("Image cannot be read: x: y");
    expect(errText("invalid argument: STAMP_OHNE_AUSSEHEN")).toBe("Stamp has no appearance");
    for (const s of ["Zugriff verweigert (os error 5)", "NICHT_DA", "toString", "Error: x"]) expect(errText(s)).toBe(s);
  });
});
