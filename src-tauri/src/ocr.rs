//! OCR gescannter Seiten (auf Anforderung): MuPDFs eingebautes Tesseract erkennt den Text, er wird unsichtbar
//! (Rendermodus 3) über das Seitenbild gelegt → Seite durchsuchbar und markierbar, Aussehen unverändert.
//! Sprachdaten (deu+eng) liegen der App bei, kein Download.

use crate::orig::{contents, mul};
use crate::text::{base_matrix, substitute};
use mupdf::pdf::PdfDocument;
use mupdf::{DocumentWriter, Error, Matrix, Rect, TextPageFlags};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU32, Ordering};

/// Ordner mit `deu.traineddata`/`eng.traineddata`; setzt `run()` auf das Ressourcenverzeichnis der App.
pub static TESSDATA: OnceLock<PathBuf> = OnceLock::new();
const DPI: u32 = 300;

fn err(e: Error) -> String {
    e.to_string()
}

fn datadir() -> PathBuf {
    // Release: nur der Laufzeitpfad (setup in lib.rs); der Build-Pfad (CARGO_MANIFEST_DIR) bliebe sonst als Text in der exe
    #[cfg(debug_assertions)]
    return TESSDATA.get().cloned().unwrap_or_else(|| Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/tessdata"));
    #[cfg(not(debug_assertions))]
    TESSDATA.get().cloned().unwrap_or_default()
}

/// Windows-Langpfad-Präfix entfernen (`resource_dir()` liefert `\\?\C:\…`): Tesseract kommt damit nicht klar.
fn plain(p: &Path) -> PathBuf {
    let Some(s) = p.to_str() else { return p.into() };
    if let Some(unc) = s.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{unc}").into();
    }
    match s.strip_prefix(r"\\?\") {
        // nur Laufwerkspfade; `\\?\Volume{…}` hat ohne Präfix keine Schreibweise
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => rest.into(),
        _ => p.into(),
    }
}

/// Tesseract liest die Sprachdaten mit `fopen` (ANSI-Codepage) → Umlaute im Installationspfad über den
/// 8.3-Kurznamen umgehen. Sind Kurznamen auf dem Laufwerk abgeschaltet, bleibt der Pfad wie er ist (→ `usable_dir`).
#[cfg(windows)]
fn ascii(p: PathBuf) -> PathBuf {
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    if p.to_str().is_some_and(str::is_ascii) {
        return p;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetShortPathNameW(long: *const u16, short: *mut u16, len: u32) -> u32;
    }
    let long: Vec<u16> = p.as_os_str().encode_wide().chain([0]).collect();
    let mut buf = [0u16; 1024];
    // SAFETY: `long` ist nullterminiert, `buf` mit seiner Länge übergeben
    let n = unsafe { GetShortPathNameW(long.as_ptr(), buf.as_mut_ptr(), buf.len() as u32) } as usize;
    if n == 0 || n >= buf.len() { p } else { std::ffi::OsString::from_wide(&buf[..n]).into() }
}

#[cfg(not(windows))]
fn ascii(p: PathBuf) -> PathBuf {
    p
}

const LANGS: [&str; 2] = ["deu.traineddata", "eng.traineddata"];

/// Für Tesseract brauchbar: ASCII (`fopen`) und ohne Komma (trennt die OCR-Optionen).
fn usable(p: &Path) -> bool {
    p.to_str().is_some_and(|s| s.is_ascii() && !s.contains(','))
}

/// Ordner mit den Sprachdaten, den Tesseract öffnen kann: der Installationsordner selbst, sonst eine Kopie im ersten
/// passenden Ordner aus `bases`. Die Kopien liegen evtl. in Ordnern, in die auch andere Benutzer schreiben dürfen →
/// Inhalt gegen das Original vergleichen und bis zum Ende der Erkennung gegen Schreiben sperren (zurückgegebene Handles).
fn usable_dir(datadir: &Path, bases: &[PathBuf]) -> Result<(PathBuf, Vec<std::fs::File>), String> {
    let dir = ascii(plain(datadir));
    if !LANGS.iter().all(|f| dir.join(f).is_file()) {
        return Err("OCR_DATEN_FEHLEN".into());
    }
    if usable(&dir) {
        return Ok((dir, Vec::new()));
    }
    for base in bases {
        let copy = plain(base).join("pdf-note-tessdata");
        if std::fs::create_dir_all(&copy).is_err() {
            continue;
        }
        let copy = ascii(copy);
        if !usable(&copy) {
            continue;
        }
        if let Ok(locks) = LANGS.iter().map(|f| verified(&dir.join(f), &copy.join(f))).collect() {
            return Ok((copy, locks));
        }
    }
    Err("OCR_PFAD_UNBRAUCHBAR".into())
}

/// `copy` auf den Inhalt von `orig` bringen und zum Lesen öffnen, ohne Schreiben/Löschen durch andere zuzulassen.
fn verified(orig: &Path, copy: &Path) -> std::io::Result<std::fs::File> {
    use std::io::Read;
    let want = std::fs::read(orig)?;
    let open = || -> std::io::Result<Option<std::fs::File>> {
        let mut o = std::fs::OpenOptions::new();
        o.read(true);
        #[cfg(windows)]
        std::os::windows::fs::OpenOptionsExt::share_mode(&mut o, 1); // FILE_SHARE_READ
        let mut f = o.open(copy)?;
        if f.metadata()?.len() != want.len() as u64 {
            return Ok(None);
        }
        let mut have = Vec::with_capacity(want.len());
        f.read_to_end(&mut have)?;
        Ok((have == want).then_some(f))
    };
    if let Ok(Some(f)) = open() {
        return Ok(f);
    }
    // neu anlegen statt überschreiben: `copy` könnte ein untergeschobener Link auf eine fremde Datei sein
    if let Err(e) = std::fs::remove_file(copy) {
        if e.kind() != std::io::ErrorKind::NotFound {
            return Err(e);
        }
    }
    std::io::Write::write_all(&mut std::fs::OpenOptions::new().write(true).create_new(true).open(copy)?, &want)?;
    open()?.ok_or_else(|| std::io::ErrorKind::InvalidData.into())
}

/// Zwischendatei, die auch bei Fehler/Panik verschwindet.
struct TempFile(PathBuf);

impl Drop for TempFile {
    fn drop(&mut self) {
        for _ in 0..20 {
            if std::fs::remove_file(&self.0).is_ok() || !self.0.exists() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
    }
}

/// Beim Start: Zwischendateien abgestürzter Läufe aus `dir` löschen (nur `pdf-note-ocr-<pid>-<n>.pdf`).
/// Die App läuft nur einmal (single-instance) → außer dem eigenen Prozess gehört keine davon mehr jemandem.
pub fn cleanup(dir: &Path) {
    let own = std::process::id().to_string();
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = e.file_name();
        let ids = name.to_str().and_then(|n| n.strip_prefix("pdf-note-ocr-")?.strip_suffix(".pdf")?.split_once('-'));
        if ids.is_some_and(|(pid, n)| digits(pid) && digits(n) && pid != own) {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

/// Erkanntes Wort in App-Koordinaten: Grundlinie links (`x`, `base`), Breite, Schriftgröße.
pub struct Word {
    text: String,
    x: f32,
    base: f32,
    width: f32,
    size: f32,
}

/// Seite rendern + erkennen. MuPDF bietet OCR nur als Dokument-Writer → Wegwerf-PDF im Temp-Ordner (nicht neben
/// der PDF), sofort wieder gelöscht; deren unsichtbarer Text liefert Wörter samt Lage.
fn recognize(doc: &PdfDocument, index: i32, datadir: &Path, tmpdir: &Path) -> Result<Vec<Word>, String> {
    // Temp zuerst; liegt er selbst unter einem Benutzernamen mit Umlaut, die gemeinsamen Ordner
    let bases: Vec<PathBuf> = std::iter::once(tmpdir.to_path_buf()).chain(["ProgramData", "PUBLIC"].iter().filter_map(std::env::var_os).map(PathBuf::from)).collect();
    let page = doc.load_page(index).map_err(err)?;
    let b = page.bounds().map_err(err)?;
    // eigener Name je Aufruf: Windows (Virenscanner/Indexer) hält frisch geschriebene Dateien kurz fest
    static N: AtomicU32 = AtomicU32::new(0);
    let tmp = TempFile(plain(tmpdir).join(format!("pdf-note-ocr-{}-{}.pdf", std::process::id(), N.fetch_add(1, Ordering::Relaxed))));
    let tmp = &tmp.0;
    // MuPDF erlaubt Leptonica nur in einem Thread zugleich (in der App der PDF-Thread; parallele Tests sonst Fehler)
    static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    // erst unter der Sperre: parallele Aufrufe überschrieben sich sonst die Kopie
    let (dir, _locks) = usable_dir(datadir, &bases)?;
    let dir_s = dir.to_str().ok_or("OCR_PFAD_UNBRAUCHBAR")?;
    let res = (|| -> Result<Vec<Word>, Error> {
        {
            let opts = format!("ocr-language=deu+eng,ocr-datadir={dir_s},resolution={DPI},compression=flate");
            let mut w = DocumentWriter::with_ocr(tmp.to_str().ok_or(Error::UnexpectedNullPtr)?, &opts)?;
            let dev = w.begin_page(Rect::new(0.0, 0.0, b.x1 - b.x0, b.y1 - b.y0))?;
            page.run(&dev, &Matrix::new_translate(-b.x0, -b.y0))?;
            w.end_page(dev)?;
        }
        let out = mupdf::Document::open(tmp.to_str().ok_or(Error::UnexpectedNullPtr)?)?;
        let mut words = Vec::new();
        for block in out.load_page(0)?.to_text_page(TextPageFlags::empty())?.blocks() {
            for line in block.lines() {
                let mut cur: Option<Word> = None;
                for c in line.chars() {
                    let ch = c.char().unwrap_or(' ');
                    let q = c.quad();
                    let right = q.ur.x.max(q.lr.x);
                    match (&mut cur, ch.is_whitespace()) {
                        (_, true) => words.extend(cur.take()),
                        (Some(w), false) => {
                            w.text.push(ch);
                            w.width = right - w.x;
                        }
                        (None, false) => {
                            let o = c.origin();
                            cur = Some(Word { text: ch.into(), x: o.x, base: o.y, width: right - o.x, size: c.size() });
                        }
                    }
                }
                words.extend(cur);
            }
        }
        Ok(words)
    })();
    res.map_err(err)
}

/// Seite hat schon Text → kein OCR (sonst doppelt).
fn has_text(doc: &PdfDocument, index: i32) -> Result<bool, Error> {
    let t = doc.load_page(index)?.to_text_page(TextPageFlags::CLIP)?;
    Ok(t.blocks().any(|b| b.lines().any(|l| l.chars().any(|c| c.char().is_some_and(|ch| !ch.is_whitespace())))))
}

/// Eine Seite erkennen, ohne sie zu ändern; `None` = hat schon Text.
pub fn page(doc: &PdfDocument, index: i32) -> Result<Option<Vec<Word>>, String> {
    if has_text(doc, index).map_err(err)? {
        return Ok(None);
    }
    recognize(doc, index, &datadir(), &std::env::temp_dir()).map(Some)
}

/// Ergebnisse von `page` in einem Rutsch auf die Seiten legen. Rückgabe = Hinweis für den Nutzer.
pub fn finish(doc: &mut PdfDocument, found: &[(i32, Vec<Word>)]) -> Result<Option<String>, String> {
    let (mut done, mut empty) = (0, 0);
    for (i, words) in found {
        if words.is_empty() {
            empty += 1;
            continue;
        }
        embed(doc, *i, words)?;
        done += 1;
    }
    Ok(Some(match (done, empty) {
        (0, 0) => "OCR_NICHTS_ZU_TUN".into(),
        (d, 0) => format!("OCR_ERKANNT: {d}"),
        (0, e) => format!("OCR_LEER: {e}"),
        (d, e) => format!("OCR_ERKANNT: {d}\nOCR_LEER: {e}"),
    }))
}

/// Alle Seiten ohne Text am Stück erkennen. Die App ruft `page`/`finish` einzeln (`lib.rs`), damit
/// dazwischen gerendert und abgebrochen werden kann.
pub fn ocr(doc: &mut PdfDocument) -> Result<Option<String>, String> {
    let mut found = Vec::new();
    for i in 0..doc.page_count().map_err(err)? {
        if let Some(words) = page(doc, i)? {
            found.push((i, words));
        }
    }
    finish(doc, &found)
}

/// Wörter unsichtbar auf die Seite legen: je Wort Grundlinie + Größe, Breite per Tz an die erkannte angepasst.
fn embed(doc: &mut PdfDocument, index: i32, words: &[Word]) -> Result<(), String> {
    let page = doc.load_pdf_page(index).map_err(err)?;
    let all: String = words.iter().map(|w| w.text.as_str()).collect();
    let fonts = substitute(doc, &page, "Helvetica", &all, &mut Vec::new()).map_err(err)?;
    let inv = base_matrix(&page).map_err(err)?.invert().ok_or("SEITE_NICHT_ABBILDBAR")?;
    let mut s = b"q\n".to_vec();
    s.extend(contents(&page).map_err(err)?);
    let mut t = format!("\nQ\nBT\n3 Tr\n/{} 1 Tf\n", fonts.keys[0]);
    for w in words {
        let glyphs: Vec<_> = w.text.chars().filter_map(|c| fonts.map.get(&c)).collect();
        let natural: f32 = glyphs.iter().map(|g| g.width / 1000.0 * w.size).sum();
        if glyphs.is_empty() || natural <= 0.0 || w.size <= 0.0 {
            continue;
        }
        let tz = (100.0 * w.width / natural).clamp(10.0, 1000.0);
        // Größe in die Matrix, Tf bleibt 1
        let m = mul(&Matrix::new(w.size, 0.0, 0.0, -w.size, w.x, w.base), &inv);
        let hex: String = glyphs.iter().flat_map(|g| g.code.iter()).map(|x| format!("{x:02X}")).collect();
        t += &format!("{tz:.1} Tz {} {} {} {} {} {} Tm <{hex}> Tj\n", m.a, m.b, m.c, m.d, m.e, m.f);
    }
    t += "ET\n";
    s.extend(t.into_bytes());
    let stream = doc.add_stream(&mupdf::Buffer::from_bytes(&s).map_err(err)?, None, false).map_err(err)?;
    page.object().dict_put("Contents", stream).map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kopie_schreibt_nicht_durch_links() {
        let d = std::env::temp_dir().join(format!("pdfnote-link-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let (orig, fremd, copy) = (d.join("orig"), d.join("fremd"), d.join("copy"));
        std::fs::write(&orig, "daten").unwrap();
        std::fs::write(&fremd, "wichtig").unwrap();
        std::fs::hard_link(&fremd, &copy).unwrap();
        drop(verified(&orig, &copy).unwrap());
        assert_eq!(std::fs::read_to_string(&fremd).unwrap(), "wichtig");
        assert_eq!(std::fs::read_to_string(&copy).unwrap(), "daten");
        std::fs::remove_dir_all(d).unwrap();
    }
    use mupdf::{Colorspace, Image, Size};

    #[test]
    fn langpfad_praefix_weg() {
        let p = |s: &str| plain(Path::new(s)).to_str().unwrap().to_string();
        assert_eq!(p(r"\\?\C:\a b\tessdata"), r"C:\a b\tessdata");
        assert_eq!(p(r"\\?\UNC\server\share\x"), r"\\server\share\x");
        assert_eq!(p(r"C:\x"), r"C:\x");
        assert_eq!(p(r"\\?\Volume{1}\x"), r"\\?\Volume{1}\x");
    }

    /// Wie installiert: Sprachdaten unter `\\?\…`, dazu Umlaute und Leerzeichen in Daten- und Temp-Pfad.
    #[test]
    fn ocr_mit_langpfad_und_umlauten() {
        let dir = std::env::temp_dir().join(format!("pdf-note-unit-ü ß-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for f in ["deu.traineddata", "eng.traineddata"] {
            std::fs::copy(datadir().join(f), dir.join(f)).unwrap();
        }
        let mut src = PdfDocument::new();
        crate::notebook::render(&mut src, 0, "# Rechnung 4711", true, &[]).unwrap();
        let long = dir.canonicalize().unwrap();
        assert!(long.to_str().unwrap().starts_with(r"\\?\"));
        let words = recognize(&src, 0, &long, &long).unwrap();
        assert!(words.iter().any(|w| w.text.contains("4711")));
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 2, "Zwischendatei bleibt nicht liegen");
        let _ = std::fs::remove_dir_all(dir);
    }

    /// Komma im Installationspfad (trennt die OCR-Optionen) → Kopie der Sprachdaten, Erkennung läuft.
    #[test]
    fn ocr_mit_komma_im_pfad() {
        let root = std::env::temp_dir().join(format!("pdf-note-unit-komma-{}", std::process::id()));
        let dir = root.join("Ä, b");
        std::fs::create_dir_all(&dir).unwrap();
        for f in LANGS {
            std::fs::copy(datadir().join(f), dir.join(f)).unwrap();
        }
        let mut src = PdfDocument::new();
        crate::notebook::render(&mut src, 0, "# Rechnung 4711", true, &[]).unwrap();
        let words = recognize(&src, 0, &dir, &root).unwrap();
        assert!(words.iter().any(|w| w.text.contains("4711")));
        let _ = std::fs::remove_dir_all(root);
    }

    /// Fremder Inhalt in der Kopie (gleiche Größe) wird nicht benutzt, sondern ersetzt.
    #[test]
    fn manipulierte_sprachdaten_werden_ersetzt() {
        let root = std::env::temp_dir().join(format!("pdf-note-unit-kopie-{}", std::process::id()));
        let dir = root.join("a,b");
        std::fs::create_dir_all(&dir).unwrap();
        for f in LANGS {
            std::fs::write(dir.join(f), b"original").unwrap();
        }
        let bases = [root.clone()];
        let (copy, locks) = usable_dir(&dir, &bases).unwrap();
        assert!(usable(&copy));
        #[cfg(windows)]
        assert!(std::fs::write(copy.join(LANGS[0]), b"x").is_err(), "während der Nutzung gesperrt");
        drop(locks);
        std::fs::write(copy.join(LANGS[0]), b"gefaelsc").unwrap();
        let (copy, _locks) = usable_dir(&dir, &bases).unwrap();
        assert_eq!(std::fs::read(copy.join(LANGS[0])).unwrap(), b"original");
        drop(_locks);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn verwaiste_zwischendateien_weg() {
        let dir = std::env::temp_dir().join(format!("pdf-note-unit-cleanup-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let own = format!("pdf-note-ocr-{}-0.pdf", std::process::id());
        let keep = [own.as_str(), "pdf-note-ocr-x-1.pdf", "pdf-note-ocr-12.pdf", "andere.pdf"];
        for f in keep.iter().chain(&["pdf-note-ocr-4-0.pdf"]) {
            std::fs::write(dir.join(f), b"x").unwrap();
        }
        cleanup(&dir);
        assert!(!dir.join("pdf-note-ocr-4-0.pdf").exists());
        assert!(keep.iter().all(|f| dir.join(f).exists()));
        let _ = std::fs::remove_dir_all(dir);
    }

    /// Seite mit gerendertem Text als Bild (kein Text-Objekt) → OCR → Text gefunden, Seitenbild unverändert.
    #[test]
    fn scan_wird_durchsuchbar() {
        // Text erst als Markdown-Seite setzen, dann als Bild auf eine neue Seite = künstlicher Scan
        let mut src = PdfDocument::new();
        crate::notebook::render(&mut src, 0, "# Rechnung Nummer 4711\n\n# Hello World Scanner", true, &[]).unwrap();
        let pix = src.load_page(0).unwrap().to_pixmap(&Matrix::new_scale(3.0, 3.0), &Colorspace::device_gray(), false, false).unwrap();
        let img = Image::from_pixmap(&pix).unwrap();

        let mut d = PdfDocument::new();
        let mut page = d.new_page(Size::A4).unwrap();
        page.insert_image(&mut d, Rect::new(0.0, 0.0, 595.0, 842.0), mupdf::pdf::PageImageSource::Image(&img), Default::default()).unwrap();
        assert!(!has_text(&d, 0).unwrap());
        let before = crate::pdf::render_png(&d, 0, 0.5).unwrap();

        let note = ocr(&mut d).unwrap().unwrap();
        assert_eq!(note, "OCR_ERKANNT: 1");
        let text = crate::pdf::page_texts(&d).unwrap().join(" ");
        for w in ["Rechnung", "4711", "Hello", "World"] {
            assert!(text.contains(w), "„{w}“ fehlt in {text:?}");
        }
        assert!(!crate::nav::search(&d, "Rechnung").unwrap().is_empty());
        assert_eq!(crate::pdf::render_png(&d, 0, 0.5).unwrap(), before, "Text muss unsichtbar sein");
        // unsichtbarer OCR-Text: Seite bleibt Scan (Bild nicht wählbar), Text aber markierbar
        assert!(crate::pdf::is_scan(&d, 0).unwrap());
        let chars: String = crate::text::chars(&d, 0).unwrap().into_iter().map(|l| l.text).collect();
        assert!(chars.contains("4711"), "{chars:?}");
        // zweiter Lauf: Seite hat jetzt Text → nichts doppelt
        assert!(ocr(&mut d).unwrap().unwrap().contains("OCR_NICHTS_ZU_TUN"));
    }
}
