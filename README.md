# PDF Note

Lokaler PDF-Editor für Windows (Tauri), 100 % offline. Jede PDF bearbeiten, mit Notizseiten erweitern, als Notizbuch nutzen – alles bleibt in der PDF, keine Zusatzdateien.

![Rundgang: am Rand schreiben, markieren, Form-Erkennung, karierte Seite einfügen, speichern](docs/readme/hero.gif)

## So funktioniert's

![Architektur: React-Oberfläche in WebView2 spricht per Tauri-IPC mit dem Rust-Kern (MuPDF, lokale OCR, AES-256, Schwärzen), der alles in einer einzigen PDF-Datei speichert – ohne Netzwerkzugriff](docs/readme/architecture.svg)

Die Oberfläche (React/TypeScript in WebView2) zeichnet Striche und Formen, der Rust-Kern rendert die Seiten mit MuPDF und schreibt beim Speichern alles in die PDF selbst: Notizen als Annotationen, Ebenen als optionale Inhalte, eingefügte Seiten als echte Seiten. Andere PDF-Programme zeigen deine Notizen ebenfalls; PDF Note öffnet sie wieder bearbeitbar. Die App hat keinen Netzwerkzugriff.

## Funktionen

### Mit Stift schreiben wie auf Papier

Stift und Maus haben je ein eigenes Werkzeug: der Stift schreibt, die Maus wählt aus. Q/W/E wechseln die Stiftfarbe, ein Textmarker rastet auf die Textzeile ein. Lässt du den Stift am Ende eines Strichs kurz ruhen, wird daraus eine saubere Form: Linie, Pfeil, Rechteck, Kreis, Dreieck.

![Handschrift, Textmarker und Form-Erkennung](docs/readme/handschrift.gif)

### Formen, Koordinatensysteme, 3D-Körper

Achsen (xy oder xyz) und Schrägbilder von Quader, Würfel, Zylinder und Kugel lassen sich aufziehen. Mit dem Auswahl-Werkzeug verschiebst du sie, die Griffe ändern die Größe, der runde Griff dreht. Eine Mini-Leiste bietet Kopieren, Ausschneiden, Löschen und Stil.

![Koordinatensystem und 3D-Körper aufziehen und skalieren](docs/readme/formen.gif)

### Seiten und Notizbuch

Seiten fügst du leer, liniert, kariert oder mit Punkten ein. Auch ganze PDFs und Bilder lassen sich als Seiten anhängen. In der Seitenleiste ziehst du Seiten in eine neue Reihenfolge, drehst oder löschst sie. Klicken und tippen erzeugt ein Textfeld.

![Karierte Seite einfügen, tippen und mit dem Stift weiterschreiben](docs/readme/seiten.gif)

### Markdown, Formeln und Originaltext

Eine Markdown-Seite nimmt Überschriften, Listen und Formeln auf. Text der Original-PDF änderst du per Doppelklick direkt.

![Markdown-Seite mit Formel einfügen, Originaltext per Doppelklick ändern](docs/readme/markdown.gif)

### Bilder und Schwärzen

Bilder fügst du per Strg+V, Ziehen oder Taste I ein, schneidest sie zu und drehst sie. Schwärzen entfernt den Inhalt echt aus der PDF, nicht nur überdeckt.

![Bild einfügen, zuschneiden, drehen und eine IBAN schwärzen](docs/readme/bilder.gif)

### Tabs, Split View, Suche

Mehrere PDFs liegen in Tabs, zwei davon nebeneinander im Split View. Strg+F durchsucht den Text, Enter springt zum nächsten Treffer.

![Zwei PDFs nebeneinander, Volltextsuche](docs/readme/tabs.gif)

### Außerdem

- **Ebenen 1/2/3:** Original-PDF, Formen/Bilder, Handschrift/Text – Auswählen und Radieren wirken nur auf der aktuellen Ebene.
- **Unterschrift/Initialen**, **Tags** (Wichtig/Frage/Aufgabe) mit Übersicht, **Anker-Links** zwischen Stellen.
- **Texterkennung (OCR)** lokal, **Formulare** ausfüllen und neue Felder anlegen.
- **Drucken** (Strg+P): alle Seiten samt ungespeicherter Änderungen, ohne zu speichern.
- **Speichern** in dieselbe PDF, „Speichern unter“ wahlweise eingebrannt oder mit Passwort (AES-256).
- **Rückgängig** je Dokument, auch über das Speichern hinweg; beim Start ist alles wie beim Schließen.
- Hell/Dunkel, Stifttasten, Handballen-Erkennung, Glättung einstellbar.

### Animationen neu aufnehmen

Die GIFs entstehen per Skript aus der echten Oberfläche: Vite liefert das Frontend aus, ein simuliertes Backend zeichnet die erfundenen Demo-PDFs, Edge wird per Playwright gesteuert.

```powershell
cd scripts/readme-demo; npm install; npm run record
```

Einzelne Szene: `npm run record -- seiten` (Szenen: `hero`, `handschrift`, `formen`, `seiten`, `markdown`, `bilder`, `tabs`). Neue Szenen kommen als `scenes/<name>.mjs` dazu, Backend-Erweiterungen als `mock-<name>.js`.

## Lizenz

Copyright (C) 2026 felix-d-git

GNU Affero General Public License v3.0 (nur diese Version, `AGPL-3.0-only`) – siehe [LICENSE](LICENSE). Ohne jede Gewährleistung.
Zusätzliche Erlaubnis nach §7 für das Linken mit Microsofts WebView2 Loader: [LICENSE-ADDITIONAL-PERMISSION.md](LICENSE-ADDITIONAL-PERMISSION.md).
Lizenzen von Abhängigkeiten (u. a. MuPDF, AGPL-3.0; Schriften Manrope/IBM Plex Mono, SIL OFL 1.1; URW-Schriften, SIL OFL 1.1 oder AGPL-3.0 mit Font-Ausnahme) werden in `THIRD-PARTY-NOTICES.md` geführt, die Lizenztexte liegen in `THIRD-PARTY-LICENSES/`.

Der Installer enthält im Ordner `licenses` die Lizenztexte aller ausgelieferten Komponenten; `npm run tauri build` erzeugt sie bei jedem Build neu (`scripts/licenses.mjs`, braucht einmalig `cargo install cargo-about --locked --features cli`). Quellcode-Angebot nach AGPL-3.0 §6: [SOURCE.md](SOURCE.md) – jedes Release verlinkt seinen Quellstand und trägt die MuPDF-C-Quellen (`mupdf-sys`) als Asset.

Verteilte Installer kommen nur aus der CI: lokale Builds enthalten Build-Pfade (Cargo-Registry, MuPDF `__FILE__`) und den Windows-Benutzernamen; `scripts/laufzeit-check.ps1` meldet das.
