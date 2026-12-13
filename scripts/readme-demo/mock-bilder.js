// Backend-Erweiterung für die Szene "bilder": Demo-Vertrag, Zuschnitt (crop_image) und echtes Schwärzen (page_op redact).
(() => {
  const { DOCS, handlers, docs, para, layout, figures } = window.__demo;

  DOCS["Vertrag.pdf"] = [
    (L, F) => {
      L.push({ text: "Mustermann Wohnen GmbH · Musterstraße 12 · 00000 Musterstadt", x: 64, y: 70, size: 10, sans: true, color: "#6b7280" });
      L.push({ text: "Mietvertrag", x: 64, y: 120, size: 24, bold: true });
      para(L, "Zwischen der Mustermann Wohnen GmbH (Vermieter) und Max Mustermann, Beispielweg 1, 12345 Musterstadt (Mieter) wird folgender Vertrag geschlossen.", 148);
      L.push({ text: "Kontoverbindung: IBAN DE00 0000 0000 0000 0000 00", x: 64, y: 192, size: 12, bold: true });
      let y = para(L, "Die Miete beträgt 750 € monatlich und ist bis zum dritten Werktag eines Monats im Voraus zu zahlen. Das Mietverhältnis beginnt am 01.01.2030 und läuft auf unbestimmte Zeit.", 500);
      L.push({ text: "Musterstadt, den 01.12.2029", x: 64, y: y + 40, size: 11 });
      L.push({ text: "Max Mustermann", x: 360, y: y + 40, size: 11 });
      L.push({ text: "– 1 –", x: 284, y: 800, size: 9, color: "#6b7280" });
    },
  ];

  figures.blackbox = (c, f) => { c.fillStyle = "#000"; c.fillRect(f.x, f.y, f.w, f.h); };

  const b64of = async (blob) => {
    const u = new Uint8Array(await blob.arrayBuffer());
    let s = "";
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
    return btoa(s);
  };

  handlers.crop_image = async ({ image, frac: [l, t, r, b] }) => {
    window.__cropped = (window.__cropped ?? 0) + 1;
    const bm = await createImageBitmap(new Blob([Uint8Array.from(atob(image), (c) => c.charCodeAt(0))]));
    const [sx, sy, sw, sh] = [l * bm.width, t * bm.height, (r - l) * bm.width, (b - t) * bm.height];
    const cv = new OffscreenCanvas(Math.max(1, Math.round(sw)), Math.max(1, Math.round(sh)));
    cv.getContext("2d").drawImage(bm, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
    return b64of(await cv.convertToBlob({ type: "image/png" }));
  };

  // Zeichen im Rechteck wirklich entfernen (Text bleibt nicht als unsichtbare Schicht), schwarzer Kasten statt Inhalt
  const pageOp = handlers.page_op;
  let rev = 100;
  handlers.page_op = (a) => {
    const { op } = a.op ?? {};
    if (op !== "redact") return pageOp(a);
    const d = docs.get(a.id);
    const lay = layout(d.path, d.pages[a.op.page]);
    const [x0, y0, x1, y1] = a.op.rect;
    const hit = (b) => b[0] < x1 && b[2] > x0 && b[1] < y1 && b[3] > y0;
    lay.L = lay.L.flatMap((l) => {
      const segs = [];
      [...l.text].forEach((ch, i) => {
        if (hit(l.boxes[i])) return segs.push(null);
        const s = segs.at(-1);
        if (s) { s.text += ch; s.boxes.push(l.boxes[i]); } else segs.push({ ...l, text: ch, x: l.boxes[i][0], boxes: [l.boxes[i]] });
      });
      return segs.filter(Boolean);
    });
    lay.F.push({ kind: "blackbox", x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    window.__redacted = (window.__redacted ?? 0) + 1;
    return { sizes: d.sizes, rev: ++rev, inserted: 0, items: [], warning: null };
  };

  handlers["plugin:dialog|message"] = ({ buttons }) => buttons?.OkCancelCustom?.[0] ?? "Ok";
})();
