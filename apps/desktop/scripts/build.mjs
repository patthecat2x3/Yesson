/* global console */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

const extraArgs = process.argv.slice(2);
const hasSigningKey = Boolean(process.env['TAURI_SIGNING_PRIVATE_KEY']?.trim());

let tempOverrideDir = null;
let tempOverridePath = null;
const tauriArgs = ['build', ...extraArgs];

if (!hasSigningKey && !extraArgs.includes('--config') && !extraArgs.includes('-c')) {
  tempOverrideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yesson-tauri-build-'));
  tempOverridePath = path.join(tempOverrideDir, 'tauri-override.json');
  fs.writeFileSync(
    tempOverridePath,
    JSON.stringify({ bundle: { createUpdaterArtifacts: false } }, null, 2),
    'utf8',
  );
  tauriArgs.push('--config', tempOverridePath);
  console.log(
    '[desktop:build] TAURI_SIGNING_PRIVATE_KEY not set — building local installers without .sig updater artifacts.',
  );
}

try {
  const result = spawnSync('pnpm', ['exec', 'tauri', ...tauriArgs], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  process.exitCode = result.status ?? 1;
} finally {
  if (tempOverrideDir) {
    fs.rmSync(tempOverrideDir, { recursive: true, force: true });
  }
}
