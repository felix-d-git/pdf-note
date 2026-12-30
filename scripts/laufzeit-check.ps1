# Laufzeit-Check gegen die echte exe (GRUNDSAETZE 1):
#  - Netz: kein Prozess des App-Baums (pdf-note + WebView2-Kinder) hat eine TCP-Verbindung nach außen
#  - Datei: nach Öffnen + Schließen liegt neben der PDF nur die PDF, unverändert
#  - eine Instanz: zweiter Start mit PDF (Pfad mit Leerzeichen/Umlaut) beendet sich, die laufende App öffnet sie (Fenstertitel)
# Bearbeiten/Speichern deckt npm run test:data ab (gleiche Rust-Pfade, ohne GUI).
# DNS läuft über den Windows-DNS-Dienst und ist hier unsichtbar; eine echte Verbindung wäre es nicht.
param(
    [string]$Exe,  # leer = <Cargo-Zielordner>\release\pdf-note.exe; sonst z. B. eine Testinstallation
    [string]$Pdf = (Get-ChildItem "$PSScriptRoot\..\testdata\pdfs\*.pdf" | Select-Object -First 1).FullName,
    [int]$Sekunden = 60  # WebView2-Hintergrunddienste melden sich erst nach ~20 s
)
$ErrorActionPreference = 'Stop'
if (-not $Exe) {
    # cargo kennt CARGO_TARGET_DIR und .cargo/config.toml selbst; config.toml gilt nur vom Arbeitsverzeichnis aus
    Push-Location "$PSScriptRoot\.."
    try {
        $meta = cargo metadata --format-version 1 --no-deps --manifest-path src-tauri\Cargo.toml
        if ($LASTEXITCODE) { throw 'cargo metadata fehlgeschlagen (oder -Exe angeben)' }
    } finally { Pop-Location }
    $Exe = [IO.Path]::GetFullPath([IO.Path]::Combine(($meta | ConvertFrom-Json).target_directory, 'release\pdf-note.exe'))
}
if (-not (Test-Path $Exe)) { throw "exe fehlt: $Exe (npm run tauri build)" }
$Exe = (Resolve-Path $Exe).Path  # .NET (ReadAllBytes) löst relative Pfade anders auf als PowerShell
Write-Host "exe: $Exe ($((Get-Item $Exe).LastWriteTime))"
if (-not $Pdf) { throw 'keine Test-PDF (testdata/pdfs/ oder -Pdf)' }

$dir = Join-Path $env:TEMP ("pdf-note-check-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory $dir | Out-Null
$kopie = Join-Path $dir (Split-Path $Pdf -Leaf)
Copy-Item $Pdf $kopie
$hash = (Get-FileHash $kopie).Hash
$dir2 = "$dir zweite Ä"
New-Item -ItemType Directory $dir2 | Out-Null
$kopie2 = Join-Path $dir2 'zweite Datei ü.pdf'
Copy-Item $Pdf $kopie2

function Baum([int]$wurzel) {
    $alle = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId
    $ids = @($wurzel); $neu = @($wurzel)
    while ($neu) {
        $neu = @($alle | Where-Object { $neu -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | ForEach-Object ProcessId)
        $ids += $neu
    }
    $ids
}
$lokal = '^(127\.|::1$|0\.0\.0\.0$|::$)'

# App-Fenster über den Titel suchen: MainWindowHandle kann auch das unsichtbare Hilfsfenster der
# Single-Instance-Sperre (<identifier>-siw, WS_VISIBLE + transparent) treffen, je nach Z-Reihenfolge
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class Fenster {
    delegate bool P(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(P f, IntPtr l);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
    public static IntPtr App(int pid, out string titel) {
        IntPtr r = IntPtr.Zero; string t = "";
        EnumWindows((h, l) => { uint q; GetWindowThreadProcessId(h, out q); var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
            if (q == pid && sb.ToString().EndsWith("PDF Note")) { r = h; t = sb.ToString(); return false; } return true; }, IntPtr.Zero);
        titel = t; return r;
    }
}
'@

# installierte App teilt die Instanz-Sperre (gleiche identifier) → erster Start würde sich sonst sofort beenden
if (Get-Process pdf-note -ErrorAction SilentlyContinue) { throw 'PDF Note läuft schon (eine Instanz) – erst beenden' }
$p = Start-Process $Exe -ArgumentList "`"$kopie`"" -PassThru
$zweit = $null
$start = Get-Date
$fehler = @()
$maxProz = 0
$ende = (Get-Date).AddSeconds($Sekunden)
while ((Get-Date) -lt $ende -and -not $p.HasExited) {
    $ids = Baum $p.Id
    $maxProz = [Math]::Max($maxProz, $ids.Count)
    Get-NetTCPConnection -ErrorAction SilentlyContinue |
        Where-Object { $ids -contains $_.OwningProcess -and $_.RemoteAddress -notmatch $lokal } |
        ForEach-Object { $fehler += "Verbindung: PID $($_.OwningProcess) -> $($_.RemoteAddress):$($_.RemotePort) ($($_.State))" }
    # nach dem Laden: zweiter Start, muss sich beenden und den Pfad weiterreichen
    if (-not $zweit -and ((Get-Date) - $start).TotalSeconds -gt 10) { $zweit = Start-Process $Exe -ArgumentList "`"$kopie2`"" -PassThru }
    Start-Sleep -Milliseconds 300
}
if (-not $zweit) { $fehler += 'zweiter Start nicht ausgeführt (Laufzeit zu kurz)' }
elseif (-not $zweit.WaitForExit(1000)) { Stop-Process -Id $zweit.Id -Force; $fehler += 'zweite Instanz läuft weiter' }
elseif (-not $p.HasExited) {
    $titel = ''; [void][Fenster]::App($p.Id, [ref]$titel)
    if ($titel -notlike '*zweite Datei ü.pdf*') { $fehler += "zweite PDF nicht in der laufenden App geöffnet (Titel: $titel)" }
}
if ($p.HasExited) { $fehler += "exe vorzeitig beendet (Code $($p.ExitCode))" }
else {
    $titel = ''; [void][Fenster]::PostMessage([Fenster]::App($p.Id, [ref]$titel), 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)  # WM_CLOSE
    if (-not $p.WaitForExit(10000)) { Stop-Process -Id $p.Id -Force; $fehler += 'Fenster schließt nicht' }
}
Start-Sleep -Seconds 2  # WebView2-Kinder beenden sich verzögert

$dateien = @(Get-ChildItem -Force $dir | ForEach-Object Name)
if ($dateien.Count -ne 1) { $fehler += "Zusatzdatei neben der PDF: $($dateien -join ', ')" }
if ((Get-FileHash $kopie).Hash -ne $hash) { $fehler += 'PDF ohne Speichern verändert' }

# Build-Pfade: der Windows-Benutzername darf nicht in der exe stehen (ASCII + UTF-16LE, ohne Groß/Klein)
$bytes = [IO.File]::ReadAllBytes($Exe)
foreach ($enc in 'Latin1', 'Unicode') {
    $text = if ($enc -eq 'Unicode') { [Text.Encoding]::Unicode.GetString($bytes, 0, $bytes.Length - ($bytes.Length % 2)) + [Text.Encoding]::Unicode.GetString($bytes, 1, $bytes.Length - 1 - (($bytes.Length - 1) % 2)) } else { [Text.Encoding]::GetEncoding(28591).GetString($bytes) }
    $n = [regex]::Matches($text, [regex]::Escape("Users\$env:USERNAME"), 'IgnoreCase').Count
    if ($n) { $fehler += "exe enthält Benutzernamen-Pfad (Users\<Benutzer>) $n x ($enc) – nur CI-Builds verteilen" }
}

Write-Host "Prozesse im Baum (max): $maxProz, Laufzeit: $Sekunden s, PDF: $(Split-Path $Pdf -Leaf)"
$fehler = $fehler | Select-Object -Unique
if ($fehler) { $fehler | ForEach-Object { Write-Host "FEHLER $_" }; exit 1 }
Remove-Item -Recurse -Force $dir, $dir2
Write-Host 'OK: keine Verbindung nach außen, keine Zusatzdatei, eine Instanz'
