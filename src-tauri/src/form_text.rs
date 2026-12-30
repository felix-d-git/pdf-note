//! „Formular aus Text“: getippte Struktur → neue Seite(n) mit echten AcroForm-Feldern.
//! Syntax: `# Titel`, `___` Textfeld (`___{3}` mehrzeilig), `[ ]`/`[x]` Kästchen, `( )`/`(x)` Radio (eine Zeile = eine
//! Gruppe), `[A | B]` Auswahlliste, `{name=…}` hinter dem Feld. Alles Unvollständige bleibt Text.
use crate::form::{self, NewField};
use crate::pdf::OpResult;
use crate::text::{hex, substitute, Fonts};
use mupdf::pdf::{PdfAnnotationType, PdfDocument, PdfObject};
use mupdf::{Buffer, Error, Rect, Size};
use std::collections::HashSet;

const MAX_CHARS: usize = 20_000;
const MAX_FIELDS: usize = 200;
const MAX_PAGES: usize = 50;

const SIZE: f32 = 11.0;
/// Höhe einer Zeile und eines einzeiligen Felds
const ROW: f32 = 16.0;
const BOX: f32 = 11.0;
/// Breite eines `_` (Helvetica, 11 pt)
const UNDERSCORE: f32 = 6.1;

#[derive(Debug, PartialEq)]
enum Ctl {
    Text { chars: usize, lines: usize },
    Check(bool),
    Radio(bool),
    Combo(Vec<String>),
}

#[derive(Debug)]
struct Field {
    ctl: Ctl,
    /// Feldname (bei Radio: Gruppenname)
    name: String,
    /// Exportwert eines Radio-Knopfs
    state: String,
}

#[derive(Debug)]
enum Tok {
    Text(String),
    Field(Field),
}

fn flush(buf: &mut String, out: &mut Vec<Tok>) {
    if !buf.is_empty() {
        out.push(Tok::Text(std::mem::take(buf)));
    }
}

/// Zeile in Text und Felder zerlegen; `{name=…}` gilt für das letzte Feld davor.
fn tokens(line: &str) -> Vec<Tok> {
    let c: Vec<char> = line.chars().collect();
    let mut out = Vec::new();
    let mut buf = String::new();
    let mut i = 0;
    while i < c.len() {
        let mut hit: Option<(Ctl, usize)> = None;
        match c[i] {
            '_' => {
                let n = c[i..].iter().take_while(|&&x| x == '_').count();
                if n < 3 {
                    buf.extend(&c[i..i + n]);
                    i += n;
                    continue;
                }
                let (mut lines, mut end) = (1, i + n);
                if c.get(end) == Some(&'{') {
                    let d: String = c[end + 1..].iter().take_while(|x| x.is_ascii_digit()).take(4).collect();
                    if let (Ok(v), Some('}')) = (d.parse::<usize>(), c.get(end + 1 + d.len())) {
                        lines = v.clamp(1, 50);
                        end += d.len() + 2;
                    }
                }
                hit = Some((Ctl::Text { chars: n, lines }, end));
            }
            '[' | '(' => {
                let close = if c[i] == '[' { ']' } else { ')' };
                if let (Some(&m @ (' ' | 'x' | 'X')), true) = (c.get(i + 1), c.get(i + 2) == Some(&close)) {
                    let on = m != ' ';
                    hit = Some((if close == ']' { Ctl::Check(on) } else { Ctl::Radio(on) }, i + 3));
                } else if c[i] == '[' {
                    // nur bis zur nächsten Klammer suchen (linear auch bei „[[[[…“)
                    let end = c[i + 1..].iter().position(|&x| x == ']' || x == '[').map(|p| i + 1 + p);
                    if let Some(j) = end.filter(|&j| c[j] == ']') {
                        let inner: String = c[i + 1..j].iter().collect();
                        let opts: Vec<String> = inner.split('|').map(str::trim).filter(|o| !o.is_empty()).map(String::from).collect();
                        if inner.contains('|') && !opts.is_empty() {
                            hit = Some((Ctl::Combo(opts), j + 1));
                        }
                    }
                }
            }
            '{' if c[i..].starts_with(&['{', 'n', 'a', 'm', 'e', '=']) => {
                let end = c[i + 1..].iter().position(|&x| x == '}' || x == '{').map(|p| i + 1 + p);
                if let Some(j) = end.filter(|&j| c[j] == '}') {
                    let name = clean(&c[i + 6..j].iter().collect::<String>());
                    let last = out.iter_mut().rev().find_map(|t| match t {
                        Tok::Field(f) => Some(f),
                        _ => None,
                    });
                    if let Some(f) = last {
                        if !name.is_empty() {
                            f.name = name;
                        }
                        i = j + 1;
                        continue;
                    }
                }
            }
            _ => {}
        }
        match hit {
            Some((ctl, end)) => {
                flush(&mut buf, &mut out);
                out.push(Tok::Field(Field { ctl, name: String::new(), state: String::new() }));
                i = end;
            }
            None => {
                buf.push(c[i]);
                i += 1;
            }
        }
    }
    flush(&mut buf, &mut out);
    out
}

/// Beschriftung → Feldname: ohne Punkt (Trenner im PDF-Feldnamen), ohne Doppelpunkt am Ende, begrenzt.
fn clean(s: &str) -> String {
    let s: String = s.replace(|c: char| c == '.' || c.is_control(), " ").split_whitespace().collect::<Vec<_>>().join(" ");
    let s: String = s.trim_end_matches([':', ' ']).chars().take(80).collect();
    s.trim().to_string()
}

/// Namen und Radio-Werte aus den Beschriftungen; `above` = reine Textzeile direkt darüber.
/// Mehrfach-Leerzeichen trennen: „( ) w  Alter: ___“ → Wert „w“, Name „Alter“.
fn label(toks: &mut [Tok], above: &str) {
    let text = |t: Option<&Tok>| match t {
        Some(Tok::Text(s)) => s.clone(),
        _ => String::new(),
    };
    let first = |s: &str| clean(s.trim().split("  ").next().unwrap_or_default());
    let last = |s: &str| clean(s.trim().rsplit("  ").next().unwrap_or_default());
    let or = |a: String, b: &dyn Fn() -> String| if a.is_empty() { b() } else { a };
    let mut group: Option<String> = None;
    let mut states: Vec<String> = Vec::new();
    for i in 0..toks.len() {
        let before = last(&text(i.checked_sub(1).and_then(|p| toks.get(p))));
        let after = first(&text(toks.get(i + 1)));
        let Tok::Field(f) = &mut toks[i] else { continue };
        let fallback = |d: &str| or(clean(above), &|| d.to_string());
        match f.ctl {
            Ctl::Radio(_) => {
                let g = group.get_or_insert_with(|| or(before, &|| fallback("Auswahl")));
                if !f.name.is_empty() {
                    *g = std::mem::take(&mut f.name);
                }
                let mut s: String = after.chars().take(40).collect();
                let mut n = states.len() + 1;
                while s.is_empty() || s == "Off" || states.contains(&s) {
                    s = n.to_string();
                    n += 1;
                }
                states.push(s.clone());
                f.state = s;
            }
            _ if !f.name.is_empty() => {}
            Ctl::Check(_) => f.name = or(after, &|| or(before.clone(), &|| fallback("Feld"))),
            _ => f.name = or(before, &|| fallback("Feld")),
        }
    }
    if let Some(g) = group {
        for t in toks {
            if let Tok::Field(f @ Field { ctl: Ctl::Radio(_), .. }) = t {
                f.name = g.clone();
            }
        }
    }
}

enum What {
    /// (fett, Größe, Text)
    Text(bool, f32, String),
    /// Index in die Feldliste
    Field(usize),
}

struct Item {
    x: f32,
    w: f32,
    h: f32,
    what: What,
}

#[derive(Default)]
struct Row {
    gap: f32,
    items: Vec<Item>,
}

impl Row {
    fn end(&self) -> f32 {
        self.items.last().map_or(0.0, |i| i.x + i.w)
    }
}

/// Baustein einer Zeile mit Anzahl Leerzeichen davor.
enum Atom {
    Word(String),
    Field(usize),
}

fn measure(f: &Fonts, s: &str, size: f32) -> f32 {
    s.chars().map(|c| f.map.get(&c).map_or(0.0, |g| g.width)).sum::<f32>() * size / 1000.0
}

/// Wörter/Felder nacheinander setzen, bei Platzmangel neue Zeile.
fn flow(atoms: Vec<(usize, Atom)>, fields: &[Field], font: &Fonts, bold: bool, size: f32, width: f32, max_h: f32) -> Vec<Row> {
    let space = measure(font, " ", size).max(0.25 * size);
    let mut rows = vec![Row::default()];
    let mut after_field = false;
    let mut it = atoms.into_iter().peekable();
    while let Some((pre, atom)) = it.next() {
        let is_field = matches!(atom, Atom::Field(_));
        let row = rows.last().map_or(0.0, Row::end);
        let mut gap = if row == 0.0 { 0.0 } else { (pre as f32 * space).max(if is_field || after_field { 3.0 } else { 0.0 }) };
        // (Breite, Höhe, Mindestplatz)
        let (w, h, need, what) = match atom {
            Atom::Word(s) => {
                let w = measure(font, &s, size);
                if w > width {
                    // überlanges Wort zeichenweise teilen
                    let mut part = String::new();
                    let mut parts = Vec::new();
                    for ch in s.chars() {
                        part.push(ch);
                        if measure(font, &part, size) > width && part.chars().count() > 1 {
                            part.pop();
                            parts.push(std::mem::replace(&mut part, ch.to_string()));
                        }
                    }
                    parts.push(part);
                    for p in parts {
                        let w = measure(font, &p, size);
                        rows.push(Row { gap: 0.0, items: vec![Item { x: 0.0, w, h: size + 5.0, what: What::Text(bold, size, p) }] });
                    }
                    after_field = false;
                    continue;
                }
                (w, size + 5.0, w, What::Text(bold, size, s))
            }
            Atom::Field(k) => {
                let (w, h, need) = match &fields[k].ctl {
                    // Kästchen bleibt bei seinem ersten Wort
                    Ctl::Check(_) | Ctl::Radio(_) => {
                        let word = match it.peek() {
                            Some((_, Atom::Word(s))) => measure(font, s, size) + 4.0,
                            _ => 0.0,
                        };
                        (BOX, ROW, (BOX + word).min(width))
                    }
                    Ctl::Combo(o) => {
                        let w = o.iter().map(|o| measure(font, o, size)).fold(32.0, f32::max) + 28.0;
                        (w.min(width), ROW, w.min(width))
                    }
                    &Ctl::Text { chars, lines } => {
                        // „___{3}“ ohne eigene Breitenangabe: bis zum rechten Rand
                        let w = if lines > 1 && chars == 3 { width } else { (chars as f32 * UNDERSCORE).max(24.0) };
                        let h = if lines > 1 { (lines as f32 * 14.0 + 4.0).min(max_h) } else { ROW };
                        (w.min(width), h, w.min(72.0))
                    }
                };
                (w, h, need, What::Field(k))
            }
        };
        if row > 0.0 && row + gap + need > width {
            rows.push(Row::default());
            gap = 0.0;
        }
        let cur = rows.last_mut().expect("mindestens eine Zeile");
        let x = cur.end() + gap;
        cur.items.push(Item { x, w: w.min(width - x), h, what });
        after_field = is_field;
    }
    rows.retain(|r| !r.items.is_empty());
    rows
}

/// Wörter eines Textstücks mit den Leerzeichen davor; `pre` = noch offene Leerzeichen.
fn words(s: &str, pre: &mut usize, out: &mut Vec<(usize, Atom)>) {
    let mut word = String::new();
    for c in s.chars() {
        if c.is_whitespace() {
            if !word.is_empty() {
                out.push((std::mem::take(pre), Atom::Word(std::mem::take(&mut word))));
            }
            *pre += 1;
        } else {
            word.push(c);
        }
    }
    if !word.is_empty() {
        out.push((std::mem::take(pre), Atom::Word(word)));
    }
}

/// Quellzeile nach dem Zerlegen.
enum Src {
    Blank,
    /// (Größe, Text)
    Head(f32, String),
    Line(Vec<Tok>),
}

fn parse(source: &str) -> Vec<Src> {
    let mut above = String::new();
    source
        .lines()
        .map(|l| {
            let t = l.trim();
            let level = t.chars().take_while(|&c| c == '#').count();
            if t.is_empty() {
                Src::Blank
            } else if level > 0 && t[level..].starts_with(' ') {
                above = t[level..].trim().to_string();
                Src::Head(if level == 1 { 18.0 } else { 14.0 }, above.clone())
            } else {
                let mut toks = tokens(t);
                label(&mut toks, &above);
                above = match &toks[..] {
                    [Tok::Text(s)] => s.clone(),
                    _ => String::new(),
                };
                Src::Line(toks)
            }
        })
        .collect()
}

/// `name`, bei Bedarf mit Nummer; `taken` wird ergänzt.
fn unique(name: &str, taken: &mut HashSet<String>) -> String {
    let mut n = 1;
    let mut out = name.to_string();
    while !taken.insert(out.clone()) {
        n += 1;
        out = format!("{name} {n}");
    }
    out
}

fn err(e: Error) -> String {
    e.to_string()
}

/// Neue Seite(n) bei Index `at` im Format der Seite davor (sonst A4). Bei Fehler ist das Dokument halb geändert
/// → nur über `Open::apply` aufrufen (ein Undo-Schritt, Rücknahme bei Fehler).
pub fn insert(doc: &mut PdfDocument, at: i32, source: &str) -> Result<OpResult, String> {
    if source.chars().count() > MAX_CHARS {
        return Err(format!("FORMULAR_ZU_LANG: {MAX_CHARS}"));
    }
    if source.contains('\0') {
        return Err("FORMULAR_NULLZEICHEN".into());
    }
    if source.trim().is_empty() {
        return Err("FORMULAR_LEER".into());
    }
    let count = doc.page_count().map_err(err)?;
    if !(0..=count).contains(&at) {
        return Err("UNGUELTIGE_POSITION".into());
    }
    let src = parse(source);
    if src.iter().filter_map(|s| if let Src::Line(t) = s { Some(t) } else { None }).flatten().filter(|t| matches!(t, Tok::Field(_))).count() > MAX_FIELDS {
        return Err(format!("FORMULAR_ZU_VIELE_FELDER: {MAX_FIELDS}"));
    }
    let [w, h] = crate::pdf::page_sizes(doc)
        .map_err(err)?
        .get((at - 1).max(0) as usize)
        .copied()
        .filter(|s| s.iter().all(|v| (200.0..=14_400.0).contains(v)))
        .unwrap_or([595.0, 842.0]);
    let margin = (w * 0.1).min(56.0);
    let (width, max_h) = (w - 2.0 * margin, h - 2.0 * margin);

    doc.new_page_at(at, Size::new(w, h)).map_err(err)?;
    let (mut plain, mut head) = (String::new(), String::new());
    for s in &src {
        match s {
            Src::Head(_, t) => head += t,
            Src::Line(toks) => {
                for t in toks {
                    match t {
                        Tok::Text(t) => plain += t,
                        Tok::Field(Field { ctl: Ctl::Combo(o), .. }) => o.iter().for_each(|o| plain += o),
                        _ => {}
                    }
                }
            }
            Src::Blank => {}
        }
    }
    let mut missing = Vec::new();
    let first = doc.load_pdf_page(at).map_err(err)?;
    let regular = substitute(doc, &first, "Helvetica", &plain, &mut missing).map_err(err)?;
    let bold = substitute(doc, &first, "Helvetica-Bold", &head, &mut missing).map_err(err)?;

    // Umbruch in Zeilen
    let mut fields: Vec<Field> = Vec::new();
    let mut line_of: Vec<usize> = Vec::new(); // Quellzeile je Feld: eine Radiogruppe je Quellzeile, auch umbrochen
    let mut rows: Vec<Row> = Vec::new();
    let mut gap = 0.0;
    for (line, s) in src.into_iter().enumerate() {
        let mut new = match s {
            Src::Blank => {
                gap += 10.0;
                continue;
            }
            Src::Head(size, t) => {
                let mut atoms = Vec::new();
                words(&t, &mut 0, &mut atoms);
                gap += 0.4 * size;
                flow(atoms, &fields, &bold, true, size, width, max_h)
            }
            Src::Line(toks) => {
                let mut atoms = Vec::new();
                let mut pre = 0;
                for t in toks {
                    match t {
                        Tok::Text(t) => words(&t, &mut pre, &mut atoms),
                        Tok::Field(f) => {
                            atoms.push((std::mem::take(&mut pre), Atom::Field(fields.len())));
                            fields.push(f);
                            line_of.push(line);
                        }
                    }
                }
                flow(atoms, &fields, &regular, false, SIZE, width, max_h)
            }
        };
        if let Some(r) = new.first_mut() {
            r.gap += std::mem::take(&mut gap);
        }
        for r in &mut new {
            r.gap += 3.0;
        }
        rows.append(&mut new);
    }

    // Seitenumbruch: je Seite Zeilen mit Oberkante
    let mut pages: Vec<Vec<(f32, Row)>> = vec![Vec::new()];
    let mut y = margin;
    for r in rows {
        let rh = r.items.iter().map(|i| i.h).fold(0.0, f32::max);
        let top = if pages.last().is_some_and(Vec::is_empty) { margin } else { y + r.gap };
        let top = if top + rh > h - margin && top > margin {
            pages.push(Vec::new());
            margin
        } else {
            top
        };
        y = top + rh;
        pages.last_mut().expect("mindestens eine Seite").push((top, r));
    }
    if pages.len() > MAX_PAGES {
        return Err(format!("FORMULAR_ZU_VIELE_SEITEN: {MAX_PAGES}"));
    }

    let mut taken = HashSet::new();
    for n in form::all_names(doc).map_err(err)? {
        // auch Gruppennamen („a“ aus „a.b“) sind belegt
        taken.extend(n.match_indices('.').map(|(i, _)| n[..i].to_string()));
        taken.insert(n);
    }
    let total = pages.len() as i32;
    let mut group: Option<(usize, PdfObject)> = None;
    for (p, rows) in pages.iter().enumerate() {
        let index = at + p as i32;
        if p > 0 {
            doc.new_page_at(index, Size::new(w, h)).map_err(err)?;
        }
        text_ops(doc, index, rows, h, margin, &plain, &head, &mut missing).map_err(err)?;
        // Felder in Lesereihenfolge anlegen = Tab-Reihenfolge
        for (top, row) in rows {
            for it in &row.items {
                let What::Field(k) = it.what else { continue };
                let f = &fields[k];
                let x = margin + it.x;
                let rect = match f.ctl {
                    Ctl::Check(_) | Ctl::Radio(_) => [x, top + 3.0, x + BOX, top + 3.0 + BOX],
                    _ => [x, *top, x + it.w.max(12.0), top + it.h],
                };
                if let Ctl::Radio(checked) = f.ctl {
                    if group.as_ref().is_none_or(|(l, _)| *l != line_of[k]) {
                        let name = unique(&f.name, &mut taken);
                        group = Some((line_of[k], radio_group(doc, &name).map_err(err)?));
                    }
                    if let Some((_, g)) = &group {
                        radio(doc, index, g, rect, &f.state, checked).map_err(err)?;
                    }
                    continue;
                }
                let (kind, options) = match &f.ctl {
                    Ctl::Check(_) => ("check", Vec::new()),
                    Ctl::Combo(o) => ("combo", o.clone()),
                    Ctl::Text { lines, .. } if *lines > 1 => ("multiline", Vec::new()),
                    _ => ("text", Vec::new()),
                };
                let name = unique(&f.name, &mut taken);
                form::create(doc, index, &NewField { kind: kind.into(), name: name.clone(), rect, options })?;
                if f.ctl == Ctl::Check(true) {
                    let made = form::fields(doc, index)?.into_iter().find(|x| x.name == name).ok_or("FELD_NICHT_GEFUNDEN")?;
                    form::set(doc, index, made.xref, &made.on)?;
                }
            }
        }
    }
    let warning = (!missing.is_empty()).then(|| format!("ZEICHEN_FEHLEN: {}", missing.iter().collect::<String>()));
    Ok(OpResult { inserted: total, warning, ..Default::default() })
}

/// Beschriftungen einer Seite als Inhaltsstrom.
#[allow(clippy::too_many_arguments)]
fn text_ops(doc: &mut PdfDocument, index: i32, rows: &[(f32, Row)], h: f32, margin: f32, plain: &str, head: &str, missing: &mut Vec<char>) -> Result<(), Error> {
    let page = doc.load_pdf_page(index)?;
    let fonts = [substitute(doc, &page, "Helvetica", plain, missing)?, substitute(doc, &page, "Helvetica-Bold", head, missing)?];
    let mut s = String::from("BT\n0 g\n");
    for (top, row) in rows {
        for it in &row.items {
            let What::Text(bold, size, text) = &it.what else { continue };
            let f = &fonts[*bold as usize];
            let glyphs: Vec<_> = text.chars().filter_map(|c| f.map.get(&c)).collect();
            let Some(g0) = glyphs.first() else { continue };
            // Leerzeichen anhängen: Kopieren/Suchen trennt die Wörter
            let codes: String = glyphs.iter().copied().chain(f.map.get(&' ')).map(|g| hex(&g.code)).collect();
            s += &format!("/{} {size} Tf 1 0 0 1 {:.2} {:.2} Tm <{codes}> Tj\n", f.keys[g0.key], margin + it.x, h - top - size.max(12.0));
        }
    }
    s += "ET\n";
    let stream = doc.add_stream(&Buffer::from_bytes(s.as_bytes())?, None, false)?;
    page.object().dict_put("Contents", stream)
}

/// Leere Radiogruppe in `/AcroForm /Fields` (Verweis zurück).
fn radio_group(doc: &mut PdfDocument, name: &str) -> Result<PdfObject, Error> {
    let (_, mut list) = form::acroform(doc)?;
    let mut g = doc.new_dict()?;
    g.dict_put("FT", PdfObject::new_name("Btn")?)?;
    g.dict_put("Ff", PdfObject::new_int(1 << 15 | 1 << 14)?)?; // Radio, immer eines an
    g.dict_put("T", PdfObject::new_string(name)?)?;
    g.dict_put("V", PdfObject::new_name("Off")?)?;
    g.dict_put("Kids", doc.new_array()?)?;
    let g = doc.add_object(&g)?;
    list.array_push(g.clone())?;
    Ok(g)
}

/// Kreis um (6, 6) mit Radius `r` aus vier Bézierbögen.
fn circle(r: f32) -> String {
    let (c, k) = (6.0, r * 0.5523);
    format!(
        "{} {c} m {} {} {} {} {c} {} c {} {} {} {} {} {c} c {} {} {} {} {c} {} c {} {} {} {} {} {c} c",
        c + r,
        c + r, c + k, c + k, c + r, c + r,
        c - k, c + r, c - r, c + k, c - r,
        c - r, c - k, c - k, c - r, c - r,
        c + k, c - r, c + r, c - k, c + r,
    )
}

fn appearance(doc: &mut PdfDocument, content: &str) -> Result<PdfObject, Error> {
    let mut x = doc.add_stream(&Buffer::from_bytes(content.as_bytes())?, None, false)?;
    x.dict_put("Type", PdfObject::new_name("XObject")?)?;
    x.dict_put("Subtype", PdfObject::new_name("Form")?)?;
    let mut bbox = doc.new_array()?;
    for v in [0, 0, 12, 12] {
        bbox.array_push(PdfObject::new_int(v)?)?;
    }
    x.dict_put("BBox", bbox)?;
    Ok(x)
}

/// Ein Knopf der Gruppe mit eigenem Erscheinungsbild je Zustand (Ein-Zustand = `state`).
fn radio(doc: &mut PdfDocument, page: i32, group: &PdfObject, [x0, y0, x1, y1]: [f32; 4], state: &str, checked: bool) -> Result<(), Error> {
    let ring = format!("0.6 G 0.8 w {} S\n", circle(5.4));
    // bei mehreren „(x)“ gilt das erste
    let checked = checked && group.get_dict("V")?.is_some_and(|v| v.as_name().is_ok_and(|v| v == b"Off"));
    let off = appearance(doc, &ring)?;
    let on = appearance(doc, &format!("{ring}0 g {} f\n", circle(3.0)))?;
    let mut n = doc.new_dict()?;
    n.dict_put(state, on)?;
    n.dict_put("Off", off)?;
    let mut ap = doc.new_dict()?;
    ap.dict_put("N", n)?;

    let mut p = doc.load_pdf_page(page)?;
    let mut a = p.create_annotation(PdfAnnotationType::Widget)?;
    a.set_rect(Rect::new(x0, y0, x1, y1))?;
    let mut o = a.object();
    o.dict_put("Parent", group.clone())?;
    o.dict_put("F", PdfObject::new_int(4)?)?;
    o.dict_put("AP", ap)?;
    o.dict_put("AS", PdfObject::new_name(if checked { state } else { "Off" })?)?;
    let mut g = group.clone();
    let xref = a.xref()?;
    g.get_dict("Kids")?.ok_or(Error::UnexpectedNullPtr)?.array_push(doc.new_indirect(xref, 0)?)?;
    if checked {
        g.dict_put("V", PdfObject::new_name(state)?)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc() -> PdfDocument {
        let mut d = PdfDocument::new();
        d.new_page(Size::A4).unwrap();
        d
    }

    fn reopen(d: &PdfDocument) -> PdfDocument {
        PdfDocument::from_bytes(&crate::pdf::to_bytes(d).unwrap()).unwrap()
    }

    fn all(d: &PdfDocument) -> Vec<form::Field> {
        (0..d.page_count().unwrap()).flat_map(|i| form::fields(d, i).unwrap()).collect()
    }

    fn names(f: &[form::Field]) -> Vec<&str> {
        f.iter().map(|f| f.name.as_str()).collect()
    }

    /// Helligkeit (Rot) in der Mitte eines Felds
    fn dark(d: &PdfDocument, r: [f32; 4]) -> bool {
        let pix = d.load_page(1).unwrap().to_pixmap(&mupdf::Matrix::new_scale(4.0, 4.0), &mupdf::Colorspace::device_rgb(), false, true).unwrap();
        let (x, y) = (((r[0] + r[2]) * 2.0) as usize, ((r[1] + r[3]) * 2.0) as usize);
        pix.samples()[y * pix.stride() as usize + x * pix.n() as usize] < 100
    }

    const ALLES: &str = "# Anmeldung\n\nName: ___________  Vorname: ______\nAnschrift:\n___{3}\n[ ] Zeitung  [x] Post\nGeschlecht: ( ) m  (x) w  ( ) d\nTarif: [Basis | Plus | Profi]\n";

    #[test]
    fn formular_alle_feldarten_speichern_und_ausfuellen() {
        let mut d = doc();
        let r = insert(&mut d, 1, ALLES).unwrap();
        assert_eq!((r.inserted, r.warning, d.page_count().unwrap()), (1, None, 2));
        let mut d = reopen(&d);
        let f = all(&d);
        assert_eq!(names(&f), ["Name", "Vorname", "Anschrift", "Zeitung", "Post", "Geschlecht", "Geschlecht", "Geschlecht", "Tarif"]);
        assert_eq!(f.iter().map(|f| f.kind).collect::<Vec<_>>(), ["text", "text", "text", "check", "check", "radio", "radio", "radio", "combo"]);
        assert!(f[2].multiline && !f[0].multiline && f[2].rect[3] - f[2].rect[1] > 40.0);
        assert!(f[0].rect[2] - f[0].rect[0] > f[1].rect[2] - f[1].rect[0], "Länge bestimmt die Breite");
        assert!(f[3].value != f[3].on && f[4].value == f[4].on, "Vorauswahl Kästchen");
        assert_eq!(f[5..8].iter().map(|f| f.on.as_str()).collect::<Vec<_>>(), ["m", "w", "d"]);
        assert!(f[5..8].iter().all(|f| f.value == "w"), "Vorauswahl Radio");
        assert_eq!((f[8].value.as_str(), f[8].options.len()), ("Basis", 3));
        // Lesereihenfolge = Reihenfolge der Widgets
        assert!(f.windows(2).all(|w| w[1].rect[1] > w[0].rect[1] + 8.0 || w[1].rect[0] > w[0].rect[0]));
        assert!(dark(&d, f[6].rect) && !dark(&d, f[5].rect), "Punkt im gewählten Knopf");

        // ausfüllen, speichern, neu öffnen
        let page = 1;
        for (i, v) in [(0, "Muster"), (2, "Zeile 1\nZeile 2"), (3, f[3].on.as_str()), (5, "m"), (8, "Profi")] {
            form::set(&mut d, page, f[i].xref, v).unwrap();
        }
        let d = reopen(&d);
        let g = all(&d);
        assert_eq!((g[0].value.as_str(), g[8].value.as_str()), ("Muster", "Profi"));
        assert!(g[2].value.contains("Zeile 2") && g[3].value == g[3].on);
        assert!(g[5..8].iter().all(|f| f.value == "m"));
        assert!(dark(&d, g[5].rect) && !dark(&d, g[6].rect), "Punkt wandert mit");
        let ap = d.load_pdf_page(page).unwrap().load_widget(g[6].xref).unwrap().unwrap().annotation().object().get_dict("AP").unwrap().unwrap();
        assert!(ap.get_dict("N").unwrap().unwrap().get_dict("w").unwrap().is_some(), "eigener Ein-Zustand bleibt");
        let text: String = crate::pdf::page_texts(&mupdf::Document::from_bytes(&crate::pdf::to_bytes(&d).unwrap(), "pdf").unwrap()).unwrap()[1].clone();
        assert!(text.contains("Anmeldung") && text.contains("Geschlecht:"), "{text}");
    }

    #[test]
    fn formular_namen_ueberschreiben_und_dubletten() {
        let mut d = doc();
        insert(&mut d, 1, "[ ] Ja {name=a}  [ ] Ja\n[ ] {name=b} Ja\nNr.: ___\nOrt: ___{name=a}\nWahl ( ) eins ( ) eins {name=g}\n___").unwrap();
        insert(&mut d, 2, "Nr.: ___\n( ) Off").unwrap();
        let d = reopen(&d);
        let f = all(&d);
        assert_eq!(names(&f), ["a", "Ja", "b", "Nr", "a 2", "g", "g", "Feld", "Nr 2", "Auswahl"]);
        assert_eq!((f[5].on.as_str(), f[6].on.as_str(), f[9].on.as_str()), ("eins", "2", "1"));
    }

    #[test]
    fn formular_radiogruppe_umbrochen_und_mehrfach_gewaehlt() {
        let mut d = doc();
        let opts: String = (0..12).map(|i| format!("(x) Möglichkeit{i}  ")).collect();
        insert(&mut d, 1, &format!("Wahl: {opts}\nWahl: ( ) a ( ) b\n.\n___\n:\n( ) c")).unwrap();
        let d = reopen(&d);
        let f = all(&d);
        assert!(f[11].rect[1] > f[0].rect[1] + 10.0, "umbrochen");
        assert!(f[..12].iter().all(|f| f.name == "Wahl" && f.value == "Möglichkeit0"), "{f:?}");
        assert_eq!(names(&f[12..]), ["Wahl 2", "Wahl 2", "Feld", "Auswahl"]);
        assert!(dark(&d, f[0].rect) && f[1..12].iter().all(|f| !dark(&d, f.rect)), "nur ein Punkt");
    }

    #[test]
    fn formular_mehrere_seiten_im_format_der_aktuellen() {
        let mut d = PdfDocument::new();
        d.new_page(Size::new(400.0, 300.0)).unwrap();
        d.new_page(Size::A4).unwrap();
        let src: String = (0..40).map(|i| format!("Frage {i}: ________\n")).collect();
        let n = insert(&mut d, 1, &src).unwrap().inserted;
        assert!(n > 2);
        let d = reopen(&d);
        assert_eq!(d.page_count().unwrap(), 2 + n);
        let sizes = crate::pdf::page_sizes(&d).unwrap();
        assert!(sizes[1..=n as usize].iter().all(|s| *s == [400.0, 300.0]));
        let f = all(&d);
        assert_eq!(f.len(), 40);
        assert_eq!((f[0].name.as_str(), f[39].name.as_str()), ("Frage 0", "Frage 39"));
        assert!(f.iter().all(|f| f.rect[2] <= 400.0 && f.rect[3] <= 300.0));
    }

    #[test]
    fn formular_langer_text_und_lange_felder_bleiben_auf_der_seite() {
        let mut d = doc();
        let src = format!("{}\n{}\nX: {}\n___{{50}}\n[{}|b]", "Wort ".repeat(100), "W".repeat(300), "_".repeat(500), "lang ".repeat(60));
        insert(&mut d, 0, &src).unwrap();
        let d = reopen(&d);
        for f in all(&d) {
            assert!(f.rect[0] >= 50.0 && f.rect[2] <= 540.0 && f.rect[3] <= 790.0, "{f:?}");
        }
    }

    #[test]
    fn formular_kaputte_eingaben_bleiben_text() {
        let src = "[ ( { {name= [a|b ( x) [] __ {name=x} [|]\n___{ ___{x} ___{99999}\n#ohne\n(\n[";
        let mut d = doc();
        insert(&mut d, 1, src).unwrap();
        let f = all(&d);
        assert_eq!(f.len(), 3, "{f:?}");
        assert!(f.iter().all(|f| f.kind == "text"));
        // viele offene Klammern: kein quadratisches Suchen, keine Panik
        for c in ["[", "(", "{name=", "{", "_"] {
            insert(&mut doc(), 1, &c.repeat(MAX_CHARS / c.len())).unwrap();
        }
    }

    #[test]
    fn formular_grenzen() {
        let e = |s: &str, at| insert(&mut doc(), at, s).unwrap_err();
        assert!(e(&"a".repeat(MAX_CHARS + 1), 1).starts_with("FORMULAR_ZU_LANG"));
        assert!(e(&"[ ] ".repeat(MAX_FIELDS + 1), 1).starts_with("FORMULAR_ZU_VIELE_FELDER"));
        assert!(e(&"___{50}\n".repeat(120), 1).starts_with("FORMULAR_ZU_VIELE_SEITEN"));
        assert_eq!(e(" \n ", 1), "FORMULAR_LEER");
        assert_eq!(e("a\0", 1), "FORMULAR_NULLZEICHEN");
        assert_eq!(e("a", 5), "UNGUELTIGE_POSITION");
    }

    #[test]
    fn formular_ein_undo_schritt() {
        let path = std::env::temp_dir().join(format!("pdfnote-formtext-{}.pdf", std::process::id()));
        crate::notebook::new_pdf(&path).unwrap();
        let (mut open, _) = crate::Open::open(path.clone(), None).unwrap();
        let src = "___{20}\n".repeat(5);
        let state = open.apply(|d| insert(d, 1, &src)).unwrap();
        assert_eq!((state.rev, state.inserted as usize + 1), (1, state.sizes.len()));
        open.load(0).unwrap();
        assert!(open.sizes().unwrap().len() == 1 && all(open.doc()).is_empty());
        // Fehler mitten drin ändert nichts
        assert!(open.apply(|d| insert(d, 9, "a")).is_err());
        assert_eq!(open.sizes().unwrap().len(), 1);
        std::fs::remove_file(path).unwrap();
    }
}
