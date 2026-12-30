# Lizenz-Audit PDF Note

> **Datierter Stichtagsbericht.** Befunde, Zahlen und Versionsangaben gelten für den jeweils genannten Prüftag und werden nicht fortgeschrieben. Die Statusspalte der Risiko-Matrix ist zuletzt am 2026-12-24 (v1.4.1) nachgezogen. Maßgeblich für eine ausgelieferte Version sind die beim Build erzeugten Listen im Installer (`licenses/`).

Stand: 2026-10-27 · Issues: #4 (Sammel-Issue) mit #7–#14 · geprüfter Commit: `9e3b436` (`master` = `second`) · Version 1.2.0 · Nachtrag 2026-10-27: R3 entschieden (#9), Y4 geklärt (#11) · Nachtrag 2026-11-03: Voll-Audit (#20, #21), siehe „Nachtrag 2026-11 – Voll-Audit“ · Nachtrag 2026-11-14: Copyleft-Übersicht (#20), RY1–RY5 behoben, Lizenz-Kurzfassungen und kommerzielle Bewertung (#21, #32) · Nachtrag 2026-12-14: Inventar nach Dependabot-Updates (#53), Herkunftshinweise im eigenen Code (#52)
Ziel der Veröffentlichung: Repo öffentlich + Windows-Installer (NSIS) als GitHub-Release.

> Dies ist eine technische Compliance-Analyse, keine Rechtsberatung. Punkte mit **UNKLAR** brauchen eine manuelle (ggf. juristische) Prüfung.

## Ergebnis in einem Satz (Stand des ersten Prüftags, 2026-10-27)

Die Projektlizenz **AGPL-3.0-only** ist mit allen gefundenen Komponenten kompatibel – es gibt **keinen Copyleft-Konflikt im Quellcode**. Die Risiken liegen bei den **Pflichten der Binärverteilung**: Der Installer enthält keine Drittanbieter-Lizenztexte, es fehlt ein Quellcode-Angebot nach AGPL §6, und Microsofts quelloffen nicht verfügbare `WebView2LoaderStatic.lib` wird statisch in die AGPL-Binary gelinkt (als System Library eingeordnet, bewusst akzeptiertes Restrisiko – R3).

**Stand 2026-12-24:** Lizenzsammlung, Quellcode-Angebot und „Über / Lizenzen“ sind umgesetzt. Bestehen bleiben das akzeptierte Restrisiko R3 und die „Offenen Fragen“ weiter unten.

## Risiko-Matrix

Die Befundspalte beschreibt den Zustand am Prüftag, die Statusspalte den Stand heute.

| ID | Stufe | Befund | Status |
|---|---|---|---|
| R1 | 🔴 RED | Installer liefert außer `LICENSE` (AGPL) und `tessdata/LICENSE` **keine** Lizenztexte/Copyright-Hinweise der ~240 gebündelten Komponenten mit (MIT, BSD, ISC, Apache-2.0, OFL-1.1, Unicode-3.0, MPL-2.0, Zlib, IJG …). Das JS-Bundle enthält 0 Lizenzkommentare (Minifier entfernt sie). Verstoß gegen die Bedingung „copyright notice and permission notice shall be included“ bei jeder Binärweitergabe. | erledigt (#7: `scripts/licenses.mjs` erzeugt die Sammlung beim Build, CI prüft sie im Installer) |
| R2 | 🔴 RED | **AGPL §6 – Corresponding Source** für jede Binär-Weitergabe: Repo ist privat, Releases verweisen nicht auf den Quellstand, MuPDF-C-Quellen kommen über `mupdf-sys` von crates.io. Muss vor der ersten öffentlichen Installer-Weitergabe gelöst sein. | erledigt (#16: Repo öffentlich, Release-Notiz mit Quell-Tag, Release-Assets SOURCE.md + MuPDF-Quellen) |
| R3 | 🟡 YELLOW (akzeptiert) | `webview2-com-sys` linkt unter MSVC Microsofts **`WebView2LoaderStatic.lib`** (SDK 1.0.3800.47, BSD-artig, nur Binär) **statisch** in die Binary. AGPL §1/§6 verlangt Quellcode für das Gesamtwerk außer „System Libraries“. Der Loader dient nur dazu, die WebView2-Laufzeit von Windows zu nutzen (§1 (b) erfüllt). Strittig ist nur §1 (a), weil er mit dem SDK und nicht mit der Laufzeit kommt. Entscheidung: als System Library behandeln, Restrisiko gering; zusätzliche Erlaubnis nach §7 für den eigenen Code. | entschieden → #9, siehe „Entscheidung R3“ |
| Y1 | 🟡 YELLOW | `mupdf-sys` baut unter MSVC die **gesamte** `libmupdf`/`libthirdparty` (msbuild ignoriert die `make`-Feature-Schalter). Bisher nicht genannt: zxing-cpp (Apache-2.0), zint (BSD-3-Clause), gumbo-parser (Apache-2.0), MuJS (ISC), extract (AGPL-3.0), brotli (MIT), Leptonica-Lizenztext fehlt im Crate. Was der Linker tatsächlich übernimmt, ist **UNKLAR**. | erledigt (#10: Linkmap, siehe „Nachtrag 2026-12-24“) |
| Y2 | 🟡 YELLOW | FreeType als „FTL“ aufgeführt. Die FTL ist wegen der Werbeklausel **mit der GPLv2 unvereinbar** (mit GPLv3/AGPLv3 laut FreeType vereinbar); gewählt ist die Alternative **GPL-2.0-or-later**. | erledigt (#14) |
| Y3 | 🟡 YELLOW | Transitive Rust-Crates fehlen in `THIRD-PARTY-NOTICES.md`, darunter **MPL-2.0** (`cssparser`, `selectors`, `dtoa-short`, `option-ext` – MPL §3.2 verlangt Hinweis auf Bezugsquelle des Quellcodes), **Unicode-3.0** (ICU4X), BSD-3-Clause, Zlib, `tao` (nur Apache-2.0). | erledigt (#14; Volltexte über #7) |
| Y4 | 🟢 GREEN (geklärt) | URW-Base-14-Schriften werden **vollständig in Nutzer-PDFs eingebettet** (Textbearbeitung, Notizbuch, OCR-Ebene). Am Original belegt: `OFL-1.1 OR (AGPL-3.0-only WITH PS-or-PDF-font-exception-20170817)`. Beide Lizenzen erlauben das Einbetten, ohne dass die AGPL auf das Dokument übergreift. Lizenztexte in `THIRD-PARTY-LICENSES/`. | geklärt (#11), siehe „Ergebnis Y4“; Texte werden ausgeliefert |
| Y5 | 🟡 YELLOW | AGPL §5(d): Programme mit interaktiver Oberfläche sollen „Appropriate Legal Notices“ anzeigen (Copyright, keine Gewährleistung, Lizenz, Weg zum Lizenztext). Die App hat kein „Über/Lizenzen“. | erledigt (#12: Hilfe → „Über / Lizenzen“) |
| Y6 | 🟡 YELLOW | Kein Copyright-Vermerk des Projekts (weder `README`, `LICENSE` noch Quelltext). | erledigt (#14) |
| Y7 | 🟡 YELLOW | `spikes/ink-test.html` enthält perfect-freehand inline, aber nur „MIT, (c) …“ statt des vollständigen MIT-Hinweises. | erledigt (#14; `spikes/` inzwischen entfernt) |
| Y8 | 🟡 YELLOW | AGPL §5(a): geänderte Datei `vendor/mupdf/src/device/native.rs` ohne Änderungsvermerk/Datum; `PATCH.md` ohne Datum. | erledigt (#14) |
| Y9 | 🟡 YELLOW (UNKLAR) | Herkunft des App-Icons (`src-tauri/icons/*`) war nicht dokumentiert. Icon ersetzt durch eigenes, mit Google Gemini erzeugtes Logo; Herkunft in `THIRD-PARTY-NOTICES.md` (App-Icon). | erledigt → #13 |
| Y10 | 🟡 YELLOW | IJG-Lizenz (libjpeg) verlangt in der Dokumentation den Satz „This software is based in part on the work of the Independent JPEG Group“. Fehlte. | erledigt (#14) |
| G | 🟢 GREEN | Alle übrigen Komponenten: permissiv bzw. AGPL-kompatibel, keine Lizenz fehlt, keine NC/proprietären Lizenzen im Quellbaum. Dev-Abhängigkeiten (u. a. `lightningcss` MPL-2.0, `caniuse-lite` CC-BY-4.0) werden nicht ausgeliefert. Spikes (`pdfium-render`, PDFium) werden nicht ausgeliefert. | – |

## Phase 1 – Inventar

**Meta-Dateien**
- `LICENSE`: vollständiger AGPL-3.0-Text, `package.json`/`Cargo.toml`: `AGPL-3.0-only` – konsistent.
- `README.md`: verweist auf `LICENSE` und `THIRD-PARTY-NOTICES.md`; kein Copyright-Vermerk (→ Y6).
- `THIRD-PARTY-NOTICES.md`: gepflegt, listet aber nur direkte Abhängigkeiten (→ Y1, Y3).
- Kein `NOTICE`, keine SPDX-Header in eigenen Quelldateien (0 Treffer) – für AGPL nicht vorgeschrieben.
- `tauri.conf.json`: `bundle.licenseFile = ../LICENSE` (im NSIS-Installer angezeigt), `bundle.resources = resources/tessdata/*` (enthält `tessdata/LICENSE`). Sonst gehen keine Lizenzdateien in den Installer (→ R1).

**Paketmanager**
| Quelle | Umfang |
|---|---|
| `src-tauri/Cargo.lock` | 218 Crates (Stand 2026-12-14; Windows/MSVC, normal; davon 138 gelinkt, 80 nur Proc-Macros und deren Abhängigkeiten) + 27 reine Build-Crates |
| `package-lock.json` | 304 Einträge (Stand 2026-12-14), davon 19 ohne `dev`-Flag, 10 tatsächlich im `dist`-Bundle |
| `spikes/*/Cargo.lock` | Wegwerf-Spikes, nicht ausgeliefert |

**Vendor / inline / native Bibliotheken**
| Pfad | Inhalt | Lizenz |
|---|---|---|
| `vendor/mupdf/` | mupdf-rs 0.8.0 (messense), 1 Zeile gepatcht | AGPL-3.0, `LICENSE` + `PATCH.md` vorhanden |
| `mupdf-sys` 0.8.0 (crates.io) | MuPDF-C-Quellen (Artifex) + `thirdparty/` | AGPL-3.0 + Drittlizenzen (Y1) |
| `webview2-com-sys` 0.39.1 | `WebView2LoaderStatic.lib` (Microsoft, Binär; bitidentisch mit NuGet `Microsoft.Web.WebView2` 1.0.3800.47) | Microsoft WebView2-SDK-Lizenz (BSD-artig, `THIRD-PARTY-LICENSES/webview2-sdk-LICENSE.txt`), **kein Quellcode** (R3, akzeptiert) |
| `spikes/ink-test.html` | perfect-freehand 1.2.3 inline | MIT (Y7) |

Gebaute MuPDF-Drittbibliotheken unter MSVC (`platform/win32/libmupdf.vcxproj` + Projekt-Referenzen): FreeType, HarfBuzz, jbig2dec, lcms2(mt), libjpeg, OpenJPEG, zlib, brotli, gumbo-parser, MuJS, extract, Tesseract, Leptonica, zxing-cpp, zint. Feature-Defines: `FZ_ENABLE_XPS/SVG/CBZ/IMG/HTML/EPUB/JS/BROTLI/DOCX_OUTPUT = 0`, `FZ_ENABLE_BARCODE = 1` (Default). **Korrektur 2026-11 (M1):** FB2/MOBI/TXT/Office bleiben unter MSVC an und damit die HTML-Engine samt Silbentrennung (`hyph-all.zip`); `FZ_ENABLE_HYPHEN = 0` setzt jetzt `.cargo/config.toml` (`_CL_`). Die Fonts `han/droid/noto/sil` entfernt `mupdf-sys` aus `libresources`; es bleiben die URW-Base-14-Fonts.

**Nicht-Code-Assets**
| Asset | Herkunft | Lizenz | Status |
|---|---|---|---|
| `src-tauri/resources/tessdata/{deu,eng}.traineddata` | tesseract-ocr/tessdata_fast 4.1.0 | Apache-2.0, `LICENSE` liegt bei und wird ausgeliefert | 🟢 |
| Manrope (Variable), IBM Plex Mono 400/500 (woff/woff2 im `dist`) | Fontsource | OFL-1.1 – Lizenztext muss mitgeliefert werden | 🟡 → R1 |
| URW Nimbus Sans/Roman/Mono PS, Standard Symbols PS, Dingbats, NimbusBoxes | MuPDF `resources/fonts/urw` | OFL-1.1 OR (AGPL-3.0-only WITH PS-or-PDF-font-exception-20170817) – Lizenztext muss mitgeliefert werden | 🟢 Y4 → R1 |
| MathJax-TeX-Fontdaten | `mathjax-full` 3.2.2 | Apache-2.0 | 🟢 → R1 |
| Lucide-Icons (Tree-Shaking) | `lucide-react` 1.x | ISC; ein Teil aus Feather (MIT) | 🟢 → R1 |
| App-Icon `src-tauri/icons/*` | eigenes Werk (KI-generiert mit Gemini) | AGPL-3.0-only | 🟢 Y9 |

## Phase 2 – Kategorisierung (ausgelieferte Komponenten)

| Kategorie | Komponenten |
|---|---|
| Permissiv | ~210 Rust-Crates (MIT, Apache-2.0, MIT OR Apache-2.0, BSD-2/3, ISC, Zlib, 0BSD, CC0/MIT-0, Unlicense OR MIT, Unicode-3.0); npm: React, React DOM, scheduler, Zod, lucide-react, @tauri-apps/*, mathjax-full; C: HarfBuzz, lcms2, libjpeg (IJG), OpenJPEG, zlib, brotli, gumbo, MuJS, zxing-cpp, zint, Tesseract, Leptonica; Tesseract-Modelle; NSIS-Installer-Stub (zlib/libpng-Lizenz) |
| Weak Copyleft | MPL-2.0: `cssparser`, `cssparser-macros`, `dtoa-short`, `selectors`, `option-ext` (keine „Incompatible With Secondary Licenses“-Markierung → mit AGPL kombinierbar) |
| Strong Copyleft | AGPL-3.0-or-later: MuPDF-C-Code, jbig2dec; AGPL-3.0 (Altkennung bzw. nur Lizenztext): `mupdf`, `mupdf-sys`, extract; FreeType (gewählt: GPL-2.0-or-later) |
| Schrift | OFL-1.1: Manrope, IBM Plex Mono, URW-Base-14 (wahlweise AGPL-3.0 mit PS/PDF-Font-Ausnahme) |
| Proprietär / binär ohne Quelle | `WebView2LoaderStatic.lib` (Microsoft, BSD-artige Lizenz, kein Quellcode) – R3 (akzeptiert) |
| Ohne Lizenz / UNKLAR | – (App-Icon Y9 geklärt) |

## Phase 3 – Kompatibilität

- **Copyleft-Infektion:** Das Projekt ist selbst AGPL-3.0-only – die AGPL von MuPDF erzwingt nichts, was nicht ohnehin gilt. Konsequenz: der **gesamte** Quellcode muss bei jeder Weitergabe der Binary verfügbar sein (R2). §13 (Netzwerknutzung) ist für eine Offline-Desktop-App ohne Server nicht einschlägig.
- **Apache-2.0 + AGPL-3.0:** kompatibel (GPLv3-Familie). Kein GPL-2.0-only im Baum.
- **FreeType:** FTL ist mit GPLv2 unvereinbar (mit GPLv3 vereinbar) → GPL-2.0-or-later-Option gewählt (Y2, im PR dokumentiert).
- **MPL-2.0:** dateibasiertes Copyleft, AGPL ist zulässige „Secondary License“ → kompatibel; Pflicht: Hinweis, dass der MPL-Quellcode verfügbar ist (Y3).
- **OFL-1.1:** Fonts dürfen gebündelt werden, nicht einzeln verkauft; Lizenz + Copyright müssen beiliegen (R1). Die OFL greift nicht auf die Software über.
- **Unicode-3.0, Zlib, 0BSD, CC0, Unlicense:** permissiv, kompatibel.
- **Dual-/Multi-Lizenzen** (`MIT OR Apache-2.0` usw.): es darf eine gewählt werden; Empfehlung: beide Texte mitliefern.
- **Microsoft WebView2 Loader:** die Lizenz selbst ist GPL-kompatibel, es fehlt nur der Quellcode. Einzige Stelle, an der eine Unvereinbarkeit mit der AGPL denkbar ist – eingeordnet als System Library, siehe „Entscheidung R3“.
- **URW-Schriften in erzeugten PDFs:** OFL-1.1 bzw. die PS/PDF-Font-Ausnahme lassen eingebettete Schriften nicht auf das Dokument übergreifen (Y4).
- **Unlizenzierter Code:** keiner gefunden; alle 218 Crates und alle npm-Pakete haben ein SPDX-Feld (7 Windows-Crates, u. a. `webview2-com*`, ohne Lizenzdatei auf oberster Ebene).

## Phase 4 – Pflichten-Check

Ersetzt durch „Pflichten bei Weitergabe des Installers“ weiter unten (dort der erfüllte Stand).

## Phase 5 – Deliverables

SBOM-Auszug, Action Plan und Vorlagen vom Prüftag sind gestrichen: alle Aktionen sind umgesetzt (Risiko-Matrix), die Listen erzeugt der Build, die Vorlagen sind heute `SOURCE.md` und `src-tauri/about.toml`. Der alte Text steht in der Git-Historie.

## Entscheidung R3 – Microsoft WebView2 Loader (#9)

Entschieden 2026-10-27: **Option 1 – den Loader als System Library behandeln und das Restrisiko bewusst akzeptieren.** Für den eigenen Code gilt zusätzlich die Erlaubnis in `LICENSE-ADDITIONAL-PERMISSION.md`.

### Befund (am Original geprüft)

- `webview2-com-sys` 0.39.1 enthält `x64/`, `x86/` und `arm64/WebView2LoaderStatic.lib`. Laut SHA-256 sind sie **bitidentisch** mit dem NuGet-Paket `Microsoft.Web.WebView2` **1.0.3800.47** (x64: `89c6b872…`). Die Prüfsumme der Crate stimmt mit `Cargo.lock` überein.
- Unter MSVC linkt `src/lib.rs` die Bibliothek mit `link(name = "WebView2LoaderStatic", kind = "static")`. `WebView2Loader.dll` wird nicht ausgeliefert.
- **Lizenz:** `LICENSE.txt` im NuGet-Paket, inhaltlich BSD-3-Clause („Copyright (C) Microsoft Corporation. All rights reserved.“). Weitergabe als Binärdatei ist erlaubt, wenn Copyright, Bedingungen und Haftungsausschluss in der Dokumentation wiedergegeben werden. Die Lizenz ist GPL-kompatibel, es fehlt nur der Quellcode. Kopie: `THIRD-PARTY-LICENSES/webview2-sdk-LICENSE.txt`. Die Crate selbst nennt nur „MIT“ und enthält keinen Microsoft-Lizenztext.
- **Inhalt:** Laut den Strings in der `.lib` enthält sie nur Microsoft-Code (`edge_embedded_browser/client/win/loader_impl.cc`, `environment_helper.cc` u. a.). Die Fremdkomponenten aus `NOTICE.txt` des SDK (Antlr, StringTemplate) gehören zu `wv2winrt` und stecken nicht im Loader.
- **Funktion:** Der Loader sucht die installierte WebView2-Laufzeit (Registry `EdgeUpdate\ClientState`) und startet `EmbeddedBrowserWebView.dll`. wry 0.57 ruft davon nur `CreateCoreWebView2EnvironmentWithOptions` und `GetAvailableCoreWebView2BrowserVersionString` auf.
- **Betroffen ist nur die Binärverteilung:** Repo und Quellcode-Release enthalten den Loader nicht, er kommt erst beim Bauen über crates.io dazu.

### Rechtliche Einordnung (AGPL-3.0 §1)

> The "System Libraries" of an executable work include anything, other than the work as a whole, that (a) is included in the normal form of packaging a Major Component, but which is not part of that Major Component, and (b) serves only to enable use of the work with that Major Component […]. A "Major Component" […] means a major essential component (kernel, window system, and so on) of the specific operating system […]

| Merkmal | Bewertung |
|---|---|
| WebView2-Laufzeit als „Major Component“ | vertretbar: fester Bestandteil von Windows 11, auf Windows 10 breit vorinstalliert, Windows-eigene Komponenten nutzen sie |
| (b) dient nur der Nutzung dieser Komponente | erfüllt: der Loader findet und startet die Laufzeit, sonst nichts |
| (a) in der üblichen Verpackung der Komponente enthalten | **Schwachpunkt:** er kommt mit dem SDK, nicht mit der Laufzeit. Das Gegenargument: Mit statischen Bibliotheken aus Windows-SDK und MSVC ist es genauso, und GPL-Programme linken sie üblicherweise, ohne dass das als Verstoß gilt. |

Die Freiheit, die das Copyleft schützt, bleibt erhalten: Jeder kann den Quellcode ändern und mit demselben frei erhältlichen SDK (automatisch über crates.io) neu bauen. Eine eindeutige Rechtslage gibt es trotzdem nicht.

Die MSVC-Laufzeit (VC-Runtime) ist über `static_vcruntime` 3.0.0 (MIT OR Apache-2.0 OR Zlib, Build-Crate) statisch gelinkt; die Laufzeit selbst stammt von Microsoft (Visual-Studio-Build-Tools), die Crate steuert nur den Linker-Schalter. Sie wird wie der Loader behandelt (Microsoft-Komponente, kein Quellcode).

### Verworfene Alternativen

- **Quelloffener Loader** (`jchv/OpenWebView2Loader`, ISC, 9 Commits, der Autor empfiehlt selbst den offiziellen Loader; der eingebaute Loader von `webview/webview`, MIT): Es gibt keine fertige Rust-Crate. Nötig wären ein Patch von `webview2-com-sys` und ein eigener Nachbau. Das widerspricht `GRUNDSAETZE.md` §4 („eine Bibliothek nachzubilden nicht“, „kein übernommener Fremdcode“). Außerdem hinge er an der **undokumentierten** internen Funktion `CreateWebViewEnvironmentWithOptionsInternal` von `EmbeddedBrowserWebView.dll`.
- **Bei Artifex nachfragen:** Eine Antwort deckt nur Artifex ab, nicht die Autoren von mupdf-rs oder FreeType, und eine formlose Auskunft ist keine Lizenz. Kann später nachgeholt werden, falls gewünscht.

### Risikoabschätzung

**Wer könnte etwas geltend machen?** Nur Rechteinhaber an Copyleft-Code in der Binary: Artifex (MuPDF, jbig2dec, extract), die Autoren von mupdf-rs (`mupdf`, `mupdf-sys`) und das FreeType-Projekt (GPL-2.0-or-later gewählt). Microsoft nicht: Dessen Lizenz ist erfüllt, *sobald* der Lizenztext mitgeliefert wird (R1). Nutzer und Dritte haben keine eigenen Ansprüche.

| Szenario | Wahrscheinlichkeit | Folge |
|---|---|---|
| 1. Niemand beanstandet etwas | sehr hoch | keine |
| 2. Formloser Hinweis eines Rechteinhabers (E-Mail, Issue) | gering | **AGPL §8 Abs. 4:** War es der erste Hinweis dieses Rechteinhabers und wird der Verstoß binnen **30 Tagen** behoben, gilt die Lizenz **dauerhaft** wieder. Abhilfe: Installer aus den Releases nehmen (der Quellcode ist nicht betroffen und bleibt online), danach mit dem Rechteinhaber klären oder umbauen. Kosten: keine. |
| 3. Förmliche Abmahnung durch einen Anwalt (in Deutschland üblicher Weg; die GPL ist hier gerichtlich durchsetzbar, LG München I, Az. 21 O 6123/04, 2004) | sehr gering | Gefordert werden Unterlassungserklärung (meist mit Vertragsstrafe) und Erstattung der Anwaltskosten. §8 beseitigt diese Ansprüche nicht automatisch. Bei einer ersten Abmahnung einer **natürlichen Person, die nicht gewerblich handelt**, deckelt § 97a Abs. 3 UrhG den Gegenstandswert für die Anwaltskosten auf 1.000 € (Gebühr im niedrigen dreistelligen Bereich; Ausnahme bei Unbilligkeit). Eine Unterlassungserklärung nicht ungeprüft unterschreiben. |
| 4. Schadensersatz für die vergangene Verbreitung | äußerst gering | §8 regelt nur die Zukunft. Theoretisch wäre eine Lizenzanalogie denkbar (Artifex hat in den USA gegen ein kommerzielles Produkt geklagt: Artifex v. Hancom, 2017, Vergleich 2018). Bei einer kostenlosen, quelloffenen App ohne Erlös ist der Schaden gering und eine solche Klage unrealistisch. |

**Gesamtbewertung:** Das Restrisiko ist **gering, aber nicht null**. Realistisch ist allenfalls Szenario 2, und das kostet nichts. Szenario 3 wäre der ungünstige Fall mit überschaubaren Kosten. Deshalb 🟡 statt 🔴.

**Die Einschätzung gilt nur unter diesen Bedingungen:**
1. **R1 (#7)** ist vor dem ersten öffentlichen Installer erledigt, insbesondere der Microsoft-Lizenztext. Ohne ihn verletzt der Installer klar die Microsoft-Lizenz und die übrigen Attributionspflichten; das ist dann keine Grauzone mehr.
2. **R2 (#8)** ist erledigt (Quellcode-Angebot). Ein klarer AGPL-Verstoß an anderer Stelle würde jede Kulanz zunichtemachen.
3. Die Verbreitung bleibt **nicht gewerblich**, kostenlos und ohne Werbung. Sonst entfällt der Deckel aus § 97a Abs. 3 UrhG, und die Interessenlage der Rechteinhaber ändert sich.
4. Hinweise sind erreichbar (GitHub-Issues offen) und werden **sofort** bearbeitet.
5. Bei jedem Update von `webview2-com-sys` werden SDK-Version und Lizenztext neu geprüft.

**Notfallplan bei Hinweis oder Abmahnung:** (1) Am selben Tag die Installer-Assets aus allen Releases entfernen. (2) Den Eingang bestätigen und die Abhilfe mitteilen. (3) Eine Abmahnung bzw. Unterlassungserklärung vor der Unterschrift prüfen lassen (ggf. modifizierte Erklärung). (4) Danach entscheiden: Erlaubnis beim Rechteinhaber einholen oder einen quelloffenen Loader einbauen.

## Ergebnis Y4 – URW-Schriften (#11)

Geklärt 2026-10-27. Lizenz der URW-Base-14-Schriften in MuPDF: **`OFL-1.1 OR (AGPL-3.0-only WITH PS-or-PDF-font-exception-20170817)`**.

**Belege**
- **Font-Ausnahme:** `LICENSE` in ArtifexSoftware/urw-base35-fonts (Commit `9927f3c`, 2017-08-17) – „As a special exception, permission is granted to include these font programs in a Postscript or PDF file that consists of a document that contains text to be displayed or printed using this font, regardless of the conditions or license applying to the document itself.“ SPDX führt den Text als `PS-or-PDF-font-exception-20170817` mit Verweis auf diese Datei. Kopie: `THIRD-PARTY-LICENSES/URW-Base35-AGPL-Font-Exception.txt`.
- **OFL-1.1:** MuPDF upstream enthält `resources/fonts/urw/OFL.txt` (seit Commit `2514431`, 2016): „Copyright 2016 by (URW)++ Design & Development. This Font Software is licensed under the SIL Open Font License, Version 1.1.“ In der Crate `mupdf-sys` fehlt die Datei. URW hat die Version-2.0-Schriften 2017 zusätzlich unter OFL-1.1 (ohne Reserved Font Name) und LPPL-1.3c veröffentlicht. Das Original-Repo `URWTypeFoundry/Core_35` ist gelöscht; belegt über das Archiv `twardoch/urw-core35-fonts`. Kopie: `THIRD-PARTY-LICENSES/URW-Base35-OFL-1.1.txt`.
- **Herkunft der Schriften in MuPDF:** Die `.cff`-Dateien in `mupdf-sys` 0.8.0 tragen Version `1.00` und „Copyright 2014 by (URW)++ Design & Development“, identisch mit `urw-base35-fonts`. MuPDF-Commit `72aaafb` (2018): „Update base 14 fonts to URW++ release from 2017-07-27“; die AFM-Dateien dort tragen „Creation Date: 7/27/2017“. `NimbusSans-Regular.t1` ist im Core-35-Archiv und in `urw-base35-fonts` bitidentisch. MuPDF erzeugt daraus CFF-Teilmengen (`tocff.sh`, `tx -cff … -g subset.mes`); beide Lizenzen erlauben das.

**Nutzung in der App** (`text.rs` `substitute()` → `doc.add_font()`, CID/Identity-H, ohne Subsetting): Nimbus Sans/Roman/Mono PS werden vollständig eingebettet, und zwar beim Bearbeiten von Text, im Notizbuch-Export (`notebook.rs`) und in der OCR-Textebene (`ocr.rs`, `3 Tr` = unsichtbar). Die OFL deckt alle drei Fälle ab („does not apply to any document created using the fonts“). Die AGPL-Ausnahme spricht von Text, der „displayed or printed“ wird; bei unsichtbarem OCR-Text ist das nicht wörtlich erfüllt, deshalb sind beide Lizenzwege angegeben.

**Pflicht:** Copyright und OFL-Text bei jeder Kopie der Schriften, also im Installer (R1, #7).

## Nachtrag 2026-11 – Voll-Audit (#20, #21)

Geprüft 2026-11-03 auf Commit `074b997`: Lizenzdateien aller npm-Pakete (240 installiert) und Rust-Crates (219), das gebaute Bundle per Sourcemap, die msbuild-Projekte und C-Quellen von `mupdf-sys` 0.8.0 (MuPDF 1.27.2), Assets und eigener Code. Kein MSVC-Build: „gelinkt“ ist aus Quellen und Aufrufketten abgeleitet; die Bestätigung liefert der Workflow „MuPDF-Linkmap“ (`scripts/linkmap.mjs`).

| ID | Stufe | Befund | Status |
|---|---|---|---|
| M1 | 🔴 RED | Unter MSVC bleiben FB2/MOBI/TXT/Office an → HTML-Engine → `fz_lookup_hyphenator` → `hyph-all.zip` (tex-hyphen, 48 Sprachen: überwiegend MIT, aber LPPL für ca/hr/is/ru/sv/th/tr, LGPL für hy/lv/hu, **ro ohne Lizenz**), ohne Hinweis ausgeliefert. Doku behauptete `FZ_ENABLE_HYPHEN=0`. | behoben: `.cargo/config.toml` `_CL_ = /DFZ_ENABLE_HYPHEN#0`; Linkmap schlägt fehl, falls Muster gelinkt sind – bestätigt am 2026-11-12 (Linkmap: `hyphen` nicht gelinkt) |
| M2 | 🟡 YELLOW | gumbo-parser und HarfBuzz werden gelinkt (gumbo war als „deaktiviert“ geführt); MIT-Hinweis von Microsoft für `harfbuzz/src/ms-use` fehlte. | behoben: NOTICES, `mupdf-harfbuzz-ms-use-COPYING.txt` |
| M3 | 🟡 YELLOW | Fremdteile im MuPDF-Kern ohne Hinweis: Adobe CMaps/Glyph List (BSD-3), Unicode-Daten und Bidi-Referenzcode, UCDN (ISC), Grisu (MIT), Open Iconic (MIT), Arcfour. | behoben: `THIRD-PARTY-LICENSES/mupdf-core-NOTICES.txt`, NOTICES-Tabelle |
| M4 | 🟡 YELLOW | `scripts/linkmap.mjs` erwartete bin2coff-Objekte als `<Datei>.obj` statt `<Datei>_<endung>.obj` und ordnete die Silbentrennung „mupdf“ zu – M1 wäre unentdeckt geblieben. | behoben |
| M5 | 🟡 YELLOW | `mupdf-sys` enthält nur einen Auszug von MuPDF 1.27.2 und patcht beim Build `font.c`, `store.c`, `geometry.c`, `libresources.vcxproj`. | behoben: `SOURCE.md` nennt MuPDF upstream, mupdf-rs-Commit und die Patches |
| M6 | 🟡 YELLOW | Doku: FTL-Begründung, fehlende Formate in Feature-Liste und `Cargo.toml`-Kommentar. | behoben |
| G1 | 🟡 YELLOW | `LICENSE-ADDITIONAL-PERMISSION.md` wurde nicht ausgeliefert und im Über-Dialog nicht genannt. | behoben: `licenses.mjs`, LIESMICH, Über-Dialog + Test |
| N1 | 🟡 YELLOW | Tailwind (devDependency) steckt im ausgelieferten CSS; Copyright und Lizenztext fehlten (Vites Lizenzliste erfasst nur JS). | behoben: `tailwindcss-LICENSE.txt` |
| N2–N4 | 🟡 YELLOW | `@tauri-apps/plugin-dialog` nur mit `LICENSE.spdx`; Rechteinhaber von `@tauri-apps/api` und MathJax fehlen in `npm-bundle.md`. | in NOTICES ergänzt |
| RY1–RY5 | 🟡 YELLOW | cargo-about gibt für `alloc-stdlib`, `brotli-decompressor`, `webview2-com`, `webview2-com-sys` nur Mustertexte ohne Rechteinhaber aus; `regex-syntax` `LICENSE-UNICODE` fehlt (über ICU4X gedeckt). | behoben 2026-11-14: `clarify` in `src-tauri/about.toml` für diese vier plus `webview2-com-macros` und `dpi` (Lizenzdatei aus dem Crate bzw. aus dem Quell-Repo zum Commit in `.cargo_vcs_info.json`, mit SHA-256); cargo-about 0.9.3 gibt danach außer im AGPL-Anwendungshinweis keinen Mustertext mehr aus. `regex-syntax` 0.8.11 enthält keine `LICENSE-UNICODE` mehr, die Unicode-Daten deckt der Unicode-3.0-Text von ICU4X |
| G4 | 🟡 YELLOW | Dependabot-PRs werden automatisch gemergt; für npm gibt es keine Lizenz-Positivliste (Rust: `about.toml`). | erledigt: `NPM_OK` in `scripts/licenses.mjs` stoppt den Build bei neuer Lizenz |
| L1 | 🟡 YELLOW | (#24) Auto-Release zählte nur den Tag hoch; `package.json`-Version und damit `licenses/SOURCE.md` im Installer verwiesen auf den vorigen Quellstand. | behoben: kein Auto-Release (`standard-a-exclude.txt`: `no-release`), `scripts/release-source.sh` bricht ab, wenn Tag ≠ Version in `package.json`/`Cargo.toml`/`Cargo.lock` |
| L2 | 🟢 GREEN | (#25) Kennungen präzisiert, am Original `mupdf-sys` 0.8.0 geprüft: MuPDF-C-Code 222/234 `.c`-Dateien „version 3 … or (at your option) any later version“ (Rest: Fremdteile aus M3) → `AGPL-3.0-or-later`; jbig2dec `thirdparty/jbig2dec/LICENSE` ebenso „or later“ → `AGPL-3.0-or-later` (nicht -only wie im Issue vermutet); extract nur mit AGPL-Text ohne Versionsvermerk → `AGPL-3.0`; Crates `mupdf`/`mupdf-sys` tragen die Altkennung `AGPL-3.0`. Mit dem Projekt (`AGPL-3.0-only`) kompatibel; für proprietären Vertrieb ändert sich nichts. | erledigt |
| L3 | 🟢 GREEN | (#26) npm-Zahlen nach TypeScript 7 (+22 Apache-2.0, dev) und jsdom 31 veraltet. | aktualisiert, Erzeugungsbefehl in Anhang D |

| L4 | 🟢 GREEN | (#30, #31) Nach den Updates vom 2026-11-12: Rust 217 statt 219 Crates (neu `utf_types` 1.0.0, Apache-2.0 OR MIT; entfallen `base64` 0.22, `bitflags` 1.3, `png` 0.17), 139 gelinkt / 78 Compile-Zeit; kein Lizenzfeld geändert, kein neues Copyleft. npm: `perfect-freehand` stand noch in `LIESMICH.txt`, `lucide-react` 1.64 veraltet. | Anhang A neu erzeugt (Befehl dort), LIESMICH korrigiert, `lucide-react` ohne Patch-Stand (1.x) |
| L5 | 🟢 GREEN | (#52, #53) Nach den Dependabot-Updates bis 2026-12-13: Rust 218 Crates (neu `const-oid` 0.10, `hybrid-array` 0.4, beide MIT OR Apache-2.0, nur Compile-Zeit über `tauri-codegen`; entfallen `generic-array` 0.14; `heck` nicht mehr gelinkt), 138 gelinkt / 80 Compile-Zeit; MPL-2.0 `cssparser` 0.38, `selectors` 0.41 weiter nur Compile-Zeit. npm 304 Einträge (neu `napi-windows-process-start-time`, MIT, dev; entfallen 5× `@emnapi`/`@napi-rs`/`@tybys` und `tslib` auf oberster Ebene). Keine Lizenz geändert. Im eigenen Code zwei übernommene Idiome ohne Herkunftsvermerk: Breitenformel aus perfect-freehand (MIT) und PNPOLY (BSD-artig) in `src/ink.ts`. | Anhänge A–D neu erzeugt; Hand-Tabellen hier und in `THIRD-PARTY-NOTICES.md` nur noch mit Hauptversionen, exakte Versionen aus `rust-crates.html`/`npm-bundle.md`; Herkunftskommentare in `src/ink.ts`, Texte in `THIRD-PARTY-LICENSES/code-snippets-NOTICES.txt` (Installer) |
| G6 | 🟡 YELLOW | `bundle.copyright` fehlt in `tauri.conf.json`; NSIS verlangt „Annehmen“ der AGPL (§9: nicht nötig); Spike-`Cargo.toml` ohne `license`. | erledigt bis auf NSIS-Annehmen (bleibt, harmlos) |
| G | 🟢 GREEN | Lizenzfeld = Lizenzdatei bei allen Paketen; gelinktes Copyleft nur MuPDF/jbig2dec (AGPL-3.0-or-later) und `option-ext` (MPL-2.0); `cssparser`/`selectors`/`dtoa-short` nur Compile-Zeit. `cargo about`/`cargo deny` ok für Windows und macOS. `vendor/mupdf` = Crate + `PATCH.md`. tessdata bitidentisch mit tessdata_fast 4.1.0. Eigener Code ohne Fremdcode; `LICENSE` unverändert; einziger menschlicher Rechteinhaber felix-d-git. | – |

**Nach dem Ändern von `.cargo/config.toml`** lokal einmal `cargo clean -p mupdf-sys --release` (der Build-Script von `mupdf-sys` merkt Umgebungsänderungen nicht); im CI erzwingt der neue `prefix-key` von `rust-cache` einen frischen Build.

## Nachtrag 2026-12-24 – Status und Linkmap

Workflow „MuPDF-Linkmap“, Lauf 43299318582 vom 2026-11-12 (Commit `9ac6eaa`, `mupdf-sys` 0.8.0):

- **Gelinkt:** FreeType, gumbo-parser, HarfBuzz, jbig2dec, lcms2, Leptonica, libjpeg, MuJS, OpenJPEG, Tesseract, zlib, URW-Schriften. Von MuJS stehen in der Map nur die Regex-Funktionen (`js_regcompx`, `js_regexec`).
- **Nicht gelinkt:** Silbentrennung (`hyphen`), zxing-cpp.
- **brotli, extract, zint:** Die Auswertung von `scripts/linkmap.mjs` meldet „mehrdeutig“ und entscheidet das nicht (nur gleichnamige Objektdateien). Nachprüfung von Hand an der Map desselben Laufs: Die betroffenen Objekte enthalten Symbole aus MuPDF, FreeType, Tesseract und gumbo; Symbole der drei Bibliotheken wurden nicht gefunden. Ihre Lizenztexte werden weiterhin mitgeliefert.

## Copyleft-Übersicht und Bewertung für proprietären Vertrieb (#20)

Stand 2026-12-14 (Version 1.4.0 mit Dependabot-Updates), aus `package-lock.json` und `src-tauri/Cargo.lock` (Ziel `x86_64-pc-windows-msvc`). Listen: siehe „Anhang – Listen neu erzeugen“. Werkzeuge: `cargo about` mit Positivliste `src-tauri/about.toml`, npm-Positivliste `NPM_OK` in `scripts/licenses.mjs`; `license-checker` ist überflüssig, weil das Lockfile das Lizenzfeld jedes Pakets enthält.

**Starkes Copyleft (⚠️ blockiert proprietären Vertrieb)**

| Komponente | Lizenz | ausgeliefert? | Problem bei proprietärem Vertrieb | Alternative |
|---|---|---|---|---|
| ⚠️ `mupdf` 0.8.0 (vendor), `mupdf-sys` 0.8.0 | AGPL-3.0 (Crate-Kennung) | ja, statisch gelinkt | ja: das ganze Programm müsste unter AGPL mit Quellcode weitergegeben werden | kommerzielle MuPDF-Lizenz von Artifex, oder Wechsel auf PDFium (`pdfium-render`, Apache-2.0/BSD-3; als Spike erprobt, inzwischen entfernt) |
| ⚠️ MuPDF-C-Code, jbig2dec | AGPL-3.0-or-later | ja (in `mupdf-sys`) | ja, wie oben | in der kommerziellen MuPDF-Lizenz enthalten; PDFium bringt eigenen JBIG2-Decoder (BSD) |
| ⚠️ extract (in `mupdf-sys`) | AGPL-3.0 | gebaut; laut Map-Nachprüfung nicht gelinkt (Nachtrag 2026-12-24) | nur falls gelinkt; fällt mit MuPDF weg | – |
| ⚠️ FreeType (in `mupdf-sys`) | FTL OR GPL-2.0-or-later, gewählt GPL | ja | nein: unter der FTL (BSD-artig mit Nennungspflicht) proprietär nutzbar | FTL wählen |
| eigener Code `pdf-note` | AGPL-3.0-only | ja | eigene Entscheidung des Rechteinhabers | Relizenzierung durch felix-d-git (nur eigener Code) |

Kein GPL-/AGPL-Paket unter den npm-Abhängigkeiten, weder ausgeliefert noch in der Entwicklung.

**Schwaches Copyleft (Bedingungen beachten, proprietär nutzbar)**

| Komponente | Lizenz | ausgeliefert? | Bedingung |
|---|---|---|---|
| `option-ext` 0.2.0 (über `dirs`) | MPL-2.0 | ja, gelinkt | MPL §3: Änderungen an MPL-Dateien offenlegen; Hinweis, wo der Quellcode zu bekommen ist (steht im Kopf von `rust-crates.html`); Rest des Programms bleibt frei lizenzierbar |
| `cssparser`, `cssparser-macros`, `dtoa-short`, `selectors` | MPL-2.0 | nein, nur Compile-Zeit (Proc-Macros von Tauri) | keine Pflicht für die Binary |
| `lightningcss` 1.x + 11 Plattform-Binaries (npm, dev) | MPL-2.0 | nein, nur Build-Werkzeug von Tailwind/Vite | keine Pflicht für das Bundle |
| LGPL, EPL, CDDL | – | – | nicht vorhanden; die LGPL-Silbentrennungsmuster von MuPDF sind seit M1 abgeschaltet |

**Sonstige Bedingungen**
- OFL-1.1 (Manrope, IBM Plex Mono, URW-Base-14): Schriften dürfen mit proprietärer Software gebündelt, aber nicht einzeln verkauft werden; Lizenztext beilegen. URW ist zusätzlich AGPL mit Font-Ausnahme verfügbar – OFL wählen.
- CC-BY-4.0 (`caniuse-lite`) und BlueOak-1.0.0 (`lru-cache`, `minimatch`, `@isaacs/nonrecursive-glob-match`): nur Entwicklung, nicht im Bundle.
- `WebView2LoaderStatic.lib` (Microsoft, BSD-artig, nur Binär): bei proprietärem Vertrieb unproblematisch; das Quellcode-Problem besteht nur gegenüber der AGPL (R3).

**Ohne oder mit unklarer Lizenz:** keine. Alle 218 Crates und 304 npm-Einträge haben ein SPDX-Feld. Ohne erkannte Lizenzdatei waren `alloc-stdlib`, `brotli-decompressor`, `webview2-com`, `webview2-com-sys`, `webview2-com-macros`, `dpi` (Lizenzfeld eindeutig, nur der Rechteinhaber fehlte) – behoben durch `clarify` (RY1–RY5). Die Silbentrennung `ro` ohne Lizenz (M1) wird nicht mehr gebaut.

**Ergebnis:** Für einen proprietären, kommerziellen Vertrieb ist MuPDF (samt jbig2dec und extract) der einzige Blocker. Mit kommerzieller MuPDF-Lizenz oder PDFium wären alle übrigen ausgelieferten Komponenten permissiv bzw. dateibasiert (MPL) nutzbar; die Hinweispflichten (Lizenztexte, IJG-Satz, MPL-Quellhinweis) erfüllt die bestehende Lizenzsammlung schon.

**Abgleich `THIRD-PARTY-NOTICES.md` / `THIRD-PARTY-LICENSES/`:** vollständig. Rust-Crates nennt die NOTICES zusammengefasst; die Volltexte erzeugt `scripts/licenses.mjs` (cargo-about) beim Build. npm-Bundle: alle zehn gebündelten Pakete stehen in den NOTICES; Tailwind (CSS) und die Schriften kopiert `licenses.mjs` eigens. MuPDF-Drittbibliotheken: Texte aus `mupdf-sys/thirdparty` plus `mupdf-core-NOTICES.txt` und `mupdf-harfbuzz-ms-use-COPYING.txt`.

## Lizenzbedingungen in Kurzfassung und kommerzielle Nutzung (#21, #32)

Stand 2026-11-14, Version 1.4.0. Jede Kurzfassung ist am Text in `THIRD-PARTY-LICENSES/` (bzw. `rust-crates.html`) geprüft. Die Spalte „Ja/Nein“ beantwortet: **Darf man die Software kommerziell nutzen und verändern, ohne den eigenen Quellcode offenzulegen?**

> Keine Rechtsberatung, nur eine Zusammenfassung der Lizenztexte. Für eine verbindliche Einschätzung eine Fachanwältin oder einen Fachanwalt für IT-Recht fragen. Unsichere Punkte stehen unten unter „Offene Fragen“ und als Kommentar in #21/#32.

### Kernfrage für PDF Note

| Frage | Antwort |
|---|---|
| Kommerziell nutzen (verkaufen, gewerblich einsetzen)? | **Ja.** Die AGPL-3.0 verbietet keinen Verkauf und keine gewerbliche Nutzung. |
| Verändern? | **Ja.** |
| Eigenen Quellcode offenlegen? | **Unter Bedingungen.** Interne Nutzung ohne Weitergabe: keine Pflicht. Wer die App oder eine veränderte Fassung **weitergibt** (verkauft, verschenkt, als Download anbietet), muss den vollständigen Quellcode des Gesamtwerks, also auch den eigenen hinzugefügten Code, unter AGPL-3.0 beilegen oder anbieten. §13 (Netzwerknutzung) betrifft nur Fassungen, die anderen über ein Netzwerk zur Interaktion bereitgestellt werden – für die Offline-Desktop-App praktisch ohne Bedeutung. |
| Geschlossenes, proprietäres Produkt? | **Nein, solange MuPDF enthalten ist.** felix-d-git kann nur den eigenen Code zusätzlich anders lizenzieren; MuPDF, jbig2dec und extract bleiben AGPL (Artifex). Nötig wäre eine kommerzielle MuPDF-Lizenz oder ein Wechsel auf PDFium (siehe „Copyleft-Übersicht“). Alle übrigen ausgelieferten Lizenzen lassen proprietäre Nutzung zu (FreeType dann unter FTL). |

### Ausgelieferte Komponenten

**GNU AGPL-3.0 (`LICENSE`; PDF Note `-only`, MuPDF/jbig2dec `-or-later`, extract ohne Versionsangabe) – Nein bei Weitergabe**
- Nutzen, kopieren, verändern und verkaufen ist erlaubt, auch gewerblich; keine Gewährleistung (§15/§16).
- Bei Weitergabe der Binary muss das Gesamtwerk unter AGPL stehen und der Corresponding Source (inkl. Build-Skripten) beiliegen oder mindestens drei Jahre angeboten werden (§6, umgesetzt in `SOURCE.md`); geänderte Dateien mit Vermerk und Datum (§5a), Appropriate Legal Notices in der Oberfläche (§5d, Über-Dialog).
- Wer eine veränderte Fassung über ein Netzwerk für andere bereitstellt, muss ihnen den Quellcode anbieten (§13) – der Unterschied zur GPL.

**Zusatzerlaubnis nach §7 (`LICENSE-ADDITIONAL-PERMISSION.md`) – ändert die Antwort nicht**
- Gilt nur für den Code von felix-d-git; MuPDF und andere Drittkomponenten deckt sie nicht ab.
- Erlaubt die Weitergabe zusammen mit dem nur binär verfügbaren Microsoft WebView2 Loader, ohne dass dessen Quellcode zum Corresponding Source gehört (Absicherung zu R3).
- Empfänger dürfen sie entfernen (§7 Abs. 2). Ein Recht, eigenen Code geschlossen zu halten, gibt sie **nicht**.

**Microsoft WebView2 SDK (`webview2-sdk-LICENSE.txt`) – Ja**
- Weitergabe in Quell- und Binärform, mit oder ohne Änderungen, ist erlaubt; Text entspricht inhaltlich BSD-3-Clause.
- Bei Binärweitergabe müssen Copyright-Vermerk, Bedingungen und Haftungsausschluss in der Dokumentation stehen (erfüllt: Datei in der Lizenzsammlung des Installers).
- Keine Werbung mit dem Namen Microsoft ohne schriftliche Erlaubnis; kein Copyleft. Das Problem gegenüber der AGPL ist nicht diese Lizenz, sondern der fehlende Quellcode (R3, #9). `webview2-sdk-NOTICE.txt` nennt nur zwei BSD-3-Clause-Komponenten (Antlr3, StringTemplate4).

**IJG-Lizenz, libjpeg (`libjpeg-IJG-README.txt`) – Ja**
- Nutzen, ändern und weitergeben für jeden Zweck ohne Gebühr; kommerzielle Produkte ausdrücklich erwünscht, sofern der Anbieter Gewährleistung und Haftung übernimmt.
- Nur Binärweitergabe: Die Dokumentation muss „this software is based in part on the work of the Independent JPEG Group“ enthalten (erfüllt, NOTICES/LIESMICH).
- Quellweitergabe: README unverändert beilegen, Änderungen kennzeichnen; keine Werbung mit IJG-Namen. Kein Copyleft.

**FreeType: FTL oder GPL-2.0-or-later (`freetype-FTL.TXT`, `freetype-GPLv2.TXT`; gewählt: GPL)**
- *GPL-2.0-or-later – Nein bei Weitergabe:* nutzen, ändern, verkaufen erlaubt; bei Weitergabe Gesamtwerk unter GPL mit Quellcode. Über „or later“ (GPLv3) mit AGPL-3.0 kombinierbar; die Pflichten erfüllt die AGPL-Quellweitergabe ohnehin.
- *FTL – Ja:* BSD-artig, auch proprietär. Binärweitergabe verlangt in der Dokumentation den Hinweis, dass die Software teilweise auf der Arbeit des FreeType-Teams beruht; Quellweitergabe `FTL.TXT` unverändert, Änderungen kennzeichnen.
- Keine Werbung mit dem Namen des jeweils anderen. Die FTL ist die Option für ein proprietäres Produkt; mit GPLv2 ist sie unvereinbar, mit GPLv3/AGPLv3 laut FreeType vereinbar.

**MPL-2.0 (`option-ext`, gelinkt) – Ja**
- Kommerziell nutzen und verändern erlaubt; Copyleft gilt nur **je Datei**.
- Wer MPL-Dateien selbst ändert, muss diese Dateien unter MPL offenlegen; eigener Code in getrennten Dateien bleibt frei, auch proprietär.
- Bei Binärweitergabe angeben, wo die Quellform der MPL-Teile zu bekommen ist (erfüllt, Kopf von `rust-crates.html`).

**SIL OFL-1.1 (Manrope, IBM Plex Mono, URW-Base-14) – Ja**
- Schriften dürfen frei genutzt, mit Software gebündelt und mitverkauft werden, nur nicht **einzeln** verkauft.
- Abgewandelte Schriften müssen unter OFL bleiben und dürfen keinen Reserved Font Name tragen; Copyright und Lizenztext bei jeder Kopie.
- Mit den Schriften erzeugte Dokumente (PDFs mit eingebetteter Schrift) fallen **nicht** unter die OFL.

**URW-Schriften: AGPL-3.0 mit PS/PDF-Font-Ausnahme (`URW-Base35-AGPL-Font-Exception.txt`) – Ja für erzeugte PDFs, Nein für die Schriftprogramme**
- Die Schriftprogramme selbst stehen unter AGPL-3.0; wer sie ändert und weitergibt, muss das unter AGPL tun.
- Ausnahme: Einbetten in ein PostScript- oder PDF-Dokument, dessen Text damit angezeigt oder gedruckt wird, ist unabhängig von der Lizenz des Dokuments erlaubt.
- Alternativ gilt OFL-1.1, die Dokumente ohnehin ausnimmt und auch den unsichtbaren OCR-Text abdeckt (Y4, #11) – bei proprietärem Vertrieb OFL wählen.

**Apache-2.0 (`tao`, MathJax, Tesseract-Daten, zxing-cpp, gumbo …) – Ja**
- Kommerzielle Nutzung, Veränderung und proprietäre Weitergabe erlaubt; kein Copyleft.
- Lizenztext und vorhandene `NOTICE`-Dateien mitliefern, geänderte Dateien als geändert kennzeichnen.
- Enthält eine ausdrückliche Patentlizenz; sie erlischt für den, der wegen dieser Patente klagt.

**Unicode License v3 (ICU4X-Crates, `unicode-ident`, Unicode-Daten/Bidi-Code in MuPDF) – Ja**
- Daten und Software dürfen ohne Einschränkung genutzt, geändert, zusammengeführt, veröffentlicht, weitergegeben und verkauft werden.
- Bedingung: Copyright- und Erlaubnisvermerk bei allen Kopien **oder** in der zugehörigen Dokumentation (erfüllt, `rust-crates.html`, `mupdf-core-NOTICES.txt`).
- Keine Werbung mit dem Namen des Rechteinhabers ohne schriftliche Erlaubnis; kein Copyleft.

**Zlib-Lizenz (zlib in MuPDF, `foldhash`; NSIS-Stub: zlib/libpng-Variante) – Ja**
- Freie Nutzung für jeden Zweck, auch kommerziell und proprietär; Änderung und Weitergabe erlaubt.
- Die Herkunft darf nicht falsch dargestellt werden; geänderte Quellfassungen müssen als geändert gekennzeichnet sein.
- Der Hinweis darf aus Quellweitergaben nicht entfernt werden; für Binärweitergabe gibt es keine Hinweispflicht (Nennung in der Doku nur erbeten).

**MIT / ISC / BSD-2/3-Clause / 0BSD / CC0 / MIT-0 / Unlicense (React, Zod, Tauri, lucide-react, die meisten Crates, MuJS, zint, lcms2, OpenJPEG, HarfBuzz) – Ja**
- Kommerzielle, auch proprietäre Nutzung und Veränderung erlaubt.
- Pflicht: Copyright-Vermerk und Lizenztext beilegen (bei 0BSD, CC0, MIT-0, Unlicense nicht einmal das); BSD-3-Clause verbietet zusätzlich Werbung mit den Namen der Urheber.
- Keine Gewährleistung, keine Pflicht zur Offenlegung von Quellcode.

### Nur Entwicklung, nicht ausgeliefert (keine Pflichten aus der Weitergabe der App)

| Lizenz | Pakete | Kurzfassung | Ja/Nein |
|---|---|---|---|
| BlueOak-1.0.0 | `lru-cache`, `minimatch`, `@isaacs/nonrecursive-glob-match` | permissiv; bei Weitergabe Lizenztext oder Link beilegen; enthält Patentlizenz | Ja |
| CC-BY-4.0 | `caniuse-lite` (reine Daten) | Nutzung und Bearbeitung auch kommerziell bei Namensnennung, Hinweis auf Änderungen, Link zur Lizenz | Ja |
| MPL-2.0 | `lightningcss` (+ Plattform-Binaries); Rust-Compile-Zeit: `cssparser`, `selectors`, `dtoa-short` | Copyleft nur je Datei, wie oben | Ja |
| Apache-2.0 | TypeScript 7 u. a. | wie oben | Ja |

Entfallen seit M1 (Silbentrennung abgeschaltet): LPPL-1.3, LGPL und das unlizenzierte rumänische Muster werden nicht mehr gebaut.

### Pflichten bei Weitergabe des Installers

| Pflicht | Grundlage | Umsetzung |
|---|---|---|
| AGPL-Text beilegen | AGPL §4/§6 | `PDF-Note-LICENSE-AGPL-3.0.txt` ✅ |
| §7-Zusatzerlaubnis sichtbar machen | AGPL §7 | `PDF-Note-LICENSE-ADDITIONAL-PERMISSION.md`, Über-Dialog ✅ (G1) |
| Corresponding Source mind. 3 Jahre anbieten, zum exakten Release-Stand | AGPL §6 | `SOURCE.md`, Release-Assets inkl. MuPDF-Quellen und `vendor/mupdf`-Patch ✅ (R2, L1) |
| Änderungsvermerk mit Datum | AGPL §5a | `vendor/mupdf/PATCH.md`, Vermerk an der Änderung in `native.rs` ✅ |
| Appropriate Legal Notices in der UI | AGPL §5d | Über-Dialog ✅ (Y5) |
| Copyright + Lizenztext aller permissiven Komponenten | MIT/BSD/ISC/Apache/Unicode/OFL/WebView2 | `THIRD-PARTY-LICENSES/` (beim Build erzeugt), `THIRD-PARTY-NOTICES.md` ✅ (R1) |
| `NOTICE`-Dateien weitergeben | Apache-2.0 §4d | keine in Crates, `mupdf-sys/thirdparty`, `mathjax-full` ✅; tessdata siehe offene Frage 1 |
| Bezugsquelle der MPL-Quellform | MPL-2.0 §3.2 | Kopf von `rust-crates.html` ✅ |
| IJG-Satz in der Doku | IJG (2) | NOTICES/LIESMICH ✅ |
| Schriften nicht einzeln verkaufen | OFL-1.1 | nur gebündelt ✅ |

### Bewertung kommerzielle Nutzung

- **Kommerzieller Vertrieb als AGPL-Software (Ist-Zustand):** zulässig. Verkauf, Support-Verträge oder Firmeneinsatz sind erlaubt, solange jede weitergegebene Binary mit Quellcode-Angebot und Lizenzsammlung kommt. Käufer dürfen die App ihrerseits frei (auch kostenlos) weitergeben – das Geschäftsmodell kann also nicht auf dem Verkauf der Kopie allein beruhen.
- **Proprietärer Vertrieb:** nur ohne AGPL-Teile. MuPDF-AGPL ist der einzige Blocker; Artifex vergibt kommerzielle Lizenzen (Bedingungen und Kosten nur auf Anfrage, siehe offene Frage 2), alternativ PDFium. Zusätzlich müsste felix-d-git den eigenen Code relizenzieren (alleiniger Rechteinhaber, möglich), FreeType unter FTL und URW-Schriften unter OFL nehmen.
- **Interne Nutzung in einer Firma ohne Weitergabe:** keine Offenlegungspflicht, auch bei eigenen Änderungen (Weitergabe an Konzerngesellschaften oder Auftragnehmer kann bereits „conveying“ sein – im Einzelfall prüfen).
- **Erzeugte PDFs:** unterliegen weder der AGPL noch der OFL; eingebettete URW-Schriften sind über OFL bzw. Font-Ausnahme gedeckt.

### Offene Fragen (nicht am Text klärbar, in #21/#32 kommentiert)

1. **tessdata_fast `NOTICE`:** Upstream-Repo `tesseract-ocr/tessdata_fast` auf eine `NOTICE`-Datei prüfen (Apache §4d); bisher nur `LICENSE` übernommen.
2. **Kommerzielle MuPDF-Lizenz:** Umfang (deckt sie jbig2dec, extract und die URW-AGPL-Schriften ab?) und Kosten nur über Artifex zu klären.
3. **NSIS-Stub:** Die zlib/libpng-Einordnung stammt aus `THIRD-PARTY-NOTICES.md`; der NSIS-Lizenztext (`COPYING`, u. a. Teile für LZMA/bzip2) liegt nicht im Repo und ist nicht am Original geprüft.
4. **WebView2 Loader:** Ob die Einordnung als System Library (R3) trägt, bleibt eine Rechtsfrage; technisch gelöst ist nur der eigene Code (§7-Erlaubnis).
5. **Unternehmensinterne Weitergabe:** Ab wann die Weitergabe an verbundene Unternehmen oder Dienstleister als „convey“ gilt, ist nicht eindeutig und nur juristisch zu beantworten.

## Anhang – Listen neu erzeugen

Die handgepflegten Stichtags-Tabellen (A–D) sind gestrichen. Ausgeliefert: `licenses/rust-crates.html` und `licenses/npm-bundle.md` im Installer. Sonst:

- A, Rust-Crates ausgeliefert: `cargo tree --locked --manifest-path src-tauri/Cargo.toml --target x86_64-pc-windows-msvc -e normal --prefix none -f '{p}|{l}' | sed 's/ (\*)//; s/ (proc-macro)//' | sort -u`
- B, reine Build-Abhängigkeiten: dasselbe mit `-e build`
- C/D, npm: `node -e 'const e=Object.entries(require("./package-lock.json").packages).filter(([k,v])=>k&&v.dev),c={};for(const[,v]of e)c[v.license]=(c[v.license]||0)+1;console.log(e.length,c)'` (`v.dev` negieren für ausgelieferte)
