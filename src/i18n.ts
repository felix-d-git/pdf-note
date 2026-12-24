/** Oberflächentexte DE/EN; Sprache = Windows-Sprache (WebView2 `navigator.language`), sonst Englisch. */
const de = {
  ctrl: "Strg", shift: "Umschalt",
  newFile: "Neue Notiz-PDF", open: "Öffnen", tag: { important: "Wichtig", question: "Frage", task: "Aufgabe" }, tagSet: (t: string) => `Tag „${t}“ setzen`, tags: "Tags", tagFilter: "Nach Tag filtern", noTags: "Keine Tags – Plus-Menü oder Rechtsklick auf die Seite", recent: "Zuletzt geöffnet / Favoriten", fav: "Als Favorit merken", unfav: "Favorit entfernen", close: "Schließen", split: "Split View",
  auto: "Gerät bestimmt Werkzeug", settings: "Einstellungen", sidebar: "Seitenleiste",
  save: "Speichern", saveAs: "Speichern unter …", undo: "Rückgängig", redo: "Wiederholen",
  pen: "Stift", marker: "Textmarker", eraser: "Radierer", lasso: "Auswahl/Text", line: "Linie", arrow: "Pfeil",
  rect: "Rechteck", ellipse: "Kreis/Ellipse", triangle: "Dreieck", root: "Wurzel", curve: "Kurve geglättet", axes: "Koordinatensystem", form: "Formular", link: "Anker-Link", space: "Platz einfügen", redact: "Schwärzen", sign: "Unterschrift", initials: "Initialen",
  locked: "bleibt aktiv", penMark: "Stift-Werkzeug",
  pen1: "Stift 1", pen2: "Stift 2", pen3: "Stift 3", mark1: "Marker 1", mark2: "Marker 2", mark3: "Marker 3",
  layerLock: "Ebene sperren", layerUnlock: "Ebene entsperren",
  layer1: "Ebene 1: PDF-Inhalt", layer2: "Ebene 2: Elemente", layer3: "Ebene 3: Notizen",
  image: "Bild einfügen", insert: "Einfügen", imageFile: "Bild-Datei", textBox: "Textfeld",
  style: "Stärke, Farbe", size: "Stärke", textSize: "Textgröße", color: "Farbe",
  penAdd: "Neuer Stift", penRemove: "Entfernen", penHint: "Rechtsklick: Farbe/Breite, Ziehen: Reihenfolge", smooth: "Glättung", off: "aus",
  preload: "Vorladen (Seiten ±)", preloadHidden: "Vorladen andere Tabs (Seiten ±)", memMb: "Speichergrenze Seitenbilder (MB)",
  axesXy: "xy", axesXyz: "xyz (Schrägbild)", grid: "Karo-Gitter", wall_xy: "Rückwand", wall_xz: "Boden", wall_yz: "linke Seitenwand",
  solid: "3D-Körper", cuboid: "Quader", cube: "Würfel", cylinder: "Zylinder", sphere: "Kugel", square: "Quadrat", circle: "Kreis",
  lineStyle: "Strichart", solidLine: "durchgezogen", dashed: "gestrichelt", dotted: "gepunktet",
  eraseWhole: "ganzer Strich", erasePart: "nur überfahrener Teil",
  pageAdd: "Seiten: einfügen, drehen, Texterkennung", blank: "Leer", lined: "Liniert", squared: "Kariert", dots: "Punkte", markdownPage: "Markdown-Seite",
  markdownEdit: "Markdown bearbeiten", appendPdf: "PDF anhängen", imagePage: "Bild als Seite", rotate: "Seite drehen",
  ocr: "Text erkennen (OCR)", ocrRunning: "Text wird erkannt …", noMatch: "Keine Treffer",
  redactHint: "Bereich aufziehen, der geschwärzt werden soll", spaceHint: "Nach unten ziehen, um Platz einzufügen", signPlace: "Zum Platzieren auf die Seite klicken",
  pageTooHigh: (n: number) => `Das Dokument hat nur ${n} Seiten`, otherLayer: (l: number) => `Objekt liegt auf Ebene ${l}`, layerIsLocked: (l: number) => `Ebene ${l} ist gesperrt`, duplicate: "Duplizieren", zoomOut: "Verkleinern", zoomIn: "Vergrößern", page: "Seite",
  zoomValue: "Zoom in Prozent", zoomMenu: "Zoom-Menü", fitWidth: "Seitenbreite", fitPage: "Ganze Seite", searchPrev: "Vorheriger Treffer", searchNext: "Nächster Treffer",
  search: "Suchen", searchClose: "Suche schließen", linkTarget: "Ziel anklicken (Esc bricht ab)",
  pages: "Seiten", marks: "Lesezeichen", markAdd: "Lesezeichen auf aktuelle Seite", toCurrent: "Zur aktuellen Seite", up: "Nach oben", down: "Nach unten",
  outdent: "Ausrücken", indent: "Einrücken", markTarget: "Ziel = aktuelle Seite", del: "Löschen", noMarks: "Keine Lesezeichen",
  cancel: "Abbrechen", apply: "Übernehmen", done: "Fertig", preview: "Vorschau", title: "Titel", moreTools: "Weitere Werkzeuge",
  fieldHint: (k: "text" | "check" | "radio" | "combo" | "list" | "sig", name: string, ro: boolean) => {
    const kind = { text: "Text", check: "Kontrollkästchen", radio: "Optionsfeld", combo: "Auswahlliste", list: "Liste", sig: "Signatur" }[k];
    const how = k === "sig" ? "zum Unterschreiben „Unterschrift“ im Plus-Menü wählen und auf das Feld klicken."
      : ro ? "schreibgeschützt, lässt sich nicht ändern."
      : { text: "zum Ausfüllen Formular-Werkzeug (O) wählen und hineinklicken.", check: "mit Formular-Werkzeug (O) anklicken zum Ankreuzen.", radio: "mit Formular-Werkzeug (O) anklicken zum Auswählen.", combo: "mit Formular-Werkzeug (O) einen Eintrag wählen.", list: "mit Formular-Werkzeug (O) einen Eintrag wählen." }[k]
        + " Dort ändern Griffe Größe/Lage, der Papierkorb löscht das Feld.";
    return `Formularfeld (${kind})${name ? ` „${name}“` : ""} – ${how}`;
  },
  cut: "Ausschneiden", copy: "Kopieren", paste: "Einfügen", front: "Nach vorn", back: "Nach hinten",
  crop: "Zuschneiden", rotate90: "Drehen 90°", textHere: "Textfeld hier", imageHere: "Bild hier", selection: "Auswahl",
  fontSize: "Schriftgröße", fontColor: "Schriftfarbe", stroke: "Rahmenfarbe", fill: "Füllfarbe", noFill: "Keine Füllung", opacity: "Deckkraft", hue: "Farbton", unlink: "Link löschen", openBrowser: "Im Browser öffnen?", move: "Verschieben", width: "Breite", turn: "Drehen",
  create: "Anlegen", font: "Schrift", fieldName: "Name (eindeutig, ohne Punkt)", fieldOptions: "Optionen der Auswahlliste, eine je Zeile",
  view: "Ansicht", light: "Hell", dark: "Dunkel", system: "System", stylus: "Stift",
  keyLasso: "Taste Auswahl", keyEraser: "Taste Radierer", learn: "Neu lernen", pressKey: "Taste jetzt drücken …",
  divider: "Trennlinie verschieben", paneLeft: "Linke Hälfte", paneRight: "Rechte Hälfte", empty: "Keine PDF geöffnet", emptyHint: "Strg+O oder Datei hierher ziehen",
  unsaved: (f: string) => `„${f}" hat ungespeicherte Änderungen. Speichern?`, discard: "Verwerfen",
  extern: "Die PDF wurde seit dem Öffnen außerhalb von PDF Note geändert. Beim Speichern gehen diese Änderungen verloren.",
  saveAnyway: "Trotzdem speichern",
  opStale: "Nicht ausgeführt: Die Seiten haben sich inzwischen geändert. Bitte wiederholen.",
  textLost: "Text nicht übernommen – er liegt in der Zwischenablage.",
  undoAborted: "Rückgängig/Wiederholen abgebrochen, weil inzwischen etwas geändert wurde.",
  redactAsk: "Markierten Bereich schwärzen? Text, Bilder und Grafik darunter werden aus der PDF entfernt (eigene Objekte im Bereich werden gelöscht). Rückgängig geht nur bis zum Speichern – danach ist der Inhalt endgültig weg.",
  redactOk: "Schwärzen",
  signEdit: "Unterschrift/Initialen zeichnen …", signClear: "Leeren", signHint: "Mit Stift oder Maus ins Feld zeichnen. Leer speichern löscht die gespeicherte.",
  burnIn: "Einbrennen (Objekte und Formularfelder fest in die Seite, Ebenen entfallen)", password: "Passwort", passwordRepeat: "Passwort wiederholen",
  encrypt: "Mit Passwort verschlüsseln (AES-256)", plainCopy: "Achtung: Das Original ist passwortgeschützt, diese Kopie ist ohne Passwort lesbar.", chooseTarget: "Ziel wählen …",
  pwRule: "Passwort: 1–127 Byte", pwMismatch: "Passwörter stimmen nicht überein", pwWrong: "Falsches Passwort – erneut eingeben",
  pwFor: (f: string) => `„${f}" ist mit einem Passwort geschützt`, unlock: "Öffnen",
  ownTarget: "Nicht über die offene Datei – anderen Namen wählen",
  nextTab: "Nächster Tab", prevTab: "Vorheriger Tab", help: "Hilfe", palette: "Befehlspalette", paletteSearch: "Befehl suchen …", noCmd: "Kein Befehl gefunden", selectAll: "Alles auswählen", nudge: "Auswahl verschieben (Umschalt = 10 pt)",
  escape: "Abbrechen/Auswahl aufheben", menu: "Kontextmenü", keyDel: "Entf", keyBack: "Rücktaste", keyMenu: "Menütaste",
  missing: (f: string) => `Nicht mehr gefunden (Tab entfernt): ${f}`, helpSearch: "Hilfe durchsuchen", keysTitle: "Tastenkürzel", toolsTitle: "Werkzeuge",
  key: "Taste", action: "Aktion", noHits: "Kein Kapitel gefunden",
  tourStart: "Tour starten", tourBack: "Zurück", tourNext: "Weiter", tourSkip: "Tour überspringen", tourDone: "Fertig",
  sample: "Beispielseite – hier klicken und tippen", sampleFile: "Beispiel.pdf",
  tour: [
    ["PDF öffnen", "Mit dem Ordner-Symbol oder Strg+O öffnest du PDFs – jede bekommt einen Tab. Dateien kannst du auch einfach hineinziehen."],
    ["Werkzeuge", "Die Leiste zeigt alle Werkzeuge mit Taste. Ist „Gerät bestimmt Werkzeug\" an, merkt sich Stift und Maus je ein eigenes Werkzeug. Farbig hinterlegte Formularfelder füllst du mit dem Formular-Werkzeug (O) aus."],
    ["Ebenen", "Ebene 1 = PDF-Inhalt, 2 = Elemente (Bilder, Formen), 3 = Handschrift. Werkzeuge wechseln die Ebene selbst."],
    ["Text tippen", "Mit dem Auswahl-Werkzeug auf die Seite klicken und lostippen – es entsteht ein Textfeld."],
    ["Auswahl", "Ausgewähltes hat Griffe und eine Mini-Leiste; Rechtsklick öffnet weitere Befehle."],
    ["Speichern", "Strg+S schreibt alles in die PDF selbst – keine Zusatzdateien. Andere Programme zeigen deine Notizen ebenfalls."],
    ["Hilfe", "F1 oder ? öffnet die Hilfe mit allen Tasten. Dort kannst du diese Tour jederzeit neu starten."],
  ] as [string, string][],
  // Start und Tabs
  openDocs: "Offene Dokumente", newShort: "Neu",
  openBroken: (f: string) => `„${f}" ist beschädigt oder keine PDF.`,
  openNotFound: (f: string) => `„${f}" wurde nicht gefunden.`,
  openDenied: (f: string) => `Zugriff auf „${f}" verweigert.`,
  openFailed: (f: string, why: string) => `„${f}" konnte nicht geöffnet werden: ${why}`,
  // Rückmeldungen aus dem Backend
  undoCut: "Speichergrenze erreicht: Ältere Schritte lassen sich nicht mehr rückgängig machen.",
  ocrCancel: "Texterkennung abbrechen", ocrCancelled: "Texterkennung abgebrochen",
  insertEncrypted: (f: string) => `„${f}" ist passwortgeschützt und kann nicht eingefügt werden.`,
  saveDenied: (f: string) => `„${f}" ist schreibgeschützt oder der Zugriff wurde verweigert. Die Änderungen sind noch nicht gespeichert – bitte an anderem Ort speichern.`,
};
export type Strings = typeof de;

const en: Strings = {
  ctrl: "Ctrl", shift: "Shift",
  newFile: "New note PDF", open: "Open", tag: { important: "Important", question: "Question", task: "Task" }, tagSet: (t: string) => `Set tag “${t}”`, tags: "Tags", tagFilter: "Filter by tag", noTags: "No tags – Plus menu or right-click on the page", recent: "Recent / favourites", fav: "Add to favourites", unfav: "Remove favourite", close: "Close", split: "Split View",
  auto: "Device picks tool", settings: "Settings", sidebar: "Sidebar",
  save: "Save", saveAs: "Save as …", undo: "Undo", redo: "Redo",
  pen: "Pen", marker: "Highlighter", eraser: "Eraser", lasso: "Select/Text", line: "Line", arrow: "Arrow",
  rect: "Rectangle", ellipse: "Circle/Ellipse", triangle: "Triangle", root: "Root sign", curve: "Curve smoothed", axes: "Coordinate system", form: "Form", link: "Anchor link", space: "Insert space", redact: "Redact", sign: "Signature", initials: "Initials",
  locked: "stays active", penMark: "Pen tool",
  pen1: "Pen 1", pen2: "Pen 2", pen3: "Pen 3", mark1: "Highlighter 1", mark2: "Highlighter 2", mark3: "Highlighter 3",
  layerLock: "Lock layer", layerUnlock: "Unlock layer",
  layer1: "Layer 1: PDF content", layer2: "Layer 2: Elements", layer3: "Layer 3: Notes",
  image: "Insert image", insert: "Insert", imageFile: "Image file", textBox: "Text box",
  style: "Width, colour", size: "Width", textSize: "Text size", color: "Colour",
  penAdd: "New pen", penRemove: "Remove", penHint: "Right-click: colour/width, drag: order", smooth: "Smoothing", off: "off",
  preload: "Preload (pages ±)", preloadHidden: "Preload other tabs (pages ±)", memMb: "Page image memory limit (MB)",
  axesXy: "xy", axesXyz: "xyz (oblique)", grid: "Square grid", wall_xy: "back wall", wall_xz: "floor", wall_yz: "left side wall",
  solid: "3D solid", cuboid: "Cuboid", cube: "Cube", cylinder: "Cylinder", sphere: "Sphere", square: "Square", circle: "Circle",
  lineStyle: "Line style", solidLine: "solid", dashed: "dashed", dotted: "dotted",
  eraseWhole: "whole stroke", erasePart: "only the part touched",
  pageAdd: "Pages: insert, rotate, text recognition", blank: "Blank", lined: "Lined", squared: "Squared", dots: "Dots", markdownPage: "Markdown page",
  markdownEdit: "Edit Markdown", appendPdf: "Append PDF", imagePage: "Image as page", rotate: "Rotate page",
  ocr: "Recognise text (OCR)", ocrRunning: "Recognising text …", noMatch: "No matches",
  redactHint: "Drag over the area to redact", spaceHint: "Drag down to insert space", signPlace: "Click on the page to place it",
  pageTooHigh: (n: number) => `The document only has ${n} pages`, otherLayer: (l: number) => `Object is on layer ${l}`, layerIsLocked: (l: number) => `Layer ${l} is locked`, duplicate: "Duplicate", zoomOut: "Zoom out", zoomIn: "Zoom in", page: "Page",
  zoomValue: "Zoom in percent", zoomMenu: "Zoom menu", fitWidth: "Fit width", fitPage: "Whole page", searchPrev: "Previous match", searchNext: "Next match",
  search: "Search", searchClose: "Close search", linkTarget: "Click the target (Esc cancels)",
  pages: "Pages", marks: "Bookmarks", markAdd: "Bookmark current page", toCurrent: "Go to current page", up: "Move up", down: "Move down",
  outdent: "Outdent", indent: "Indent", markTarget: "Target = current page", del: "Delete", noMarks: "No bookmarks",
  cancel: "Cancel", apply: "Apply", done: "Done", preview: "Preview", title: "Title", moreTools: "More tools",
  fieldHint: (k: "text" | "check" | "radio" | "combo" | "list" | "sig", name: string, ro: boolean) => {
    const kind = { text: "text", check: "check box", radio: "radio button", combo: "drop-down", list: "list", sig: "signature" }[k];
    const how = k === "sig" ? "to sign, choose “Signature” in the plus menu and click the field."
      : ro ? "read-only, cannot be changed."
      : { text: "to fill it in, choose the form tool (O) and click inside.", check: "click it with the form tool (O) to tick it.", radio: "click it with the form tool (O) to select it.", combo: "pick an entry with the form tool (O).", list: "pick an entry with the form tool (O)." }[k]
        + " There, handles resize/move it and the bin deletes it.";
    return `Form field (${kind})${name ? ` “${name}”` : ""} – ${how}`;
  },
  cut: "Cut", copy: "Copy", paste: "Paste", front: "Bring forward", back: "Send backward",
  crop: "Crop", rotate90: "Rotate 90°", textHere: "Text box here", imageHere: "Image here", selection: "Selection",
  fontSize: "Font size", fontColor: "Font colour", stroke: "Border colour", fill: "Fill colour", noFill: "No fill", opacity: "Opacity", hue: "Hue", unlink: "Delete link", openBrowser: "Open in browser?", move: "Move", width: "Width", turn: "Rotate",
  create: "Create", font: "Font", fieldName: "Name (unique, no dot)", fieldOptions: "List options, one per line",
  view: "View", light: "Light", dark: "Dark", system: "System", stylus: "Pen",
  keyLasso: "Select button", keyEraser: "Eraser button", learn: "Learn again", pressKey: "Press the button now …",
  divider: "Move divider", paneLeft: "Left pane", paneRight: "Right pane", empty: "No PDF open", emptyHint: "Ctrl+O or drop a file here",
  unsaved: (f: string) => `"${f}" has unsaved changes. Save?`, discard: "Discard",
  extern: "The PDF was changed outside PDF Note since it was opened. Saving discards those changes.",
  saveAnyway: "Save anyway",
  opStale: "Not done: the pages have changed in the meantime. Please try again.",
  textLost: "Text not applied – it is in the clipboard.",
  undoAborted: "Undo/redo cancelled because something was changed in the meantime.",
  redactAsk: "Redact the marked area? Text, images and graphics underneath are removed from the PDF (your own objects in the area are deleted). Undo works only until you save – afterwards the content is gone for good.",
  redactOk: "Redact",
  signEdit: "Draw signature/initials …", signClear: "Clear", signHint: "Draw into the box with pen or mouse. Saving it empty deletes the stored one.",
  burnIn: "Flatten (objects and form fields burned into the page, layers dropped)", password: "Password", passwordRepeat: "Repeat password",
  encrypt: "Encrypt with password (AES-256)", plainCopy: "Warning: the original is password protected, this copy can be read without a password.", chooseTarget: "Choose target …",
  pwRule: "Password: 1–127 bytes", pwMismatch: "Passwords do not match", pwWrong: "Wrong password – try again",
  pwFor: (f: string) => `"${f}" is password protected`, unlock: "Open",
  ownTarget: "Not over the open file – choose another name",
  nextTab: "Next tab", prevTab: "Previous tab", help: "Help", palette: "Command palette", paletteSearch: "Search commands …", noCmd: "No command found", selectAll: "Select all", nudge: "Move selection (Shift = 10 pt)",
  escape: "Cancel/clear selection", menu: "Context menu", keyDel: "Del", keyBack: "Backspace", keyMenu: "Menu key",
  missing: (f: string) => `No longer found (tab removed): ${f}`, helpSearch: "Search help", keysTitle: "Keyboard shortcuts", toolsTitle: "Tools",
  key: "Key", action: "Action", noHits: "No chapter found",
  tourStart: "Start tour", tourBack: "Back", tourNext: "Next", tourSkip: "Skip tour", tourDone: "Done",
  sample: "Sample page – click here and type", sampleFile: "Sample.pdf",
  tour: [
    ["Open a PDF", "The folder icon or Ctrl+O opens PDFs – each gets a tab. You can also drop files onto the window."],
    ["Tools", "The toolbar shows every tool with its key. With \"Device picks tool\" on, pen and mouse each keep their own tool. Highlighted form fields are filled in with the form tool (O)."],
    ["Layers", "Layer 1 = PDF content, 2 = elements (images, shapes), 3 = handwriting. Tools switch the layer on their own."],
    ["Type text", "With the select tool, click on the page and start typing – a text box appears."],
    ["Selection", "Selected objects get handles and a mini bar; right-click opens more commands."],
    ["Save", "Ctrl+S writes everything into the PDF itself – no extra files. Other programs show your notes too."],
    ["Help", "F1 or ? opens the help with every key. You can restart this tour from there at any time."],
  ],
  // Start und Tabs
  openDocs: "Open documents", newShort: "New",
  openBroken: (f: string) => `"${f}" is damaged or not a PDF.`,
  openNotFound: (f: string) => `"${f}" was not found.`,
  openDenied: (f: string) => `Access to "${f}" was denied.`,
  openFailed: (f: string, why: string) => `Could not open "${f}": ${why}`,
  // Feedback from the backend
  undoCut: "Memory limit reached: older steps can no longer be undone.",
  ocrCancel: "Cancel text recognition", ocrCancelled: "Text recognition cancelled",
  insertEncrypted: (f: string) => `"${f}" is password protected and cannot be inserted.`,
  saveDenied: (f: string) => `"${f}" is read-only or access was denied. Your changes are not saved yet – please save to another location.`,
};

export const STRINGS = { de, en };
export const T: Strings = /^de\b/i.test(globalThis.navigator?.language ?? "") ? de : en;

const KEY_WORDS = { Strg: "ctrl", Umschalt: "shift", Entf: "keyDel", Rücktaste: "keyBack", Menütaste: "keyMenu" } as const;
/** Kürzel aus `KEYS` (deutsch notiert) in der Oberflächensprache */
export const keyText = (k: string) => k.replace(/Strg|Umschalt|Entf|Rücktaste|Menütaste/g, (w) => T[KEY_WORDS[w as keyof typeof KEY_WORDS]]);

/** Tooltip „Name (Taste)"; Tastennamen werden übersetzt */
export const tip = (name: string, key?: string) => (key ? `${name} (${keyText(key)})` : name);
