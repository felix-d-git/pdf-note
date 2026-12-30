// Lizenzsammlung für den Installer (Issue #7) → THIRD-PARTY-LICENSES/, per bundle.resources nach <Installationsordner>\licenses.
// Läuft in beforeBuildCommand nach `vite build` und wird bei jedem Build neu erzeugt (Dependabot ändert die Liste laufend):
// Rust-Crates (cargo-about), gebündelte npm-Pakete (Vite build.license), Schriften (OFL), Tailwind (CSS), MuPDF mit
// thirdparty-Lizenzen aus mupdf-sys, Lizenz von PDF Note samt §7-Erlaubnis, SOURCE.md. Texte ohne Quelle im Build (STATIC)
// liegen eingecheckt im selben Ordner.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const OUT = "THIRD-PARTY-LICENSES";
/** eingecheckt (siehe .gitignore und LIESMICH.txt), alles andere in OUT ist erzeugt */
const STATIC = /^(LIESMICH\.txt|leptonica-|libjpeg-|freetype-|webview2-|URW-|mupdf-core-|code-snippets-)/;
/** MuPDF-thirdparty, die libmupdf unter MSVC nicht referenziert (nur Viewer mupdf-gl / Netzwerk) */
const MUPDF_SKIP = new Set(["curl", "freeglut"]);
const LICENSE_FILE = /^(COPYING|LICEN[CS]E|NOTICE)/i;

const fail = (msg) => {
  console.error(`licenses: ${msg}`);
  process.exit(1);
};
const run = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "inherit"] });
  } catch (e) {
    fail(`${cmd} ${args.slice(0, 2).join(" ")} fehlgeschlagen (${e.message.split("\n")[0]})`);
  }
};

// Positivliste wie about.toml für Rust: Dependabot merged automatisch, eine neue Lizenz soll den Build stoppen (#21, G4)
const NPM_OK = new Set(["MIT", "ISC", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "0BSD"]);
/** Beanstandungen in Vites Lizenzliste; ohne Lizenzfeld lässt Vite die Klammer weg (#81) */
const npmProblems = (md) => {
  const heads = [...md.matchAll(/^## (\S+) - (\d+\.\d+\.\d+\S*)(?: \((.+)\))?$/gm)];
  if (!heads.length) return ["keine Paketüberschrift in Vites Lizenzliste gefunden – Format geändert?"];
  return heads.flatMap(([, name, , expr]) => {
    if (!expr) return [`npm-Paket ${name}: keine Lizenzangabe (package.json des Pakets prüfen, ggf. ersetzen)`];
    const bad = expr.split(/\s+(?:OR|AND)\s+|[()]/).filter((l) => l && !NPM_OK.has(l));
    return bad.length ? [`npm-Paket ${name}: Lizenz ${bad.join(", ")} nicht freigegeben (NPM_OK in scripts/licenses.mjs)`] : [];
  });
};
/** An diesen Versionen hängen eingecheckte Lizenztexte und feste Angaben in SOURCE.md/THIRD-PARTY-NOTICES.md (#81) */
const PINNED = { "mupdf-sys": "0.8.0", "webview2-com-sys": "0.39.1" };
const pinProblems = (packages) => Object.entries(PINNED).flatMap(([name, want]) => {
  const got = packages.filter((p) => p.name === name).map((p) => p.version).join(", ");
  return got === want ? [] : [`${name} ${got || "fehlt"} statt ${want}: eingecheckte Texte in ${OUT}/ am neuen Upstream-Stand prüfen, ` +
    "Versionen in SOURCE.md, THIRD-PARTY-NOTICES.md und LIESMICH.txt nachziehen, bei mupdf-sys den Workflow MuPDF-Linkmap laufen lassen, " +
    "dann PINNED in scripts/licenses.mjs anheben"];
});
// Selbsttest bei jedem Lauf: die Schranken müssen anschlagen
assert.equal(npmProblems("## a - 1.0.0 (MIT OR Apache-2.0)\n").length, 0);
assert.equal(npmProblems("## a - 1.0.0\n\n## b - 2.0.0 (GPL-3.0)\n").length, 2);
assert.equal(pinProblems(Object.entries(PINNED).map(([name, version]) => ({ name, version }))).length, 0);
assert.equal(pinProblems([{ name: "mupdf-sys", version: "0.8.1" }]).length, 2);

for (const f of readdirSync(OUT)) if (!STATIC.test(f)) rmSync(join(OUT, f));

// Rust: alle Crates der Windows-Binary; about.toml lässt nur geprüfte Lizenzen zu
try {
  execFileSync("cargo", ["about", "--version"], { stdio: "ignore" });
} catch {
  fail("cargo-about fehlt – einmalig: cargo install cargo-about --locked --features cli");
}
run("cargo", ["about", "generate", "--locked", "--manifest-path", "src-tauri/Cargo.toml", "-c", "src-tauri/about.toml",
  "-o", join(OUT, "rust-crates.html"), "src-tauri/about.hbs"]);

// npm: nur, was tatsächlich im Bundle landet (inkl. Lizenztexte)
const npm = "dist/.vite/license.md";
if (!existsSync(npm)) fail(`${npm} fehlt – erst vite build (build.license in vite.config.ts)`);
copyFileSync(npm, join(OUT, "npm-bundle.md"));
for (const problem of npmProblems(readFileSync(npm, "utf8"))) fail(problem);

// Schriften: Vites Lizenzliste erfasst nur JS, die Fontsource-Pakete kommen über CSS
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
for (const name of Object.keys(pkg.dependencies).filter((d) => d.startsWith("@fontsource")))
  copyFileSync(join("node_modules", name, "LICENSE"), join(OUT, `font-${name.split("/")[1]}-OFL.txt`));
// Tailwind: devDependency, aber Preflight/Utilities stehen im ausgelieferten CSS – ebenfalls an Vites Liste vorbei (#20, N1)
copyFileSync(join("node_modules", "tailwindcss", "LICENSE"), join(OUT, "tailwindcss-LICENSE.txt"));

// MuPDF: COPYING + thirdparty/*/{COPYING,LICENSE*,NOTICE*} aus dem mupdf-sys-Quellpaket
const meta = JSON.parse(run("cargo", ["metadata", "--format-version", "1", "--locked", "--manifest-path", "src-tauri/Cargo.toml",
  "--filter-platform", "x86_64-pc-windows-msvc"]));
for (const problem of pinProblems(meta.packages)) fail(problem);
const sys = meta.packages.find((p) => p.name === "mupdf-sys");
const mupdf = join(dirname(sys.manifest_path), "mupdf");
copyFileSync(join(mupdf, "COPYING"), join(OUT, "mupdf-COPYING.txt"));
for (const lib of readdirSync(join(mupdf, "thirdparty"))) {
  const dir = join(mupdf, "thirdparty", lib);
  if (MUPDF_SKIP.has(lib) || !statSync(dir).isDirectory()) continue;
  for (const f of readdirSync(dir).filter((f) => LICENSE_FILE.test(f)))
    copyFileSync(join(dir, f), join(OUT, `mupdf-${lib}-${f}${f.includes(".") ? "" : ".txt"}`));
}
// Lizenzen in Unterordnern der thirdparty-Bibliotheken, deren Code gelinkt wird (#20, M2)
for (const [lib, sub] of [["harfbuzz", "src/ms-use"]]) {
  const f = join(mupdf, "thirdparty", lib, sub, "COPYING");
  if (!existsSync(f)) fail(`${f} fehlt – mupdf-sys-Version geändert?`);
  copyFileSync(f, join(OUT, `mupdf-${lib}-${sub.split("/").pop()}-COPYING.txt`));
}

// Rust-Standardbibliothek (std/core/alloc landen in der Binary): Copyright-Hinweise der Toolchain (rustc-Komponente, immer vorhanden)
const stdCopyright = join(run("rustc", ["--print", "sysroot"]).trim(), "share", "doc", "rust", "COPYRIGHT-library.html");
if (!existsSync(stdCopyright)) fail(`${stdCopyright} fehlt – Rust-Toolchain ohne COPYRIGHT-library.html`);
copyFileSync(stdCopyright, join(OUT, "rust-std-COPYRIGHT.html"));

// eigenes Werk + Quellcode-Angebot (Issue #8) mit Version aus package.json bzw. Cargo.lock
copyFileSync("LICENSE", join(OUT, "PDF-Note-LICENSE-AGPL-3.0.txt"));
// zusätzliche Erlaubnis nach AGPL §7 (WebView2 Loader) muss mit der Binary reisen, sonst kennt sie kein Empfänger (#20, G1)
copyFileSync("LICENSE-ADDITIONAL-PERMISSION.md", join(OUT, "PDF-Note-LICENSE-ADDITIONAL-PERMISSION.md"));
writeFileSync(join(OUT, "SOURCE.md"), readFileSync("SOURCE.md", "utf8").replaceAll("<Version>", pkg.version).replaceAll("<mupdf-sys>", sys.version));

// Selbstprüfung: jede erwartete Datei da und nicht leer
const want = ["rust-crates.html", "rust-std-COPYRIGHT.html", "npm-bundle.md", "mupdf-COPYING.txt", "PDF-Note-LICENSE-AGPL-3.0.txt",
  "PDF-Note-LICENSE-ADDITIONAL-PERMISSION.md", "tailwindcss-LICENSE.txt", "SOURCE.md",
  "mupdf-core-NOTICES.txt", "mupdf-harfbuzz-ms-use-COPYING.txt", "leptonica-LICENSE.txt", "libjpeg-IJG-README.txt", "freetype-GPLv2.TXT", "webview2-sdk-LICENSE.txt",
  "URW-Base35-OFL-1.1.txt", "URW-Base35-AGPL-Font-Exception.txt", "code-snippets-NOTICES.txt"];
const files = readdirSync(OUT);
for (const f of want) if (!files.includes(f) || !statSync(join(OUT, f)).size) fail(`${f} fehlt oder ist leer`);
if (!files.some((f) => f.startsWith("font-"))) fail("keine Schriftlizenz gefunden");
console.log(`licenses: ${files.length} Dateien in ${OUT}/`);
