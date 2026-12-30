/**
 * Drucken (#108): die vom Backend gerenderten Seiten liegen als Bilder in einem Druck-Container neben der App
 * (`index.css` zeigt beim Drucken nur ihn); der Druckdialog von WebView2 wählt Drucker, Bereich und Kopien.
 */
let busy = false;
let clear = () => {};

/**
 * `prepare` liefert die Seitengrößen in pt, `page` das PNG einer Seite; `null` = abgebrochen (Tab zu).
 * Ein Aufruf während des Aufbaus wird ignoriert.
 * ponytail: alle Seitenbilder liegen bis nach dem Druck im Speicher; bei sehr vielen Seiten in Blöcken drucken.
 */
export async function printPages(
  prepare: () => Promise<[number, number][] | null>,
  page: (index: number) => Promise<ArrayBuffer | null>,
  progress: (at?: { done: number; total: number }) => void,
) {
  if (busy) return;
  busy = true;
  clear(); // falls `afterprint` beim letzten Mal ausblieb
  const box = document.createElement("div");
  box.id = "print-pages";
  const urls: string[] = [];
  const done = () => {
    window.removeEventListener("afterprint", done);
    box.remove();
    urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
    // konstruierte Stylesheets erlaubt die CSP, ein <style>-Element nicht
    document.adoptedStyleSheets = [];
  };
  clear = done;
  try {
    const sizes = await prepare();
    if (!sizes?.length) return;
    const names = [...new Set(sizes.map(([w, h]) => `${w}pt ${h}pt`))];
    for (const [i, [w, h]] of sizes.entries()) {
      progress({ done: i, total: sizes.length });
      const png = await page(i);
      if (!png) return done();
      const img = document.createElement("img");
      urls.push((img.src = URL.createObjectURL(new Blob([png], { type: "image/png" }))));
      img.style.width = `${w}pt`;
      // 1 px Luft: sonst schiebt Rundung eine Leerseite nach
      img.style.height = `calc(${h}pt - 1px)`;
      img.style.setProperty("page", `s${names.indexOf(`${w}pt ${h}pt`)}`);
      await img.decode();
      box.append(img);
    }
    const sheet = new CSSStyleSheet();
    // erste Regel ohne Namen: Vorgabe des Dialogs (Format/Ausrichtung) = erste Seite
    sheet.replaceSync([`@page { size: ${names[0]}; margin: 0 }`, ...names.map((s, i) => `@page s${i} { size: ${s}; margin: 0 }`)].join("\n"));
    document.adoptedStyleSheets = [sheet];
    document.body.append(box);
    window.addEventListener("afterprint", done);
    window.print();
  } catch (e) {
    done();
    throw e;
  } finally {
    busy = false;
    progress(undefined);
  }
}
