import type { ParityReport } from '@yesson/contracts';

/**
 * Formats a structured `ParityReport` into a clean, human-readable Markdown document
 * for one-click download from Settings -> Import -> Notion.
 */
export function formatParityReportMarkdown(report: ParityReport): string {
  const s = report.summary;
  const lines: string[] = [
    `# Yesson Notion Import Parity Report`,
    '',
    `- **Job ID:** \`${report.job_id}\``,
    `- **Workspace ID:** \`${report.workspace_id}\``,
    `- **Source:** \`${report.source}\``,
    `- **Generated At:** ${report.generated_at}`,
    '',
    '## Summary',
    '',
    '| Metric | Count |',
    '| --- | ---: |',
    `| Pages Imported | ${s.pages_imported} |`,
    `| Databases Imported | ${s.databases_imported} |`,
    `| Database Rows Imported | ${s.rows_imported} |`,
    `| Blocks Imported | ${s.blocks_imported} |`,
    `| Files Re-hosted to BlobStore | ${s.files_rehosted} |`,
    `| Internal Links & Mentions Resolved | ${s.links_resolved} |`,
    `| Synced Blocks Resolved | ${s.synced_blocks_resolved} |`,
    `| Relations Resolved | ${s.relations_resolved} |`,
    `| Rollups Resolved | ${s.rollups_resolved} |`,
    `| Comments Imported | ${s.comments_imported} |`,
    `| Formula 2.0 Checks Matched | ${s.formulas_matched} / ${s.formulas_checked} |`,
    `| Skipped Notion-AI-Only Blocks (R1) | ${s.skipped_ai_blocks} |`,
    `| Rate-Limit Retries (429) | ${s.rate_limit_retries} |`,
    `| Warnings | ${s.warnings_count} |`,
    '',
  ];

  if (report.formula_checks.length > 0) {
    lines.push('## Formula 2.0 Exact Parity Comparison', '');
    lines.push('| Database | Property | Row | Expression | Notion Value | Yesson Value | Match |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const fc of report.formula_checks) {
      const status = fc.matched ? 'PASS' : `FAIL${fc.error ? ` (${fc.error})` : ''}`;
      const esc = (v: string | null) =>
        (v ?? '*(empty)*').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\n/g, ' ');
      lines.push(
        `| ${esc(fc.collection_title)} | ${esc(fc.property_name)} | ${esc(fc.row_title)} | \`${esc(fc.expression)}\` | ${esc(fc.notion_value)} | ${esc(fc.yesson_value)} | ${status} |`,
      );
    }
    lines.push('');
  }

  if (report.skipped_ai_blocks.length > 0) {
    lines.push('## Skipped Notion-AI-Only Blocks (`R1` Zero-AI Policy)', '');
    lines.push('| Page | Notion Block ID | Block Type | Reason |');
    lines.push('| --- | --- | --- | --- |');
    for (const sk of report.skipped_ai_blocks) {
      const escCell = (v: string) => v.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
      lines.push(
        `| ${escCell(sk.page_title)} | \`${sk.external_block_id}\` | \`${sk.notion_type}\` | ${escCell(sk.reason)} |`,
      );
    }
    lines.push('');
  }

  if (report.warnings.length > 0) {
    lines.push('## Warnings', '');
    for (const w of report.warnings) {
      lines.push(
        `- **\`${w.code}\`**${w.external_id ? ` (\`${w.external_id}\`)` : ''}: ${w.message}`,
      );
    }
    lines.push('');
  }

  if (report.pages.length > 0) {
    lines.push('## Imported Items', '');
    lines.push('| Kind | Title | Yesson ID | Blocks | Files | Comments | Skipped AI |');
    lines.push('| --- | --- | --- | ---: | ---: | ---: | ---: |');
    for (const p of report.pages) {
      const title = p.title.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
      lines.push(
        `| ${p.kind} | ${title} | \`${p.yesson_id}\` | ${p.blocks_imported} | ${p.files_rehosted} | ${p.comments_imported} | ${p.skipped_ai_blocks} |`,
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}
