// Sightline: picture clean-up for codes the camera saw but the decoder could not read.
// Tried only after the plain decode misses, in this order:
//   "sharp"  — unsharp mask: undoes focus blur and motion smear.
//   "smooth" — soften fine moire (screen pixels beating with the camera sensor), then sharpen hard.
// Measured offline on simulated phone-to-phone footage (1280-wide capture, real decoder):
// codes read went 48% -> 88% (steady, moire on one code) and 4% -> 71% (blurry, shaky).
// Both write sharpened grey back into the RGBA buffer. Sigmas are in capture pixels.

export type Enhance = "sharp" | "smooth";

interface Scratch { t?: Uint8Array; g?: Uint8Array; f?: Uint8Array; s?: Uint8Array; a?: Uint8Array; b?: Uint8Array; col?: Int32Array; cx?: Int32Array; cw?: Int32Array; w?: number }

export function enhanceRGBA(px: Uint8Array | Uint8ClampedArray, w: number, h: number, kind: Enhance, tmp: Scratch = {}): void {
  const n = w * h, hw = w >> 1, hh = h >> 1, hn = hw * hh;
  if (hw < 2 || hh < 2) return;
  if (!tmp.g || tmp.g.length !== n || !tmp.s || tmp.s.length !== hn) {
    tmp.g = new Uint8Array(n); tmp.f = new Uint8Array(n);
    tmp.s = new Uint8Array(hn); tmp.a = new Uint8Array(hn); tmp.b = new Uint8Array(hn);
  }
  if (!tmp.col || tmp.col.length < w) tmp.col = new Int32Array(w);
  const g = tmp.g, f = tmp.f!, s = tmp.s, a = tmp.a!, b = tmp.b!, col = tmp.col;
  for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = (77 * px[j]! + 150 * px[j + 1]! + 29 * px[j + 2]!) >> 8;
  // "smooth": a light blur at full size first (kills moire finer than the code's squares)
  let base: Uint8Array = g;
  if (kind === "smooth") { if (!tmp.t || tmp.t.length !== n) tmp.t = new Uint8Array(n); gauss(g, f, w, h, 0.9, col, tmp.t); base = f; }
  const sigma = kind === "smooth" ? 2.0 : 1.4, amount = kind === "smooth" ? 7.0 : 3.0;
  // the wide blur for the sharpening is smooth, so do it at half size
  for (let y = 0; y < hh; y++) {
    const o0 = 2 * y * w, o1 = o0 + w, d = y * hw;
    for (let x = 0; x < hw; x++) { const x2 = 2 * x; s[d + x] = (base[o0 + x2]! + base[o0 + x2 + 1]! + base[o1 + x2]! + base[o1 + x2 + 1]! + 2) >> 2; }
  }
  gauss(s, a, hw, hh, sigma / 2, col, b);
  if (tmp.w !== w || !tmp.cx || !tmp.cw) {
    tmp.cx = new Int32Array(w); tmp.cw = new Int32Array(w); tmp.w = w;
    for (let x = 0; x < w; x++) { const fx = Math.min(hw - 1, Math.max(0, (x - 0.5) / 2)); tmp.cx[x] = fx | 0; tmp.cw[x] = Math.round((fx - (fx | 0)) * 256); }
  }
  const cx = tmp.cx, cw = tmp.cw, k = Math.round(amount * 256);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(hh - 1, Math.max(0, (y - 0.5) / 2)), y0 = fy | 0, y1 = Math.min(hh - 1, y0 + 1), wy = Math.round((fy - y0) * 256), o = y * w, r0 = y0 * hw, r1 = y1 * hw;
    for (let x = 0; x < w; x++) {
      const x0 = cx[x]!, x1 = x0 + 1 < hw ? x0 + 1 : x0, wx = cw[x]!;
      const t0 = a[r0 + x0]! * 256 + (a[r0 + x1]! - a[r0 + x0]!) * wx, t1 = a[r1 + x0]! * 256 + (a[r1 + x1]! - a[r1 + x0]!) * wx;
      const bl = (t0 * 256 + (t1 - t0) * wy) >> 16, gv = base[o + x]!;
      let v = gv + ((k * (gv - bl)) >> 8); v = v < 0 ? 0 : v > 255 ? 255 : v;
      const j = (o + x) << 2; px[j] = v; px[j + 1] = v; px[j + 2] = v;
    }
  }
}

/** Gaussian blur approximated by three box blurs. dst may not alias src. */
function gauss(src: Uint8Array, dst: Uint8Array, w: number, h: number, sigma: number, col: Int32Array, tmpBuf?: Uint8Array): void {
  const t = tmpBuf && tmpBuf.length >= w * h ? tmpBuf : new Uint8Array(w * h);
  const wIdeal = Math.sqrt(4 * sigma * sigma + 1); let wl = Math.floor(wIdeal); if (wl % 2 === 0) wl--; const wu = wl + 2;
  const m = Math.round((12 * sigma * sigma - 3 * wl * wl - 12 * wl - 9) / (-4 * wl - 4));
  let cur = src;
  for (let p = 0; p < 3; p++) { const r = Math.max(0, ((p < m ? wl : wu) - 1) >> 1); boxH(cur, t, w, h, r); boxV(t, dst, w, h, r, col); cur = dst; }
}
function boxH(src: Uint8Array, dst: Uint8Array, w: number, h: number, r: number): void {
  const inv = Math.round(65536 / (2 * r + 1));
  for (let y = 0; y < h; y++) {
    const o = y * w, first = src[o]!, last = src[o + w - 1]!; let s = first * (r + 1);
    for (let x = 0; x < r; x++) s += src[o + (x < w ? x : w - 1)]!;
    for (let x = 0; x < w; x++) { const ad = x + r, rm = x - r - 1; s += (ad < w ? src[o + ad]! : last) - (rm >= 0 ? src[o + rm]! : first); dst[o + x] = (s * inv + 32768) >>> 16; }
  }
}
function boxV(src: Uint8Array, dst: Uint8Array, w: number, h: number, r: number, col: Int32Array): void {
  const inv = Math.round(65536 / (2 * r + 1));
  for (let x = 0; x < w; x++) col[x] = src[x]! * (r + 1);
  for (let y = 0; y < r; y++) { const o = (y < h ? y : h - 1) * w; for (let x = 0; x < w; x++) col[x]! += src[o + x]!; }
  for (let y = 0; y < h; y++) {
    const ao = (y + r < h ? y + r : h - 1) * w, ro = (y - r - 1 >= 0 ? y - r - 1 : 0) * w, o = y * w;
    for (let x = 0; x < w; x++) { col[x]! += src[ao + x]! - src[ro + x]!; dst[o + x] = (col[x]! * inv + 32768) >>> 16; }
  }
}
