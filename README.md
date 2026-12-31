# Yesson

A free, open-source, self-hostable workspace for notes, docs, relational databases, and interactive knowledge graphs — with native Windows and Android apps, real-time collaboration, and full offline support.

## Highlights

- **Rich block editor** — headings, checklists, toggles, callouts, tables, code blocks, math equations, diagrams, embeds, and multi-column layouts.
- **Relational databases** — Table, Board, List, Gallery, Calendar, Timeline, Chart, Feed, Map, Form, and Dashboard views with relations, rollups, and formulas.
- **Knowledge graph & backlinks** — explore links between pages visually across your workspace.
- **Offline-first or live sync** — use Yesson completely offline on one device, or connect to your own always-on server to sync Windows, Android, and browsers in real time.
- **Your data stays yours** — full Markdown, CSV, and HTML import/export with zero paywalls, zero subscriptions, and zero telemetry.

## Quick Start (Download & Use)

No terminal or server required to get started:

1. Open the **[Latest Release](https://github.com/patthecat2x3/Yesson/releases/latest)**.
2. **Windows:** Download **`Yesson_<version>_x64-setup.exe`**, double-click to install, and launch Yesson.
3. Choose **Use Local-Only on This Device** — your notes are stored privately on your PC, work offline, and the desktop app checks for updates automatically (you can turn off update checks anytime in **Settings → About & Updates** for strict air-gapped use).
4. **Android:** Download **`yesson-<version>-android.apk`** on your phone and tap to install (enable _Install unknown apps_ if prompted).

## Sync Across Devices (Optional)

Want your Windows PC, Android phone, and web browser to stay synced automatically? Run your own always-on Yesson server on a home PC, free cloud VM, or Linux VPS.

See the step-by-step **[Installation & Sync Guide](docs/DAILY_DRIVER_SETUP.md)**.

## Building from Source

Requires **Node.js 22+**, **pnpm**, and **Docker** (for local PostgreSQL and Valkey).

```bash
pnpm install
pnpm infra:up          # Start local PostgreSQL 17 and Valkey 8
pnpm db:migrate        # Run database migrations
pnpm dev               # Start web, API server, and MCP server
```

Useful commands:

```bash
pnpm typecheck         # Type-check all packages
pnpm lint              # Lint codebase
pnpm test              # Run unit and integration tests
pnpm build             # Build all packages and apps
```

## Security

To report a security issue privately, see [SECURITY.md](SECURITY.md).

## License

Yesson is licensed under the **[GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE)**.
