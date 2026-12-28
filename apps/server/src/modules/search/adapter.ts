import type { SearchQuery, SearchResponseInput } from '@yesson/contracts';

export interface SearchAclOptions {
  actorId?: string | null;
  enforceAcl?: boolean;
}

/**
 * Swappable SearchAdapter contract (`P-M02-02` + `P-M04-01` ACL + `P-M18-01` scale overhaul).
 * Strictly deterministic full-text & trigram search — zero AI Q&A (`R1`).
 */
export interface SearchAdapter {
  readonly engine: string;
  search(input: SearchQuery, acl?: SearchAclOptions): Promise<SearchResponseInput>;
}
