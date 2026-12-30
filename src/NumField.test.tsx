// @vitest-environment jsdom
// Zahlenfelder (#90): frei tippen, erst bei Enter/Fokusverlust/Schließen begrenzen; Esc = alter Wert, dann Popover zu.
import { act, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { NumField, useOutside } from "./ui";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const saved = { v: 1024 };
function Pop() {
  const [open, setOpen] = useState(true);
  const [v, setV] = useState(1024);
  useEffect(() => void (saved.v = v));
  useOutside(open, (t) => !!t.closest("#pop"), () => setOpen(false));
  return <>{open && <div id="pop"><NumField min={128} max={8192} value={v} onCommit={setV} /></div>}<div id="out" /></>;
}

const host = document.body.appendChild(document.createElement("div"));
const input = () => host.querySelector("input");
const type = (s: string) => act(() => {
  const el = input() as HTMLInputElement;
  el.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, s);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const key = (k: string) => act(() => void (input() ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })));

test("Zahlenfeld", () => {
  act(() => createRoot(host).render(<Pop />));
  type("5");
  expect(input()?.value).toBe("5");
  type("512");
  key("Enter");
  expect(saved.v).toBe(512);
  type("5");
  act(() => input()?.blur());
  expect(saved.v).toBe(128);
  type("999");
  key("Escape");
  expect(input()?.value).toBe("128");
  expect(saved.v).toBe(128);
  type("2048");
  act(() => void host.querySelector("#out")?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
  expect(input()).toBeNull();
  expect(saved.v).toBe(2048);
});
