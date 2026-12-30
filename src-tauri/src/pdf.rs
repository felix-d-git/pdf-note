use mupdf::color::AnnotationColor;
use mupdf::pdf::{InsertPdfOptions, InsertPosition, LineEndingStyle, PdfAnnotation, PdfDocument, PdfObject, PdfPage};
use mupdf::pdf::page::{InsertImageOptions, PageImageSource};
use mupdf::{Colorspace, Document, Error, Image, ImageFormat, Matrix, Point, Quad, Rect, Size, TextPageFlags};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::Path;

/// Schlüssel im Annotations-Dictionary: markiert eigene Objekte und hält die Sitzungsdaten
/// (Druckpunkte, Größe). Fremde Reader ignorieren unbekannte Schlüssel.
const OWN_KEY: &str = "PDFNote";
const FP_KEY: &str = "PDFNoteFP";

/// Text jeder Seite – Prüfgröße für Speichern → Neu-Öffnen.
pub fn page_texts(doc: &Document) -> Result<Vec<String>, Error> {
    doc.pages()?
        .map(|p| p?.to_text_page(TextPageFlags::CLIP)?.to_text())
        .collect()
}

/// Fehlertexte, auf die das Frontend mit dem Passwort-Dialog reagiert.
pub const NEED_PASSWORD: &str = "PASSWORT_NOETIG";
pub const WRONG_PASSWORD: &str = "PASSWORT_FALSCH";

/// Verschlüsselung beim Schreiben.
#[derive(Clone, Copy)]
pub enum Crypt<'a> {
    /// wie gelesen (unverschlüsselt oder fremde Verschlüsselung ohne Öffnen-Passwort)
    Keep,
    None,
    /// AES-256 mit diesem Öffnen-Passwort
    Aes256(&'a str),
}

/// Grenze der MuPDF-Schreiboptionen (128-Byte-Puffer inkl. Null; länger panickt dort).
pub fn check_password(pw: &str) -> Result<(), String> {
    if pw.is_empty() || pw.len() > 127 || pw.contains('\0') {
        return Err("PASSWORT_UNGUELTIG".into());
    }
    Ok(())
}

/// Liest die PDF komplett in den RAM: hält keinen Datei-Handle offen,
/// sonst kann Windows die Datei beim Speichern nicht ersetzen.
pub fn open(path: &Path) -> Result<PdfDocument, String> {
    open_with(path, None).map(|(d, _)| d)
}

/// Wie `open`; eine PDF mit Öffnen-Passwort wird entsperrt und im RAM unverschlüsselt weitergeführt
/// (Undo-Stände und Speicher-Kopie lesen sich so ohne Passwort neu ein). Verschlüsselt wird erst beim Schreiben.
/// `true` = das Passwort wurde gebraucht.
pub fn open_with(path: &Path, password: Option<&str>) -> Result<(PdfDocument, bool), String> {
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let mut doc = PdfDocument::from_bytes(&bytes).map_err(|e| e.to_string())?;
    if !doc.needs_password().map_err(|e| e.to_string())? {
        return Ok((doc, false));
    }
    let pw = password.ok_or(NEED_PASSWORD)?;
    if check_password(pw).is_err() || !doc.authenticate(pw).map_err(|e| e.to_string())? {
        return Err(WRONG_PASSWORD.into());
    }
    Ok((PdfDocument::from_bytes(&write(&doc, Crypt::None)?).map_err(|e| e.to_string())?, true))
}

pub fn to_bytes(doc: &PdfDocument) -> Result<Vec<u8>, String> {
    write(doc, Crypt::Keep)
}

pub fn write(doc: &PdfDocument, crypt: Crypt) -> Result<Vec<u8>, String> {
    use mupdf::pdf::Encryption;
    let mut buf = Vec::new();
    // Garbage-Collect: durch Original-Objekt-Änderungen verwaiste alte Content-Streams fallen weg
    let mut opts = mupdf::pdf::PdfWriteOptions::default();
    opts.set_garbage_level(1).set_compress(true);
    match crypt {
        Crypt::Keep => opts.set_encryption(Encryption::Keep),
        Crypt::None => opts.set_encryption(Encryption::None),
        Crypt::Aes256(pw) => {
            check_password(pw)?;
            // Besitzer- = Öffnen-Passwort: wer öffnen darf, darf alles (Rechte bleiben „alle")
            opts.set_encryption(Encryption::Aes256).set_user_password(pw).set_owner_password(pw)
        }
    };
    doc.write_to_with_options(&mut buf, opts).map_err(|e| e.to_string())?;
    Ok(buf)
}

/// Seitengrößen in pt (gedrehte Seiten bereits gedreht).
pub fn page_sizes(doc: &PdfDocument) -> Result<Vec<[f32; 2]>, Error> {
    (0..doc.page_count()?)
        .map(|i| {
            let b = doc.load_page(i)?.bounds()?;
            Ok([b.x1 - b.x0, b.y1 - b.y0])
        })
        .collect()
}

/// Obergrenze der Renderfläche (≈150 MB RGB).
const RENDER_MAX_PIXELS: f32 = 50e6;
/// Obergrenze für eingefügte Bilder, geprüft am Kopf vor dem Dekodieren.
const IMAGE_MAX_PIXELS: u64 = 128 << 20;

fn load_image(bytes: &[u8]) -> Result<Image, String> {
    let img = Image::from_bytes(bytes).map_err(|e| format!("BILD_NICHT_LESBAR: {e}"))?;
    let (w, h) = (img.width() as u64, img.height() as u64);
    if w == 0 || h == 0 {
        return Err("BILD_LEER".into());
    }
    if w.saturating_mul(h) > IMAGE_MAX_PIXELS {
        return Err("BILD_ZU_GROSS".into());
    }
    Ok(img)
}

/// Seite als PNG, inkl. fremder Annotationen (eigene sind beim Öffnen herausgenommen).
pub fn render_png(doc: &PdfDocument, index: i32, scale: f32) -> Result<Vec<u8>, Error> {
    let page = doc.load_page(index)?;
    let b = page.bounds()?;
    // riesige Seite: Maßstab senken statt Speicher zu sprengen
    let fit = (RENDER_MAX_PIXELS / ((b.x1 - b.x0) * (b.y1 - b.y0))).sqrt() * 0.999;
    let scale = scale.clamp(0.05, 8.0).min(fit);
    let pix = page.to_pixmap(&Matrix::new_scale(scale, scale), &Colorspace::device_rgb(), false, true)?;
    let mut out = Vec::new();
    pix.write_to(&mut out, ImageFormat::PNG)?;
    Ok(out)
}

/// Scan-Seite: kein sichtbarer Text, nur ein Bild über (fast) die ganze Seite → Seite ist fester Hintergrund,
/// Elemente darin werden nicht auswählbar.
pub fn is_scan(doc: &PdfDocument, index: i32) -> Result<bool, Error> {
    use mupdf::text_page::{TextBlockType, TextCharFlags};
    let drawn = TextCharFlags::FILLED | TextCharFlags::STROKED;
    let page = doc.load_page(index)?;
    let area = |r: Rect| (r.x1 - r.x0).max(0.0) * (r.y1 - r.y0).max(0.0);
    let full = area(page.bounds()?);
    let mut images = 0;
    for b in page.to_text_page(TextPageFlags::PRESERVE_IMAGES | TextPageFlags::CLIP)?.blocks() {
        match b.r#type() {
            TextBlockType::Image if area(b.bounds()) >= 0.9 * full => images += 1,
            // unsichtbarer Text (OCR, `3 Tr`) macht aus dem Scan keine Textseite
            TextBlockType::Text if b.lines().all(|l| l.chars().all(|c| !c.flags().intersects(drawn))) => {}
            _ => return Ok(false),
        }
    }
    Ok(images == 1)
}

#[derive(Deserialize, Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Ink,
    Marker,
    Line,
    Arrow,
    Rect,
    Ellipse,
    Text,
    Image,
    /// Textmarker auf PDF-Text: Punkte paarweise = Zeilenrechtecke (Highlight mit QuadPoints)
    Highlight,
    /// Koordinatensystem im Rechteck der zwei Punkte (`xyz`, `grid`); in der PDF Ink mit eigenem Aussehen
    Axes,
    /// Körper als Schrägbild (`solid`); in der PDF Ink mit eigenem Aussehen
    Solid,
}

/// xyz-Gitter bis v1.3 (fehlt → nur Rückwand wie bis v1.2; `xz` = linke Wand, `all` = alle drei); neu: `walls`
#[derive(Deserialize, Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Planes {
    Xz,
    All,
}

/// xyz-Gitter ab v1.4 (x rechts, y oben, z vorne links): X-Y = Rückwand, X-Z = Boden, Y-Z = linke Seitenwand
#[derive(Deserialize, Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Wall {
    Xy,
    Xz,
    Yz,
}

#[derive(Deserialize, Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Dash {
    Dash,
    Dot,
}

#[derive(Deserialize, Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Solid {
    Cuboid,
    Cube,
    Cylinder,
    Sphere,
}

/// Tag eines Textes (Tag-Übersicht); in der PDF eine normale FreeText-Anmerkung mit dem Wort
#[derive(Deserialize, Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Tag {
    Important,
    Question,
    Task,
}

/// Strichmuster (wie `dashPattern` im Frontend); leer = durchgezogen
fn dash_pattern(d: Option<Dash>, w: f32) -> Vec<f32> {
    match d {
        Some(Dash::Dash) => vec![3.0 * w, 2.0 * w],
        Some(Dash::Dot) => vec![w, w],
        None => vec![],
    }
}

impl Kind {
    /// Ebene ohne Angabe (alte PDFs): Geschriebenes → 3, Eingefügtes → 2.
    fn layer(self) -> u8 {
        match self {
            Kind::Ink | Kind::Marker | Kind::Text | Kind::Highlight => 3,
            _ => 2,
        }
    }
}

/// Eigenes Objekt. Punkte in pt relativ zur linken oberen Seitenecke, dritter Wert = Druck.
/// Formen/Text: zwei Punkte (Ecken bzw. Anfang/Ende). `size` = Grundbreite bzw. Schriftgröße,
/// `width` = Linienbreite in der PDF (Ink kennt nur eine Breite je Strich).
#[derive(Deserialize, Serialize, Debug, Clone, PartialEq)]
pub struct Item {
    pub page: i32,
    pub kind: Kind,
    pub color: [f32; 3],
    pub opacity: f32,
    pub size: f32,
    pub width: f32,
    #[serde(default)]
    pub simulated: bool,
    pub points: Vec<[f32; 3]>,
    #[serde(default)]
    pub text: String,
    /// Bild: PNG/JPEG als Base64. Liegt in der PDF nur als Stamp-Bild, nicht doppelt in den Daten.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub image: String,
    /// Ebene 2 = Eingefügtes, 3 = Geschriebenes (1 = PDF-Inhalt, nie ein eigenes Objekt); fehlt → nach Art
    #[serde(default)]
    pub layer: u8,
    /// Bild: Drehung in Grad im Uhrzeigersinn um die Mitte (Punkte = ungedrehtes Rechteck)
    #[serde(default, skip_serializing_if = "is_zero")]
    pub rot: f32,
    /// Koordinatensystem: Schrägbild x/y/z statt x/y
    #[serde(default, skip_serializing_if = "is_false")]
    pub xyz: bool,
    /// Koordinatensystem: Karo-Gitter im Achsenbereich
    #[serde(default, skip_serializing_if = "is_false")]
    pub grid: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub planes: Option<Planes>,
    /// xyz-Gitter: gewählte Wände; vorrangig vor `planes`
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub walls: Option<Vec<Wall>>,
    /// Linie/Pfeil/Rechteck/Ellipse/Körper: Strichart; fehlt → durchgezogen
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dash: Option<Dash>,
    /// Körper: Art; fehlt → Quader
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub solid: Option<Solid>,
    /// Rechteck/Ellipse: Füllfarbe (PDF `/IC`); fehlt → keine Füllung
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<[f32; 3]>,
    /// Text als Tag; fehlt → normaler Text
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tag: Option<Tag>,
}

fn is_zero(v: &f32) -> bool {
    *v == 0.0
}

fn is_false(v: &bool) -> bool {
    !v
}

/// Karo-Gitter: 5 mm
pub const KARO: f32 = 72.0 / 25.4 * 5.0;

/// Linien eines Koordinatensystems (wie `axesLines` im Frontend): (Achsen samt Pfeilspitzen, Gitter), je Polylinie.
/// xy: Ursprung unten links. xyz (Schrägbild): x rechts, y oben, z schräg nach vorn-links (45°, halb verkürzt).
pub fn axes_lines(it: &Item) -> (Vec<Vec<[f32; 2]>>, Vec<Vec<[f32; 2]>>) {
    let (a, b) = (it.points[0], it.points[1]);
    let (x0, x1, y0, y1) = (a[0].min(b[0]), a[0].max(b[0]), a[1].min(b[1]), a[1].max(b[1]));
    let len = (it.size * 3.0).max(6.0);
    let d = if it.xyz { ((x1 - x0).min(y1 - y0) * 0.3).max(len / 2.0) } else { len / 2.0 };
    let o = [x0 + d, y1 - d];
    let mut tips = vec![[x1, o[1]], [o[0], y0]];
    if it.xyz {
        tips.push([x0, y1]);
    }
    let mut axes = Vec::new();
    for t in tips {
        let ang = (t[1] - o[1]).atan2(t[0] - o[0]);
        let leg = |s: f32| {
            let g = ang + std::f32::consts::PI + s * std::f32::consts::PI / 6.0;
            [t[0] + len * g.cos(), t[1] + len * g.sin()]
        };
        axes.push(vec![o, t]);
        axes.push(vec![leg(-1.0), t, leg(1.0)]);
    }
    let mut grid = Vec::new();
    if it.grid {
        // volle Karos bis eine Pfeillänge vor die Spitzen; Obergrenze gegen absichtlich riesige Rechtecke
        let n = |v: f32| ((v / KARO + 1e-4).floor().max(0.0) as usize).min(1000);
        // Schrägbild-x: Karo-Diagonale halb verkürzt (Schritt KARO/2 nach links und unten)
        let s2 = std::f32::consts::SQRT_2;
        let (nr, nu, nf) = (n(x1 - len - o[0]), n(o[1] - y0 - len), n((s2 * d - len) / (KARO / s2)));
        let (r, u, f) = ([KARO, 0.0], [0.0, -KARO], [-KARO / 2.0, KARO / 2.0]);
        let at = |p: [f32; 2], i: usize, q: [f32; 2], j: usize| {
            [o[0] + i as f32 * p[0] + j as f32 * q[0], o[1] + i as f32 * p[1] + j as f32 * q[1]]
        };
        let mut plane = |p: [f32; 2], np: usize, q: [f32; 2], nq: usize| {
            for k in 1..=np {
                grid.push(vec![at(p, k, q, 0), at(p, k, q, nq)]);
            }
            for k in 1..=nq {
                grid.push(vec![at(q, k, p, 0), at(q, k, p, np)]);
            }
        };
        let ws = walls(it);
        if ws.contains(&Wall::Xy) {
            plane(r, nr, u, nu); // xy-System, Rückwand
        }
        if ws.contains(&Wall::Yz) {
            plane(f, nf, u, nu); // linke Seitenwand
        }
        if ws.contains(&Wall::Xz) {
            plane(f, nf, r, nr); // Boden
        }
    }
    (axes, grid)
}

/// Gitter-Wände (wie `wallsOf` im Frontend); alte Dateien über `planes`
pub fn walls(it: &Item) -> Vec<Wall> {
    match (it.xyz, &it.walls, it.planes) {
        (false, _, _) => vec![Wall::Xy],
        (_, Some(w), _) => w.clone(),
        (_, None, None) => vec![Wall::Xy],
        (_, None, Some(Planes::Xz)) => vec![Wall::Yz],
        (_, None, Some(Planes::All)) => vec![Wall::Xy, Wall::Xz, Wall::Yz],
    }
}

/// Körper als Schrägbild (wie `solidLines` im Frontend): (sichtbare, verdeckte Kanten), je Polylinie.
pub fn solid_lines(it: &Item) -> (Vec<Vec<[f32; 2]>>, Vec<Vec<[f32; 2]>>) {
    let (a, b) = (it.points[0], it.points[1]);
    let (x0, x1, y0, y1) = (a[0].min(b[0]), a[0].max(b[0]), a[1].min(b[1]), a[1].max(b[1]));
    let (w, h) = (x1 - x0, y1 - y0);
    if it.solid == Some(Solid::Cylinder) {
        let pi = std::f32::consts::PI;
        let (rx, cx) = (w / 2.0, x0 + w / 2.0);
        let ry = (rx * 0.35).min(h / 4.0);
        let (top, bot) = (y0 + ry, y1 - ry);
        let arc = |cy: f32, t0: f32| -> Vec<[f32; 2]> {
            (0..25).map(|i| {
                let t = t0 + i as f32 * pi / 24.0;
                [cx + rx * t.cos(), cy + ry * t.sin()]
            }).collect()
        };
        let ring = [arc(top, 0.0), arc(top, pi)[1..].to_vec()].concat();
        return (vec![ring, arc(bot, 0.0), vec![[x0, top], [x0, bot]], vec![[x1, top], [x1, bot]]], vec![arc(bot, pi)]);
    }
    if it.solid == Some(Solid::Sphere) {
        // Umriss-Kreis + Äquator-Ellipse: vordere (untere) Hälfte sichtbar, hintere verdeckt
        let pi = std::f32::consts::PI;
        let (r, cx, cy) = (w.min(h) / 2.0, x0 + w / 2.0, y0 + h / 2.0);
        let arc = |ry: f32, t0: f32, n: usize| -> Vec<[f32; 2]> {
            (0..=n).map(|i| {
                let t = t0 + i as f32 * pi / 24.0;
                [cx + r * t.cos(), cy + ry * t.sin()]
            }).collect()
        };
        return (vec![arc(r, 0.0, 48), arc(r * 0.35, 0.0, 24)], vec![arc(r * 0.35, pi, 24)]);
    }
    let (m, q) = (w.min(h), std::f32::consts::SQRT_2 / 4.0);
    let k = if it.solid == Some(Solid::Cube) { m / (1.0 + q) * q } else { m * 0.25 };
    let (pa, pb, pc, pd) = ([x0, y1], [x1 - k, y1], [x1 - k, y0 + k], [x0, y0 + k]);
    let back = |p: [f32; 2]| [p[0] + k, p[1] - k];
    let (a2, b2, c2, d2) = (back(pa), back(pb), back(pc), back(pd));
    (vec![vec![pa, pb, pc, pd, pa], vec![pd, d2, c2, b2, pb], vec![pc, c2]], vec![vec![d2, a2, b2], vec![pa, a2]])
}

/// Gitterlinien dünner als die Achsen
fn grid_width(w: f32) -> f32 {
    (w * 0.3).max(0.3)
}

/// Aussehen von Koordinatensystem/Körper: MuPDF zeichnet Ink nur in einer Breite und einem Muster → nach `update`
/// eigenes Erscheinungsbild (Gitter dünn, Achsen in Strichbreite; verdeckte Kanten gestrichelt), PDF-Koordinaten, BBox = Rect.
fn lines_ap(doc: &mut PdfDocument, page: &PdfPage, annot: &PdfAnnotation, it: &Item) -> Result<(), Error> {
    let bad = || Error::InvalidArgument("ANNOTATION_OHNE_RECT".into());
    let b = page.bounds()?;
    let inv = page.ctm()?.invert().ok_or_else(bad)?;
    let mut ap = annot.object().get_dict("AP")?.ok_or_else(bad)?;
    let rect = annot.object().get_dict("Rect")?.ok_or_else(bad)?;
    let w = it.width.clamp(0.1, 200.0);
    let [r, g, bl] = it.color.map(|v| v.clamp(0.0, 1.0));
    let groups = if it.kind == Kind::Solid {
        let (vis, hid) = solid_lines(it);
        [(vis, w, it.dash), (hid, w, Some(Dash::Dash))]
    } else {
        let (axes, grid) = axes_lines(it);
        [(grid, grid_width(w), None), (axes, w, None)]
    };
    let mut s = format!("q /H gs {r} {g} {bl} RG 1 j\n");
    for (lines, lw, dash) in groups {
        if lines.is_empty() {
            continue;
        }
        let pat: Vec<String> = dash_pattern(dash, w).iter().map(|v| format!("{v}")).collect();
        // gemustert wie MuPDF: stumpfe Enden, sonst rund
        s += &format!("{lw} w {} J [{}] 0 d\n", if pat.is_empty() { 1 } else { 0 }, pat.join(" "));
        for l in lines {
            for (i, p) in l.iter().enumerate() {
                let (x, y) = inv.transform_xy(b.x0 + p[0], b.y0 + p[1]);
                s += &format!("{x:.2} {y:.2} {}\n", if i == 0 { "m" } else { "l" });
            }
        }
        s += "S\n";
    }
    s += "Q";
    let mut gs = doc.new_dict()?;
    let op = PdfObject::new_real(it.opacity.clamp(0.05, 1.0))?;
    gs.dict_put("CA", op.clone())?;
    gs.dict_put("ca", op)?;
    let mut egs = doc.new_dict()?;
    egs.dict_put("H", gs)?;
    let mut res = doc.new_dict()?;
    res.dict_put("ExtGState", egs)?;
    let mut form = doc.new_dict()?;
    form.dict_put("Type", PdfObject::new_name("XObject")?)?;
    form.dict_put("Subtype", PdfObject::new_name("Form")?)?;
    form.dict_put("BBox", rect)?;
    form.dict_put("Resources", res)?;
    let n = doc.add_stream(&mupdf::Buffer::from_bytes(s.as_bytes())?, Some(&form), false)?;
    ap.dict_put("N", n)
}

const IMAGE_MAX: usize = 64 << 20; // Base64-Länge

impl Item {
    fn valid(&self, pages: i32) -> bool {
        let need = if self.kind == Kind::Ink || self.kind == Kind::Marker { 1 } else { 2 };
        (0..pages).contains(&self.page)
            && self.points.len() >= need
            && (self.kind != Kind::Highlight || self.points.len() % 2 == 0)
            && self.rot.is_finite()
            && self.points.len() <= 100_000
            && self.text.len() <= 100_000
            && (self.kind == Kind::Image) == !self.image.is_empty()
            && self.image.len() <= IMAGE_MAX
            && self.points.iter().flatten().chain(&self.color).chain([&self.opacity, &self.size, &self.width]).chain(self.fill.iter().flatten()).all(|v| v.is_finite())
    }

    pub fn layer(&self) -> u8 {
        if matches!(self.layer, 2 | 3) { self.layer } else { self.kind.layer() }
    }

    /// Gespeicherte Daten: auf 0,01 gerundet, damit die PDF nicht unnötig wächst.
    fn data(&self) -> String {
        let r = |v: f32| (v * 100.0).round() / 100.0;
        let it = Item { points: self.points.iter().map(|p| p.map(r)).collect(), image: String::new(), layer: self.layer(), ..self.clone() };
        serde_json::to_string(&it).unwrap_or_default()
    }
}

fn rgb(c: [f32; 3]) -> AnnotationColor {
    let [red, green, blue] = c.map(|v| v.clamp(0.0, 1.0));
    AnnotationColor::Rgb { red, green, blue }
}

/// Textmarker: Füllmodus Multiply in alle ExtGStates des Erscheinungsbilds, wie bei Highlight.
fn set_multiply(annot: &PdfAnnotation) -> Result<(), Error> {
    let gs = annot
        .object()
        .get_dict("AP")?
        .and_then(|ap| ap.get_dict("N").ok().flatten())
        .and_then(|n| n.get_dict("Resources").ok().flatten())
        .and_then(|r| r.get_dict("ExtGState").ok().flatten());
    if let Some(gs) = gs {
        for i in 0..gs.dict_len()? as i32 {
            if let Some(mut g) = gs.get_dict_val(i)? {
                g.dict_put("BM", PdfObject::new_name("Multiply")?)?;
            }
        }
    }
    Ok(())
}

/// Eigener Stamp-Name: MuPDF erzeugt das Erscheinungsbild nur für Standardstempel neu,
/// unseres mit dem Bild bleibt stehen.
const STAMP_NAME: &str = "PDFNoteImage";

/// Bild als Stamp: Erscheinungsbild = Formular mit dem Bild auf dem Einheitsquadrat (wie MuPDFs
/// `pdf_set_annot_stamp_image`, das die Crate nicht anbietet) → fremde Reader zeigen es, `stamp_png` liest es zurück.
/// Bild-Datei fürs Einfügen-Menü: nur PNG/JPEG (kann der Stamp direkt einbetten), muss dekodierbar sein.
pub fn image_b64(bytes: &[u8]) -> Result<String, String> {
    use base64::Engine;
    if !(bytes.starts_with(b"\x89PNG") || bytes.starts_with(b"\xFF\xD8\xFF")) {
        return Err("BILD_FORMAT".into());
    }
    if bytes.len() / 3 * 4 > IMAGE_MAX {
        return Err("BILD_ZU_GROSS".into());
    }
    load_image(bytes)?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// Zuschnitt (destruktiv): Bild-Base64 → nur der Ausschnitt `[l, t, r, b]` (Anteile 0…1) als PNG-Base64.
/// PNG, weil die Crate kein JPEG schreibt; gespeicherte Stamps kommen ohnehin als PNG zurück (`stamp_png`).
pub fn crop_b64(b64: &str, f: [f32; 4]) -> Result<String, String> {
    use base64::Engine;
    let e = base64::engine::general_purpose::STANDARD;
    let [l, t, r, b] = f.map(|v| if v.is_finite() { v.clamp(0.0, 1.0) } else { -1.0 });
    if l < 0.0 || t < 0.0 || r <= l || b <= t {
        return Err("ZUSCHNITT_UNGUELTIG".into());
    }
    let src = load_image(&e.decode(b64).map_err(|e| e.to_string())?)?.to_pixmap().map_err(|e| e.to_string())?;
    let (w, h) = (src.width() as f32, src.height() as f32);
    let (x0, y0) = (((l * w).round() as usize).min(w as usize - 1), ((t * h).round() as usize).min(h as usize - 1));
    let (x1, y1) = (((r * w).round() as usize).clamp(x0 + 1, w as usize), ((b * h).round() as usize).clamp(y0 + 1, h as usize));
    let cs = src.color_space().ok_or("BILD_OHNE_FARBRAUM")?;
    let mut out = mupdf::Pixmap::new_with_w_h(&cs, (x1 - x0) as i32, (y1 - y0) as i32, src.alpha()).map_err(|e| e.to_string())?;
    let (n, ss, ds) = (src.n() as usize, src.stride() as usize, out.stride() as usize);
    let row = (x1 - x0) * n;
    for y in y0..y1 {
        out.samples_mut()[(y - y0) * ds..][..row].copy_from_slice(&src.samples()[y * ss + x0 * n..][..row]);
    }
    let mut png = Vec::new();
    out.write_to(&mut png, ImageFormat::PNG).map_err(|e| format!("BILD_NICHT_ZUSCHNEIDBAR: {e}"))?;
    Ok(e.encode(png))
}

fn add_stamp(doc: &mut PdfDocument, page: &mut PdfPage, rect: Rect, it: &Item) -> Result<PdfAnnotation, Error> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&it.image)
        .map_err(|e| Error::InvalidArgument(e.to_string()))?;
    let img_ref = doc.add_image(&Image::from_bytes(&bytes)?)?;
    let mut xobj = doc.new_dict()?;
    xobj.dict_put("I", img_ref)?;
    let mut res = doc.new_dict()?;
    res.dict_put("XObject", xobj)?;
    let mut bbox = doc.new_array()?;
    for v in [0, 0, 1, 1] {
        bbox.array_push(PdfObject::new_int(v)?)?;
    }
    let mut form = doc.new_dict()?;
    form.dict_put("Type", PdfObject::new_name("XObject")?)?;
    form.dict_put("Subtype", PdfObject::new_name("Form")?)?;
    form.dict_put("BBox", bbox)?;
    form.dict_put("Resources", res)?;
    let n = doc.add_stream(&mupdf::Buffer::from_bytes(b"/I Do")?, Some(&form), false)?;
    let mut ap = doc.new_dict()?;
    ap.dict_put("N", n)?;

    let mut a = page.create_annotation(mupdf::pdf::PdfAnnotationType::Stamp)?;
    a.set_rect(rect)?;
    let mut obj = a.object();
    obj.dict_put("Name", PdfObject::new_name(STAMP_NAME)?)?;
    obj.dict_put("AP", ap)?;
    Ok(a)
}

/// Gedrehtes Bild (`deg` im Uhrzeigersinn gegen die PDF-Achsen): MuPDF erzeugt das Stamp-Aussehen bei `update` neu
/// (BBox 0 0 1 1) → danach ersetzen.
/// BBox = ungedrehte Größe, /Matrix dreht; PDF bildet die gedrehte BBox auf Rect ab (gleich groß → nur verschoben).
fn rotate_stamp(doc: &mut PdfDocument, annot: &PdfAnnotation, it: &Item, deg: f32) -> Result<(), Error> {
    let bad = || Error::InvalidArgument("STAMP_OHNE_AUSSEHEN".into());
    let mut ap = annot.object().get_dict("AP")?.ok_or_else(bad)?;
    let res = ap.get_dict("N")?.ok_or_else(bad)?.get_dict("Resources")?.ok_or_else(bad)?;
    let (w, h) = ((it.points[0][0] - it.points[1][0]).abs().max(0.01), (it.points[0][1] - it.points[1][1]).abs().max(0.01));
    let arr = |vs: &[f32]| -> Result<PdfObject, Error> {
        let mut a = doc.new_array()?;
        for &v in vs {
            a.array_push(PdfObject::new_real(v)?)?;
        }
        Ok(a)
    };
    let (s, c) = (-deg.to_radians()).sin_cos(); // PDF: y nach oben → Uhrzeigersinn = negativer Winkel
    let (bbox, m) = (arr(&[0.0, 0.0, w, h])?, arr(&[c, s, -s, c, 0.0, 0.0])?);
    let mut form = doc.new_dict()?;
    form.dict_put("Type", PdfObject::new_name("XObject")?)?;
    form.dict_put("Subtype", PdfObject::new_name("Form")?)?;
    form.dict_put("BBox", bbox)?;
    form.dict_put("Matrix", m)?;
    form.dict_put("Resources", res)?;
    let n = doc.add_stream(&mupdf::Buffer::from_bytes(format!("q {w} 0 0 {h} 0 0 cm /I Do Q").as_bytes())?, Some(&form), false)?;
    ap.dict_put("N", n)
}

/// Stamp-Bild zurück als PNG (optional mit SMask). Geräte-Grau/RGB 8 bit direkt, alles andere (ICC-Profil, CMYK …)
/// rechnet MuPDF nach RGB um. Sonst Fehler → Annotation bleibt als fremde stehen.
fn stamp_png(annot: &PdfAnnotation) -> Result<Vec<u8>, Error> {
    let bad = || Error::InvalidArgument("STAMP_BILD_UNLESBAR".into());
    let mut o = annot.object();
    for k in ["AP", "N", "Resources", "XObject", "I"] {
        o = o.get_dict(k)?.ok_or_else(bad)?;
    }
    let int = |k: &str| -> Result<usize, Error> {
        let v = o.get_dict(k)?.ok_or_else(bad)?.as_int()?;
        usize::try_from(v).map_err(|_| bad())
    };
    let (w, h) = (int("Width")?, int("Height")?);
    let px = w.checked_mul(h).filter(|&p| p > 0 && p <= 1 << 28).ok_or_else(bad)?;
    let device = o.get_dict("ColorSpace")?.is_some_and(|c| c.as_name().is_ok_and(|n| n == b"DeviceRGB" || n == b"DeviceGray"));
    let samples = if device && int("BitsPerComponent")? == 8 { o.read_stream()? } else { render_rgb(&o, w, h)? };
    let n = samples.len() / px;
    if !(n == 1 || n == 3) || samples.len() != n * px {
        return Err(bad());
    }
    let alpha = match o.get_dict("SMask")? {
        Some(m) => Some(m.read_stream()?).filter(|a| a.len() == px).ok_or_else(bad).map(Some)?,
        None => None,
    };
    let cs = if n == 1 { Colorspace::device_gray() } else { Colorspace::device_rgb() };
    let mut pix = mupdf::Pixmap::new_with_w_h(&cs, w as i32, h as i32, alpha.is_some())?;
    let stride = pix.stride() as usize;
    let pn = n + alpha.is_some() as usize;
    let dst = pix.samples_mut();
    for y in 0..h {
        for x in 0..w {
            let (s, d) = (y * w + x, y * stride + x * pn);
            let a = alpha.as_ref().map_or(255, |a| a[s]);
            for c in 0..n {
                // Pixmaps mit Alpha sind vormultipliziert; der PNG-Schreiber rechnet zurück
                dst[d + c] = (samples[s * n + c] as u16 * a as u16 / 255) as u8;
            }
            if alpha.is_some() {
                dst[d + n] = a;
            }
        }
    }
    let mut out = Vec::new();
    pix.write_to(&mut out, ImageFormat::PNG)?;
    Ok(out)
}

/// Bild-XObject auf eine Hilfsseite in Originalgröße zeichnen: RGB-Werte ohne Transparenz, Zeile für Zeile.
fn render_rgb(img: &PdfObject, w: usize, h: usize) -> Result<Vec<u8>, Error> {
    let mut tmp = PdfDocument::new();
    let page = tmp.new_page(Size::new(w as f32, h as f32))?;
    let mut img = tmp.graft_object(img)?;
    img.dict_delete("SMask")?; // die Transparenz setzt der Aufrufer unverändert dazu
    let mut xo = tmp.new_dict()?;
    xo.dict_put("I", img)?;
    let mut res = tmp.new_dict()?;
    res.dict_put("XObject", xo)?;
    let draw = format!("{w} 0 0 {h} 0 0 cm /I Do");
    let stream = tmp.add_stream(&mupdf::Buffer::from_bytes(draw.as_bytes())?, None, false)?;
    page.object().dict_put("Resources", res)?;
    page.object().dict_put("Contents", stream)?;
    let pix = tmp.load_pdf_page(0)?.to_pixmap(&Matrix::IDENTITY, &Colorspace::device_rgb(), false, false)?;
    let stride = pix.stride() as usize;
    Ok(pix.samples().chunks(stride).flat_map(|row| &row[..w * 3]).copied().collect())
}

fn add_item(doc: &mut PdfDocument, page: &mut PdfPage, it: &Item, groups: &[Option<PdfObject>; 2]) -> Result<(), Error> {
    let b = page.bounds()?;
    let pt = |p: &[f32; 3]| Point::new(b.x0 + p[0], b.y0 + p[1]);
    let rect = || {
        let (a, c) = (pt(&it.points[0]), pt(&it.points[1]));
        Rect::new(a.x.min(c.x), a.y.min(c.y), a.x.max(c.x), a.y.max(c.y))
    };
    let width = it.width.clamp(0.1, 200.0);
    // gedreht (Bild, Text): umschließendes Rechteck der gedrehten Ecken um die Mitte
    let turned = || {
        let r = rect();
        let (cx, cy, hw, hh) = ((r.x0 + r.x1) / 2.0, (r.y0 + r.y1) / 2.0, (r.x1 - r.x0) / 2.0, (r.y1 - r.y0) / 2.0);
        let (s, c) = it.rot.to_radians().sin_cos();
        let (ex, ey) = (hw * c.abs() + hh * s.abs(), hw * s.abs() + hh * c.abs());
        Rect::new(cx - ex, cy - ey, cx + ex, cy + ey)
    };
    // Anzeigedrehung der Seite: das Aussehen liegt in PDF-Achsen und wird mit der Seite mitgedreht
    let page_deg = page.rotation()? as f32;
    let mut annot = match it.kind {
        Kind::Ink | Kind::Marker => page.add_ink_annotation([it.points.iter().map(pt)])?,
        Kind::Line | Kind::Arrow => {
            let mut a = page.add_line_annotation(pt(&it.points[0]), pt(&it.points[1]))?;
            if it.kind == Kind::Arrow {
                a.set_line_ending_styles(LineEndingStyle::None, LineEndingStyle::OpenArrow)?;
            }
            a
        }
        Kind::Rect => page.add_rect_annotation(rect())?,
        Kind::Axes | Kind::Solid => {
            let (a, c) = if it.kind == Kind::Axes { axes_lines(it) } else { solid_lines(it) };
            page.add_ink_annotation(a.iter().chain(&c).map(|l| l.iter().map(|p| pt(&[p[0], p[1], 0.0]))))?
        }
        Kind::Ellipse => page.add_circle_annotation(rect())?,
        Kind::Text => {
            let mut a = page.add_free_text_annotation(turned(), &it.text)?;
            // FreeText /Rotate zählt gegen den Uhrzeigersinn; MuPDF setzt sonst die Seitendrehung (Text waagrecht)
            let rot = ((page_deg - it.rot) / 90.0).round() as i32 * 90;
            a.object().dict_put("Rotate", PdfObject::new_int(rot.rem_euclid(360))?)?;
            a.set_default_appearance("Helv", it.size.clamp(2.0, 200.0), Some(rgb(it.color)))?;
            a
        }
        Kind::Image => add_stamp(doc, page, turned(), it)?,
        Kind::Highlight => {
            let mut a = page.create_annotation(mupdf::pdf::PdfAnnotationType::Highlight)?;
            let quads: Vec<Quad> = it.points.chunks_exact(2).map(|r| {
                let (p, q) = (pt(&r[0]), pt(&r[1]));
                let (x0, y0, x1, y1) = (p.x.min(q.x), p.y.min(q.y), p.x.max(q.x), p.y.max(q.y));
                Quad::new(Point::new(x0, y0), Point::new(x1, y0), Point::new(x0, y1), Point::new(x1, y1))
            }).collect();
            a.set_quad_points(quads)?;
            a
        }
    };
    match it.kind {
        Kind::Image => {}
        Kind::Highlight => annot.set_color(rgb(it.color))?,
        Kind::Text => annot.set_border_width(0.0)?,
        _ => {
            annot.set_color(rgb(it.color))?;
            annot.set_border_width(width)?;
            if let (Some(f), Kind::Rect | Kind::Ellipse) = (it.fill, it.kind) {
                annot.set_interior_color(rgb(f))?;
            }
            if let (Some(_), Kind::Line | Kind::Arrow | Kind::Rect | Kind::Ellipse) = (it.dash, it.kind) {
                annot.set_border_dash_pattern(&dash_pattern(it.dash, width))?;
            }
        }
    }
    // Stamp: Erscheinungsbild wird nicht neu erzeugt → Deckkraft fest 1
    if it.kind != Kind::Image {
        annot.set_opacity(it.opacity.clamp(0.05, 1.0))?;
    }
    annot.object().dict_put(OWN_KEY, PdfObject::new_string(&it.data())?)?;
    if let Some(g) = &groups[(it.layer() - 2) as usize] {
        annot.object().dict_put("OC", g.clone())?;
    }
    annot.update()?;
    if it.kind == Kind::Marker {
        set_multiply(&annot)?;
    }
    let deg = (it.rot - page_deg).rem_euclid(360.0);
    if it.kind == Kind::Image && deg != 0.0 {
        rotate_stamp(doc, &annot, it, deg)?;
    }
    if matches!(it.kind, Kind::Axes | Kind::Solid) {
        lines_ap(doc, page, &annot, it)?;
    }
    let mut obj = annot.object();
    let fp = fingerprint(&obj)?.to_string();
    obj.dict_put(FP_KEY, PdfObject::new_string(&fp)?)?;
    Ok(())
}

/// Was andere Programme beim Bearbeiten ändern (Lage, Inhalt, Farbe) – beim Speichern mit abgelegt.
fn fingerprint(o: &PdfObject) -> Result<Value, Error> {
    fn value(o: &PdfObject) -> Result<Value, Error> {
        Ok(if o.is_array()? {
            let items = (0..o.len()? as i32).map(|i| o.get_array(i)?.map_or(Ok(Value::Null), |x| value(&x)));
            Value::Array(items.collect::<Result<_, _>>()?)
        } else if o.is_number()? {
            f64::from(o.as_float()?).into()
        } else if o.is_name()? {
            String::from_utf8_lossy(&o.as_name()?).into_owned().into()
        } else if o.is_string()? {
            o.as_string()?.into()
        } else {
            Value::Null
        })
    }
    let keys = ["Subtype", "Rect", "Contents", "C", "IC", "CA", "InkList", "L", "Vertices", "QuadPoints", "DA"];
    let values = keys.iter().map(|k| o.get_dict(*k)?.map_or(Ok(Value::Null), |v| value(&v)));
    Ok(Value::Array(values.collect::<Result<_, _>>()?))
}

/// Gleich bis auf Rundung beim Neuschreiben.
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(x, y)| same(x, y)),
        (Value::Number(x), Value::Number(y)) => (x.as_f64().unwrap_or(f64::NAN) - y.as_f64().unwrap_or(f64::NAN)).abs() < 0.05,
        _ => a == b,
    }
}

/// Fremdprogramm hat die eigene Annotation verändert? Dateien ohne Fingerabdruck: nein.
fn changed_elsewhere(o: &PdfObject) -> Result<bool, Error> {
    let Some(old) = o.get_dict(FP_KEY)? else { return Ok(false) };
    let old = serde_json::from_str::<Value>(&old.as_string()?).ok();
    Ok(!old.is_some_and(|old| fingerprint(o).is_ok_and(|now| same(&old, &now))))
}

/// Namen der PDF-Ebenen (Optional Content Groups) für Ebene 2 und 3; Ebene 1 (PDF-Inhalt) hat keine.
pub const LAYER_NAMES: [&str; 2] = ["PDF Note – Elemente", "PDF Note – Notizen"];

fn name_of(o: &PdfObject) -> Result<Option<String>, Error> {
    o.get_dict("Name")?.map(|n| n.as_string()).transpose()
}

fn remove_own_groups(arr: &mut PdfObject) -> Result<(), Error> {
    for i in (0..arr.len()? as i32).rev() {
        if let Some(o) = arr.get_array(i)? {
            if name_of(&o)?.is_some_and(|n| LAYER_NAMES.contains(&n.as_str())) {
                arr.array_delete(i)?;
            }
        }
    }
    Ok(())
}

/// Eigene Ebenen aus `/OCProperties` entfernen (fremde bleiben); keine Ebene mehr übrig → `/OCProperties` weg.
/// Verwaiste OCG-Objekte räumt das Garbage-Collect beim Schreiben weg.
fn clear_layers(doc: &PdfDocument) -> Result<(), Error> {
    let mut cat = doc.catalog()?;
    let Some(props) = cat.get_dict("OCProperties")? else { return Ok(()) };
    if let Some(d) = props.get_dict("D")? {
        for k in ["Order", "ON", "OFF", "Locked"] {
            if let Some(mut a) = d.get_dict(k)? {
                remove_own_groups(&mut a)?;
            }
        }
    }
    match props.get_dict("OCGs")? {
        Some(mut a) => {
            remove_own_groups(&mut a)?;
            if a.len()? == 0 {
                cat.dict_delete("OCProperties")?;
            }
        }
        None => cat.dict_delete("OCProperties")?,
    }
    Ok(())
}

/// Ebenen 2/3 als OCGs neu anlegen (nur benötigte); vorher eigene alte entfernen → nie doppelt.
fn add_layers(doc: &mut PdfDocument, need: [bool; 2]) -> Result<[Option<PdfObject>; 2], Error> {
    clear_layers(doc)?;
    let mut out = [None, None];
    if !need.contains(&true) {
        return Ok(out);
    }
    let mut cat = doc.catalog()?;
    let mut props = match cat.get_dict("OCProperties")? { Some(p) => p, None => doc.new_dict()? };
    let mut ocgs = match props.get_dict("OCGs")? { Some(a) => a, None => doc.new_array()? };
    let mut d = match props.get_dict("D")? { Some(d) => d, None => doc.new_dict()? };
    let mut order = match d.get_dict("Order")? { Some(a) => a, None => doc.new_array()? };
    for (i, name) in LAYER_NAMES.iter().enumerate() {
        if !need[i] {
            continue;
        }
        let mut g = doc.new_dict()?;
        g.dict_put("Type", PdfObject::new_name("OCG")?)?;
        g.dict_put("Name", PdfObject::new_string(name)?)?;
        let g = doc.add_object(&g)?;
        ocgs.array_push(g.clone())?;
        order.array_push(g.clone())?;
        out[i] = Some(g);
    }
    d.dict_put("Order", order)?;
    props.dict_put("D", d)?;
    props.dict_put("OCGs", ocgs)?;
    cat.dict_put("OCProperties", props)?;
    Ok(out)
}

/// Ebenen-Name (OCG aus `/OC`) je Annotation einer Seite – für Tests.
pub fn annotation_layers(doc: &PdfDocument, index: i32) -> Result<Vec<Option<String>>, Error> {
    let page = doc.load_pdf_page(index)?;
    let mut out = Vec::new();
    for a in page.annotations() {
        out.push(match a.object().get_dict("OC")? { Some(g) => name_of(&g)?, None => None });
    }
    Ok(out)
}

/// Namen aller OCGs des Dokuments – für Tests.
pub fn layer_names(doc: &PdfDocument) -> Result<Vec<String>, Error> {
    let mut out = Vec::new();
    if let Some(a) = doc.catalog()?.get_dict("OCProperties")?.map(|p| p.get_dict("OCGs")).transpose()?.flatten() {
        for i in 0..a.len()? as i32 {
            if let Some(o) = a.get_array(i)? {
                out.push(name_of(&o)?.unwrap_or_default());
            }
        }
    }
    Ok(out)
}

/// Fügt jedes Objekt als eigene Annotation ein (Radierer löscht später ganze Objekte).
/// `layers`: Annotationen per `/OC` den PDF-Ebenen „Elemente“/„Notizen“ zuordnen (nicht beim Einbrennen).
pub fn add_items(doc: &mut PdfDocument, items: &[Item], layers: bool) -> Result<(), String> {
    let count = doc.page_count().map_err(|e| e.to_string())?;
    if let Some(bad) = items.iter().find(|it| !it.valid(count)) {
        return Err(format!("UNGUELTIGES_OBJEKT: {}", bad.page + 1));
    }
    let need = if layers { [2, 3].map(|l| items.iter().any(|it| it.layer() == l)) } else { [false; 2] };
    let groups = add_layers(doc, need).map_err(|e| e.to_string())?;
    for page_no in 0..count {
        let on_page: Vec<_> = items.iter().filter(|it| it.page == page_no).collect();
        if on_page.is_empty() {
            continue;
        }
        let run = || -> Result<(), Error> {
            let mut page = doc.load_pdf_page(page_no)?;
            for it in on_page {
                add_item(doc, &mut page, it, &groups)?;
            }
            page.update()?;
            Ok(())
        };
        run().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Nimmt die eigenen Annotationen der Seiten `pages` aus dem Dokument und gibt sie als Objekte zurück.
/// Nicht lesbare Daten → Annotation bleibt als fremde stehen (kein Verlust).
pub fn take_own(doc: &PdfDocument, pages: std::ops::Range<i32>) -> Result<Vec<Item>, Error> {
    let mut out = Vec::new();
    for page_no in pages {
        let mut page = doc.load_pdf_page(page_no)?;
        let mut own = Vec::new();
        for a in page.annotations() {
            // anderswo verändert → als fremde stehen lassen, sonst überschriebe der alte Stand die Änderung
            if changed_elsewhere(&a.object())? {
                continue;
            }
            let data = a.object().get_dict(OWN_KEY)?.map(|d| d.as_string()).transpose()?;
            if let Some(mut it) = data.and_then(|d| serde_json::from_str::<Item>(&d).ok()) {
                it.page = page_no;
                it.layer = it.layer();
                if it.kind == Kind::Image {
                    use base64::Engine;
                    it.image = stamp_png(&a).map(|p| base64::engine::general_purpose::STANDARD.encode(p)).unwrap_or_default();
                }
                if it.valid(page_no + 1) {
                    out.push(it);
                    own.push(a);
                }
            }
        }
        if !own.is_empty() {
            for a in own {
                page.delete_annotation(a)?;
            }
            page.update()?;
        }
    }
    Ok(out)
}

/// Kopie des Arbeitsdokuments im RAM mit den Objekten (Speichern, Drucken).
pub fn with_items(doc: &PdfDocument, items: &[Item], layers: bool) -> Result<PdfDocument, String> {
    let mut copy = PdfDocument::from_bytes(&to_bytes(doc)?).map_err(|e| e.to_string())?;
    add_items(&mut copy, items, layers)?;
    Ok(copy)
}

/// Speichern: Kopie des Arbeitsdokuments + Objekte, optional eingebrannt (flach), atomar nach `path`.
pub fn save(doc: &PdfDocument, items: &[Item], path: &Path, flat: bool, crypt: Crypt) -> Result<(), String> {
    let mut copy = with_items(doc, items, !flat)?;
    if flat {
        copy.bake(true, true).map_err(|e| e.to_string())?;
        // MuPDF verschluckt Fehler beim Einbrennen → nachsehen, sonst ginge eine halbfertige Kopie raus
        if !baked(&copy).map_err(|e| e.to_string())? {
            return Err("EINBRENNEN_FEHLGESCHLAGEN".into());
        }
    }
    save_atomic(&copy, path, crypt)
}

/// Nur noch Links auf den Seiten (keine Anmerkungen, keine Formularfelder)?
fn baked(doc: &PdfDocument) -> Result<bool, Error> {
    for i in 0..doc.page_count()? {
        let Some(a) = doc.find_page(i)?.get_dict("Annots")? else { continue };
        for j in 0..a.len()? as i32 {
            if let Some(x) = a.get_array(j)? {
                if x.get_dict("Subtype")?.is_none_or(|s| !matches!(s.as_name(), Ok(n) if n == b"Link")) {
                    return Ok(false);
                }
            }
        }
    }
    Ok(true)
}

pub fn tmp_path(path: &Path) -> std::path::PathBuf {
    path.with_extension("pdfnote-tmp")
}

/// Schreibt komplett neu in `<pdf>.pdfnote-tmp`, auf die Platte gezwungen, und benennt dann um:
/// bricht das Schreiben ab (Absturz, Kill, Strom), bleibt das Original heil.
/// Verschlüsselt wird schon im RAM → auch die Temp-Datei liegt nie im Klartext auf der Platte.
pub fn save_atomic(doc: &PdfDocument, path: &Path, crypt: Crypt) -> Result<(), String> {
    use std::io::Write;
    let buf = write(doc, crypt)?;
    let tmp = tmp_path(path);
    let res = std::fs::File::create(&tmp)
        .and_then(|mut f| f.write_all(&buf).and_then(|_| f.sync_all()))
        .and_then(|_| std::fs::rename(&tmp, path));
    if res.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    res.map_err(|e| e.to_string())
}

/// Seitenoperationen. Indizes 0-basiert; `at` = Einfügeposition (= Seitenzahl → anhängen).
#[derive(Deserialize, Debug, Clone)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum PageOp {
    Blank {
        at: i32,
        width: f32,
        height: f32,
        /// Notizseiten-Vorlage; fehlt = leer
        #[serde(default)]
        template: Option<crate::notebook::Template>,
    },
    InsertFile { at: i32, path: std::path::PathBuf },
    Rotate { index: i32 },
    Delete { index: i32 },
    /// Mehrere Seiten in einem Schritt (Mehrfachauswahl)
    RotatePages { indices: Vec<i32> },
    DeletePages { indices: Vec<i32> },
    /// Seiten aus der Seiten-Zwischenablage (`copy_pages`) vor `at` einfügen
    Paste { at: i32 },
    Move { from: i32, to: i32 },
    /// Original-Objekte einer Seite verschieben/skalieren/löschen
    Orig { page: i32, edits: Vec<crate::orig::Edit> },
    /// Ebene 1 gemeinsam (ein Schritt): Original-Objekte `edits`, dazu Absätze `paras` um (`dx`, `dy`) verschieben bzw. löschen
    Layer1 {
        page: i32,
        #[serde(default)]
        edits: Vec<crate::orig::Edit>,
        #[serde(default)]
        paras: Vec<usize>,
        #[serde(default)]
        dx: f32,
        #[serde(default)]
        dy: f32,
        #[serde(default)]
        delete: bool,
    },
    /// Seite bei App-Höhe `y` zerschneiden und um `dy` weiße Fläche verlängern
    Space { page: i32, y: f32, dy: f32 },
    /// Bereich schwärzen (Inhalt echt entfernen), `rect` in App-Koordinaten
    Redact { page: i32, rect: [f32; 4] },
    /// Original-Textabsatz ändern/verschieben
    Text { page: i32, edit: crate::text::TextEdit },
    /// Formularfeld ausfüllen
    Field { page: i32, xref: i32, value: String },
    /// Formularfeld anlegen
    NewField { page: i32, field: crate::form::NewField },
    /// Formularfeld löschen
    DeleteField { page: i32, xref: i32 },
    /// Formularfeld verschieben/skalieren
    PlaceField { page: i32, xref: i32, rect: [f32; 4] },
    /// Markdown-Seite einfügen (`insert`) oder neu setzen
    Markdown {
        page: i32,
        source: String,
        insert: bool,
        #[serde(default)]
        formulas: Vec<crate::notebook::Formula>,
    },
    /// Lesezeichen komplett ersetzen
    Outline { marks: Vec<crate::notebook::Mark> },
    /// Anker-Link `rect` auf `from` → Stelle (`to`, `x`, `y`) samt Rücksprung-Link
    Link { from: i32, rect: [f32; 4], to: i32, x: f32, y: f32 },
    /// `n`-ten Link einer Seite löschen
    Unlink { page: i32, n: usize },
    /// Text auf allen Seiten ohne Text erkennen (OCR), unsichtbar einbetten
    Ocr,
}

/// Ergebnis einer Seitenoperation: eingefügte Seiten (für Objekt-Umnummerierung im Frontend)
/// und eigene Objekte aus einer angehängten PDF.
#[derive(Serialize, Debug, Default)]
pub struct OpResult {
    pub inserted: i32,
    pub items: Vec<Item>,
    /// Hinweis ans Frontend (Überlauf, Ersatzschrift, fehlende Zeichen)
    pub warning: Option<String>,
}

const IMAGE_LONG_SIDE: f32 = 842.0; // Bildseite: lange Seite = A4-Höhe, Seitenverhältnis bleibt

pub fn page_op(doc: &mut PdfDocument, op: &PageOp) -> Result<OpResult, String> {
    let count = doc.page_count().map_err(|e| e.to_string())?;
    let at_ok = |at: i32| (0..=count).contains(&at);
    let idx_ok = |i: i32| (0..count).contains(&i);
    let err = |e: Error| e.to_string();
    match op {
        PageOp::Blank { at, width, height, template } => {
            let ok = at_ok(*at) && [width, height].iter().all(|v| v.is_finite() && (10.0..=14_400.0).contains(*v));
            if !ok {
                return Err("UNGUELTIGE_SEITE".into());
            }
            doc.new_page_at(*at, Size::new(*width, *height)).map_err(err)?;
            if let Some(t) = template {
                crate::notebook::template(doc, *at, *t)?;
            }
            Ok(OpResult { inserted: 1, ..Default::default() })
        }
        PageOp::InsertFile { at, path } => {
            if !at_ok(*at) {
                return Err("UNGUELTIGE_POSITION".into());
            }
            let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
            let is_pdf = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf"));
            if is_pdf {
                // gesperrte PDF ergäbe leere Seiten → vor jeder Änderung abbrechen
                if PdfDocument::from_bytes(&bytes).and_then(|d| d.needs_password()).map_err(err)? {
                    return Err(NEED_PASSWORD.into());
                }
                insert_pdf_bytes(doc, &bytes, *at).map_err(err)
            } else {
                let img = load_image(&bytes)?;
                let (w, h) = (img.width() as f32, img.height() as f32);
                let s = IMAGE_LONG_SIDE / w.max(h);
                let (pw, ph) = (w * s, h * s);
                let mut page = doc.new_page_at(*at, Size::new(pw, ph)).map_err(err)?;
                page.insert_image(doc, Rect::new(0.0, 0.0, pw, ph), PageImageSource::Image(&img), InsertImageOptions::default())
                    .map_err(err)?;
                Ok(OpResult { inserted: 1, ..Default::default() })
            }
        }
        PageOp::Rotate { index } => {
            if !idx_ok(*index) {
                return Err("UNGUELTIGE_SEITE".into());
            }
            let mut page = doc.load_pdf_page(*index).map_err(err)?;
            let r = page.rotation().map_err(err)?;
            page.set_rotation((r + 90).rem_euclid(360)).map_err(err)?;
            Ok(OpResult::default())
        }
        PageOp::Delete { index } => {
            if !idx_ok(*index) || count == 1 {
                return Err("LETZTE_SEITE".into());
            }
            delete_pages(doc, &[*index]).map_err(err)?;
            Ok(OpResult::default())
        }
        PageOp::RotatePages { indices } => {
            let ix = page_set(indices, count)?;
            for i in ix {
                let mut page = doc.load_pdf_page(i).map_err(err)?;
                let r = page.rotation().map_err(err)?;
                page.set_rotation((r + 90).rem_euclid(360)).map_err(err)?;
            }
            Ok(OpResult::default())
        }
        PageOp::DeletePages { indices } => {
            let ix = page_set(indices, count)?;
            if ix.len() as i32 == count {
                return Err("LETZTE_SEITE".into());
            }
            delete_pages(doc, &ix).map_err(err)?;
            Ok(OpResult::default())
        }
        PageOp::Paste { at } => {
            let bytes = PAGE_CLIP.lock().map_err(|e| e.to_string())?.clone().ok_or("ZWISCHENABLAGE_LEER")?;
            if !at_ok(*at) {
                return Err("UNGUELTIGE_POSITION".into());
            }
            insert_pdf_bytes(doc, &bytes, *at).map_err(err)
        }
        PageOp::Move { from, to } => {
            if !idx_ok(*from) || !idx_ok(*to) {
                return Err("UNGUELTIGE_SEITE".into());
            }
            doc.move_page(*from as usize, *to as usize).map_err(err)?;
            Ok(OpResult::default())
        }
        PageOp::Orig { page, edits } => {
            crate::orig::edit(doc, *page, edits)?;
            Ok(OpResult::default())
        }
        PageOp::Layer1 { page, edits, paras, dx, dy, delete } => {
            if !edits.is_empty() {
                crate::orig::edit(doc, *page, edits)?;
            }
            let warning = if paras.is_empty() { None } else { crate::text::move_paras(doc, *page, paras, *dx, *dy, *delete)? };
            Ok(OpResult { warning, ..Default::default() })
        }
        PageOp::Markdown { page, source, insert, formulas } => {
            let warning = crate::notebook::render(doc, *page, source, *insert, formulas)?;
            Ok(OpResult { inserted: *insert as i32, warning, ..Default::default() })
        }
        PageOp::Outline { marks } => crate::notebook::set_outline(doc, marks).map(|_| OpResult::default()),
        PageOp::Link { from, rect, to, x, y } => crate::nav::link(doc, *from, *rect, *to, *x, *y).map(|_| OpResult::default()),
        PageOp::Space { page, y, dy } if idx_ok(*page) => crate::orig::space(doc, *page, *y, *dy).map(|_| OpResult::default()),
        PageOp::Redact { page, rect } if idx_ok(*page) => crate::orig::redact(doc, *page, *rect).map(|_| OpResult::default()),
        PageOp::Ocr => Ok(OpResult { warning: crate::ocr::ocr(doc)?, ..Default::default() }),
        PageOp::Unlink { page, n } if idx_ok(*page) => crate::nav::unlink(doc, *page, *n).map(|_| OpResult::default()),
        PageOp::Text { page, edit } => Ok(OpResult { warning: crate::text::edit(doc, *page, edit)?, ..Default::default() }),
        PageOp::Field { page, xref, value } if idx_ok(*page) => crate::form::set(doc, *page, *xref, value).map(|_| OpResult::default()),
        PageOp::NewField { page, field } if idx_ok(*page) => crate::form::create(doc, *page, field).map(|_| OpResult::default()),
        PageOp::DeleteField { page, xref } if idx_ok(*page) => crate::form::delete(doc, *page, *xref).map(|_| OpResult::default()),
        PageOp::PlaceField { page, xref, rect } if idx_ok(*page) => crate::form::place(doc, *page, *xref, *rect).map(|_| OpResult::default()),
        PageOp::Field { .. } | PageOp::NewField { .. } | PageOp::DeleteField { .. } | PageOp::PlaceField { .. } | PageOp::Unlink { .. } | PageOp::Space { .. } | PageOp::Redact { .. } => Err("UNGUELTIGE_SEITE".into()),
    }
}

/// Sortierte, eindeutige Seitenindizes; leer oder außerhalb → Fehler.
fn page_set(indices: &[i32], count: i32) -> Result<Vec<i32>, String> {
    let mut v = indices.to_vec();
    v.sort_unstable();
    v.dedup();
    if v.is_empty() || v.iter().any(|i| !(0..count).contains(i)) {
        return Err("UNGUELTIGE_SEITE".into());
    }
    Ok(v)
}

/// Löscht die Seiten `pages` (sortiert) so, dass nichts von ihnen in der Datei bleibt: MuPDF nimmt eine Seite nur
/// aus dem Seitenbaum, jeder Verweis (Link, Lesezeichen, benanntes Ziel, Formular, Strukturbaum) hielte sie am Leben.
/// Links dorthin fallen weg, Lesezeichen verlieren nur ihr Ziel, die Seitenobjekte selbst werden gelöscht.
fn delete_pages(doc: &mut PdfDocument, pages: &[i32]) -> Result<(), Error> {
    let mut gone = HashMap::new();
    let mut widgets = Vec::new();
    for &i in pages {
        let page = doc.find_page(i)?;
        gone.insert(page.as_indirect()?, i);
        if let Some(annots) = page.get_dict("Annots")? {
            for j in 0..annots.len()? as i32 {
                let Some(a) = annots.get_array(j)? else { continue };
                if a.is_indirect()? && is_name(a.get_dict("Subtype")?, b"Widget") {
                    widgets.push((i, a.as_indirect()?));
                }
            }
        }
    }
    // Verweise auflösen, solange die Seiten noch im Baum hängen (benannte Ziele)
    let hits = |doc: &PdfDocument, o: &PdfObject| -> Result<bool, Error> {
        let dest = match o.get_dict("Dest")? {
            Some(d) => Some(d),
            None => match o.get_dict("A")? {
                Some(a) if is_name(a.get_dict("S")?, b"GoTo") => a.get_dict("D")?,
                _ => None,
            },
        };
        Ok(match dest {
            Some(d) => target(doc, d, &gone)?.is_some(),
            None => false,
        })
    };
    for i in (0..doc.page_count()?).filter(|i| !pages.contains(i)) {
        let Some(mut annots) = doc.find_page(i)?.get_dict("Annots")? else { continue };
        for j in (0..annots.len()? as i32).rev() {
            let Some(a) = annots.get_array(j)? else { continue };
            if is_name(a.get_dict("Subtype")?, b"Link") && hits(doc, &a)? {
                annots.array_delete(j)?;
            }
        }
    }
    for (_, mut node) in crate::notebook::nodes(doc)? {
        if hits(doc, &node)? {
            node.dict_delete("Dest")?;
            node.dict_delete("A")?;
        }
    }
    let mut catalog = doc.catalog()?;
    if let Some(open) = catalog.get_dict("OpenAction")? {
        let dest = if open.is_array()? { Some(open) } else { open.get_dict("D")? };
        if let Some(d) = dest {
            if target(doc, d, &gone)?.is_some() {
                catalog.dict_delete("OpenAction")?;
            }
        }
    }
    strip_struct(doc, &gone)?;
    // Felder austragen, sonst hielte das Formular Widget samt Wert fest
    for (page, xref) in widgets {
        // defekte Felder (ohne Feldtyp) kennt MuPDF nicht; ihr Objekt wird unten gelöscht
        let _ = crate::form::delete(doc, page, xref);
    }
    let mut dead = HashSet::new();
    for &i in pages.iter().rev() {
        let page = doc.find_page(i)?;
        dead.insert(page.as_indirect()?);
        if let Some(annots) = page.get_dict("Annots")? {
            for j in 0..annots.len()? as i32 {
                if let Some(a) = annots.get_array(j)? {
                    if a.is_indirect()? {
                        dead.insert(a.as_indirect()?);
                    }
                }
            }
        }
        doc.delete_page(i)?;
    }
    // was eine verbliebene Seite ebenfalls benutzt, bleibt
    for i in 0..doc.page_count()? {
        let page = doc.find_page(i)?;
        dead.remove(&page.as_indirect()?);
        if let Some(annots) = page.get_dict("Annots")? {
            for j in 0..annots.len()? as i32 {
                if let Some(a) = annots.get_array(j)? {
                    if a.is_indirect()? {
                        dead.remove(&a.as_indirect()?);
                    }
                }
            }
        }
    }
    for n in dead {
        doc.delete_object(n)?;
    }
    Ok(())
}

/// Strukturbaum: Ersatz- und Alternativtexte von Elementen gelöschter Seiten entfernen.
fn strip_struct(doc: &PdfDocument, gone: &HashMap<i32, i32>) -> Result<(), Error> {
    let Some(root) = doc.catalog()?.get_dict("StructTreeRoot")? else { return Ok(()) };
    let mut stack = vec![(root, false)];
    let mut seen = HashSet::new();
    while let Some((mut o, inherited)) = stack.pop() {
        if o.is_indirect()? && !seen.insert(o.as_indirect()?) {
            continue;
        }
        if o.is_array()? {
            for j in 0..o.len()? as i32 {
                stack.extend(o.get_array(j)?.map(|k| (k, inherited)));
            }
            continue;
        }
        if !o.is_dict()? {
            continue;
        }
        let dead = match o.get_dict("Pg")? {
            Some(p) if p.is_indirect()? => gone.contains_key(&p.as_indirect()?),
            _ => inherited,
        };
        if dead {
            for k in ["ActualText", "Alt", "E", "T"] {
                o.dict_delete(k)?;
            }
        }
        stack.extend(o.get_dict("K")?.map(|k| (k, dead)));
    }
    Ok(())
}

/// Seiten-Zwischenablage (app-intern, über Dokumente/Tabs hinweg): eine PDF aus den kopierten Seiten samt eigenen Objekten.
static PAGE_CLIP: std::sync::Mutex<Option<Vec<u8>>> = std::sync::Mutex::new(None);

/// Kopiert die Seiten `pages` samt ihrer (noch nicht gespeicherten) Objekte in die Seiten-Zwischenablage.
pub fn copy_pages(doc: &PdfDocument, pages: &[i32], items: &[Item]) -> Result<(), String> {
    let count = doc.page_count().map_err(|e| e.to_string())?;
    let keep = page_set(pages, count)?;
    let mut copy = PdfDocument::from_bytes(&to_bytes(doc)?).map_err(|e| e.to_string())?;
    let own: Vec<Item> = items.iter().filter(|it| keep.contains(&it.page)).cloned().collect();
    add_items(&mut copy, &own, true)?;
    let rest: Vec<i32> = (0..count).filter(|i| !keep.contains(i)).collect();
    delete_pages(&mut copy, &rest).map_err(|e| e.to_string())?;
    *PAGE_CLIP.lock().map_err(|e| e.to_string())? = Some(write(&copy, Crypt::None)?);
    Ok(())
}

/// Fügt die Seiten der PDF `bytes` vor `at` ein (mit Annotationen; eigene Objekte kommen als `items` zurück).
/// Formularfelder werden ins Formular eingetragen, interne Links auf die eingefügten Seiten umgebogen.
fn insert_pdf_bytes(doc: &mut PdfDocument, bytes: &[u8], at: i32) -> Result<OpResult, Error> {
    let src = PdfDocument::from_bytes(bytes)?; // Wegwerf-Kopie, wird für das Grafting zurechtgeschnitten
    prune_fields(&src)?;
    relink(&src)?;
    let annots = page_annots(&src)?;
    let taken = field_names(doc)?; // vor dem Einfügen: nur die Namen des Ziels
    let opts = InsertPdfOptions { target: InsertPosition::Before(at as usize), ..Default::default() };
    let n = doc.insert_pdf(&src, opts)?.page_count as i32;
    copy_annots(doc, &src, at, &annots, taken)?;
    let items = take_own(doc, at..at + n)?;
    Ok(OpResult { inserted: n, items, warning: None })
}

fn is_name(o: Option<PdfObject>, name: &[u8]) -> bool {
    o.is_some_and(|o| o.as_name().is_ok_and(|n| n == name))
}

/// Feldgruppen auf die vorhandenen Widgets stutzen: Knöpfe auf nicht mitkopierten Seiten zögen sonst
/// ihre Seite als Waisenobjekt mit.
fn prune_fields(src: &PdfDocument) -> Result<(), Error> {
    let (mut live, mut groups) = (HashSet::new(), Vec::new());
    for i in 0..src.page_count()? {
        let Some(annots) = src.find_page(i)?.get_dict("Annots")? else { continue };
        for j in 0..annots.len()? as i32 {
            let Some(mut node) = annots.get_array(j)? else { continue };
            if !is_name(node.get_dict("Subtype")?, b"Widget") || !node.is_indirect()? {
                continue;
            }
            live.insert(node.as_indirect()?);
            while let Some(p) = node.get_dict("Parent")? {
                if !p.is_indirect()? || !live.insert(p.as_indirect()?) {
                    break;
                }
                groups.push(p.clone());
                node = p;
            }
        }
    }
    for g in groups {
        let Some(mut kids) = g.get_dict("Kids")? else { continue };
        for j in (0..kids.len()? as i32).rev() {
            if let Some(k) = kids.get_array(j)? {
                if k.is_indirect()? && !live.contains(&k.as_indirect()?) {
                    kids.array_delete(j)?;
                }
            }
        }
    }
    Ok(())
}

/// Interne Linkziele (auch benannte) durch den Seitenindex ersetzen – Seitenobjekte überleben das
/// Kopieren nicht. Ziel nicht dabei → Link bzw. Sprung-Aktion entfernen.
fn relink(src: &PdfDocument) -> Result<(), Error> {
    let mut page_of = HashMap::new();
    for i in 0..src.page_count()? {
        page_of.insert(src.find_page(i)?.as_indirect()?, i);
    }
    for i in 0..src.page_count()? {
        let Some(mut annots) = src.find_page(i)?.get_dict("Annots")? else { continue };
        for j in (0..annots.len()? as i32).rev() {
            let Some(mut a) = annots.get_array(j)? else { continue };
            let link = is_name(a.get_dict("Subtype")?, b"Link");
            let goto = match a.get_dict("A")? {
                Some(act) if is_name(act.get_dict("S")?, b"GoTo") => act.get_dict("D")?,
                _ => None,
            };
            let direct = if link { a.get_dict("Dest")? } else { None };
            let Some(dest) = direct.or(goto) else { continue };
            match target(src, dest, &page_of)? {
                Some(d) if link => {
                    a.dict_delete("A")?;
                    a.dict_put("Dest", d)?;
                }
                Some(d) => {
                    let mut act = src.new_dict()?;
                    act.dict_put("S", PdfObject::new_name("GoTo")?)?;
                    act.dict_put("D", d)?;
                    a.dict_put("A", act)?;
                }
                None if link => annots.array_delete(j)?,
                None => a.dict_delete("A")?,
            }
        }
    }
    Ok(())
}

/// Ziel als neues Array mit Seitenindex an erster Stelle; `None` = nicht auf einer der Seiten.
fn target(src: &PdfDocument, mut d: PdfObject, page_of: &HashMap<i32, i32>) -> Result<Option<PdfObject>, Error> {
    if d.is_name()? || d.is_string()? {
        let key = if d.is_name()? { String::from_utf8_lossy(&d.as_name()?).into_owned() } else { d.as_string()? };
        let found = match src.catalog()?.get_dict("Dests")? {
            Some(dests) => dests.get_dict(key.as_str())?,
            None => None,
        };
        let found = match found {
            Some(f) => Some(f),
            None => src.load_name_tree(PdfObject::new_name("Dests")?)?.get_dict(key.as_str())?,
        };
        let Some(f) = found else { return Ok(None) };
        d = f;
    }
    if d.is_dict()? {
        let Some(inner) = d.get_dict("D")? else { return Ok(None) };
        d = inner;
    }
    if !d.is_array()? {
        return Ok(None);
    }
    let Some(first) = d.get_array(0)? else { return Ok(None) };
    let Some(&page) = first.is_indirect()?.then(|| first.as_indirect()).transpose()?.and_then(|n| page_of.get(&n)) else { return Ok(None) };
    let mut out = src.new_array()?;
    out.array_push(PdfObject::new_int(page)?)?;
    for k in 1..d.len()? as i32 {
        out.array_push(match d.get_array(k)? {
            Some(x) => x,
            None => PdfObject::new_null(),
        })?;
    }
    Ok(Some(out))
}

/// `Annots` je Seite, ohne `/P`: sonst zieht das Grafting die Quellseite als Waisenobjekt mit.
fn page_annots(src: &PdfDocument) -> Result<Vec<Option<PdfObject>>, Error> {
    (0..src.page_count()?)
        .map(|i| {
            let annots = src.load_pdf_page(i)?.object().get_dict("Annots")?;
            if let Some(a) = &annots {
                for j in 0..a.len()? as i32 {
                    if let Some(mut x) = a.get_array(j)? {
                        x.dict_delete("P")?;
                    }
                }
            }
            Ok(annots)
        })
        .collect()
}

/// Namen der obersten Formularfelder im Dokument.
fn field_names(doc: &PdfDocument) -> Result<HashSet<String>, Error> {
    let mut out: HashSet<String> = crate::form::all_names(doc)?.iter().filter_map(|n| n.split('.').next().map(str::to_string)).collect();
    if let Some(fields) = doc.catalog()?.get_dict("AcroForm")?.map(|a| a.get_dict("Fields")).transpose()?.flatten() {
        for i in 0..fields.len()? as i32 {
            if let Some(t) = fields.get_array(i)?.map(|f| f.get_dict("T")).transpose()?.flatten() {
                out.insert(t.as_string()?);
            }
        }
    }
    Ok(out)
}

/// MuPDFs graft_page übernimmt keine Annotationen (nur Inhalt/Ressourcen/Boxen) → nachträglich kopieren.
/// Eine gemeinsame Graft-Map: Feldgruppen über mehrere Seiten bleiben eine Gruppe.
fn copy_annots(doc: &mut PdfDocument, src: &PdfDocument, at: i32, annots: &[Option<PdfObject>], mut taken: HashSet<String>) -> Result<(), Error> {
    let mut map = doc.new_graft_map()?;
    let (mut roots, mut seen) = (Vec::new(), HashSet::new());
    for (i, a) in annots.iter().enumerate() {
        let Some(a) = a else { continue };
        let mut page = doc.find_page(at + i as i32)?;
        let mut copy = doc.new_array()?;
        for j in 0..a.len()? as i32 {
            let Some(x) = a.get_array(j)? else { continue };
            let mut x = map.graft_object(&x)?;
            if !x.is_indirect()? {
                x = doc.add_object(&x)?;
            }
            x.dict_put("P", page.clone())?;
            // Seitenindex aus `relink` → Seitenobjekt
            let dest = match x.get_dict("Dest")? {
                Some(d) => Some(d),
                None => x.get_dict("A")?.map(|a| a.get_dict("D")).transpose()?.flatten(),
            };
            if let Some(mut d) = dest {
                if d.is_array()? {
                    if let Some(first) = d.get_array(0)? {
                        if first.is_int()? {
                            d.array_put(0, doc.find_page(at + first.as_int()?)?)?;
                        }
                    }
                }
            }
            if is_name(x.get_dict("Subtype")?, b"Widget") {
                let mut root = x.clone();
                for _ in 0..32 {
                    let Some(p) = root.get_dict("Parent")? else { break };
                    root = p;
                }
                if root.is_indirect()? && seen.insert(root.as_indirect()?) {
                    roots.push(root);
                }
            }
            copy.array_push(x)?;
        }
        page.dict_put("Annots", copy)?;
    }
    if roots.is_empty() {
        return Ok(());
    }

    let (mut form, mut fields) = crate::form::acroform(doc)?;
    let from = src.catalog()?.get_dict("AcroForm")?;
    let da = from.as_ref().map(|f| f.get_dict("DA")).transpose()?.flatten().map(|d| d.as_string()).transpose()?;
    // Schriften, die das Ziel noch nicht kennt
    if let Some(dr) = from.as_ref().map(|f| f.get_dict("DR")).transpose()?.flatten().map(|d| d.get_dict("Font")).transpose()?.flatten() {
        let mut own_dr = crate::form::entry(&mut form, "DR", doc.new_dict()?)?;
        let mut fonts = crate::form::entry(&mut own_dr, "Font", doc.new_dict()?)?;
        for i in 0..dr.dict_len()? as i32 {
            if let (Some(k), Some(v)) = (dr.get_dict_key(i)?, dr.get_dict_val(i)?) {
                let k = String::from_utf8_lossy(&k.as_name()?).into_owned();
                if fonts.get_dict(k.as_str())?.is_none() {
                    fonts.dict_put(k.as_str(), map.graft_object(&v)?)?;
                }
            }
        }
    }
    if from.as_ref().map(|f| f.get_dict("NeedAppearances")).transpose()?.flatten().is_some_and(|n| n.as_bool().unwrap_or(false)) {
        form.dict_put("NeedAppearances", PdfObject::new_bool(true))?;
    }

    // gleiche Namen wären in PDF ein und dasselbe Feld → umbenennen
    let mut incoming = HashSet::new();
    for r in &roots {
        if let Some(t) = r.get_dict("T")? {
            incoming.insert(t.as_string()?);
        }
    }
    let mut renamed: HashMap<String, String> = HashMap::new();
    for mut root in roots {
        if let Some(t) = root.get_dict("T")?.map(|t| t.as_string()).transpose()? {
            if taken.contains(&t) && !renamed.contains_key(&t) {
                let new = (2..).map(|n| format!("{t}_{n}")).find(|n| !taken.contains(n) && !incoming.contains(n)).unwrap_or_default();
                taken.insert(new.clone());
                renamed.insert(t.clone(), new);
            }
            if let Some(new) = renamed.get(&t) {
                root.dict_put("T", PdfObject::new_string(new)?)?;
            }
        }
        // bisher vom Quellformular geerbtes Standard-Aussehen mitnehmen
        if let (Some(da), None) = (&da, root.get_dict("DA")?) {
            root.dict_put("DA", PdfObject::new_string(da)?)?;
        }
        fields.array_push(root)?;
    }
    Ok(())
}

/// Annotationstypen + eigene Daten einer Seite – für Tests.
pub fn annotations(doc: &PdfDocument, index: i32) -> Result<Vec<(mupdf::pdf::PdfAnnotationType, Option<String>)>, Error> {
    let page = doc.load_pdf_page(index)?;
    page.annotations()
        .map(|a| Ok((a.r#type()?, a.object().get_dict(OWN_KEY)?.map(|d| d.as_string()).transpose()?)))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use mupdf::pdf::PdfAnnotationType as T;

    fn item(kind: Kind, points: Vec<[f32; 3]>) -> Item {
        Item { page: 0, kind, color: [1.0, 0.0, 0.0], opacity: 1.0, size: 2.0, width: 2.0, simulated: false, points, text: String::new(), image: String::new(), layer: kind.layer(), rot: 0.0, xyz: false, grid: false, planes: None, walls: None, dash: None, solid: None, fill: None, tag: None }
    }

    fn all_kinds() -> Vec<Item> {
        let two = vec![[100.0, 100.0, 0.5], [200.0, 160.0, 0.5]];
        vec![
            item(Kind::Ink, vec![[10.0, 10.0, 0.3], [50.0, 60.0, 0.6], [90.0, 20.0, 0.9]]),
            Item { opacity: 0.35, size: 12.0, width: 12.0, color: [1.0, 0.9, 0.0], ..item(Kind::Marker, vec![[20.0, 300.0, 0.5], [300.0, 300.0, 0.5]]) },
            item(Kind::Line, two.clone()),
            item(Kind::Arrow, two.clone()),
            item(Kind::Rect, two.clone()),
            item(Kind::Ellipse, two.clone()),
            item(Kind::Axes, two.clone()),
            Item { xyz: true, grid: true, ..item(Kind::Axes, vec![[100.0, 500.0, 0.5], [250.0, 650.0, 0.5]]) },
            Item { xyz: true, grid: true, planes: Some(Planes::All), ..item(Kind::Axes, vec![[100.0, 500.0, 0.5], [250.0, 650.0, 0.5]]) },
            Item { dash: Some(Dash::Dot), ..item(Kind::Rect, two.clone()) },
            Item { solid: Some(Solid::Cube), dash: Some(Dash::Dash), ..item(Kind::Solid, two.clone()) },
            Item { solid: Some(Solid::Cylinder), ..item(Kind::Solid, two.clone()) },
            Item { solid: Some(Solid::Sphere), ..item(Kind::Solid, two.clone()) },
            Item { size: 14.0, text: "Grüße €".into(), ..item(Kind::Text, vec![[300.0, 400.0, 0.5], [450.0, 430.0, 0.5]]) },
            Item { size: 14.0, text: "Frage".into(), tag: Some(Tag::Question), ..item(Kind::Text, vec![[300.0, 500.0, 0.5], [360.0, 520.0, 0.5]]) },
        ]
    }

    fn tmp(name: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!("pdf-note-unit-{name}.pdf"))
    }

    #[test]
    fn alle_objektarten_speichern_und_zuruecklesen() {
        let mut doc = PdfDocument::new();
        doc.new_page(Size::A4).unwrap();
        let items = all_kinds();
        let path = tmp("kinds");
        save(&doc, &items, &path, false, Crypt::Keep).unwrap();
        // Arbeitsdokument bleibt unverändert (gespeichert wird eine Kopie)
        assert!(annotations(&doc, 0).unwrap().is_empty());

        let back = open(&path).unwrap();
        let types: Vec<_> = annotations(&back, 0).unwrap().into_iter().map(|(t, own)| (t, own.is_some())).collect();
        assert_eq!(types, vec![
            (T::Ink, true), (T::Ink, true), (T::Line, true), (T::Line, true), (T::Square, true), (T::Circle, true),
            (T::Ink, true), (T::Ink, true), (T::Ink, true), (T::Square, true), (T::Ink, true), (T::Ink, true), (T::Ink, true), (T::FreeText, true), (T::FreeText, true),
        ]);
        let taken = take_own(&back, 0..1).unwrap();
        assert_eq!(taken, items, "Objekte gehen beim Zurücklesen nicht verloren");
        assert!(annotations(&back, 0).unwrap().is_empty(), "eigene Annotationen herausgenommen");
        assert!(!render_png(&back, 0, 0.5).unwrap().is_empty());
        // Textfelder nutzen Helvetica (Base-14) → keine eingebettete Schrift, Subsetting unnötig
        let raw = std::fs::read(&path).unwrap();
        assert!(!raw.windows(8).any(|w| w == b"FontFile"), "Schrift eingebettet");
        let _ = std::fs::remove_file(path);
    }

    /// Form mit Füllung: `/IC` + `/CA` bleiben erhalten, Aussehen enthält einen Füllbefehl (sonst zeigt Edge nur den Rahmen).
    #[test]
    fn form_fuellung_und_deckkraft() {
        let mut doc = PdfDocument::new();
        doc.new_page(Size::A4).unwrap();
        let two = vec![[100.0, 100.0, 0.5], [200.0, 160.0, 0.5]];
        let mine = vec![
            Item { fill: Some([0.0, 1.0, 0.0]), opacity: 0.5, ..item(Kind::Rect, two.clone()) },
            Item { fill: Some([1.0, 1.0, 0.0]), opacity: 0.5, ..item(Kind::Ellipse, two.clone()) },
            item(Kind::Rect, two),
        ];
        let path = tmp("fill");
        save(&doc, &mine, &path, false, Crypt::Keep).unwrap();
        let back = open(&path).unwrap();
        let page = back.load_pdf_page(0).unwrap();
        let aps: Vec<String> = page.annotations().map(|a| {
            let n = a.object().get_dict("AP").unwrap().unwrap().get_dict("N").unwrap().unwrap();
            String::from_utf8_lossy(&n.read_stream().unwrap()).into_owned()
        }).collect();
        let fills = |s: &str| s.lines().any(|l| matches!(l.trim(), "f" | "B" | "f*" | "B*" | "b" | "b*"));
        assert!(fills(&aps[0]) && fills(&aps[1]), "Füllbefehl fehlt: {aps:?}");
        assert!(!fills(&aps[2]), "ungefüllte Form darf nicht füllen: {:?}", aps[2]);
        let ic = |i: usize| page.annotations().nth(i).unwrap().object().get_dict("IC").unwrap().is_some();
        assert!(ic(0) && !ic(2));
        drop(page);
        assert_eq!(take_own(&back, 0..1).unwrap(), mine);
        let _ = std::fs::remove_file(path);
    }

    /// Strichart: Rechteck mit `/D` + Muster im Aussehen; Körper: verdeckte Kanten gestrichelt, sichtbare durchgezogen.
    #[test]
    fn strichart_und_koerper_aussehen() {
        let mut doc = PdfDocument::new();
        doc.new_page(Size::A4).unwrap();
        let two = vec![[100.0, 100.0, 0.5], [200.0, 160.0, 0.5]];
        let mine = vec![Item { dash: Some(Dash::Dash), ..item(Kind::Rect, two.clone()) }, item(Kind::Solid, two)];
        let path = tmp("dash");
        save(&doc, &mine, &path, false, Crypt::Keep).unwrap();
        let back = open(&path).unwrap();
        let page = back.load_pdf_page(0).unwrap();
        let aps: Vec<String> = page.annotations().map(|a| {
            let n = a.object().get_dict("AP").unwrap().unwrap().get_dict("N").unwrap().unwrap();
            String::from_utf8_lossy(&n.read_stream().unwrap()).into_owned()
        }).collect();
        assert!(aps[0].contains("[6 4]0 d"), "Muster fehlt: {}", aps[0]);
        assert!(aps[1].contains("1 J [] 0 d") && aps[1].contains("0 J [6 4] 0 d"), "{}", aps[1]);
        drop(page);
        assert_eq!(take_own(&back, 0..1).unwrap(), mine);
        let _ = std::fs::remove_file(path);
    }

    /// /PDFNote bis v1.2: `grid: true` ohne `planes` = y-z-Rückwand; neue Felder fehlen → Standard.
    #[test]
    fn altes_gitter_json_lesbar() {
        let it: Item = serde_json::from_str(r#"{"page":0,"kind":"axes","color":[0,0,0],"opacity":1,"size":2,"width":2,"points":[[100,500,0.5],[250,650,0.5]],"xyz":true,"grid":true}"#).unwrap();
        assert_eq!((it.planes, it.dash, it.solid), (None, None, None));
        let yz = axes_lines(&it).1;
        assert!(!yz.is_empty() && yz.iter().flatten().all(|p| p[0] >= 100.0 + 45.0 - 0.01), "nur Rückwand rechts vom Ursprung");
        let all = axes_lines(&Item { planes: Some(Planes::All), ..it.clone() }).1;
        let xz = axes_lines(&Item { planes: Some(Planes::Xz), ..it.clone() }).1;
        assert!(all.len() > xz.len() && xz.len() > 0 && all.len() > yz.len());
        // neue Wände: alt `xz` = linke Wand, alt `all` = alle drei
        let w = |v: Vec<Wall>| axes_lines(&Item { walls: Some(v), ..it.clone() }).1;
        assert_eq!(w(vec![Wall::Yz]), xz);
        assert_eq!(w(vec![Wall::Xy]), yz);
        assert_eq!(w(vec![Wall::Xy, Wall::Xz, Wall::Yz]), all);
        let floor = w(vec![Wall::Xz]);
        assert!(!floor.is_empty() && floor.iter().flatten().all(|p| p[1] >= 650.0 - 45.0 - 0.01), "Boden unter der x-Achse");
        assert!(w(vec![]).is_empty());
    }

    /// 3×2-PNG mit Teiltransparenz.
    fn test_png() -> (Vec<u8>, Vec<u8>) {
        let mut pix = mupdf::Pixmap::new_with_w_h(&Colorspace::device_rgb(), 3, 2, true).unwrap();
        let px: [[u8; 4]; 6] = [[255, 0, 0, 255], [0, 255, 0, 128], [0, 0, 255, 0], [10, 20, 30, 255], [200, 100, 50, 255], [255, 255, 255, 64]];
        let stride = pix.stride() as usize;
        for (i, p) in px.iter().enumerate() {
            let d = (i / 3) * stride + (i % 3) * 4;
            for c in 0..3 {
                pix.samples_mut()[d + c] = (p[c] as u16 * p[3] as u16 / 255) as u8;
            }
            pix.samples_mut()[d + 3] = p[3];
        }
        let mut out = Vec::new();
        pix.write_to(&mut out, ImageFormat::PNG).unwrap();
        let back = Image::from_bytes(&out).unwrap().to_pixmap().unwrap();
        (out, back.samples().to_vec())
    }

    #[test]
    fn bild_als_stamp_zurueck() {
        use base64::Engine;
        let b64 = base64::engine::general_purpose::STANDARD;
        let (png, want) = test_png();
        assert_eq!(image_b64(&png).unwrap(), b64.encode(&png));
        assert!(image_b64(b"GIF89a").is_err());
        assert!(image_b64(&png[..20]).is_err(), "abgeschnittenes PNG");
        let mut doc = PdfDocument::new();
        doc.new_page(Size::A4).unwrap();
        let img = Item { image: b64.encode(&png), ..item(Kind::Image, vec![[50.0, 50.0, 0.5], [350.0, 250.0, 0.5]]) };
        let path = tmp("stamp");
        save(&doc, std::slice::from_ref(&img), &path, false, Crypt::Keep).unwrap();
        let back = open(&path).unwrap();
        let ann = annotations(&back, 0).unwrap();
        assert_eq!(ann.len(), 1);
        assert_eq!(ann[0].0, T::Stamp);
        assert!(!ann[0].1.as_ref().unwrap().contains("\"image\":"), "Bild nicht doppelt in den Daten");
        // gerendert: Mitte des Stamps nicht weiß
        let pix = back.load_page(0).unwrap()
            .to_pixmap(&Matrix::IDENTITY, &Colorspace::device_rgb(), false, true).unwrap();
        let (x, y) = (50 + 50, 50 + 50); // linke obere Kachel (rot)
        let p = pix.pixel(x, y).unwrap();
        assert_eq!(&p.components()[..3], &[255, 0, 0], "Bild nicht gerendert");

        let taken = take_own(&back, 0..1).unwrap();
        assert_eq!(taken.len(), 1);
        let got = Image::from_bytes(&b64.decode(&taken[0].image).unwrap()).unwrap().to_pixmap().unwrap();
        assert_eq!(got.samples(), &want[..], "Pixel inkl. Alpha");
        assert_eq!(Item { image: String::new(), ..taken[0].clone() }, Item { image: String::new(), ..img });
        // Zuschnitt: rechte zwei Spalten der unteren Zeile → Pixel inkl. Alpha übernommen
        let cut = Image::from_bytes(&b64.decode(crop_b64(&b64.encode(&png), [0.34, 0.5, 1.0, 1.0]).unwrap()).unwrap()).unwrap().to_pixmap().unwrap();
        assert_eq!((cut.width(), cut.height()), (2, 1));
        assert_eq!(cut.samples(), &want[16..24], "Zuschnitt-Pixel");
        assert!(crop_b64(&b64.encode(&png), [0.5, 0.0, 0.5, 1.0]).is_err(), "leerer Zuschnitt");
        assert!(crop_b64(&b64.encode(&png), [f32::NAN, 0.0, 1.0, 1.0]).is_err());
        // Rand rundet auf volle Breite → trotzdem 1 px, kein Panic
        assert!(crop_b64(&b64.encode(&png), [0.9, 0.9, 1.0, 1.0]).is_ok());
        // Bild ohne Daten / Daten ohne Bild abgelehnt
        assert!(add_items(&mut doc, &[item(Kind::Image, vec![[1.0, 1.0, 0.5], [2.0, 2.0, 0.5]])], true).is_err());
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn scan_seiten() {
        let mut doc = PdfDocument::new();
        doc.new_page(Size::A4).unwrap();
        let png = tmp("scan-img").with_extension("png");
        std::fs::write(&png, test_png().0).unwrap();
        page_op(&mut doc, &PageOp::InsertFile { at: 1, path: png.clone() }).unwrap();
        save(&doc, &all_kinds()[6..], &png.with_extension("pdf"), true, Crypt::Keep).unwrap();
        let text = open(&png.with_extension("pdf")).unwrap();
        assert!(!is_scan(&doc, 0).unwrap(), "leere Seite");
        assert!(is_scan(&doc, 1).unwrap(), "Bildseite");
        assert!(!is_scan(&text, 0).unwrap(), "Textseite");
        let _ = std::fs::remove_file(png.with_extension("pdf"));
        let _ = std::fs::remove_file(png);
    }

    #[test]
    fn marker_multipliziert() {
        let mut doc = PdfDocument::new();
        doc.new_page(Size::A4).unwrap();
        add_items(&mut doc, &all_kinds()[1..2], true).unwrap();
        let page = doc.load_pdf_page(0).unwrap();
        let a = page.annotations().next().unwrap();
        let gs = a.object().get_dict("AP").unwrap().unwrap().get_dict("N").unwrap().unwrap()
            .get_dict("Resources").unwrap().unwrap().get_dict("ExtGState").unwrap().unwrap();
        let g = gs.get_dict_val(0).unwrap().unwrap();
        assert_eq!(g.get_dict("BM").unwrap().unwrap().as_name().unwrap(), b"Multiply");
    }

    #[test]
    fn highlight_und_gedrehtes_bild() {
        use base64::Engine;
        let mut doc = PdfDocument::new();
        doc.new_page(Size::A4).unwrap();
        let hl = Item { opacity: 0.35, color: [1.0, 0.9, 0.0], ..item(Kind::Highlight, vec![[10.0, 10.0, 0.5], [90.0, 22.0, 0.5], [10.0, 24.0, 0.5], [60.0, 36.0, 0.5]]) };
        let png = test_png().0;
        // 300×200, 90° im Uhrzeigersinn um (200, 150): linke obere Kachel (rot) landet rechts oben
        let img = Item { rot: 90.0, image: base64::engine::general_purpose::STANDARD.encode(&png), ..item(Kind::Image, vec![[50.0, 50.0, 0.5], [350.0, 250.0, 0.5]]) };
        let path = tmp("hl-rot");
        save(&doc, &[hl.clone(), img], &path, false, Crypt::Keep).unwrap();
        let back = open(&path).unwrap();
        let page = back.load_pdf_page(0).unwrap();
        let a = page.annotations().next().unwrap();
        assert_eq!(a.r#type().unwrap(), T::Highlight);
        assert_eq!(a.quad_points().unwrap().len(), 2, "ein Quad je Zeile");
        let pix = back.load_page(0).unwrap().to_pixmap(&Matrix::IDENTITY, &Colorspace::device_rgb(), false, true).unwrap();
        assert_eq!(&pix.pixel(250, 60).unwrap().components()[..3], &[255, 0, 0], "Bild gedreht");
        let taken = take_own(&back, 0..1).unwrap();
        assert_eq!(taken[0], hl);
        assert_eq!(taken[1].rot, 90.0);
        // ungerade Punktzahl ist kein Highlight
        assert!(add_items(&mut doc, &[item(Kind::Highlight, vec![[1.0, 1.0, 0.5], [2.0, 2.0, 0.5], [3.0, 3.0, 0.5]])], true).is_err());
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn seite_drehen_text_und_bild_liegen_gleich() {
        use base64::Engine;
        let mut doc = PdfDocument::new();
        doc.new_page(Size { width: 200.0, height: 300.0 }).unwrap();
        let text = Item { text: "Hallo Welt\nzwei".into(), size: 18.0, ..item(Kind::Text, vec![[20.0, 30.0, 0.5], [150.0, 90.0, 0.5]]) };
        let image = base64::engine::general_purpose::STANDARD.encode(test_png().0);
        let img = Item { image, ..item(Kind::Image, vec![[30.0, 150.0, 0.5], [120.0, 210.0, 0.5]]) };
        let shot = |items: &[Item], doc: &PdfDocument, name: &str| {
            let path = tmp(name);
            save(doc, items, &path, false, Crypt::Keep).unwrap();
            let back = open(&path).unwrap();
            let pix = back.load_page(0).unwrap().to_pixmap(&Matrix::IDENTITY, &Colorspace::device_rgb(), false, true).unwrap();
            let taken = take_own(&back, 0..1).unwrap();
            let _ = std::fs::remove_file(path);
            (pix, taken)
        };
        let items = [text, img];
        let (a, _) = shot(&items, &doc, "drehen-a");
        page_op(&mut doc, &PageOp::Rotate { index: 0 }).unwrap();
        // wie `afterRotate` im Frontend: Mitte wandert mit der Seite (Höhe vorher 300), rot + 90
        let turned: Vec<Item> = items.iter().map(|it| {
            let [p, q] = [it.points[0], it.points[1]];
            let (cx, cy) = ((p[0] + q[0]) / 2.0, (p[1] + q[1]) / 2.0);
            let (dx, dy) = (300.0 - cy - cx, cx - cy);
            Item { rot: 90.0, points: vec![[p[0] + dx, p[1] + dy, 0.5], [q[0] + dx, q[1] + dy, 0.5]], ..it.clone() }
        }).collect();
        let (b, taken) = shot(&turned, &doc, "drehen-b");
        assert!(taken.iter().all(|i| i.rot == 90.0) && taken.len() == 2, "wieder bearbeitbar");
        assert_eq!((b.width(), b.height()), (a.height(), a.width()));
        let (mut dark, mut differs) = (0, 0);
        for y in 0..a.height() {
            for x in 0..a.width() {
                let p = a.pixel(x as i32, y as i32).unwrap().components()[0];
                let q = b.pixel((a.height() - 1 - y) as i32, x as i32).unwrap().components()[0];
                dark += (p < 128) as i32;
                differs += (p.abs_diff(q) > 128) as i32;
            }
        }
        assert!(dark > 500 && differs < dark / 10, "Lage zum Seiteninhalt: {differs} von {dark}");
    }

    #[test]
    fn fremde_annotationen_bleiben() {
        let mut doc = PdfDocument::new();
        doc.new_page(Size::A4).unwrap();
        let mut page = doc.load_pdf_page(0).unwrap();
        page.add_ink_annotation([[Point::new(1.0, 1.0), Point::new(5.0, 5.0)]]).unwrap();
        page.update().unwrap();
        add_items(&mut doc, &all_kinds()[..1], true).unwrap();
        // kaputte eigene Daten → bleibt als fremde Annotation stehen
        let mut page = doc.load_pdf_page(0).unwrap();
        let bad = page.add_rect_annotation(Rect::new(1.0, 1.0, 9.0, 9.0)).unwrap();
        bad.object().dict_put(OWN_KEY, PdfObject::new_string("{kaputt").unwrap()).unwrap();
        page.update().unwrap();
        assert_eq!(take_own(&doc, 0..1).unwrap().len(), 1);
        assert_eq!(annotations(&doc, 0).unwrap().len(), 2);
    }

    #[test]
    fn ungueltige_objekte_abgelehnt() {
        let mut doc = PdfDocument::new();
        doc.new_page(Size::A4).unwrap();
        let ok = item(Kind::Ink, vec![[1.0, 1.0, 0.5]]);
        assert!(add_items(&mut doc, &[Item { page: 5, ..ok.clone() }], true).is_err());
        assert!(add_items(&mut doc, &[Item { points: vec![[f32::NAN, 0.0, 0.5]], ..ok.clone() }], true).is_err());
        assert!(add_items(&mut doc, &[item(Kind::Rect, vec![[1.0, 1.0, 0.5]])], true).is_err());
        assert!(add_items(&mut doc, &[ok], true).is_ok());
    }

    #[test]
    fn flach_speichern_brennt_ein() {
        let mut doc = PdfDocument::new();
        doc.new_page(Size::A4).unwrap();
        let path = tmp("flat");
        save(&doc, &all_kinds(), &path, true, Crypt::Keep).unwrap();
        let back = open(&path).unwrap();
        assert!(annotations(&back, 0).unwrap().is_empty(), "keine Annotationen mehr");
        // Inhalt jetzt im Seiteninhalt: Text des Textfelds ist Seitentext
        assert!(page_texts(&back).unwrap()[0].contains("Grüße"));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn ebenen_als_ocgs() {
        let mut doc = PdfDocument::new();
        doc.new_page(Size::A4).unwrap();
        let mut items = all_kinds();
        items[2].layer = 3; // Linie manuell in Ebene 3
        let path = tmp("ocg");
        save(&doc, &items, &path, false, Crypt::Keep).unwrap();
        // zweimal speichern → keine doppelten OCGs
        let back = open(&path).unwrap();
        let taken = take_own(&back, 0..1).unwrap();
        assert_eq!(taken, items, "Ebene bleibt erhalten");
        save(&back, &taken, &path, false, Crypt::Keep).unwrap();
        let again = open(&path).unwrap();
        assert_eq!(layer_names(&again).unwrap(), LAYER_NAMES.to_vec());
        let want: Vec<_> = items.iter().map(|it| Some(LAYER_NAMES[(it.layer() - 2) as usize].to_string())).collect();
        assert_eq!(annotation_layers(&again, 0).unwrap(), want);
        // nur Ebene 3 benutzt → nur „Notizen“
        save(&doc, &items[..1], &path, false, Crypt::Keep).unwrap();
        assert_eq!(layer_names(&open(&path).unwrap()).unwrap(), vec![LAYER_NAMES[1]]);
        // Einbrennen → keine Ebenen
        let flat = tmp("ocg-flat");
        save(&again, &taken, &flat, true, Crypt::Keep).unwrap();
        assert!(layer_names(&open(&flat).unwrap()).unwrap().is_empty());
        let _ = std::fs::remove_file(path);
        let _ = std::fs::remove_file(flat);
    }

    #[test]
    fn ebene_fehlt_nach_objektart() {
        let old: Item = serde_json::from_str(r#"{"page":0,"kind":"rect","color":[0,0,0],"opacity":1,"size":1,"width":1,"points":[]}"#).unwrap();
        assert_eq!((old.layer, old.layer()), (0, 2));
        assert_eq!(Item { kind: Kind::Marker, ..old.clone() }.layer(), 3);
        assert_eq!(Item { layer: 3, ..old }.layer(), 3);
    }

    #[test]
    fn seitenoperationen() {
        let mut doc = PdfDocument::new();
        doc.new_page(Size::A4).unwrap();
        let blank = |at| PageOp::Blank { at, width: 300.0, height: 200.0, template: None };
        assert_eq!(page_op(&mut doc, &blank(1)).unwrap().inserted, 1);
        assert_eq!(page_sizes(&doc).unwrap(), vec![[595.0, 842.0], [300.0, 200.0]]);
        page_op(&mut doc, &PageOp::Move { from: 1, to: 0 }).unwrap();
        assert_eq!(page_sizes(&doc).unwrap()[0], [300.0, 200.0]);
        page_op(&mut doc, &PageOp::Rotate { index: 0 }).unwrap();
        assert_eq!(page_sizes(&doc).unwrap()[0], [200.0, 300.0]);
        page_op(&mut doc, &PageOp::Delete { index: 0 }).unwrap();
        assert_eq!(page_sizes(&doc).unwrap(), vec![[595.0, 842.0]]);
        assert!(page_op(&mut doc, &PageOp::Delete { index: 0 }).is_err(), "letzte Seite bleibt");
        assert!(page_op(&mut doc, &blank(5)).is_err());
        assert!(page_op(&mut doc, &PageOp::Blank { at: 0, width: f32::NAN, height: 1.0, template: None }).is_err());

        // PDF mit eigenen Objekten einfügen → Objekte kommen als Items zurück, Seiten sauber
        let mut other = PdfDocument::new();
        other.new_page(Size::A4).unwrap();
        other.new_page(Size::A4).unwrap();
        let mut p0 = other.load_pdf_page(0).unwrap();
        p0.add_rect_annotation(Rect::new(1.0, 1.0, 9.0, 9.0)).unwrap();
        p0.update().unwrap();
        let src = tmp("insert-src");
        save(&other, &[Item { page: 1, ..all_kinds()[0].clone() }], &src, false, Crypt::Keep).unwrap();
        let r = page_op(&mut doc, &PageOp::InsertFile { at: 0, path: src.clone() }).unwrap();
        assert_eq!(r.inserted, 2);
        assert_eq!(r.items.len(), 1);
        assert_eq!(r.items[0].page, 1);
        assert_eq!(doc.page_count().unwrap(), 3);
        assert!(annotations(&doc, 1).unwrap().is_empty());
        assert_eq!(annotations(&doc, 0).unwrap(), vec![(T::Square, None)], "fremde Annotation mitkopiert");

        // Bild als Seite: PNG aus gerenderter Seite
        let png = tmp("insert-img").with_extension("png");
        std::fs::write(&png, render_png(&doc, 2, 0.2).unwrap()).unwrap();
        page_op(&mut doc, &PageOp::InsertFile { at: 3, path: png.clone() }).unwrap();
        let [w, h] = page_sizes(&doc).unwrap()[3];
        assert!((h - 842.0).abs() < 0.5 && (w / h - 595.0 / 842.0).abs() < 0.02, "{w}x{h}");

        // alles zusammen speichern und neu öffnen
        let out = tmp("ops-out");
        save(&doc, &[], &out, false, Crypt::Keep).unwrap();
        assert_eq!(open(&out).unwrap().page_count().unwrap(), 4);
        for p in [src, png, out] {
            let _ = std::fs::remove_file(p);
        }
    }

    #[test]
    fn gesperrte_pdf_einfuegen_meldet_fehler_und_aendert_nichts() {
        let mut other = PdfDocument::new();
        other.new_page(Size::A4).unwrap();
        let src = tmp("insert-locked");
        save_atomic(&other, &src, Crypt::Aes256("geheim")).unwrap();
        let mut doc = PdfDocument::new();
        doc.new_page(Size::A4).unwrap();
        let e = page_op(&mut doc, &PageOp::InsertFile { at: 1, path: src.clone() }).unwrap_err();
        assert_eq!(e, NEED_PASSWORD);
        assert_eq!(doc.page_count().unwrap(), 1);
        let _ = std::fs::remove_file(src);
    }

    #[test]
    fn einbrennen_nimmt_formularfelder_mit_und_behaelt_das_aussehen() {
        let mut doc = PdfDocument::new();
        doc.new_page(Size::new(200.0, 200.0)).unwrap();
        for (kind, name, rect) in [("text", "T", [20.0, 20.0, 150.0, 50.0]), ("check", "H", [20.0, 80.0, 40.0, 100.0])] {
            let f = crate::form::NewField { kind: kind.into(), name: name.into(), rect, options: vec![] };
            crate::form::create(&mut doc, 0, &f).unwrap();
        }
        for f in crate::form::fields(&doc, 0).unwrap() {
            let v = if f.kind == "check" { f.on.clone() } else { "Ausgefüllt".into() };
            crate::form::set(&mut doc, 0, f.xref, &v).unwrap();
        }
        let (open_path, flat_path) = (tmp("bake-open"), tmp("bake-flat"));
        save(&doc, &[], &open_path, false, Crypt::Keep).unwrap();
        save(&doc, &[], &flat_path, true, Crypt::Keep).unwrap();
        let (a, b) = (open(&open_path).unwrap(), open(&flat_path).unwrap());
        assert!(crate::form::fields(&b, 0).unwrap().is_empty());
        assert!(b.catalog().unwrap().get_dict("AcroForm").unwrap().is_none());
        assert!(render_png(&a, 0, 1.0).unwrap() == render_png(&b, 0, 1.0).unwrap(), "Aussehen verändert");
        let _ = (std::fs::remove_file(open_path), std::fs::remove_file(flat_path));
    }

    #[test]
    fn riesige_seiten_und_bilder_bleiben_begrenzt() {
        let mut doc = PdfDocument::new();
        doc.new_page(Size::new(5000.0, 5000.0)).unwrap();
        doc.new_page(Size::new(100.0, 1_000_000.0)).unwrap();
        for i in 0..2 {
            let png = render_png(&doc, i, 2.0).unwrap();
            let dim = |at: usize| u32::from_be_bytes(png[at..at + 4].try_into().unwrap()) as u64;
            assert!(dim(16) * dim(20) <= 51_000_000, "{}x{}", dim(16), dim(20));
        }
        // nur der PNG-Kopf: 20 000 × 20 000 Pixel
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
        png.extend(20_000u32.to_be_bytes());
        png.extend(20_000u32.to_be_bytes());
        png.extend(b"\x08\x02\0\0\0\0\0\0\0\0\0\0\0IDAT\0\0\0\0\0\0\0\0IEND\0\0\0\0");
        assert_eq!(image_b64(&png).unwrap_err(), "BILD_ZU_GROSS");
    }

    #[test]
    fn extern_geaenderte_objekte_bleiben_stehen() {
        let path = tmp("fingerprint");
        let mut base = PdfDocument::new();
        base.new_page(Size::A4).unwrap();
        let all = all_kinds();
        save(&base, &all, &path, false, Crypt::Keep).unwrap();
        let doc = open(&path).unwrap();
        let page = doc.load_pdf_page(0).unwrap();
        // anderes Programm: erstes Objekt verschoben, Textfeld umgeschrieben
        let mut moved = page.annotations().next().unwrap().object();
        let mut rect = doc.new_array().unwrap();
        for v in [400.0, 400.0, 480.0, 450.0] {
            rect.array_push(PdfObject::new_real(v).unwrap()).unwrap();
        }
        moved.dict_put("Rect", rect).unwrap();
        for a in page.annotations() {
            let mut o = a.object();
            if o.get_dict("Contents").unwrap().is_some_and(|c| c.as_string().unwrap() == "Frage") {
                o.dict_put("Contents", PdfObject::new_string("Antwort").unwrap()).unwrap();
            }
        }
        drop(page);
        let taken = take_own(&doc, 0..1).unwrap();
        assert_eq!(taken.len(), all.len() - 2);
        save(&doc, &taken, &path, false, Crypt::Keep).unwrap();
        let back = open(&path).unwrap();
        assert_eq!(annotations(&back, 0).unwrap().len(), all.len());
        let objects: Vec<_> = back.load_pdf_page(0).unwrap().annotations().map(|a| a.object()).collect();
        assert!(objects.iter().any(|o| {
            let r = o.get_dict("Rect").unwrap().unwrap();
            (r.get_array(0).unwrap().unwrap().as_float().unwrap() - 400.0).abs() < 0.1
        }));
        assert!(objects.iter().any(|o| o.get_dict("Contents").unwrap().is_some_and(|c| c.as_string().unwrap() == "Antwort")));
        // ohne Fingerabdruck (alte Dateien): wie bisher übernehmen
        for mut o in objects {
            o.dict_delete(FP_KEY).unwrap();
        }
        assert_eq!(take_own(&back, 0..1).unwrap().len(), all.len());
        let _ = std::fs::remove_file(path);
    }

    /// Zwei Seiten: Link 1→2 (direkt und als benanntes Ziel), Textfeld "Name" und Radiogruppe über beide Seiten.
    fn form_src() -> PdfDocument {
        let pdf = "%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R /Dests << /zwei [4 0 R /Fit] >> /AcroForm << /Fields [7 0 R 8 0 R] /DA (/Helv 0 Tf 0 g) >> >> endobj\n\
             2 0 obj << /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >> endobj\n\
             3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [5 0 R 6 0 R 7 0 R 9 0 R] >> endobj\n\
             4 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [10 0 R] >> endobj\n\
             5 0 obj << /Type /Annot /Subtype /Link /Rect [10 10 50 30] /Dest [4 0 R /XYZ 0 200 0] >> endobj\n\
             6 0 obj << /Type /Annot /Subtype /Link /Rect [60 10 90 30] /A << /S /GoTo /D /zwei >> >> endobj\n\
             7 0 obj << /Type /Annot /Subtype /Widget /FT /Tx /T (Name) /Rect [10 100 100 120] >> endobj\n\
             8 0 obj << /FT /Btn /Ff 49152 /T (Wahl) /V /Off /Kids [9 0 R 10 0 R] >> endobj\n\
             9 0 obj << /Type /Annot /Subtype /Widget /Parent 8 0 R /Rect [10 170 20 180] >> endobj\n\
             10 0 obj << /Type /Annot /Subtype /Widget /Parent 8 0 R /Rect [30 170 40 180] >> endobj\n\
             trailer << /Root 1 0 R >>\n%%EOF\n";
        PdfDocument::from_bytes(pdf.as_bytes()).unwrap()
    }

    fn root_fields(doc: &PdfDocument) -> Vec<(String, usize)> {
        let fields = doc.catalog().unwrap().get_dict("AcroForm").unwrap().unwrap().get_dict("Fields").unwrap().unwrap();
        (0..fields.len().unwrap() as i32)
            .map(|i| {
                let f = fields.get_array(i).unwrap().unwrap();
                let kids = f.get_dict("Kids").unwrap().map_or(0, |k| k.len().unwrap());
                (f.get_dict("T").unwrap().unwrap().as_string().unwrap(), kids)
            })
            .collect()
    }

    #[test]
    fn eingefuegte_seiten_behalten_felder_und_links() {
        let path = tmp("insert-form");
        save_atomic(&form_src(), &path, Crypt::Keep).unwrap();
        let mut doc = PdfDocument::new();
        doc.new_page(Size::A4).unwrap();
        page_op(&mut doc, &PageOp::InsertFile { at: 1, path: path.clone() }).unwrap();
        page_op(&mut doc, &PageOp::InsertFile { at: 3, path: path.clone() }).unwrap();
        let doc = PdfDocument::from_bytes(&to_bytes(&doc).unwrap()).unwrap();
        let mut names = root_fields(&doc);
        names.sort();
        let want = [("Name", 0), ("Name_2", 0), ("Wahl", 2), ("Wahl_2", 2)].map(|(n, k)| (n.to_string(), k));
        assert_eq!(names, want);
        for (from, to) in [(1, 2), (3, 4)] {
            let l = crate::nav::links(&doc, from).unwrap();
            assert_eq!(l.iter().map(|l| l.page).collect::<Vec<_>>(), [to, to]);
        }
        let _ = std::fs::remove_file(path);
    }

    /// Alles, was die gespeicherte Datei lesbar enthält (Streams entpackt).
    fn entpackt(bytes: &[u8]) -> String {
        let doc = PdfDocument::from_bytes(bytes).unwrap();
        let mut o = mupdf::pdf::PdfWriteOptions::default();
        o.set_decompress(true);
        let mut out = Vec::new();
        doc.write_to_with_options(&mut out, o).unwrap();
        String::from_utf8_lossy(&out).into_owned()
    }

    /// Seite 2 wird von Links, benanntem Ziel, Lesezeichen, Öffnen-Aktion, Feld und Strukturbaum erreicht.
    fn verwiesen() -> PdfDocument {
        let pdf = "%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R /Dests << /ziel [4 0 R /Fit] >> /OpenAction [4 0 R /Fit] /Outlines 11 0 R /StructTreeRoot 14 0 R /AcroForm << /Fields [8 0 R] >> >> endobj\n\
             2 0 obj << /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >> endobj\n\
             3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [5 0 R 6 0 R] >> endobj\n\
             4 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 7 0 R /Annots [8 0 R] >> endobj\n\
             5 0 obj << /Type /Annot /Subtype /Link /Rect [10 10 50 30] /Dest [4 0 R /XYZ 0 200 0] >> endobj\n\
             6 0 obj << /Type /Annot /Subtype /Link /Rect [60 10 90 30] /A << /S /GoTo /D /ziel >> >> endobj\n\
             7 0 obj << /Length 40 >> stream\nBT /F 12 Tf 9 9 Td (GEHEIMSEITE) Tj ET\nendstream endobj\n\
             8 0 obj << /Type /Annot /Subtype /Widget /FT /Tx /T (Name) /V (GEHEIMWERT) /Rect [10 100 100 120] >> endobj\n\
             11 0 obj << /Type /Outlines /First 12 0 R /Last 12 0 R /Count 2 >> endobj\n\
             12 0 obj << /Title (Kapitel) /Parent 11 0 R /Dest [4 0 R /XYZ 0 100 0] /First 13 0 R /Last 13 0 R /Count 1 >> endobj\n\
             13 0 obj << /Title (Unterpunkt) /Parent 12 0 R /A << /S /GoTo /D /ziel >> >> endobj\n\
             14 0 obj << /Type /StructTreeRoot /K 15 0 R >> endobj\n\
             15 0 obj << /Type /StructElem /S /P /P 14 0 R /Pg 4 0 R /K 0 /ActualText (GEHEIMALT) >> endobj\n\
             trailer << /Root 1 0 R >>\n%%EOF\n";
        PdfDocument::from_bytes(pdf.as_bytes()).unwrap()
    }

    #[test]
    fn geloeschte_seite_bleibt_nicht_in_der_datei() {
        let mut doc = verwiesen();
        assert!(entpackt(&to_bytes(&doc).unwrap()).contains("GEHEIMSEITE"));
        page_op(&mut doc, &PageOp::Delete { index: 1 }).unwrap();
        let bytes = to_bytes(&doc).unwrap();
        let text = entpackt(&bytes);
        assert!(!text.contains("GEHEIM"), "{text}");
        assert!(text.contains("Kapitel") && text.contains("Unterpunkt"), "Lesezeichen bleiben");
        let back = PdfDocument::from_bytes(&bytes).unwrap();
        assert!(crate::nav::links(&back, 0).unwrap().is_empty());

        // Seitenkopie (Zwischenablage) und Mehrfachlöschen gehen denselben Weg
        let _clip = CLIP_TEST.lock().unwrap_or_else(|e| e.into_inner());
        copy_pages(&verwiesen(), &[0], &[]).unwrap();
        let clip = PAGE_CLIP.lock().unwrap().clone().unwrap();
        assert!(!entpackt(&clip).contains("GEHEIM"));
        let mut doc = verwiesen();
        page_op(&mut doc, &PageOp::DeletePages { indices: vec![1] }).unwrap();
        assert!(!entpackt(&to_bytes(&doc).unwrap()).contains("GEHEIM"));
    }

    /// 2×1 Pixel CMYK-JPEG mit Farbprofil-Feld, wie es Kameras und Druckvorlagen liefern.
    const CMYK_JPEG: &str = "/9j/7gAOQWRvYmUAZAAAAAAC/9sAQwADAgIDAgIDAwMDBAMDBAUIBQUEBAUKBwcGCAwKDAwLCgsLDQ4SEA0OEQ4LCxAWEBETFBUVFQwPFxgWFBgSFBUU/9sAQwEDBAQFBAUJBQUJFA0LDRQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQU/8AAFAgAAQACBAEiAAIRAQMRAQQiAP/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/aAA4EAQACEQMRBAAAPwDxv4i/8lB8T/8AYUuv/RrUUUV/f+F/gU/Rfkf0Hw9/yJsH/wBeqf8A6Qj9Uh0FFFFf/9k=";

    #[test]
    fn bildstempel_mit_anderem_farbraum_bleibt_lesbar() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let mut doc = PdfDocument::new();
        doc.new_page(Size::A4).unwrap();
        let it = Item { image: CMYK_JPEG.into(), ..item(Kind::Image, vec![[10.0, 10.0, 0.5], [50.0, 30.0, 0.5]]) };
        add_items(&mut doc, &[it], true).unwrap();
        let back = take_own(&doc, 0..1).unwrap();
        assert_eq!(back.len(), 1);
        assert!(!back[0].image.is_empty(), "CMYK-Bild nicht gelesen");

        // Farbraum als Array (wie ICCBased) samt Transparenz: als RGBA gelesen, Alpha unverändert
        let (png, _) = test_png();
        let it = Item { image: STANDARD.encode(png), ..item(Kind::Image, vec![[10.0, 10.0, 0.5], [50.0, 30.0, 0.5]]) };
        let mut doc = PdfDocument::new();
        doc.new_page(Size::A4).unwrap();
        add_items(&mut doc, std::slice::from_ref(&it), true).unwrap();
        let mut img = doc.load_pdf_page(0).unwrap().annotations().next().unwrap().object();
        for k in ["AP", "N", "Resources", "XObject", "I"] {
            img = img.get_dict(k).unwrap().unwrap();
        }
        let alpha = img.get_dict("SMask").unwrap().unwrap().read_stream().unwrap();
        let mut cs = doc.new_array().unwrap();
        cs.array_push(PdfObject::new_name("CalRGB").unwrap()).unwrap();
        let mut white = doc.new_array().unwrap();
        for v in [0.9505, 1.0, 1.089] {
            white.array_push(PdfObject::new_real(v).unwrap()).unwrap();
        }
        let mut params = doc.new_dict().unwrap();
        params.dict_put("WhitePoint", white).unwrap();
        cs.array_push(params).unwrap();
        img.dict_put("ColorSpace", cs).unwrap();
        let back = take_own(&doc, 0..1).unwrap();
        let out = STANDARD.decode(&back[0].image).unwrap();
        let mut d = PdfDocument::new();
        let again = d.add_image(&Image::from_bytes(&out).unwrap()).unwrap();
        assert_eq!(again.get_dict("SMask").unwrap().expect("Transparenz fehlt").read_stream().unwrap(), alpha);
    }

    #[test]
    fn seite_mit_defektem_feld_laesst_sich_loeschen() {
        let pdf = "%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R] >> >> endobj\n\
             2 0 obj << /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 200 200] >> endobj\n\
             3 0 obj << /Type /Page /Parent 2 0 R >> endobj\n\
             4 0 obj << /Type /Page /Parent 2 0 R /Annots [5 0 R] >> endobj\n\
             5 0 obj << /Type /Annot /Subtype /Widget /T (x) /V (GEHEIM) /Rect [10 10 50 30] >> endobj\n\
             trailer << /Root 1 0 R >>\n%%EOF\n";
        let mut doc = PdfDocument::from_bytes(pdf.as_bytes()).unwrap();
        page_op(&mut doc, &PageOp::Delete { index: 1 }).unwrap();
        assert!(!entpackt(&to_bytes(&doc).unwrap()).contains("GEHEIM"));
    }

    /// Die Seiten-Zwischenablage ist prozessweit: Tests damit nacheinander.
    static CLIP_TEST: std::sync::Mutex<()> = std::sync::Mutex::new(());

    #[test]
    fn kopierte_einzelseite_ohne_haengende_links() {
        let _clip = CLIP_TEST.lock().unwrap_or_else(|e| e.into_inner());
        copy_pages(&form_src(), &[0], &[]).unwrap();
        let mut doc = PdfDocument::new();
        doc.new_page(Size::A4).unwrap();
        page_op(&mut doc, &PageOp::Paste { at: 1 }).unwrap();
        let doc = PdfDocument::from_bytes(&to_bytes(&doc).unwrap()).unwrap();
        assert_eq!(doc.page_count().unwrap(), 2);
        assert!(crate::nav::links(&doc, 1).unwrap().is_empty());
        let mut names = root_fields(&doc);
        names.sort();
        assert_eq!(names, [("Name".to_string(), 0), ("Wahl".to_string(), 1)]);
    }
}
