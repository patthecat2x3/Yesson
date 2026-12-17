import type { SearchQuery, SearchResponse } from '@yesson/contracts';

export interface SearchAclOptions {
  actorId?: string | null;
  enforceAcl?: boolean;
}

/**
 * Swappable SearchAdapter contract (`P-M02-02` + `P-M04-01` ACL).
 * Strictly deterministic full-text & trigram search — zero AI Q&A (`R1`).
 */
export interface SearchAdapter {
  readonly engine: string;
  search(input: SearchQuery, acl?: SearchAclOptions): Promise<SearchResponse>;
}
