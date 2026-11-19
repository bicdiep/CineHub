/**
 * Minimal dependency-free QR Code (Model 2) encoder for the e-ticket token.
 * Byte mode, error-correction level M, versions 1-6 (up to 106 bytes). Tokens are 36 bytes.
 * Returns the module matrix: matrix[row][col] === true for a dark module.
 */

interface Spec {
  dataCodewords: number;
  ecPerBlock: number;
  blocks: number;
}
// Level M, versions 1..6 (ISO/IEC 18004 table 9).
const SPECS: Spec[] = [
  { dataCodewords: 16, ecPerBlock: 10, blocks: 1 },
  { dataCodewords: 28, ecPerBlock: 16, blocks: 1 },
  { dataCodewords: 44, ecPerBlock: 26, blocks: 1 },
  { dataCodewords: 64, ecPerBlock: 18, blocks: 2 },
  { dataCodewords: 86, ecPerBlock: 24, blocks: 2 },
  { dataCodewords: 108, ecPerBlock: 16, blocks: 4 },
];
const ALIGNMENT_CENTRES: number[][] = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34]];

// ---- Reed-Solomon over GF(256), primitive polynomial 0x11D ----
const EXP = new Array<number>(512);
const LOG = new Array<number>(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const gfMul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

function generator(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    poly.forEach((coef, j) => {
      next[j] ^= coef;
      next[j + 1] ^= gfMul(coef, EXP[i]);
    });
    poly = next;
  }
  return poly;
}

function reedSolomon(data: number[], degree: number): number[] {
  const gen = generator(degree);
  const rem = new Array<number>(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem.shift()!;
    rem.push(0);
    for (let i = 0; i < degree; i++) rem[i] ^= gfMul(gen[i + 1], factor);
  }
  return rem;
}

function encodeBytes(bytes: Uint8Array): { version: number; codewords: number[] } {
  const index = SPECS.findIndex((s) => s.dataCodewords * 8 >= 4 + 8 + bytes.length * 8);
  if (index < 0) throw new RangeError('QR payload too long (max 106 bytes)');
  const spec = SPECS[index];
  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4); // byte mode
  push(bytes.length, 8); // character count (versions 1-9)
  bytes.forEach((b) => push(b, 8));
  push(0, Math.min(4, spec.dataCodewords * 8 - bits.length)); // terminator
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < spec.dataCodewords; pad ^= 0xec ^ 0x11) data.push(pad);

  const blockSize = spec.dataCodewords / spec.blocks;
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  for (let b = 0; b < spec.blocks; b++) {
    const block = data.slice(b * blockSize, (b + 1) * blockSize);
    dataBlocks.push(block);
    ecBlocks.push(reedSolomon(block, spec.ecPerBlock));
  }
  const codewords: number[] = [];
  for (let i = 0; i < blockSize; i++) dataBlocks.forEach((block) => codewords.push(block[i]));
  for (let i = 0; i < spec.ecPerBlock; i++) ecBlocks.forEach((block) => codewords.push(block[i]));
  return { version: index + 1, codewords };
}

// ---- matrix construction ----
type Grid = boolean[][];
const MASKS: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r * c) % 3) + ((r + c) % 2)) % 2 === 0,
];

function formatBits(mask: number): number {
  const data = (0b00 << 3) | mask; // level M = 00
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  return ((data << 10) | rem) ^ 0x5412;
}

function penalty(grid: Grid): number {
  const n = grid.length;
  let score = 0;
  const runs = (line: boolean[]) => {
    let s = 0;
    let run = 1;
    for (let i = 1; i < n; i++) {
      if (line[i] === line[i - 1]) run++;
      else {
        if (run >= 5) s += run - 2;
        run = 1;
      }
    }
    if (run >= 5) s += run - 2;
    return s;
  };
  const finderLike = (line: boolean[]) => {
    const a = [true, false, true, true, true, false, true, false, false, false, false];
    const b = [...a].reverse();
    let s = 0;
    for (let i = 0; i + 11 <= n; i++)
      for (const p of [a, b]) if (p.every((v, k) => line[i + k] === v)) s += 40;
    return s;
  };
  for (let i = 0; i < n; i++) {
    const row = grid[i];
    const col = grid.map((r) => r[i]);
    score += runs(row) + runs(col) + finderLike(row) + finderLike(col);
  }
  for (let r = 0; r < n - 1; r++)
    for (let c = 0; c < n - 1; c++) {
      const v = grid[r][c];
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) score += 3;
    }
  const dark = grid.flat().filter(Boolean).length;
  score += Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
  return score;
}

export function qrMatrix(text: string): boolean[][] {
  const { version, codewords } = encodeBytes(new TextEncoder().encode(text));
  const size = 17 + 4 * version;
  const base: Grid = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const reserved: Grid = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    base[r][c] = dark;
    reserved[r][c] = true;
  };

  const finder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++)
      for (let dc = -1; dc <= 7; dc++) {
        const edge = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const core = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        set(top + dr, left + dc, inside && (edge || core));
      }
  };
  finder(0, 0);
  finder(0, size - 7);
  finder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  const centres = ALIGNMENT_CENTRES[version - 1];
  for (const r of centres)
    for (const c of centres) {
      if (reserved[r][c]) continue; // overlaps a finder pattern
      for (let dr = -2; dr <= 2; dr++)
        for (let dc = -2; dc <= 2; dc++)
          set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
    }
  // Reserve format areas; the real bits are written per mask below.
  for (let i = 0; i < 9; i++) {
    reserved[8][i] = reserved[i][8] = true;
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = reserved[size - 1 - i][8] = true;
  }
  set(size - 8, 8, true); // the always-dark module

  // Zig-zag data placement from the bottom-right corner.
  const bits: boolean[] = [];
  for (const word of codewords) for (let i = 7; i >= 0; i--) bits.push(((word >>> i) & 1) === 1);
  const dataCells: [number, number][] = [];
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (const c of [col, col - 1]) if (!reserved[row][c]) dataCells.push([row, c]);
    }
    upward = !upward;
  }
  dataCells.forEach(([r, c], i) => {
    base[r][c] = bits[i] ?? false; // remainder bits are zero
  });

  let best: Grid | undefined;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const grid = base.map((row) => [...row]);
    for (const [r, c] of dataCells) if (MASKS[mask](r, c)) grid[r][c] = !grid[r][c];
    const info = formatBits(mask);
    for (let i = 0; i < 15; i++) {
      const dark = ((info >>> i) & 1) === 1;
      // copy next to the top-left finder
      if (i < 6) grid[i][8] = dark;
      else if (i < 8) grid[i + 1][8] = dark;
      else grid[size - 15 + i][8] = dark;
      // copy split between the other two finders
      if (i < 8) grid[8][size - 1 - i] = dark;
      else if (i < 9) grid[8][15 - i] = dark;
      else grid[8][14 - i] = dark;
    }
    const score = penalty(grid);
    if (score < bestScore) {
      bestScore = score;
      best = grid;
    }
  }
  return best!;
}
