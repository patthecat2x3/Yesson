<#
.SYNOPSIS
    Yesson 1-Command Always-On Easy Installer for Windows Home PC / Docker Desktop / WSL2 (ADR-0016 §6).
.DESCRIPTION
    Checks Docker Desktop & Docker Compose v2, guides Easy Mode selection (Tailscale Serve/Funnel,
    Cloudflare Tunnel, or Public Domain + Caddy), generates CSPRNG secrets into `.env`, pulls the
    pinned GHCR stable image, verifies `/health`, and installs `Update-YessonServer.ps1` with
    automatic pre-update backup and rollback on failure.
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File infra/scripts/install-server.ps1
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File infra/scripts/install-server.ps1 -Mode tailscale -Domain my-pc.tail1234.ts.net -NonInteractive
#>
[CmdletBinding()]
param(
    [ValidateSet("", "tailscale", "cloudflare", "domain")]
    [string]$Mode = "",
    [string]$Domain = "",
    [string]$UsercontentDomain = "",
    [string]$Email = "",
    [switch]$TailscaleFunnel,
    [string]$TunnelToken = "",
    [string]$Version = "v2.2.1",
    [string]$InstallDir = "$env:LOCALAPPDATA\Yesson-Server",
    [ValidateSet("low", "medium", "high", "extreme")]
    [string]$SecurityPreset = "medium",
    [switch]$NonInteractive,
    [switch]$ForceEnv
)

$ErrorActionPreference = "Stop"
$RepoRawBase = if ($env:YESSON_RAW_BASE) { $env:YESSON_RAW_BASE } else { "https://raw.githubusercontent.com/patthecat2x3/Yesson" }

function New-RandomHex {
    param([int]$ByteLength = 32)
    $bytes = New-Object byte[] $ByteLength
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($bytes)
    } finally {
        $rng.Dispose()
    }
    return ([System.BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
}

function Prompt-Value {
    param([string]$Label, [string]$DefaultValue = "")
    if ($NonInteractive) { return $DefaultValue }
    $suffix = if ($DefaultValue) { " [$DefaultValue]" } else { "" }
    $val = Read-Host "$Label$suffix"
    if ([string]::IsNullOrWhiteSpace($val)) { return $DefaultValue }
    return $val.Trim()
}

function Stage-RepoAsset {
    param([string]$RelativePath, [string]$DestinationPath)
    $scriptDir = Split-Path -Parent $PSCommandPath
    $repoRoot = if ($scriptDir) { Resolve-Path (Join-Path $scriptDir "..\..") -ErrorAction SilentlyContinue } else { $null }
    $localCandidate = if ($repoRoot) { Join-Path $repoRoot.Path ($RelativePath -replace '/', '\') } else { $null }

    $destDir = Split-Path -Parent $DestinationPath
    if (-not (Test-Path $destDir)) {
        New-Item -ItemType Directory -Force -Path $destDir | Out-Null
    }

    if ($localCandidate -and (Test-Path $localCandidate)) {
        Copy-Item -Force $localCandidate $DestinationPath
        return
    }

    try {
        Invoke-WebRequest -UseBasicParsing -Uri "$RepoRawBase/$Version/$RelativePath" -OutFile $DestinationPath
    } catch {
        Invoke-WebRequest -UseBasicParsing -Uri "$RepoRawBase/main/$RelativePath" -OutFile $DestinationPath
    }
}

Write-Host "========================================================================" -ForegroundColor Cyan
Write-Host " Yesson Always-On Server Easy Installer for Windows ($Version)" -ForegroundColor Cyan
Write-Host "========================================================================" -ForegroundColor Cyan

Write-Host "==> [1/6] Checking Docker Desktop & Docker Compose v2..." -ForegroundColor Cyan
$dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
if (-not $dockerCmd) {
    throw "Docker Desktop is not installed. Install it via 'winget install Docker.DockerDesktop', launch Docker Desktop, and re-run this installer."
}
& docker compose version | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw "Docker Compose v2 plugin is unavailable. Ensure Docker Desktop is updated and running."
}
& docker info | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw "Docker daemon is not running. Start Docker Desktop (WSL2 backend) and re-run this installer."
}

Write-Host "==> [2/6] Selecting Always-On Hosting Mode..." -ForegroundColor Cyan
if ([string]::IsNullOrWhiteSpace($Mode)) {
    if ($NonInteractive) {
        throw "-Mode is required when -NonInteractive is set (tailscale, cloudflare, or domain)."
    }
    Write-Host "Choose how your Windows Desktop, Android, and browsers will reach Yesson:"
    Write-Host "  1) Zero-Port-Forward Tailscale (Serve Private Tailnet or Funnel Public HTTPS) [Recommended for Home PC]"
    Write-Host "  2) Zero-Port-Forward Cloudflare Tunnel (Custom domain, zero router port forwarding)"
    Write-Host "  3) Public Domain + Automatic Let's Encrypt HTTPS (Caddy on ports 80/443)"
    $choice = Prompt-Value -Label "Enter choice (1-3)" -DefaultValue "1"
    switch ($choice) {
        "1" { $Mode = "tailscale" }
        "2" { $Mode = "cloudflare" }
        "3" { $Mode = "domain" }
        default { throw "Invalid choice '$choice'." }
    }
}

$tsSubcommand = if ($TailscaleFunnel) { "funnel" } else { "serve" }

switch ($Mode) {
    "tailscale" {
        if ([string]::IsNullOrWhiteSpace($Domain)) {
            $detected = ""
            if (Get-Command tailscale -ErrorAction SilentlyContinue) {
                try {
                    $tsJson = (& tailscale status --json | ConvertFrom-Json)
                    if ($tsJson.Self.DNSName) {
                        $detected = $tsJson.Self.DNSName.TrimEnd('.')
                    }
                } catch {}
            }
            $Domain = Prompt-Value -Label "Tailscale MagicDNS hostname (e.g. my-pc.tail1234.ts.net)" -DefaultValue $(if ($detected) { $detected } else { "yesson.tailnet.ts.net" })
        }
        if ([string]::IsNullOrWhiteSpace($UsercontentDomain)) { $UsercontentDomain = $Domain }
        if (-not $NonInteractive -and -not $TailscaleFunnel) {
            $pubAns = Prompt-Value -Label "Expose publicly via Tailscale Funnel? (y/N — N keeps it private to your Tailnet)" -DefaultValue "N"
            if ($pubAns -match '^[Yy]') { $tsSubcommand = "funnel" }
        }
    }
    "cloudflare" {
        if ([string]::IsNullOrWhiteSpace($Domain)) {
            $Domain = Prompt-Value -Label "Public Cloudflare domain (e.g. notes.example.com)"
        }
        if ([string]::IsNullOrWhiteSpace($Domain)) { throw "-Domain is required for cloudflare mode." }
        if ([string]::IsNullOrWhiteSpace($UsercontentDomain)) { $UsercontentDomain = "usercontent.$Domain" }
        if ([string]::IsNullOrWhiteSpace($TunnelToken)) {
            $TunnelToken = Prompt-Value -Label "Cloudflare Zero Trust Tunnel Token (CLOUDFLARE_TUNNEL_TOKEN)"
        }
    }
    "domain" {
        if ([string]::IsNullOrWhiteSpace($Domain)) {
            $Domain = Prompt-Value -Label "Primary HTTPS domain (e.g. notes.example.com)"
        }
        if ([string]::IsNullOrWhiteSpace($Domain)) { throw "-Domain is required for domain mode." }
        if ([string]::IsNullOrWhiteSpace($UsercontentDomain)) {
            $UsercontentDomain = Prompt-Value -Label "Isolated uploads domain" -DefaultValue "usercontent.$Domain"
        }
        if ([string]::IsNullOrWhiteSpace($Email)) {
            $Email = Prompt-Value -Label "Email for Let's Encrypt HTTPS certificates"
        }
        if ([string]::IsNullOrWhiteSpace($Email)) { throw "-Email is required for domain mode." }
    }
}

Write-Host "==> [3/6] Staging Docker Compose stack into $InstallDir..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $InstallDir, (Join-Path $InstallDir "backups"), (Join-Path $InstallDir "caddy") | Out-Null

Stage-RepoAsset -RelativePath "infra/docker-compose.prod.yml" -DestinationPath (Join-Path $InstallDir "docker-compose.prod.yml")
Stage-RepoAsset -RelativePath "infra/docker-compose.tunnel.yml" -DestinationPath (Join-Path $InstallDir "docker-compose.tunnel.yml")
Stage-RepoAsset -RelativePath "infra/caddy/Caddyfile" -DestinationPath (Join-Path $InstallDir "caddy\Caddyfile")

$envFile = Join-Path $InstallDir ".env"
if ((Test-Path $envFile) -and -not $ForceEnv) {
    Write-Host "==> [4/6] Preserving existing $envFile (pass -ForceEnv to regenerate secrets)." -ForegroundColor Yellow
} else {
    Write-Host "==> [4/6] Generating CSPRNG secrets & writing $envFile..." -ForegroundColor Cyan
    $authSecret = New-RandomHex -ByteLength 32
    $hostAdminToken = New-RandomHex -ByteLength 32
    $postgresPassword = New-RandomHex -ByteLength 24
    $tlsDirective = if ($Email) { $Email } else { "internal" }
    $isTunnel = ($Mode -eq "tailscale" -or $Mode -eq "cloudflare")

    $envContent = @(
        "# Yesson Always-On Production Environment (Windows Docker Desktop / WSL2)"
        "# Keep private. NEVER commit to version control."
        "YESSON_INSTALL_MODE=$Mode"
        "YESSON_VERSION=$Version"
        "APP_VERSION=$Version"
        "YESSON_DOMAIN=$Domain"
        "YESSON_USERCONTENT_DOMAIN=$UsercontentDomain"
        "YESSON_TLS_DIRECTIVE=$tlsDirective"
        "YESSON_SECURITY_PRESET=$SecurityPreset"
        ""
        "# Fail-closed pre-migration backups & seamless native Tauri/PWA sync (ADR-0016)"
        "AUTO_MIGRATE=true"
        "AUTO_MIGRATE_BACKUP=true"
        "ALLOW_NATIVE_CLIENTS=true"
        "CORS_ALLOWED_ORIGINS="
        "TRUST_PROXY=1"
        ""
        "# Cryptographic & Host Control-Plane Secrets"
        "AUTH_SECRET=$authSecret"
        "HOST_ADMIN_TOKEN=$hostAdminToken"
        "HOST_ADMIN_ALLOW_LOOPBACK=$(if ($isTunnel) { 'true' } else { 'false' })"
        "HOST_ADMIN_LOOPBACK_ONLY=$(if ($isTunnel) { 'true' } else { 'false' })"
        ""
        "# PostgreSQL 17"
        "POSTGRES_USER=yesson"
        "POSTGRES_PASSWORD=$postgresPassword"
        "POSTGRES_DB=yesson"
        ""
        "# Optional Cloudflare Tunnel Token"
        "CLOUDFLARE_TUNNEL_TOKEN=$TunnelToken"
    ) -join "`n"

    [System.IO.File]::WriteAllText($envFile, "$envContent`n", [System.Text.UTF8Encoding]::new($false))
    try {
        & icacls $envFile /inheritance:r /grant:r "${env:USERNAME}:(R,W)" | Out-Null
    } catch {}
}

# Write companion Windows rollback-capable updater script
$updaterPs1 = @'
[CmdletBinding()]
param(
    [string]$TargetVersion = "",
    [string]$InstallDir = $PSScriptRoot
)
$ErrorActionPreference = "Stop"
$envPath = Join-Path $InstallDir ".env"
if (-not (Test-Path $envPath)) { throw ".env not found at $envPath" }

function Get-EnvVal([string]$Key, [string]$Fallback = "") {
    $line = Get-Content $envPath | Where-Object { $_ -match "^$([regex]::Escape($Key))=" } | Select-Object -Last 1
    if ($line) { return $line.Substring($Key.Length + 1).Trim() }
    return $Fallback
}
function Set-EnvVal([string]$Key, [string]$Val) {
    $lines = Get-Content $envPath
    $updated = $false
    $out = foreach ($l in $lines) {
        if ($l -match "^$([regex]::Escape($Key))=") { $updated = $true; "$Key=$Val" } else { $l }
    }
    if (-not $updated) { $out += "$Key=$Val" }
    [System.IO.File]::WriteAllText($envPath, (($out -join "`n") + "`n"), [System.Text.UTF8Encoding]::new($false))
}

$prevVersion = Get-EnvVal "YESSON_VERSION" "v2.2.1"
$mode = Get-EnvVal "YESSON_INSTALL_MODE" "tailscale"
$pgUser = Get-EnvVal "POSTGRES_USER" "yesson"
$pgDb = Get-EnvVal "POSTGRES_DB" "yesson"

if ([string]::IsNullOrWhiteSpace($TargetVersion)) {
    $rel = Invoke-RestMethod -Uri "https://api.github.com/repos/patthecat2x3/Yesson/releases/latest" -Headers @{ Accept = "application/vnd.github+json" }
    $TargetVersion = "$($rel.tag_name)".Trim()
}
if ($TargetVersion -notmatch '^v\d+\.\d+\.\d+$') {
    throw "Refusing non-SemVer tag '$TargetVersion'. Only stable vX.Y.Z tags are allowed."
}
if ($TargetVersion -eq $prevVersion) {
    Write-Host "Already on pinned stable version $prevVersion." -ForegroundColor Green
    exit 0
}

$composeArgs = @("--env-file", $envPath, "-f", (Join-Path $InstallDir "docker-compose.prod.yml"))
if (($mode -eq "tailscale" -or $mode -eq "cloudflare") -and (Test-Path (Join-Path $InstallDir "docker-compose.tunnel.yml"))) {
    $composeArgs += @("-f", (Join-Path $InstallDir "docker-compose.tunnel.yml"))
}
if ($mode -eq "cloudflare") { $composeArgs += @("--profile", "cloudflare") }

$backupDir = Join-Path $InstallDir "backups"
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$ts = (Get-Date).ToUniversalTime().ToString("yyyyMMdd-HHmmss")
$dumpPath = Join-Path $backupDir "pre-update-$ts-$prevVersion.dump"

Write-Host "==> [1/4] Creating mandatory pre-update PostgreSQL backup ($dumpPath)..." -ForegroundColor Cyan
$dumpCmd = "pg_dump -U $pgUser -d $pgDb -Fc -Z 9 --no-owner --no-privileges"
& docker compose @composeArgs exec -T postgres sh -c $dumpCmd > $dumpPath
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $dumpPath) -or (Get-Item $dumpPath).Length -le 0) {
    if (Test-Path $dumpPath) { Remove-Item -Force $dumpPath }
    throw "Pre-update pg_dump failed; update aborted with zero changes applied."
}
$sha = (Get-FileHash -Algorithm SHA256 $dumpPath).Hash.ToLowerInvariant()
Set-Content -Path "$dumpPath.sha256" -Value "$sha  $(Split-Path -Leaf $dumpPath)" -Encoding Ascii

function Test-ContainerHealth {
    for ($i = 0; $i -lt 45; $i++) {
        & docker compose @composeArgs exec -T yesson-server node -e "fetch('http://127.0.0.1:3001/health').then(async (r)=>{if(!r.ok)process.exit(1);const b=await r.json();process.exit(b&&b.status==='ok'?0:1);}).catch(()=>process.exit(1));" 2>$null
        if ($LASTEXITCODE -eq 0) { return $true }
        Start-Sleep -Seconds 2
    }
    return $false
}

try {
    Write-Host "==> [2/4] Pulling pinned GHCR stable image $TargetVersion..." -ForegroundColor Cyan
    Set-EnvVal "YESSON_VERSION" $TargetVersion
    Set-EnvVal "APP_VERSION" $TargetVersion
    & docker compose @composeArgs pull yesson-server
    if ($LASTEXITCODE -ne 0) { throw "Failed to pull $TargetVersion" }

    Write-Host "==> [3/4] Restarting yesson-server..." -ForegroundColor Cyan
    & docker compose @composeArgs up -d --no-deps yesson-server
    if ($LASTEXITCODE -ne 0) { throw "Failed to start $TargetVersion" }

    Write-Host "==> [4/4] Verifying live /health..." -ForegroundColor Cyan
    if (-not (Test-ContainerHealth)) { throw "Health check failed on $TargetVersion" }
    Write-Host "SUCCESS: Upgraded Yesson $prevVersion -> $TargetVersion." -ForegroundColor Green
} catch {
    Write-Warning "Update failed ($($_.Exception.Message)). Rolling back to $prevVersion..."
    Set-EnvVal "YESSON_VERSION" $prevVersion
    Set-EnvVal "APP_VERSION" $prevVersion
    & docker compose @composeArgs up -d --no-deps yesson-server | Out-Null
    Test-ContainerHealth | Out-Null
    throw
}
'@
[System.IO.File]::WriteAllText((Join-Path $InstallDir "Update-YessonServer.ps1"), "$updaterPs1`n", [System.Text.UTF8Encoding]::new($false))

$composeArgs = @("--env-file", $envFile, "-f", (Join-Path $InstallDir "docker-compose.prod.yml"))
if ($Mode -eq "tailscale" -or $Mode -eq "cloudflare") {
    $composeArgs += @("-f", (Join-Path $InstallDir "docker-compose.tunnel.yml"))
}
if ($Mode -eq "cloudflare") {
    $composeArgs += @("--profile", "cloudflare")
}

Write-Host "==> [5/6] Pulling pinned GHCR stable image ($Version) and starting stack..." -ForegroundColor Cyan
Push-Location $InstallDir
try {
    & docker compose @composeArgs pull
    if ($LASTEXITCODE -ne 0) { throw "docker compose pull failed." }
    & docker compose @composeArgs up -d
    if ($LASTEXITCODE -ne 0) { throw "docker compose up -d failed." }

    if ($Mode -eq "tailscale" -and (Get-Command tailscale -ErrorAction SilentlyContinue)) {
        Write-Host "==> Configuring Tailscale $tsSubcommand HTTPS proxy (-> 127.0.0.1:3001 & /ws -> 127.0.0.1:1234)..." -ForegroundColor Cyan
        & tailscale $tsSubcommand --bg --https=443 --set-path=/ws http://127.0.0.1:1234
        & tailscale $tsSubcommand --bg --https=443 http://127.0.0.1:3001
    }

    Write-Host "==> [6/6] Verifying live /health..." -ForegroundColor Cyan
    $healthy = $false
    for ($i = 0; $i -lt 45; $i++) {
        & docker compose @composeArgs exec -T yesson-server node -e "fetch('http://127.0.0.1:3001/health').then(async (r)=>{if(!r.ok)process.exit(1);const b=await r.json();process.exit(b&&b.status==='ok'?0:1);}).catch(()=>process.exit(1));" 2>$null
        if ($LASTEXITCODE -eq 0) { $healthy = $true; break }
        Start-Sleep -Seconds 2
    }
    if (-not $healthy) {
        throw "yesson-server did not report /health ok within 90s. Run 'docker compose logs yesson-server' in $InstallDir."
    }
} finally {
    Pop-Location
}

Write-Host ""
Write-Host "========================================================================" -ForegroundColor Green
Write-Host " Yesson Always-On Server is LIVE ($Version)" -ForegroundColor Green
Write-Host "========================================================================" -ForegroundColor Green
Write-Host "  App URL        : https://$Domain"
Write-Host "  Local Portal   : http://127.0.0.1:3001/hosting"
Write-Host "  Install Dir    : $InstallDir"
Write-Host "  Env Secrets    : $envFile"
Write-Host "  Safe Updater   : powershell -ExecutionPolicy Bypass -File `"$InstallDir\Update-YessonServer.ps1`""
Write-Host "========================================================================" -ForegroundColor Green
