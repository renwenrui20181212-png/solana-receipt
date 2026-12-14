// Zero-dependency QR Code matrix generator (Byte mode, Versions 1..12, EC Level M)
// Follows ISO/IEC 18004 specification cleanly for Solana Pay URIs.

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function rsGeneratorPoly(ecCount) {
  let poly = [1];
  for (let i = 0; i < ecCount; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(data.length + ecCount);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

// Version table for EC Level M: [totalDataCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data, alignCenters]
const VERSION_TABLE = {
  1:  [16,  10, 1, 16, 0, 0,  []],
  2:  [28,  16, 1, 28, 0, 0,  [6, 18]],
  3:  [44,  26, 1, 44, 0, 0,  [6, 22]],
  4:  [64,  18, 2, 32, 0, 0,  [6, 26]],
  5:  [86,  24, 2, 43, 0, 0,  [6, 30]],
  6:  [108, 16, 4, 27, 0, 0,  [6, 34]],
  7:  [124, 18, 4, 31, 0, 0,  [6, 22, 38]],
  8:  [154, 22, 2, 38, 2, 39, [6, 24, 42]],
  9:  [182, 22, 3, 36, 2, 37, [6, 26, 46]],
  10: [216, 26, 4, 43, 1, 44, [6, 28, 50]],
  11: [254, 30, 1, 50, 4, 51, [6, 30, 54]],
  12: [290, 22, 6, 36, 2, 37, [6, 32, 58]],
};

function chooseVersion(byteLen) {
  for (let v = 1; v <= 12; v++) {
    const capBits = VERSION_TABLE[v][0] * 8;
    const countBits = v <= 9 ? 8 : 16;
    if (4 + countBits + byteLen * 8 <= capBits) return v;
  }
  throw new Error('QR payload too long for Version 1..12');
}

function encodeDataCodewords(bytes, version) {
  const [totalData] = VERSION_TABLE[version];
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = totalData * 8;
  const term = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    codewords.push(byte);
  }
  let padIdx = 0;
  while (codewords.length < totalData) {
    codewords.push(padIdx % 2 === 0 ? 0xec : 0x11);
    padIdx++;
  }
  return Uint8Array.from(codewords);
}

function interleaveBlocks(data, version) {
  const [, ecPerBlock, g1B, g1D, g2B, g2D] = VERSION_TABLE[version];
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;

  for (let i = 0; i < g1B; i++) {
    const slice = data.slice(offset, offset + g1D);
    offset += g1D;
    dataBlocks.push(slice);
    ecBlocks.push(rsEncode(slice, ecPerBlock));
  }
  for (let i = 0; i < g2B; i++) {
    const slice = data.slice(offset, offset + g2D);
    offset += g2D;
    dataBlocks.push(slice);
    ecBlocks.push(rsEncode(slice, ecPerBlock));
  }

  const result = [];
  const maxDataLen = Math.max(g1D, g2D || 0);
  for (let i = 0; i < maxDataLen; i++) {
    for (const b of dataBlocks) if (i < b.length) result.push(b[i]);
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const b of ecBlocks) result.push(b[i]);
  }
  return result;
}

function bchFormatBits(mask) {
  // EC Level M = 00 -> 5-bit data = (00 << 3) | mask = mask
  const data = mask & 0x7;
  let d = data << 10;
  const poly = 0x537;
  for (let i = 14; i >= 10; i--) {
    if ((d >>> i) & 1) d ^= poly << (i - 10);
  }
  return ((data << 10) | d) ^ 0x5412;
}

function bchVersionBits(version) {
  let d = version << 12;
  const poly = 0x1f25;
  for (let i = 17; i >= 12; i--) {
    if ((d >>> i) & 1) d ^= poly << (i - 12);
  }
  return (version << 12) | d;
}

function makeBlankMatrix(size) {
  return Array.from({ length: size }, () => new Int8Array(size).fill(-1));
}

function placeFinder(mat, fixed, r0, c0) {
  for (let r = -1; r <= 7; r++) {
    for (let c = -1; c <= 7; c++) {
      const rr = r0 + r;
      const cc = c0 + c;
      if (rr < 0 || cc < 0 || rr >= mat.length || cc >= mat.length) continue;
      const inOuter = r === 0 || r === 6 || c === 0 || c === 6;
      const inInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      const onBorder = r >= 0 && r <= 6 && c >= 0 && c <= 6;
      mat[rr][cc] = onBorder && (inOuter || inInner) ? 1 : 0;
      fixed[rr][cc] = 1;
    }
  }
}

function placeAlignment(mat, fixed, cr, cc) {
  for (let r = -2; r <= 2; r++) {
    for (let c = -2; c <= 2; c++) {
      const val = Math.abs(r) === 2 || Math.abs(c) === 2 || (r === 0 && c === 0) ? 1 : 0;
      mat[cr + r][cc + c] = val;
      fixed[cr + r][cc + c] = 1;
    }
  }
}

function buildMatrix(version, codewords) {
  const size = version * 4 + 17;
  const mat = makeBlankMatrix(size);
  const fixed = makeBlankMatrix(size);

  placeFinder(mat, fixed, 0, 0);
  placeFinder(mat, fixed, 0, size - 7);
  placeFinder(mat, fixed, size - 7, 0);

  const centers = VERSION_TABLE[version][6];
  for (const r of centers) {
    for (const c of centers) {
      if (fixed[r][c] === 1) continue;
      placeAlignment(mat, fixed, r, c);
    }
  }

  for (let i = 8; i < size - 8; i++) {
    const v = i % 2 === 0 ? 1 : 0;
    if (fixed[6][i] !== 1) { mat[6][i] = v; fixed[6][i] = 1; }
    if (fixed[i][6] !== 1) { mat[i][6] = v; fixed[i][6] = 1; }
  }

  mat[size - 8][8] = 1;
  fixed[size - 8][8] = 1;

  // Reserve format & version areas
  for (let i = 0; i < 9; i++) {
    if (i !== 6) { fixed[8][i] = 1; fixed[i][8] = 1; }
  }
  for (let i = size - 8; i < size; i++) {
    fixed[8][i] = 1;
    fixed[i][8] = 1;
  }
  if (version >= 7) {
    const vBits = bchVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = (vBits >>> i) & 1;
      const a = Math.floor(i / 3);
      const b = (i % 3) + size - 11;
      mat[a][b] = bit; fixed[a][b] = 1;
      mat[b][a] = bit; fixed[b][a] = 1;
    }
  }

  // Place data bits zig-zag
  const bitStream = [];
  for (const cw of codewords) {
    for (let b = 7; b >= 0; b--) bitStream.push((cw >>> b) & 1);
  }
  let bitIdx = 0;
  let dirUp = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < size; i++) {
      const r = dirUp ? size - 1 - i : i;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (fixed[r][c] === 1) continue;
        mat[r][c] = bitIdx < bitStream.length ? bitStream[bitIdx++] : 0;
      }
    }
    dirUp = !dirUp;
  }

  // Pick best mask 0..7
  let bestMask = 0;
  let bestScore = Infinity;
  let bestMat = null;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = mat.map((row, r) =>
      row.map((val, c) => {
        if (fixed[r][c] === 1) return val;
        let flip = false;
        if (mask === 0) flip = (r + c) % 2 === 0;
        else if (mask === 1) flip = r % 2 === 0;
        else if (mask === 2) flip = c % 3 === 0;
        else if (mask === 3) flip = (r + c) % 3 === 0;
        else if (mask === 4) flip = (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
        else if (mask === 5) flip = ((r * c) % 2 + (r * c) % 3) === 0;
        else if (mask === 6) flip = (((r * c) % 2 + (r * c) % 3) % 2) === 0;
        else flip = (((r + c) % 2 + (r * c) % 3) % 2) === 0;
        return flip ? val ^ 1 : val;
      })
    );
    applyFormatBits(candidate, mask);
    const score = penaltyScore(candidate);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestMat = candidate;
    }
  }

  void bestMask;
  return bestMat;
}

function applyFormatBits(mat, mask) {
  const size = mat.length;
  const f = bchFormatBits(mask);
  const coordsA = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  const coordsB = [
    [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8],
    [size - 5, 8], [size - 6, 8], [size - 7, 8],
    [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5],
    [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1],
  ];
  for (let i = 0; i < 15; i++) {
    const bit = (f >>> i) & 1;
    mat[coordsA[i][0]][coordsA[i][1]] = bit;
    mat[coordsB[i][0]][coordsB[i][1]] = bit;
  }
}

function penaltyScore(mat) {
  const n = mat.length;
  let score = 0;
  let dark = 0;

  for (let r = 0; r < n; r++) {
    let runLen = 1;
    for (let c = 0; c < n; c++) {
      if (mat[r][c] === 1) dark++;
      if (c > 0) {
        if (mat[r][c] === mat[r][c - 1]) {
          runLen++;
          if (runLen === 5) score += 3;
          else if (runLen > 5) score += 1;
        } else {
          runLen = 1;
        }
      }
    }
  }

  for (let c = 0; c < n; c++) {
    let runLen = 1;
    for (let r = 1; r < n; r++) {
      if (mat[r][c] === mat[r - 1][c]) {
        runLen++;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runLen = 1;
      }
    }
  }

  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = mat[r][c];
      if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) score += 3;
    }
  }

  const ratio = Math.abs((dark * 100) / (n * n) - 50);
  score += Math.floor(ratio / 5) * 10;
  return score;
}

export function generateQrMatrix(text) {
  const bytes = new TextEncoder().encode(text);
  const version = chooseVersion(bytes.length);
  const data = encodeDataCodewords(bytes, version);
  const codewords = interleaveBlocks(data, version);
  return buildMatrix(version, codewords);
}

export function renderQrToCanvas(canvas, text, { size = 220, margin = 3, darkColor = '#141619', lightColor = '#FFFFFF' } = {}) {
  const mat = generateQrMatrix(text);
  const modules = mat.length;
  const total = modules + margin * 2;
  const cell = Math.max(2, Math.floor(size / total));
  const realSize = cell * total;
  canvas.width = realSize;
  canvas.height = realSize;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = lightColor;
  ctx.fillRect(0, 0, realSize, realSize);
  ctx.fillStyle = darkColor;
  for (let r = 0; r < modules; r++) {
    for (let c = 0; c < modules; c++) {
      if (mat[r][c] === 1) {
        ctx.fillRect((c + margin) * cell, (r + margin) * cell, cell, cell);
      }
    }
  }
  return { modules, version: (modules - 17) / 4 };
}

export function drawQrOnContext(ctx, text, x, y, drawSize, darkColor = '#141619') {
  const mat = generateQrMatrix(text);
  const modules = mat.length;
  const margin = 2;
  const cell = drawSize / (modules + margin * 2);
  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(x, y, drawSize, drawSize);
  ctx.fillStyle = darkColor;
  for (let r = 0; r < modules; r++) {
    for (let c = 0; c < modules; c++) {
      if (mat[r][c] === 1) {
        ctx.fillRect(
          x + (c + margin) * cell,
          y + (r + margin) * cell,
          Math.ceil(cell),
          Math.ceil(cell)
        );
      }
    }
  }
  ctx.restore();
}
