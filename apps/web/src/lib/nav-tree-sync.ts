import type { WorkspacePageRecord } from '../types/page';
import type { TeamspaceRecord, WorkspaceRecord } from '../types/workspace';
import {
  type CachedNavTreeSnapshot,
  compareIsoTimestamps,
  type NavTreeChangedIds,
} from './offline-cache';

export interface NavTreeState {
  workspaces: readonly WorkspaceRecord[];
  teamspaces: readonly TeamspaceRecord[];
  pages: readonly WorkspacePageRecord[];
}

/** State updaters that fold a snapshot from storage or a sibling tab into the current state. */
export interface NavTreeMerge {
  workspaces: (prev: WorkspaceRecord[]) => WorkspaceRecord[];
  teamspaces: (prev: TeamspaceRecord[]) => TeamspaceRecord[];
  pages: (prev: WorkspacePageRecord[]) => WorkspacePageRecord[];
}

export interface ApplyNavTreeOptions {
  /** Records dropped when the snapshot lacks them, unless this tab edited them. */
  disposable?: ReadonlySet<object>;
}

type SharedRecords<T> = ReadonlyMap<string, T>;

function toRecordMap<T extends { id: string }>(records: readonly T[]): Map<string, T> {
  return new Map(records.map((r) => [r.id, r]));
}

function collectChangedIds<T extends { id: string }>(
  shared: SharedRecords<T>,
  records: readonly T[],
): Set<string> {
  return new Set(records.filter((r) => shared.get(r.id) !== r).map((r) => r.id));
}

function mergeSnapshotRecords<T extends { id: string }>(
  shared: SharedRecords<T>,
  local: readonly T[],
  snapshot: readonly T[],
  isLocalCurrent: (local: T, snapshot: T) => boolean,
  deletedIds: ReadonlySet<string>,
  disposable: ReadonlySet<object> | undefined,
): T[] {
  const localById = toRecordMap(local);
  const merged = new Map<string, T>();
  for (const record of snapshot) {
    if (deletedIds.has(record.id)) continue;
    const own = localById.get(record.id);
    if (!own) {
      // Known to this tab but no longer in its state: removed here, so do not bring it back
      if (!shared.has(record.id)) merged.set(record.id, record);
      continue;
    }
    const keepOwn = shared.get(own.id) !== own && isLocalCurrent(own, record);
    merged.set(record.id, keepOwn ? own : record);
  }
  const snapshotIds = new Set(snapshot.map((r) => r.id));
  for (const own of local) {
    if (snapshotIds.has(own.id) || deletedIds.has(own.id)) continue;
    if (disposable?.has(own) && shared.get(own.id) === own) continue;
    merged.set(own.id, own);
  }
  return Array.from(merged.values());
}

/**
 * Tracks which navigation tree records this tab already shares with IndexedDB and sibling tabs.
 *
 * Records are immutable, so a record whose object differs from the shared one is an edit that
 * still has to be saved. Snapshots are merged around those edits instead of over them, and a
 * snapshot never cancels a save that is still due.
 */
export class NavTreeSyncTracker {
  private workspaceId: string;
  private workspaces: SharedRecords<WorkspaceRecord>;
  private teamspaces: SharedRecords<TeamspaceRecord>;
  private pages: SharedRecords<WorkspacePageRecord>;
  private revision = 0;
  private stored = false;

  constructor(workspaceId: string, state: NavTreeState) {
    this.workspaceId = workspaceId;
    this.workspaces = toRecordMap(state.workspaces);
    this.teamspaces = toRecordMap(state.teamspaces);
    this.pages = toRecordMap(state.pages);
  }

  isFor(workspaceId: string): boolean {
    return this.workspaceId === workspaceId;
  }

  getChangedIds(state: NavTreeState): NavTreeChangedIds {
    return {
      workspaces: collectChangedIds(this.workspaces, state.workspaces),
      teamspaces: collectChangedIds(this.teamspaces, state.teamspaces),
      pages: collectChangedIds(this.pages, state.pages),
    };
  }

  needsSave(changed: NavTreeChangedIds): boolean {
    return (
      !this.stored ||
      changed.pages.size > 0 ||
      changed.teamspaces.size > 0 ||
      changed.workspaces.size > 0
    );
  }

  /** Accepts the stored snapshot read on boot. */
  hydrate(snapshot: CachedNavTreeSnapshot, options?: ApplyNavTreeOptions): NavTreeMerge | null {
    const merge = this.receive(snapshot, options);
    if (merge) this.stored = true;
    return merge;
  }

  /** Accepts a snapshot, or returns `null` when this tab already knows a later one. */
  receive(snapshot: CachedNavTreeSnapshot, options?: ApplyNavTreeOptions): NavTreeMerge | null {
    const revision = snapshot.revision ?? 0;
    if (!this.isFor(snapshot.workspaceId) || revision < this.revision) return null;
    this.revision = revision;

    const { workspaces, teamspaces, pages } = this;
    this.workspaces = new Map([...workspaces, ...toRecordMap(snapshot.workspaces)]);
    this.teamspaces = new Map([...teamspaces, ...toRecordMap(snapshot.teamspaces)]);
    this.pages = new Map([...pages, ...toRecordMap(snapshot.pages)]);

    const disposable = options?.disposable;
    const none: ReadonlySet<string> = new Set();
    const deletedPageIds = new Set(snapshot.deletedPageIds ?? []);
    return {
      workspaces: (prev) =>
        mergeSnapshotRecords(
          workspaces,
          prev,
          snapshot.workspaces,
          () => true,
          none,
          snapshot.workspaces.length > 0 ? disposable : undefined,
        ),
      teamspaces: (prev) =>
        mergeSnapshotRecords(
          teamspaces,
          prev,
          snapshot.teamspaces,
          () => true,
          none,
          snapshot.teamspaces.length > 0 ? disposable : undefined,
        ),
      pages: (prev) =>
        mergeSnapshotRecords(
          pages,
          prev,
          snapshot.pages,
          (own, other) => compareIsoTimestamps(own.updatedAt, other.updatedAt) >= 0,
          deletedPageIds,
          disposable,
        ),
    };
  }

  /**
   * Records a finished save. Returns a merge when a sibling tab saved in between, so its records
   * reach this tab even if its broadcast arrives late; `adopt: false` skips that.
   */
  acknowledgeSave(
    written: NavTreeState,
    changed: NavTreeChangedIds,
    saved: CachedNavTreeSnapshot,
    options?: ApplyNavTreeOptions & { adopt?: boolean },
  ): NavTreeMerge | null {
    const revision = saved.revision ?? 0;
    // A revision that did not advance means IndexedDB rejected the write: the edits stay unsaved
    if (!this.isFor(saved.workspaceId) || revision <= this.revision) return null;
    const siblingSaved = revision > this.revision + 1;

    const pick = <T extends { id: string }>(
      shared: SharedRecords<T>,
      records: readonly T[],
      ids: ReadonlySet<string>,
    ) => new Map([...shared, ...toRecordMap(records.filter((r) => ids.has(r.id)))]);
    this.workspaces = pick(this.workspaces, written.workspaces, changed.workspaces);
    this.teamspaces = pick(this.teamspaces, written.teamspaces, changed.teamspaces);
    this.pages = pick(this.pages, written.pages, changed.pages);
    this.stored = true;

    if (siblingSaved && options?.adopt !== false) return this.receive(saved, options);
    this.revision = revision;
    return null;
  }
}
