// Sightline colour turbo: the sender paints three different QR codes into the red, green and blue
// channels of one picture (3x the data per frame). The camera mixes the channels (sensor colour
// filters, white balance), so the receiver learns the mixing from the picture itself and undoes it:
//   1. sample pixels from the middle of the picture,
//   2. group them into the 8 colours the screen can show (k-means),
//   3. read which channels are "on" in each group, fit camera = M·screen + offset,
//   4. invert M and write each screen channel out as its own grey picture.
// Offline test (simulated steady phone): 247 KB/s vs 153 KB/s for plain codes.

/** Is this picture a colour-turbo frame? Plain codes are grey, turbo frames are strongly coloured. */
export function looksColoured(px: ArrayLike<number>, w: number, h: number): boolean {
  let n = 0, c = 0;
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 4000)));
  for (let y = h >> 2; y < (3 * h) >> 2; y += step)
    for (let x = w >> 2; x < (3 * w) >> 2; x += step) {
      const j = (y * w + x) * 4, r = px[j]!, g = px[j + 1]!, b = px[j + 2]!;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      n++; if (mx - mn > 70) c++;
    }
  return n > 0 && c / n > 0.3;
}

/** Undo the camera's channel mixing. Writes three grey RGBA pictures; false if the 8 colours can't be found. */
export function unmixRGB(px: ArrayLike<number>, w: number, h: number, out: Uint8Array[]): boolean {
  // 1. samples
  const S: number[] = [];
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 6000)));
  for (let y = h >> 3; y < h - (h >> 3); y += step)
    for (let x = w >> 3; x < w - (w >> 3); x += step) { const j = (y * w + x) * 4; S.push(px[j]!, px[j + 1]!, px[j + 2]!); }
  const n = S.length / 3;
  if (n < 64) return false;
  // 2. k-means, 8 centres seeded at the corners of the colour cube scaled to the sample range
  const lo = [255, 255, 255], hi = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { const v = S[3 * i + c]!; if (v < lo[c]!) lo[c] = v; if (v > hi[c]!) hi[c] = v; }
  const C = new Float64Array(24);
  for (let k = 0; k < 8; k++) for (let c = 0; c < 3; c++) C[3 * k + c] = (k >> (2 - c)) & 1 ? lo[c]! + 0.8 * (hi[c]! - lo[c]!) : lo[c]! + 0.2 * (hi[c]! - lo[c]!);
  const lab = new Uint8Array(n);
  for (let it = 0; it < 12; it++) {
    const sum = new Float64Array(24), cnt = new Float64Array(8);
    for (let i = 0; i < n; i++) {
      let best = 1e18, bk = 0;
      for (let k = 0; k < 8; k++) { const d0 = S[3 * i]! - C[3 * k]!, d1 = S[3 * i + 1]! - C[3 * k + 1]!, d2 = S[3 * i + 2]! - C[3 * k + 2]!, d = d0 * d0 + d1 * d1 + d2 * d2; if (d < best) { best = d; bk = k; } }
      lab[i] = bk; cnt[bk] = cnt[bk]! + 1; sum[3 * bk] = sum[3 * bk]! + (S[3 * i]!); sum[3 * bk + 1] = sum[3 * bk + 1]! + (S[3 * i + 1]!); sum[3 * bk + 2] = sum[3 * bk + 2]! + (S[3 * i + 2]!);
    }
    for (let k = 0; k < 8; k++) if (cnt[k]) for (let c = 0; c < 3; c++) C[3 * k + c] = sum[3 * k + c]! / cnt[k]!;
  }
  // 3. which channels are on in each centre, then least squares: centre = bits·M + offset
  const cmin = [1e9, 1e9, 1e9], cmax = [-1e9, -1e9, -1e9];
  for (let k = 0; k < 8; k++) for (let c = 0; c < 3; c++) { cmin[c] = Math.min(cmin[c]!, C[3 * k + c]!); cmax[c] = Math.max(cmax[c]!, C[3 * k + c]!); }
  const bits: number[][] = [], seen = new Set<number>();
  for (let k = 0; k < 8; k++) { const b = [0, 1, 2].map((c) => (C[3 * k + c]! > (cmin[c]! + cmax[c]!) / 2 ? 1 : 0)); bits.push(b); seen.add(b[0]! * 4 + b[1]! * 2 + b[2]!); }
  if (seen.size !== 8) return false;
  // normal equations A^T A (4x4) for rows [b0 b1 b2 1]
  const AtA = new Float64Array(16), AtC = new Float64Array(12);
  for (let k = 0; k < 8; k++) { const r = [bits[k]![0]!, bits[k]![1]!, bits[k]![2]!, 1];
    for (let a = 0; a < 4; a++) { for (let b = 0; b < 4; b++) AtA[a * 4 + b] = AtA[a * 4 + b]! + (r[a]! * r[b]!); for (let c = 0; c < 3; c++) AtC[a * 3 + c] = AtC[a * 3 + c]! + (r[a]! * C[3 * k + c]!); } }
  const sol = solve(AtA, AtC, 4, 3); // 4x3: rows 0..2 = M (screen channel -> camera rgb), row 3 = offset
  if (!sol) return false;
  const M = [0, 1, 2].map((a) => [0, 1, 2].map((c) => sol[a * 3 + c]!)), off = [0, 1, 2].map((c) => sol[9 + c]!);
  // invert: screen = (camera - off) · M^-1   (row-vector convention)
  const inv = inv3(M);
  if (!inv) return false;
  // 4. write the three channels as grey pictures, 0..1 -> 0..255
  const N = w * h;
  for (let i = 0, j = 0; i < N; i++, j += 4) {
    const r = px[j]! - off[0]!, g = px[j + 1]! - off[1]!, b = px[j + 2]! - off[2]!;
    for (let s = 0; s < 3; s++) {
      let v = (r * inv[0]![s]! + g * inv[1]![s]! + b * inv[2]![s]!) * 255;
      v = v < 0 ? 0 : v > 255 ? 255 : v;
      const o = out[s]!; o[j] = v; o[j + 1] = v; o[j + 2] = v; o[j + 3] = 255;
    }
  }
  return true;
}

function solve(A: Float64Array, B: Float64Array, n: number, m: number): Float64Array | null {
  const a = Float64Array.from(A), b = Float64Array.from(B);
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(a[r * n + i]!) > Math.abs(a[p * n + i]!)) p = r;
    if (Math.abs(a[p * n + i]!) < 1e-9) return null;
    if (p !== i) { for (let c = 0; c < n; c++) { const t = a[i * n + c]!; a[i * n + c] = a[p * n + c]!; a[p * n + c] = t; } for (let c = 0; c < m; c++) { const t = b[i * m + c]!; b[i * m + c] = b[p * m + c]!; b[p * m + c] = t; } }
    for (let r = 0; r < n; r++) { if (r === i) continue; const f = a[r * n + i]! / a[i * n + i]!; if (!f) continue;
      for (let c = 0; c < n; c++) a[r * n + c] = a[r * n + c]! - (f * a[i * n + c]!); for (let c = 0; c < m; c++) b[r * m + c] = b[r * m + c]! - (f * b[i * m + c]!); }
  }
  for (let i = 0; i < n; i++) for (let c = 0; c < m; c++) b[i * m + c] = b[i * m + c]! / (a[i * n + i]!);
  return b;
}
function inv3(m: number[][]): number[][] | null {
  const [a, b, c] = m as [number[], number[], number[]];
  const det = a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) - a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!);
  if (Math.abs(det) < 1e-6) return null;
  const d = 1 / det;
  return [
    [(b[1]! * c[2]! - b[2]! * c[1]!) * d, (a[2]! * c[1]! - a[1]! * c[2]!) * d, (a[1]! * b[2]! - a[2]! * b[1]!) * d],
    [(b[2]! * c[0]! - b[0]! * c[2]!) * d, (a[0]! * c[2]! - a[2]! * c[0]!) * d, (a[2]! * b[0]! - a[0]! * b[2]!) * d],
    [(b[0]! * c[1]! - b[1]! * c[0]!) * d, (a[1]! * c[0]! - a[0]! * c[1]!) * d, (a[0]! * b[1]! - a[1]! * b[0]!) * d],
  ];
}
