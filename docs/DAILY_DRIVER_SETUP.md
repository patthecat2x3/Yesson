# Yesson Installation & Sync Guide

This guide walks through installing Yesson on **Windows**, **Linux**, **Android**, and (optionally) setting up an **always-on server** so all your devices stay in sync.

---

## 1. Use Yesson on One Device (Easiest — No Server Needed)

If you just want to download Yesson and start taking notes immediately:

### Windows

1. Open the **[Latest Release](https://github.com/patthecat2x3/Yesson/releases/latest)** on GitHub.
2. Download **`Yesson_<version>_x64-setup.exe`** (standard per-user installer — no admin prompt needed) or the `.msi` installer.
3. Double-click the downloaded file to install and open Yesson.
4. On the welcome screen, click **Use Local-Only on This Device**.

You're ready to go. All your notes live locally on your computer, and you can connect to a sync server later at any time by clicking the **Connect** button in the top bar.

### Linux

1. Open the **[Latest Release](https://github.com/patthecat2x3/Yesson/releases/latest)** on GitHub.
2. Download **`Yesson_<version>_amd64.AppImage`** (`chmod +x Yesson_*.AppImage && ./Yesson_*.AppImage`) or **`Yesson_<version>_amd64.deb`** (`sudo apt install ./Yesson_*.deb`).
3. On the welcome screen, click **Use Local-Only on This Device** (or **Connect to Always-On Server** if you already have a server).

### Android

1. On your Android phone, open the **[Latest Release](https://github.com/patthecat2x3/Yesson/releases/latest)**.
2. Download **`yesson-<version>-android.apk`** and tap it to install (allow _Install unknown apps_ for your browser once if Android asks).
3. Open Yesson and choose **Use Local-Only on This Device** (or **Connect to Always-On Server** if you already set up a server below).

> **Tip:** If you set up an HTTPS server below, you can also open your server URL in Chrome on Android and tap **Menu (`⋮`) → Install app** to use Yesson as an installable web app (PWA) with zero APK sideloading.

---

## 2. Sync Across Devices (Optional Always-On Server)

To keep your Windows PC, Android phone, and browser tabs synced in real time, run the Yesson server on a machine that stays powered on.

Official multi-architecture Docker images (`linux/amd64` and `linux/arm64`) are published at:

- `ghcr.io/patthecat2x3/yesson-server`
- `ghcr.io/patthecat2x3/yesson-mcp` (optional MCP server)

Pick whichever hosting style fits you best:

### Option A — Home Windows PC (Free, No Router Port-Forwarding)

Best if you want your data to stay physically on your own computer. Requires [Docker Desktop](https://www.docker.com/products/docker-desktop/) and either [Tailscale](https://tailscale.com/) (private to your own devices) or a [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/).

Open PowerShell and run:

```powershell
Invoke-WebRequest -UseBasicParsing -Uri "https://raw.githubusercontent.com/patthecat2x3/Yesson/main/infra/scripts/install-server.ps1" -OutFile "$env:TEMP\install-server.ps1"
powershell -ExecutionPolicy Bypass -File "$env:TEMP\install-server.ps1"
```

The installer walks you through choosing Tailscale or Cloudflare Tunnel, generates random passwords in a local `.env` file, starts PostgreSQL + Yesson, and prints your private HTTPS URL.

### Option B — Home Linux Mini-PC / Raspberry Pi / NAS (Free, No Port-Forwarding)

With **Tailscale** (private HTTPS URL accessible only on your Tailscale devices):

```bash
curl -fsSL https://raw.githubusercontent.com/patthecat2x3/Yesson/main/infra/scripts/install-server.sh | sudo bash -s -- --mode tailscale
```

Or with a **Cloudflare Tunnel**:

```bash
curl -fsSL https://raw.githubusercontent.com/patthecat2x3/Yesson/main/infra/scripts/install-server.sh | sudo bash -s -- --mode cloudflare --domain notes.example.com --tunnel-token "<YOUR_CLOUDFLARE_TUNNEL_TOKEN>"
```

### Option C — Cloud VPS or Free ARM64 VM (Public Domain + Automatic HTTPS)

Works on Ubuntu/Debian VPS providers (Hetzner, DigitalOcean, Linode, Oracle Cloud Always-Free ARM64, etc.):

1. Point your domain (for example `notes.example.com` and `usercontent.notes.example.com`) to your server's public IP address and allow TCP ports `80` and `443`.
2. SSH into the server and run:

```bash
curl -fsSL https://raw.githubusercontent.com/patthecat2x3/Yesson/main/infra/scripts/install-server.sh | sudo bash -s -- --mode domain --domain notes.example.com --email you@example.com
```

The script installs Docker if needed, configures automatic HTTPS via Caddy, generates secure credentials, starts Yesson, and prints your live URL.

### Connecting Your Apps to Your Server

1. Open Yesson on Windows or Android.
2. Choose **Connect to Always-On Server** (or click **Connect** in the top bar if you started in Local-Only mode).
3. Paste your server URL (for example `https://notes.example.com`) and create your account or sign in.

---

## 3. Updating & Backups

### Updating Desktop & Android Apps

- **Windows & Linux Desktop:** Check for updates automatically on startup (including in Local-Only mode) and show an **Update & Restart** prompt when a new release is available — also accessible anytime in **Settings → About & Updates**. Strict air-gapped users can turn off **Allow app update checks** in **Settings → About & Updates**.
- **Android APK:** Checks for updates in Local-Only and connected modes (with the same opt-out toggle in **Settings → About & Updates**). Tap **Download Update APK** to install the new version in place without losing your data.
- **Android / Web PWA:** Updates automatically on reload whenever your server updates.

> **Upgrading from an older cached `v1.0.0` desktop install:** If your desktop app was previously served by an older cached Service Worker and does not display **Settings → About & Updates**, install **v2.1.7** (or later) once from **[GitHub Releases](https://github.com/patthecat2x3/Yesson/releases/latest)**. Launching `v2.1.7` automatically clears the legacy Service Worker cache while preserving all local notes and preferences.

### Updating Your Server (1 Command, Automatic Rollback)

Before applying database schema changes, the server automatically creates a verified PostgreSQL backup and aborts safely if the backup fails.

- **Linux:**
  ```bash
  sudo yesson-update
  ```
- **Windows:**
  ```powershell
  powershell -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\Yesson-Server\Update-YessonServer.ps1"
  ```

If the upgraded server fails its health check, the updater automatically rolls back to the previous version and restores the pre-update database backup.

### Manual Backups & Restore Verification

- **Create a full backup** (PostgreSQL dump + Markdown export + uploaded files + optional `rclone` off-site copy):
  - Linux/macOS: `bash infra/scripts/backup.sh`
  - Windows: `powershell -ExecutionPolicy Bypass -File infra/scripts/backup.ps1`
- **Test restoring a backup** into a clean temporary container:
  - Linux/macOS: `bash infra/scripts/restore-drill.sh`
  - Windows: `powershell -ExecutionPolicy Bypass -File infra/scripts/restore-drill.ps1`
