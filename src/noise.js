// Tileable smooth noise texture shared by GPU and CPU (so CPU can query cloud shadow exactly).
import * as THREE from 'three';

export const NS = 256;
const PERIODS = [8, 16, 32, 6];

function rnd(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function gradNoise(P, r) {
  const ang = new Float32Array(P * P);
  for (let i = 0; i < ang.length; i++) ang[i] = r() * Math.PI * 2;
  const out = new Float32Array(NS * NS);
  const q = t => t * t * t * (t * (t * 6 - 15) + 10);
  for (let y = 0; y < NS; y++) for (let x = 0; x < NS; x++) {
    const fx = x / NS * P, fy = y / NS * P;
    const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
    const g = (cx, cy, dx, dy) => { const a = ang[((cy % P) * P) + (cx % P)]; return Math.cos(a) * dx + Math.sin(a) * dy; };
    const n00 = g(ix, iy, tx, ty), n10 = g(ix + 1, iy, tx - 1, ty), n01 = g(ix, iy + 1, tx, ty - 1), n11 = g(ix + 1, iy + 1, tx - 1, ty - 1);
    const u = q(tx), v = q(ty);
    out[y * NS + x] = 0.5 + 0.75 * ((n00 * (1 - u) + n10 * u) * (1 - v) + (n01 * (1 - u) + n11 * u) * v);
  }
  return out;
}

export function makeNoise() {
  const r = rnd(9001);
  const ch = PERIODS.map(P => gradNoise(P, r));
  const half = new Uint16Array(NS * NS * 4);
  for (let i = 0; i < NS * NS; i++) for (let c = 0; c < 4; c++) half[i * 4 + c] = THREE.DataUtils.toHalfFloat(ch[c][i]);
  const tex = new THREE.DataTexture(half, NS, NS, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true; tex.needsUpdate = true;
  // CPU bilinear sampler, matches GPU texture() with repeat wrap (texel centres at +0.5)
  const sample = (u, v, c = 0) => {
    const x = u * NS - 0.5, y = v * NS - 0.5;
    const ix = Math.floor(x), iy = Math.floor(y), tx = x - ix, ty = y - iy;
    const w = i => ((i % NS) + NS) % NS;
    const a = ch[c];
    const f = (X, Y) => a[w(Y) * NS + w(X)];
    return (f(ix, iy) * (1 - tx) + f(ix + 1, iy) * tx) * (1 - ty) + (f(ix, iy + 1) * (1 - tx) + f(ix + 1, iy + 1) * tx) * ty;
  };
  return { tex, sample };
}
