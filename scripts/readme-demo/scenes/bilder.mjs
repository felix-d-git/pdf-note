// Bilder: einfügen, zuschneiden, drehen; Schwärzen entfernt den Inhalt echt (Mock: Zeichen verschwinden aus den Textzeilen)
export const opts = { files: ["Vertrag.pdf"], mock: "mock-bilder.js" };

const ok = (c, m) => { if (!c) throw new Error(`bilder: ${m}`); };

export default async (page, h) => {
  const { pointer, at, caption, wait, tick, center } = h;
  const ptr = pointer(page);
  ptr.pos = [900, 500];
  const handles = () => page.$$eval("[data-handle]", (els) => Object.fromEntries(els.map((e) => { const r = e.getBoundingClientRect(); return [e.dataset.handle, [r.x + r.width / 2, r.y + r.height / 2]]; })));

  // 1. Einfügen: selbst gezeichnetes Testbild als Strg+V aus der Zwischenablage (synthetisches paste-Ereignis mit Bilddatei)
  await caption(page, "Bild einfügen: Strg+V, Ziehen aus dem Explorer oder Taste I");
  await wait(1200);
  await page.evaluate(async () => {
    const cv = new OffscreenCanvas(300, 150), c = cv.getContext("2d");
    const g = c.createLinearGradient(0, 0, 0, 150);
    g.addColorStop(0, "#7dd3fc"); g.addColorStop(1, "#e0f2fe");
    c.fillStyle = g; c.fillRect(0, 0, 300, 150);
    c.fillStyle = "#facc15"; c.beginPath(); c.arc(240, 38, 22, 0, 7); c.fill();
    c.fillStyle = "#4ade80"; c.beginPath(); c.moveTo(0, 150); c.lineTo(90, 60); c.lineTo(170, 150); c.fill();
    c.fillStyle = "#16a34a"; c.beginPath(); c.moveTo(110, 150); c.lineTo(200, 80); c.lineTo(300, 150); c.fill();
    c.fillStyle = "#b45309"; c.fillRect(30, 118, 30, 22); c.fillStyle = "#ef4444"; c.beginPath(); c.moveTo(26, 118); c.lineTo(45, 100); c.lineTo(64, 118); c.fill();
    const dt = new DataTransfer();
    dt.items.add(new File([await cv.convertToBlob({ type: "image/png" })], "foto.png", { type: "image/png" }));
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await page.waitForSelector('[data-handle="nw"]', { timeout: 5000 }).catch(() => { throw new Error("bilder: Bild nicht eingefügt (kein Auswahlrahmen)"); });
  await wait(1200);
  let hs = await handles();
  const w0 = hs.ne[0] - hs.nw[0];
  ok(hs.rot && w0 > 100, `Bildbreite ${w0}`);
  const [, ibanY] = await at(page, 0, 0, 192 + 4); // Unterkante der IBAN-Zeile
  ok(hs.nw[1] > ibanY + 10, `Bild überdeckt IBAN-Zeile (Oberkante ${hs.nw[1]}, IBAN ${ibanY})`);

  // 2. Zuschneiden: Doppelklick aufs Bild, Ränder ziehen
  await caption(page, "Doppelklick aufs Bild: zuschneiden");
  const mid = [(hs.nw[0] + hs.se[0]) / 2, (hs.nw[1] + hs.se[1]) / 2];
  await ptr.move(...mid, 700);
  await page.mouse.dblclick(...mid);
  await tick(80);
  await page.waitForSelector("[data-crop]", { timeout: 3000 }).catch(async () => {
    await page.locator('button[aria-label="Zuschneiden"]').click(); // Rückfall: Mini-Leiste
    await page.waitForSelector("[data-crop]", { timeout: 3000 });
  });
  await wait(700);
  for (const [k, dx, dy] of [["e", -70, 0], ["w", 40, 0], ["s", 0, -22]]) {
    const [x, y] = await center(page, `[data-crop="${k}"]`);
    await ptr.drag([[x, y], [x + dx, y + dy]], 600);
    await wait(250);
  }
  await ptr.click(...(await center(page, 'button[aria-label="Zuschneiden"]')), 500);
  await wait(900);
  ok((await page.evaluate(() => window.__cropped)) === 1, "crop_image nicht aufgerufen");
  ok((await page.locator("[data-crop]").count()) === 0, "Zuschnitt-Modus noch offen");
  hs = await handles();
  const w1 = hs.ne[0] - hs.nw[0];
  ok(w1 < w0 - 60, `Bild nicht schmaler (${w0} -> ${w1})`);

  // 3. Drehen: Drehgriff im Bogen ziehen
  await caption(page, "Drehgriff ziehen: Bild frei drehen");
  const c = [(hs.nw[0] + hs.se[0]) / 2, (hs.nw[1] + hs.se[1]) / 2], p = hs.rot;
  const arc = [0, 5, 10, 15].map((deg) => {
    const a = (deg * Math.PI) / 180, vx = p[0] - c[0], vy = p[1] - c[1];
    return [c[0] + vx * Math.cos(a) - vy * Math.sin(a), c[1] + vx * Math.sin(a) + vy * Math.cos(a)];
  });
  await ptr.drag(arc, 900);
  await wait(900);
  const hr = await handles();
  ok(Math.hypot(hr.rot[0] - p[0], hr.rot[1] - p[1]) > 8, "Drehgriff unverändert, Bild nicht gedreht");

  // 4. Schwärzen: Rechteck über die IBAN, Rückfrage bestätigt (Mock), danach ist der Text aus der PDF verschwunden
  await caption(page, "Schwärzen entfernt den Inhalt echt aus der PDF");
  await page.keyboard.press("Escape");
  await wait(500);
  await ptr.click(...(await center(page, page.locator('summary[aria-label="Einfügen"]'))), 600);
  await wait(400);
  await ptr.click(...(await center(page, page.getByText("Schwärzen", { exact: true }).first())), 500);
  await wait(500);
  const num = await page.evaluate(() => {
    const l = window.__demo.layout("C:\\Uni\\Vertrag.pdf", 0).L.find((l) => l.text.includes("DE00"));
    const i = l.text.indexOf("DE00");
    return { x0: l.boxes[i][0], x1: l.boxes.at(-1)[2], y0: l.boxes[i][1], y1: l.boxes[i][3] };
  });
  const [ax, ay] = await at(page, 0, num.x0 - 3, num.y0 - 3), [bx, by] = await at(page, 0, num.x1 + 3, num.y1 + 3);
  await ptr.drag([[ax, ay], [bx, by]], 900);
  await wait(1800);
  const left = await page.evaluate(() => window.__demo.layout("C:\\Uni\\Vertrag.pdf", 0).L.map((l) => l.text).join("|"));
  ok((await page.evaluate(() => window.__redacted)) === 1, "page_op redact nicht aufgerufen");
  ok(!left.includes("DE00") && left.includes("IBAN"), `Text nach Schwärzen: ${left}`);
  await wait(1500);
};
