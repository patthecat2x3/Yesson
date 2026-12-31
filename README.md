# Yesson

Self-hosted, 100% OSI-licensed workspace platform with Notion-parity block editing, relational databases, Formula 2.0, real-time Yjs collaboration, Obsidian-style Graph View, Hosting Control Plane, and native Windows/Android clients.

## Quick Links

- **Daily-Driver Always-On Setup, Updates & Release Signing Guide:** [docs/DAILY_DRIVER_SETUP.md](docs/DAILY_DRIVER_SETUP.md)
- **Security Policy & Vulnerability Reporting:** [SECURITY.md](SECURITY.md)
- **Engineering Guardrails & Architecture:** [AGENTS.md](AGENTS.md)

## 1-Command Always-On Server Install

Deploy a hardened, auto-migrating Yesson stack (PostgreSQL 17 + automatic HTTPS + fail-closed pre-migration backups) on **Oracle Cloud Always-Free ARM64 (`$0/mo`)**, **Home PC / Mini-PC / NAS + Tailscale or Cloudflare Tunnel (`$0/mo`)**, or any **Linux VPS**:

```bash
# Linux (Oracle Cloud ARM64, Ubuntu/Debian VPS, Home Mini-PC / NAS)
curl -fsSL https://raw.githubusercontent.com/patthecat2x3/Yesson/main/infra/scripts/install-server.sh | sudo bash
```

```powershell
# Windows Home PC (Docker Desktop + WSL2 + Tailscale / Cloudflare Tunnel)
Invoke-WebRequest -UseBasicParsing -Uri "https://raw.githubusercontent.com/patthecat2x3/Yesson/main/infra/scripts/install-server.ps1" -OutFile "$env:TEMP\install-server.ps1"
powershell -ExecutionPolicy Bypass -File "$env:TEMP\install-server.ps1"
```

See [docs/DAILY_DRIVER_SETUP.md](docs/DAILY_DRIVER_SETUP.md) for full walkthroughs covering Windows Desktop auto-updates, Android HTTPS PWA & signed `.apk` installation, 1-command rollback-safe upgrades (`yesson-update`), and one-time `$0` GitHub Actions signing key setup.

## Local Development Commands

```bash
pnpm install
pnpm infra:up          # Start local Postgres 17 + Valkey 8
pnpm db:migrate        # Run Kysely database migrations
pnpm dev               # Start web, server, and MCP workspaces
pnpm test              # Run full Vitest suite
pnpm typecheck         # TypeScript check across all workspaces
pnpm lint              # ESLint check
pnpm format:check      # Prettier check
pnpm check:licenses    # Verify 100% OSI licenses (pnpm + Cargo)
pnpm check:secrets     # Repository secret scanner
pnpm release:bump --check  # Verify SemVer sync across all manifests
```
