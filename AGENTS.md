# AGENTS.md — Yesson Engineering Guardrails

> **Authoritative Live Status Pointer:**
> Always check [`D:\DEV\yesson-vault\03_Milestones\Active_Milestone_Tracker.md`](file:///D:/DEV/yesson-vault/03_Milestones/Active_Milestone_Tracker.md) before starting work and update it at the end of every run per `R4`.

## Governance Laws (`R1–R4`)

### `R1` — Parity, Zero-AI & OSI Licensing
- **Zero AI features** (no Notion AI, LLM prompts, or AI assistants built into the product).
- **Zero pricing, billing, subscriptions, plan gates, or artificial limits** (blocks, seats, history).
- **OSI-licensed dependencies only** (MIT, Apache-2.0, BSD, ISC, PostgreSQL, etc.) and **zero proprietary Notion trademarks, icons, or source code**.
- Every Notion parity feature ships with deterministic automated verification against live Notion fixtures.

### `R2` — Contracts-First & Dual-Store SSoT
- `packages/contracts` (`@yesson/contracts`, Zod schemas + OpenAPI) is the single source of truth shared across `apps/web`, `apps/server`, `apps/mcp`, and future SDKs.
- Every block, page, database, and row carries a stable **UUIDv7** primary key.
- Rich-text page bodies live in Yjs (`yjs_doc`); queryable tree metadata and database property values live in PostgreSQL.
- Every database table is scoped by `workspace_id`.

### `R3` — Design vs. Architecture Separation & Milestone-Only Law
- Keep `D:\DEV\yesson-vault\01_Design\` strictly free of SQL schemas, library internals, and code snippets.
- Keep `D:\DEV\yesson-vault\02_Architecture\` focused on executable technical contracts and ADRs.
- **Zero active "Sprint" planning terminology.** Development is strictly outcome-driven by Milestones (`MS-00` .. `MS-09+`).

### `R4` — Mandatory Post-Run Hygiene & Automated Git Gate (Zero Routine Subagents)
Every prompt MUST follow the trunk-based Git gate (`ADR-0006`, remote `https://github.com/HoThanhKhoi/Yesson.git`):
1. **Pre-Flight Start Gate (Step 0 — BEFORE editing any file):**
   - Run `pnpm git:start -- -PromptId <P-MXX-YY>` (executes `infra/scripts/git-run.ps1 -Phase Start`).
   - Hard-fails if not on `main`, if ANY unmerged local branch exists (`git branch --no-merged main`), or if the working tree is dirty (recover via `P-OPS-04` first). Saves rollback checkpoint `refs/checkpoints/pre-<P-MXX-YY>` without creating a stray branch.
2. **Tracker Sync (Before Finish Gate):**
   - Sub-milestone prompts (`P-MXX-01..N-1`): update **ONLY** `D:\DEV\yesson-vault\03_Milestones\Active_Milestone_Tracker.md`.
   - Milestone closeouts: sync all closeout vault documents per `AI_Operations_and_Hygiene.md`.
3. **Stale & Placeholder Cleanup:** Leave no broken files, stray temp artifacts, or unreferenced stubs.
4. **Closeout Finish Gate (Final Step — Auto-Verifies, Commits & Pushes BOTH `main` and `vault`):**
   - Run `pnpm git:finish -- -PromptId <P-MXX-YY> -Message "<type>(ms-XX): <summary>"` (add `-MilestoneTag ms-XX` on milestone closeouts).
   - Runs `pnpm typecheck`, `pnpm lint`, `pnpm test`, secret scan, asserts 0 unmerged branches, commits & pushes `origin/main`, syncs & pushes `D:\DEV\yesson-vault` to orphan branch `origin/vault`, and removes the temporary checkpoint ref.
   - Local Git hooks (`.githooks/pre-commit`, `.githooks/pre-push`) are active via `core.hooksPath = .githooks`. Never bypass hooks with `--no-verify`.

## Monorepo Layout

- `apps/web` — React + Vite + Tailwind + Radix SPA/PWA
- `apps/server` — Modular monolith (Fastify + Kysely + pg-boss + Hocuspocus)
- `apps/mcp` — First-party MCP server (placeholder until `MS-07`)
- `packages/contracts` — Shared Zod schemas, UUIDv7 helper, error envelope, pagination, OpenAPI spec
- `packages/editor` — Notion-style ProseMirror/Tiptap + Yjs editor layer
- `packages/formula` — Pure-TS Formula 2.0 parser, typechecker & sandboxed evaluator
- `packages/storage` — Provider-agnostic `BlobStore` (`local-fs`, `s3`)
- `packages/ui` — Shared Radix + Tailwind UI primitives
- `infra/` — Docker Compose dev/deployment topology (`postgres`, `valkey`, optional `seaweedfs`)
