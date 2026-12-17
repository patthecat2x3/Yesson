import {
  formatPropertyValueForCsv,
  serializeCsv,
} from '@yesson/contracts';
import type { WorkspacePerson } from '../../types/inbox';
import { evaluateCollectionRows } from './query-client';
import type {
  ClientCollection,
  ClientCollectionView,
  ClientPropertyDef,
  EvaluatedRow,
} from './types';

function sanitizeCsvFilename(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 100);
  return `${cleaned || 'database'}.csv`;
}

export interface ClientCsvExportOptions {
  collection: ClientCollection;
  allCollections: Readonly<Record<string, ClientCollection>>;
  view: ClientCollectionView;
  viewRows: readonly EvaluatedRow[];
  visibleProperties: readonly ClientPropertyDef[];
  people: readonly WorkspacePerson[];
  scope: 'view' | 'full';
}

export function buildClientCsvExport({
  collection,
  allCollections,
  view,
  viewRows,
  visibleProperties,
  people,
  scope,
}: ClientCsvExportOptions): { filename: string; csv: string; rowCount: number } {
  const exportProps = scope === 'view' ? visibleProperties : collection.properties;
  const rowsToExport =
    scope === 'view' ? viewRows : evaluateCollectionRows(collection, allCollections);

  // Build relation title & person name lookup maps
  const relationTitles = new Map<string, string>();
  for (const col of Object.values(allCollections)) {
    for (const r of col.rows) {
      relationTitles.set(r.id, r.title || 'Untitled');
    }
  }
  const personNames = new Map<string, string>(people.map((p) => [p.id, p.name]));

  const headers = exportProps.map((p) => p.name);
  const csvRows = rowsToExport.map((er) =>
    exportProps.map((prop) => {
      if (prop.isPrimary || prop.type === 'title') {
        return er.row.title;
      }
      if (prop.type === 'created_time') return er.row.createdAt;
      if (prop.type === 'last_edited_time') return er.row.updatedAt;
      if (prop.type === 'created_by') {
        return er.row.createdBy ? personNames.get(er.row.createdBy) ?? er.row.createdBy : '';
      }
      if (prop.type === 'last_edited_by') {
        return er.row.updatedBy ? personNames.get(er.row.updatedBy) ?? er.row.updatedBy : '';
      }
      if (prop.type === 'unique_id') {
        const prefix = typeof prop.config['prefix'] === 'string' ? prop.config['prefix'] : null;
        return formatPropertyValueForCsv(
          { prefix, number: er.row.uniqueIdNumber },
          { type: 'unique_id', config: prop.config },
        );
      }
      if (prop.type === 'formula' || prop.type === 'rollup') {
        return formatPropertyValueForCsv(
          er.computed[prop.id],
          { type: prop.type, config: prop.config },
          { relationTitles, personNames },
        );
      }
      return formatPropertyValueForCsv(
        er.row.properties[prop.id],
        { type: prop.type, config: prop.config },
        { relationTitles, personNames },
      );
    }),
  );

  const csv = serializeCsv(headers, csvRows);
  const filename = sanitizeCsvFilename(
    scope === 'view' ? `${collection.title}_${view.name}` : collection.title,
  );
  return { filename, csv, rowCount: csvRows.length };
}

export function triggerCsvDownload(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
