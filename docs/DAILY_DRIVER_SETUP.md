# Yesson Daily-Driver Setup & Release Signing Guide

This plain-English guide gets your always-on Yesson workspace running across **Windows Desktop**, **Android (PWA or Native `.apk`)**, and **Web browsers** with automatic safe backups, 1-command upgrades, and optional `$0` release signing keys.

---

## 1. Choose & Deploy an Always-On Server (1 Command)

Yesson publishes multi-architecture container images (`linux/amd64` + `linux/arm64`) to GitHub Container Registry (`ghcr.io/patthecat2x3/yesson-server`) strictly on stable SemVer tags (`vX.Y.Z`). Your daily data stays completely isolated from ongoing development on `main`.

| Option                                                                  | Monthly Cost | Best For                                                    | Router Port-Forwarding Needed?                    |
| ----------------------------------------------------------------------- | ------------ | ----------------------------------------------------------- | ------------------------------------------------- |
| **A. Oracle Cloud Always-Free ARM64**                                   | **$0/mo**    | Best free 24/7 cloud server (up to 4 ARM OCPUs / 24 GB RAM) | No (allow ports 80/443 in OCI VCN Security List)  |
| **B. Home Mini-PC / NAS / Windows PC + Tailscale or Cloudflare Tunnel** | **$0/mo**    | Keep 100% of data physically at home behind your router     | **No** (zero port forwarding via Tunnel override) |
| **C. Budget VPS (Hetzner, DigitalOcean, Linode, etc.)**                 | **$4–6/mo**  | Simplest standard Linux cloud server with public IP         | No (standard public IP)                           |

### Option A — Oracle Cloud Always-Free ARM64 (`$0/mo`, Ubuntu 22.04/24.04)

1. Create an **Always Free Ampere A1 (ARM64)** Ubuntu VM in Oracle Cloud Console.
2. In your OCI **VCN → Subnet → Security List → Ingress Rules**, allow TCP ports `80` and `443` from `0.0.0.0/0`.
3. Point your domain (e.g., `notes.example.com` and `usercontent.example.com`) to the VM's public IPv4 address.
4. SSH into the VM and run the 1-command Easy Installer (automatically installs Docker, unlocks OCI's built-in `iptables` rules for 80/443, generates random `.env` secrets, starts PostgreSQL 17 + Caddy HTTPS, and installs `yesson-update`):

```bash
curl -fsSL https://raw.githubusercontent.com/patthecat2x3/Yesson/main/infra/scripts/install-server.sh | sudo bash -s -- --mode domain --domain notes.example.com --email you@example.com
```

### Option B — Home PC / Mini-PC / NAS + Tailscale or Cloudflare Tunnel (`$0/mo`, Zero Port Forwarding)

Use this option when your server sits behind a home router or CGNAT. The installer automatically applies `infra/docker-compose.tunnel.yml` so host ports `80`/`443` are never claimed.

**Linux Mini-PC / Raspberry Pi / NAS (Tailscale Private Tailnet HTTPS):**

```bash
curl -fsSL https://raw.githubusercontent.com/patthecat2x3/Yesson/main/infra/scripts/install-server.sh | sudo bash -s -- --mode tailscale
```

**Linux Mini-PC / NAS (Cloudflare Zero Trust Tunnel):**

```bash
curl -fsSL https://raw.githubusercontent.com/patthecat2x3/Yesson/main/infra/scripts/install-server.sh | sudo bash -s -- --mode cloudflare --domain notes.example.com --tunnel-token "<YOUR_CLOUDFLARE_TUNNEL_TOKEN>"
```

**Windows Home PC (Docker Desktop + WSL2 + Tailscale or Cloudflare Tunnel):**

Open PowerShell and run:

```powershell
Invoke-WebRequest -UseBasicParsing -Uri "https://raw.githubusercontent.com/patthecat2x3/Yesson/main/infra/scripts/install-server.ps1" -OutFile "$env:TEMP\install-server.ps1"
powershell -ExecutionPolicy Bypass -File "$env:TEMP\install-server.ps1" -Mode tailscale
```

_(Pass `-Mode cloudflare -Domain notes.example.com -TunnelToken "<TOKEN>"` for Cloudflare Tunnel, or omit `-Mode` for the interactive menu.)_

### Option C — Standard `$4–6/mo` Linux VPS (Hetzner / DigitalOcean / Linode)

1. Point `notes.example.com` and `usercontent.notes.example.com` to your VPS IP.
2. SSH into the VPS and run:

```bash
curl -fsSL https://raw.githubusercontent.com/patthecat2x3/Yesson/main/infra/scripts/install-server.sh | sudo bash -s -- --mode domain --domain notes.example.com --email you@example.com
```

When the installer finishes, it prints your live URL (`https://<your-domain>`), your Hosting Portal URL (`https://<your-domain>/hosting`), and the path to `.env` (`chmod 600`), where `HOST_ADMIN_TOKEN` is stored.

---

## 2. Connect Windows Desktop & Android

On first launch, Yesson displays the **Startup Mode Picker** so you never accidentally edit an unsynced local sandbox:

1. **Connect to Always-On Server** — Paste your server URL (e.g., `https://notes.example.com`) and sign in for live cross-device sync.
2. **Set Up a New Always-On Server** — Jump directly to the guided installer & Hosting Portal.
3. **Use Local-Only on This Device** — Explicit offline opt-in; displays a persistent **`Local-Only (Not Syncing)`** pill in the top bar with a 1-click **Connect** button whenever you are ready to sync.

### Windows Desktop App (1-Click Auto-Updating)

1. Download **`Yesson_<version>_x64-setup.exe`** (recommended per-user NSIS installer — no Windows UAC admin prompt required) or the `.msi` installer from [GitHub Releases](https://github.com/patthecat2x3/Yesson/releases/latest).
2. Optional checksum verification in PowerShell against `SHA256SUMS.txt`:
   ```powershell
   Get-FileHash .\Yesson_2.1.0_x64-setup.exe -Algorithm SHA256
   ```
3. Run the installer, choose **Connect to Always-On Server**, paste `https://<your-domain>`, and sign in.
4. **Updating Windows Desktop:** Whenever a new stable tag (`vX.Y.Z`) ships, Yesson verifies the Minisign signature in `latest.json` and surfaces a subtle **Update & Restart** action in the banner and in **Settings → About & Updates**.

### Android — Two First-Class Options

#### Option 1: Installable HTTPS PWA (1-Tap Install, Instant Auto-Updates)

Recommended if your server uses standard HTTPS (Caddy Let's Encrypt, Tailscale HTTPS, or Cloudflare Tunnel):

1. Open `https://<your-domain>` in **Chrome for Android** (or Edge / Brave).
2. Sign in to your Yesson workspace.
3. Tap the browser menu (`⋮`) → **Install app** (or **Add to Home screen**).
4. Every future server upgrade updates the PWA automatically on reload — zero custom certificates and zero sideloading required.

#### Option 2: Native Signed Android `.apk` (GitHub Releases)

1. On your Android phone, open [GitHub Releases](https://github.com/patthecat2x3/Yesson/releases/latest) and download **`yesson-<version>-android.apk`**.
2. Tap the downloaded `.apk` to install (grant **Install unknown apps** for your browser once when prompted by Android).
3. Launch Yesson, choose **Connect to Always-On Server**, enter `https://<your-domain>`, and sign in.
4. **Updating Android `.apk`:** Open **Settings → About & Updates** (or tap the subtle update banner) → tap **Download Update APK**. Because releases are signed with one consistent Android keystore, installing the new `.apk` updates in place while preserving your local session and settings.

---

## 3. 1-Command Server Upgrades & Automatic Backups

### Fail-Closed Pre-Migration Backups (`AUTO_MIGRATE`)

`infra/docker-compose.prod.yml` enables `AUTO_MIGRATE=true` and `AUTO_MIGRATE_BACKUP=true` by default:

- Before applying any pending PostgreSQL schema migrations on boot, `yesson-server` acquires a PostgreSQL advisory lock and runs `pg_dump -Fc -Z 9 --no-owner --no-privileges` plus a `.sha256` checksum into `/var/lib/yesson/backups/pre-migrate-<timestamp>-<version>.dump`.
- **Fail-closed safety:** If `pg_dump` fails or produces an empty archive, startup aborts immediately and **zero** database schema changes are applied.

### 1-Command Safe Upgrade (With Automatic Rollback)

**Linux (Oracle Cloud / VPS / Home Mini-PC):**

```bash
# Upgrade to the latest stable vX.Y.Z GitHub Release tag
sudo yesson-update

# Or upgrade to a specific pinned stable tag
sudo yesson-update v2.1.1
```

`yesson-update.sh` runs a full 4-step pipeline:

1. Creates a verified pre-update PostgreSQL dump (`pre-update-<timestamp>-<prev>.dump` + `.sha256`).
2. Pins `YESSON_VERSION` in `.env` and pulls the signed GHCR multi-arch image.
3. Restarts `yesson-server` cleanly.
4. Polls `/health` for up to 90 seconds — if `/health` fails, it **automatically restores the previous `.env`, PostgreSQL dump, and container image**.

**Windows Home PC:**

```powershell
powershell -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\Yesson-Server\Update-YessonServer.ps1"
```

### Off-Site Backups & Restore Drills

- **Scheduled Backup (`pg_dump` + Obsidian Markdown Export Mirror + Blobs + optional `rclone`):**
  - Linux/macOS: `bash infra/scripts/backup.sh`
  - Windows: `powershell -ExecutionPolicy Bypass -File infra/scripts/backup.ps1`
- **Automated Ephemeral Restore Drill (proves backups actually restore cleanly):**
  - Linux/macOS: `bash infra/scripts/restore-drill.sh`
  - Windows: `powershell -ExecutionPolicy Bypass -File infra/scripts/restore-drill.ps1`

---

## 4. One-Time `$0` GitHub Actions Signing Keys (For Maintainers)

Configuring signing keys once lets `.github/workflows/release.yml` automatically build and sign both the **Windows 1-click auto-updater** (`latest.json` + `.sig`) and the **Android release `.apk`** on every `vX.Y.Z` tag push at `$0` cost.

> **CRITICAL SECURITY RULE:**
> Generate all signing keys in a **private local folder OUTSIDE `D:\DEV\yesson`** (for example, `C:\Users\<You>\.yesson-signing-keys` on Windows or `~/.yesson-signing-keys` on Linux/macOS). **NEVER** copy private `.key`, `.keystore`, or `.jks` files into the repository — `.gitignore`, `pnpm check:secrets`, and `.githooks/pre-commit` will block them. Back up your generated files in your password manager (1Password / Bitwarden / KeePassXC).

### Step A — Generate the Tauri Minisign Updater Keypair (`$0`)

1. Create a private directory outside the repo and generate the keypair:
   ```powershell
   $keyDir = "$HOME\.yesson-signing-keys"
   New-Item -ItemType Directory -Force -Path $keyDir | Out-Null
   pnpm --filter @yesson/desktop exec tauri signer generate -w "$keyDir\yesson-updater.key"
   ```
   Choose a strong password when prompted (or press Enter for none, then record it in your password manager).
2. Copy the **public key** (`$keyDir\yesson-updater.key.pub`) — this file is safe to commit — into `apps/desktop/src-tauri/tauri.conf.json` under `plugins.updater.pubkey`:
   ```json
   "updater": {
     "pubkey": "<contents of yesson-updater.key.pub>",
     "endpoints": ["https://github.com/patthecat2x3/Yesson/releases/latest/download/latest.json"]
   }
   ```
3. Copy the **private key** contents (`Get-Content -Raw "$keyDir\yesson-updater.key"`) into GitHub Secret **`TAURI_SIGNING_PRIVATE_KEY`**, and its password (if set) into **`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`**.

### Step B — Generate the Android Release Keystore (`$0`)

1. Using JDK 17+ `keytool`, create a long-lived RSA keystore outside the repo:
   ```powershell
   $keyDir = "$HOME\.yesson-signing-keys"
   keytool -genkeypair -v `
     -keystore "$keyDir\yesson-release.keystore" `
     -alias yesson-release `
     -keyalg RSA -keysize 2048 -validity 10000
   ```
   _(Keep the same keystore forever — Android requires the same signing certificate for in-place `.apk` upgrades without losing app data.)_
2. Base64-encode the keystore for GitHub Secrets:
   - **Windows PowerShell:**
     ```powershell
     [Convert]::ToBase64String([IO.File]::ReadAllBytes("$HOME\.yesson-signing-keys\yesson-release.keystore")) | Set-Clipboard
     ```
   - **Linux / macOS:**
     ```bash
     base64 -w 0 ~/.yesson-signing-keys/yesson-release.keystore
     ```

### Step C — Add Secrets in GitHub Repository Settings

Open your repository on GitHub → **Settings → Secrets and variables → Actions → New repository secret**:

| Secret Name                          | Required For                                          | Value                                                                               |
| ------------------------------------ | ----------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `TAURI_SIGNING_PRIVATE_KEY`          | Windows 1-click auto-updater (`.sig` + `latest.json`) | Full text contents of `yesson-updater.key`                                          |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Windows 1-click auto-updater (if password-protected)  | Password chosen during `tauri signer generate`                                      |
| `TAURI_SIGNING_PUBLIC_KEY`           | Optional compile-time override for `pubkey`           | Contents of `yesson-updater.key.pub` (optional if already set in `tauri.conf.json`) |
| `ANDROID_KEYSTORE_BASE64`            | Signed Android `.apk`                                 | Single-line base64 string of `yesson-release.keystore`                              |
| `ANDROID_KEYSTORE_PASSWORD`          | Signed Android `.apk`                                 | Keystore password chosen in `keytool`                                               |
| `ANDROID_KEY_ALIAS`                  | Signed Android `.apk`                                 | `yesson-release` (or your chosen alias)                                             |
| `ANDROID_KEY_PASSWORD`               | Signed Android `.apk`                                 | Key password chosen in `keytool`                                                    |
| `WINDOWS_CERTIFICATE_BASE64`         | Optional paid Windows Authenticode signing            | Base64-encoded `.pfx` code-signing certificate (optional)                           |
| `WINDOWS_CERTIFICATE_PASSWORD`       | Optional paid Windows Authenticode signing            | `.pfx` password (optional)                                                          |

### Step D — Rehearse & Ship a Stable Release (`vX.Y.Z`)

1. **Synchronize versions across all manifests** (root & workspace `package.json`, `Cargo.toml`, `Cargo.lock`, `tauri.conf.json`, `docker-compose.prod.yml`, Dockerfiles):
   ```bash
   pnpm release:bump 2.1.0
   pnpm release:bump --check
   ```
2. **Optional dry-run rehearsal:** In GitHub → **Actions → Release (Stable Tags Only) → Run workflow**, keep **`dry_run: true`**. All 5 jobs run end-to-end (tests, multi-arch Docker build, Windows NSIS/MSI, Android APK, manifest generation) and upload a preview artifact without pushing to GHCR or publishing a Release.
3. **Publish stable release:** Tag and push a strict SemVer tag (`vX.Y.Z`):
   ```bash
   git tag -a v2.1.0 -m "Release Yesson v2.1.0"
   git push origin v2.1.0
   ```
   Normal pushes to `main` and milestone tags (`ms-*`) **never** trigger `.github/workflows/release.yml`.
