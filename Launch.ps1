param([switch]$NoBrowser)
$ErrorActionPreference='Stop'
$root=$PSScriptRoot
New-Item -ItemType Directory -Force (Join-Path $root 'data'),(Join-Path $root 'downloads') | Out-Null
$url='http://127.0.0.1:8765'
try { $null=Invoke-RestMethod "$url/api/state" -TimeoutSec 2; if(!$NoBrowser){Start-Process $url}; exit 0 } catch {}
$node=(Get-Command node -ErrorAction Stop).Source
if (!(Test-Path (Join-Path $root 'bin\yt-dlp.exe')) -or !(Test-Path (Join-Path $root 'bin\ffmpeg.exe')) -or !(Test-Path (Join-Path $root 'bin\ffprobe.exe'))) { & (Join-Path $root 'Update.ps1') }
$p=Start-Process -FilePath $node -ArgumentList ('"'+(Join-Path $root 'server.mjs')+'"') -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $root 'data\server.log') -RedirectStandardError (Join-Path $root 'data\server-error.log')
for($i=0;$i -lt 30;$i++){Start-Sleep -Milliseconds 300;try{$null=Invoke-RestMethod "$url/api/state" -TimeoutSec 1;if(!$NoBrowser){Start-Process $url};exit 0}catch{};if($p.HasExited){throw 'Server failed. See data\server-error.log'}}
throw 'Server did not start. See data\server-error.log'
