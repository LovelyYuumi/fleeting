$ErrorActionPreference = "Stop"

$Repo = "LovelyYuumi/fleeting"
$Version = if ($env:FLEETING_VERSION) { $env:FLEETING_VERSION } else { "latest" }
$Silent = $env:FLEETING_SILENT -eq "1"

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

if ($Version -eq "latest") {
    $ApiUrl = "https://api.github.com/repos/$Repo/releases/latest"
} else {
    if (-not $Version.StartsWith("v")) { $Version = "v$Version" }
    $ApiUrl = "https://api.github.com/repos/$Repo/releases/tags/$Version"
}

Write-Host "[Fleeting] Fetching release metadata ($Version)..." -ForegroundColor Cyan
$Headers = @{ "Accept" = "application/vnd.github+json"; "User-Agent" = "Fleeting-Installer" }
$Release = Invoke-RestMethod -Uri $ApiUrl -Headers $Headers
$Tag = $Release.tag_name

# Prefer NSIS setup .exe, fallback to .msi
$Asset = $Release.assets | Where-Object { $_.name -match "-setup\.exe$" } | Select-Object -First 1
if (-not $Asset) {
    $Asset = $Release.assets | Where-Object { $_.name -match "\.msi$" } | Select-Object -First 1
}
if (-not $Asset) {
    throw "No Windows installer (.exe or .msi) found in release $Tag."
}

$TempDir = Join-Path $env:TEMP ("fleeting-install-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $TempDir -Force | Out-Null
$InstallerPath = Join-Path $TempDir $Asset.name

try {
    Write-Host "[Fleeting] Downloading $($Asset.name) ($Tag)..." -ForegroundColor Cyan
    Invoke-WebRequest -Uri $Asset.browser_download_url -OutFile $InstallerPath -UseBasicParsing

    Write-Host "[Fleeting] Running installer..." -ForegroundColor Cyan
    if ($Asset.name.EndsWith(".exe")) {
        $Args = if ($Silent) { @("/S") } else { @() }
        if ($Args.Count -gt 0) {
            Start-Process -FilePath $InstallerPath -ArgumentList $Args -Wait
        } else {
            Start-Process -FilePath $InstallerPath -Wait
        }
    } else {
        $MsiArgs = if ($Silent) { "/i `"$InstallerPath`" /qn" } else { "/i `"$InstallerPath`"" }
        Start-Process -FilePath "msiexec.exe" -ArgumentList $MsiArgs -Wait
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
