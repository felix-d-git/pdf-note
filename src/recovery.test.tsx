// @vitest-environment jsdom
// #67: wann gesichert und wann die Sicherung verworfen wird.
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { dropDoc, newQueue, useDoc } from "./docstore";
import { IDLE_MS, MAX_MS, useBackup } from "./recovery";

const calls = vi.hoisted(() => [] as string[]);
vi.mock("@tauri-apps/api/core", () => ({ invoke: async (cmd: string) => void calls.push(cmd) }));

const snap = () => ({ items: [], rev: 0, sizes: [] });
let set: (f: (d: ReturnType<typeof init>) => ReturnType<typeof init>) => void;
const init = () => {
  const s = snap();
  return { hist: { list: [s], at: 0 }, saved: s, q: newQueue() };
};
function Probe() {
  const [, s] = useDoc(7, init);
  useEffect(() => void (set = s));
  useBackup(() => [7]);
  return null;
}
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const edit = () => act(() => set((d) => ({ ...d, hist: { list: [...d.hist.list, snap()], at: d.hist.list.length } })));

afterEach(() => {
  vi.useRealTimers();
  dropDoc(7);
});

test("nur Geändertes, verzögert, bei Dauerarbeit spätestens nach 60 s; Undo auf den gespeicherten Stand verwirft", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe />));
  await wait(MAX_MS);
  expect(calls).toEqual([]);
  edit();
  await wait(IDLE_MS - 1000);
  expect(calls).toEqual([]);
  await wait(3000);
  await wait(MAX_MS);
  expect(calls).toEqual(["recovery_write"]);
  calls.length = 0;
  for (let t = 0; t < MAX_MS + 2000; t += 2000) {
    edit();
    await wait(2000);
  }
  expect(calls).toEqual(["recovery_write"]);
  calls.length = 0;
  act(() => set((d) => ({ ...d, hist: { ...d.hist, at: 0 } })));
  await wait(2000);
  expect(calls).toEqual(["recovery_drop"]);
  act(() => root.unmount());
});
