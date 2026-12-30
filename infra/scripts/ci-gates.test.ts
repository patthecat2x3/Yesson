import { describe, expect, it } from 'vitest';
import { BANNED_PACKAGES, evaluateSpdxExpression } from './check-licenses.mjs';
import { isForbiddenFilePath, scanTextForSecrets } from './check-secrets.mjs';

describe('CI Gate: OSI License Checker (check-licenses.mjs)', () => {
  it('accepts standard OSI-approved single and compound SPDX expressions', () => {
    for (const expr of [
      'MIT',
      'Apache-2.0',
      'ISC',
      'BSD-2-Clause',
      'BSD-3-Clause',
      'MPL-2.0',
      '0BSD',
      'Python-2.0',
      'PostgreSQL',
      'Zlib',
      'Unicode-3.0',
      '(MIT OR Apache-2.0)',
      '(MIT OR Apache-2.0) AND Unicode-3.0',
      'Apache-2.0 WITH LLVM-exception',
      'Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT',
      'Apache-2.0/MIT',
      'MIT/Apache-2.0',
      'Unlicense OR MIT',
      'CC0-1.0 OR MIT-0 OR Apache-2.0',
      'MIT OR Apache-2.0 OR LGPL-2.1-or-later',
      'MIT AND ISC AND BSD-3-Clause',
      'BlueOak-1.0.0',
      'CC0-1.0',
    ]) {
      expect(evaluateSpdxExpression(expr), expr).toEqual({ ok: true });
    }
  });

  it('accepts OR disjunction when at least one branch is OSI-approved', () => {
    expect(evaluateSpdxExpression('GPL-3.0-only OR MIT')).toEqual({ ok: true });
    expect(evaluateSpdxExpression('CC-BY-4.0 OR Apache-2.0')).toEqual({ ok: true });
  });

  it('rejects non-OSI, copyleft-only, source-available, missing, and malformed expressions', () => {
    for (const expr of [
      '',
      'Unknown',
      'UNLICENSED',
      'SEE LICENSE IN LICENSE.md',
      'CC-BY-4.0',
      'CDLA-Permissive-2.0',
      'GPL-3.0-only',
      'AGPL-3.0-or-later',
      'SSPL-1.0',
      'BUSL-1.1',
      'WTFPL',
      'MIT AND CC-BY-4.0',
      '(MIT OR Apache-2.0) AND CDLA-Permissive-2.0',
      'Apache-2.0 WITH Custom-Proprietary-Exception',
      '(MIT OR Apache-2.0',
    ]) {
      const result = evaluateSpdxExpression(expr);
      expect(result.ok, `expected "${expr}" to fail`).toBe(false);
    }
  });

  it('explicitly bans previously purged non-OSI packages', () => {
    expect(BANNED_PACKAGES.has('caniuse-lite')).toBe(true);
    expect(BANNED_PACKAGES.has('webpki-roots')).toBe(true);
  });
});

describe('CI Gate: Secret Scanner (check-secrets.mjs)', () => {
  it('blocks sensitive env and private key filenames while allowing .env.example', () => {
    expect(isForbiddenFilePath('.env')).toBe(true);
    expect(isForbiddenFilePath('apps/server/.env.local')).toBe(true);
    expect(isForbiddenFilePath('certs/server.pem')).toBe(true);
    expect(isForbiddenFilePath('certs/private.key')).toBe(true);
    expect(isForbiddenFilePath('certs/bundle.p12')).toBe(true);
    expect(isForbiddenFilePath('android/yesson-release.keystore')).toBe(true);
    expect(isForbiddenFilePath('android/signing.jks')).toBe(true);
    expect(isForbiddenFilePath('.env.example')).toBe(false);
    expect(isForbiddenFilePath('apps/web/src/App.tsx')).toBe(false);
  });

  it('detects private keys and provider tokens while honoring inline secret-scan:ignore', () => {
    const fakeKeyHeader = ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' ');
    const fakeNotion = ['ntn_', '1234567890abcdefghij12345'].join('');
    const fakeAws = ['AKIA', 'IOSFODNN7EXAMPLE'].join('');
    const sample = [
      'const safe = "hello";',
      fakeKeyHeader,
      `const token = "${fakeNotion}";`,
      `const aws = "${fakeAws}";`,
      `const ignored = "${fakeNotion}"; // secret-scan:ignore`,
    ].join('\n');

    const findings = scanTextForSecrets(sample, 'sample.ts');
    expect(findings.map((f) => `${f.line}:${f.ruleId}`)).toEqual([
      '2:private-key',
      '3:notion-token',
      '4:aws-access-key',
    ]);
  });
});
