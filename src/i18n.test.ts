// @vitest-environment jsdom
// #66: Oberflächentexte gehören nach i18n.ts, und die Seite meldet ihre Sprache.
import ts from "typescript";
import { expect, test } from "vitest";
import { STRINGS, T } from "./i18n";
import { describe as binding } from "./settings";

const sources = import.meta.glob<string>(["./*.{ts,tsx}", "!./*.test.*", "!./{i18n,errors,help,tour,keys,math}.{ts,tsx}"], { query: "?raw", import: "default", eager: true });

test("kein String-Literal oder JSX-Text mit Umlaut außerhalb von i18n.ts", () => {
  expect(Object.keys(sources).length).toBeGreaterThan(10);
  const found: string[] = [];
  for (const [file, code] of Object.entries(sources)) {
    const walk = (n: ts.Node) => {
      if ((ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n) || ts.isJsxText(n)) && /[äöüÄÖÜß]/.test(n.text)) {
        found.push(`${file}: ${n.text.trim()}`);
      }
      ts.forEachChild(n, walk);
    };
    walk(ts.createSourceFile(file, code, ts.ScriptTarget.Latest));
  }
  expect(found).toEqual([]);
});

test("lang der Seite folgt der Oberflächensprache", () => {
  expect(document.documentElement.lang).toBe(T === STRINGS.de ? "de" : "en");
});

test("Tastennamen in beiden Sprachen", () => {
  const b = { pointerType: "mouse", buttons: 10 };
  expect(binding(b, true)).toBe("Maus, rechte Taste + Zurück-Taste");
  expect(binding(b, false)).toBe("Mouse, right button + back button");
});
