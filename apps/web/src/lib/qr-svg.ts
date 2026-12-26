/**
 * Zero-dependency, 100% OSI Pure-TypeScript QR Code SVG Encoder
 * (ISO/IEC 18004, Byte Mode, Error Correction Level L, Versions 1..10, up to 271 UTF-8 bytes).
 *
 * Used for offline-safe, zero-network TOTP authenticator enrollment QR codes (`otpauth://totp/...`).
 */

interface QrVersionSpec {
  readonly version: number;
  readonly size: number;
  readonly ecPerBlock: number;
  readonly blocks: ReadonlyArray<{ count: number; dataCodewords: number }>;
  readonly align: readonly number[];
  readonly charCountBits: 8 | 16;
}

const QR_VERSIONS_L: readonly QrVersionSpec[] = [
  {
    version: 1,
    size: 21,
    ecPerBlock: 7,
    blocks: [{ count: 1, dataCodewords: 19 }],
    align: [],
    charCountBits: 8,
  },
  {
    version: 2,
    size: 25,
    ecPerBlock: 10,
    blocks: [{ count: 1, dataCodewords: 34 }],
    align: [6, 18],
    charCountBits: 8,
  },
  {
    version: 3,
    size: 29,
    ecPerBlock: 15,
    blocks: [{ count: 1, dataCodewords: 55 }],
    align: [6, 22],
    charCountBits: 8,
  },
  {
    version: 4,
    size: 33,
    ecPerBlock: 20,
    blocks: [{ count: 1, dataCodewords: 80 }],
    align: [6, 26],
    charCountBits: 8,
  },
  {
    version: 5,
    size: 37,
    ecPerBlock: 26,
    blocks: [{ count: 1, dataCodewords: 108 }],
    align: [6, 30],
    charCountBits: 8,
  },
  {
    version: 6,
    size: 41,
    ecPerBlock: 18,
    blocks: [{ count: 2, dataCodewords: 68 }],
    align: [6, 34],
    charCountBits: 8,
  },
  {
    version: 7,
    size: 45,
    ecPerBlock: 20,
    blocks: [{ count: 2, dataCodewords: 78 }],
    align: [6, 22, 38],
    charCountBits: 8,
  },
  {
    version: 8,
    size: 49,
    ecPerBlock: 24,
    blocks: [{ count: 2, dataCodewords: 97 }],
    align: [6, 24, 42],
    charCountBits: 8,
  },
  {
    version: 9,
    size: 53,
    ecPerBlock: 30,
    blocks: [{ count: 2, dataCodewords: 116 }],
    align: [6, 26, 46],
    charCountBits: 8,
  },
  {
    version: 10,
    size: 57,
    ecPerBlock: 18,
    blocks: [
      { count: 2, dataCodewords: 68 },
      { count: 2, dataCodewords: 69 },
    ],
    align: [6, 28, 50],
    charCountBits: 16,
  },
];

// GF(256) lookup tables with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGeneratorPoly(ecLen: number): number[] {
  let poly = [1];
  for (let i = 0; i < ecLen; i += 1) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = (next[j] ?? 0) ^ poly[j]!;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(poly[j]!, factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data: readonly number[], ecLen: number): number[] {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Array<number>(ecLen).fill(0);
  for (const b of data) {
    const factor = b ^ rem[0]!;
    rem.shift();
    rem.push(0);
    for (let i = 0; i < ecLen; i += 1) {
      rem[i] = rem[i]! ^ gfMul(gen[i + 1]!, factor);
    }
  }
  return rem;
}

/**
 * Computes the 18-bit BCH(18,6) version information codeword for QR versions >= 7.
 */
function computeVersionInfoBits(version: number): number {
  let rem = version;
  for (let i = 0; i < 12; i += 1) {
    rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  }
  return (version << 12) | rem;
}

function totalDataCodewords(spec: QrVersionSpec): number {
  return spec.blocks.reduce((sum, b) => sum + b.count * b.dataCodewords, 0);
}

export function buildQrMatrix(text: string): Int8Array[] | null {
  const bytes = new TextEncoder().encode(text);

  let spec: QrVersionSpec | undefined;
  for (const candidate of QR_VERSIONS_L) {
    const capacityBytes = totalDataCodewords(candidate);
    const headerBits = 4 + candidate.charCountBits;
    const totalBitsNeeded = headerBits + bytes.length * 8;
    if (Math.ceil(totalBitsNeeded / 8) <= capacityBytes) {
      spec = candidate;
      break;
    }
  }
  if (!spec) {
    return null;
  }

  const dataCapacity = totalDataCodewords(spec);
  const bits: number[] = [];
  const pushBits = (val: number, count: number) => {
    for (let i = count - 1; i >= 0; i -= 1) {
      bits.push((val >>> i) & 1);
    }
  };

  pushBits(0b0100, 4); // Byte mode indicator
  pushBits(bytes.length, spec.charCountBits);
  for (const b of bytes) {
    pushBits(b, 8);
  }

  const maxDataBits = dataCapacity * 8;
  for (let i = 0; i < 4 && bits.length < maxDataBits; i += 1) {
    bits.push(0);
  }
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const dataBytes: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let b = 0; b < 8; b += 1) {
      v = (v << 1) | (bits[i + b] ?? 0);
    }
    dataBytes.push(v);
  }

  const padBytes = [0xec, 0x11] as const;
  let padIdx = 0;
  while (dataBytes.length < dataCapacity) {
    dataBytes.push(padBytes[padIdx % 2]!);
    padIdx += 1;
  }

  // Split into RS blocks and interleave data + error correction codewords
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let offset = 0;
  for (const group of spec.blocks) {
    for (let c = 0; c < group.count; c += 1) {
      const slice = dataBytes.slice(offset, offset + group.dataCodewords);
      offset += group.dataCodewords;
      dataBlocks.push(slice);
      ecBlocks.push(rsComputeEcc(slice, spec.ecPerBlock));
    }
  }

  const maxBlockDataLen = Math.max(...dataBlocks.map((b) => b.length));
  const codewords: number[] = [];
  for (let i = 0; i < maxBlockDataLen; i += 1) {
    for (const blk of dataBlocks) {
      if (i < blk.length) codewords.push(blk[i]!);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (const ec of ecBlocks) {
      codewords.push(ec[i]!);
    }
  }

  const size = spec.size;
  const grid = Array.from({ length: size }, () => new Int8Array(size));
  const reserved = Array.from({ length: size }, () => new Uint8Array(size));

  const setModule = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    grid[r]![c] = dark ? 1 : 0;
    reserved[r]![c] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (top: number, left: number) => {
    for (let r = -1; r <= 7; r += 1) {
      for (let c = -1; c <= 7; c += 1) {
        const dark =
          r >= 0 &&
          r <= 6 &&
          c >= 0 &&
          c <= 6 &&
          (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        setModule(top + r, left + c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    setModule(6, i, i % 2 === 0);
    setModule(i, 6, i % 2 === 0);
  }
  // Dark module
  setModule(size - 8, 8, true);

  // Alignment patterns (skip corners overlapping finder patterns)
  if (spec.align.length > 0) {
    const first = spec.align[0]!;
    const last = spec.align[spec.align.length - 1]!;
    for (const ar of spec.align) {
      for (const ac of spec.align) {
        if (
          (ar === first && ac === first) ||
          (ar === first && ac === last) ||
          (ar === last && ac === first)
        ) {
          continue;
        }
        for (let r = -2; r <= 2; r += 1) {
          for (let c = -2; c <= 2; c += 1) {
            const dark = Math.max(Math.abs(r), Math.abs(c)) !== 1;
            setModule(ar + r, ac + c, dark);
          }
        }
      }
    }
  }

  // Reserve format info areas
  for (let i = 0; i < 9; i += 1) {
    reserved[8]![i] = 1;
    reserved[i]![8] = 1;
  }
  for (let i = 0; i < 8; i += 1) {
    reserved[8]![size - 1 - i] = 1;
    reserved[size - 1 - i]![8] = 1;
  }

  // Version info (Versions >= 7)
  if (spec.version >= 7) {
    const versionBits = computeVersionInfoBits(spec.version);
    for (let i = 0; i < 18; i += 1) {
      const bit = ((versionBits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setModule(b, a, bit); // Top-right 6x3
      setModule(a, b, bit); // Bottom-left 3x6
    }
  }

  // Place data bits with mask 0: (r + c) % 2 === 0
  const cwBits: number[] = [];
  for (const b of codewords) {
    for (let i = 7; i >= 0; i -= 1) {
      cwBits.push((b >>> i) & 1);
    }
  }
  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col -= 1;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = col - dx;
        if (reserved[r]![c]) continue;
        const bit = bitIdx < cwBits.length ? cwBits[bitIdx]! : 0;
        bitIdx += 1;
        const mask = (r + c) % 2 === 0 ? 1 : 0;
        grid[r]![c] = bit ^ mask;
      }
    }
    upward = !upward;
  }

  // Format info for ECC-L (01) + Mask 0 (000) -> 15-bit BCH XOR 0x5412 = 0x77c4
  const fmt = 0x77c4;
  for (let i = 0; i <= 5; i += 1) grid[8]![i] = (fmt >>> (14 - i)) & 1;
  grid[8]![7] = (fmt >>> 8) & 1;
  grid[8]![8] = (fmt >>> 7) & 1;
  grid[7]![8] = (fmt >>> 6) & 1;
  for (let i = 0; i <= 5; i += 1) grid[5 - i]![8] = (fmt >>> (5 - i)) & 1;

  for (let i = 0; i < 8; i += 1) grid[8]![size - 1 - i] = (fmt >>> i) & 1;
  for (let i = 0; i < 7; i += 1) grid[size - 7 + i]![8] = (fmt >>> (14 - i)) & 1;

  return grid;
}

function escapeAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderQrSvg(
  text: string,
  options: { pixelSize?: number; label?: string } = {},
): string | null {
  const matrix = buildQrMatrix(text);
  if (!matrix) {
    return null;
  }
  const pixelSize = options.pixelSize ?? 180;
  const label = options.label ?? 'Authenticator QR code';
  const n = matrix.length;
  const quiet = 3;
  const view = n + quiet * 2;
  let pathD = '';
  for (let r = 0; r < n; r += 1) {
    const row = matrix[r]!;
    for (let c = 0; c < n; c += 1) {
      if (row[c] === 1) {
        pathD += `M${c + quiet},${r + quiet}h1v1h-1z`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${pixelSize}" height="${pixelSize}" viewBox="0 0 ${view} ${view}" shape-rendering="crispEdges" role="img" aria-label="${escapeAttr(label)}"><rect width="${view}" height="${view}" fill="#ffffff"/><path d="${pathD}" fill="#111111"/></svg>`;
}
