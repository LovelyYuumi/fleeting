$ErrorActionPreference = "Stop"

$Repo = "LovelyYuumi/fleeting"
$Version = if ($env:FLEETING_VERSION) { $env:FLEETING_VERSION } else { "latest" }
$Silent = $env:FLEETING_SILENT -eq "1"

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# Resolve latest release tag via GitHub redirect (avoids unauthenticated API rate limits)
if ($Version -eq "latest") {
    Write-Host "[Fleeting] Resolving latest release..." -ForegroundColor Cyan
    $Req = [System.Net.HttpWebRequest]::Create("https://github.com/$Repo/releases/latest")
    $Req.Method = "HEAD"
    $Req.AllowAutoRedirect = $true
    $Req.UserAgent = "Fleeting-Installer"
    $Resp = $Req.GetResponse()
    $FinalUrl = $Resp.ResponseUri.AbsoluteUri
    $Resp.Close()
    $Tag = ($FinalUrl.TrimEnd("/") -split "/")[-1]
    if (-not $Tag -or $Tag -eq "latest" -or $Tag -eq "releases") {
        throw "No published release found for $Repo."
    }
} else {
    $Tag = if ($Version.StartsWith("v")) { $Version } else { "v$Version" }
}

$VerNum = $Tag.TrimStart("v")
$AssetName = "Fleeting_${VerNum}_x64-setup.exe"
$DownloadUrl = "https://github.com/$Repo/releases/download/$Tag/$AssetName"

$TempDir = Join-Path $env:TEMP ("fleeting-install-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $TempDir -Force | Out-Null
$InstallerPath = Join-Path $TempDir $AssetName

try {
    Write-Host "[Fleeting] Downloading $AssetName ($Tag)..." -ForegroundColor Cyan
    Invoke-WebRequest -Uri $DownloadUrl -OutFile $InstallerPath -UseBasicParsing

    Write-Host "[Fleeting] Running installer..." -ForegroundColor Cyan
    if ($Silent) {
        Start-Process -FilePath $InstallerPath -ArgumentList @("/S") -Wait
    } else {
        Start-Process -FilePath $InstallerPath -Wait
    }

    Write-Host ""
    Write-Host "[Fleeting] Installation completed ($Tag)!" -ForegroundColor Green
    Write-Host "  Quick Capture: Ctrl + Alt + N"
    Write-Host "  Main Window:   Ctrl + Alt + M"
    Write-Host ""
} finally {
    if (Test-Path $TempDir) {
        Remove-Item -Path $TempDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
