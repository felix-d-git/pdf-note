pub mod detect;
pub mod form;
pub mod form_text;
pub mod nav;
pub mod notebook;
pub mod ocr;
pub mod orig;
pub mod pdf;
pub mod recovery;
pub mod text;

use mupdf::pdf::PdfDocument;
use std::collections::{HashMap, HashSet};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, mpsc};
use tauri::ipc::Response;

/// Eine offene PDF (ein Tab). Mehrere leben nebeneinander im Worker-Thread, jede mit eigenem Undo-Stand.
pub struct Open {
    path: PathBuf,
    doc: PdfDocument,
    /// Stände für Undo von Seitenoperationen; `None` = wegen Speichergrenze verworfen.
    snaps: Vec<Option<Vec<u8>>>,
    rev: usize,
    /// Änderungszeit + Größe beim Öffnen/letzten Speichern – Ersatz für eine Sperrdatei.
    stamp: Option<FileStamp>,
    /// Öffnen-Passwort der Datei: nur im RAM, Strg+S verschlüsselt damit wieder (nie gespeichert/geloggt).
    password: Option<String>,
    /// per „Speichern unter“ ohne Passwort abgelegt → Strg+S schreibt unverschlüsselt (das Dokument im RAM
    /// kennt sonst noch die Verschlüsselung der alten Datei)
    plain: bool,
    /// Zählt jede Änderung am Arbeitsdokument (Operation, Undo/Redo): OCR verwirft sonst veraltete Ergebnisse.
    edits: u64,
    /// Undo-Stände fielen weg (`cut`) und das wurde schon gemeldet (`told`).
    cut: bool,
    told: bool,
    /// Zwischensicherung (#67) dieses Dokuments, falls eine auf der Platte liegt
    backup: Option<PathBuf>,
    /// Zählt Speichern/Verwerfen: eine gerade entstehende Sicherung ist danach überholt
    saves: u64,
    /// verschlüsselt (auch nur Besitzerpasswort) oder mit Passwort gespeichert → nie zwischensichern
    secret: bool,
    /// wiederhergestellt, Original extern geändert oder weg → nur „Speichern unter“
    detached: bool,
    /// Druckkopie (#108) mit den ungespeicherten Objekten, nur im RAM, bis die letzte Seite gerendert ist
    printing: Option<PdfDocument>,
}

/// 200 dpi; riesige Seiten begrenzt `pdf::render_png`.
const PRINT_SCALE: f32 = 200.0 / 72.0;

/// Fehlertext: das Frontend öffnet „Speichern unter“.
pub const SAVE_AS_ONLY: &str = "NUR_SPEICHERN_UNTER";
/// Die Seiten-Zwischenablage stammt aus einem geschützten Dokument.
static CLIP_SECRET: AtomicBool = AtomicBool::new(false);

/// Hinweiscode: ältere Undo-Stände wurden wegen der Speichergrenze verworfen (einmal je Dokument).
pub const UNDO_CUT: &str = "UNDO_GEKUERZT";
pub const OCR_CANCELLED: &str = "OCR_ABGEBROCHEN";

type FileStamp = (std::time::SystemTime, u64);

fn file_stamp(path: &std::path::Path) -> Option<FileStamp> {
    let m = std::fs::metadata(path).ok()?;
    Some((m.modified().ok()?, m.len()))
}

/// Fehlertext, auf den das Frontend mit einer Nachfrage reagiert.
pub const EXTERN_CHANGED: &str = "EXTERN_GEAENDERT";

/// ponytail: ganze PDF je Seitenoperation im RAM; Deltas erst, wenn große PDFs das sprengen
const SNAP_LIMIT: usize = 256 << 20;

/// Älteste Stände über der Grenze verwerfen; der vorige (`rev - 1`) und der aktuelle bleiben immer.
fn trim(snaps: &mut [Option<Vec<u8>>], rev: usize, limit: usize) -> bool {
    let mut total: usize = snaps.iter().flatten().map(Vec::len).sum();
    let mut cut = false;
    for s in snaps.iter_mut().take(rev.saturating_sub(1)) {
        if total <= limit {
            break;
        }
        if let Some(b) = s.take() {
            total -= b.len();
            cut = true;
        }
    }
    cut
}

impl Open {
    /// Öffnen: eigene Annotationen werden zu bearbeitbaren Objekten, fremde bleiben im Seitenbild.
    pub fn open(path: PathBuf, password: Option<String>) -> Result<(Self, PageState), String> {
        let stamp = file_stamp(&path);
        let (doc, locked) = pdf::open_with(&path, password.as_deref())?;
        let password = password.filter(|_| locked);
        let secret = locked || encrypted(&doc);
        // Rest eines abgebrochenen Speicherns (Absturz/Kill) wegräumen: keine Zusatzdatei neben der PDF
        let _ = std::fs::remove_file(pdf::tmp_path(&path));
        let n = doc.page_count().map_err(|e| e.to_string())?;
        let items = pdf::take_own(&doc, 0..n).map_err(|e| e.to_string())?;
        let open = Open { path, doc, snaps: Vec::new(), rev: 0, stamp, password, edits: 0, cut: false, told: false, backup: None, saves: 0, secret, detached: false, plain: false, printing: None };
        let sizes = open.sizes()?;
        Ok((open, PageState { sizes, rev: 0, inserted: 0, items, warning: None }))
    }

    /// Kopie des Arbeitsdokuments + Objekte atomar schreiben. Ohne `target` in die offene PDF.
    /// Wurde die offene PDF seit dem Öffnen/Speichern extern geändert → `EXTERN_CHANGED`, außer `force`.
    /// Offene Datei: bleibt so verschlüsselt wie geöffnet. Anderes Ziel: AES-256 mit `password`, ohne → unverschlüsselt.
    /// Anderes Ziel ohne `flat` = „Speichern unter“: das Dokument gehört danach zur neuen Datei, die alte bleibt wie
    /// sie ist. Mit `flat` ein Export: am offenen Dokument ändert sich nichts.
    pub fn save(&mut self, items: &[pdf::Item], target: Option<&std::path::Path>, flat: bool, force: bool, password: Option<&str>) -> Result<(), String> {
        let own = target.is_none_or(|t| same_file(t, &self.path));
        // flach über die offene Datei: eigene Objekte wären danach doppelt (eingebrannt + bearbeitbar);
        // Passwort nur für eine neue Datei: die offene bleibt unberührt
        if (flat || password.is_some()) && own {
            return Err("NICHT_UEBER_OFFENE_DATEI".into());
        }
        if own && self.detached {
            return Err(SAVE_AS_ONLY.into());
        }
        if own && !force && file_stamp(&self.path) != self.stamp {
            return Err(EXTERN_CHANGED.into());
        }
        let crypt = match (own, &self.password, password) {
            (true, Some(pw), _) => pdf::Crypt::Aes256(pw),
            (true, None, _) if self.plain => pdf::Crypt::None,
            (true, None, _) => pdf::Crypt::Keep,
            (false, _, Some(pw)) => pdf::Crypt::Aes256(pw),
            (false, _, None) => pdf::Crypt::None,
        };
        let dest = target.unwrap_or(&self.path);
        // `pdf::save` arbeitet auf einer Kopie: nach einer Panik bleibt höchstens die Temp-Datei → weg damit
        catch_unwind(AssertUnwindSafe(|| pdf::save(&self.doc, items, dest, flat, crypt))).unwrap_or_else(|_| {
            let _ = std::fs::remove_file(pdf::tmp_path(dest));
            Err("INTERNER_FEHLER_SPEICHERN".into())
        })?;
        if flat {
            return Ok(());
        }
        if let Some(t) = target.filter(|_| !own) {
            self.path = t.to_path_buf();
            self.password = password.map(str::to_owned);
            self.plain = password.is_none();
            self.secret = password.is_some();
            self.detached = false;
        }
        self.stamp = file_stamp(&self.path);
        self.drop_backup();
        Ok(())
    }

    /// Druckkopie anlegen (Dokument + Objekte wie beim Speichern); das Dokument selbst bleibt unberührt.
    /// Liefert die Seitengrößen in pt.
    pub fn print_prepare(&mut self, items: &[pdf::Item]) -> Result<Vec<[f32; 2]>, String> {
        self.printing = None;
        let copy = catch_unwind(AssertUnwindSafe(|| pdf::with_items(&self.doc, items, true))).unwrap_or_else(|_| Err("INTERNER_FEHLER_DRUCKEN".into()))?;
        let sizes = pdf::page_sizes(&copy).map_err(|e| e.to_string())?;
        self.printing = Some(copy);
        Ok(sizes)
    }

    /// Eine Seite der Druckkopie als PNG; nach der letzten wird die Kopie freigegeben.
    pub fn print_page(&mut self, index: i32) -> Result<Vec<u8>, String> {
        let copy = self.printing.as_ref().ok_or("KEINE_DRUCKKOPIE")?;
        let png = pdf::render_png(copy, index, PRINT_SCALE).map_err(|e| e.to_string())?;
        if copy.page_count().is_ok_and(|n| index + 1 >= n) {
            self.printing = None;
        }
        Ok(png)
    }

    fn drop_backup(&mut self) {
        self.saves += 1;
        if let Some(f) = self.backup.take() {
            recovery::remove(&f);
        }
    }

    pub fn page_op(&mut self, op: &pdf::PageOp) -> Result<PageState, String> {
        // Seiten aus geschützten Quellen dürfen nicht über ein anderes Dokument in die Sicherung geraten
        let secret = match op {
            pdf::PageOp::Paste { .. } => CLIP_SECRET.load(Ordering::Relaxed),
            pdf::PageOp::InsertFile { path, .. } => pdf::open_with(path, None).is_ok_and(|(d, _)| encrypted(&d)),
            _ => false,
        };
        if secret {
            self.secret = true;
            self.drop_backup();
        }
        self.apply(|d| pdf::page_op(d, op))
    }

    /// Mehrere Felder (Seite, Feld) in einem Undo-Schritt; ein Fehler → keines.
    pub fn form_create(&mut self, fields: &[(i32, form::NewField)]) -> Result<PageState, String> {
        if fields.is_empty() {
            return Err("KEINE_FELDER".into());
        }
        // ponytail: `create` liest je Feld alle Feldnamen des Dokuments; bündeln, wenn große PDFs haken
        self.apply(|d| fields.iter().try_for_each(|(page, f)| form::create(d, *page, f)).map(|()| pdf::OpResult::default()))
    }

    /// Eine Änderung = ein Undo-Stand. Bei Fehler oder Panik kann das Dokument halb geändert sein
    /// → Stand von vorher zurückholen.
    fn apply(&mut self, f: impl FnOnce(&mut PdfDocument) -> Result<pdf::OpResult, String>) -> Result<PageState, String> {
        if self.snaps.is_empty() {
            self.snaps.push(Some(pdf::to_bytes(&self.doc)?));
        }
        let res = catch_unwind(AssertUnwindSafe(|| {
            let r = f(&mut self.doc)?;
            Ok((r, pdf::to_bytes(&self.doc)?))
        }))
        .unwrap_or_else(|_| Err("INTERNER_FEHLER".to_string()));
        let (r, bytes) = match res {
            Ok(x) => x,
            Err(e) => {
                let _ = self.load(self.rev);
                return Err(e);
            }
        };
        self.snaps.truncate(self.rev + 1);
        self.snaps.push(Some(bytes));
        self.rev += 1;
        self.edits += 1;
        self.cut |= trim(&mut self.snaps, self.rev, SNAP_LIMIT);
        // das eine `warning`-Feld: hat die Operation selbst einen Hinweis, folgt der Code beim nächsten Mal
        let mut warning = r.warning;
        if warning.is_none() && self.cut && !self.told {
            warning = Some(UNDO_CUT.into());
            self.told = true;
        }
        Ok(PageState { sizes: self.sizes()?, rev: self.rev, inserted: r.inserted, items: r.items, warning })
    }

    pub fn load(&mut self, rev: usize) -> Result<(), String> {
        let bytes = self.snaps.get(rev).and_then(Option::as_ref).ok_or("STAND_NICHT_VERFUEGBAR")?;
        self.doc = PdfDocument::from_bytes(bytes).map_err(|e| e.to_string())?;
        self.rev = rev;
        self.edits += 1;
        Ok(())
    }

    pub fn doc(&self) -> &PdfDocument {
        &self.doc
    }

    pub fn sizes(&self) -> Result<Vec<[f32; 2]>, String> {
        pdf::page_sizes(&self.doc).map_err(|e| e.to_string())
    }
}

/// Verschlüsselt, auch wenn nur ein Besitzerpasswort gesetzt ist (öffnet ohne Abfrage).
fn encrypted(d: &PdfDocument) -> bool {
    !matches!(d.trailer().and_then(|t| t.get_dict("Encrypt")), Ok(None))
}

#[derive(serde::Serialize)]
pub struct PageState {
    pub sizes: Vec<[f32; 2]>,
    pub rev: usize,
    pub inserted: i32,
    pub items: Vec<pdf::Item>,
    pub warning: Option<String>,
}

/// Offene PDFs nach Tab-ID (vergibt das Frontend).
type Docs = HashMap<u32, Open>;
type Job = Box<dyn FnOnce(&mut Docs) + Send>;

/// MuPDF-Objekte sind nicht `Send` (Kontext pro Thread) → ein fester Thread besitzt das Dokument,
/// Befehle schicken ihm Aufträge.
struct Worker(mpsc::Sender<Job>);

impl Worker {
    fn start() -> Self {
        let (tx, rx) = mpsc::channel::<Job>();
        std::thread::spawn(move || {
            let mut docs = Docs::new();
            for job in rx {
                // Panik in einem Auftrag darf den Thread nicht beenden; Aufrufer bekommt Fehler (Antwortkanal fällt weg)
                let _ = catch_unwind(AssertUnwindSafe(|| job(&mut docs)));
            }
        });
        Worker(tx)
    }

    // ponytail: ein Thread für alle Dokumente, Rendern blockiert Speichern; Thread je Dokument, wenn Split-View hakt
    async fn run<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Docs) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        let (tx, rx) = mpsc::channel();
        self.0
            .send(Box::new(move |o| {
                let _ = tx.send(f(o));
            }))
            .map_err(|e| e.to_string())?;
        // Warten nicht auf einem Tokio-Worker blockieren
        tauri::async_runtime::spawn_blocking(move || rx.recv())
            .await
            .map_err(|e| e.to_string())?
            .map_err(|_| "PDF_AUFTRAG_ABGEBROCHEN".to_string())?
    }
}

fn same_file(a: &std::path::Path, b: &std::path::Path) -> bool {
    match (a.canonicalize(), b.canonicalize()) {
        (Ok(a), Ok(b)) => a == b,
        _ => a == b,
    }
}

/// Fehlertext: das Schreibziel gehört zu einem anderen offenen Dokument.
pub const TARGET_OPEN: &str = "ZIEL_OFFEN";

/// Nie still über eine andere offene Datei schreiben; `id` darf sein eigenes Ziel (Strg+S).
fn free_target(d: &Docs, id: Option<u32>, target: &Path) -> Result<(), String> {
    let own = id.and_then(|i| d.get(&i)).is_some_and(|o| same_file(target, &o.path));
    if !own && d.iter().any(|(k, o)| Some(*k) != id && same_file(target, &o.path)) {
        return Err(TARGET_OPEN.into());
    }
    Ok(())
}

fn doc(d: &mut Docs, id: u32) -> Result<&mut Open, String> {
    d.get_mut(&id).ok_or_else(|| "PDF_NICHT_GEOEFFNET".into())
}

#[tauri::command]
async fn open_pdf(w: tauri::State<'_, Worker>, id: u32, path: PathBuf, password: Option<String>) -> Result<PageState, String> {
    w.run(move |d| {
        let (open, state) = Open::open(path, password)?;
        d.insert(id, open);
        Ok(state)
    })
    .await
}

/// Tab geschlossen: Dokument und Undo-Stände freigeben.
#[tauri::command]
async fn close_pdf(w: tauri::State<'_, Worker>, id: u32) -> Result<(), String> {
    w.run(move |d| {
        // Schließen erst nach Speichern oder Verwerfen → Sicherung weg
        if let Some(mut o) = d.remove(&id) {
            o.drop_backup();
        }
        Ok(())
    })
    .await
}

#[tauri::command]
async fn render_page(w: tauri::State<'_, Worker>, id: u32, index: i32, scale: f32) -> Result<Response, String> {
    w.run(move |d| pdf::render_png(&doc(d, id)?.doc, index, scale).map_err(|e| e.to_string()))
        .await
        .map(Response::new)
}

/// Vorschau für den Markdown-Editor: Satz in eine Wegwerf-PDF, nichts am offenen Dokument.
#[tauri::command]
async fn markdown_preview(w: tauri::State<'_, Worker>, source: String, formulas: Vec<notebook::Formula>, scale: f32) -> Result<Response, String> {
    w.run(move |_| {
        let mut d = mupdf::pdf::PdfDocument::new();
        notebook::render(&mut d, 0, &source, true, &formulas)?;
        pdf::render_png(&d, 0, scale).map_err(|e| e.to_string())
    })
    .await
    .map(Response::new)
}

#[tauri::command]
async fn print_prepare(w: tauri::State<'_, Worker>, id: u32, items: Vec<pdf::Item>) -> Result<Vec<[f32; 2]>, String> {
    w.run(move |d| doc(d, id)?.print_prepare(&items)).await
}

#[tauri::command]
async fn print_page(w: tauri::State<'_, Worker>, id: u32, index: i32) -> Result<Response, String> {
    w.run(move |d| doc(d, id)?.print_page(index)).await.map(Response::new)
}

/// `true`: das Dokument gehört jetzt zu `target` („Speichern unter“, siehe `Open::save`).
#[tauri::command]
async fn save_pdf(
    w: tauri::State<'_, Worker>,
    id: u32,
    items: Vec<pdf::Item>,
    target: Option<PathBuf>,
    flat: bool,
    force: bool,
    password: Option<String>,
) -> Result<bool, String> {
    w.run(move |d| {
        if let Some(t) = &target {
            free_target(d, Some(id), t)?;
        }
        let o = doc(d, id)?;
        o.save(&items, target.as_deref(), flat, force, password.as_deref())?;
        Ok(target.is_some() && !flat)
    })
    .await
}

/// Zwischensicherung: nur der Schnappschuss und das Umbenennen laufen im Worker, Aufbauen und Schreiben daneben.
async fn backup(w: &Worker, dir: PathBuf, id: u32, items: Vec<pdf::Item>) -> Result<(), String> {
    let snap = w
        .run(move |d| {
            let o = doc(d, id)?;
            if o.secret {
                return Ok(None);
            }
            let bytes = match o.snaps.get(o.rev).and_then(Option::as_ref) {
                // Schnappschüsse tragen noch die alte Verschlüsselung → so wäre die Sicherung nicht zu öffnen
                _ if o.plain => pdf::write(&o.doc, pdf::Crypt::None)?.into(),
                Some(b) => b.clone(),
                None => pdf::to_bytes(&o.doc)?,
            };
            Ok(Some((bytes, o.saves, recovery::Meta { path: o.path.clone(), time: recovery::now(), stamp: o.stamp })))
        })
        .await?;
    let Some((bytes, saves, meta)) = snap else { return Ok(()) };
    let file = recovery::file(&dir, &recovery::key_for(id))?;
    let f = file.clone();
    let part = blocking(move || recovery::write_part(&f, &bytes, &items)).await?;
    w.run(move |d| match d.get_mut(&id) {
        // inzwischen nicht gespeichert, geschlossen oder geschützt geworden
        Some(o) if o.saves == saves && !o.secret => {
            recovery::commit(&part, &file, &meta)?;
            if let Some(old) = o.backup.replace(file.clone()).filter(|old| *old != file) {
                recovery::remove(&old);
            }
            Ok(())
        }
        _ => {
            let _ = std::fs::remove_file(part);
            Ok(())
        }
    })
    .await
}

/// Sicherung als Dokument `id` öffnen; gearbeitet und gespeichert wird zum Originalpfad.
fn restore(d: &mut Docs, dir: &Path, id: u32, key: &str) -> Result<Restored, String> {
    let file = recovery::file(dir, key)?;
    let meta = recovery::meta(&file)?;
    let (mut open, state) = Open::open(file.clone(), None)?;
    open.detached = meta.stamp.is_none() || file_stamp(&meta.path) != meta.stamp;
    open.path = meta.path.clone();
    open.stamp = meta.stamp;
    open.backup = Some(file);
    d.insert(id, open);
    Ok(Restored { path: meta.path, state })
}

#[derive(serde::Serialize)]
struct Restored {
    path: PathBuf,
    state: PageState,
}

struct RecoveryDir(PathBuf);

#[tauri::command]
async fn recovery_write(w: tauri::State<'_, Worker>, dir: tauri::State<'_, RecoveryDir>, id: u32, items: Vec<pdf::Item>) -> Result<(), String> {
    backup(&w, dir.0.clone(), id, items).await
}

/// Stand wieder wie gespeichert (Undo) → Sicherung weg.
#[tauri::command]
async fn recovery_drop(w: tauri::State<'_, Worker>, id: u32) -> Result<(), String> {
    w.run(move |d| {
        doc(d, id)?.drop_backup();
        Ok(())
    })
    .await
}

/// Reguläres Beenden (alles gespeichert oder verworfen): Sicherungen der offenen Dokumente löschen.
#[tauri::command]
async fn recovery_drop_open(w: tauri::State<'_, Worker>) -> Result<(), String> {
    w.run(|d| {
        d.values_mut().for_each(Open::drop_backup);
        Ok(())
    })
    .await
}

#[tauri::command]
async fn recovery_list(dir: tauri::State<'_, RecoveryDir>) -> Result<Vec<recovery::Offer>, String> {
    let dir = dir.0.clone();
    blocking(move || Ok(recovery::list(&dir))).await
}

#[tauri::command]
async fn recovery_open(w: tauri::State<'_, Worker>, dir: tauri::State<'_, RecoveryDir>, id: u32, key: String) -> Result<Restored, String> {
    let dir = dir.0.clone();
    w.run(move |d| restore(d, &dir, id, &key)).await
}

#[tauri::command]
async fn recovery_discard(dir: tauri::State<'_, RecoveryDir>, key: String) -> Result<(), String> {
    let file = recovery::file(&dir.0, &key)?;
    blocking(move || {
        recovery::remove(&file);
        Ok(())
    })
    .await
}

#[tauri::command]
async fn page_op(app: tauri::AppHandle, w: tauri::State<'_, Worker>, c: tauri::State<'_, OcrCancel>, id: u32, op: pdf::PageOp) -> Result<PageState, String> {
    if matches!(op, pdf::PageOp::Ocr) {
        use tauri::Emitter;
        return ocr_pages(&w, &c, id, |done, total| {
            let _ = app.emit("ocr-progress", OcrProgress { id, done, total });
        })
        .await;
    }
    w.run(move |d| doc(d, id)?.page_op(&op)).await
}

#[derive(Clone, serde::Serialize)]
struct OcrProgress {
    id: u32,
    done: i32,
    total: i32,
}

/// Tabs, deren laufende Texterkennung abbrechen soll.
#[derive(Default)]
struct OcrCancel(Mutex<HashSet<u32>>);

impl OcrCancel {
    fn set(&self) -> std::sync::MutexGuard<'_, HashSet<u32>> {
        self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

/// Texterkennung als ein Auftrag je Seite (nur lesend), dazwischen kommen Rendern & Co. dran; erst am Ende
/// wird alles in einem Schritt eingefügt (ein Undo-Stand). Abbruch → nichts geändert.
async fn ocr_pages(w: &Worker, cancel: &OcrCancel, id: u32, progress: impl Fn(i32, i32)) -> Result<PageState, String> {
    cancel.set().remove(&id);
    let (count, edits) = w
        .run(move |d| {
            let o = doc(d, id)?;
            Ok((o.doc.page_count().map_err(|e| e.to_string())?, o.edits))
        })
        .await?;
    let mut found = Vec::new();
    progress(0, count);
    for i in 0..count {
        if cancel.set().contains(&id) {
            return Err(OCR_CANCELLED.into());
        }
        if let Some(words) = w.run(move |d| ocr::page(&doc(d, id)?.doc, i)).await? {
            found.push((i, words));
        }
        progress(i + 1, count);
    }
    if cancel.set().contains(&id) {
        return Err(OCR_CANCELLED.into());
    }
    w.run(move |d| {
        let o = doc(d, id)?;
        if o.edits != edits {
            return Err("DOKUMENT_GEAENDERT".into());
        }
        o.apply(|d| Ok(pdf::OpResult { warning: ocr::finish(d, &found)?, ..Default::default() }))
    })
    .await
}

/// Laufende Texterkennung des Tabs nach der aktuellen Seite beenden.
#[tauri::command]
fn cancel_ocr(c: tauri::State<'_, OcrCancel>, id: u32) {
    c.set().insert(id);
}

/// Seiten (0-basiert) samt Objekten in die app-interne Seiten-Zwischenablage; Einfügen = `page_op` `paste`.
#[tauri::command]
async fn copy_pages(w: tauri::State<'_, Worker>, id: u32, pages: Vec<i32>, items: Vec<pdf::Item>) -> Result<(), String> {
    w.run(move |d| {
        let o = doc(d, id)?;
        pdf::copy_pages(&o.doc, &pages, &items)?;
        CLIP_SECRET.store(o.secret, Ordering::Relaxed);
        Ok(())
    })
    .await
}

/// Boxen der wählbaren Original-Objekte einer Seite.
#[tauri::command]
async fn orig_objects(w: tauri::State<'_, Worker>, id: u32, index: i32) -> Result<Vec<[f32; 4]>, String> {
    w.run(move |d| orig::boxes(&doc(d, id)?.doc, index)).await
}

/// Erkannte Textabsätze einer Seite (Original-Text bearbeiten).
#[tauri::command]
async fn text_paragraphs(w: tauri::State<'_, Worker>, id: u32, index: i32) -> Result<Vec<text::Para>, String> {
    w.run(move |d| text::paragraphs(&doc(d, id)?.doc, index)).await
}

/// Zeichen einer Seite (inkl. OCR-Text) für die Textauswahl.
#[tauri::command]
async fn text_chars(w: tauri::State<'_, Worker>, id: u32, index: i32) -> Result<Vec<text::CharLine>, String> {
    w.run(move |d| text::chars(&doc(d, id)?.doc, index)).await
}

/// Formularfelder einer Seite.
#[tauri::command]
async fn form_fields(w: tauri::State<'_, Worker>, id: u32, index: i32) -> Result<Vec<form::Field>, String> {
    w.run(move |d| form::fields(&doc(d, id)?.doc, index)).await
}

/// Vorschläge für Formularfelder einer Seite; schreibt nichts.
#[tauri::command]
async fn form_detect(w: tauri::State<'_, Worker>, id: u32, index: i32) -> Result<Vec<form::NewField>, String> {
    w.run(move |d| detect::detect(&doc(d, id)?.doc, index)).await
}

#[tauri::command]
async fn form_create(w: tauri::State<'_, Worker>, id: u32, fields: Vec<(i32, form::NewField)>) -> Result<PageState, String> {
    w.run(move |d| doc(d, id)?.form_create(&fields)).await
}

/// „Formular aus Text“: neue Seite(n) mit Feldern bei Index `at`, ein Undo-Schritt.
#[tauri::command]
async fn form_text(w: tauri::State<'_, Worker>, id: u32, at: i32, text: String) -> Result<PageState, String> {
    w.run(move |d| doc(d, id)?.apply(|p| form_text::insert(p, at, &text))).await
}

/// Neue Notiz-PDF anlegen (danach öffnet das Frontend sie als Tab).
#[tauri::command]
async fn new_pdf(w: tauri::State<'_, Worker>, path: PathBuf) -> Result<(), String> {
    let p = path.clone();
    w.run(move |d| free_target(d, None, &p)).await?;
    blocking(move || notebook::new_pdf(&path)).await
}

/// Datei-/Bildarbeit abseits des Hauptthreads (nicht erreichbares Netzlaufwerk friert sonst das Fenster ein).
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

/// Zuletzt geöffnet/Favoriten: welche Pfade noch als Datei existieren (fehlende blendet das Frontend aus).
#[tauri::command]
async fn existing(paths: Vec<PathBuf>) -> Result<Vec<bool>, String> {
    blocking(move || Ok(paths.iter().map(|p| p.is_file()).collect())).await
}

/// Lesezeichen (flach, mit Ebene).
#[tauri::command]
async fn outline(w: tauri::State<'_, Worker>, id: u32) -> Result<Vec<notebook::Mark>, String> {
    w.run(move |d| notebook::outline(&doc(d, id)?.doc)).await
}

#[tauri::command]
async fn search(w: tauri::State<'_, Worker>, id: u32, query: String) -> Result<Vec<nav::Hit>, String> {
    w.run(move |d| nav::search(&doc(d, id)?.doc, &query)).await
}

#[tauri::command]
async fn links(w: tauri::State<'_, Worker>, id: u32, index: i32) -> Result<Vec<nav::Anchor>, String> {
    w.run(move |d| nav::links(&doc(d, id)?.doc, index)).await
}

/// Adresse im Standard-Browser öffnen (nur http/https, siehe `nav::web_url`); die App selbst bleibt offline.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    nav::open_url(&url)
}

/// Markdown-Quelltext einer Seite (`None` = keine Markdown-Seite).
#[tauri::command]
async fn page_markdown(w: tauri::State<'_, Worker>, id: u32, index: i32) -> Result<Option<String>, String> {
    w.run(move |d| notebook::markdown(&doc(d, id)?.doc, index)).await
}

/// Undo/Redo von Seitenoperationen: Stand `rev` laden.
#[tauri::command]
async fn goto_rev(w: tauri::State<'_, Worker>, id: u32, rev: usize) -> Result<Vec<[f32; 2]>, String> {
    w.run(move |d| {
        let open = doc(d, id)?;
        open.load(rev)?;
        open.sizes()
    })
    .await
}

/// „Öffnen mit": Pfad aus der Kommandozeile.
#[tauri::command]
async fn read_image(path: PathBuf) -> Result<String, String> {
    blocking(move || pdf::image_b64(&std::fs::read(&path).map_err(|e| e.to_string())?)).await
}

#[tauri::command]
async fn crop_image(image: String, frac: [f32; 4]) -> Result<String, String> {
    blocking(move || pdf::crop_b64(&image, frac)).await
}

#[tauri::command]
fn startup_path() -> Option<String> {
    std::env::args().nth(1).filter(|a| !a.starts_with('-'))
}

pub fn run() {
    tauri::Builder::default()
        // muss das erste Plugin sein: zweiter Start endet hier, Pfad geht an die laufende Instanz
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            use tauri::{Emitter, Manager};
            if let Some(p) = argv.get(1).filter(|a| !a.starts_with('-')) {
                let _ = app.emit("open-path", Path::new(&cwd).join(p));
            }
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(Worker::start())
        .manage(OcrCancel::default())
        .setup(|app| {
            use tauri::Manager;
            let _ = ocr::TESSDATA.set(app.path().resource_dir()?.join("tessdata"));
            // lokal (nicht Roaming, nicht neben der PDF)
            app.manage(RecoveryDir(app.path().app_local_data_dir()?.join("recovery")));
            std::thread::spawn(|| ocr::cleanup(&std::env::temp_dir()));
            // Fenster startet versteckt und zeigt sich nach dem ersten Bild mit der gewählten Ansicht (kein Aufblitzen);
            // Rückfall, falls die Oberfläche nicht lädt
            let w = app.get_webview_window("main");
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(3));
                if let Some(w) = w {
                    let _ = w.show();
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![open_pdf, close_pdf, render_page, save_pdf, print_prepare, print_page, page_op, cancel_ocr, copy_pages, orig_objects, text_paragraphs, text_chars, form_fields, form_detect, form_create, form_text, new_pdf, outline, page_markdown, markdown_preview, goto_rev, read_image, crop_image, startup_path, search, links, open_url, existing, recovery_write, recovery_drop, recovery_drop_open, recovery_list, recovery_open, recovery_discard])
        .run(tauri::generate_context!())
        .expect("Tauri-Start fehlgeschlagen");
}

#[cfg(test)]
mod tests {
    use super::*;

    /// #108: Druckkopie zeigt ungespeicherte Objekte, Größe/Drehung stimmen, Dokument und Datei bleiben unberührt.
    #[test]
    fn drucken_aus_kopie() {
        let path = std::env::temp_dir().join(format!("pdf-note-unit-druck-{}.pdf", std::process::id()));
        let mut d = PdfDocument::new();
        d.new_page(mupdf::Size::A4).unwrap();
        d.new_page(mupdf::Size::A4).unwrap();
        d.find_page(1).unwrap().dict_put("Rotate", mupdf::pdf::PdfObject::new_int(90).unwrap()).unwrap();
        pdf::save_atomic(&d, &path, pdf::Crypt::Keep).unwrap();
        let before = std::fs::read(&path).unwrap();
        let (mut open, _) = Open::open(path.clone(), None).unwrap();
        let rect: pdf::Item = serde_json::from_value(serde_json::json!({
            "page": 0, "kind": "rect", "color": [1.0, 0.0, 0.0], "fill": [1.0, 0.0, 0.0], "opacity": 1.0, "size": 2.0, "width": 2.0,
            "points": [[100.0, 100.0, 0.5], [300.0, 300.0, 0.5]], "text": "", "simulated": false
        }))
        .unwrap();
        let plain = pdf::render_png(&open.doc, 0, PRINT_SCALE).unwrap();
        let sizes = open.print_prepare(&[rect]).unwrap();
        assert_eq!(sizes.len(), 2);
        let near = |a: f32, b: f32| (a - b).abs() < 1.0;
        assert!(near(sizes[0][0], 595.0) && near(sizes[0][1], 842.0) && near(sizes[1][0], 842.0) && near(sizes[1][1], 595.0), "{sizes:?}");
        let pixels = |png: &[u8]| mupdf::Image::from_bytes(png).unwrap().to_pixmap().unwrap();
        let first = open.print_page(0).unwrap();
        assert_ne!(first, plain);
        let p = pixels(&first);
        assert!((p.width() as f32 - 595.0 * PRINT_SCALE).abs() < 3.0);
        let at = (556 * p.width() as usize + 556) * p.n() as usize; // (200 pt, 200 pt)
        assert_eq!(&p.samples()[at..at + 3], &[255, 0, 0]);
        let p = pixels(&open.print_page(1).unwrap());
        assert!(p.width() > p.height());
        assert!(open.print_page(0).is_err(), "Kopie nach der letzten Seite freigegeben");
        assert_eq!(pdf::render_png(&open.doc, 0, PRINT_SCALE).unwrap(), plain);
        assert!(pdf::annotations(&open.doc, 0).unwrap().is_empty());
        assert_eq!(std::fs::read(&path).unwrap(), before);
        assert_eq!(open.rev, 0);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn extern_geaendert() {
        let path = std::env::temp_dir().join("pdf-note-unit-extern.pdf");
        let mut d = PdfDocument::new();
        d.new_page(mupdf::Size::A4).unwrap();
        pdf::save_atomic(&d, &path, pdf::Crypt::Keep).unwrap();
        let (mut open, _) = Open::open(path.clone(), None).unwrap();
        open.save(&[], None, false, false, None).unwrap();
        open.save(&[], None, false, false, None).expect("eigenes Speichern ist keine externe Änderung");
        // anderes Programm schreibt die Datei
        d.new_page(mupdf::Size::A4).unwrap();
        pdf::save_atomic(&d, &path, pdf::Crypt::Keep).unwrap();
        assert_eq!(open.save(&[], None, false, false, None), Err(EXTERN_CHANGED.into()));
        open.save(&[], None, false, true, None).unwrap();
        open.save(&[], None, false, false, None).unwrap();
        let _ = std::fs::remove_file(path);
    }

    /// Panik mitten in einer Operation: Fehler statt Absturz, voriger Stand geladen, weiter benutzbar.
    #[test]
    fn panik_laedt_vorigen_stand() {
        let path = std::env::temp_dir().join("pdf-note-unit-panik.pdf");
        let mut d = PdfDocument::new();
        d.new_page(mupdf::Size::A4).unwrap();
        pdf::save_atomic(&d, &path, pdf::Crypt::Keep).unwrap();
        let (mut open, _) = Open::open(path.clone(), None).unwrap();
        let res = open.apply(|d| {
            d.new_page(mupdf::Size::A4).unwrap();
            panic!("Test")
        });
        assert!(res.is_err());
        assert_eq!(open.sizes().unwrap().len(), 1);
        assert_eq!(open.page_op(&pdf::PageOp::Rotate { index: 0 }).unwrap().rev, 1);
        // im Release darf eine Panik den Prozess nicht sofort beenden
        assert!(!include_str!("../Cargo.toml").contains("panic = \"abort\""));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn voriger_stand_bleibt_immer() {
        let snap = |n: usize| Some(vec![0u8; n]);
        let mut s = vec![snap(5), snap(20), snap(20)];
        assert!(trim(&mut s, 2, 10));
        assert!(s[0].is_none() && s[1].is_some() && s[2].is_some());
        assert!(!trim(&mut s, 2, 10), "nichts mehr zu verwerfen");
        let mut s = vec![snap(20), snap(20)];
        assert!(!trim(&mut s, 1, 10) && s[0].is_some());
    }

    /// OCR je Seite als eigene Aufträge: ein Undo-Schritt; abgebrochen → nichts geändert.
    #[test]
    fn ocr_seitenweise_und_abbruch() {
        let path = std::env::temp_dir().join("pdf-note-unit-ocrjobs.pdf");
        let mut d = PdfDocument::new();
        d.new_page(mupdf::Size::A4).unwrap();
        d.new_page(mupdf::Size::A4).unwrap();
        pdf::save_atomic(&d, &path, pdf::Crypt::Keep).unwrap();
        let w = Worker::start();
        let cancel = OcrCancel::default();
        tauri::async_runtime::block_on(async {
            let p = path.clone();
            w.run(move |d| {
                d.insert(1, Open::open(p, None)?.0);
                Ok(())
            })
            .await
            .unwrap();
            let seen = std::sync::Mutex::new(Vec::new());
            assert_eq!(ocr_pages(&w, &cancel, 1, |done, total| seen.lock().unwrap().push((done, total))).await.unwrap().rev, 1);
            assert_eq!(*seen.lock().unwrap(), [(0, 2), (1, 2), (2, 2)]);
            // Abbruch, während die erste Seite läuft: Auftrag davor in die Schlange stellen
            let c = std::sync::Arc::new(OcrCancel::default());
            let c2 = c.clone();
            w.0.send(Box::new(move |_| {
                std::thread::sleep(std::time::Duration::from_millis(300));
                c2.set().insert(1);
            }))
            .unwrap();
            assert_eq!(ocr_pages(&w, &c, 1, |_, _| {}).await.err().as_deref(), Some(OCR_CANCELLED));
            assert_eq!(w.run(|d| Ok(doc(d, 1)?.rev)).await.unwrap(), 1);
        });
        let _ = std::fs::remove_file(path);
    }

    /// „Speichern unter“ / Kopie auf eine andere offene Datei: abgelehnt, nichts ändert sich.
    #[test]
    fn ziel_offen() {
        let dir = std::env::temp_dir().join(format!("pdf-note-unit-ziel-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let (a, b) = (dir.join("a.pdf"), dir.join("b.pdf"));
        pdf_at(&a);
        pdf_at(&b);
        let mut docs = Docs::new();
        docs.insert(1, Open::open(a.clone(), None).unwrap().0);
        docs.insert(2, Open::open(b.clone(), None).unwrap().0);
        // andere Schreibweise desselben Pfads
        let alias = dir.join(".").join("B.PDF");
        for t in [&b, &alias] {
            assert_eq!(free_target(&docs, Some(1), t), Err(TARGET_OPEN.into()));
            assert_eq!(free_target(&docs, None, t), Err(TARGET_OPEN.into()));
        }
        assert_eq!(free_target(&docs, Some(1), &a), Ok(()));
        assert_eq!(free_target(&docs, Some(1), &dir.join("neu.pdf")), Ok(()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn passwort() {
        let dir = std::env::temp_dir();
        let (plain, enc, dec) = (dir.join("pdf-note-unit-pw.pdf"), dir.join("pdf-note-unit-pw-enc.pdf"), dir.join("pdf-note-unit-pw-dec.pdf"));
        let mut d = PdfDocument::new();
        d.new_page(mupdf::Size::A4).unwrap();
        pdf::save_atomic(&d, &plain, pdf::Crypt::Keep).unwrap();
        let (mut open, _) = Open::open(plain.clone(), Some("x".into())).unwrap();
        assert!(open.password.is_none(), "unverschlüsselte Datei merkt sich kein Passwort");
        // Passwort nur in eine neue Datei, nicht über die offene; überlang → Fehler statt Panik
        assert!(open.save(&[], None, false, false, Some("geheim")).is_err());
        assert!(open.save(&[], Some(&enc), false, false, Some(&"a".repeat(128))).is_err());
        open.save(&[], Some(&enc), false, false, Some("geheim")).unwrap();
        assert!(pdf::open_with(&plain, None).is_ok(), "offene Datei bleibt unverschlüsselt");
        assert_eq!(pdf::open(&enc).err().as_deref(), Some(pdf::NEED_PASSWORD));
        assert_eq!(Open::open(enc.clone(), Some("falsch".into())).err().as_deref(), Some(pdf::WRONG_PASSWORD));
        // Öffnen mit Passwort → Undo-Stände laden ohne Passwort, Strg+S bleibt verschlüsselt (auch die Temp-Datei)
        let (mut open, _) = Open::open(enc.clone(), Some("geheim".into())).unwrap();
        open.page_op(&pdf::PageOp::Rotate { index: 0 }).unwrap();
        open.load(0).unwrap();
        open.load(1).unwrap();
        open.save(&[], None, false, false, None).unwrap();
        assert_eq!(pdf::open(&enc).err().as_deref(), Some(pdf::NEED_PASSWORD));
        assert!(pdf::open_with(&enc, Some("geheim")).unwrap().1);
        // Entschlüsseln = Speichern unter ohne Passwort
        open.save(&[], Some(&dec), false, false, None).unwrap();
        assert_eq!(pdf::page_sizes(&pdf::open(&dec).unwrap()).unwrap().len(), 1);
        for p in [plain, enc, dec] {
            let _ = std::fs::remove_file(p);
        }
    }

    /// „Speichern unter“ wechselt auf die neue Datei samt Passwortzustand; „Einbrennen“ ist nur ein Export.
    #[test]
    fn speichern_unter_wechselt_datei() {
        let dir = std::env::temp_dir().join(format!("pdf-note-unit-saveas-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let [a, b, c, flat] = ["a.pdf", "b.pdf", "c.pdf", "flat.pdf"].map(|n| dir.join(n));
        pdf::save_atomic(&pdf_at(&a), &a, pdf::Crypt::Aes256("alt")).unwrap();
        let before = std::fs::read(&a).unwrap();
        let (mut open, _) = Open::open(a.clone(), Some("alt".into())).unwrap();
        open.save(&[item()], Some(&flat), true, false, None).unwrap();
        assert_eq!(open.path, a, "Export wechselt nicht");
        open.save(&[item()], Some(&b), false, false, None).unwrap();
        assert_eq!(open.path, b);
        let exported = std::fs::read(&flat).unwrap();
        // Strg+S geht in die neue Datei und bleibt dort unverschlüsselt, auch nach Undo
        open.page_op(&pdf::PageOp::Rotate { index: 0 }).unwrap();
        open.load(0).unwrap();
        open.save(&[item()], None, false, false, None).unwrap();
        assert!(!pdf::open_with(&b, None).unwrap().1 && !encrypted(&pdf::open(&b).unwrap()));
        assert_eq!(std::fs::read(&a).unwrap(), before, "Original unverändert");
        assert_eq!(std::fs::read(&flat).unwrap(), exported);
        // mit Passwort: Strg+S verschlüsselt damit wieder; Änderungsüberwachung gilt für die neue Datei
        open.save(&[], Some(&c), false, false, Some("neu")).unwrap();
        open.save(&[], None, false, false, None).unwrap();
        assert_eq!(pdf::open(&c).err().as_deref(), Some(pdf::NEED_PASSWORD));
        assert!(open.secret && pdf::open_with(&c, Some("neu")).unwrap().1);
        pdf_at(&c);
        assert_eq!(open.save(&[], None, false, false, None), Err(EXTERN_CHANGED.into()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn pdf_at(path: &Path) -> PdfDocument {
        let mut d = PdfDocument::new();
        d.new_page(mupdf::Size::A4).unwrap();
        pdf::save_atomic(&d, path, pdf::Crypt::Keep).unwrap();
        d
    }

    fn item() -> pdf::Item {
        serde_json::from_str(r#"{"page":0,"kind":"ink","color":[0,0,0],"opacity":1,"size":2,"width":2,"points":[[10,10,0.5],[90,90,0.5]]}"#).unwrap()
    }

    /// #67: schreiben → (nächster Lauf) auflisten → wiederherstellen → speichern löscht; Original bleibt bis dahin unberührt.
    #[test]
    fn zwischensicherung() {
        let dir = std::env::temp_dir().join(format!("pdf-note-unit-recovery-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let orig = dir.join("orig.doc");
        pdf_at(&orig);
        let before = std::fs::read(&orig).unwrap();
        let store = dir.join("store");
        let w = Worker::start();
        tauri::async_runtime::block_on(async {
            let p = orig.clone();
            w.run(move |d| {
                d.insert(1, Open::open(p, None)?.0);
                Ok(())
            })
            .await
            .unwrap();
            backup(&w, store.clone(), 1, vec![item()]).await.unwrap();
        });
        assert_eq!(std::fs::read(&orig).unwrap(), before);
        assert!(recovery::list(&store).is_empty(), "laufende Instanz ist kein Absturz");
        // „Absturz“: unter fremder Laufkennung ablegen
        let own = recovery::file(&store, &recovery::key_for(1)).unwrap();
        let old = recovery::file(&store, "1-2-3").unwrap();
        std::fs::rename(&own, &old).unwrap();
        std::fs::rename(own.with_extension("json"), old.with_extension("json")).unwrap();
        assert_eq!(std::fs::read_dir(&store).unwrap().count(), 2, "keine Reste");
        let offer = &recovery::list(&store)[0];
        assert_eq!((offer.key.as_str(), offer.state, offer.path.as_deref()), ("1-2-3", "ok", Some(orig.as_path())));

        let mut docs = Docs::new();
        let r = restore(&mut docs, &store, 5, "1-2-3").unwrap();
        assert_eq!((r.path.as_path(), r.state.items.len()), (orig.as_path(), 1));
        let o = doc(&mut docs, 5).unwrap();
        assert!(!o.detached && old.exists());
        o.save(&r.state.items, None, false, false, None).unwrap();
        assert!(!old.exists() && !old.with_extension("json").exists());
        assert_ne!(std::fs::read(&orig).unwrap(), before);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn zwischensicherung_extern_geaendert_oder_kaputt() {
        let dir = std::env::temp_dir().join(format!("pdf-note-unit-recovery-ext-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let orig = dir.join("orig.doc");
        let mut d = pdf_at(&orig);
        let file = recovery::file(&dir, "1-2-3").unwrap();
        let part = recovery::write_part(&file, &pdf::to_bytes(&d).unwrap(), &[item()]).unwrap();
        let meta = recovery::Meta { path: orig.clone(), time: 1, stamp: file_stamp(&orig) };
        recovery::commit(&part, &file, &meta).unwrap();
        d.new_page(mupdf::Size::A4).unwrap();
        pdf::save_atomic(&d, &orig, pdf::Crypt::Keep).unwrap();
        assert_eq!(recovery::list(&dir)[0].state, "changed");

        let mut docs = Docs::new();
        let r = restore(&mut docs, &dir, 1, "1-2-3").unwrap();
        let o = doc(&mut docs, 1).unwrap();
        assert_eq!(o.save(&r.state.items, None, false, true, None), Err(SAVE_AS_ONLY.into()), "auch nicht erzwungen");
        o.save(&r.state.items, Some(&dir.join("kopie.doc")), false, false, None).unwrap();
        assert!(!file.exists(), "Kopie gespeichert → Sicherung weg");
        std::fs::remove_file(&orig).unwrap();

        std::fs::write(&file, b"kein PDF").unwrap();
        std::fs::write(file.with_extension("json"), b"{kaputt").unwrap();
        assert_eq!(recovery::list(&dir)[0].state, "broken");
        assert!(restore(&mut docs, &dir, 2, "1-2-3").is_err() && file.exists(), "nicht still gelöscht");
        std::fs::write(file.with_extension("json"), serde_json::to_vec(&meta).unwrap()).unwrap();
        assert_eq!(recovery::list(&dir)[0].state, "missing");
        assert!(restore(&mut docs, &dir, 2, "1-2-3").is_err() && file.exists());
        for bad in ["", "../x", "1-2.pdf", "a"] {
            assert!(recovery::file(&dir, bad).is_err(), "{bad}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn verschluesselt_nie_zwischengesichert() {
        let dir = std::env::temp_dir().join(format!("pdf-note-unit-recovery-pw-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let (user, owner, plain) = (dir.join("user.doc"), dir.join("owner.doc"), dir.join("plain.doc"));
        let d = pdf_at(&plain);
        pdf::save_atomic(&d, &user, pdf::Crypt::Aes256("geheim")).unwrap();
        // nur Besitzerpasswort: öffnet ohne Abfrage
        let mut opts = mupdf::pdf::PdfWriteOptions::default();
        opts.set_encryption(mupdf::pdf::Encryption::Aes256).set_owner_password("chef");
        let mut buf = Vec::new();
        d.write_to_with_options(&mut buf, opts).unwrap();
        std::fs::write(&owner, buf).unwrap();
        let store = dir.join("store");
        let w = Worker::start();
        tauri::async_runtime::block_on(async {
            let (u, o, p) = (user.clone(), owner.clone(), plain.clone());
            w.run(move |d| {
                d.insert(1, Open::open(u, Some("geheim".into()))?.0);
                d.insert(2, Open::open(o, None)?.0);
                d.insert(3, Open::open(p, None)?.0);
                Ok(())
            })
            .await
            .unwrap();
            for id in [1, 2] {
                backup(&w, store.clone(), id, vec![item()]).await.unwrap();
            }
            assert!(!store.exists());
            backup(&w, store.clone(), 3, vec![item()]).await.unwrap();
            assert!(recovery::file(&store, &recovery::key_for(3)).unwrap().exists());
            // mit Passwort gespeichert → vorhandene Sicherung weg, keine neue
            let copy = dir.join("copy.doc");
            w.run(move |d| doc(d, 3)?.save(&[], Some(&copy), false, false, Some("pw"))).await.unwrap();
            backup(&w, store.clone(), 3, vec![item()]).await.unwrap();
            assert_eq!(std::fs::read_dir(&store).unwrap().count(), 0);
        });
        let _ = std::fs::remove_dir_all(&dir);
    }
}
