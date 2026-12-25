import { describe, expect, it } from 'vitest';
import {
  escapeCsvCell,
  formatPropertyValueForCsv,
  inferCsvSchema,
  parseCsv,
  parseCsvCellForProperty,
  planCsvMerge,
  serializeCsv,
} from './database-csv.js';
import { createDefaultStatusConfig } from './database-properties.js';

describe('RFC-4180 CSV parser & serializer', () => {
  it('parses UTF-8 BOM, CRLF, quoted commas, escaped quotes, embedded newlines, and ragged rows', () => {
    const csv = [
      '\uFEFFName,Notes,Price,Tags',
      '"Alpha, Inc.","He said ""hello""\nSecond line",$120.50,Core',
      'Beta,"Plain note",45',
      'Gamma,,$0.00,Extra,Overflow',
      '',
    ].join('\r\n');

    const parsed = parseCsv(csv);
    expect(parsed.headers).toEqual(['Name', 'Notes', 'Price', 'Tags', 'Column 5']);
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.rows[0]).toEqual([
      'Alpha, Inc.',
      'He said "hello"\nSecond line',
      '$120.50',
      'Core',
      '',
    ]);
    expect(parsed.rows[1]).toEqual(['Beta', 'Plain note', '45', '', '']);
    expect(parsed.rows[2]).toEqual(['Gamma', '', '$0.00', 'Extra', 'Overflow']);
  });

  it('disambiguates blank and duplicate headers', () => {
    const parsed = parseCsv('Title,,Tag,Tag\nA,x,one,two');
    expect(parsed.headers).toEqual(['Title', 'Column 2', 'Tag', 'Tag (2)']);
  });

  it('round-trips RFC-4180 quoting cleanly', () => {
    expect(escapeCsvCell('plain')).toBe('plain');
    expect(escapeCsvCell('a,b')).toBe('"a,b"');
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvCell('line1\nline2')).toBe('"line1\nline2"');

    const serialized = serializeCsv(
      ['Title', 'Quote, Comma', 'Multiline'],
      [['Row 1', 'He said "ok", yes', 'Line 1\nLine 2']],
    );
    expect(serialized).toContain('\r\n');
    const reparsed = parseCsv(serialized);
    expect(reparsed.headers).toEqual(['Title', 'Quote, Comma', 'Multiline']);
    expect(reparsed.rows).toEqual([['Row 1', 'He said "ok", yes', 'Line 1\nLine 2']]);
  });
});

describe('CSV automatic property type inference', () => {
  it('infers title, number (currency/percent/plain), date (single & range), checkbox, select, URL, email, and text', () => {
    const csv = [
      'Task,Budget,Rate,Due,Done,Priority,Website,Owner Email,Notes',
      'Task A,$1200.50,25%,2026-12-20,true,High,https://example.com/a,alice@example.com,First detailed description here',
      'Task B,$450.00,50%,2026-12-21 -> 2026-12-24,false,Low,https://example.com/b,bob@example.com,Second unique paragraph note',
      'Task C,$900,100%,Dec 25 2026,yes,High,https://example.com/c,carol@example.com,Third completely different note',
      'Task D,$100,10%,12/31/2026,no,Medium,https://example.com/d,dave@example.com,Fourth unique description note',
    ].join('\n');

    const parsed = parseCsv(csv);
    const schema = inferCsvSchema(parsed);

    expect(schema.map((c) => c.inferred_type)).toEqual([
      'title',
      'number',
      'number',
      'date',
      'checkbox',
      'select',
      'url',
      'email',
      'text',
    ]);

    expect(schema[1]!.inferred_config).toMatchObject({ format: 'dollar' });
    expect(schema[2]!.inferred_config).toMatchObject({ format: 'percent' });

    // Coercion checks
    expect(parseCsvCellForProperty('$1,200.50', 'number', schema[1]!.inferred_config)).toBe(1200.5);
    expect(parseCsvCellForProperty('25%', 'number', schema[2]!.inferred_config)).toBe(0.25);
    expect(parseCsvCellForProperty('2026-12-21 -> 2026-12-24', 'date', {})).toEqual({
      start: '2026-12-21',
      end: '2026-12-24',
    });
    expect(parseCsvCellForProperty('yes', 'checkbox', {})).toBe(true);
    expect(parseCsvCellForProperty('no', 'checkbox', {})).toBe(false);
  });
});

describe('CSV merge planning & export formatting', () => {
  it('matches existing properties, creates new ones, and protects relation/formula/rollup columns', () => {
    const parsed = parseCsv(
      ['Name,Points,Project,Score,Extra Note', 'Row 1,10,Proj A,100,Hello'].join('\n'),
    );

    const plan = planCsvMerge(parsed, [
      { id: 'p-title', name: 'Name', type: 'title', is_primary: true, config: {} },
      { id: 'p-points', name: 'Points', type: 'number', is_primary: false, config: {} },
      { id: 'p-rel', name: 'Project', type: 'relation', is_primary: false, config: {} },
      {
        id: 'p-formula',
        name: 'Score',
        type: 'formula',
        is_primary: false,
        config: { expression: 'prop("Points")*10' },
      },
    ]);

    expect(plan[0]).toMatchObject({ action: 'match', target_property_id: 'p-title' });
    expect(plan[1]).toMatchObject({ action: 'match', target_property_id: 'p-points' });
    expect(plan[2]).toMatchObject({ action: 'skip', target_property_id: 'p-rel' });
    expect(plan[2]!.protected_reason).toContain('relation');
    expect(plan[3]).toMatchObject({ action: 'skip', target_property_id: 'p-formula' });
    expect(plan[3]!.protected_reason).toContain('formula');
    expect(plan[4]).toMatchObject({
      action: 'create',
      target_property_name: 'Extra Note',
      target_property_type: 'text',
    });
  });

  it('formats formula, rollup, status, select, date, relation, and rich_text values for CSV export', () => {
    const statusCfg = createDefaultStatusConfig();
    const doneOpt = statusCfg.options[2]!;
    expect(
      formatPropertyValueForCsv(doneOpt.id, {
        type: 'status',
        config: statusCfg as unknown as Record<string, unknown>,
      }),
    ).toBe('Done');

    expect(
      formatPropertyValueForCsv(
        {
          type: 'rich_text',
          segments: [
            { text: 'Priority: ', style: { bold: true } },
            { text: 'P0', style: { color: 'red' } },
          ],
        },
        { type: 'formula', config: {} },
      ),
    ).toBe('Priority: P0');

    expect(formatPropertyValueForCsv(0.75, { type: 'number', config: { format: 'percent' } })).toBe(
      '75%',
    );

    expect(
      formatPropertyValueForCsv(
        { start: '2026-12-01', end: '2026-12-10' },
        { type: 'date', config: {} },
      ),
    ).toBe('2026-12-01 → 2026-12-10');

    expect(
      formatPropertyValueForCsv(
        ['row-1', 'row-2'],
        { type: 'relation', config: {} },
        {
          relationTitles: new Map([
            ['row-1', 'Alpha'],
            ['row-2', 'Beta'],
          ]),
        },
      ),
    ).toBe('Alpha, Beta');

    expect(formatPropertyValueForCsv(42, { type: 'rollup', config: {} })).toBe('42');
  });
});
