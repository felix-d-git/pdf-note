// @vitest-environment jsdom
// „Formular aus Text“: Strg+Enter erzeugt, bei Fehler bleiben Text und Dialog, bei Erfolg schließt er.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { FormTextDialog } from "./FormTextDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test("Fehler behält den Text, Erfolg schließt, Esc bricht ab", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const calls: string[] = [];
  let ok = false;
  let closed = 0;
  act(() => root.render(<FormTextDialog error="Zu viele Felder" onClose={() => void closed++}
    onCreate={(t) => (calls.push(t), Promise.resolve(ok))} />));
  const area = host.querySelector("textarea") as HTMLTextAreaElement;
  const key = (k: string, ctrlKey = false) => act(async () => void area.dispatchEvent(new KeyboardEvent("keydown", { key: k, ctrlKey, bubbles: true })));
  expect(document.activeElement).toBe(area);
  await key("Enter", true); // leer: nichts
  expect(calls).toEqual([]);
  act(() => {
    Reflect.set(HTMLTextAreaElement.prototype, "value", "Name: ___", area);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.querySelector("[role=alert]")).toBeNull();
  await key("Enter", true);
  expect(calls).toEqual(["Name: ___"]);
  expect(host.querySelector("[role=alert]")?.textContent).toBe("Zu viele Felder");
  expect(area.value).toBe("Name: ___");
  expect(closed).toBe(0);
  ok = true;
  await key("Enter", true);
  expect(closed).toBe(1);
  await key("Escape");
  expect(closed).toBe(2);
  act(() => root.unmount());
  host.remove();
});
