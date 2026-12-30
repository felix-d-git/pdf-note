/** Kennung aus dem Backend → [Deutsch, Englisch]; `{}` = Detail, sonst wird es angehängt. */
const texts: Record<string, readonly [de: string, en: string]> = {
  EXTERN_GEAENDERT: ["Datei wurde extern geändert", "File was changed by another program"],
  NUR_SPEICHERN_UNTER: ["Nur „Speichern unter“ möglich", "Only “Save as” is possible"],
  PASSWORT_NOETIG: ["Passwort erforderlich", "Password required"],
  PASSWORT_FALSCH: ["Falsches Passwort", "Wrong password"],
  PASSWORT_UNGUELTIG: ["Passwort: 1–127 Byte, kein Nullzeichen", "Password: 1–127 bytes, no null character"],
  UNDO_GEKUERZT: ["Ältere Rückgängig-Schritte wurden verworfen", "Older undo steps were discarded"],
  OCR_ABGEBROCHEN: ["Texterkennung abgebrochen", "Text recognition cancelled"],
  ZIEL_OFFEN: ["Die Zieldatei ist in einem anderen Tab geöffnet", "The target file is open in another tab"],
  PDF_NICHT_GEOEFFNET: ["PDF nicht geöffnet", "PDF is not open"],
  PDF_AUFTRAG_ABGEBROCHEN: ["PDF-Auftrag abgebrochen", "PDF task aborted"],
  NICHT_UEBER_OFFENE_DATEI: ["Einbrennen/Passwort nicht über die offene Datei speichern", "Flattened or password copies cannot replace the open file"],
  INTERNER_FEHLER_SPEICHERN: ["Interner Fehler beim Speichern", "Internal error while saving"],
  INTERNER_FEHLER_DRUCKEN: ["Interner Fehler beim Drucken", "Internal error while printing"],
  KEINE_DRUCKKOPIE: ["Druck abgebrochen, bitte neu starten", "Printing was interrupted, please try again"],
  INTERNER_FEHLER: ["Interner Fehler, voriger Stand wurde geladen", "Internal error, the previous state was restored"],
  DOKUMENT_GEAENDERT: ["Dokument wurde während der Texterkennung geändert", "Document changed during text recognition"],
  STAND_NICHT_VERFUEGBAR: ["Stand nicht mehr verfügbar", "This state is no longer available"],
  KEINE_FELDER: ["Keine Felder", "No fields"],
  FORMULAR_LEER: ["Kein Text eingegeben", "No text entered"],
  FORMULAR_NULLZEICHEN: ["Text enthält ein Nullzeichen", "Text contains a null character"],
  FORMULAR_ZU_LANG: ["Text zu lang (max. {} Zeichen)", "Text too long (max. {} characters)"],
  FORMULAR_ZU_VIELE_FELDER: ["Zu viele Felder (max. {})", "Too many fields (max. {})"],
  FORMULAR_ZU_VIELE_SEITEN: ["Formular zu lang (max. {} Seiten)", "Form too long (max. {} pages)"],
  UNGUELTIGE_SEITE: ["Ungültige Seite", "Invalid page"],
  UNGUELTIGE_POSITION: ["Ungültige Position", "Invalid position"],
  LETZTE_SEITE: ["Die letzte Seite kann nicht gelöscht werden", "The last page cannot be deleted"],
  ZWISCHENABLAGE_LEER: ["Zwischenablage leer", "Clipboard is empty"],
  UNGUELTIGES_OBJEKT: ["Ungültiges Objekt auf Seite {}", "Invalid object on page {}"],
  EINBRENNEN_FEHLGESCHLAGEN: ["Einbrennen fehlgeschlagen", "Flattening failed"],
  BILD_NICHT_LESBAR: ["Bild nicht lesbar", "Image cannot be read"],
  BILD_LEER: ["Leeres Bild", "Empty image"],
  BILD_ZU_GROSS: ["Bild zu groß", "Image too large"],
  BILD_FORMAT: ["Nur PNG oder JPEG", "PNG or JPEG only"],
  BILD_OHNE_FARBRAUM: ["Bild ohne Farbraum", "Image has no color space"],
  BILD_NICHT_ZUSCHNEIDBAR: ["Bild nicht zuschneidbar", "Image cannot be cropped"],
  ZUSCHNITT_UNGUELTIG: ["Zuschnitt ungültig", "Invalid crop"],
  ANNOTATION_OHNE_RECT: ["Anmerkung ohne Rahmen", "Annotation has no rectangle"],
  STAMP_OHNE_AUSSEHEN: ["Stempel ohne Aussehen", "Stamp has no appearance"],
  STAMP_BILD_UNLESBAR: ["Stempelbild nicht lesbar", "Stamp image cannot be read"],
  DATEINAME_OHNE_PDF: ["Dateiname muss auf .pdf enden", "File name must end in .pdf"],
  MARKDOWN_ZU_LANG: ["Markdown zu lang (max. {} Zeichen)", "Markdown too long (max. {} characters)"],
  MARKDOWN_NULLZEICHEN: ["Markdown enthält ein Nullzeichen", "Markdown contains a null character"],
  MARKDOWN_SEITE: ["Markdown-Seite: Text im Markdown-Editor ändern", "Markdown page: edit the text in the Markdown editor"],
  KEINE_MARKDOWN_SEITE: ["Keine Markdown-Seite", "Not a Markdown page"],
  SCAN_SEITE: ["Scan-Seite: kein Text", "Scanned page: no text"],
  ANNOTS_FEHLT: ["Anmerkungsliste fehlt", "Annotation list is missing"],
  ZU_VIELE_LESEZEICHEN: ["Zu viele Lesezeichen", "Too many bookmarks"],
  UNGUELTIGES_LESEZEICHEN: ["Ungültiges Lesezeichen", "Invalid bookmark"],
  FELD_NICHT_GEFUNDEN: ["Feld nicht gefunden", "Field not found"],
  FELD_SCHREIBGESCHUETZT: ["Feld ist schreibgeschützt", "Field is read-only"],
  WERT_ABGELEHNT: ["Wert abgelehnt", "Value rejected"],
  FELD_AUSSERHALB: ["Feld liegt nicht auf der Seite oder ist zu klein", "Field is outside the page or too small"],
  FELDNAME_UNGUELTIG: ["Feldname fehlt oder enthält einen Punkt", "Field name is missing or contains a dot"],
  FELDNAME_VERGEBEN: ["Feldname „{}“ ist schon vergeben", "Field name “{}” is already taken"],
  FELDART_UNBEKANNT: ["Unbekannte Feldart", "Unknown field type"],
  AUSWAHL_OHNE_OPTION: ["Auswahlliste braucht mindestens eine Option", "A drop-down needs at least one option"],
  NUR_HTTP: ["Nur http/https", "http/https only"],
  UNGUELTIGE_ADRESSE: ["Ungültige Adresse", "Invalid address"],
  UNGUELTIGER_LINK: ["Ungültiger Link", "Invalid link"],
  LINK_NICHT_GEFUNDEN: ["Link nicht gefunden", "Link not found"],
  OCR_PFAD_UNBRAUCHBAR: ["OCR-Sprachdaten: Pfad nicht verwendbar", "OCR language data: path cannot be used"],
  OCR_DATEN_FEHLEN: ["OCR-Sprachdaten fehlen", "OCR language data is missing"],
  SICHERUNG_BESCHAEDIGT: ["Sicherung beschädigt", "Backup is damaged"],
  UNGUELTIGE_KENNUNG: ["Ungültige Kennung", "Invalid backup ID"],
  KEIN_ORDNER: ["Kein Ordner", "No folder"],
  UNGUELTIGE_TEXTAENDERUNG: ["Ungültige Textänderung", "Invalid text change"],
  ABSATZ_NICHT_GEFUNDEN: ["Absatz nicht gefunden", "Paragraph not found"],
  SEITE_NICHT_ABBILDBAR: ["Seite nicht abbildbar", "Page cannot be mapped"],
  SEITE_NICHT_UMKEHRBAR: ["Seite nicht umkehrbar", "Page transform cannot be inverted"],
  SEITE_NICHT_BEARBEITBAR: ["Seite nicht bearbeitbar", "Page cannot be edited"],
  OBJEKT_NICHT_GEFUNDEN: ["Objekt nicht gefunden", "Object not found"],
  OBJEKT_DOPPELT: ["Objekt doppelt geändert", "Object changed twice"],
  OBJEKT_NICHT_ABBILDBAR: ["Objekt nicht abbildbar", "Object cannot be mapped"],
  OBJEKTE_UEBERLAPPEN: ["Objekte überlappen im Seiteninhalt", "Objects overlap in the page content"],
  UNGUELTIGE_ABBILDUNG: ["Ungültige Abbildung", "Invalid transform"],
  UNGUELTIGER_PLATZ: ["Ungültiger Platz", "Invalid space"],
  UNGUELTIGER_BEREICH: ["Ungültiger Bereich", "Invalid area"],
  // Hinweise (`warning`)
  OCR_NICHTS_ZU_TUN: ["Alle Seiten haben bereits Text – nichts zu erkennen", "All pages already have text – nothing to recognize"],
  OCR_ERKANNT: ["Text auf {} Seite(n) erkannt", "Text recognized on {} page(s)"],
  OCR_LEER: ["Auf {} Seite(n) ohne Text nichts erkannt", "Nothing recognized on {} page(s) without text"],
  ERSATZSCHRIFT: ["Ersatzschrift {}: Originalschrift hat nicht alle Zeichen", "Substitute font {}: the original font lacks some characters"],
  ZEICHEN_FEHLEN: ["Zeichen fehlen in der Schrift", "Characters missing from the font"],
  ABSATZ_LAEUFT_UEBER: [
    "Absatz läuft über (überdeckt anderen Text oder den Seitenrand) – Strg+Z nimmt es zurück",
    "Paragraph overflows (covers other text or the page edge) – Ctrl+Z undoes it",
  ],
  MARKDOWN_ABGESCHNITTEN: ["Markdown-Seite zu lang: Ende abgeschnitten – auf mehrere Seiten aufteilen", "Markdown page too long: end cut off – split it into several pages"],
  OBJEKTE_UNTER_SEITENENDE: ["Objekte liegen unterhalb des Seitenendes", "Objects lie below the end of the page"],
};

export const codes = Object.keys(texts);

/** Fehler/Hinweise aus dem Backend in der Oberflächensprache (#66), mehrere zeilenweise; Unbekanntes unverändert */
export function errText(e: unknown): string {
  const lines = String(e).split("\n");
  return lines.every((l) => /^[A-Z0-9_]+(: |$)/.test(l)) ? lines.map(one).join("; ") : one(String(e));
}

function one(s: string): string {
  // MuPDF stellt eigenen Kennungen (`InvalidArgument`) „invalid argument: “ voran
  const [, code = "", detail] = /^(?:invalid argument: )?([A-Z0-9_]+)(?:: ([\s\S]*))?$/.exec(s) ?? [];
  const entry = Object.hasOwn(texts, code) ? texts[code] : undefined;
  if (!entry) return s;
  // Sprachwahl wie `i18n.ts`
  const text = entry[/^de\b/i.test(globalThis.navigator?.language ?? "") ? 0 : 1];
  if (detail === undefined) return text;
  return text.includes("{}") ? text.replace("{}", () => detail) : `${text}: ${detail}`;
}
