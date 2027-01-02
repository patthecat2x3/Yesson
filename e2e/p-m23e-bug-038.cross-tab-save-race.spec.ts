import { expect, type Page, test } from '@playwright/test';

interface StoredTree {
  workspaceId: string;
  revision: number;
  pages: Array<{ id: string; title: string; deletedAt: string | null }>;
}

async function readStoredTree(page: Page): Promise<StoredTree | null> {
  return page.evaluate(
    () =>
      new Promise<StoredTree | null>((resolve, reject) => {
        const open = indexedDB.open('yesson-offline-cache-v1');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const read = db.transaction('nav_tree', 'readonly').objectStore('nav_tree').getAll();
          read.onerror = () => reject(read.error);
          read.onsuccess = () => {
            db.close();
            resolve((read.result[0] as StoredTree | undefined) ?? null);
          };
        };
      }),
  );
}

type Listener = (event: MessageEvent<unknown>) => void;
interface RaceWindow extends Window {
  __deliverSiblingTree: (snapshot: StoredTree) => void;
}

const TITLE = 'Interrupted Title';

test.describe('BUG-038: sibling tab update while a local edit is not saved yet', () => {
  test.beforeEach(async ({ page }) => {
    // Expose the app's nav_tree listener so the sibling update lands at an exact moment
    await page.addInitScript(() => {
      const listeners = new Set<Listener>();
      (window as unknown as RaceWindow).__deliverSiblingTree = (snapshot) => {
        const data = {
          type: 'nav_tree_updated',
          senderId: 'sibling-tab',
          workspaceId: snapshot.workspaceId,
          revision: snapshot.revision,
          snapshot,
        };
        for (const fn of listeners) fn(new MessageEvent('message', { data }));
      };
      const proto = BroadcastChannel.prototype;
      const add = proto.addEventListener;
      const remove = proto.removeEventListener;
      proto.addEventListener = function (this: BroadcastChannel, type: string, fn: unknown) {
        if (this.name === 'yesson:nav-tree-sync') listeners.add(fn as Listener);
        add.call(this, type, fn as EventListener);
      } as typeof add;
      proto.removeEventListener = function (this: BroadcastChannel, type: string, fn: unknown) {
        listeners.delete(fn as Listener);
        remove.call(this, type, fn as EventListener);
      } as typeof remove;
    });
    await page.goto('/?local=1');
    await expect(page.getByTestId('page-title-input')).toBeVisible();
    await expect.poll(async () => (await readStoredTree(page))?.pages.length ?? 0).toBe(2);
    // Opening a page saves the tree again a little later, which would hide a cancelled save
    let revision = -1;
    await expect
      .poll(
        async () => {
          const previous = revision;
          revision = (await readStoredTree(page))?.revision ?? 0;
          return revision === previous;
        },
        { intervals: [2_000], timeout: 15_000 },
      )
      .toBe(true);
  });

  test('keeps a renamed title when the update arrives before the edit renders', async ({
    page,
  }) => {
    const snapshot = (await readStoredTree(page))!;
    await page.evaluate(
      async ({ snapshot, title }) => {
        const delivered = new Promise<void>((resolve) => {
          // The title is committed from a 100 ms timer; deliver in that same task
          const original = window.setTimeout;
          window.setTimeout = ((fn: () => void, ms?: number) =>
            original(() => {
              fn();
              if (ms === 100) {
                window.setTimeout = original;
                (window as unknown as RaceWindow).__deliverSiblingTree(snapshot);
                resolve();
              }
            }, ms)) as typeof window.setTimeout;
        });
        const input = document.querySelector('[data-testid="page-title-input"]')!;
        const proto = Object.getPrototypeOf(input) as object;
        Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, title);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await delivered;
      },
      { snapshot, title: TITLE },
    );

    await expect
      .poll(async () => (await readStoredTree(page))?.pages.map((p) => p.title))
      .toContain(TITLE);
    await expect(page.getByTestId('page-tree-sidebar')).toContainText(TITLE);
    await page.reload();
    await expect(page.getByTestId('page-tree-sidebar')).toContainText(TITLE);
  });

  test('keeps a page in Trash when the update arrives while the save is scheduled', async ({
    page,
  }) => {
    const snapshot = (await readStoredTree(page))!;
    await page.getByTestId('tree-row-page-2').hover();
    await page.getByTestId('tree-more-page-2').click();
    await expect(page.getByTestId('tree-action-trash-page-2')).toBeVisible();
    await page.evaluate(async (snapshot) => {
      const row = () => document.querySelector('[data-testid="tree-row-page-2"]');
      document.querySelector<HTMLElement>('[data-testid="tree-action-trash-page-2"]')!.click();
      // The row goes away when the edit renders, 200 ms before the save may start
      while (row()) await new Promise((r) => setTimeout(r, 0));
      (window as unknown as RaceWindow).__deliverSiblingTree(snapshot);
    }, snapshot);

    await expect
      .poll(async () => {
        const stored = (await readStoredTree(page))?.pages.find((p) => p.id === 'page-2');
        return stored?.deletedAt ?? null;
      })
      .not.toBeNull();
    await page.reload();
    await expect(page.getByTestId('tree-row-page-1')).toBeVisible();
    await expect(page.getByTestId('tree-row-page-2')).toHaveCount(0);
  });
});
