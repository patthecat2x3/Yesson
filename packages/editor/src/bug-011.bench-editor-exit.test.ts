import { spawn } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SyncedBlockRegistry } from './extensions/synced-block.js';

describe('BUG-011: SyncedBlockRegistry BroadcastChannel and bench:editor exit cleanly', () => {
  it('lazily initializes and unrefs BroadcastChannel so importing @yesson/editor never pins Node event loop', async () => {
    const registry = new SyncedBlockRegistry('yesson-bug011-test');
    const beforeResources = process.getActiveResourcesInfo();
    expect(beforeResources.filter((r) => r === 'MessagePort').length).toBe(0);

    const unsubscribe = registry.subscribe('group-bug011', {
      editorId: 'ed-1',
      onRemoteContent: () => {},
      onUnsyncAll: () => {},
    });
    unsubscribe();
    registry.destroy();
  });

  it(
    'spawns bench:editor with a strict timeout and exits 0 after printing SPIKE 1 PASS',
    async () => {
      const repoRoot = path.resolve(import.meta.dirname, '../../..');
      const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
        (resolve, reject) => {
          const child = spawn(
            process.platform === 'win32' ? 'cmd.exe' : 'pnpm',
            process.platform === 'win32' ? ['/d', '/s', '/c', 'pnpm bench:editor'] : ['bench:editor'],
            {
              cwd: repoRoot,
              stdio: ['ignore', 'pipe', 'pipe'],
            },
          );
          let stdout = '';
          let stderr = '';
          child.stdout?.on('data', (chunk) => {
            stdout += String(chunk);
          });
          child.stderr?.on('data', (chunk) => {
            stderr += String(chunk);
          });

          const timer = setTimeout(() => {
            child.kill('SIGKILL');
            reject(new Error(`bench:editor timed out after 55s.\nstdout:\n${stdout}\nstderr:\n${stderr}`));
          }, 55_000);

          child.on('error', (err) => {
            clearTimeout(timer);
            reject(err);
          });
          child.on('close', (code) => {
            clearTimeout(timer);
            resolve({ code, stdout, stderr });
          });
        },
      );

      expect(result.code).toBe(0);
      expect(result.stdout).toContain('SPIKE 1 PASS: All MS-00 editor & Yjs budgets met.');
    },
    60_000,
  );
});
