// #68: Speichern → Neu-Öffnen gegen im Test erzeugte PDFs; läuft ohne testdata/ auch in der CI.
use mupdf::pdf::PdfDocument;
use pdf_note_lib::pdf::{self, PageOp, page_texts};
use pdf_note_lib::{EXTERN_CHANGED, Open, form, notebook};
use std::path::{Path, PathBuf};

/// Eigener Ordner je Test und Prozess.
fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("pdf-note-generated-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// Zwei Markdown-Seiten mit Text.
fn create(path: &Path) {
    let mut d = PdfDocument::new();
    notebook::render(&mut d, 0, "# Erste Seite\n\nZaunkönig", true, &[]).unwrap();
    notebook::render(&mut d, 1, "# Zweite Seite\n\nRotkehlchen", true, &[]).unwrap();
    pdf::save_atomic(&d, path, pdf::Crypt::Keep).unwrap();
}

fn items() -> Vec<pdf::Item> {
    serde_json::from_str(
        r#"[{"page":0,"kind":"ink","color":[0,0,0],"opacity":1,"size":2,"width":2,"points":[[10,10,0.5],[90,90,0.5]]},
            {"page":1,"kind":"text","color":[0,0,0],"opacity":1,"size":14,"width":1,"points":[[50,300,0.5],[250,330,0.5]],"text":"Grüße"}]"#,
    )
    .unwrap()
}

/// Seitenzahl, Seitenmaße, Text und eigene Objekte nach dem Neu-Öffnen.
fn check(path: &Path, password: Option<&str>, sizes: &[[f32; 2]], saved: &[pdf::Item]) {
    let (doc, _) = pdf::open_with(path, password).unwrap();
    let text = page_texts(&doc).unwrap();
    assert!(text.len() == 2 && text[0].contains("Zaunkönig") && text[1].contains("Rotkehlchen"), "{text:?}");
    let (open, state) = Open::open(path.into(), password.map(Into::into)).unwrap();
    assert_eq!(open.sizes().unwrap(), sizes);
    let key = |i: &pdf::Item| (i.page, i.text.clone(), i.points.len());
    assert_eq!(state.items.iter().map(key).collect::<Vec<_>>(), saved.iter().map(key).collect::<Vec<_>>());
}

#[test]
fn speichern_unter_und_strg_s() {
    let d = dir("save");
    let (orig, copy) = (d.join("orig.pdf"), d.join("kopie.pdf"));
    create(&orig);
    let before = std::fs::read(&orig).unwrap();
    let (mut open, _) = Open::open(orig.clone(), None).unwrap();
    let [w, h] = open.sizes().unwrap()[1];
    let sizes = open.page_op(&PageOp::Rotate { index: 1 }).unwrap().sizes;
    assert_eq!(sizes[1], [h, w], "gedrehte Seite");

    open.save(&items(), Some(&copy), false, false, None).unwrap();
    assert_eq!(std::fs::read(&orig).unwrap(), before, "Original unverändert");
    check(&copy, None, &sizes, &items());

    // Strg+S schreibt danach in die neue Datei
    let mut more = items();
    more.truncate(1);
    open.save(&more, None, false, false, None).unwrap();
    check(&copy, None, &sizes, &more);
    assert_eq!(std::fs::read(&orig).unwrap(), before, "Original unverändert");
    assert_eq!(std::fs::read_dir(&d).unwrap().count(), 2, "keine Zusatzdatei");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn formularfeld() {
    let d = dir("form");
    let path = d.join("form.pdf");
    create(&path);
    let (mut open, _) = Open::open(path.clone(), None).unwrap();
    let field = form::NewField { kind: "text".into(), name: "Name".into(), rect: [50.0, 400.0, 250.0, 420.0], options: vec![] };
    open.form_create(&[(0, field)]).unwrap();
    let xref = form::fields(open.doc(), 0).unwrap()[0].xref;
    open.page_op(&PageOp::Field { page: 0, xref, value: "Ausgefüllt".into() }).unwrap();
    let sizes = open.sizes().unwrap();
    open.save(&items(), None, false, false, None).unwrap();

    let (again, _) = Open::open(path.clone(), None).unwrap();
    let f = form::fields(again.doc(), 0).unwrap();
    assert_eq!((f.len(), f[0].name.as_str(), f[0].value.as_str()), (1, "Name", "Ausgefüllt"));
    check(&path, None, &sizes, &items());
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn verschluesselt() {
    let d = dir("crypt");
    let (plain, enc) = (d.join("klar.pdf"), d.join("geheim.pdf"));
    create(&plain);
    let (mut open, _) = Open::open(plain, None).unwrap();
    let sizes = open.sizes().unwrap();
    open.save(&items(), Some(&enc), false, false, Some("geheim")).unwrap();
    assert_eq!(pdf::open(&enc).err().as_deref(), Some(pdf::NEED_PASSWORD));

    let (mut e, state) = Open::open(enc.clone(), Some("geheim".into())).unwrap();
    e.save(&state.items, None, false, false, None).unwrap();
    assert_eq!(pdf::open(&enc).err().as_deref(), Some(pdf::NEED_PASSWORD), "bleibt verschlüsselt");
    check(&enc, Some("geheim"), &sizes, &items());
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn externe_aenderung() {
    let d = dir("extern");
    let path = d.join("a.pdf");
    create(&path);
    let (mut open, _) = Open::open(path.clone(), None).unwrap();
    // anderes Programm schreibt die Datei
    let mut other = pdf::open(&path).unwrap();
    other.new_page(mupdf::Size::A4).unwrap();
    pdf::save_atomic(&other, &path, pdf::Crypt::Keep).unwrap();
    let theirs = std::fs::read(&path).unwrap();
    assert_eq!(open.save(&items(), None, false, false, None), Err(EXTERN_CHANGED.into()));
    assert_eq!(std::fs::read(&path).unwrap(), theirs, "nicht überschrieben");
    let _ = std::fs::remove_dir_all(&d);
}
