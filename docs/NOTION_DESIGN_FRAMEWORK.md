# Yesson Notion-100% UI/UX Design Framework

This document defines the mandatory visual, geometric, typographic, copywriting, and verification rules for Yesson's web and desktop UI (`apps/web`, `packages/ui`, `packages/editor`). It combines mechanical interface-quality checks inspired by the MIT-licensed `vercel-labs/web-interface-guidelines` with Yesson's 1:1 Notion visual grammar (`R1`-safe: zero proprietary icons, fonts, trademarks, or code).

---

## 1. Surface & Concentric Corner Law

1. **Flat Hairline Settings & Admin Grammar:**
   - Settings, Workspace Admin, and Hosting panels sit **flat** on `--yesson-bg`, structured with `<SettingSection>` headings and `1px` `--yesson-border-subtle` horizontal dividers.
   - **Max bordered container depth = `1`.** Never nest a rounded bordered card inside another rounded bordered card.
2. **Concentric Radius Invariant:**
   - Only use formal radius tokens:
     - `--yesson-radius-xs: 4px` (micro tags, inline code)
     - `--yesson-radius-sm: 6px` (buttons, inputs, selects, tabs, sidebar rows)
     - `--yesson-radius-md: 8px` (cards, callouts, code blocks)
     - `--yesson-radius-lg: 10px` (popovers, dropdown menus)
     - `--yesson-radius-xl: 12px` (dialogs, modals)
   - Whenever a rounded child sits inside a padded rounded parent (`padding = p`), the child radius must satisfy `R_child <= max(4px, R_parent - p)` and **never** `R_child > R_parent`.
3. **Interactive Target Sizing & Spacing:**
   - Every interactive icon button must be centered and at least `24×24px` (`28×28px` default via `<IconButton>`).
   - Stacked toggle/setting rows must maintain at least `12px` vertical spacing (`py-3` inside `<SettingRow>`).

---

## 2. Control Baselines & Narrow-Pane Grid Law

1. **Uniform Control Heights:**
   - Sibling `<Input>`, `<Select>`, and `<Button>` controls in the same row must share the exact same height tier: `sm = 28px` (`h-7`), `md = 32px` (`h-8`), `lg = 36px` (`h-9`).
   - Form `<Input>` and `<Select>` controls inside form grids must fill their column (`w-full`).
2. **Narrow-Pane Grid Cap (`<= 900px`):**
   - Inside Settings (`~560px–780px` content pane) and Hosting (`840px` max-width pane):
     - Card grids: **max 2 columns** (`grid-cols-1 sm:grid-cols-2`).
     - Form input rows: **max 2–3 equal columns** (`grid-cols-1 sm:grid-cols-2` or `sm:grid-cols-3`).
     - **Never** place `grid-cols-4`, `grid-cols-5`, or `grid-cols-6` card/form layouts inside Settings or Hosting panes.
3. **Bottom-Aligned Card Footers & Overflow Prevention:**
   - Sibling cards in a grid must use `flex flex-col justify-between` so bottom action buttons sit on a uniform horizontal baseline.
   - `<Button>` and `<Badge>` must never allow text to escape their box (`min-w-0 max-w-full overflow-hidden`, concise single-line labels, `whitespace-nowrap shrink-0`).

---

## 3. Strict 6-Role Typography Scale

Use only these 6 semantic text roles across application chrome (no arbitrary `9px`/`9.5px`/`10.5px`/`11.5px`/`12.5px`/`13.5px` drift):

| Role                 | Size          | Weight      | Usage                                    |
| -------------------- | ------------- | ----------- | ---------------------------------------- |
| Page Title           | `40px`        | `700`       | Document `H1` page title                 |
| Panel Title          | `20px`        | `600`       | Top-level view / Hosting page heading    |
| Section Heading      | `14px`        | `600`       | `<SettingSection>` title, modal header   |
| Body / Control       | `13px`–`14px` | `400`–`500` | Controls, rows, nav items, prose         |
| Helper / Description | `12px`        | `400`       | Secondary descriptions, form captions    |
| Eyebrow / Micro      | `11px`        | `500`       | Sidebar group labels, `<Kbd>`, `<Badge>` |

---

## 4. Theme & Semantic Color Token Law

- Never hardcode Tailwind palette utilities (`bg-white`, `bg-neutral-*`, `text-blue-600`, `dark:text-emerald-400`, etc.) or raw UI hex colors in chrome/forms/settings/hosting components.
- Use `--yesson-bg*`, `--yesson-text*`, `--yesson-border*`, `--yesson-accent*`, and `--yesson-status-{ok,warn,critical,info,neutral}-{bg,fg,border,dot}` tokens so Light, Dark, and High-Contrast modes remain WCAG 2.1 AA compliant everywhere.

---

## 5. Human Copywriting & Zero-AI-Slop Law

1. **Zero literal Markdown backticks** (`` `...` ``) inside JSX UI text. Use `<CodeBlock>` for copyable commands/configs or `<code>` only when showing an actual CLI command or filename.
2. **Zero internal engineering, spec, cost, or test jargon** in user-facing UI:
   - Banned terms: `ADR-`, `MS-`, `Mode 1`–`Mode 4`, `Zero-CASA`, `$0 CASA`, `Tier-2/3`, `Production GA`, `Architecture Note`, `Option A`, `Option B`, `1-Click`, `--verify`, `--profile`, `failed === 0`, `Testing Only`, `Local Tests`, `fail-closed`, `CryptoKeyring`, `GDriveBlobStore`, `ephemeral-serverless`.
3. **Move secondary technical details into `<Tooltip>` hints or collapsed disclosures.**
4. **Zero duplicate headings:** Never repeat the modal/page title as a second card heading immediately beneath it.
5. **Control matches phrasing:** Boolean labels (`Start week on Monday`) must use `<Switch>` or `<Checkbox>`, never a 2-option `<Select>`.
6. **Title Case status badges:** Consistent capitalization (`Connected`, `Disconnected`, `Unverified`, `Protected`).

---

## 6. 100% `@yesson/ui` Primitives & Tooltips

- Every dropdown uses `<Select>`, every checkbox uses `<Checkbox>`, every radio group uses `<RadioGroup>`, every text field uses `<Input>` / `<Textarea>`, every tab strip uses `<Tabs>` (calm underline/segmented — never competing primary-blue buttons), and every icon button tooltip uses `<Tooltip>` (zero native browser `title=` attributes on interactive buttons).
- In Desktop shell mode (`isDesktopShell === true`), Sidebar toggle, Inbox, New page, and Back/Forward live exclusively in the `38px` `DesktopTabBar` using one consistent icon set (`ArrowLeft`/`ArrowRight`), with zero duplicated rows in `PageTreeSidebar` or `TopBar`.

---

## 7. Automated Verification Gates

1. **`pnpm check:ui`** (`infra/scripts/check-ui.mjs`): Static AST/regex audit enforcing zero raw `<select>`/`checkbox`/`radio`, zero literal JSX backticks, zero banned engineering/AI-slop strings, zero crushed narrow-pane `grid-cols-[456]`, zero raw button `title=` attributes, and zero hardcoded Tailwind palette leaks in UI chrome.
2. **`e2e/ui-qa-sweep.spec.ts` + `media-inspect.ps1`**: Full-surface Playwright geometric audit across all ~30 screens/tabs in Light & Dark modes at `1440px` and `375px` (`scrollWidth <= clientWidth + 1`, single-line badges `height <= 30px`, uniform sibling control heights `|h1 - h2| <= 2px`, icon hit targets `>= 24×24px`, zero duplicated desktop chrome) paired with 1:1 native-pixel screenshot inspection.
