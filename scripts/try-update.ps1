# What happens to a person who has the version before: installs it from its own release, opens a page, and waits. The real
# GitHub must bring the newest version by itself; it installs when Solby closes, and tabs and settings must still be there.
$ErrorActionPreference = 'Stop'
function Need($ok, $what) { if (-not $ok) { throw "FAILED: $what" }; Write-Host "ok: $what" }
function Until($seconds, [scriptblock]$test) { $end = (Get-Date).AddSeconds($seconds); while ((Get-Date) -lt $end) { if (& $test) { return $true }; Start-Sleep -Milliseconds 500 }; return $false }
function Shot($name) {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  [System.Drawing.Graphics]::FromImage($bmp).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  New-Item -ItemType Directory -Force shots | Out-Null
  $bmp.Save((Join-Path (Resolve-Path shots) $name))
}
$ProgressPreference = 'SilentlyContinue'
$site = 'https://github.com/LGF5411/Solby/releases'
$dir = Join-Path $env:LOCALAPPDATA 'Programs\Solby'; $exe = "$dir\Solby.exe"
$data = Join-Path $env:APPDATA 'Solby'; $log = Join-Path $data 'updates.log'
$runOnce = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce'
$temp = [IO.Path]::GetTempPath()

# Right after publishing, "latest" may still point at the version before (EXPECT comes from build.yml).
$script:new = ''
Need (Until 180 {
  try { Invoke-WebRequest "$site/latest/download/latest.yml" -OutFile "$temp\latest.yml"; $script:new = [regex]::Match((Get-Content "$temp\latest.yml" -Raw), '(?m)^version: (\S+)').Groups[1].Value } catch { Start-Sleep 5 }
  $script:new -and (-not $env:EXPECT -or $script:new -eq $env:EXPECT)
}) 'the latest release has the right version'
$old = gh api 'repos/LGF5411/Solby/releases?per_page=50' --jq '.[] | select((.draft or .prerelease) | not) | .tag_name' | ForEach-Object { $_.TrimStart('v') } |
  Where-Object { [version]$_ -lt [version]$new } | Sort-Object { [version]$_ } -Descending | Select-Object -First 1
if (-not $old) { Write-Host "Only $new is out: nothing to update from"; exit 0 }
Write-Host "From $old to $new"

$setup = Join-Path $temp "Solby-Full-Setup-$old.exe"
Invoke-WebRequest "$site/download/v$old/Solby-Full-Setup-$old.exe" -OutFile $setup
$p = Start-Process $setup -ArgumentList '/S' -PassThru
Need ($p.WaitForExit(180000) -and $p.ExitCode -eq 0) "$old is installed"
Need ((Get-Item $exe).VersionInfo.ProductVersion -like "$old*") 'and it is that version'

function Open { param($with) $a = if ($with) { Start-Process $exe -ArgumentList $with -PassThru } else { Start-Process $exe -PassThru }
  Need (Until 40 { $a.Refresh(); $a.HasExited -or $a.MainWindowHandle -ne 0 }) 'started'; Start-Sleep 8; $a.Refresh(); Need (-not $a.HasExited) 'and stays open'; $a }
function Close($a) { $a.CloseMainWindow() | Out-Null; Need ($a.WaitForExit(20000)) 'closed' }

try {
  $app = (Open 'https://example.com/?kept')[-1]
  Shot 'update-before.png'
  $clock = [Diagnostics.Stopwatch]::StartNew()
  Need (Until 300 { (Get-ItemProperty $runOnce -ErrorAction SilentlyContinue).SolbyUpdate }) 'the new version came by itself'
  Write-Host ("{0:N0} s after the start" -f $clock.Elapsed.TotalSeconds)
  Need ((Get-Item $exe).VersionInfo.ProductVersion -like "$old*") 'nothing changes while Solby is open'
  Close $app
  Need (Test-Path (Join-Path $data 'session.json')) 'the tabs are saved'
  $settings = Get-Content (Join-Path $data 'settings.json') -Raw | ConvertFrom-Json
  $clock = [Diagnostics.Stopwatch]::StartNew()
  Need (Until 120 { (Test-Path $exe) -and (Get-Item $exe).VersionInfo.ProductVersion -like "$new*" -and -not (Get-ItemProperty $runOnce -ErrorAction SilentlyContinue).SolbyUpdate }) "$new installed itself without a word"
  Write-Host ("{0:N0} s after closing" -f $clock.Elapsed.TotalSeconds)
  Need (Until 60 { @(Get-Process | Where-Object { $_.Path -like "$env:LOCALAPPDATA\solby-updater*" }).Count -eq 0 }) 'the installer left'
  Need (@(Get-Process Solby -ErrorAction SilentlyContinue).Count -eq 0) 'nothing started by itself'

  $app = (Open)[-1]
  Shot 'update-after.png'
  Need (Until 90 { Select-String -Path $log -Pattern 'not available|up to date|not-available' -Quiet }) 'the new one knows that it is the newest'
  Close $app
  Need ((Get-Content (Join-Path $data 'session.json') -Raw) -like '*example.com/?kept*') 'the open tab lived through the update'
  $now = Get-Content (Join-Path $data 'settings.json') -Raw | ConvertFrom-Json
  $lost = $settings.PSObject.Properties | Where-Object { $_.Name -ne 'update' -and ($_.Value | ConvertTo-Json -Depth 9 -Compress) -ne ($now.($_.Name) | ConvertTo-Json -Depth 9 -Compress) } | ForEach-Object Name
  Write-Host "Settings that differ: $($lost -join ', ')"
  Need (@($lost).Count -eq 0) 'the settings are the same'
} finally {
  Write-Host '--- updates.log'; Get-Content $log -ErrorAction SilentlyContinue | Select-Object -Last 40
}
Write-Host "Solby $old became $new by itself: all good"
