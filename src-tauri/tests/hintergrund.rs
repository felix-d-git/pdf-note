// Ebene 1: Der Seitenhintergrund darf nicht wählbar sein; Verschieben eines Objekts ändert das Bild nur an
// dessen alter und neuer Stelle. Black-Box über die öffentliche API.
use mupdf::pdf::PdfDocument;
use mupdf::{Colorspace, Matrix};
use pdf_note_lib::orig::{self, Edit};
use pdf_note_lib::pdf::{self, PageOp};

/// Einseitige PDF 200 × 200 mit `content`; `extra` = weitere Seiteneinträge. `/Fm` = seitengroßes, rotes Formular.
fn doc(content: &str, extra: &str) -> PdfDocument {
    let form = "0.8 0.2 0.2 rg 0 0 200 200 re f";
    let pdf = format!(
        "%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n\
         2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n\
         3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /XObject << /Fm 5 0 R >> >> {extra} >> endobj\n\
         4 0 obj << /Length {} >> stream\n{content}\nendstream endobj\n\
         5 0 obj << /Type /XObject /Subtype /Form /BBox [0 0 200 200] /Length {} >> stream\n{form}\nendstream endobj\n\
         trailer << /Root 1 0 R >>\n%%EOF\n",
        content.len(),
        form.len()
    );
    PdfDocument::from_bytes(pdf.as_bytes()).unwrap()
}

/// Seite bei 72 dpi: 1 Pixel = 1 pt in App-Koordinaten.
struct Image {
    w: usize,
    h: usize,
    n: usize,
    px: Vec<u8>,
}

fn render(d: &PdfDocument, page: i32) -> Image {
    let p = d.load_page(page).unwrap().to_pixmap(&Matrix::new_scale(1.0, 1.0), &Colorspace::device_rgb(), false, true).unwrap();
    Image { w: p.width() as usize, h: p.height() as usize, n: p.n() as usize, px: p.samples().to_vec() }
}

/// Geänderte Pixel außerhalb aller `boxes` (plus `margin`): Anzahl und deren Hülle.
fn changed_outside(a: &Image, b: &Image, boxes: &[[f32; 4]], margin: f32) -> (usize, [usize; 4]) {
    assert_eq!((a.w, a.h), (b.w, b.h), "Seitengröße geändert");
    let (mut n, mut hull) = (0, [usize::MAX, usize::MAX, 0, 0]);
    for y in 0..a.h {
        for x in 0..a.w {
            let i = (y * a.w + x) * a.n;
            // bis 8 Stufen: Rundung der Kantenglättung
            if a.px[i..i + a.n].iter().zip(&b.px[i..i + a.n]).all(|(p, q)| p.abs_diff(*q) <= 8) {
                continue;
            }
            let (fx, fy) = (x as f32 + 0.5, y as f32 + 0.5);
            if boxes.iter().any(|r| fx >= r[0] - margin && fx <= r[2] + margin && fy >= r[1] - margin && fy <= r[3] + margin) {
                continue;
            }
            n += 1;
            hull = [hull[0].min(x), hull[1].min(y), hull[2].max(x), hull[3].max(y)];
        }
    }
    (n, hull)
}

fn translate(index: usize, dx: f32, dy: f32) -> Edit {
    Edit { index, matrix: Some([1.0, 0.0, 0.0, 1.0, dx, dy]) }
}

/// Nur die 30 × 30-Form ist wählbar; Verschieben ändert ausschließlich ihre alte und neue Stelle.
fn only_shape_moves(mut d: PdfDocument) {
    let b = orig::boxes(&d, 0).unwrap();
    assert_eq!(b.len(), 1, "nur die Form darf wählbar sein: {b:?}");
    let [x0, y0, x1, y1] = b[0];
    assert!((x1 - x0 - 30.0).abs() < 0.1 && (y1 - y0 - 30.0).abs() < 0.1, "nicht die Form: {b:?}");
    let before = render(&d, 0);
    orig::edit(&mut d, 0, &[translate(0, 20.0, -10.0)]).unwrap();
    let new = orig::boxes(&d, 0).unwrap();
    assert_eq!(new.len(), 1, "{new:?}");
    for (got, want) in new[0].iter().zip([x0 + 20.0, y0 - 10.0, x1 + 20.0, y1 - 10.0]) {
        assert!((got - want).abs() < 0.1, "{b:?} → {new:?}");
    }
    let after = render(&d, 0);
    let (n, hull) = changed_outside(&before, &after, &[b[0], new[0]], 1.0);
    assert_eq!(n, 0, "Bild außerhalb der Form geändert, Bereich {hull:?}");
    assert!(changed_outside(&before, &after, &[], 0.0).0 > 100, "Form hat sich nicht sichtbar bewegt");
}

const SHAPE: &str = "0 0 1 rg 60 60 30 30 re f";

#[test]
fn weisser_hintergrund() {
    only_shape_moves(doc(&format!("1 1 1 rg 0 0 200 200 re f {SHAPE}"), ""));
}

#[test]
fn farbiger_hintergrund() {
    only_shape_moves(doc(&format!("0.9 0.8 0.2 rg 0 0 200 200 re f {SHAPE}"), ""));
}

#[test]
fn weisser_teilhintergrund() {
    only_shape_moves(doc(&format!("1 1 1 rg 0 0 200 100 re f {SHAPE}"), ""));
}

#[test]
fn seitengrosses_formular() {
    only_shape_moves(doc(&format!("/Fm Do {SHAPE}"), ""));
}

#[test]
fn gedrehte_seite() {
    only_shape_moves(doc(&format!("0.9 0.8 0.2 rg 0 0 200 200 re f {SHAPE}"), "/Rotate 90"));
}

#[test]
fn versetzte_cropbox() {
    only_shape_moves(doc(&format!("0.9 0.8 0.2 rg 0 0 200 200 re f {SHAPE}"), "/CropBox [40 30 180 170]"));
}

#[test]
fn nach_platz_einfuegen() {
    let mut d = doc(&format!("0.9 0.8 0.2 rg 0 0 200 200 re f {SHAPE}"), "");
    pdf::page_op(&mut d, &PageOp::Space { page: 0, y: 100.0, dy: 40.0 }).unwrap();
    let b = orig::boxes(&d, 0).unwrap();
    assert!(b.is_empty(), "Hälften der zerschnittenen Seite sind wählbar: {b:?}");
}

/// Alle Test-PDFs (nur im Speicher geändert, nie gespeichert): keine seitenfüllende Box, und je Seite bis zu drei
/// Objekte (größtes, erstes, letztes) um 20 pt verschieben, ohne dass sich das Bild anderswo ändert.
#[test]
#[ignore]
fn testdaten_ohne_zerreissen() {
    use std::time::{Duration, Instant};
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../testdata/pdfs");
    let (mut full, mut torn) = (Vec::new(), Vec::new());
    for entry in std::fs::read_dir(&dir).expect("testdata/pdfs/ fehlt") {
        let src = entry.unwrap().path();
        if src.extension().is_none_or(|e| e != "pdf") {
            continue;
        }
        let name = src.file_name().unwrap().to_string_lossy().into_owned();
        let mut d = pdf::open(&src).unwrap();
        let pages = d.page_count().unwrap();
        let start = Instant::now();
        let (mut moved, mut invisible, mut reached) = (0, 0, 0);
        for page in 0..pages {
            let boxes = orig::boxes(&d, page).unwrap();
            let [w, h] = pdf::page_sizes(&d).unwrap()[page as usize];
            // sichtbarer Teil: Boxen dürfen über den Seitenrand ragen
            let area = |r: &[f32; 4]| (r[2].min(w) - r[0].max(0.0)).max(0.0) * (r[3].min(h) - r[1].max(0.0)).max(0.0);
            for (i, r) in boxes.iter().enumerate() {
                if area(r) >= 0.9 * w * h {
                    full.push(format!("{name} S.{} #{i} {r:?} (Seite {w}×{h})", page + 1));
                }
            }
            // ponytail: Zeitgrenze je Datei für das Verschieben; die Flächenprüfung läuft über alle Seiten
            if boxes.is_empty() || start.elapsed() > Duration::from_secs(7) {
                continue;
            }
            reached = page + 1;
            let largest = (0..boxes.len()).max_by(|&a, &b| area(&boxes[a]).total_cmp(&area(&boxes[b]))).unwrap();
            let mut pick = vec![largest, 0, boxes.len() - 1];
            pick.sort();
            pick.dedup();
            let mut before = render(&d, page);
            for i in pick {
                let old = orig::boxes(&d, page).unwrap()[i];
                if let Err(e) = orig::edit(&mut d, page, &[translate(i, 20.0, 20.0)]) {
                    println!("{name} S.{} #{i}: {e}", page + 1);
                    continue;
                }
                let new = [old[0] + 20.0, old[1] + 20.0, old[2] + 20.0, old[3] + 20.0];
                let after = render(&d, page);
                let (n, hull) = changed_outside(&before, &after, &[old, new], 2.0);
                if n > 0 {
                    torn.push(format!("{name} S.{} #{i} Box {old:?}: {n} px außerhalb, Bereich {hull:?}", page + 1));
                }
                moved += 1;
                invisible += (changed_outside(&before, &after, &[], 0.0).0 == 0) as i32;
                before = after;
            }
        }
        println!("{name}: {pages} Seiten, {moved} verschoben (bis S.{reached}), {invisible} ohne sichtbare Änderung, {:.1?}", start.elapsed());
    }
    println!("seitenfüllende Boxen ({}):\n{}", full.len(), full.join("\n"));
    println!("Bild außerhalb geändert ({}):\n{}", torn.len(), torn.join("\n"));
    assert!(full.is_empty() && torn.is_empty(), "{} seitenfüllende Boxen, {} Zerreißer", full.len(), torn.len());
}
