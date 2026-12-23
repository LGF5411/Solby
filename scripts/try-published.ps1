# What a new person does: downloads the light installer from the latest release and runs it. Then the installed Solby
# looks for updates at the real GitHub and must find the newest version already in place. Pictures go to ./shots.
$ErrorActionPreference = 'Stop'
function Need($ok, $what) { if (-not $ok) { throw "FAILED: $what" }; Write-Host "ok: $what" }
function Until($seconds, [scriptblock]$test) { $end = (Get-Date).AddSeconds($seconds); while ((Get-Date) -lt $end) { if (& $test) { return $true }; Start-Sleep -Milliseconds 500 }; return $false }
$ProgressPreference = 'SilentlyContinue'
$base = 'https://github.com/LGF5411/Solby/releases/latest/download'
$dir = Join-Path $env:LOCALAPPDATA 'Programs\Solby'; $exe = "$dir\Solby.exe"
$data = Join-Path $env:APPDATA 'Solby'

$yml = Join-Path ([IO.Path]::GetTempPath()) 'latest.yml'
# Right after publishing, "latest" may still point at the version before (EXPECT comes from build.yml).
$script:version = ''
Need (Until 180 {
  try { Invoke-WebRequest "$base/latest.yml" -OutFile $yml; $script:version = [regex]::Match((Get-Content $yml -Raw), '(?m)^version: (\S+)').Groups[1].Value } catch { Start-Sleep 5 }
  $script:version -and (-not $env:EXPECT -or $script:version -eq $env:EXPECT)
}) "the latest release has the right version"
Write-Host "Version: $version"
$setup = Join-Path ([IO.Path]::GetTempPath()) 'Solby-Setup.exe'
Invoke-WebRequest "$base/Solby-Setup.exe" -OutFile $setup
Write-Host ("Light installer: {0:N2} MB" -f ((Get-Item $setup).Length / 1MB))

$clock = [Diagnostics.Stopwatch]::StartNew()
$p = Start-Process $setup -ArgumentList '/S' -PassThru
Need ($p.WaitForExit(300000)) 'the light installer finished'
Need ($p.ExitCode -eq 0) 'without an error'
Need (Until 20 { Test-Path $exe }) ("Solby is installed, {0:N0} s with the download" -f $clock.Elapsed.TotalSeconds)
Need ((Get-Item $exe).VersionInfo.ProductVersion -like "$version*") "and it is version $version"
Need (Test-Path 'HKCU:\Software\Clients\StartMenuInternet\Solby\Capabilities') 'registered as a browser'
Need (Test-Path ([Environment]::GetFolderPath('Desktop') + '\Solby.lnk')) 'a shortcut on the desktop'

$app = Get-Process Solby -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $app) { $app = Start-Process $exe -PassThru }
Need (Until 40 { $app.Refresh(); $app.HasExited -or $app.MainWindowHandle -ne 0 }) 'started'
$log = Join-Path $data 'updates.log'
Need (Until 90 { (Test-Path $log) -and (Select-String -Path $log -Pattern 'not available|up to date|not-available' -Quiet) }) 'it asked GitHub and knows that it is the newest'
Get-Content $log | Select-Object -Last 12
Need (-not (Select-String -Path $log -Pattern ' warn | error ' -Quiet)) 'without a single complaint'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
[System.Drawing.Graphics]::FromImage($bmp).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
New-Item -ItemType Directory -Force shots | Out-Null
$bmp.Save((Join-Path (Resolve-Path shots) 'published.png'))
$app.Refresh()
Need (-not $app.HasExited) 'and stays open'
$app.CloseMainWindow() | Out-Null
Need ($app.WaitForExit(20000)) 'closed'
Write-Host 'The published Solby installs and starts: all good'
