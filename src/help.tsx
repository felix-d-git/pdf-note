import {
  ArrowLeftRight, Printer, BetweenHorizontalStart, Bookmark, CircleHelp, ClipboardPen, Columns2, Copy, Crop, FileCode, FilePenLine, FileOutput, FilePlus, Files, Flame,
  FolderOpen, Grid3x3, Hand, History, ImagePlus, Keyboard, Layers, Lock, MousePointer2, NotebookPen, Palette, PenTool, Redo2, RotateCw,
  Save, Scale, ScanText, Search, Signature, SquareX, Star, Tags, TextCursorInput, Type, Undo2, Wrench, X, type LucideIcon,
} from "lucide-react";
import { resourceDir } from "@tauri-apps/api/path";
import { useEffect, useRef, useState } from "react";
import { version } from "../package.json";
import { STRINGS, T, keyText } from "./i18n";
import { combos, KEYS, LAYERS, pressOf, TOOL_LABELS } from "./keys";
import { BTN, FIELD, IconBtn, on, useReturnFocus } from "./ui";

/** Zeile: Text oder Symbol + Text (Symbol wie in der App) */
type Line = string | [LucideIcon, string];
interface Chapter { id: string; icon: LucideIcon; title: string; lines: Line[] }

const DE: Chapter[] = [
  { id: "basics", icon: Save, title: "Grundprinzip", lines: [
    "Alles, was du schreibst, zeichnest und einfügst, steht in der PDF selbst – keine Zusatzdateien, keine Cloud, kein Netzwerk.",
    "Andere PDF-Programme zeigen deine Notizen ebenfalls; PDF Note öffnet sie wieder bearbeitbar.",
    [FolderOpen, "Öffnen (oder PDF ins Fenster ziehen); jede PDF bekommt einen Tab."],
    [Star, "Zuletzt geöffnet (Uhr-Symbol neben „Öffnen“ und im leeren Fenster): die letzten 10 Dateien, Favoriten per Stern oben angeheftet. Gespeichert in den Einstellungen dieses Geräts; Dateien, die nicht mehr da sind, werden ausgeblendet."],
    [NotebookPen, "Neue Notiz-PDF: legt eine leere A4-Seite an."],
    "Zoom: Prozentfeld in der Leiste anklicken, Zahl tippen, Enter; Strg+0 = Seitenbreite. Der Pfeil daneben: Seitenbreite oder ganze Seite.",
  ] },
  { id: "layers", icon: Layers, title: "Ebenen 1/2/3", lines: [
    ...LAYERS.map(([l, icon, name]): Line => [icon, `${name} – Taste ${l}`]),
    "Ebene 1: Text und Inhalt der Original-PDF. Ebene 2: Bilder, Linien, Pfeile, Rechtecke, Kreise, Koordinatensysteme. Ebene 3: Handschrift und Textfelder – Stift- und Marker-Striche landen immer hier, auch mit der Maus gezeichnet.",
    "Werkzeuge wechseln die Ebene selbst; ein Klick allein ändert sie nicht. Auswählen und Radieren wirken nur auf der aktuellen Ebene.",
    "Triffst du mit dem Radierer ein Objekt einer anderen Ebene, nennt ein Hinweis diese Ebene.",
  ] },
  { id: "auto", icon: ArrowLeftRight, title: "Gerät bestimmt Werkzeug", lines: [
    [ArrowLeftRight, "An: Stift und Maus haben je ein eigenes Werkzeug. Stift schreibt mit dem zuletzt benutzten Stift/Marker; Maus wählt aus, bis du ein Werkzeug anklickst – das bleibt bis zum nächsten Wechsel. Rahmen = Maus-Werkzeug, Punkt = Stift-Werkzeug."],
    "Aus: alle Geräte nutzen dasselbe Werkzeug.",
  ] },
  { id: "tools", icon: PenTool, title: "Werkzeuge", lines: [
    "Ein Form-Werkzeug (Linie, Pfeil, Rechteck, Kreis, Koordinatensystem, Platz) gilt für eine Form, danach kehrt das vorige Werkzeug zurück. Doppelklick auf das Symbol = Schloss (bleibt aktiv).",
    "Seltene Werkzeuge (Koordinatensystem, 3D-Körper, Formular, Link) stehen im Menü „Weitere Werkzeuge“; das aktive erscheint in der Leiste. Die Kürzel bleiben.",
  ] },
  { id: "text", icon: Type, title: "Text tippen und PDF-Text ändern", lines: [
    [MousePointer2, "Auswahl/Text: auf freie Fläche klicken und tippen → Textfeld (Ebene 3)."],
    "Ausgewähltes Textfeld: einfach weitertippen; Doppelklick bearbeitet es.",
    "Ebene 1: Doppelklick in einen Absatz der PDF bearbeitet den Originaltext direkt; Verlassen oder Esc übernimmt.",
  ] },
  { id: "select", icon: MousePointer2, title: "Auswahl, Griffe, Mini-Leiste, Rechtsklick", lines: [
    "Klicken oder Rahmen ziehen wählt aus; Umschalt fügt hinzu (Ebene 1: Umschalt+Ziehen zieht den Rahmen auch über Text; mehrere Absätze/Bilder verschieben sich zusammen). Griffe ändern Größe, der runde Griff dreht.",
    [Copy, "Über der Auswahl erscheint die Mini-Leiste (Kopieren, Ausschneiden, Löschen, Stil …)."],
    "Rechtsklick, Menütaste oder Umschalt+F10 öffnet das Kontextmenü (Einfügen, Textfeld hier, Bild hier, nach vorn/hinten).",
    "Menüs, Einstellungen, Werkzeug-Optionen und Hilfe: ein Tipp daneben schließt sie nur, ohne dort etwas auszulösen; erneuter Tipp auf den Auslöser schließt ebenfalls.",
    "Pfeiltasten schieben die Auswahl um 1 pt, mit Umschalt um 10 pt.",
  ] },
  { id: "space", icon: BetweenHorizontalStart, title: "Platz einfügen", lines: [
    [BetweenHorizontalStart, "Platz einfügen: an der gewünschten Stelle ansetzen und nach unten ziehen – die Seite wird dort zerschnitten und um eine weiße Fläche verlängert; PDF-Inhalt, Anmerkungen und eigene Objekte darunter rücken mit. Mit Stift oder Maus geht das auch ohne Werkzeugwechsel: am linken Seitenrand ansetzen. Nach oben ziehen bricht ab. Danach ist Ebene 1 dieser Seite ein Block (einzelne Absätze nicht mehr verschiebbar)."],
  ] },
  { id: "redact", icon: SquareX, title: "Schwärzen", lines: [
    [SquareX, "Schwärzen (Plus-Menü oder Rechtsklick): Rechteck über den Bereich ziehen und bestätigen – Text, Bilder und Grafik darunter werden echt aus der PDF entfernt (nicht nur überdeckt) und durch einen schwarzen Kasten ersetzt; eigene Objekte im Bereich werden gelöscht. Strg+Z geht nur bis zum Speichern, danach ist der Inhalt endgültig weg."],
  ] },
  { id: "sign", icon: Signature, title: "Unterschrift/Initialen", lines: [
    [Signature, "Unterschrift bzw. Initialen (Plus-Menü): beim ersten Mal ins Feld zeichnen und speichern – sie bleibt in den Einstellungen dieses Geräts (keine Datei neben der PDF). Danach auf die Seite klicken: sie wird dort als Bild eingefügt und lässt sich wie jedes Objekt verschieben und mit den Griffen vergrößern/verkleinern."],
    "„Unterschrift/Initialen zeichnen …“ im Plus-Menü ersetzt die gespeicherte; leer speichern löscht sie.",
  ] },
  { id: "tags", icon: Tags, title: "Tags", lines: [
    [Tags, "Tag „Wichtig“, „Frage“ oder „Aufgabe“ setzen (Plus-Menü oder Rechtsklick auf die Seite): farbiges Wort an der Stelle, Text danach frei änderbar. Gespeichert in der PDF, andere Programme zeigen das Wort."],
    "Tag-Übersicht: Seitenleiste, Reiter „Tags“ – nach Seite sortiert, oben nach Tag filtern, Klick springt zur Stelle und wählt den Tag aus.",
  ] },
  { id: "images", icon: ImagePlus, title: "Bilder", lines: [
    [ImagePlus, "Bild einfügen (Taste I), aus der Zwischenablage (Strg+V) oder per Ziehen aus dem Explorer an die Drop-Stelle."],
    [Crop, "Zuschneiden: Doppelklick aufs Bild, Ränder ziehen; ✓ oder Enter übernimmt, Esc bricht ab. Der Zuschnitt ist endgültig."],
    [RotateCw, "Drehen mit dem runden Griff (Umschalt = 15°-Schritte); die Drehung wird gespeichert."],
  ] },
  { id: "axes", icon: Grid3x3, title: "Koordinatensysteme", lines: [
    "Werkzeug Koordinatensystem (X): Rechteck aufziehen → Achsen. Rechtsklick aufs Werkzeug (oder Stil-Menü): xy oder xyz (Schrägbild: x rechts, y oben, z vorne links unter 45°, halb verkürzt). Karo-Gitter beim xyz-System je Wand einzeln an/aus: X-Y = Rückwand, X-Z = Boden, Y-Z = linke Seitenwand.",
    "Formen: Rechtsklick auf Rechteck, Ellipse, Linie, Pfeil oder 3D-Körper → Quadrat bzw. Kreis erzwingen, Füllung, Strichart (durchgezogen/gestrichelt/gepunktet).",
    "Radierer (D): Rechtsklick aufs Werkzeug → „ganzer Strich“ (Standard) oder „nur überfahrener Teil“: dann teilt der Radierer Stift-/Marker-Striche; Formen und Text verschwinden weiter ganz.",
    "3D-Körper (B): Quader, Würfel, Zylinder oder Kugel (Umriss + Äquator) als Schrägbild aufziehen; verdeckte Kanten gestrichelt.",
  ] },
  { id: "marker", icon: Palette, title: "Stifte, Textmarker, Farbe, Breite", lines: [
    "Beginnt ein Textmarker-Strich auf PDF-Text, rastet er auf die Textzeilen ein.",
    [Palette, "Leiste: nur deine farbigen Stifte und Marker (Farbklecks = Farbe, kein allgemeines Stift-/Marker-Symbol mehr). Rechtsklick → Farbe, Breite, Entfernen; kleines „+“ am Ende → neuer Stift oder Marker; Ziehen ordnet um. Q W E = erste drei Stifte, Umschalt+Q W E = erste drei Marker."],
  ] },
  { id: "tabs", icon: Columns2, title: "Tabs und Split View", lines: [
    "Tabs per Ziehen umsortieren; Strg+Tab wechselt.",
    [Columns2, "Split View: zwei Hälften mit eigener Tab-Leiste über alle offenen PDFs – Tab-Klick wählt nur für diese Hälfte, dieselbe PDF geht in beiden; + öffnet in dieser Hälfte. Tab auf eine Hälfte ziehen (mit Strg: in beide). Trennlinie verschieben."],
    "Mittelklick schließt einen Tab; in der Tab-Leiste wählen Pfeiltasten, Pos1 und Ende.",
  ] },
  { id: "pages", icon: Files, title: "Seiten", lines: [
    [Files, "Seitenleiste: Klick springt zur Seite, Vorschaubilder ziehen sortiert um, Strg/Umschalt wählt mehrere; Rechtsklick: Löschen, Ausschneiden, Kopieren, Einfügen (auch in andere Tabs), Duplizieren, Drehen; Entf löscht. Die Leiste scrollt unabhängig; Knopf „Zur aktuellen Seite“ holt die Miniatur der sichtbaren Seite ins Bild."],
    [FilePlus, "Seite einfügen: leer, liniert, kariert, Punkte, Markdown-Seite, PDF anhängen, Bild als Seite."],
    [Bookmark, "Lesezeichen: auf die aktuelle Seite setzen, ein-/ausrücken, umbenennen."],
    "Das Seiten-Menü der Leiste enthält auch Drehen, Texterkennung und „Markdown bearbeiten“.",
  ] },
  { id: "notebook", icon: NotebookPen, title: "Notizbuch, Vorlagen, Markdown", lines: [
    [NotebookPen, "Neue Notiz-PDF anlegen und beliebig Seiten mit Vorlage (liniert, kariert, Punkte) anfügen."],
    [FileCode, "Markdown-Seite: Text in Markdown schreiben, wird als Seite gesetzt – **fett**, *kursiv*, `Code`, [Link](https://…), Listen, Tabellen, Formeln $…$ und $$…$$ (offline, als Vektor). Fehlerhafte Formel bleibt als Code stehen."],
    [FilePenLine, "Bearbeiten: Doppelklick mit dem Lasso, Kontextmenü der Miniatur oder „Markdown bearbeiten“ im Seiten-Menü. Links Quelltext, rechts Vorschau; Esc/Fertig übernimmt (ein Undo-Schritt), Abbrechen verwirft. Striche und Objekte bleiben; liegen sie unter dem neuen Seitenende, kommt ein Hinweis."],
    "Beim Anlegen („Neu“) wählst du die Vorlage: leer, liniert oder kariert.",
  ] },
  { id: "search", icon: Search, title: "Suche und Anker-Links", lines: [
    "Strg+F sucht im Text der PDF; Enter = nächster, Umschalt+Enter = voriger Treffer.",
    "Anker-Link (G): Quellbereich aufziehen, dann ins Ziel klicken (auch andere Seite); Esc bricht ab.",
  ] },
  { id: "ocr", icon: ScanText, title: "Texterkennung (OCR)", lines: [
    [ScanText, "Text erkennen: macht gescannte Seiten durchsuch- und markierbar; läuft lokal mit der mitgelieferten Texterkennung Tesseract."],
    "Eine laufende Texterkennung lässt sich mit dem X in der Leiste abbrechen; daneben steht die erkannte Seite (x/y).",
  ] },
  { id: "forms", icon: ClipboardPen, title: "Formulare", lines: [
    "Formularfelder sind in jedem Werkzeug farbig hinterlegt (grau = schreibgeschützt, blasser = ausgefüllt; nur auf dem Bildschirm, nicht in PDF oder Druck). Zeiger darüber oder Tab zeigt die Erklärung; ein Klick mit Auswahl/Text legt dort kein Textfeld an.",
    "Vorhandene Formularfelder mit dem Formular-Werkzeug (O) direkt ausfüllen; Strg+S speichert auch aus dem Feld.",
    [ClipboardPen, "Das Formular-Werkzeug füllt standardmäßig nur aus: Klick auf ein Kästchen setzt den Haken, Klick ins Leere tut nichts. Schalter „Felder bearbeiten“: Rechteck aufziehen → neues Feld (Text, Kontrollkästchen, Auswahlliste)."],
    [TextCursorInput, "„Formular aus Text“ (Seiten-Menü): Aufbau tippen, daraus entsteht nach der aktuellen Seite eine neue mit ausfüllbaren Feldern (bei Bedarf mehrere; ein Undo-Schritt). `# Titel` = Überschrift, `Name: ___` = Textfeld (mehr Unterstriche = breiter), `___{3}` = 3 Zeilen, `[ ]`/`[x]` = Kästchen, `( )`/`(x)` = Auswahlknöpfe (eine Zeile = eine Gruppe), `[A | B]` = Liste. Feldname = Beschriftung, `{name=…}` hinter dem Feld überschreibt ihn."],
    "„Formularfelder erkennen“ (Formular-Werkzeug oder Seiten-Menü; diese Seite oder ganzes Dokument) schlägt Felder gestrichelt vor: anklicken, um Name, Art oder Größe zu ändern, zu übernehmen oder abzulehnen. „Alle übernehmen“ ist ein Undo-Schritt. Ändert sich die PDF, verfallen die Vorschläge.",
    "Beim Bearbeiten: Feld anklicken → Rahmen mit 8 Griffen: an Ecke/Kante ziehen ändert die Größe, Vier-Pfeil daneben verschiebt, Papierkorb (oder Entf bei Kästchen/Listen) löscht. Jeder Schritt lässt sich mit Strg+Z zurücknehmen.",
  ] },
  { id: "save", icon: FileOutput, title: "Speichern und Speichern unter", lines: [
    [Save, "Speichern (Strg+S) schreibt in dieselbe PDF; verschlüsselte PDFs bleiben verschlüsselt."],
    [FileOutput, "Speichern unter (Strg+Umschalt+S): neues Ziel; der Tab wechselt zur neuen Datei, das Original bleibt unverändert. Wahlweise:"],
    [Flame, "Einbrennen: Objekte fest in die Seite, Ebenen entfallen. Nur ein Export – der Tab bleibt beim Original und Ungespeichertes ungespeichert."],
    [Lock, "Mit Passwort verschlüsseln (AES-256); ohne Haken entsteht eine unverschlüsselte Kopie."],
    "Eine Datei, die in einem anderen Tab offen ist, kann nicht Ziel von „Speichern unter“ sein.",
    [Printer, "Drucken (Strg+P): alle Seiten mit dem aktuellen, auch ungespeicherten Stand; Drucker, Seitenbereich und Kopien wählst du im Druckdialog. Gespeichert wird dabei nichts."],
  ] },
  { id: "undo", icon: Undo2, title: "Rückgängig", lines: [
    [Undo2, "Rückgängig (Strg+Z) und"],
    [Redo2, "Wiederholen (Strg+Y) – je Dokument, auch über Speichern hinweg."],
  ] },
  { id: "session", icon: History, title: "Wiederherstellen beim Start", lines: [
    "Beim Start ist alles wie beim Schließen: Fenster, Ansicht, Seitenleiste, Split View, Tabs, je Dokument Seite, Zoom, Ebene und Werkzeug.",
    "Ungespeicherte Änderungen werden beim Arbeiten auf diesem Gerät zwischengesichert (nicht neben der PDF). Nach einem Absturz fragt der nächste Start: Wiederherstellen, Später oder Verwerfen. Wurde das Original geändert oder ist es weg, lässt sich der Stand nur unter neuem Namen speichern.",
    "Das bleibt nur auf diesem Gerät, nie in der PDF. Fehlt eine Datei, fällt ihr Tab weg (Hinweis-Symbol oben); verschlüsselte PDFs fragen nach dem Passwort.",
  ] },
  { id: "pen", icon: Hand, title: "Stifttasten und Handballen", lines: [
    "Stifttasten: Seitentaste = Auswahl, Radiererende = Radierer; in den Einstellungen neu lernen.",
    "Form-Erkennung: Stift am Ende des Strichs 0,5 s ruhen lassen → Linie, gerader Pfeil, Wurzelzeichen, Dreieck, Rechteck oder Kreis. Weiterziehen ohne Abheben macht die Form größer/kleiner, Abheben schließt ab; Strg+Z holt die Freihand-Linie zurück. Fast gerade Striche werden zur Linie; echte Kurven (Parabel, e-Funktion …) werden nur geglättet, Verlauf bleibt.",
    "Handballen: Finger zählt nicht, solange der Stift aufliegt und 0,5 s danach, oder wenn die Berührung breiter als 40 px ist.",
    [Wrench, "Einstellungen: Ansicht Hell/Dunkel/System, Stifttasten, Glättung (aus = exakt wie gezeichnet) – gilt für alle Stifte."],
  ] },
];

const EN: Chapter[] = [
  { id: "basics", icon: Save, title: "Core principle", lines: [
    "Everything you write, draw and insert is stored in the PDF itself – no extra files, no cloud, no network.",
    "Other PDF programs show your notes too; PDF Note opens them editable again.",
    [FolderOpen, "Open (or drop a PDF onto the window); each PDF gets a tab."],
    [Star, "Recent files (clock icon next to “Open” and in the empty window): the last 10 files, favourites pinned on top with the star. Stored in this device's settings; files that no longer exist are hidden."],
    [NotebookPen, "New note PDF: creates a blank A4 page."],
    "Zoom: click the percent field in the toolbar, type a number, Enter; Ctrl+0 = fit width. The arrow next to it: fit width or whole page.",
  ] },
  { id: "layers", icon: Layers, title: "Layers 1/2/3", lines: [
    ...LAYERS.map(([l, icon, name]): Line => [icon, `${name} – key ${l}`]),
    "Layer 1: text and content of the original PDF. Layer 2: images, lines, arrows, rectangles, circles, coordinate systems. Layer 3: handwriting and text boxes.",
    "Tools switch the layer on their own; a click alone does not. Selecting and erasing only affect the current layer.",
    "If the eraser hits an object on another layer, a hint names that layer.",
  ] },
  { id: "auto", icon: ArrowLeftRight, title: "Device picks tool", lines: [
    [ArrowLeftRight, "On: pen and mouse each keep their own tool (pen = pen, mouse = select/text). Frame = mouse tool, dot = pen tool."],
    "Off: every device uses the same tool.",
  ] },
  { id: "tools", icon: PenTool, title: "Tools", lines: [
    "A shape tool (line, arrow, rectangle, circle, coordinate system, space) draws one shape, then the previous tool returns. Double-click its icon = lock (stays active).",
    "Rare tools (coordinate system, 3D solid, form, link) are in the “More tools” menu; the active one shows in the toolbar. Shortcuts are unchanged.",
  ] },
  { id: "text", icon: Type, title: "Typing and editing PDF text", lines: [
    [MousePointer2, "Select/Text: click on an empty spot and type → text box (layer 3)."],
    "Selected text box: just keep typing; double-click edits it.",
    "Layer 1: double-click a paragraph of the PDF to edit the original text directly; leaving or Esc applies.",
  ] },
  { id: "select", icon: MousePointer2, title: "Selection, handles, mini bar, right-click", lines: [
    "Click or drag a frame to select; Shift adds (layer 1: Shift+drag draws the frame over text too; several paragraphs/images move together). Handles resize, the round handle rotates.",
    [Copy, "The mini bar appears above the selection (copy, cut, delete, style …)."],
    "Right-click, the menu key or Shift+F10 opens the context menu (paste, text box here, image here, forward/backward).",
    "Menus, settings, tool options and help: a tap outside only closes them without triggering anything there; tapping the trigger again closes them too.",
    "Arrow keys move the selection by 1 pt, with Shift by 10 pt.",
  ] },
  { id: "space", icon: BetweenHorizontalStart, title: "Insert space", lines: [
    [BetweenHorizontalStart, "Insert space: start at the desired spot and drag down – the page is cut there and extended by a white area; PDF content, annotations and your own objects below move along. With pen or mouse this works without switching tools: start at the left page edge. Dragging up cancels. Afterwards layer 1 of that page is one block (single paragraphs can no longer be moved)."],
  ] },
  { id: "redact", icon: SquareX, title: "Redact", lines: [
    [SquareX, "Redact (plus menu or right-click): drag a rectangle over the area and confirm – text, images and graphics underneath are really removed from the PDF (not just covered) and replaced by a black box; your own objects in the area are deleted. Ctrl+Z works only until you save, afterwards the content is gone for good."],
  ] },
  { id: "sign", icon: Signature, title: "Signature/initials", lines: [
    [Signature, "Signature or initials (plus menu): the first time, draw into the box and save – it is kept in this device's settings (no file next to the PDF). Then click on the page: it is inserted there as an image and can be moved and resized with the handles like any object."],
    "“Draw signature/initials …” in the plus menu replaces the stored one; saving it empty deletes it.",
  ] },
  { id: "tags", icon: Tags, title: "Tags", lines: [
    [Tags, "Set the tag “Important”, “Question” or “Task” (plus menu or right-click on the page): a coloured word at that spot, its text can be edited afterwards. Stored in the PDF, other programs show the word."],
    "Tag overview: sidebar, “Tags” tab – sorted by page, filter by tag at the top, a click jumps to the spot and selects the tag.",
  ] },
  { id: "images", icon: ImagePlus, title: "Images", lines: [
    [ImagePlus, "Insert image (key I), paste from the clipboard (Ctrl+V) or drop it from Explorer at the drop point."],
    [Crop, "Crop: double-click the image, drag the edges; ✓ or Enter applies, Esc cancels. Cropping is permanent."],
    [RotateCw, "Rotate with the round handle (Shift = 15° steps); the rotation is saved."],
  ] },
  { id: "axes", icon: Grid3x3, title: "Coordinate systems", lines: [
    "Coordinate system tool (X): drag a rectangle → axes. Right-click the tool (or the style menu): xy or xyz (oblique: x right, y up, z front-left at 45°, half length). With xyz the square grid is toggled per wall: X-Y = back wall, X-Z = floor, Y-Z = left side wall.",
    "Shapes: right-click rectangle, ellipse, line, arrow or 3D solid → force square or circle, fill, line style (solid/dashed/dotted).",
    "Eraser (D): right-click the tool → “whole stroke” (default) or “only the part touched”: the eraser then splits pen/highlighter strokes; shapes and text still disappear whole.",
    "3D solid (B): drag a cuboid, cube, cylinder or sphere (outline + equator) in oblique projection; hidden edges dashed.",
  ] },
  { id: "marker", icon: Palette, title: "Pens, highlighter, colour, width", lines: [
    "A highlighter stroke that starts on PDF text snaps to the text lines.",
    [Palette, "Bar: only your coloured pens and highlighters (colour blob = colour, no generic pen/highlighter icon). Right-click → colour, width, remove; small “+” at the end → new pen or highlighter; drag to reorder. Q W E = first three pens, Shift+Q W E = first three highlighters."],
  ] },
  { id: "tabs", icon: Columns2, title: "Tabs and Split View", lines: [
    "Drag tabs to reorder; Ctrl+Tab switches.",
    [Columns2, "Split View: two halves, each with its own tab bar over all open PDFs – clicking a tab picks it for that half only, the same PDF can be in both; + opens into that half. Drag a tab onto a half (with Ctrl: both). Move the divider."],
    "Middle-click closes a tab; in the tab bar the arrow keys, Home and End select.",
  ] },
  { id: "pages", icon: Files, title: "Pages", lines: [
    [Files, "Sidebar: drag thumbnails to reorder, click (Ctrl/Shift for several), right-click: delete, cut, copy, paste (also into other tabs), duplicate, rotate; Del deletes. The sidebar scrolls on its own; „Go to current page“ brings the visible page's thumbnail into view."],
    [FilePlus, "Insert page: blank, lined, squared, dots, Markdown page, append PDF, image as page."],
    [Bookmark, "Bookmarks: set on the current page, indent/outdent, rename."],
    "The pages menu in the toolbar also holds rotate, text recognition and “Edit Markdown”.",
  ] },
  { id: "notebook", icon: NotebookPen, title: "Notebook, templates, Markdown", lines: [
    [NotebookPen, "Create a new note PDF and add pages with a template (lined, squared, dots)."],
    [FileCode, "Markdown page: write Markdown, it is typeset as a page – **bold**, *italic*, `code`, [link](https://…), lists, tables, formulas $…$ and $$…$$ (offline, as vectors). A faulty formula stays as code."],
    [FilePenLine, "Edit: double-click with the lasso, thumbnail context menu or „Edit Markdown“ in the pages menu. Source left, preview right; Esc/Done applies (one undo step), Cancel discards. Strokes and objects stay; a hint appears if they lie below the new page end."],
    "When creating a note („New“) you choose the template: blank, lined or squared.",
  ] },
  { id: "search", icon: Search, title: "Search and anchor links", lines: [
    "Ctrl+F searches the PDF text; Enter = next, Shift+Enter = previous hit.",
    "Anchor link (G): drag the source area, then click the target (any page); Esc cancels.",
  ] },
  { id: "ocr", icon: ScanText, title: "Text recognition (OCR)", lines: [
    [ScanText, "Recognise text: makes scanned pages searchable and selectable; runs locally with the bundled Tesseract engine."],
    "A running text recognition can be cancelled with the X in the toolbar; the page progress (x/y) is shown next to it.",
  ] },
  { id: "forms", icon: ClipboardPen, title: "Forms", lines: [
    "Form fields are highlighted in every tool (grey = read-only, fainter = filled; on screen only, not in the PDF or print). Hover or Tab shows an explanation; a click with select/text does not create a text box there.",
    "Fill in existing form fields directly with the form tool (O); Ctrl+S also saves from inside a field.",
    [ClipboardPen, "The form tool only fills in by default: clicking a box ticks it, clicking empty space does nothing. Switch “Edit fields” on to drag a rectangle → new field (text, check box, drop-down list)."],
    [TextCursorInput, "“Form from text” (pages menu): type the layout, it becomes a new page with fillable fields after the current one (several if needed; one undo step). `# Title` = heading, `Name: ___` = text field (more underscores = wider), `___{3}` = 3 lines, `[ ]`/`[x]` = check box, `( )`/`(x)` = radio buttons (one line = one group), `[A | B]` = list. Field name = label, `{name=…}` after the field overrides it."],
    "“Detect form fields” (form tool or pages menu; this page or whole document) suggests fields with dashed outlines: click one to change name, type or size, accept or reject it. “Accept all” is one undo step. Suggestions are dropped when the PDF changes.",
    "While editing: click a field → frame with 8 handles: drag a corner/edge to resize, the four-way arrow next to it moves, the bin (or Delete on boxes/lists) deletes. Ctrl+Z undoes every step.",
  ] },
  { id: "save", icon: FileOutput, title: "Save and Save as", lines: [
    [Save, "Save (Ctrl+S) writes into the same PDF; encrypted PDFs stay encrypted."],
    [FileOutput, "Save as (Ctrl+Shift+S): new target; the tab switches to the new file, the original stays unchanged. Optionally:"],
    [Flame, "Flatten: objects burned into the page, layers dropped. An export only – the tab stays on the original and unsaved changes stay unsaved."],
    [Lock, "Encrypt with password (AES-256); unchecked gives an unencrypted copy."],
    "A file that is open in another tab cannot be the “Save as” target.",
    [Printer, "Print (Ctrl+P): all pages in their current state, including unsaved changes; choose printer, page range and copies in the print dialog. Nothing is saved."],
  ] },
  { id: "undo", icon: Undo2, title: "Undo", lines: [
    [Undo2, "Undo (Ctrl+Z) and"],
    [Redo2, "Redo (Ctrl+Y) – per document, also across saving."],
  ] },
  { id: "session", icon: History, title: "Restore on start", lines: [
    "On start everything is as you closed it: window, view, sidebar, Split View, tabs, and per document page, zoom, layer and tool.",
    "Unsaved changes are backed up on this device while you work (not next to the PDF). After a crash the next start asks: Restore, Later or Discard. If the original has changed or is gone, the restored version can only be saved under a new name.",
    "This stays on this device only, never in the PDF. A missing file drops its tab (hint icon at the top); encrypted PDFs ask for the password.",
  ] },
  { id: "pen", icon: Hand, title: "Pen buttons and palm rejection", lines: [
    "Pen buttons: side button = select, eraser end = eraser; re-learn them in the settings.",
    "Shape recognition: rest the pen 0.5 s at the end of a stroke → line, straight arrow, root sign, triangle, rectangle or circle. Keep moving without lifting to resize it, lifting finishes; Ctrl+Z brings back the freehand stroke. Nearly straight strokes become a line; real curves (parabola, exponential …) are only smoothed, the course stays.",
    "Palm: a finger is ignored while the pen is down and 0.5 s after, or if the touch is wider than 40 px.",
    [Wrench, "Settings: view light/dark/system, pen buttons, smoothing (off = exactly as drawn) – applies to all pens."],
  ] },
];

const KEYS_ID = "keys";
const SOURCE = "https://github.com/felix-d-git/pdf-note";
/**
 * „Über / Lizenzen“ = Appropriate Legal Notices nach AGPL-3.0 §5(d): Copyright, keine Gewährleistung, Lizenz samt
 * §7-Erlaubnis (LICENSE-ADDITIONAL-PERMISSION.md), Quellcode, Lizenztexte (Ordner `licenses` aus scripts/licenses.mjs).
 * Adresse nur als Text – die App öffnet keine Netzwerkverbindung.
 */
const about = (dir: string | undefined): Chapter => T === STRINGS.de
  ? { id: "about", icon: Scale, title: "Über / Lizenzen", lines: [
    `PDF Note ${version} – Copyright (C) 2026 felix-d-git`,
    "Ohne jede Gewährleistung. PDF Note ist freie Software: Du darfst es unter den Bedingungen der GNU Affero General Public License v3.0 (nur diese Version) weitergeben und ändern.",
    "Zusätzliche Erlaubnis nach AGPL-3.0 §7: PDF Note darf zusammen mit dem Microsoft WebView2 Loader weitergegeben werden, ohne dessen Quellcode beizulegen (Text im Lizenzordner).",
    `Quellcode: ${SOURCE}/tree/v${version}`,
    `Lizenztexte von PDF Note und aller verwendeten Komponenten (MuPDF, Tauri, React, Schriften …): ${dir ?? "Ordner „licenses“ im Installationsordner"}`,
  ] }
  : { id: "about", icon: Scale, title: "About / licenses", lines: [
    `PDF Note ${version} – Copyright (C) 2026 felix-d-git`,
    "Without any warranty. PDF Note is free software: you may redistribute and modify it under the terms of the GNU Affero General Public License v3.0 (only this version).",
    "Additional permission under AGPL-3.0 section 7: PDF Note may be conveyed together with the Microsoft WebView2 Loader without its source code (text in the licenses folder).",
    `Source code: ${SOURCE}/tree/v${version}`,
    `License texts of PDF Note and all components it uses (MuPDF, Tauri, React, fonts …): ${dir ?? "folder “licenses” in the installation folder"}`,
  ] };
/** Zeilen der Werkzeug-Tabelle (aus derselben Liste wie die Werkzeugleiste) */
const toolRows = (): [LucideIcon, string, string][] => [
  ...TOOL_LABELS.map(([, icon, name, key]): [LucideIcon, string, string] => [icon, name, keyText(key)]),
  [BetweenHorizontalStart, T.space, ""], [SquareX, T.redact, ""], [Signature, T.sign, ""], [Signature, T.initials, ""], [ImagePlus, T.image, keyText(KEYS.image)],
];
/** Kürzel-Tabelle: jeder Eintrag aus `KEYS` */
const keyRows = (): [string, string][] => Object.entries(KEYS).map(([k, v]) => [T[k as keyof typeof KEYS], keyText(v)]);

const text = (c: Chapter) =>
  [c.title, ...c.lines.map((l) => (typeof l === "string" ? l : l[1])), ...(c.id === "tools" ? toolRows().flat() : [])].join(" ").toLowerCase();

function Row({ line }: { line: Line }) {
  if (typeof line === "string") return <p>{line}</p>;
  const [I, t] = line;
  return <p className="flex gap-2"><I size={16} aria-hidden className="mt-0.5 shrink-0 text-ink-2" />{t}</p>;
}

/** Hilfe-Seite (F1): Kapitel links, Suche, Werkzeug- und Kürzel-Tabelle aus `KEYS`/`TOOL_LABELS`; offline, folgt Sprache und Ansicht. */
export function Help({ onClose, onTour }: { onClose: () => void; onTour: () => void }) {
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const [licenses, setLicenses] = useState<string>();
  useReturnFocus(ref);
  useEffect(() => ref.current?.querySelector("input")?.focus(), []);
  // Installationsordner\licenses (ohne \\?\-Präfix); ohne Tauri (Tests) bleibt der allgemeine Hinweis
  useEffect(() => void resourceDir().then((d) => setLicenses(d.replace(/^\\\\\?\\/, "").replace(/[\\/]+$/, "") + "\\licenses"), () => {}), []);
  const all = T === STRINGS.de ? DE : EN;
  const keysTitle = T.keysTitle;
  const needle = q.trim().toLowerCase();
  const shown = [...all, { id: KEYS_ID, icon: Keyboard, title: keysTitle, lines: [] }, about(licenses)].filter(
    (c) => !needle || (c.id === KEYS_ID ? [keysTitle, ...keyRows().flat()].join(" ").toLowerCase() : text(c)).includes(needle));
  const go = (id: string) => ref.current?.querySelector(`#help-${id}`)?.scrollIntoView({ block: "start" });

  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-modal
      aria-label={T.help}
      className="fixed inset-0 z-40 flex bg-black/30 p-6 outline-none"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => {
        // Tasten erreichen die Fenster- und Dokument-Kürzel nicht
        e.stopPropagation();
        if (e.key === "Escape" || e.key === "F1") {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <div className="mx-auto flex min-h-0 w-full max-w-5xl overflow-hidden rounded-sm border border-line bg-surface text-sm text-ink shadow-raised">
        <nav className="flex w-60 shrink-0 flex-col gap-1 overflow-y-auto border-r border-line bg-sunken p-2">
          <input type="search" aria-label={T.helpSearch} placeholder={T.helpSearch} className={FIELD} value={q} onChange={(e) => setQ(e.target.value)} />
          {shown.map((c) => (
            <button key={c.id} type="button" className={BTN + " w-full justify-start px-2 text-left"} onClick={() => go(c.id)}>
              <c.icon size={16} aria-hidden className="shrink-0" />
              {c.title}
            </button>
          ))}
          {!shown.length && <p className="p-2 text-ink-3">{T.noHits}</p>}
          <div className="mt-auto pt-2">
            <IconBtn icon={CircleHelp} label={T.tourStart} text className={BTN + on(true) + " w-full px-2"} onClick={onTour} />
          </div>
        </nav>
        <div className="relative min-w-0 flex-1 overflow-y-auto p-6">
          <IconBtn icon={X} label={T.close} keys={KEYS.escape} className={BTN + " absolute top-2 right-2"} onClick={onClose} />
          {shown.map((c) => (
            <section key={c.id} id={`help-${c.id}`} className="mb-6 flex max-w-2xl flex-col gap-2">
              <h2 className="flex items-center gap-2 text-base font-semibold"><c.icon size={18} aria-hidden />{c.title}</h2>
              {c.id === "tools" && (
                <table className="w-full">
                  <tbody>
                    {toolRows().map(([I, name, key]) => (
                      <tr key={name} className="border-b border-line">
                        <td className="w-8 py-1"><I size={16} aria-hidden /></td>
                        <td>{name}</td>
                        <td className="font-mono text-xs text-ink-2">{key}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {c.lines.map((l, i) => <Row key={i} line={l} />)}
              {c.id === KEYS_ID && (
                <table className="w-full" data-keys>
                  <thead>
                    <tr className="text-left text-ink-2"><th className="py-1 font-normal">{T.action}</th><th className="font-normal">{T.key}</th></tr>
                  </thead>
                  <tbody>
                    {keyRows().map(([name, key]) => (
                      <tr key={name} className="border-b border-line"><td className="py-1">{name}</td><td className="font-mono text-xs text-ink-2">{key}</td></tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

type Cmd = keyof typeof KEYS;
/** nur als echte Taste sinnvoll (Zwischenablage, Pfeile, Esc, Menü am Zeiger) oder die Palette selbst */
const NO_CMD = new Set<Cmd>(["palette", "copy", "cut", "paste", "nudge", "escape", "menu"]);
/** Befehle der Palette aus `KEYS` (dieselbe Tabelle wie Hilfe und Tastatur); Suche über deutschen und englischen Namen */
export const commands = (q: string) => {
  const n = q.trim().toLowerCase();
  return (Object.keys(KEYS) as Cmd[]).filter((k) => !NO_CMD.has(k) && (!n || [STRINGS.de[k], STRINGS.en[k]].some((t) => t.toLowerCase().includes(n))));
};
/**
 * Befehl ausführen = sein Kürzel als Tastendruck ans Fenster → dieselben Handler wie die echte Taste (App, aktive DocView-Hälfte).
 * ponytail: ein Werkzeug-Buchstabe tippt in ein einzeln gewähltes Textfeld wie die echte Taste; eigene Befehls-IDs, falls das stört.
 */
export const runCmd = (k: Cmd) => window.dispatchEvent(new KeyboardEvent("keydown", { ...pressOf(combos(KEYS[k])[0] ?? ""), bubbles: true, cancelable: true }));

/** Befehlspalette (Strg+K): Suchfeld, Pfeiltasten + Enter, Klick; zeigt je Befehl das Kürzel. */
export function CmdPalette({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const list = commands(q);
  const sel = Math.min(at, list.length - 1);
  const run = (k: Cmd | undefined) => {
    onClose();
    if (k) runCmd(k);
  };
  return (
    <div role="dialog" aria-modal aria-label={T.palette} className="fixed inset-0 z-40 flex justify-center bg-black/30 pt-[15vh]" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="flex h-fit max-h-[60vh] w-full max-w-lg flex-col overflow-hidden rounded-sm border border-line bg-surface text-sm text-ink shadow-raised">
        <input
          autoFocus type="search" aria-label={T.paletteSearch} placeholder={T.paletteSearch} className={FIELD + " m-2"} value={q}
          onChange={(e) => (setQ(e.target.value), setAt(0))}
          onKeyDown={(e) => {
            // Tasten erreichen die Fenster- und Dokument-Kürzel nicht
            e.stopPropagation();
            const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
            if (d) setAt((sel + d + list.length) % Math.max(list.length, 1));
            else if (e.key === "Enter") run(list[sel]);
            else if (e.key === "Escape") onClose();
            else return;
            e.preventDefault();
          }}
        />
        <ul role="listbox" aria-label={T.palette} className="overflow-y-auto pb-1">
          {list.map((k, i) => (
            <li key={k} role="option" aria-selected={i === sel} className={`flex cursor-default justify-between gap-4 px-3 py-1 ${i === sel ? "bg-raised text-ink" : "text-ink-2"}`}
              onPointerMove={() => setAt(i)} onClick={() => run(k)}>
              <span>{T[k]}</span><span className="font-mono text-xs">{keyText(KEYS[k])}</span>
            </li>
          ))}
          {!list.length && <li className="px-3 py-1 text-ink-3">{T.noCmd}</li>}
        </ul>
      </div>
    </div>
  );
}
