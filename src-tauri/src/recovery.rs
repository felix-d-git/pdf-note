//! Zwischensicherung gegen Absturz und Stromausfall (#67): je ungespeichertem Dokument `<kennung>.pdf` (Stand samt
//! eigener Objekte) + `<kennung>.json` im lokalen App-Datenordner, nie neben der PDF. Verschlüsselte Dokumente nie.

use crate::pdf;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(serde::Serialize, serde::Deserialize)]
pub struct Meta {
    /// Originaldatei
    pub path: PathBuf,
    /// Zeitpunkt der Sicherung, ms seit 1970
    pub time: u64,
    /// Änderungszeit + Größe des Originals beim Öffnen/letzten Speichern
    pub stamp: Option<(SystemTime, u64)>,
}

#[derive(serde::Serialize, Debug)]
pub struct Offer {
    pub key: String,
    pub path: Option<PathBuf>,
    pub time: u64,
    /// `ok` | `changed` (Original extern geändert) | `missing` | `broken` (Metadaten unlesbar)
    pub state: &'static str,
}

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// Kennung dieses Programmlaufs. Single-Instance (erstes Plugin): fremde Kennungen stammen von beendeten Läufen.
fn run_id() -> &'static str {
    static ID: OnceLock<String> = OnceLock::new();
    ID.get_or_init(|| format!("{}-{}", now(), std::process::id()))
}

pub fn key_for(id: u32) -> String {
    format!("{}-{id}", run_id())
}

/// Nur Kennungen aus dem Frontend, nie Pfade.
pub fn file(dir: &Path, key: &str) -> Result<PathBuf, String> {
    if key.is_empty() || key.len() > 80 || !key.bytes().all(|b| b.is_ascii_digit() || b == b'-') {
        return Err("UNGUELTIGE_KENNUNG".into());
    }
    Ok(dir.join(format!("{key}.pdf")))
}

fn read_meta(file: &Path) -> Option<Meta> {
    serde_json::from_slice(&std::fs::read(file.with_extension("json")).ok()?).ok()
}

pub fn meta(file: &Path) -> Result<Meta, String> {
    read_meta(file).ok_or_else(|| "SICHERUNG_BESCHAEDIGT".into())
}

/// Stand nach `<kennung>.part` schreiben (atomar, `pdf::save`); erst `commit` macht ihn gültig.
pub fn write_part(file: &Path, bytes: &[u8], items: &[pdf::Item]) -> Result<PathBuf, String> {
    std::fs::create_dir_all(file.parent().ok_or("KEIN_ORDNER")?).map_err(|e| e.to_string())?;
    let doc = mupdf::pdf::PdfDocument::from_bytes(bytes).map_err(|e| e.to_string())?;
    let part = file.with_extension("part");
    pdf::save(&doc, items, &part, false, pdf::Crypt::Keep)?;
    Ok(part)
}

/// Metadaten vor der PDF: eine PDF ohne Metadaten gibt es so nie.
pub fn commit(part: &Path, file: &Path, meta: &Meta) -> Result<(), String> {
    let json = serde_json::to_vec(meta).map_err(|e| e.to_string())?;
    let tmp = file.with_extension("json-tmp");
    std::fs::write(&tmp, json)
        .and_then(|_| std::fs::rename(&tmp, file.with_extension("json")))
        .and_then(|_| std::fs::rename(part, file))
        .map_err(|e| e.to_string())
}

pub fn remove(file: &Path) {
    let _ = std::fs::remove_file(file);
    let _ = std::fs::remove_file(file.with_extension("json"));
}

/// Sicherungen beendeter Läufe, neueste zuerst. Beschädigte werden gemeldet, nicht gelöscht.
pub fn list(dir: &Path) -> Vec<Offer> {
    let own = format!("{}-", run_id());
    let mut out: Vec<Offer> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            let key = p.file_stem()?.to_str()?.to_string();
            if key.starts_with(&own) || file(dir, &key).is_err() {
                return None;
            }
            let ext = p.extension()?;
            // Reste eines abgebrochenen Schreibens bzw. Metadaten ohne Stand
            if ext == "part" || ext == "pdfnote-tmp" || ext == "json-tmp" || (ext == "json" && !p.with_extension("pdf").exists()) {
                let _ = std::fs::remove_file(&p);
            }
            if ext != "pdf" {
                return None;
            }
            Some(match read_meta(&p) {
                Some(m) => {
                    let state = match crate::file_stamp(&m.path) {
                        None => "missing",
                        s if s != m.stamp => "changed",
                        _ => "ok",
                    };
                    Offer { key, path: Some(m.path), time: m.time, state }
                }
                None => Offer { key, path: None, time: 0, state: "broken" },
            })
        })
        .collect();
    out.sort_by_key(|o| std::cmp::Reverse(o.time));
    out
}
