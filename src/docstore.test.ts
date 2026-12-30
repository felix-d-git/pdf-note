// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { dropDoc, idle, newQueue, run, staleOp, useDoc } from "./docstore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test("zwei Ansichten derselben PDF teilen den Zustand, Schließen vergisst ihn", () => {
  let inc: (f: (n: number) => number) => void = () => {};
  const View = ({ k }: { k: string }) => {
    const [n, set] = useDoc(7, () => 1);
    if (k === "a") inc = set;
    return createElement("i", { id: k }, n);
  };
  const el = document.createElement("div");
  const root = createRoot(el);
  act(() => root.render([createElement(View, { k: "a", key: "a" }), createElement(View, { k: "b", key: "b" })]));
  expect(el.textContent).toBe("11");
  act(() => inc((n) => n + 1));
  expect(el.textContent).toBe("22");
  act(() => root.unmount());
  dropDoc(7);
  act(() => createRoot(el).render(createElement(View, { k: "b" })));
  expect(el.textContent).toBe("1");
});

test("Warteschlange läuft nacheinander; veraltete Operationen werden erkannt", async () => {
  const q = newQueue();
  const log: string[] = [];
  let go: () => void = () => {};
  const a = run(q, () => new Promise<void>((r) => (go = r)).then(() => void log.push("a")));
  const b = run(q, () => Promise.reject(new Error("x")));
  const c = run(q, () => Promise.resolve(log.push("c")));
  await Promise.resolve();
  expect(log).toEqual([]);
  go();
  await a;
  await expect(b).rejects.toThrow("x");
  await c;
  await idle(q);
  expect([log, q.n]).toEqual([["a", "c"], 0]);

  const base = { rev: 1, shape: 0 };
  expect(staleOp({ op: "rotate" }, base, { rev: 2, shape: 0 })).toBe(false); // Seitennummern gleich
  expect(staleOp({ op: "redact" }, base, { rev: 2, shape: 0 })).toBe(true); // Koordinaten
  expect(staleOp({ op: "rotate" }, base, { rev: 2, shape: 1 })).toBe(true); // Seiten verschoben
});
