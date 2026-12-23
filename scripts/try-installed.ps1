# Lives through the whole life of an installed Solby on a real Windows: a silent install into a chosen folder, a start,
# an update that arrives by itself and installs when the browser closes, an uninstall. Pictures go to ./shots.
$ErrorActionPreference = 'Stop'
function Need($ok, $what) { if (-not $ok) { throw "FAILED: $what" }; Write-Host "ok: $what" }
function Until($seconds, [scriptblock]$test) { $end = (Get-Date).AddSeconds($seconds); while ((Get-Date) -lt $end) { if (& $test) { return $true }; Start-Sleep -Milliseconds 500 }; return $false }
function Running { @(Get-Process Solby -ErrorAction SilentlyContinue).Count }

$setup = Get-ChildItem release/Solby-Full-Setup-*.exe | Select-Object -First 1
$dir = 'C:\Solby test'; $exe = "$dir\Solby.exe"
$link = [Environment]::GetFolderPath('Desktop') + '\Solby.lnk'
$browser = 'HKCU:\Software\Clients\StartMenuInternet\Solby\Capabilities'
$runOnce = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce'
$data = Join-Path $env:APPDATA 'Solby'
$cache = Join-Path $env:LOCALAPPDATA 'solby-updater'

# ---- install
$p = Start-Process $setup.FullName -ArgumentList '/S', "/D=$dir" -PassThru
Need ($p.WaitForExit(180000)) 'the installer finished'
Need ($p.ExitCode -eq 0) 'without an error'
Need (Test-Path $exe) 'installed into the chosen folder'
Need (Test-Path $browser) 'registered as a browser'
Need (Test-Path $link) 'a shortcut on the desktop'
Need (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' | Where-Object { $_.DisplayName -like 'Solby*' }) 'listed among the installed programs'
Write-Host ("On disk: {0:N0} MB" -f ((Get-ChildItem $dir -Recurse | Measure-Object Length -Sum).Sum / 1MB))
$linkMade = (Get-Item $link).CreationTimeUtc.Ticks

# ---- a newer version "is out": the installed copy is pointed at this computer instead of GitHub
$server = Start-Process node -ArgumentList 'scripts/serve-update.js', '8765' -PassThru -NoNewWindow -RedirectStandardOutput server.log
Set-Content "$dir\resources\app-update.yml" "provider: generic`nurl: http://127.0.0.1:8765`nupdaterCacheDirName: solby-updater"
Set-Content "$dir\resources\old.txt" 'the old version was here'

# ---- start, with a film open: its window must neither break the update nor stay behind
$app = Start-Process $exe -ArgumentList 'https://open.spotify.com/' -PassThru
Need (Until 40 { $app.Refresh(); $app.HasExited -or $app.MainWindowHandle -ne 0 }) 'started'
Need (-not $app.HasExited) 'and stays open'
Start-Sleep 12
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
[System.Drawing.Graphics]::FromImage($bmp).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
New-Item -ItemType Directory -Force shots | Out-Null
$bmp.Save((Join-Path (Resolve-Path shots) 'installed.png'))
$app.Refresh()
Need (-not $app.HasExited) "shows its window: '$($app.MainWindowTitle)'"
Need (Until 30 { Get-Process solby-cinema -ErrorAction SilentlyContinue }) 'Spotify opened with the engine of Edge'
Write-Host ("Processes: {0}, memory: {1:N0} MB" -f (Running), ((Get-Process Solby | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB))

try {
  # ---- the update downloads by itself
  Need (Until 150 { (Get-ItemProperty $runOnce -ErrorAction SilentlyContinue).SolbyUpdate }) 'the new version was downloaded in the background'
  Need ((Get-ItemProperty $runOnce).SolbyUpdate -like '*--updated /S') 'and would install at the next sign-in if the computer were switched off now'
  Need (Test-Path "$dir\resources\old.txt") 'nothing changes while Solby is open'

  # ---- closing installs it
  $stop = Join-Path ([IO.Path]::GetTempPath()) 'solby-watch-stop'
  $watch = Start-Job { param($e, $s) $gone = [Diagnostics.Stopwatch]::new(); while (-not (Test-Path $s)) { if (Test-Path $e) { $gone.Stop() } else { $gone.Start() }; Start-Sleep -Milliseconds 10 }; $gone.ElapsedMilliseconds } -ArgumentList $exe, $stop
  Start-Sleep 3
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $app.CloseMainWindow() | Out-Null
  Need ($app.WaitForExit(20000)) 'closed'
  Need (Until 10 { -not (Get-Process solby-cinema -ErrorAction SilentlyContinue) }) 'and the film window with it'
  foreach ($f in 'settings.json', 'session.json') { Need (Test-Path (Join-Path $data $f)) "$f is saved" }
  Need (Until 120 { -not (Test-Path "$dir\resources\old.txt") -and (Test-Path $exe) -and -not (Get-ItemProperty $runOnce -ErrorAction SilentlyContinue).SolbyUpdate }) 'the new version installed itself'
  Write-Host ("It took {0:N0} s after closing" -f $clock.Elapsed.TotalSeconds)
  Need (Until 60 { @(Get-Process | Where-Object { $_.Path -like "$cache*" }).Count -eq 0 }) 'the installer left'
  New-Item $stop -ItemType File -Force | Out-Null
  Write-Host "Solby.exe was missing for about $(Receive-Job $watch -Wait) ms"
  Need ((Running) -eq 0) 'nothing started by itself'
  Need (-not (Test-Path "$dir.next")) 'no leftovers'
  Need (Test-Path "$dir\resources\cinema\solby-cinema.exe") 'the film window is there'
  Need (Test-Path $browser) 'still registered as a browser'
  Need ((Get-Item $link).CreationTimeUtc.Ticks -eq $linkMade) 'the shortcut is the same, a pinned icon stays'
  Need (Test-Path (Join-Path $data 'settings.json')) 'the settings stayed'

  # ---- and it still works
  $app = Start-Process $exe -PassThru
  Need (Until 40 { $app.Refresh(); $app.HasExited -or $app.MainWindowHandle -ne 0 }) 'started after the update'
  Start-Sleep 6
  $app.Refresh()
  Need (-not $app.HasExited) 'and stays open'
  $app.CloseMainWindow() | Out-Null
  Need ($app.WaitForExit(20000)) 'closed again'
  Need (Until 10 { (Running) -eq 0 }) 'no process stayed behind'
} catch {
  Write-Host '--- updates.log'; Get-Content (Join-Path $data 'updates.log') -ErrorAction SilentlyContinue | Select-Object -Last 40
  Write-Host '--- server'; Get-Content server.log -ErrorAction SilentlyContinue
  throw
} finally { Stop-Process -Id $server.Id -ErrorAction SilentlyContinue }

# ---- uninstall
Start-Process "$dir\Uninstall Solby.exe" -ArgumentList '/currentuser', '/S' -Wait
Need (Until 60 { -not (Test-Path $exe) }) 'uninstalled'
Need (Until 20 { -not (Test-Path $browser) }) 'the browser registration is gone'
Need (Until 20 { -not (Test-Path $cache) }) 'the downloaded updates are gone'
Need (Test-Path (Join-Path $data 'settings.json')) 'favourites and settings are kept for the next time'
Write-Host 'Installed, started, updated by itself, uninstalled: all good'
