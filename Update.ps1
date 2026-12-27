$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$bin=Join-Path $PSScriptRoot 'bin'
New-Item -ItemType Directory -Force $bin | Out-Null
function VerifiedDownload($url,$sumUrl,$name,$destination){
 $tmp=$destination+'.new'
 Invoke-WebRequest $url -UseBasicParsing -OutFile $tmp
 $s=(Invoke-WebRequest $sumUrl -UseBasicParsing).Content
 # GitHub serves checksum assets as application/octet-stream. PowerShell can
 # return bytes, so decode before splitting lines instead of converting to numbers.
 if($s -is [byte[]]){$s=[System.Text.Encoding]::UTF8.GetString($s)}
 $pattern='^([0-9a-fA-F]{64})\s+\*?'+[regex]::Escape($name)+'$'
 $line=($s -split "`n" | Where-Object { $_.Trim() -match $pattern } | Select-Object -First 1)
 if(!$line){throw "Checksum not found: $name"}
 $expected=($line.Trim() -split '\s+')[0]
 if((Get-FileHash -LiteralPath $tmp -Algorithm SHA256).Hash -ne $expected){throw "Checksum mismatch: $name"}
 Move-Item -LiteralPath $tmp -Destination $destination -Force
}
Write-Output 'Updating yt-dlp. Stop the local service before updating.'
VerifiedDownload 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS' 'yt-dlp.exe' (Join-Path $bin 'yt-dlp.exe')
if(!(Test-Path (Join-Path $bin 'ffmpeg.exe')) -or !(Test-Path (Join-Path $bin 'ffprobe.exe'))){
 Write-Output 'Downloading FFmpeg (about 200 MB)...'
 $zip=Join-Path $bin 'ffmpeg.zip'
 VerifiedDownload 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip' 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/checksums.sha256' 'ffmpeg-master-latest-win64-gpl.zip' $zip
 $unpack=Join-Path $bin 'ffmpeg-unpack'
 Expand-Archive -LiteralPath $zip -DestinationPath $unpack -Force
 Get-ChildItem -LiteralPath $unpack -Recurse -File | Where-Object {$_.Name -in @('ffmpeg.exe','ffprobe.exe')} | ForEach-Object {Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $bin $_.Name) -Force}
}
Write-Output 'Ready.'
