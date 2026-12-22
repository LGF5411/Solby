# Installs the freshly built Solby silently, starts it, takes a picture, closes it and checks that it left cleanly.
$ErrorActionPreference = 'Stop'
$setup = Get-ChildItem dist/Solby-Full-Setup-*.exe | Select-Object -First 1
Write-Host ("Full installer: {0:N1} MB" -f ($setup.Length / 1MB))
$web = Get-ChildItem dist/nsis-web/Solby-Setup.exe
Write-Host ("Light installer: {0:N2} MB" -f ($web.Length / 1MB))
$p = Start-Process $setup.FullName -ArgumentList '/S' -PassThru
if (-not $p.WaitForExit(180000)) { throw 'The installer did not finish in three minutes' }
if ($p.ExitCode -ne 0) { throw "The installer ended with code $($p.ExitCode)" }
$key = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' | Where-Object { $_.DisplayName -like 'Solby*' } | Select-Object -First 1
if (-not $key) { throw 'Windows does not list Solby among the installed programs' }
$exe = Join-Path (Split-Path ($key.DisplayIcon -split ',')[0].Trim('"')) 'Solby.exe'
Write-Host "Installed: $($key.DisplayName) at $exe"
if (-not (Test-Path 'HKCU:\Software\Clients\StartMenuInternet\Solby\Capabilities')) { throw 'Solby is not registered as a browser' }
$size = (Get-ChildItem (Split-Path $exe) -Recurse | Measure-Object Length -Sum).Sum / 1MB
Write-Host ("On disk: {0:N0} MB" -f $size)

$app = Start-Process $exe -PassThru
$deadline = (Get-Date).AddSeconds(40)
do { Start-Sleep 1; $app.Refresh() } while (-not $app.HasExited -and $app.MainWindowHandle -eq 0 -and (Get-Date) -lt $deadline)
if ($app.HasExited) { throw "Solby closed by itself with code $($app.ExitCode)" }
if ($app.MainWindowHandle -eq 0) { throw 'Solby shows no window' }
Start-Sleep 12
$app.Refresh()
if ($app.HasExited) { throw "Solby closed by itself with code $($app.ExitCode)" }
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
[System.Drawing.Graphics]::FromImage($bmp).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
New-Item -ItemType Directory -Force shots | Out-Null
$bmp.Save((Join-Path (Resolve-Path shots) 'installed.png'))
$n = (Get-Process Solby -ErrorAction SilentlyContinue).Count
$ram = (Get-Process Solby | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB
Write-Host ("Window: '{0}', processes: {1}, memory: {2:N0} MB" -f $app.MainWindowTitle, $n, $ram)

$app.CloseMainWindow() | Out-Null
if (-not $app.WaitForExit(20000)) { throw 'Solby did not close' }
Start-Sleep 3
if (Get-Process Solby -ErrorAction SilentlyContinue) { throw 'Some Solby processes stayed after closing' }
$data = Join-Path $env:APPDATA 'Solby'
if (-not (Test-Path $data)) { $data = Join-Path $env:APPDATA 'solby' }
foreach ($f in 'settings.json', 'session.json') { if (-not (Test-Path (Join-Path $data $f))) { throw "$f was not saved in $data" } }
Write-Host 'Installed, started, closed: all good'
