export const opts = { files: ["Skript.pdf"], mock: "mock-markdown.js" };

const MD = "# Resonanz\n\n- Eigenfrequenz ω₀\n- Dämpfung\n\n$$\\omega = \\sqrt{D/m}$$";

export default async (page, h) => {
  const { pointer, at, center, caption, key, wait, tick } = h;
  const ptr = pointer(page);
  ptr.pos = [700, 400];
  const must = (ok, msg) => { if (!ok) throw new Error(`markdown: ${msg}`); };

  await caption(page, "Markdown-Seite einfügen: Überschrift, Liste, Formel …");
  await ptr.click(...(await center(page, '[aria-label="Seite einfügen"]')), 700);
  await wait(500);
  const item = page.getByRole("button", { name: "Markdown-Seite" });
  await ptr.move(...(await center(page, item)), 500);
  await item.click();
  const ta = page.locator('textarea[aria-label="Markdown"]');
  await ta.waitFor();
  await key(page, "Control+a", 200);
  for (const ch of MD) { await page.keyboard.type(ch); await tick(ch === "\n" ? 140 : 50); }
  await page.locator('img[alt="Vorschau"]').waitFor();
  await wait(1500);
  must((await ta.inputValue()) === MD, "Quelltext nicht getippt");

  await caption(page, "Esc → gesetzte Seite, Formel als Vektorgrafik in der PDF");
  await key(page, "Escape", 600);
  await page.locator('[data-page="1"] img').waitFor();
  await wait(1800);
  must((await page.evaluate(() => [...window.__demo.docs.values()][0].pages.filter((p) => p.md).length)) === 1, "Markdown-Seite fehlt im Backend");

  await caption(page, "Text der Original-PDF direkt ändern: Absatz anklicken");
  await ptr.click(...(await center(page, '[data-thumb="0"]')), 600);
  await wait(700);
  await key(page, "1", 300);
  await ptr.click(...(await at(page, 0, 300, 169)), 700);
  const edit = page.locator("[data-pedit] textarea");
  await edit.waitFor();
  await wait(500);
  // Zahl markieren (Doppelklick im Absatz) und ersetzen
  await edit.evaluate((el) => { const i = el.value.indexOf("2,0 s"); el.setSelectionRange(i, i + 5); });
  await wait(700);
  for (const ch of "1,6 s") { await page.keyboard.type(ch); await tick(110); }
  await wait(500);
  await key(page, "Escape", 1500);
  await wait(1000);
  must((await page.evaluate(() => window.__demoEdits?.at(-1) ?? "")).includes("T = 1,6 s"), "Absatzänderung nicht im Backend");
  must((await page.locator("[data-pedit]").count()) === 0, "Editor noch offen");
};
