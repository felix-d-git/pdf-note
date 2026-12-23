// @vitest-environment jsdom
// Popover/Menü/Dialog: Esc schließt nur das innerste, Fokus zurück zum Auslöser (#97); Menü bleibt im Fenster (#98)
import { Plus } from "lucide-react";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { Dialog, Menu, useEscape, useOutside } from "./ui";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mount = (el: React.ReactElement) => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  act(() => root.render(el));
  return { $: (s: string) => host.querySelector(s) as HTMLElement, unmount: () => act(() => root.unmount()) };
};
const click = (el: HTMLElement) => act(() => (el.focus(), el.click()));
const esc = () => act(() => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));

function Pop() {
  const [open, setOpen] = useState(false);
  const [sub, setSub] = useState(false);
  useOutside(open, () => true, () => setOpen(false));
  useEscape(sub, () => setSub(false));
  return (
    <>
      <button id="trigger" onClick={() => setOpen(true)} />
      {open && <div id="pop"><button id="more" onClick={() => setSub(true)} />{sub && <input id="sub" />}</div>}
    </>
  );
}

test("Esc: innerstes zuerst, Fokus zurück, Werkzeug-Kürzel dahinter sieht nichts", () => {
  let behind = 0;
  const spy = () => behind++;
  addEventListener("keydown", spy);
  const { $, unmount } = mount(<Pop />);
  click($("#trigger"));
  click($("#more"));
  act(() => $("#sub").focus());
  esc();
  expect($("#sub")).toBeNull();
  expect(document.activeElement).toBe($("#more"));
  esc();
  expect($("#pop")).toBeNull();
  expect(document.activeElement).toBe($("#trigger"));
  expect(behind).toBe(0);
  esc();
  expect(behind).toBe(1);
  removeEventListener("keydown", spy);
  unmount();
});

function Dlg() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button id="trigger" onClick={() => setOpen(true)} />
      {open && <Dialog title="t" ok="OK" onOk={() => {}} onCancel={() => setOpen(false)}><input autoFocus /></Dialog>}
    </>
  );
}

test("Dialog: Esc gibt den Fokus an den Auslöser zurück", async () => {
  const { $, unmount } = mount(<Dlg />);
  click($("#trigger"));
  esc();
  await act(async () => {});
  expect($("[role=dialog]")).toBeNull();
  expect(document.activeElement).toBe($("#trigger"));
  unmount();
});

test("Menü wird ins Fenster geschoben und in der Höhe begrenzt", async () => {
  const { $, unmount } = mount(<Menu icon={Plus} label="m"><button /></Menu>);
  Object.defineProperties(document.documentElement, { clientWidth: { value: 800, configurable: true }, clientHeight: { value: 300, configurable: true } });
  const panel = $("details > div");
  panel.getBoundingClientRect = () => ({ left: 700, right: 900, top: 40, height: 500 }) as DOMRect;
  await act(async () => {
    ($("details") as HTMLDetailsElement).open = true;
    $("details").dispatchEvent(new Event("toggle"));
  });
  expect(panel.style.marginLeft).toBe("-108px");
  expect(panel.style.maxHeight).toBe("252px");
  expect(panel.style.overflowY).toBe("auto");
  unmount();
});
