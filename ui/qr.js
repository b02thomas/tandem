// Minimal, zero-dependency ISO-18004 QR Code SVG generator (Byte mode, ECC Level M, Versions 1..10).
// Used in Settings -> Fernzugriff to render the private Tailscale iOS pairing QR code offline.

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsPoly(deg) {
  let p = [1];
  for (let i = 0; i < deg; i++) {
    const next = new Array(p.length + 1).fill(0);
    const f = GF_EXP[i];
    for (let j = 0; j < p.length; j++) {
      next[j] ^= p[j];
      next[j + 1] ^= gfMul(p[j], f);
    }
    p = next;
  }
  return p;
}

function rsEncode(data, ecCount) {
  const gen = rsPoly(ecCount);
  const rem = new Array(ecCount).fill(0);
  for (const b of data) {
    const factor = b ^ rem.shift();
    rem.push(0);
    if (factor !== 0) {
      for (let i = 0; i < ecCount; i++) rem[i] ^= gfMul(gen[i + 1], factor);
    }
  }
  return rem;
}

// Level M block specs for versions 1..10: [totalDataCodewords, ecPerBlock, [[count, dataPerBlock], ...], alignCenters]
const VER_M = {
  1:  [16,  10, [[1, 16]],          []],
  2:  [28,  16, [[1, 28]],          [6, 18]],
  3:  [44,  26, [[1, 44]],          [6, 22]],
  4:  [64,  18, [[2, 32]],          [6, 26]],
  5:  [86,  24, [[2, 43]],          [6, 30]],
  6:  [108, 16, [[4, 27]],          [6, 34]],
  7:  [124, 18, [[4, 31]],          [6, 22, 38]],
  8:  [154, 22, [[2, 38], [2, 39]], [6, 24, 42]],
  9:  [182, 22, [[3, 36], [2, 37]], [6, 26, 46]],
  10: [216, 26, [[4, 43], [1, 44]], [6, 28, 50]],
};

function encodeMatrix(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  let ver = 0;
  for (let v = 1; v <= 10; v++) {
    const lenBits = v <= 9 ? 8 : 16;
    const capBits = VER_M[v][0] * 8;
    if (4 + lenBits + bytes.length * 8 <= capBits) { ver = v; break; }
  }
  if (!ver) throw new Error('QR payload too long');

  const [totalData, ecPerBlock, groups, align] = VER_M[ver];
  const bits = [];
  const pushBits = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, ver <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);
  const capBits = totalData * 8;
  for (let i = 0; i < 4 && bits.length < capBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const dataCW = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    dataCW.push(b);
  }
  const pad = [0xec, 0x11];
  for (let i = 0; dataCW.length < totalData; i++) dataCW.push(pad[i & 1]);

  // Split into RS blocks & interleave
  const dBlocks = [];
  const eBlocks = [];
  let off = 0;
  for (const [count, size] of groups) {
    for (let i = 0; i < count; i++) {
      const blk = dataCW.slice(off, off + size);
      off += size;
      dBlocks.push(blk);
      eBlocks.push(rsEncode(blk, ecPerBlock));
    }
  }
  const codewords = [];
  const maxD = Math.max(...dBlocks.map((b) => b.length));
  for (let i = 0; i < maxD; i++) for (const b of dBlocks) if (i < b.length) codewords.push(b[i]);
  for (let i = 0; i < ecPerBlock; i++) for (const b of eBlocks) codewords.push(b[i]);

  const N = ver * 4 + 17;
  const mod = Array.from({ length: N }, () => new Int8Array(N)); // 0 empty, 1 light, 2 dark
  const isFn = Array.from({ length: N }, () => new Uint8Array(N));
  const setFn = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= N || c >= N) return;
    mod[r][c] = dark ? 2 : 1;
    isFn[r][c] = 1;
  };

  // Finder patterns + separators
  const placeFinder = (r0, c0) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = r0 + r, cc = c0 + c;
        if (rr < 0 || cc < 0 || rr >= N || cc >= N) continue;
        const dark = r >= 0 && r <= 6 && c >= 0 && c <= 6 && (
          r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4)
        );
        setFn(rr, cc, dark);
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, N - 7);
  placeFinder(N - 7, 0);

  // Timing patterns
  for (let i = 8; i < N - 8; i++) {
    setFn(6, i, (i & 1) === 0);
    setFn(i, 6, (i & 1) === 0);
  }

  // Alignment patterns
  for (const r0 of align) {
    for (const c0 of align) {
      if (isFn[r0][c0]) continue;
      for (let r = -2; r <= 2; r++) {
        for (let c = -2; c <= 2; c++) {
          setFn(r0 + r, c0 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
        }
      }
    }
  }

  // Reserve format info + dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) { setFn(8, i, false); setFn(i, 8, false); }
  }
  for (let i = 0; i < 8; i++) setFn(8, N - 1 - i, false);
  for (let i = 0; i < 7; i++) setFn(N - 1 - i, 8, false);
  setFn(4 * ver + 9, 8, true);

  // Reserve version info for ver >= 7
  if (ver >= 7) {
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const vbits = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((vbits >>> i) & 1) === 1;
      const a = Math.floor(i / 3), b = N - 11 + (i % 3);
      setFn(a, b, bit);
      setFn(b, a, bit);
    }
  }

  // Place data bits (zigzag right-to-left)
  let bitIdx = 0;
  let up = true;
  for (let col = N - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < N; i++) {
      const r = up ? N - 1 - i : i;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (isFn[r][c]) continue;
        let dark = false;
        if (bitIdx < codewords.length * 8) {
          dark = ((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx++;
        }
        mod[r][c] = dark ? 2 : 1;
      }
    }
    up = !up;
  }

  // Apply mask 0: (r + c) % 2 === 0 (clean & deterministic for Level M)
  const mask = 0;
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (!isFn[r][c] && ((r + c) & 1) === 0) mod[r][c] = mod[r][c] === 2 ? 1 : 2;
    }
  }

  // Write format info for ECC Level M (00) + mask 0 (000)
  const fmtData = (0b00 << 3) | mask;
  let rem = fmtData;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const fmt = ((fmtData << 10) | rem) ^ 0x5412;
  const fbit = (i) => ((fmt >>> i) & 1) === 1;

  for (let i = 0; i <= 5; i++) mod[8][i] = fbit(14 - i) ? 2 : 1;
  mod[8][7] = fbit(8) ? 2 : 1;
  mod[8][8] = fbit(7) ? 2 : 1;
  mod[7][8] = fbit(6) ? 2 : 1;
  for (let i = 0; i <= 5; i++) mod[5 - i][8] = fbit(5 - i) ? 2 : 1;

  for (let i = 0; i < 8; i++) mod[8][N - 1 - i] = fbit(i) ? 2 : 1;
  for (let i = 0; i < 7; i++) mod[N - 1 - i][8] = fbit(14 - i) ? 2 : 1;

  return mod;
}

export function qrSvg(text, size = 148) {
  const m = encodeMatrix(text);
  const N = m.length;
  const quiet = 3;
  const total = N + quiet * 2;
  let d = '';
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (m[r][c] === 2) d += `M${c + quiet},${r + quiet}h1v1h-1z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="Tandem iOS QR-Code"><rect width="${total}" height="${total}" fill="#FFFFFF"/><path fill="#111111" d="${d}"/></svg>`;
}
