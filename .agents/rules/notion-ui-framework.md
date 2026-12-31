# Yesson Notion-100% UI/UX Design Framework Rule

When creating or modifying any UI component in `apps/web/src` or `packages/ui/src`, strictly obey `docs/NOTION_DESIGN_FRAMEWORK.md`:

1. **Flat Hairline Settings & Concentric Corners:** Use `<SettingSection>` and `<SettingRow>` from `@yesson/ui`. Never nest rounded bordered cards inside rounded bordered cards (max depth = `1`). Never place a larger border-radius child inside a smaller border-radius parent.
2. **Uniform Controls & Narrow-Pane Grids:** Use `@yesson/ui` `<Input>`, `<Textarea>`, `<Select>`, `<Checkbox>`, `<RadioGroup>`, `<Switch>`, `<Button>`, `<IconButton>`, `<Badge>`, `<Tabs>`, `<Callout>`, `<CodeBlock>`, and `<Tooltip>`. Never render raw `<select>`, `<input type="checkbox">`, `<input type="radio">`, or raw `title=` on interactive buttons. Never use `grid-cols-4/5/6` for cards or forms inside Settings or Hosting panes (`<= 900px`).
3. **Zero AI-Slop & Zero Literal Backticks:** Never put Markdown backticks (`` `...` ``) or internal spec/engineering jargon (`ADR-`, `MS-`, `Mode 1..4`, `Zero-CASA`, `Tier-2/3`, `Production GA`, `Architecture Note`, `1-Click`, `--verify`, `--profile`, `failed === 0`, `Testing Only`, `fail-closed`, `CryptoKeyring`, `GDriveBlobStore`) into JSX UI text.
4. **Tokens Only:** Use `--yesson-*` CSS tokens for all backgrounds, text, borders, radii, and status accents. Never introduce hardcoded Tailwind palette classes (`bg-white`, `neutral-*`, `blue-600`, etc.) or raw UI hex colors.
5. **Verify Visually & Statically:** Run `pnpm check:ui` and verify rendered screenshots at 1:1 native pixel resolution before closing out any UI change.
