//! Formularfelder erkennen (Vorschläge, schreibt nichts): Linien und Rechtecke aus den Vektorpfaden des
//! Seiteninhalts, Beschriftungen aus dem Seitentext. Nur Vektor-PDFs; ohne Beschriftung kein Vorschlag.
use crate::form::NewField;
use mupdf::pdf::{PdfDocument, PdfPage};
use mupdf::{Colorspace, ColorParams, Device, Error, Matrix, NativeDevice, Path, PathWalker, StrokeState, TextPageFlags};
use std::{cell::RefCell, rc::Rc};

/// ponytail: feste Obergrenze je Seite; darüber (CAD-Zeichnung, Diagramm) lieber nichts vorschlagen.
const MAX_SEGMENTS: usize = 3000;
/// Abweichung in pt, bis zu der Kanten als deckungsgleich gelten.
const TOL: f32 = 2.0;
/// Höhe eines Felds über einer Linie.
const LINE_H: f32 = 15.0;

/// Ankreuzkästchen als Zeichen: Unicode-Kästchen oder der entsprechende Code einer Symbolschrift.
fn is_box(c: char, font: &str) -> bool {
    if matches!(c, '☐' | '□' | '❏' | '❐' | '❑' | '❒' | '◻') {
        return true;
    }
    // Symbolschriften liefern den Buchstaben selbst oder U+F0xx
    let code = if (0xF000..=0xF0FF).contains(&(c as u32)) { c as u32 - 0xF000 } else { c as u32 };
    let font = font.to_ascii_lowercase();
    (font.contains("webdings") && code == 0x63)
        || (font.contains("wingdings") && matches!(code, 0x6F..=0x72 | 0xA8))
        || (font.contains("dingbats") && matches!(code, 0x6F..=0x72))
}

type R = [f32; 4];

/// Waagerechte (`at` = y) bzw. senkrechte (`at` = x) Strecke von `a` bis `b`.
#[derive(Clone, Copy, Debug)]
struct Seg {
    at: f32,
    a: f32,
    b: f32,
}

#[derive(Default)]
struct Paths {
    h: Vec<Seg>,
    v: Vec<Seg>,
    /// Kurven und Schrägen (Diagramme, Zeichnungen): dort kein Feld
    other: Vec<R>,
    full: bool,
}

impl Paths {
    fn line(&mut self, p: (f32, f32), q: (f32, f32)) {
        if self.h.len() + self.v.len() + self.other.len() >= MAX_SEGMENTS {
            self.full = true;
        } else if (p.1 - q.1).abs() < 0.5 {
            self.h.push(Seg { at: p.1, a: p.0.min(q.0), b: p.0.max(q.0) });
        } else if (p.0 - q.0).abs() < 0.5 {
            self.v.push(Seg { at: p.0, a: p.1.min(q.1), b: p.1.max(q.1) });
        } else {
            self.other.push([p.0.min(q.0), p.1.min(q.1), p.0.max(q.0), p.1.max(q.1)]);
        }
    }
}

/// Teilpfade eines Pfads in Seitenkoordinaten.
struct Walk {
    m: Matrix,
    subs: Vec<(Vec<(f32, f32)>, bool)>,
    points: usize,
}

impl Walk {
    fn map(&self, x: f32, y: f32) -> (f32, f32) {
        (self.m.a * x + self.m.c * y + self.m.e, self.m.b * x + self.m.d * y + self.m.f)
    }
    fn push(&mut self, x: f32, y: f32) {
        let p = self.map(x, y);
        self.points += 1;
        if let Some(s) = self.subs.last_mut()
            && self.points <= 2 * MAX_SEGMENTS
        {
            s.0.push(p);
        }
    }
}

impl PathWalker for Walk {
    fn move_to(&mut self, x: f32, y: f32) {
        if self.points <= 2 * MAX_SEGMENTS {
            self.subs.push((Vec::new(), false));
        }
        self.push(x, y);
    }
    fn line_to(&mut self, x: f32, y: f32) {
        self.push(x, y);
    }
    fn curve_to(&mut self, _: f32, _: f32, _: f32, _: f32, x: f32, y: f32) {
        if let Some(s) = self.subs.last_mut() {
            s.1 = true;
        }
        self.push(x, y);
    }
    fn close(&mut self) {
        if let Some(p) = self.subs.last().and_then(|s| s.0.first().copied()) {
            if let Some(s) = self.subs.last_mut() {
                s.0.push(p);
            }
        }
    }
}

impl Paths {
    fn path(&mut self, path: &Path, m: Matrix, filled: bool) {
        if self.full {
            return;
        }
        let mut w = Walk { m, subs: Vec::new(), points: 0 };
        if path.walk(&mut w).is_err() {
            return;
        }
        self.full |= w.points > 2 * MAX_SEGMENTS;
        for (pts, curved) in w.subs {
            let (mut r, mut any) = ([f32::MAX, f32::MAX, f32::MIN, f32::MIN], false);
            for &(x, y) in &pts {
                r = [r[0].min(x), r[1].min(y), r[2].max(x), r[3].max(y)];
                any = true;
            }
            if !any {
                continue;
            }
            if curved {
                self.line((r[0], r[1]), (r[2], r[3]));
                // auch eine „flache" Kurve ist keine Linie
                self.other.push(r);
            } else if filled {
                // Word zeichnet Rahmen als schmale gefüllte Rechtecke; größere Flächen sind Hintergrund
                if r[3] - r[1] <= TOL {
                    let y = (r[1] + r[3]) / 2.0;
                    self.line((r[0], y), (r[2], y));
                } else if r[2] - r[0] <= TOL {
                    let x = (r[0] + r[2]) / 2.0;
                    self.line((x, r[1]), (x, r[3]));
                }
            } else {
                for p in pts.windows(2) {
                    self.line(p[0], p[1]);
                }
            }
        }
    }
}

impl NativeDevice for Paths {
    fn fill_path(&mut self, path: &Path, _: bool, m: Matrix, _: &Colorspace, _: &[f32], alpha: f32, _: ColorParams) {
        if alpha > 0.0 {
            self.path(path, m, true);
        }
    }
    fn stroke_path(&mut self, path: &Path, _: &StrokeState, m: Matrix, _: &Colorspace, _: &[f32], alpha: f32, _: ColorParams) {
        if alpha > 0.0 {
            self.path(path, m, false);
        }
    }
}

/// Zusammenhängender Textabschnitt (Zeile, an großen Lücken und Kästchen/Unterstrichen geteilt).
struct Run {
    r: R,
    text: String,
}

/// Seitentext: Abschnitte, alle sichtbaren Zeichen, Kästchen-Glyphen, Unterstrich-Folgen.
#[derive(Default)]
struct Text {
    runs: Vec<Run>,
    chars: Vec<R>,
    glyphs: Vec<R>,
    unders: Vec<R>,
}

fn union(a: R, b: R) -> R {
    [a[0].min(b[0]), a[1].min(b[1]), a[2].max(b[2]), a[3].max(b[3])]
}

fn page_text(page: &PdfPage) -> Result<Text, Error> {
    let b = page.bounds()?;
    let mut t = Text::default();
    // nur Seiteninhalt, wie bei den Pfaden
    for block in page.to_display_list(false)?.to_text_page(TextPageFlags::CLIP)?.blocks() {
        for line in block.lines() {
            let mut run: Option<Run> = None;
            let mut under: Option<(R, usize)> = None;
            for ch in line.chars() {
                let Some(c) = ch.char() else { continue };
                let q = ch.quad();
                let q = [q.ul.x - b.x0, q.ul.y - b.y0, q.lr.x - b.x0, q.lr.y - b.y0];
                if c == '_' {
                    t.runs.extend(run.take());
                    let (r, n) = under.map_or((q, 0), |(r, n)| (union(r, q), n));
                    under = Some((r, n + 1));
                    continue;
                }
                t.unders.extend(under.take().filter(|u| u.1 >= 4).map(|u| u.0));
                if ch.font().is_some_and(|f| is_box(c, f.name())) {
                    t.runs.extend(run.take());
                    t.glyphs.push(q);
                    continue;
                }
                if c.is_whitespace() {
                    if let Some(r) = run.as_mut() {
                        r.text.push(' ');
                    }
                    continue;
                }
                t.chars.push(q);
                if run.as_ref().is_some_and(|r| q[0] - r.r[2] > (q[3] - q[1]).max(6.0)) {
                    t.runs.extend(run.take());
                }
                let r = run.get_or_insert_with(|| Run { r: q, text: String::new() });
                r.r = union(r.r, q);
                r.text.push(c);
            }
            t.runs.extend(run);
            t.unders.extend(under.filter(|u| u.1 >= 4).map(|u| u.0));
        }
    }
    Ok(t)
}

fn overlap(a: R, b: R) -> f32 {
    (a[2].min(b[2]) - a[0].max(b[0])).max(0.0) * (a[3].min(b[3]) - a[1].max(b[1])).max(0.0)
}

/// Überdecken sich zwei Felder nennenswert?
fn collides(a: R, b: R) -> bool {
    let area = |r: R| (r[2] - r[0]) * (r[3] - r[1]);
    overlap(a, b) > 0.2 * area(a).min(area(b))
}

/// Liegt Text (Zeichenmitte) im Rechteck?
fn has_text(t: &Text, r: R) -> bool {
    t.chars.iter().any(|c| {
        let (x, y) = ((c[0] + c[2]) / 2.0, (c[1] + c[3]) / 2.0);
        x > r[0] && x < r[2] && y > r[1] && y < r[3]
    })
}

/// Kleinste Zellen aus den Linien: je Oberkante benachbarte Senkrechten, darunter die erste Unterkante.
fn cells(p: &Paths) -> Vec<R> {
    let mut out: Vec<R> = Vec::new();
    for top in &p.h {
        let mut xs: Vec<&Seg> = p.v.iter().filter(|v| v.at >= top.a - TOL && v.at <= top.b + TOL && v.a <= top.at + TOL && v.b >= top.at + 6.0).collect();
        xs.sort_by(|a, b| a.at.total_cmp(&b.at));
        xs.dedup_by(|b, a| b.at - a.at <= TOL);
        for pair in xs.windows(2) {
            let (l, r) = (pair[0], pair[1]);
            let bottom = p
                .h
                .iter()
                .filter(|h| h.at >= top.at + 6.0 && h.at <= l.b.min(r.b) + TOL && h.a <= l.at + TOL && h.b >= r.at - TOL)
                .map(|h| h.at)
                .min_by(f32::total_cmp);
            if let Some(bottom) = bottom {
                let c = [l.at, top.at, r.at, bottom];
                if !out.iter().any(|o| o.iter().zip(c).all(|(a, b)| (a - b).abs() <= 2.0 * TOL)) {
                    out.push(c);
                }
            }
        }
    }
    out
}

enum Side {
    Left,
    Right,
    Above,
    Below,
}

/// Nächste Beschriftung auf der Seite `side` innerhalb von `max` pt.
fn label<'a>(t: &'a Text, r: R, side: Side, max: f32) -> Option<&'a str> {
    t.runs
        .iter()
        .filter_map(|run| {
            let q = run.r;
            let mid = (q[1] + q[3]) / 2.0;
            let row = mid > r[1] - TOL && mid < r[3] + TOL;
            let column = q[0] < r[2] && q[2] > r[0];
            let (ok, gap) = match side {
                Side::Left => (row, r[0] - q[2]),
                Side::Right => (row, q[0] - r[2]),
                Side::Above => (column, r[1] - q[3]),
                Side::Below => (column, q[1] - r[3]),
            };
            (ok && gap >= -3.0 && gap <= max && run.text.chars().any(char::is_alphabetic)).then_some((gap, run.text.as_str()))
        })
        .min_by(|a, b| a.0.total_cmp(&b.0))
        .map(|x| x.1)
}

/// Feldname aus der Beschriftung: ohne Punkt (`form::create`), gekürzt.
fn clean(label: &str) -> String {
    let s: String = label.replace('.', " ").split_whitespace().collect::<Vec<_>>().join(" ");
    let s: String = s.trim_end_matches([':', ' ', '*']).chars().take(40).collect();
    s.trim().to_string()
}

fn is_signature(label: &str) -> bool {
    let l = label.to_lowercase();
    l.contains("unterschrift") || l.contains("signature") || l.contains("signatur")
}

/// Kandidat: Art, Rechteck, Beschriftung.
type Cand = (&'static str, R, String);

fn candidates(p: &Paths, t: &Text, width: f32) -> Vec<Cand> {
    let mut out: Vec<Cand> = Vec::new();
    for &g in &t.glyphs {
        let side = (g[2] - g[0]).min(g[3] - g[1]);
        let (x, y) = ((g[0] + g[2]) / 2.0, (g[1] + g[3]) / 2.0);
        let r = [x - side / 2.0, y - side / 2.0, x + side / 2.0, y + side / 2.0];
        if let Some(l) = label(t, g, Side::Right, 40.0).or_else(|| label(t, g, Side::Left, 40.0)) {
            out.push(("check", r, l.into()));
        }
    }
    let mut cells = cells(p);
    cells.sort_by(|a, b| a[1].total_cmp(&b[1]).then(a[0].total_cmp(&b[0])));
    // Zellen mit Beschriftung (auch geerbter): Folgezeilen einer leeren Tabellenspalte übernehmen sie
    let mut columns: Vec<(R, String)> = Vec::new();
    for &c in &cells {
        let (w, h) = (c[2] - c[0], c[3] - c[1]);
        let inner = [c[0] + 1.0, c[1] + 1.0, c[2] - 1.0, c[3] - 1.0];
        if has_text(t, inner) || p.other.iter().any(|&o| overlap(o, inner) > 0.0) {
            continue;
        }
        if (7.0..=24.0).contains(&w) && (7.0..=24.0).contains(&h) && (0.75..=1.33).contains(&(w / h)) {
            if let Some(l) = label(t, c, Side::Right, 30.0).or_else(|| label(t, c, Side::Left, 30.0)) {
                out.push(("check", c, l.into()));
            }
        } else if w >= 24.0 && (10.0..=200.0).contains(&h) {
            let inherited = || columns.iter().find(|(a, _)| (a[0] - c[0]).abs() <= TOL && (a[2] - c[2]).abs() <= TOL && (a[3] - c[1]).abs() <= TOL).map(|x| x.1.as_str());
            let Some(l) = label(t, c, Side::Left, 300.0).or_else(|| label(t, c, Side::Above, 20.0)).or_else(inherited) else { continue };
            let l = l.to_string();
            columns.push((c, l.clone()));
            out.push((if h >= 30.0 { "multiline" } else { "text" }, c, l));
        }
    }
    // Linien und Unterstriche: nur freie (kein Teil eines Rahmens), darüber kein Text
    let framed = |s: &Seg| p.v.iter().any(|v| v.at >= s.a - TOL && v.at <= s.b + TOL && v.a <= s.at + TOL && v.b >= s.at - TOL);
    let lines = p.h.iter().filter(|s| s.b - s.a >= 30.0 && !framed(s)).map(|s| [s.a, s.at - LINE_H, s.b, s.at]);
    let unders = t.unders.iter().map(|u| [u[0], u[3] - LINE_H, u[2], u[3]]);
    for r in lines.chain(unders) {
        let inner = [r[0], r[1] + 2.0, r[2], r[3] - 1.0];
        if has_text(t, inner) || p.other.iter().any(|&o| overlap(o, inner) > 0.0) {
            continue;
        }
        // Trennlinien: ohne Beschriftung links nur kurze Linien mit kurzem Text darüber/darunter
        let short = |l: &&str| l.chars().count() <= 40 && r[2] - r[0] < 0.75 * width;
        let below = label(t, r, Side::Below, 12.0);
        let found = label(t, r, Side::Left, 60.0)
            .or_else(|| below.filter(short))
            .or_else(|| label(t, r, Side::Above, 8.0).filter(short));
        if let Some(l) = found {
            // „Unterschrift" steht meist darunter, auch wenn links z. B. „Datum" steht
            let l = below.filter(|b| is_signature(b)).unwrap_or(l);
            out.push(("text", r, l.into()));
        }
    }
    out
}

/// Vorschläge für Seite `index`. Namen sind gegen vorhandene Felder und innerhalb der Seite eindeutig.
pub fn detect(doc: &PdfDocument, index: i32) -> Result<Vec<NewField>, String> {
    let err = |e: Error| e.to_string();
    if !(0..doc.page_count().map_err(err)?).contains(&index) {
        return Err("UNGUELTIGE_SEITE".into());
    }
    if crate::pdf::is_scan(doc, index).map_err(err)? {
        return Ok(Vec::new());
    }
    let page = doc.load_pdf_page(index).map_err(err)?;
    let b = page.bounds().map_err(err)?;
    let paths = Rc::new(RefCell::new(Paths::default()));
    let dev = Device::from_native(paths.clone()).map_err(err)?;
    // nur Seiteninhalt: Anmerkungen und Felder zählen nicht
    page.run_contents(&dev, &Matrix::new_translate(-b.x0, -b.y0)).map_err(err)?;
    drop(dev);
    let paths = paths.borrow();
    if paths.full {
        return Ok(Vec::new());
    }
    let (width, height) = (b.x1 - b.x0, b.y1 - b.y0);
    let widgets: Vec<R> = page.widgets().map(|w| w.annotation().bounds().map(|r| [r.x0, r.y0, r.x1, r.y1])).collect::<Result<_, _>>().map_err(err)?;
    let mut names = crate::form::all_names(doc).map_err(err)?;
    let mut out: Vec<NewField> = Vec::new();
    for (kind, r, label) in candidates(&paths, &page_text(&page).map_err(err)?, width) {
        let inside = r[0] >= 0.0 && r[1] >= 0.0 && r[2] <= width && r[3] <= height && r[2] - r[0] >= 4.0 && r[3] - r[1] >= 4.0;
        let base = clean(&label);
        if !inside || base.is_empty() || is_signature(&label) || widgets.iter().copied().chain(out.iter().map(|f| f.rect)).any(|o| collides(o, r)) {
            continue;
        }
        let mut name = base.clone();
        let mut n = 1;
        while names.contains(&name) {
            n += 1;
            name = format!("{base} {n}");
        }
        names.push(name.clone());
        out.push(NewField { kind: kind.into(), name, rect: r, options: Vec::new() });
    }
    out.sort_by(|a, b| a.rect[1].total_cmp(&b.rect[1]).then(a.rect[0].total_cmp(&b.rect[0])));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Seite 400×400 mit `content` (PDF-Koordinaten, Ursprung unten links).
    fn page(content: &str) -> PdfDocument {
        let pdf = format!(
            "%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n\
             2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n\
             3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Contents 4 0 R /Resources << /Font << /F 5 0 R >> >> >> endobj\n\
             4 0 obj << /Length {} >> stream\n{content}\nendstream endobj\n\
             5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n\
             trailer << /Root 1 0 R >>\n%%EOF\n",
            content.len()
        );
        PdfDocument::from_bytes(pdf.as_bytes()).unwrap()
    }

    fn txt(x: i32, y: i32, s: &str) -> String {
        format!("BT /F 10 Tf {x} {y} Td ({s}) Tj ET\n")
    }

    #[test]
    fn rechteck_linie_kaestchen() {
        let content = txt(30, 345, "Name:") + "100 340 150 18 re S\n"
            + &txt(30, 300, "Ort:") + "100 298 m 250 298 l S\n"
            + "100 250 12 12 re S\n" + &txt(118, 252, "Studium")
            + &txt(30, 215, "Bemerkung") + "100 150 200 70 re S\n"
            + &txt(30, 100, "Vorname: __________")
            // Signaturzeile, gefüllte Zelle, Überschrift mit Unterstreichung: nichts
            + "100 60 m 250 60 l S\n" + &txt(130, 50, "Unterschrift")
            + &txt(30, 130, "Wert") + "100 125 150 18 re S\n" + &txt(105, 130, "schon da")
            + &txt(30, 20, "Kapitel") + "30 18 m 90 18 l S\n";
        let doc = page(&content);
        let found = detect(&doc, 0).unwrap();
        let get = |name: &str| found.iter().find(|f| f.name == name).unwrap_or_else(|| panic!("{name} fehlt: {found:?}"));
        let near = |a: R, b: R| a.iter().zip(b).all(|(a, b)| (a - b).abs() <= 2.0);
        assert_eq!(found.len(), 5, "{found:?}");
        let f = get("Name");
        assert!(f.kind == "text" && near(f.rect, [100.0, 42.0, 250.0, 60.0]), "{f:?}");
        let f = get("Ort");
        assert!(f.kind == "text" && near(f.rect, [100.0, 87.0, 250.0, 102.0]), "{f:?}");
        let f = get("Studium");
        assert!(f.kind == "check" && near(f.rect, [100.0, 138.0, 112.0, 150.0]), "{f:?}");
        let f = get("Bemerkung");
        assert!(f.kind == "multiline" && near(f.rect, [100.0, 180.0, 300.0, 250.0]), "{f:?}");
        assert_eq!(get("Vorname").kind, "text");

        // vorhandenes Feld nicht doppelt
        let mut doc = page(&content);
        let n = get("Name").clone();
        crate::form::create(&mut doc, 0, &n).unwrap();
        let again = detect(&doc, 0).unwrap();
        assert!(again.len() == 4 && again.iter().all(|f| f.name != "Name"), "{again:?}");
    }

    #[test]
    fn zu_viele_pfade() {
        let mut content = txt(30, 345, "Name:") + "100 340 150 18 re S\n";
        assert_eq!(detect(&page(&content), 0).unwrap().len(), 1);
        for i in 0..MAX_SEGMENTS {
            content += &format!("0 {} m 5 {} l S\n", i % 400, i % 400);
        }
        assert!(detect(&page(&content), 0).unwrap().is_empty());
    }
}
