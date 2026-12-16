const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length; // 36

function validateSortKey(key: string, label: string): void {
  if (key.length === 0) {
    throw new Error(`${label} sort key must not be empty`);
  }
  for (let i = 0; i < key.length; i += 1) {
    if (DIGITS.indexOf(key[i]!) === -1) {
      throw new Error(`${label} sort key contains invalid character "${key[i]}"`);
    }
  }
  if (key.endsWith('0')) {
    throw new Error(`${label} sort key must not end with trailing "0"`);
  }
}

/**
 * Generates a deterministic lexicographical fractional index strictly between
 * `before` and `after` over lowercase base-36 (`0-9a-z`), which sorts identically
 * in JavaScript string comparison, PostgreSQL `COLLATE "C"`, and Unicode collations.
 */
export function generateSortKeyBetween(
  before?: string | null,
  after?: string | null,
): string {
  const prev = before ?? null;
  const next = after ?? null;

  if (prev !== null) {
    validateSortKey(prev, 'before');
  }
  if (next !== null) {
    validateSortKey(next, 'after');
  }
  if (prev !== null && next !== null && prev >= next) {
    throw new Error(`Invalid sort key bounds: before ("${prev}") must be < after ("${next}")`);
  }

  let prefix = '';
  let i = 0;
  let upperBounded = next !== null;

  while (true) {
    const a = prev !== null && i < prev.length ? DIGITS.indexOf(prev[i]!) : 0;
    const b = upperBounded && next !== null && i < next.length ? DIGITS.indexOf(next[i]!) : BASE;

    if (b - a > 1) {
      const mid = Math.floor((a + b) / 2);
      return prefix + DIGITS[mid]!;
    }

    // b - a === 0 or 1: emit `a` and descend into the next position.
    // If b - a === 1, any further suffix after `DIGITS[a]` is strictly < `next`,
    // so we drop the upper bound.
    prefix += DIGITS[a]!;
    if (b - a === 1) {
      upperBounded = false;
    }
    i += 1;
  }
}

export function generateInitialSortKey(): string {
  return generateSortKeyBetween(null, null);
}

export function generateSortKeysBetween(
  before: string | null | undefined,
  after: string | null | undefined,
  count: number,
): string[] {
  if (!Number.isInteger(count) || count < 0) {
    throw new Error(`count must be a non-negative integer, received ${count}`);
  }
  if (count === 0) {
    return [];
  }
  if (count === 1) {
    return [generateSortKeyBetween(before, after)];
  }
  const mid = Math.floor(count / 2);
  const midKey = generateSortKeyBetween(before, after);
  const left = generateSortKeysBetween(before, midKey, mid);
  const right = generateSortKeysBetween(midKey, after, count - mid - 1);
  return [...left, midKey, ...right];
}
