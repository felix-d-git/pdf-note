//! Original-Objekte der PDF (Bilder, Formulare/Diagramme, Vektorpfade) im Content-Stream der Seite
//! finden, verschieben/skalieren (`q <M> cm … Q` um das Objekt samt Zuschnitt) und löschen (Operatoren herausschneiden).
//! Das Objekt bleibt dabei genau einmal im Stream – nichts wird überdeckt oder doppelt eingefügt.
use mupdf::pdf::{PdfDocument, PdfObject, PdfPage};
use mupdf::{Error, Matrix, Rect};
use serde::Deserialize;
use std::collections::HashSet;

fn is_ws(c: u8) -> bool {
    matches!(c, b' ' | b'\t' | b'\n' | b'\r' | 0 | 0x0c)
}
fn is_delim(c: u8) -> bool {
    b"()<>[]{}/%".contains(&c)
}

#[derive(Debug, PartialEq)]
enum Arg {
    Num(f32),
    Name(Vec<u8>),
    Other,
}

/// Ein Operator mit seinen Operanden; `start..end` = Bytes im Stream inkl. Operanden.
#[derive(Debug)]
struct Op<'a> {
    start: usize,
    end: usize,
    name: &'a [u8],
    args: Vec<Arg>,
}

/// Zerlegt einen Content-Stream in Operatoren. Kaputte Eingabe bricht nicht ab, jeder Schritt rückt vor.
fn ops(s: &[u8]) -> Vec<Op<'_>> {
    let mut out = Vec::new();
    let mut args = Vec::new();
    let mut start = None;
    let mut i = 0;
    let skip_word = |mut i: usize| {
        while i < s.len() && !is_ws(s[i]) && !is_delim(s[i]) {
            i += 1;
        }
        i
    };
    while i < s.len() {
        let c = s[i];
        if is_ws(c) {
            i += 1;
            continue;
        }
        if c == b'%' {
            while i < s.len() && s[i] != b'\n' && s[i] != b'\r' {
                i += 1;
            }
            continue;
        }
        let t0 = i;
        let op_start = *start.get_or_insert(t0);
        match c {
            b'/' => {
                i = skip_word(i + 1);
                args.push(Arg::Name(s[t0 + 1..i].to_vec()));
            }
            b'(' => {
                let mut depth = 0;
                while i < s.len() {
                    match s[i] {
                        b'\\' => i += 1,
                        b'(' => depth += 1,
                        b')' => {
                            depth -= 1;
                            if depth == 0 {
                                i += 1;
                                break;
                            }
                        }
                        _ => {}
                    }
                    i += 1;
                }
                args.push(Arg::Other);
            }
            b'<' | b'>' if s.get(i + 1) == Some(&c) => {
                i += 2;
                args.push(Arg::Other);
            }
            b'<' => {
                while i < s.len() && s[i] != b'>' {
                    i += 1;
                }
                i += 1;
                args.push(Arg::Other);
            }
            _ if is_delim(c) => {
                i += 1;
                args.push(Arg::Other);
            }
            _ => {
                i = skip_word(i);
                let w = &s[t0..i];
                if matches!(c, b'0'..=b'9' | b'+' | b'-' | b'.') {
                    let v = std::str::from_utf8(w).ok().and_then(|t| t.parse::<f32>().ok()).filter(|v| v.is_finite());
                    args.push(Arg::Num(v.unwrap_or(0.0)));
                } else if matches!(w, b"true" | b"false" | b"null") {
                    args.push(Arg::Other);
                } else {
                    if w == b"BI" {
                        i = inline_image_end(s, i);
                    }
                    out.push(Op { start: op_start, end: i.min(s.len()), name: w, args: std::mem::take(&mut args) });
                    start = None;
                }
            }
        }
    }
    out
}

/// Ende eines Inline-Bilds `BI … ID <Daten> EI` ab hinter `BI`.
// ponytail: erstes „EI" zwischen Leerraum zählt, wie bei MuPDF ohne /L; Binärdaten mit „ EI " darin werden zu früh beendet
fn inline_image_end(s: &[u8], from: usize) -> usize {
    let ws_at = |k: usize| k >= s.len() || is_ws(s[k]);
    let find = |pat: &[u8], from: usize| (from..s.len().saturating_sub(1)).find(|&k| s[k..].starts_with(pat) && k > 0 && is_ws(s[k - 1]) && (ws_at(k + 2) || is_delim(s[k + 2])));
    let Some(id) = find(b"ID", from) else { return s.len() };
    find(b"EI", id + 3).map_or(s.len(), |k| k + 2)
}

/// Gefundenes Objekt: Bytes im Stream, Box in App-Koordinaten (pt ab linker oberer Seitenecke),
/// `ctm` = Objekt-Koordinaten → App-Koordinaten.
#[derive(Debug, Clone)]
struct Found {
    start: usize,
    end: usize,
    bbox: Rect,
    ctm: Matrix,
}

pub(crate) fn mul(a: &Matrix, b: &Matrix) -> Matrix {
    let mut m = a.clone();
    m.concat(b.clone());
    m
}

fn bounds(pts: &[(f32, f32)], m: &Matrix, pad: f32) -> Rect {
    let mut r = Rect::new(f32::MAX, f32::MAX, f32::MIN, f32::MIN);
    for &(x, y) in pts {
        let (x, y) = m.transform_xy(x, y);
        r = Rect::new(r.x0.min(x - pad), r.y0.min(y - pad), r.x1.max(x + pad), r.y1.max(y + pad));
    }
    r
}

fn cut(a: &Rect, b: &Rect) -> Rect {
    Rect::new(a.x0.max(b.x0), a.y0.max(b.y0), a.x1.min(b.x1), a.y1.min(b.y1))
}

/// Zuschnitt um das Objekt ab Byte `at`, der sich per `Q` verlassen lässt: Zahl der `Q` bis vor das äußerste `q` mit
/// Zuschnitt, CTM dort (App-Koordinaten) und die Operatoren, die den Zustand am Objekt wiederherstellen (samt `q`).
/// `None` = kein Zuschnitt oder nur auf Seitenebene (nicht aufhebbar).
// ponytail: je Operator zählt der letzte Wert; `TL` aus `TD` und Zuschnitt durch Text (`Tr 7`) werden nicht mitgeführt
fn clip_state(s: &[u8], base: Matrix, at: usize) -> Option<(usize, Matrix, Vec<u8>)> {
    // je offenem `q`: CTM davor, Zuschnitt darin, Zustandsoperatoren (Name, Bytes)
    type Level<'a> = (Matrix, bool, Vec<(&'a [u8], Vec<u8>)>);
    let mut ctm = base.clone();
    let mut levels: Vec<Level> = vec![(base, false, Vec::new())];
    let mut path: Option<(usize, Option<usize>)> = None;
    for op in ops(s).into_iter().take_while(|op| op.start < at) {
        let bytes = s[op.start..op.end].to_vec();
        match op.name {
            b"q" => levels.push((ctm.clone(), false, Vec::new())),
            b"Q" if levels.len() > 1 => ctm = levels.pop()?.0,
            b"m" | b"l" | b"c" | b"v" | b"y" | b"h" | b"re" => {
                path.get_or_insert((op.start, None));
            }
            b"W" | b"W*" => {
                if let Some(p) = &mut path {
                    p.1 = Some(op.end);
                }
            }
            b"S" | b"s" | b"f" | b"F" | b"f*" | b"B" | b"B*" | b"b" | b"b*" | b"n" => {
                if let Some((start, Some(end))) = path.take() {
                    let l = levels.last_mut()?;
                    l.1 = true;
                    l.2.push((b"W", [&s[start..end], b" n"].concat()));
                }
            }
            b"cm" => {
                if let [Arg::Num(a), Arg::Num(b), Arg::Num(c), Arg::Num(d), Arg::Num(e), Arg::Num(f)] = op.args[..] {
                    ctm = mul(&Matrix::new(a, b, c, d, e, f), &ctm);
                    levels.last_mut()?.2.push((b"cm", bytes));
                }
            }
            b"w" | b"J" | b"j" | b"M" | b"d" | b"ri" | b"i" | b"gs" | b"g" | b"rg" | b"k" | b"cs" | b"sc" | b"scn" | b"G" | b"RG" | b"K" | b"CS" | b"SC"
            | b"SCN" | b"Tc" | b"Tw" | b"Tz" | b"TL" | b"Tf" | b"Tr" | b"Ts" => {
                let l = &mut levels.last_mut()?.2;
                l.retain(|(n, b)| *n != op.name || (op.name == b"gs" && *b != bytes));
                l.push((op.name, bytes));
            }
            _ => {}
        }
    }
    let first = levels.iter().skip(1).position(|l| l.1)? + 1;
    let mut state = Vec::new();
    for l in &levels[first..] {
        state.extend(b"q\n");
        l.2.iter().for_each(|(_, b)| state.extend([b, &b"\n"[..]].concat()));
    }
    Some((levels.len() - first, levels[first].0.clone(), state))
}

/// Füllfarbe im Grafikzustand, nur soweit für „ist weiß?“ nötig; `gray` = Farbraum DeviceGray.
#[derive(Clone, Copy)]
struct Fill {
    white: bool,
    gray: bool,
}

impl Fill {
    fn set(&mut self, op: &[u8], args: &[Arg], n: &[f32]) {
        let all = |len: usize, v: f32| n.len() == len && n.iter().all(|x| (x - v).abs() < 0.005);
        match op {
            b"g" => *self = Fill { white: all(1, 1.0), gray: true },
            b"rg" => *self = Fill { white: all(3, 1.0), gray: false },
            b"k" => *self = Fill { white: all(4, 0.0), gray: false },
            b"cs" => *self = Fill { white: false, gray: matches!(args.first(), Some(Arg::Name(c)) if c == b"DeviceGray") },
            // Muster (Name) ist nie weiß; ein einzelner Wert 1 ist bei Separation volle Farbe
            b"sc" | b"scn" => self.white = !args.iter().any(|a| matches!(a, Arg::Name(_))) && (all(3, 1.0) || all(4, 0.0) || (self.gray && all(1, 1.0))),
            b"gs" => self.white = false,
            _ => {}
        }
    }
}

/// Objekte eines Streams. `base` = Benutzerraum der Seite → App-Koordinaten, `page` = Seite in App-Koordinaten;
/// `xobject(name)` = Box eines XObjects im eigenen Raum (Bild: Einheitsquadrat), `None` = unbekannt → nicht wählbar.
/// Hintergrund ist nicht wählbar: Objekte über (fast) die ganze Seite und weiße Flächen, unter denen nichts liegt.
fn scan(s: &[u8], base: Matrix, page: Rect, xobject: impl Fn(&[u8]) -> Option<Rect>) -> Vec<Found> {
    let mut ctm = base;
    let mut fill = Fill { white: false, gray: true };
    // je Eintrag in `out`: nur weiß gefüllt, ohne Kontur
    let mut white = Vec::new();
    let mut lw = 1.0f32;
    // Box des Zuschnitts (`W`); sichtbar ist von einem Objekt nur der Teil darin
    let mut area = Rect::new(f32::MIN, f32::MIN, f32::MAX, f32::MAX);
    let mut stack = Vec::new();
    // laufender Pfad: Start-Byte, Punkte, Clip (`W`) → kein Objekt
    let mut path: Option<(usize, Vec<(f32, f32)>, bool)> = None;
    let mut out = Vec::new();
    // Marked Content: `/PDFNoteFix BMC … EMC` (Vorlage, Markdown-Satz) ist fester Seiteninhalt, nicht wählbar
    let mut marks: Vec<bool> = Vec::new();
    for op in ops(s) {
        let fixed = marks.contains(&true);
        let n: Vec<f32> = op.args.iter().filter_map(|a| if let Arg::Num(v) = a { Some(*v) } else { None }).collect();
        let pts = |k: usize| n.chunks_exact(2).take(k).map(|p| (p[0], p[1])).collect::<Vec<_>>();
        let mut add_pts = |p: Vec<(f32, f32)>| path.get_or_insert((op.start, Vec::new(), false)).1.extend(p);
        match op.name {
            b"BMC" | b"BDC" => marks.push(matches!(op.args.first(), Some(Arg::Name(n)) if n == crate::notebook::FIXED.as_bytes())),
            b"EMC" => {
                marks.pop();
            }
            b"q" => stack.push((ctm.clone(), lw, fill, area)),
            b"Q" => {
                if let Some((m, w, f, a)) = stack.pop() {
                    (ctm, lw, fill, area) = (m, w, f, a);
                }
            }
            b"cm" => {
                if let [a, b, c, d, e, f] = n[..] {
                    ctm = mul(&Matrix::new(a, b, c, d, e, f), &ctm);
                }
            }
            b"w" => lw = n.first().copied().unwrap_or(lw),
            b"g" | b"rg" | b"k" | b"cs" | b"sc" | b"scn" | b"gs" => fill.set(op.name, &op.args, &n),
            b"m" | b"l" => add_pts(pts(1)),
            b"c" => add_pts(pts(3)),
            b"v" | b"y" => add_pts(pts(2)),
            b"re" => {
                if let [x, y, w, h] = n[..] {
                    add_pts(vec![(x, y), (x + w, y), (x, y + h), (x + w, y + h)]);
                }
            }
            b"W" | b"W*" => {
                if let Some(p) = &mut path {
                    p.2 = true;
                }
            }
            b"S" | b"s" | b"f" | b"F" | b"f*" | b"B" | b"B*" | b"b" | b"b*" | b"n" => {
                if let Some((start, pts, clip)) = path.take() {
                    if clip && !pts.is_empty() {
                        area = cut(&area, &bounds(&pts, &ctm, 0.0));
                    }
                    if !clip && !fixed && op.name != b"n" && !pts.is_empty() {
                        let stroke = matches!(op.name, b"S" | b"s" | b"B" | b"B*" | b"b" | b"b*");
                        let scale = (ctm.a * ctm.d - ctm.b * ctm.c).abs().sqrt();
                        let pad = if stroke { (lw * scale / 2.0).max(0.5) } else { 0.0 };
                        out.push(Found { start, end: op.end, bbox: cut(&bounds(&pts, &ctm, pad), &area), ctm: ctm.clone() });
                        white.push(fill.white && matches!(op.name, b"f" | b"F" | b"f*"));
                    }
                }
            }
            b"Do" => {
                let name = op.args.iter().find_map(|a| if let Arg::Name(v) = a { Some(v.as_slice()) } else { None });
                if let Some(r) = name.and_then(&xobject).filter(|_| !fixed) {
                    let bbox = bounds(&[(r.x0, r.y0), (r.x1, r.y0), (r.x0, r.y1), (r.x1, r.y1)], &ctm, 0.0);
                    out.push(Found { start: op.start, end: op.end, bbox: cut(&bbox, &area), ctm: ctm.clone() });
                    white.push(false);
                }
            }
            b"BI" if !fixed => {
                let bbox = bounds(&[(0.0, 0.0), (1.0, 0.0), (0.0, 1.0), (1.0, 1.0)], &ctm, 0.0);
                out.push(Found { start: op.start, end: op.end, bbox: cut(&bbox, &area), ctm: ctm.clone() });
                white.push(false);
            }
            _ => {}
        }
    }
    let size = |r: &Rect| (r.x1.min(page.x1) - r.x0.max(page.x0)).max(0.0) * (r.y1.min(page.y1) - r.y0.max(page.y0)).max(0.0);
    let full = 0.9 * size(&page);
    // ponytail: weiße Flächen gegen alle früheren Boxen (O(n²)); bei sehr vielen ein Raster
    let mut kept: Vec<Found> = Vec::new();
    for (f, white) in out.into_iter().zip(white) {
        let b = f.bbox;
        let over = |k: &Found| b.x0 < k.bbox.x1 && b.x1 > k.bbox.x0 && b.y0 < k.bbox.y1 && b.y1 > k.bbox.y0;
        if [b.x0, b.y0, b.x1, b.y1].iter().all(|v| v.is_finite()) && b.x0 <= b.x1 && b.y0 <= b.y1 && size(&b) < full && (!white || kept.iter().any(over)) {
            kept.push(f);
        }
    }
    kept
}

/// Alle Content-Streams der Seite hintereinander.
pub(crate) fn contents(page: &PdfPage) -> Result<Vec<u8>, Error> {
    let mut out = Vec::new();
    let Some(c) = page.object().get_dict("Contents")? else { return Ok(out) };
    if c.is_array()? {
        for i in 0..c.len()? as i32 {
            if let Some(s) = c.get_array(i)? {
                out.extend(s.read_stream()?);
                out.push(b'\n');
            }
        }
    } else {
        out = c.read_stream()?;
    }
    Ok(out)
}

/// Box eines XObjects im eigenen Raum: Bild = Einheitsquadrat, Formular = /BBox über /Matrix.
/// Das Formular aus „Platz einfügen“ ist der Seiteninhalt selbst → nicht wählbar (sonst ließe sich eine Hälfte verschieben).
fn xobject_box(xobjects: &Option<PdfObject>, name: &[u8]) -> Option<Rect> {
    let x = xobjects.as_ref()?.get_dict(std::str::from_utf8(name).ok()?).ok()??;
    if name == SPACE_KEY.as_bytes() || x.get_dict(SPACE_KEY).ok()?.is_some() {
        return None;
    }
    match x.get_dict("Subtype").ok()??.as_name().ok()?.as_slice() {
        b"Image" => Some(Rect::new(0.0, 0.0, 1.0, 1.0)),
        b"Form" => {
            let nums = |k: &str| -> Option<Vec<f32>> {
                let a = x.get_dict(k).ok()??;
                (0..a.len().ok()? as i32).map(|i| a.get_array(i).ok()?.map(|v| v.as_float().ok()).flatten()).collect()
            };
            let b = nums("BBox")?;
            let [x0, y0, x1, y1] = b[..] else { return None };
            let m = match nums("Matrix").as_deref() {
                Some(&[a, b, c, d, e, f]) => Matrix::new(a, b, c, d, e, f),
                _ => Matrix::IDENTITY,
            };
            Some(bounds(&[(x0, y0), (x1, y0), (x0, y1), (x1, y1)], &m, 0.0))
        }
        _ => None,
    }
}

/// Benutzerraum der Seite → App-Koordinaten.
fn page_base(page: &PdfPage) -> Result<Matrix, Error> {
    let b = page.bounds()?;
    Ok(mul(&page.ctm()?, &Matrix::new_translate(-b.x0, -b.y0)))
}

fn find(doc: &PdfDocument, index: i32) -> Result<(PdfPage, Vec<u8>, Vec<Found>), Error> {
    let page = doc.load_pdf_page(index)?;
    let s = contents(&page)?;
    let xobjects = page.object().get_dict_inheritable("Resources")?.and_then(|r| r.get_dict("XObject").ok().flatten());
    let b = page.bounds()?;
    let base = page_base(&page)?;
    let area = Rect::new(0.0, 0.0, b.x1 - b.x0, b.y1 - b.y0);
    let found = scan(&s, base, area, |n| xobject_box(&xobjects, n));
    Ok((page, s, found))
}

/// Boxen der wählbaren Original-Objekte einer Seite `[x0, y0, x1, y1]`, Reihenfolge = Zeichenreihenfolge.
/// Scan-Seiten: keine.
pub fn boxes(doc: &PdfDocument, index: i32) -> Result<Vec<[f32; 4]>, String> {
    let err = |e: Error| e.to_string();
    if !(0..doc.page_count().map_err(err)?).contains(&index) {
        return Err("UNGUELTIGE_SEITE".into());
    }
    if crate::pdf::is_scan(doc, index).map_err(err)? {
        return Ok(Vec::new());
    }
    let (_, _, found) = find(doc, index).map_err(err)?;
    Ok(found.iter().map(|f| [f.bbox.x0, f.bbox.y0, f.bbox.x1, f.bbox.y1]).collect())
}

/// Änderung an Objekt `index` (Reihenfolge wie `boxes`): `matrix` = Abbildung in App-Koordinaten
/// `[a, b, c, d, e, f]` (x' = a·x + c·y + e, y' = b·x + d·y + f); fehlt sie → löschen.
#[derive(Deserialize, Debug, Clone)]
pub struct Edit {
    pub index: usize,
    #[serde(default)]
    pub matrix: Option<[f32; 6]>,
}

pub fn edit(doc: &mut PdfDocument, index: i32, edits: &[Edit]) -> Result<(), String> {
    let err = |e: Error| e.to_string();
    if !(0..doc.page_count().map_err(err)?).contains(&index) || crate::pdf::is_scan(doc, index).map_err(err)? {
        return Err("SEITE_NICHT_BEARBEITBAR".into());
    }
    let (page, mut s, found) = find(doc, index).map_err(err)?;
    let base = page_base(&page).map_err(err)?;
    let mut todo: Vec<(&Found, Option<(Vec<u8>, Vec<u8>)>)> = Vec::new();
    for e in edits {
        let f = found.get(e.index).ok_or("OBJEKT_NICHT_GEFUNDEN")?;
        if todo.iter().any(|(t, _)| std::ptr::eq(*t, f)) {
            return Err("OBJEKT_DOPPELT".into());
        }
        let m = match e.matrix {
            None => None,
            Some(v) => {
                let ok = v.iter().all(|x| x.is_finite() && x.abs() < 1e5) && (v[0] * v[3] - v[1] * v[2]).abs() > 1e-6;
                if !ok {
                    return Err("UNGUELTIGE_ABBILDUNG".into());
                }
                let clip = clip_state(&s, base.clone(), f.start);
                let ctm = clip.as_ref().map_or(&f.ctm, |c| &c.1);
                let inv = ctm.invert().ok_or("OBJEKT_NICHT_ABBILDBAR")?;
                // im Raum davor: erst in App-Koordinaten, dort abbilden, zurück
                let m = mul(&mul(ctm, &Matrix::new(v[0], v[1], v[2], v[3], v[4], v[5])), &inv);
                let cm = format!("q {} {} {} {} {} {} cm\n", m.a, m.b, m.c, m.d, m.e, m.f).into_bytes();
                Some(match clip {
                    None => (cm, b"\nQ\n".to_vec()),
                    // der Zuschnitt wandert mit, sonst schnitte er das Objekt an der neuen Stelle ab: verlassen,
                    // verschoben neu aufbauen, danach den alten Zustand wiederherstellen
                    Some((depth, _, state)) => {
                        let close = b"Q\n".repeat(depth);
                        ([&close[..], &cm, &state].concat(), [b"\n", &close[..], b"Q\n", &state].concat())
                    }
                })
            }
        };
        todo.push((f, m));
    }
    let gone: Vec<Vec<u8>> = todo
        .iter()
        .filter(|(f, m)| m.is_none() && s[f.start..f.end].ends_with(b"Do"))
        .filter_map(|(f, _)| draws(&s[f.start..f.end]).pop().map(|d| d.0))
        .collect();
    // von hinten nach vorn, damit die Byte-Positionen davor gültig bleiben
    todo.sort_by_key(|(f, _)| std::cmp::Reverse(f.start));
    // kaputter Stream kann verschachtelte Bereiche liefern → nicht schneiden
    if todo.windows(2).any(|w| w[1].0.end > w[0].0.start) {
        return Err("OBJEKTE_UEBERLAPPEN".into());
    }
    for (f, m) in todo {
        match m {
            None => drop(s.splice(f.start..f.end, *b" ")),
            Some((pre, post)) => {
                s.splice(f.end..f.end, post);
                s.splice(f.start..f.start, pre);
            }
        }
    }
    // neuer Stream statt Überschreiben: Streams können zwischen Seiten geteilt sein; der alte fällt beim Speichern weg
    let stream = doc.add_stream(&mupdf::Buffer::from_bytes(&s).map_err(err)?, None, false).map_err(err)?;
    page.object().dict_put("Contents", stream).map_err(err)?;
    if todo_deletes(edits) {
        page.object().dict_delete("Thumb").map_err(err)?; // Vorschaubild zeigte das Gelöschte weiter
    }
    drop_unused(doc, index, &s, &gone).map_err(err)
}

fn todo_deletes(edits: &[Edit]) -> bool {
    edits.iter().any(|e| e.matrix.is_none())
}

/// Von einem Stream gezeichnete XObjects (Objektnummern), auch über Formulare; ohne eigene Ressourcen erben sie `res`.
fn drawn(res: &Option<PdfObject>, s: &[u8], out: &mut HashSet<i32>) -> Result<(), Error> {
    let Some(xobjects) = res.as_ref().map(|r| r.get_dict("XObject")).transpose()?.flatten() else { return Ok(()) };
    for (name, ..) in draws(s) {
        let Some(x) = xobjects.get_dict(String::from_utf8_lossy(&name).as_ref())? else { continue };
        // `insert` bricht auch Zyklen ab
        if x.is_indirect()? && out.insert(x.as_indirect()?) && x.get_dict("Subtype")?.is_some_and(|t| t.as_name().is_ok_and(|t| t == b"Form")) {
            let own = x.get_dict("Resources")?.or_else(|| res.clone());
            drawn(&own, &x.read_stream()?, out)?;
        }
    }
    Ok(())
}

/// Nach dem Löschen: XObjects, die die Seite nicht mehr zeichnet, aus ihren Ressourcen nehmen – sonst blieben die
/// Bilddaten in der Datei. Zeichnet sie keine Seite mehr, auch aus allen geteilten und geerbten Ressourcen.
fn drop_unused(doc: &PdfDocument, index: i32, s: &[u8], gone: &[Vec<u8>]) -> Result<(), Error> {
    let mut obj = doc.find_page(index)?;
    let res = obj.get_dict_inheritable("Resources")?;
    let Some(res) = res else { return Ok(()) };
    let Some(xobjects) = res.get_dict("XObject")? else { return Ok(()) };
    let mut here = HashSet::new();
    drawn(&Some(res.clone()), s, &mut here)?;
    let mut unused = Vec::new();
    for name in gone {
        let name = String::from_utf8_lossy(name).into_owned();
        if let Some(x) = xobjects.get_dict(name.as_str())? {
            if x.is_indirect()? && !here.contains(&x.as_indirect()?) {
                unused.push((name, x.as_indirect()?));
            }
        }
    }
    if unused.is_empty() {
        return Ok(());
    }
    // die eigene Seite bekommt Kopien: Ressourcen anderer Seiten bleiben unberührt
    let mut xobjects = xobjects.copy_dict()?;
    for (name, _) in &unused {
        xobjects.dict_delete(name.as_str())?;
    }
    let mut res = res.copy_dict()?;
    res.dict_put("XObject", xobjects)?;
    obj.dict_put("Resources", res)?;

    let mut used = HashSet::new();
    for i in 0..doc.page_count()? {
        let page = doc.load_pdf_page(i)?;
        drawn(&page.object().get_dict_inheritable("Resources")?, &contents(&page)?, &mut used)?;
    }
    let dead: HashSet<i32> = unused.into_iter().map(|u| u.1).filter(|n| !used.contains(n)).collect();
    if dead.is_empty() {
        return Ok(());
    }
    for i in 0..doc.page_count()? {
        let mut node = Some(doc.find_page(i)?);
        for _ in 0..64 {
            let Some(n) = node else { break };
            if let Some(mut x) = n.get_dict("Resources")?.map(|r| r.get_dict("XObject")).transpose()?.flatten() {
                for k in (0..x.dict_len()? as i32).rev() {
                    let (Some(key), Some(v)) = (x.get_dict_key(k)?, x.get_dict_val(k)?) else { continue };
                    if v.is_indirect()? && dead.contains(&v.as_indirect()?) {
                        x.dict_delete(String::from_utf8_lossy(&key.as_name()?).as_ref())?;
                    }
                }
            }
            node = n.get_dict("Parent")?;
        }
    }
    Ok(())
}

/// Seite bei App-Höhe `y` zerschneiden und um `dy` weiße Fläche verlängern: Inhalt unterhalb und fremde Annotationen
/// darunter rücken mit. Originalinhalt wird ein Formular-XObject, zweimal gezeichnet (oben geklippt, unten verschoben).
// Sprungziele dorthin rücken ebenfalls mit.
// ponytail: danach ist Ebene 1 ein Block (Objekte nicht wählbar, Text nicht mehr einzeln bearbeitbar) – Upgrade: Content-Stream je Objekt teilen statt kapseln.
pub(crate) fn space(doc: &mut PdfDocument, index: i32, y: f32, dy: f32) -> Result<(), String> {
    let err = |e: Error| e.to_string();
    let page = doc.load_pdf_page(index).map_err(err)?;
    let b = page.bounds().map_err(err)?;
    let (w, h) = (b.x1 - b.x0, b.y1 - b.y0);
    if !(y.is_finite() && dy.is_finite() && (0.0..h).contains(&y) && dy >= 1.0 && h + dy <= 14_400.0) {
        return Err("UNGUELTIGER_PLATZ".into());
    }
    let m = mul(&page.ctm().map_err(err)?, &Matrix::new_translate(-b.x0, -b.y0));
    let inv = m.invert().ok_or("SEITE_NICHT_UMKEHRBAR")?;
    let to_pdf = |x: f32, y: f32| inv.transform_xy(x, y);
    // Verschiebung im PDF-Raum (Konjugat einer Translation ist eine Translation)
    let (o, s) = (to_pdf(0.0, 0.0), to_pdf(0.0, dy));
    let (tx, ty) = (s.0 - o.0, s.1 - o.1);
    let poly = |y0: f32, y1: f32| {
        let p: Vec<_> = [(0.0, y0), (w, y0), (w, y1), (0.0, y1)].iter().map(|&(x, y)| to_pdf(x, y)).collect();
        format!("{} {} m {} {} l {} {} l {} {} l h W n", p[0].0, p[0].1, p[1].0, p[1].1, p[2].0, p[2].1, p[3].0, p[3].1)
    };
    let pdf_rect = |y1: f32| {
        let p = [to_pdf(0.0, 0.0), to_pdf(w, y1)];
        [p[0].0.min(p[1].0), p[0].1.min(p[1].1), p[0].0.max(p[1].0), p[0].1.max(p[1].1)]
    };
    let num_array = |doc: &PdfDocument, v: &[f32]| -> Result<PdfObject, Error> {
        let mut a = doc.new_array()?;
        for &x in v {
            a.array_push(PdfObject::new_real(x)?)?;
        }
        Ok(a)
    };

    let mut obj = page.object();
    let old = pdf_rect(h);
    let mut form = doc.new_dict().map_err(err)?;
    form.dict_put("Type", PdfObject::new_name("XObject").map_err(err)?).map_err(err)?;
    form.dict_put("Subtype", PdfObject::new_name("Form").map_err(err)?).map_err(err)?;
    form.dict_put("BBox", num_array(doc, &old).map_err(err)?).map_err(err)?;
    if let Some(r) = obj.get_dict_inheritable("Resources").map_err(err)? {
        form.dict_put("Resources", r).map_err(err)?;
    }
    form.dict_put(SPACE_KEY, PdfObject::new_bool(true)).map_err(err)?;
    let body = contents(&page).map_err(err)?;
    let x = doc.add_stream(&mupdf::Buffer::from_bytes(&body).map_err(err)?, Some(&form), false).map_err(err)?;
    let mut xo = doc.new_dict().map_err(err)?;
    xo.dict_put(SPACE_KEY, x).map_err(err)?;
    let mut res = doc.new_dict().map_err(err)?;
    res.dict_put("XObject", xo).map_err(err)?;
    obj.dict_put("Resources", res).map_err(err)?;
    let s = format!("q {} /PNSpace Do Q\nq 1 0 0 1 {tx} {ty} cm {} /PNSpace Do Q\n", poly(0.0, y), poly(y, h));
    let stream = doc.add_stream(&mupdf::Buffer::from_bytes(s.as_bytes()).map_err(err)?, None, false).map_err(err)?;
    obj.dict_put("Contents", stream).map_err(err)?;
    let new = pdf_rect(h + dy);
    for k in ["MediaBox", "CropBox"] {
        obj.dict_put(k, num_array(doc, &new).map_err(err)?).map_err(err)?;
    }
    for k in ["TrimBox", "BleedBox", "ArtBox"] {
        obj.dict_delete(k).map_err(err)?;
    }

    shift_dests(doc, &obj, &m, y, (tx, ty)).map_err(err)?;

    // Annotationen mit Oberkante ab `y` verschieben (alle Koordinaten-Arrays sind x/y-Paare)
    let Some(annots) = obj.get_dict("Annots").map_err(err)? else { return Ok(()) };
    let shift = |a: &mut PdfObject| -> Result<(), Error> {
        for i in 0..a.len()? as i32 {
            let Some(v) = a.get_array(i)? else { continue };
            if v.is_number()? {
                a.array_put(i, PdfObject::new_real(v.as_float()? + if i % 2 == 0 { tx } else { ty })?)?;
            }
        }
        Ok(())
    };
    for i in 0..annots.len().map_err(err)? as i32 {
        let Some(an) = annots.get_array(i).map_err(err)? else { continue };
        let Some(r) = an.get_dict("Rect").map_err(err)? else { continue };
        let v: Vec<f32> = (0..4).filter_map(|j| r.get_array(j).ok()?.and_then(|v| v.as_float().ok())).collect();
        let [x0, y0, x1, y1] = v[..] else { continue };
        let top = [(x0, y0), (x1, y0), (x0, y1), (x1, y1)].iter().map(|&(x, y)| m.transform_xy(x, y).1).fold(f32::MAX, f32::min);
        if top < y {
            continue;
        }
        for k in ["Rect", "QuadPoints", "Vertices", "L", "CL"] {
            if let Some(mut a) = an.get_dict(k).map_err(err)? {
                shift(&mut a).map_err(err)?;
            }
        }
        if let Some(ink) = an.get_dict("InkList").map_err(err)? {
            for j in 0..ink.len().map_err(err)? as i32 {
                if let Some(mut s) = ink.get_array(j).map_err(err)? {
                    shift(&mut s).map_err(err)?;
                }
            }
        }
    }
    Ok(())
}

/// Sprungziele (Links, Lesezeichen, benannte Ziele, Öffnen-Aktion) auf Seite `page` ab App-Höhe `y` um `t` verschieben.
fn shift_dests(doc: &PdfDocument, page: &PdfObject, m: &Matrix, y: f32, t: (f32, f32)) -> Result<(), Error> {
    let mut found = Vec::new();
    let catalog = doc.catalog()?;
    // Link, Lesezeichen: `/Dest` oder GoTo-Aktion
    let of = |o: &PdfObject, found: &mut Vec<PdfObject>| -> Result<(), Error> {
        found.extend(o.get_dict("Dest")?);
        if let Some(a) = o.get_dict("A")? {
            found.extend(a.get_dict("D")?);
        }
        Ok(())
    };
    for i in 0..doc.page_count()? {
        let Some(annots) = doc.find_page(i)?.get_dict("Annots")? else { continue };
        for j in 0..annots.len()? as i32 {
            if let Some(a) = annots.get_array(j)? {
                of(&a, &mut found)?;
            }
        }
    }
    for (_, node) in crate::notebook::nodes(doc)? {
        of(&node, &mut found)?;
    }
    found.extend(catalog.get_dict("OpenAction")?);
    if let Some(d) = catalog.get_dict("Dests")? {
        for i in 0..d.dict_len()? as i32 {
            found.extend(d.get_dict_val(i)?);
        }
    }
    let mut tree: Vec<PdfObject> = catalog.get_dict("Names")?.map(|n| n.get_dict("Dests")).transpose()?.flatten().into_iter().collect();
    let mut seen = HashSet::new();
    while let Some(n) = tree.pop() {
        if n.is_indirect()? && !seen.insert(n.as_indirect()?) {
            continue;
        }
        if let Some(k) = n.get_dict("Kids")? {
            for i in 0..k.len()? as i32 {
                tree.extend(k.get_array(i)?);
            }
        }
        if let Some(k) = n.get_dict("Names")? {
            for i in (1..k.len()? as i32).step_by(2) {
                found.extend(k.get_array(i)?);
            }
        }
    }

    let page = page.as_indirect()?;
    let mut done = HashSet::new();
    for mut d in found {
        if d.is_dict()? {
            let Some(inner) = d.get_dict("D")? else { continue };
            d = inner;
        }
        // dasselbe Array kann mehrfach erreichbar sein → nur einmal verschieben
        if !d.is_array()? || (d.is_indirect()? && !done.insert(d.as_indirect()?)) {
            continue;
        }
        let Some(first) = d.get_array(0)? else { continue };
        if !first.is_indirect()? || first.as_indirect()? != page {
            continue;
        }
        let kind = d.get_array(1)?.map(|k| k.as_name()).transpose()?.unwrap_or_default();
        // Stellen der x- und y-Werte je Zielart
        let (xs, ys): (&[i32], &[i32]) = match kind.as_slice() {
            b"XYZ" => (&[2], &[3]),
            b"FitH" | b"FitBH" => (&[], &[2]),
            b"FitR" => (&[2, 4], &[3, 5]),
            _ => continue,
        };
        let num = |d: &PdfObject, i: i32| -> Result<Option<f32>, Error> {
            Ok(d.get_array(i)?.filter(|v| v.is_number().unwrap_or(false)).map(|v| v.as_float()).transpose()?)
        };
        let Some(top) = num(&d, ys[ys.len() - 1])? else { continue };
        let left = xs.first().map(|&i| num(&d, i)).transpose()?.flatten().unwrap_or(0.0);
        // Rundung: das Ziel genau auf der Schnittlinie rückt mit
        if m.transform_xy(left, top).1 < y - 0.01 {
            continue;
        }
        for (ks, by) in [(xs, t.0), (ys, t.1)] {
            for &k in ks {
                if let Some(v) = num(&d, k)?.filter(|_| by != 0.0) {
                    d.array_put(k, PdfObject::new_real(v + by)?)?;
                }
            }
        }
    }
    Ok(())
}

/// Bereich `rect` (App-Koordinaten) schwärzen: MuPDF-Redaction entfernt Text, Bildpixel und ganz überdeckte Vektorgrafik
/// darunter aus dem Seiteninhalt und zeichnet ein schwarzes Rechteck. Beim Speichern (Vollschreiben, garbage) bleibt
/// vom alten Inhalt nichts in der Datei; rückgängig nur per Undo vor dem Speichern.
pub(crate) fn redact(doc: &mut PdfDocument, index: i32, rect: [f32; 4]) -> Result<(), String> {
    let [x0, y0, x1, y1] = rect;
    if !(rect.iter().all(|v| v.is_finite()) && x1 > x0 && y1 > y0) {
        return Err("UNGUELTIGER_BEREICH".into());
    }
    let err = |e: Error| e.to_string();
    remove_annots(doc, index, rect).map_err(err)?;
    redact_page(doc, index, &[rect], 0)?;
    doc.find_page(index).map_err(err)?.dict_delete("Thumb").map_err(err)?;
    // eine Markdown-Seite trägt ihren Quelltext mit – der enthielte das Geschwärzte weiter
    doc.find_page(index).map_err(err)?.dict_delete(crate::notebook::MD_KEY).map_err(err)
}

/// Voller Feldname (`/T` entlang `/Parent`).
fn field_name(node: &PdfObject) -> Result<String, Error> {
    let mut parts = Vec::new();
    let mut next = Some(node.clone());
    for _ in 0..32 {
        let Some(n) = next else { break };
        if let Some(t) = n.get_dict("T")? {
            parts.push(t.as_string()?);
        }
        next = n.get_dict("Parent")?;
    }
    parts.reverse();
    Ok(parts.join("."))
}

/// Formularfelder und fremde Anmerkungen, die `rect` schneiden, ganz entfernen: ihr Wert bzw. Text liegt nicht im
/// Seiteninhalt. Ein Feld fällt mit allen Widgets auf allen Seiten. Links übernimmt die Redaction selbst.
fn remove_annots(doc: &mut PdfDocument, index: i32, [x0, y0, x1, y1]: [f32; 4]) -> Result<(), Error> {
    let kind = |a: &PdfObject| -> Result<Vec<u8>, Error> { a.get_dict("Subtype")?.map_or(Ok(Vec::new()), |s| s.as_name()) };
    let num = |a: &PdfObject| -> Result<i32, Error> { if a.is_indirect()? { a.as_indirect() } else { Ok(0) } };
    let page = doc.load_pdf_page(index)?;
    let b = page.bounds()?;
    let m = mul(&page.ctm()?, &Matrix::new_translate(-b.x0, -b.y0));
    let (mut names, mut widgets, mut others) = (HashSet::new(), HashSet::new(), HashSet::new());
    if let Some(mut annots) = page.object().get_dict("Annots")? {
        for i in (0..annots.len()? as i32).rev() {
            let Some(a) = annots.get_array(i)? else { continue };
            let sub = kind(&a)?;
            if sub == b"Link" || sub == b"Popup" {
                continue;
            }
            let Some(r) = a.get_dict("Rect")? else { continue };
            let v: Vec<f32> = (0..4).filter_map(|j| r.get_array(j).ok()?.and_then(|v| v.as_float().ok())).collect();
            let [a0, b0, a1, b1] = v[..] else { continue };
            let r = bounds(&[(a0, b0), (a1, b0), (a0, b1), (a1, b1)], &m, 0.0);
            if !(r.x0 < x1 && r.x1 > x0 && r.y0 < y1 && r.y1 > y0) {
                continue;
            }
            if sub == b"Widget" {
                let name = field_name(&a)?;
                if name.is_empty() {
                    widgets.insert(num(&a)?);
                } else {
                    names.insert(name);
                }
            } else {
                others.extend(a.get_dict("Popup")?.map(|p| num(&p)).transpose()?);
                others.insert(num(&a)?);
                annots.array_delete(i)?;
            }
        }
    }
    let count = doc.page_count()?;
    for p in 0..count {
        let Some(mut annots) = doc.find_page(p)?.get_dict("Annots")? else { continue };
        let mut hit = Vec::new();
        for i in (0..annots.len()? as i32).rev() {
            let Some(a) = annots.get_array(i)? else { continue };
            let n = num(&a)?;
            if n != 0 && others.contains(&n) {
                annots.array_delete(i)?;
            } else if kind(&a)? == b"Widget" && (widgets.contains(&n) || names.contains(&field_name(&a)?)) {
                hit.push(n);
            }
        }
        for xref in hit {
            // Werte auch an übergeordneten Knoten weg – die bleiben bei verschachtelten Feldern bestehen
            let mut node = doc.new_indirect(xref, 0)?.resolve()?;
            for _ in 0..32 {
                let Some(mut n) = node else { break };
                for k in ["V", "DV", "RV", "AP"] {
                    n.dict_delete(k)?;
                }
                node = n.get_dict("Parent")?;
            }
            // trägt das Widget selbst aus Feldern und Seite aus; ohne Feldtyp kennt MuPDF es nicht
            let _ = crate::form::delete(doc, p, xref);
            if let Some(mut annots) = doc.find_page(p)?.get_dict("Annots")? {
                for i in (0..annots.len()? as i32).rev() {
                    if annots.get_array(i)?.map(|a| num(&a)).transpose()? == Some(xref) {
                        annots.array_delete(i)?;
                    }
                }
            }
            others.insert(xref);
        }
    }
    if !(names.is_empty() && widgets.is_empty()) {
        if let Some(mut form) = doc.catalog()?.get_dict("AcroForm")? {
            form.dict_delete("XFA")?; // XFA-Daten wiederholen die Feldwerte
        }
    }
    // Objekt selbst löschen: Antworten, Strukturbaum o. Ä. hielten es sonst in der Datei
    for n in others.into_iter().filter(|&n| n != 0) {
        doc.delete_object(n)?;
    }
    Ok(())
}

/// Schlüssel am Formular aus „Platz einfügen“. Bleibt erhalten, auch wenn die Redaction das Formular umbenennt
/// (ältere Dateien: nur am Namen `PNSpace` erkennbar).
const SPACE_KEY: &str = "PNSpace";
const MAX_NESTED: usize = 16;

fn redact_page(doc: &mut PdfDocument, index: i32, rects: &[[f32; 4]], depth: usize) -> Result<(), String> {
    let err = |e: Error| e.to_string();
    redact_copies(doc, index, rects, depth)?;
    let mut page = doc.load_pdf_page(index).map_err(err)?;
    // App-Koordinaten = Seitenkoordinaten (nach Drehung) minus Ursprung der Seitenbox
    let b = page.bounds().map_err(err)?;
    for &[x0, y0, x1, y1] in rects {
        page.add_redact_annotation(Rect::new(x0 + b.x0, y0 + b.y0, x1 + b.x0, y1 + b.y0)).map_err(err)?;
    }
    let opts = mupdf::pdf::PdfRedactOptions { black_boxes: depth == 0, ..mupdf::pdf::PdfRedactOptions::pymupdf_default() };
    page.apply_redactions_with_options(opts).map_err(err)?;
    Ok(())
}

/// „Platz einfügen“ zeichnet den alten Seiteninhalt als Formular zweimal, jeweils zur Hälfte weggeclippt. MuPDF
/// schwärzt nur je gezeichnete Kopie, der weggeclippte Teil der anderen behielte den Inhalt. Deshalb zuerst im
/// Formular selbst schwärzen: an der Stelle, die die sichtbare Kopie dort zeigt (rekursiv bei mehrfachem Platz).
fn redact_copies(doc: &mut PdfDocument, index: i32, rects: &[[f32; 4]], depth: usize) -> Result<(), String> {
    let err = |e: Error| e.to_string();
    let page = doc.load_pdf_page(index).map_err(err)?;
    let Some(res) = page.object().get_dict_inheritable("Resources").map_err(err)? else { return Ok(()) };
    let Some(xobjects) = res.get_dict("XObject").map_err(err)? else { return Ok(()) };
    let mut forms = Vec::new();
    for i in 0..xobjects.dict_len().map_err(err)? as i32 {
        let Some(key) = xobjects.get_dict_key(i).map_err(err)? else { continue };
        let name = key.as_name().map_err(err)?;
        let Some(x) = xobjects.get_dict_val(i).map_err(err)? else { continue };
        if name == SPACE_KEY.as_bytes() || x.get_dict(SPACE_KEY).map_err(err)?.is_some() {
            forms.push((name, x));
        }
    }
    if forms.is_empty() {
        return Ok(());
    }
    if depth >= MAX_NESTED {
        return Err("SEITE_NICHT_BEARBEITBAR".into());
    }
    let b = page.bounds().map_err(err)?;
    let to_pdf = mul(&page.ctm().map_err(err)?, &Matrix::new_translate(-b.x0, -b.y0)).invert().ok_or("SEITE_NICHT_UMKEHRBAR")?;
    let areas: Vec<Rect> = rects.iter().map(|&[x0, y0, x1, y1]| bounds(&[(x0, y0), (x1, y0), (x0, y1), (x1, y1)], &to_pdf, 0.0)).collect();
    let draws = draws(&contents(&page).map_err(err)?);
    // Bereiche im Koordinatenraum der Formulare, je Kopie auf deren Clip beschränkt. Alle Formulare einer Seite
    // sind Fassungen desselben alten Inhalts (nach einer Schwärzung je Kopie eines): jeder Bereich gilt für alle.
    let mut src = Vec::new();
    for (name, ctm, clip) in &draws {
        if !forms.iter().any(|f| &f.0 == name) {
            continue;
        }
        for a in &areas {
            let c = Rect::new(a.x0.max(clip.x0), a.y0.max(clip.y0), a.x1.min(clip.x1), a.y1.min(clip.y1));
            if c.x1 > c.x0 && c.y1 > c.y0 {
                let inv = ctm.invert().ok_or("SEITE_NICHT_BEARBEITBAR")?;
                src.push(bounds(&[(c.x0, c.y0), (c.x1, c.y0), (c.x0, c.y1), (c.x1, c.y1)], &inv, 0.0));
            }
        }
    }
    if src.is_empty() {
        return Ok(());
    }
    let mut changed = Vec::new();
    for (name, form) in forms {
        changed.push((name, redact_form(doc, &form, &src, depth)?));
    }
    // Ressourcen kopieren: sie können geteilt oder geerbt sein
    let mut xobjects = xobjects.copy_dict().map_err(err)?;
    for (name, form) in changed {
        xobjects.dict_put(std::str::from_utf8(&name).map_err(|e| e.to_string())?, form).map_err(err)?;
    }
    let mut res = res.copy_dict().map_err(err)?;
    res.dict_put("XObject", xobjects).map_err(err)?;
    page.object().dict_put("Resources", res).map_err(err)
}

/// Neues Formular = `form` ohne den Inhalt in `areas` (Formularraum). Geschwärzt wird auf einer Hilfsseite.
fn redact_form(doc: &mut PdfDocument, form: &PdfObject, areas: &[Rect], depth: usize) -> Result<PdfObject, String> {
    let err = |e: Error| e.to_string();
    let bad = || "SEITE_NICHT_BEARBEITBAR".to_string();
    let bbox = form.get_dict("BBox").map_err(err)?.ok_or_else(bad)?;
    let body = form.read_stream().map_err(err)?;
    let at = doc.page_count().map_err(err)?;
    let page = doc.new_page_at(at, mupdf::Size::new(1.0, 1.0)).map_err(err)?;
    let mut obj = page.object();
    obj.dict_put("MediaBox", bbox).map_err(err)?;
    obj.dict_delete("CropBox").map_err(err)?;
    if let Some(r) = form.get_dict("Resources").map_err(err)? {
        obj.dict_put("Resources", r.copy_dict().map_err(err)?).map_err(err)?;
    }
    let stream = doc.add_stream(&mupdf::Buffer::from_bytes(&body).map_err(err)?, None, false).map_err(err)?;
    obj.dict_put("Contents", stream).map_err(err)?;

    let page = doc.load_pdf_page(at).map_err(err)?;
    let b = page.bounds().map_err(err)?;
    let m = mul(&page.ctm().map_err(err)?, &Matrix::new_translate(-b.x0, -b.y0));
    let rects: Vec<[f32; 4]> = areas
        .iter()
        .map(|a| {
            let r = bounds(&[(a.x0, a.y0), (a.x1, a.y0), (a.x0, a.y1), (a.x1, a.y1)], &m, 0.0);
            [r.x0, r.y0, r.x1, r.y1]
        })
        .collect();
    redact_page(doc, at, &rects, depth + 1)?;

    let page = doc.load_pdf_page(at).map_err(err)?;
    let body = contents(&page).map_err(err)?;
    let mut dict = form.resolve().map_err(err)?.ok_or_else(bad)?.copy_dict().map_err(err)?;
    for k in ["Length", "Filter", "DecodeParms"] {
        dict.dict_delete(k).map_err(err)?;
    }
    if let Some(r) = page.object().get_dict("Resources").map_err(err)? {
        dict.dict_put("Resources", r).map_err(err)?;
    }
    let num = page.object().as_indirect().map_err(err)?;
    doc.delete_page(at).map_err(err)?;
    doc.delete_object(num).map_err(err)?;
    doc.add_stream(&mupdf::Buffer::from_bytes(&body).map_err(err)?, Some(&dict), false).map_err(err)
}

/// Alle `Do` eines Streams: Name, CTM und Clip-Bereich (Seitenraum, bei schrägen Pfaden deren Hülle).
fn draws(s: &[u8]) -> Vec<(Vec<u8>, Matrix, Rect)> {
    let mut ctm = Matrix::IDENTITY;
    let mut clip = Rect::new(f32::MIN, f32::MIN, f32::MAX, f32::MAX);
    let mut stack = Vec::new();
    let (mut path, mut clipping) = (Vec::new(), false);
    let mut out = Vec::new();
    for op in ops(s) {
        let n: Vec<f32> = op.args.iter().filter_map(|a| if let Arg::Num(v) = a { Some(*v) } else { None }).collect();
        match op.name {
            b"q" => stack.push((ctm.clone(), clip)),
            b"Q" => {
                if let Some(v) = stack.pop() {
                    (ctm, clip) = v;
                }
            }
            b"cm" => {
                if let [a, b, c, d, e, f] = n[..] {
                    ctm = mul(&Matrix::new(a, b, c, d, e, f), &ctm);
                }
            }
            b"m" | b"l" | b"c" | b"v" | b"y" => path.extend(n.chunks_exact(2).map(|p| ctm.transform_xy(p[0], p[1]))),
            b"re" => {
                if let [x, y, w, h] = n[..] {
                    path.extend([(x, y), (x + w, y), (x, y + h), (x + w, y + h)].map(|(x, y)| ctm.transform_xy(x, y)));
                }
            }
            b"W" | b"W*" => clipping = true,
            b"S" | b"s" | b"f" | b"F" | b"f*" | b"B" | b"B*" | b"b" | b"b*" | b"n" => {
                if clipping && !path.is_empty() {
                    let p = bounds(&path, &Matrix::IDENTITY, 0.0);
                    clip = Rect::new(clip.x0.max(p.x0), clip.y0.max(p.y0), clip.x1.min(p.x1), clip.y1.min(p.y1));
                }
                path.clear();
                clipping = false;
            }
            b"Do" => {
                if let Some(Arg::Name(name)) = op.args.first() {
                    out.push((name.clone(), ctm.clone(), clip));
                }
            }
            _ => {}
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokenizer_robust() {
        let s = b"q (a Do \\) (c) ) Tj <</A [1 2]>> BDC %Q Q\n 1 0 0 1 5 6 cm BI /W 1 /H 1 ID \x00EI\x01 EI Q (unclosed";
        let names: Vec<_> = ops(s).iter().map(|o| String::from_utf8_lossy(o.name).into_owned()).collect();
        assert_eq!(names, ["q", "Tj", "BDC", "cm", "BI", "Q"]);
        let cm = &ops(s)[3];
        assert_eq!(cm.args, [1.0, 0.0, 0.0, 1.0, 5.0, 6.0].map(Arg::Num));
        assert!(std::str::from_utf8(&s[cm.start..cm.end]).unwrap().starts_with("1 0 0 1"));
        // kaputte Eingabe: kein Absturz, keine Endlosschleife
        for bad in [&b")>>]}{"[..], b"<", b"(", b"BI", b"BI ID", b"/", b"%"] {
            ops(bad);
        }
    }

    fn doc_with(content: &[u8]) -> PdfDocument {
        let mut d = PdfDocument::new();
        let page = d.new_page(mupdf::Size::new(200.0, 100.0)).unwrap();
        let stream = d.add_stream(&mupdf::Buffer::from_bytes(content).unwrap(), None, false).unwrap();
        page.object().dict_put("Contents", stream).unwrap();
        d
    }

    fn near(a: [f32; 4], b: [f32; 4]) -> bool {
        a.iter().zip(b).all(|(x, y)| (x - y).abs() < 0.01)
    }

    #[test]
    fn pfade_finden_verschieben_skalieren_loeschen() {
        // Rechteck 10..60 × 10..30 im PDF-Raum (y nach oben) → App: y = 100 − y; Clip-Pfad und Text zählen nicht, die Linie endet am Clip
        let mut d = doc_with(b"0 0 200 100 re W n 1 0 0 rg 10 10 50 20 re f BT /F1 12 Tf (x) Tj ET 2 w 0 50 m 100 50 l S");
        let b = boxes(&d, 0).unwrap();
        assert_eq!(b.len(), 2);
        assert!(near(b[0], [10.0, 70.0, 60.0, 90.0]), "{b:?}");
        assert!(near(b[1], [0.0, 49.0, 101.0, 51.0]), "{b:?}");

        // verschieben um (5, −7), Linie um ihre linke obere Ecke verdoppeln
        let m = |v: [f32; 6]| Edit { index: 0, matrix: Some(v) };
        edit(&mut d, 0, &[m([1.0, 0.0, 0.0, 1.0, 5.0, -7.0]), Edit { index: 1, matrix: Some([2.0, 0.0, 0.0, 2.0, 1.0, -49.0]) }]).unwrap();
        let b = boxes(&d, 0).unwrap();
        assert!(near(b[0], [15.0, 63.0, 65.0, 83.0]), "{b:?}");
        assert!(near(b[1], [0.0, 49.0, 200.0, 53.0]), "{b:?}");

        // nach Speichern/Öffnen gleich, Stream enthält jedes Objekt genau einmal
        let mut d = PdfDocument::from_bytes(&crate::pdf::to_bytes(&d).unwrap()).unwrap();
        assert!(near(boxes(&d, 0).unwrap()[0], [15.0, 63.0, 65.0, 83.0]));
        let s = contents(&d.load_pdf_page(0).unwrap()).unwrap();
        assert_eq!(String::from_utf8_lossy(&s).matches(" re f").count(), 1);

        edit(&mut d, 0, &[Edit { index: 0, matrix: None }]).unwrap();
        let b = boxes(&d, 0).unwrap();
        assert_eq!(b.len(), 1);
        assert!(near(b[0], [0.0, 49.0, 200.0, 53.0]));
        assert!(page_text(&d).contains('x'), "Text bleibt");

        // ungültig: fremder Index, doppelt, singuläre Matrix
        assert!(edit(&mut d, 0, &[Edit { index: 5, matrix: None }]).is_err());
        assert!(edit(&mut d, 0, &[Edit { index: 0, matrix: None }, Edit { index: 0, matrix: None }]).is_err());
        assert!(edit(&mut d, 0, &[m([0.0; 6])]).is_err());
        assert!(edit(&mut d, 1, &[]).is_err());
    }

    #[test]
    fn seitengrosse_objekte_nicht_waehlbar() {
        // Seite 200 × 100: Hintergrund, seitengroßer Rahmen, ragt über die Seite; erst das letzte Rechteck ist wählbar
        let mut d = doc_with(b"1 0 0 rg 0 0 200 100 re f 2 2 196 96 re S -50 -50 300 200 re f 10 10 50 20 re f");
        let b = boxes(&d, 0).unwrap();
        assert_eq!(b.len(), 1, "{b:?}");
        edit(&mut d, 0, &[Edit { index: 0, matrix: None }]).unwrap();
        let s = String::from_utf8(contents(&d.load_pdf_page(0).unwrap()).unwrap()).unwrap();
        assert!(!s.contains("10 10 50 20 re") && s.contains("0 0 200 100 re f"), "{s}");

        // seitengroßes Formular
        let mut d = doc_with(b"/F Do 10 10 50 20 re f");
        let mut form = d.new_dict().unwrap();
        form.dict_put("Subtype", PdfObject::new_name("Form").unwrap()).unwrap();
        let mut bbox = d.new_array().unwrap();
        for v in [0.0, 0.0, 200.0, 100.0] {
            bbox.array_push(PdfObject::new_real(v).unwrap()).unwrap();
        }
        form.dict_put("BBox", bbox).unwrap();
        let form = d.add_stream(&mupdf::Buffer::from_bytes(b"0 0 9 9 re f").unwrap(), Some(&form), false).unwrap();
        let mut xo = d.new_dict().unwrap();
        xo.dict_put("F", form).unwrap();
        let mut res = d.new_dict().unwrap();
        res.dict_put("XObject", xo).unwrap();
        d.find_page(0).unwrap().dict_put("Resources", res).unwrap();
        let b = boxes(&d, 0).unwrap();
        assert!(b.len() == 1 && near(b[0], [10.0, 70.0, 60.0, 90.0]), "{b:?}");
    }

    #[test]
    fn weisser_hintergrund_nicht_waehlbar() {
        let count = |s: &str| boxes(&doc_with(s.as_bytes()), 0).unwrap().len();
        for white in ["1 g", "1 1 1 rg", "0 0 0 0 k", "/DeviceGray cs 1 sc", "/DeviceRGB cs 1 1 1 scn", "1 g q 0 g Q"] {
            assert_eq!(count(&format!("{white} 10 10 50 20 re f")), 0, "{white}");
        }
        for farbig in ["", "0.5 g", "/Sep cs 1 scn", "1 g /DeviceRGB cs", "/Pattern cs /P1 scn", "1 g /GS0 gs"] {
            assert_eq!(count(&format!("{farbig} 10 10 50 20 re f")), 1, "{farbig}");
        }
        // mit Kontur wählbar; auf farbiger Fläche wählbar, daneben nicht
        assert_eq!(count("1 g 10 10 50 20 re B"), 1);
        assert_eq!(count("0 g 10 10 50 20 re f 1 g 20 15 10 10 re f 100 10 50 20 re f"), 2);
    }

    fn page_text(d: &PdfDocument) -> String {
        d.load_page(0).unwrap().to_text_page(mupdf::TextPageFlags::CLIP).unwrap().to_text().unwrap()
    }

    #[test]
    fn bild_auf_gedrehter_seite() {
        use mupdf::pdf::page::{InsertImageOptions, PageImageSource};
        let mut d = PdfDocument::new();
        let mut page = d.new_page(mupdf::Size::new(200.0, 100.0)).unwrap();
        let mut pix = mupdf::Pixmap::new_with_w_h(&mupdf::Colorspace::device_rgb(), 2, 2, false).unwrap();
        pix.clear_with(128).unwrap();
        let img = mupdf::Image::from_pixmap(&pix).unwrap();
        page.insert_image(&mut d, Rect::new(20.0, 10.0, 60.0, 30.0), PageImageSource::Image(&img), InsertImageOptions::default()).unwrap();
        page.set_rotation(90).unwrap();
        let b0 = boxes(&d, 0).unwrap();
        assert_eq!(b0.len(), 1);
        // App-Koordinaten der gedrehten Seite: Verschieben um (3, 4) verschiebt die Box genau so
        edit(&mut d, 0, &[Edit { index: 0, matrix: Some([1.0, 0.0, 0.0, 1.0, 3.0, 4.0]) }]).unwrap();
        let b1 = boxes(&d, 0).unwrap();
        assert!(near(b1[0], [b0[0][0] + 3.0, b0[0][1] + 4.0, b0[0][2] + 3.0, b0[0][3] + 4.0]), "{b0:?} → {b1:?}");
    }

    #[test]
    fn platz_einfuegen_zerschneidet_seite() {
        // Seite 200 × 100; Text „oben“ bei App-y ≈ 20, „unten“ bei App-y ≈ 80; Square-Annotation unten
        let mut d = doc_with(b"BT /Helv 10 Tf 10 78 Td (oben) Tj ET BT /Helv 10 Tf 10 18 Td (unten) Tj ET 0 0 1 rg 150 10 20 20 re f");
        let page = d.load_pdf_page(0).unwrap();
        let mut a = d.new_dict().unwrap();
        a.dict_put("Type", PdfObject::new_name("Annot").unwrap()).unwrap();
        a.dict_put("Subtype", PdfObject::new_name("Square").unwrap()).unwrap();
        let mut r = d.new_array().unwrap();
        for v in [100.0, 5.0, 120.0, 25.0] {
            r.array_push(PdfObject::new_real(v).unwrap()).unwrap();
        }
        a.dict_put("Rect", r).unwrap();
        let a = d.add_object(&a).unwrap();
        let mut arr = d.new_array().unwrap();
        arr.array_push(a).unwrap();
        page.object().dict_put("Annots", arr).unwrap();

        assert!(space(&mut d, 0, 50.0, 0.0).is_err());
        assert!(space(&mut d, 0, 50.0, 20_000.0).is_err());
        space(&mut d, 0, 50.0, 40.0).unwrap();
        assert_eq!(crate::pdf::page_sizes(&d).unwrap()[0], [200.0, 140.0]);
        // Text je einmal, „unten“ 40 tiefer, „oben“ unverändert
        let lines = crate::text::chars(&d, 0).unwrap();
        let y_of = |t: &str| lines.iter().filter(|l| l.text.contains(t)).map(|l| l.boxes[0][1]).collect::<Vec<_>>();
        let (o, u) = (y_of("oben"), y_of("unten"));
        assert_eq!((o.len(), u.len()), (1, 1), "Text doppelt: {lines:?}");
        assert!((o[0] - 12.0).abs() < 3.0 && (u[0] - 112.0).abs() < 3.0, "{o:?} {u:?}");
        // Annotation unterhalb der Schnittlinie rückt mit
        let r = d.load_pdf_page(0).unwrap().object().get_dict("Annots").unwrap().unwrap().get_array(0).unwrap().unwrap().get_dict("Rect").unwrap().unwrap();
        assert_eq!(r.get_array(1).unwrap().unwrap().as_float().unwrap(), -35.0);
        // die beiden Hälften des Seiteninhalts sind nicht wählbar, auch nicht nach Speichern/Öffnen
        let mut saved = PdfDocument::from_bytes(&crate::pdf::to_bytes(&d).unwrap()).unwrap();
        assert!(boxes(&saved, 0).unwrap().is_empty());
        assert_eq!(edit(&mut saved, 0, &[Edit { index: 0, matrix: None }]), Err("OBJEKT_NICHT_GEFUNDEN".into()));
        // Rechteck (Ebene 1) ist unten → rückt mit
        let png = crate::pdf::render_png(&d, 0, 1.0).unwrap();
        assert!(!png.is_empty());
        // zweiter Schnitt auf der geschnittenen Seite geht ebenfalls
        space(&mut d, 0, 10.0, 10.0).unwrap();
        assert_eq!(crate::pdf::page_sizes(&d).unwrap()[0], [200.0, 150.0]);
        let lines = crate::text::chars(&d, 0).unwrap();
        assert_eq!(lines.iter().filter(|l| l.text.contains("unten")).count(), 1);
    }

    /// Ganze gespeicherte Datei mit entpackten Streams.
    fn entpackt(d: &PdfDocument) -> String {
        let doc = PdfDocument::from_bytes(&crate::pdf::to_bytes(d).unwrap()).unwrap();
        let mut o = mupdf::pdf::PdfWriteOptions::default();
        o.set_decompress(true);
        let mut out = Vec::new();
        doc.write_to_with_options(&mut out, o).unwrap();
        String::from_utf8_lossy(&out).into_owned()
    }

    #[test]
    fn schwaerzen_nach_platz_einfuegen() {
        // App-y: „oben“ ≈ 20, „mitte“ ≈ 50, „unten“ ≈ 80; Schnitte bei 65 (+40) und 35 (+10)
        let src = b"BT /Helv 10 Tf 10 78 Td (oben) Tj ET BT /Helv 10 Tf 10 48 Td (mitte) Tj ET BT /Helv 10 Tf 10 18 Td (unten) Tj ET";
        let mut d = doc_with(src);
        space(&mut d, 0, 65.0, 40.0).unwrap();
        space(&mut d, 0, 35.0, 10.0).unwrap();
        // „unten“ jetzt bei ≈ 130, „mitte“ bei ≈ 60
        redact(&mut d, 0, [0.0, 120.0, 200.0, 135.0]).unwrap();
        let t = entpackt(&d);
        assert!(!t.contains("unten"), "{t}");
        assert!(t.contains("oben") && t.contains("mitte"), "{t}");
        // zweite Schwärzung auf derselben Seite (Formulare sind inzwischen umbenannt)
        redact(&mut d, 0, [0.0, 50.0, 200.0, 65.0]).unwrap();
        let t = entpackt(&d);
        assert!(!t.contains("mitte") && !t.contains("unten") && t.contains("oben"), "{t}");
        let chars = crate::text::chars(&d, 0).unwrap();
        assert!(chars.iter().any(|l| l.text.contains("oben")), "{chars:?}");
        redact(&mut d, 0, [0.0, 10.0, 200.0, 25.0]).unwrap();
        assert!(!entpackt(&d).contains("oben"));
        assert_eq!(d.page_count().unwrap(), 1);
    }

    #[test]
    fn schwaerzen_entfernt_markdown_quelltext() {
        let mut d = PdfDocument::new();
        d.new_page(mupdf::Size::new(595.0, 842.0)).unwrap();
        crate::notebook::render(&mut d, 0, "GEHEIMWORT", true, &[]).unwrap();
        assert!(entpackt(&d).contains("GEHEIMWORT"));
        redact(&mut d, 0, [0.0, 0.0, 595.0, 200.0]).unwrap();
        assert!(!entpackt(&d).contains("GEHEIMWORT"));
        assert_eq!(crate::notebook::markdown(&d, 0).unwrap(), None);
    }

    #[test]
    fn schwaerzen_entfernt_felder_und_anmerkungen() {
        // Feld „Konto“ mit zwei Widgets (eines außerhalb, auf Seite 2), Notiz im und eine neben dem Bereich
        let pdf = "%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [8 0 R] /DA (/Helv 0 Tf 0 g) >> >> endobj\n\
             2 0 obj << /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >> endobj\n\
             3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [5 0 R 9 0 R 10 0 R 11 0 R] >> endobj\n\
             4 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [6 0 R] >> endobj\n\
             5 0 obj << /Type /Annot /Subtype /Widget /Parent 8 0 R /Rect [10 170 100 190] /AP << /N 7 0 R >> >> endobj\n\
             6 0 obj << /Type /Annot /Subtype /Widget /Parent 8 0 R /Rect [10 100 100 120] /AP << /N 7 0 R >> >> endobj\n\
             7 0 obj << /Type /XObject /Subtype /Form /BBox [0 0 90 20] /Length 30 >> stream\nBT 2 2 Td (GEHEIMBILD) Tj ET\nendstream endobj\n\
             8 0 obj << /FT /Tx /T (Konto) /V (GEHEIMWERT) /DV (GEHEIMVOR) /Kids [5 0 R 6 0 R] >> endobj\n\
             9 0 obj << /Type /Annot /Subtype /Square /Rect [120 170 150 190] /Contents (GEHEIMNOTIZ) /Popup 10 0 R >> endobj\n\
             10 0 obj << /Type /Annot /Subtype /Popup /Rect [190 10 199 20] /Parent 9 0 R >> endobj\n\
             11 0 obj << /Type /Annot /Subtype /Square /Rect [10 10 30 30] /Contents (BLEIBT) >> endobj\n\
             trailer << /Root 1 0 R >>\n%%EOF\n";
        let mut d = PdfDocument::from_bytes(pdf.as_bytes()).unwrap();
        assert!(entpackt(&d).contains("GEHEIMWERT"));
        redact(&mut d, 0, [0.0, 0.0, 200.0, 40.0]).unwrap();
        let t = entpackt(&d);
        assert!(!t.contains("GEHEIM"), "{t}");
        assert!(t.contains("BLEIBT"), "{t}");
        assert_eq!(d.load_pdf_page(0).unwrap().annotations().count(), 1);
        assert_eq!(d.load_pdf_page(1).unwrap().widgets().count(), 0);
    }

    #[test]
    fn geloeschtes_bild_bleibt_nicht_in_den_ressourcen() {
        // Ressourcen vom Seitenbaum geerbt; Seite 2 zeichnet `seite2`
        let doc = |seite2: &str| {
            let pdf = format!(
                "%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n\
                 2 0 obj << /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /Resources << /XObject << /A 7 0 R >> >> >> endobj\n\
                 3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 5 0 R /Thumb 7 0 R >> endobj\n\
                 4 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 6 0 R >> endobj\n\
                 5 0 obj << /Length 20 >> stream\nq 9 0 0 9 0 0 cm /A Do Q\nendstream endobj\n\
                 6 0 obj << /Length 8 >> stream\n{seite2}\nendstream endobj\n\
                 7 0 obj << /Type /XObject /Subtype /Image /Width 10 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 10 >> stream\nGEHEIMBILD\nendstream endobj\n\
                 trailer << /Root 1 0 R >>\n%%EOF\n"
            );
            PdfDocument::from_bytes(pdf.as_bytes()).unwrap()
        };
        let weg = [Edit { index: 0, matrix: None }];
        let mut d = doc("0 0 m n");
        assert!(entpackt(&d).contains("GEHEIMBILD"));
        edit(&mut d, 0, &weg).unwrap();
        let t = entpackt(&d);
        assert!(!t.contains("GEHEIMBILD"), "{t}");

        // auf Seite 2 benutzt: dort bleibt es
        let mut d = doc("/A Do");
        edit(&mut d, 0, &weg).unwrap();
        assert_eq!(boxes(&d, 1).unwrap().len(), 1);
        assert!(entpackt(&d).contains("GEHEIMBILD"));
        assert!(d.find_page(0).unwrap().get_dict_inheritable("Resources").unwrap().unwrap().get_dict("XObject").unwrap().unwrap().get_dict("A").unwrap().is_none());
    }

    #[test]
    fn platz_einfuegen_schiebt_sprungziele_mit() {
        // Schnitt bei App-y 50 (PDF 50): Ziele bei PDF 18 rücken um 40 mit, bei 78 bleiben sie
        let pdf = "%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R /Dests << /alt [3 0 R /XYZ 0 18 0] >> /Names << /Dests << /Kids [8 0 R] >> >> /OpenAction [3 0 R /FitR 0 10 50 18] /Outlines 6 0 R >> endobj\n\
             2 0 obj << /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >> endobj\n\
             3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] >> endobj\n\
             4 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Annots [5 0 R] >> endobj\n\
             5 0 obj << /Type /Annot /Subtype /Link /Rect [0 0 9 9] /Dest 9 0 R >> endobj\n\
             6 0 obj << /Type /Outlines /First 7 0 R /Last 7 0 R /Count 1 >> endobj\n\
             7 0 obj << /Title (K) /Parent 6 0 R /A << /S /GoTo /D [3 0 R /FitH 18] >> >> endobj\n\
             8 0 obj << /Names [(neu) << /D 9 0 R >> (oben) [3 0 R /XYZ 0 78 0]] >> endobj\n\
             9 0 obj [3 0 R /XYZ null 18 null] endobj\n\
             trailer << /Root 1 0 R >>\n%%EOF\n";
        let mut d = PdfDocument::from_bytes(pdf.as_bytes()).unwrap();
        space(&mut d, 0, 50.0, 40.0).unwrap();
        let t = entpackt(&d);
        assert_eq!(t.matches("/XYZ 0 -22 0").count(), 1, "{t}");
        assert!(t.contains("/XYZ null -22 null") && t.contains("/FitH -22") && t.contains("/FitR 0 -30 50 -22") && t.contains("/XYZ 0 78 0"), "{t}");
    }

    #[test]
    fn schwaerzen_entfernt_text() {
        // „geheim“ bei App-y ≈ 20, „offen“ bei App-y ≈ 80
        let mut d = doc_with(b"BT /Helv 10 Tf 10 78 Td (geheim) Tj ET BT /Helv 10 Tf 10 18 Td (offen) Tj ET");
        assert!(redact(&mut d, 0, [5.0, 5.0, 5.0, 30.0]).is_err());
        redact(&mut d, 0, [5.0, 5.0, 150.0, 30.0]).unwrap();
        // gespeichert und neu geöffnet: Text weg, Rest bleibt, Bytes ohne das Wort
        let bytes = crate::pdf::to_bytes(&d).unwrap();
        let d2 = PdfDocument::from_bytes(&bytes).unwrap();
        let t = page_text(&d2);
        assert!(!t.contains("geheim") && t.contains("offen"), "{t}");
        let raw = contents(&d2.load_pdf_page(0).unwrap()).unwrap();
        assert!(!raw.windows(6).any(|w| w == b"geheim"), "{}", String::from_utf8_lossy(&raw));
        assert!(d2.load_pdf_page(0).unwrap().annotations().next().is_none(), "Redact-Annotation bleibt");
    }
}
