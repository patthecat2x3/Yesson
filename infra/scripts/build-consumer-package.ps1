<#
.SYNOPSIS
    Builds a self-contained Yesson Consumer / Real-User Manual Testing Package.
.DESCRIPTION
    Assembles `dist-consumer/Yesson-Testing-Package/` (and `.zip`) containing:
      1. Freshly rebuilt Windows Desktop App (Tauri v2 NSIS `.exe`, `.msi`, portable `.exe`)
         with offline IndexedDB persistence + automatic Hocuspocus CRDT reconnect resync.
      2. Production Offline-First Mobile PWA bundle (`web-dist/` with `sw.js` & `manifest.webmanifest`).
      3. Single-origin HTTP/HTTPS LAN Host Launcher (`host/Start-Yesson-Host.bat` + `lan-gateway.mjs`)
         with QR setup portal (`/connect`), local Root CA (`/ca.crt`), `/api` proxy, and `/ws` sync proxy.
      4. Complete Manual Testing Guide (`README_MANUAL_TESTING.md`) covering Desktop offline/resync,
         Android Mobile PWA install + Airplane-mode offline/resync, and Windows/Android Browser perf testing.
#>
[CmdletBinding()]
param(
    [string]$RepoRoot = "D:\DEV\yesson",
    [string]$OutputRoot = "D:\DEV\yesson\dist-consumer",
    [switch]$SkipBuild,
    [switch]$SkipDesktopBuild
)

$ErrorActionPreference = "Stop"

$pkgName = "Yesson-Testing-Package"
$pkgDir = Join-Path $OutputRoot $pkgName
$zipPath = Join-Path $OutputRoot "$pkgName.zip"

Push-Location $RepoRoot
try {
    if (-not $SkipBuild) {
        Write-Host "=== [1/4] Building Web PWA & Server packages ===" -ForegroundColor Cyan
        & pnpm --filter @yesson/web build
        if ($LASTEXITCODE -ne 0) { throw "Web PWA build failed" }

        & pnpm turbo run build --filter=@yesson/server...
        if ($LASTEXITCODE -ne 0) { throw "Server workspace build failed" }

        if (-not $SkipDesktopBuild) {
            Write-Host "=== [2/4] Building Tauri v2 Windows Desktop App (NSIS + MSI + Portable) ===" -ForegroundColor Cyan
            & pnpm --filter @yesson/desktop build
            if ($LASTEXITCODE -ne 0) { throw "Desktop Tauri build failed" }
        }
        else {
            Write-Host "=== [2/4] Skipping Desktop rebuild (-SkipDesktopBuild) ===" -ForegroundColor Yellow
        }
    }
    else {
        Write-Host "=== [1-2/4] Skipping builds (-SkipBuild) ===" -ForegroundColor Yellow
    }

    Write-Host "=== [3/4] Staging Consumer Testing Package at $pkgDir ===" -ForegroundColor Cyan
    if (Test-Path $pkgDir) { Remove-Item -Recurse -Force $pkgDir }
    if (Test-Path $zipPath) { Remove-Item -Force $zipPath }

    $desktopOut = Join-Path $pkgDir "desktop"
    $webOut = Join-Path $pkgDir "web-dist"
    $hostOut = Join-Path $pkgDir "host"
    New-Item -ItemType Directory -Force -Path $desktopOut, $webOut, $hostOut | Out-Null

    # Copy Production PWA Web Dist
    $webDistSrc = Join-Path $RepoRoot "apps\web\dist"
    if (-not (Test-Path (Join-Path $webDistSrc "sw.js"))) {
        throw "Production web dist (sw.js) missing at $webDistSrc"
    }
    Copy-Item -Recurse -Force (Join-Path $webDistSrc "*") $webOut

    # Copy Windows Desktop Installers + Portable Executable
    $tauriRelease = Join-Path $RepoRoot "apps\desktop\src-tauri\target\release"
    $nsisExe = Get-ChildItem (Join-Path $tauriRelease "bundle\nsis\*.exe") -ErrorAction SilentlyContinue | Select-Object -First 1
    $msiFile = Get-ChildItem (Join-Path $tauriRelease "bundle\msi\*.msi") -ErrorAction SilentlyContinue | Select-Object -First 1
    $portableExe = Join-Path $tauriRelease "yesson-desktop.exe"

    if ($nsisExe) { Copy-Item -Force $nsisExe.FullName $desktopOut }
    if ($msiFile) { Copy-Item -Force $msiFile.FullName $desktopOut }
    if (Test-Path $portableExe) { Copy-Item -Force $portableExe $desktopOut }

    if (-not $nsisExe -and -not $msiFile -and -not (Test-Path $portableExe)) {
        throw "No Desktop binaries found under $tauriRelease. Run without -SkipDesktopBuild."
    }

    # Copy LAN Gateway script
    Copy-Item -Force (Join-Path $RepoRoot "infra\consumer\lan-gateway.mjs") (Join-Path $hostOut "lan-gateway.mjs")

    # Write Start-Yesson-Host.ps1
    $launcherPs1 = @'
<#
.SYNOPSIS
    Starts the complete Yesson Testing Host (Postgres + Valkey + API + Hocuspocus + HTTP/HTTPS LAN Gateway).
#>
[CmdletBinding()]
param(
    [string]$RepoRoot = "D:\DEV\yesson",
    [int]$ApiPort = 3001,
    [int]$WsPort = 1234,
    [int]$HttpPort = 4173,
    [int]$HttpsPort = 8443,
    [switch]$LocalOnlyNoAuth,
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$HostDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$PackageDir = Split-Path -Parent $HostDir
$WebDistDir = Join-Path $PackageDir "web-dist"
$TlsDir = Join-Path $HostDir "tls"
$GatewayScript = Join-Path $HostDir "lan-gateway.mjs"
$AuthSecretFile = Join-Path $HostDir ".auth-secret"

if (-not (Test-Path $RepoRoot)) {
    throw "Yesson source repo not found at $RepoRoot. Pass -RepoRoot <path-to-yesson>."
}

# Ensure a persistent >= 32-byte CSPRNG AUTH_SECRET for fail-closed production boots
if (-not (Test-Path $AuthSecretFile)) {
    $secretBytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($secretBytes) } finally { $rng.Dispose() }
    $generatedSecret = ([System.BitConverter]::ToString($secretBytes) -replace '-', '').ToLowerInvariant()
    [System.IO.File]::WriteAllText($AuthSecretFile, "$generatedSecret`n", [System.Text.UTF8Encoding]::new($false))
}
$AuthSecret = (Get-Content -Raw $AuthSecretFile).Trim()

Write-Host "=== [1/4] Starting PostgreSQL 17 & Valkey 8 (Docker Compose) ===" -ForegroundColor Cyan
Push-Location $RepoRoot
try {
    & docker compose -f infra/docker-compose.yml up -d
    if ($LASTEXITCODE -ne 0) { throw "Failed to start Docker Compose services" }

    Write-Host "=== [2/4] Ensuring PostgreSQL migrations are up to date ===" -ForegroundColor Cyan
    $env:DATABASE_URL = "postgres://yesson:yesson_dev_password_change_me@127.0.0.1:5432/yesson_dev"
    $env:VALKEY_URL = "redis://127.0.0.1:6379"
    & pnpm db:migrate
    if ($LASTEXITCODE -ne 0) { throw "Database migration failed" }
}
finally {
    Pop-Location
}

Write-Host "=== [3/4] Launching @yesson/server (API :$ApiPort + Hocuspocus WS :$WsPort) ===" -ForegroundColor Cyan
# Avoid NODE_ENV=production + REQUIRE_AUTH=false fail-closed startup collision:
# bind strictly to 127.0.0.1 (proxied by lan-gateway.mjs) with REQUIRE_AUTH=true and a CSPRNG AUTH_SECRET.
# Opt-in -LocalOnlyNoAuth explicitly enables loopback-only YESSON_LOCAL_ONLY=true mode.
$serverEnv = @{
    NODE_ENV             = "production"
    HOST                 = "127.0.0.1"
    PORT                 = "$ApiPort"
    ENABLE_HOCUSPOCUS    = "true"
    HOCUSPOCUS_PORT      = "$WsPort"
    DATABASE_URL         = "postgres://yesson:yesson_dev_password_change_me@127.0.0.1:5432/yesson_dev"
    VALKEY_URL           = "redis://127.0.0.1:6379"
    AUTH_SECRET          = $AuthSecret
    ALLOW_NATIVE_CLIENTS = "true"
    TRUST_PROXY          = if ($LocalOnlyNoAuth) { "false" } else { "1" }
    YESSON_LOCAL_ONLY    = if ($LocalOnlyNoAuth) { "true" } else { "false" }
    REQUIRE_AUTH         = if ($LocalOnlyNoAuth) { "false" } else { "true" }
}
foreach ($kv in $serverEnv.GetEnumerator()) {
    [System.Environment]::SetEnvironmentVariable($kv.Key, $kv.Value, "Process")
}

$serverProc = Start-Process -FilePath "node" `
    -ArgumentList @((Join-Path $RepoRoot "apps\server\dist\index.js")) `
    -WorkingDirectory $RepoRoot `
    -PassThru -NoNewWindow

$gwProc = $null
try {
    # Wait for /health
    $ready = $false
    for ($i = 0; $i -lt 50; $i++) {
        try {
            $resp = Invoke-RestMethod -Uri "http://127.0.0.1:$ApiPort/health" -TimeoutSec 2
            if ($resp.status -eq "ok") { $ready = $true; break }
        } catch {}
        Start-Sleep -Milliseconds 300
    }
    if (-not $ready) { throw "Timed out waiting for @yesson/server on :$ApiPort" }

    Write-Host "=== [4/4] Launching HTTP (:$HttpPort) + HTTPS (:$HttpsPort) Single-Origin LAN Gateway ===" -ForegroundColor Cyan
    $gwProc = Start-Process -FilePath "node" `
        -ArgumentList @(
            $GatewayScript,
            "--web-dist", $WebDistDir,
            "--api-target", "http://127.0.0.1:$ApiPort",
            "--ws-target", "ws://127.0.0.1:$WsPort",
            "--http-port", "$HttpPort",
            "--https-port", "$HttpsPort",
            "--tls-dir", $TlsDir
        ) `
        -WorkingDirectory $HostDir `
        -PassThru -NoNewWindow

    Start-Sleep -Seconds 2
    if (-not $NoBrowser) {
        Start-Process "http://127.0.0.1:$HttpPort/connect"
    }

    Write-Host "`nPress Ctrl+C in this window to stop the Yesson Testing Host cleanly..." -ForegroundColor Green
    while (-not $serverProc.HasExited -and -not $gwProc.HasExited) {
        Start-Sleep -Seconds 1
    }
}
finally {
    Write-Host "`nStopping Yesson Testing Host..." -ForegroundColor Yellow
    if ($gwProc -and -not $gwProc.HasExited) { Stop-Process -Id $gwProc.Id -Force -ErrorAction SilentlyContinue }
    if ($serverProc -and -not $serverProc.HasExited) { Stop-Process -Id $serverProc.Id -Force -ErrorAction SilentlyContinue }
}
'@
    Set-Content -Path (Join-Path $hostOut "Start-Yesson-Host.ps1") -Value $launcherPs1 -Encoding UTF8

    # Write double-click .bat wrapper
    $launcherBat = "@echo off`r`npowershell -NoProfile -ExecutionPolicy Bypass -File `"%~dp0Start-Yesson-Host.ps1`" %*`r`npause`r`n"
    Set-Content -Path (Join-Path $hostOut "Start-Yesson-Host.bat") -Value $launcherBat -Encoding Ascii

    # Write comprehensive consumer manual testing guide
    $readmeMd = @'
# Yesson — Real-User Consumer Testing Package (MS-12)

Welcome! This package lets you manually test **Yesson** end-to-end across:
1. **Windows Desktop App** (Tauri v2) — offline-capable with automatic CRDT resync on reconnect.
2. **Android / iOS Mobile App** (Installable Offline-First PWA) — offline cold-boot + Airplane-mode editing + automatic CRDT resync on reconnect.
3. **Windows & Android Web Browsers** — direct LAN access to evaluate real-world UI smoothness, 5,000-block editor typing FPS, and 100,000-row virtualized table scroll performance.

---

## Package Contents

- `desktop/`
  - `Yesson_0.1.0_x64-setup.exe` — Windows NSIS installer (recommended, installs per-user, zero admin required)
  - `Yesson_0.1.0_x64_en-US.msi` — Windows MSI installer
  - `yesson-desktop.exe` — Portable standalone executable (no install required)
- `host/`
  - `Start-Yesson-Host.bat` / `Start-Yesson-Host.ps1` — 1-click launcher starting Postgres 17, Valkey 8, `@yesson/server` (REST + Hocuspocus WS), and the dual HTTP/HTTPS single-origin LAN Gateway
  - `lan-gateway.mjs` — Zero-dependency HTTP (`:4173`) + HTTPS (`:8443`) reverse proxy & `/connect` QR setup portal
- `web-dist/` — Pre-built production offline-first PWA (`index.html`, `sw.js`, `manifest.webmanifest`, icons)

---

## Step 1 — Start the Local / LAN Test Host

1. Ensure **Docker Desktop** is running on your Windows host PC.
2. Double-click **`host\Start-Yesson-Host.bat`** (or run `powershell -ExecutionPolicy Bypass -File host\Start-Yesson-Host.ps1`).
3. Your browser opens **`http://127.0.0.1:4173/connect`** automatically, displaying:
   - Your host PC's LAN IPv4 addresses (e.g. `192.168.1.14`)
   - Scannable **QR codes** for Android & other Windows devices on the same Wi-Fi
   - Download link for the auto-generated local Root CA (`yesson-lan-ca.crt`)

> **Firewall Note:** If your Android phone cannot reach the host over Wi-Fi, ensure your Wi-Fi network profile is set to **Private** (or allow inbound TCP ports `4173`, `8443`, `3001`, `1234` in Windows Defender Firewall).

---

## Step 2 — Windows Desktop App (Offline -> Edit -> Reconnect Resync)

1. Install **`desktop\Yesson_0.1.0_x64-setup.exe`** (or double-click portable **`desktop\yesson-desktop.exe`**).
2. On first launch, enter your host URL in **Connect Your Yesson Server**:
   - Single-origin LAN gateway: `http://<HOST-LAN-IP>:4173` (or `http://127.0.0.1:4173` on the same PC — automatically derives `/ws`)
   - Direct API server: `http://<HOST-LAN-IP>:3001` (automatically derives `:1234` for Hocuspocus)
3. Click **Test Connection** -> **Save & Connect**.
4. **Verify Offline + Resync:**
   - Create or edit a page and toggle **Page Menu (`⋯`) -> Available offline**.
   - Disconnect Wi-Fi/Ethernet (or close `Start-Yesson-Host.bat`).
   - Confirm the subtle **Offline** badge appears in the TopBar, keep editing text, close and reopen the Desktop app while still offline -> your real workspace & edits load immediately from IndexedDB (`y-indexeddb` + `yesson-offline-cache-v1`).
   - Reconnect Wi-Fi / restart the host -> Desktop automatically upgrades back to live sync and merges your offline edits conflict-free into PostgreSQL & any connected Android/Browser client!

---

## Step 3 — Android Mobile App (Installable Offline PWA + Auto-Resync)

Android Chrome requires a **Secure Context (HTTPS)** for Service Worker offline cold-boot and Home-Screen PWA installation over LAN Wi-Fi. Choose either option:

### Option A — Full HTTPS Standalone Mobile App (Recommended)
1. On your Android phone (same Wi-Fi), open **`http://<HOST-LAN-IP>:4173/connect`** (or scan the HTTP QR code).
2. Tap **Download Local Root CA (`yesson-lan-ca.crt`)**.
3. Open Android **Settings -> Security & privacy -> More security -> Encryption & credentials -> Install a certificate -> CA certificate** -> select `yesson-lan-ca.crt`.
4. Open **`https://<HOST-LAN-IP>:8443/`** in Android Chrome (or scan the green HTTPS QR code).
5. Tap the Yesson **Install** banner (or Chrome menu **`⋮` -> Install app**). Yesson now launches full-screen from your Android Home Screen as a standalone app.

### Option B — Zero-Certificate Fast LAN Mode (Chrome Flag)
1. In Android Chrome, visit `chrome://flags/#unsafely-treat-insecure-origin-as-secure`.
2. Enable it, add `http://<HOST-LAN-IP>:4173`, and relaunch Chrome.
3. Visit **`http://<HOST-LAN-IP>:4173/`** — Service Worker offline caching and PWA install work immediately over HTTP.

### Verify Mobile Offline + Cross-Device Resync
1. Open the same page on **Android Mobile** and **Windows Desktop** — watch live real-time typing sync across both devices.
2. On Android, turn on **Airplane Mode** (and edit a different paragraph on Windows Desktop simultaneously).
3. Close and reopen the installed Yesson Android app while still in **Airplane Mode** -> instant Service Worker cold-boot + IndexedDB load! Type an offline paragraph on Android.
4. Turn **Airplane Mode OFF** -> within seconds both Android and Windows Desktop converge with **100% of both edits preserved** (conflict-free Yjs CRDT merge).

---

## Step 4 — Browser Web Performance Testing (Windows & Android)

Open **`http://<HOST-LAN-IP>:4173/`** (or **`https://<HOST-LAN-IP>:8443/`**) in **Chrome, Edge, or Firefox on Windows** and **Chrome on Android**, then verify real-world performance:

1. **5,000-Block Editor Typing FPS:**
   - Open DevTools Console (`F12` on Windows, or `chrome://inspect` USB debugging for Android) and run the snippet shown on `/connect` (`window.__YESSON_EDITOR_BENCH__.loadSyntheticBlocks(5000)` + 20-frame rAF typing loop).
   - Target budget: **`~60.0 FPS` / `0` dropped frames**.
2. **100,000-Row Virtualized Table Scroll:**
   - Type `/database` -> select **Database - Inline**, then run `window.__yessonSeedRows(100000)` in DevTools Console.
   - Scroll rapidly with mouse wheel / scrollbar (Windows) or touch fling (Android) — verify smooth 60 FPS scrolling and instant jump to `Scale Row #100000` with `< 80` DOM rows rendered.
3. **Active Session Memory:**
   - Switch rapidly across Pages, Inline DB, Home, Inbox, and Graph View -> check DevTools Memory / Performance Monitor (`< 180 MB` JS heap).
'@
    Set-Content -Path (Join-Path $pkgDir "README_MANUAL_TESTING.md") -Value $readmeMd -Encoding UTF8

    # Generate SHA-256 manifest for key binaries
    $hashLines = @()
    foreach ($f in (Get-ChildItem -File $desktopOut)) {
        $h = (Get-FileHash -Algorithm SHA256 $f.FullName).Hash.ToLowerInvariant()
        $hashLines += "$h  desktop/$($f.Name)"
    }
    Set-Content -Path (Join-Path $pkgDir "SHA256SUMS.txt") -Value ($hashLines -join "`n") -Encoding UTF8

    Write-Host "=== [4/4] Creating shareable ZIP archive: $zipPath ===" -ForegroundColor Cyan
    Compress-Archive -Path $pkgDir -DestinationPath $zipPath -Force

    $zipInfo = Get-Item $zipPath
    Write-Host "`nCONSUMER PACKAGE READY:" -ForegroundColor Green
    Write-Host "  Folder : $pkgDir"
    Write-Host "  Archive: $zipPath ($([Math]::Round($zipInfo.Length / 1MB, 2)) MB)"
    foreach ($line in $hashLines) {
        Write-Host "  SHA256 : $line"
    }
}
finally {
    Pop-Location
}
