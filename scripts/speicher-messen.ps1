# Speicher der echten exe samt WebView2-Kindprozessen messen (GRUNDSAETZE 6):
# startet die exe mit den PDFs, wartet bis ruhig, summiert privaten Speicher und Arbeitssatz je Prozess.
# Tabs aus der letzten Sitzung zählen mit -> für vergleichbare Werte vorher alle schließen.
# Messen nach Durchscrollen/Tabwechsel: -Pause, dann von Hand bedienen und Enter.
param(
    [Parameter(Mandatory)][string]$Exe,
    [Parameter(Mandatory)][string[]]$Pdf,
    [int]$ZielMB = 0,         # > 0: Exit 1, wenn der private Speicher (Summe) darüber liegt
    [int]$MaxSekunden = 180,  # spätestens dann wird gemessen
    [switch]$Pause
)
$ErrorActionPreference = 'Stop'
$Exe = (Resolve-Path $Exe).Path
$pdfs = @($Pdf | ForEach-Object { (Resolve-Path $_).Path })
# eine Instanz: eine laufende App würde den Start schlucken (und gehört nicht uns)
if (Get-Process pdf-note -ErrorAction SilentlyContinue) { throw 'PDF Note läuft schon (eine Instanz) - erst beenden' }

# nur die eigene exe und ihre Nachfahren
function Baum([int]$wurzel) {
    $alle = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId
    $ids = @($wurzel); $neu = @($wurzel)
    while ($neu) {
        $neu = @($alle | Where-Object { $neu -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | ForEach-Object ProcessId)
        $ids += $neu
    }
    @(Get-Process -Id $ids -ErrorAction SilentlyContinue)
}

$p = Start-Process $Exe -ArgumentList "`"$($pdfs[0])`"" -PassThru
$prozesse = @()
try {
    # weitere PDFs: der zweite Start reicht den Pfad an die laufende App weiter und beendet sich
    foreach ($datei in ($pdfs | Select-Object -Skip 1)) {
        Start-Sleep -Seconds 5
        $zweit = Start-Process $Exe -ArgumentList "`"$datei`"" -PassThru
        if (-not $zweit.WaitForExit(10000)) { Stop-Process -Id $zweit.Id -Force; throw "zweite Instanz läuft weiter: $datei" }
    }
    # ruhig = 5 Messungen (je 2 s) in Folge unter 0,5 s CPU und unter 5 MB Änderung;
    # mindestens 40 s (WebView2-Dienste starten spät, versteckte Tabs geben nach 30 s frei)
    $start = Get-Date; $ruhig = 0; $mb = 0; $cpu = 0
    while ($true) {
        Start-Sleep -Seconds 2
        if ($p.HasExited) { throw "exe vorzeitig beendet (Code $($p.ExitCode))" }
        $prozesse = Baum $p.Id
        $mbNeu = ($prozesse | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB
        $cpuNeu = ($prozesse | ForEach-Object { $_.TotalProcessorTime.TotalSeconds } | Measure-Object -Sum).Sum
        if ([Math]::Abs($mbNeu - $mb) -lt 5 -and ($cpuNeu - $cpu) -lt 0.5) { $ruhig++ } else { $ruhig = 0 }
        $mb = $mbNeu; $cpu = $cpuNeu
        $t = ((Get-Date) - $start).TotalSeconds
        if ($ruhig -ge 5 -and $t -ge 40) { break }
        if ($t -ge $MaxSekunden) { Write-Warning "nach $MaxSekunden s nicht ruhig"; break }
    }
    if ($Pause) { [void](Read-Host 'App bedienen, dann Enter zum Messen') }
    $prozesse = Baum $p.Id
    $prozesse | Sort-Object PrivateMemorySize64 -Descending | ForEach-Object {
        '{0,7} {1,-18} privat {2,7:N0} MB  Arbeitssatz {3,7:N0} MB' -f $_.Id, $_.ProcessName, ($_.PrivateMemorySize64 / 1MB), ($_.WorkingSet64 / 1MB)
    }
    $privat = ($prozesse | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB
    $satz = ($prozesse | Measure-Object WorkingSet64 -Sum).Sum / 1MB
    # die Arbeitssatz-Summe zählt geteilte Seiten mehrfach -> der Zielwert gilt für den privaten Speicher
    'Summe: {0} Prozesse, privat {1:N0} MB, Arbeitssatz {2:N0} MB, {3} PDF(s)' -f $prozesse.Count, $privat, $satz, $pdfs.Count
}
finally {
    # erst normal schließen (Sitzung wird gespeichert), dann Reste des eigenen Baums beenden
    if (-not $p.HasExited) {
        $prozesse = Baum $p.Id
        [void]$p.CloseMainWindow()
        [void]$p.WaitForExit(10000)
    }
    Start-Sleep -Seconds 2
    $prozesse | Where-Object { -not $_.HasExited } | Stop-Process -Force -ErrorAction SilentlyContinue
}
if ($ZielMB -gt 0 -and $privat -gt $ZielMB) { Write-Host "ZIEL VERFEHLT: $([int]$privat) MB > $ZielMB MB"; exit 1 }
