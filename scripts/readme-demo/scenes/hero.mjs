// Hero: Kerndurchlauf (schreiben, Pfeil, Marker, Form, neue Seite, Strg+S) in ~18 s
export default async (page, h) => {
  const { at, write, smooth, wobblyEllipse, center, caption, key, wait, tick } = h;
  const ptr = h.pointer(page);
  ptr.pos = [700, 400];
  const must = (ok, msg) => { if (!ok) throw new Error("hero: " + msg); };

  await caption(page, "PDF öffnen und direkt hineinschreiben");
  await wait(700);
  await key(page, "q");
  await write(ptr, "wichtig!", ...(await at(page, 0, 402, 146)), 15);
  const [ax, ay] = await at(page, 0, 396, 136), [bx, by] = await at(page, 0, 364, 140);
  await ptr.stroke(smooth([[ax, ay], [(ax + bx) / 2, ay + 5], [bx, by]]), { speed: 500 });
  await ptr.stroke([[bx + 8, by - 8], [bx, by], [bx + 10, by + 6]], { speed: 400 });
  await wait(400);

  await caption(page, "Textmarker rastet auf der Zeile ein");
  await key(page, "Shift+q", 150);
  const [m0x, m0y] = await at(page, 0, 64, 357), [m1x] = await at(page, 0, 527, 357);
  await ptr.stroke([[m0x, m0y + 2], [(m0x + m1x) / 2, m0y - 1], [m1x, m0y + 3]], { speed: 1100 });
  await wait(500);

  await caption(page, "Stift kurz ruhen lassen: saubere Form");
  await key(page, "w", 150);
  const [cx, cy] = await at(page, 0, 272, 321);
  await ptr.stroke(smooth(wobblyEllipse(cx, cy, 72, 32)), { speed: 800, hold: 800 });
  await wait(500);

  const before = await page.locator("[data-thumb]").count();
  await caption(page, "Neue karierte Seite einfügen und darauf schreiben");
  await ptr.click(...(await center(page, '[aria-label="Seite einfügen"]')), 500);
  await wait(300);
  const item = page.getByRole("button", { name: "Kariert" });
  await ptr.move(...(await center(page, item)), 350);
  await item.click();
  await wait(700);
  const after = await page.locator("[data-thumb]").count();
  must(after === before + 1, `Seitenanzahl ${before} -> ${after}`);
  await ptr.click(...(await center(page, '[data-thumb="1"]')), 450);
  await wait(500);
  await key(page, "a", 100);
  await ptr.click(...(await at(page, 1, 70, 90)), 350);
  const txt = "Lösung: D = 50 N/m";
  for (const ch of txt) { await page.keyboard.type(ch); await tick(45); }
  const typed = await page.evaluate((t) => document.body.innerText.includes(t) || [...document.querySelectorAll("textarea,input,[contenteditable]")].some((e) => (e.value ?? e.textContent ?? "").includes(t)), txt);
  must(typed, "getippter Text nicht im DOM");
  await key(page, "Escape", 200);
  await write(ptr, "ok ✓", ...(await at(page, 1, 90, 150)), 16);
  await wait(500);

  await caption(page, "Strg+S: alles steht in der PDF selbst, keine Zusatzdateien");
  await key(page, "Control+s", 2000);
};
export const opts = { files: ["Mechanik.pdf"] };
