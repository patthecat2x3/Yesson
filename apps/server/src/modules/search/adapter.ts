import type { SearchQuery, SearchResponse } from '@yesson/contracts';

/**
 * Swappable SearchAdapter contract (`P-M02-02`).
 * Strictly deterministic full-text & trigram search — zero AI Q&A (`R1`).
 */
export interface SearchAdapter {
  readonly engine: string;
  search(input: SearchQuery): Promise<SearchResponse>;
}
