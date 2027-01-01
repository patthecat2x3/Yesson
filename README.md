# Yesson

A free, open-source, self-hostable workspace for notes, docs, relational databases, and interactive knowledge graphs — with native Windows, Linux, and Android apps, real-time CRDT collaboration, automatic version history, optional PostgreSQL `pgvector` Search & RAG for external AI clients via MCP, and full offline support.

## Highlights

- **Rich block editor** — headings, checklists, toggles, callouts, tables, code blocks, math equations, diagrams, embeds, multi-column layouts, and OS drag-and-drop media.
- **Relational databases** — Table, Board, List, Gallery, Calendar, Timeline, Chart, Feed, Map, Form, Dashboard, and Custom views with relations, rollups, and formulas.
- **Automatic version history, updates & analytics** — automatic snapshots with full-viewport visual diffs, one-click forward-CRDT restore (`Ctrl+Z` undoable), docked resizable Updates & Analytics panels, and opt-in viewer history.
- **Knowledge graph & backlinks** — explore links between pages visually across your workspace.
- **Offline-first or live CRDT sync** — use Yesson completely offline on one device, or connect to your own always-on server (PostgreSQL 17 + `pgvector` + optional Valkey) to sync Windows, Android, and browsers in real time.
- **Optional Search & RAG + MCP for external AI clients** — zero embedded AI chat or paywalls inside the app; connect Claude Desktop, Cursor, or any MCP client over `stdio` or Streamable HTTP with strict per-page ACL enforcement and an in-app RAG chunk inspector.
- **Your data stays yours** — full Markdown, CSV, and HTML import/export, 100% OSI-licensed dependencies, zero paywalls, zero subscriptions, and zero telemetry.

## Quick Start (Download & Use)

No terminal or server required to get started:

1. Open the **[Latest Release](https://github.com/patthecat2x3/Yesson/releases/latest)**.
2. **Windows:** Download **`Yesson_<version>_x64-setup.exe`** (or `.msi`), double-click to install, and launch Yesson.
3. **Linux:** Download **`Yesson_<version>_amd64.AppImage`** (run `chmod +x` and launch) or install the **`.deb`** package (`sudo apt install ./Yesson_<version>_amd64.deb`).
4. Choose **Use Local-Only on This Device** — your notes are stored privately on your PC, work offline, and the desktop app checks for updates automatically (you can turn off update checks anytime in **Settings → About & Updates** for strict air-gapped use).
5. **Android:** Download **`yesson-<version>-android.apk`** on your phone and tap to install (enable _Install unknown apps_ if prompted).

## Sync Across Devices & Local/Server RAG (Optional)

Want your Windows PC, Android phone, and web browser to stay synced automatically — or want full PostgreSQL 17 + `pgvector` Search & RAG and MCP access? Run your own always-on Yesson server on a home PC, free cloud VM, or Linux VPS.

See the step-by-step **[Installation & Sync Guide](docs/DAILY_DRIVER_SETUP.md)**.

## Building from Source

Requires **Node.js 22+**, **pnpm**, and **Docker** (for local PostgreSQL 17 with `pgvector` and Valkey 8).

```bash
pnpm install
pnpm infra:up          # Start local PostgreSQL 17 (pgvector) and Valkey 8
pnpm db:migrate        # Run database migrations
pnpm dev               # Start web, API server, and MCP server
```

Verification & quality gates:

```bash
pnpm format:check      # Check Prettier formatting
pnpm check:ui          # Verify UI design-system & zero-jargon gate
pnpm check:secrets     # Scan tracked files for accidental secrets
pnpm check:licenses    # Verify 100% OSI licenses across pnpm & Cargo
pnpm release:check     # Verify version synchronization across all workspace manifests and installer scripts
pnpm typecheck         # Type-check all packages
pnpm lint              # Lint codebase
pnpm test              # Run unit and integration tests
pnpm build             # Build all packages and apps
```

## Contributions & Forking

Yesson is public for transparency, releases, and forking, and **does not accept external pull requests or contributions** (see [CONTRIBUTING.md](CONTRIBUTING.md)). You are free to fork the repository and maintain your own version under AGPL-3.0.

## Security

To report a security issue privately, see [SECURITY.md](SECURITY.md).

## License

Yesson is licensed under the **[GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE)**.
