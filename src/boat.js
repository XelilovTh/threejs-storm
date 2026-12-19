// Procedural harbour tug (≈26 m). Local frame: +x bow, +y up, +z starboard, y=0 design waterline.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const LEN = 26, BMAX = 4.55, X0 = -13;
const clamp01 = x => Math.min(1, Math.max(0, x));
export const hullB = s => {
  if (s < 0.18) return BMAX * (0.80 + 0.20 * Math.sin(s / 0.18 * Math.PI / 2));
  if (s <= 0.55) return BMAX;
  const t = (s - 0.55) / 0.45; return BMAX * Math.sqrt(Math.max(0, 1 - Math.pow(t, 2.1)));
};
export const sheer = s => 1.35 + 0.1 * s + 1.3 * Math.pow(Math.max(0, (s - 0.45) / 0.55), 2);
export const keel = s => {
  if (s < 0.15) return -2.7 + 1.3 * Math.pow((0.15 - s) / 0.15, 1.4);
  if (s < 0.6) return -2.7;
  return -2.7 + 3.25 * Math.pow((s - 0.6) / 0.4, 1.8);
};
export const nexp = s => (s < 0.5 ? 3.4 : 3.4 - 1.3 * (s - 0.5) / 0.5);
const xOf = s => X0 + LEN * s;
const sOf = x => (x - X0) / LEN;

function section(s, th) {
  const B = hullB(s), D = sheer(s), K = keel(s), n = nexp(s);
  const c = Math.cos(th), sn = Math.sin(th);
  return [B * Math.pow(Math.max(c, 0), 2 / n), D - (D - K) * Math.pow(Math.max(sn, 0), 2 / n)];
}

// build an indexed grid surface; fn(i,j) → [x,y,z]; orient so normal at mid matches 'out'
function gridSurface(NI, NJ, fn, outFn) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= NI; i++) for (let j = 0; j <= NJ; j++) { const p = fn(i / NI, j / NJ); pos.push(...p); uv.push(p[0] * 0.5, p[1] * 0.5 + p[2] * 0.5); }
  for (let i = 0; i < NI; i++) for (let j = 0; j < NJ; j++) {
    const a = i * (NJ + 1) + j, b = a + 1, c = a + NJ + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  // orientation check
  const mi = Math.floor(NI / 2), mj = Math.floor(NJ / 2);
  const A = new THREE.Vector3(...fn(mi / NI, mj / NJ)), Bv = new THREE.Vector3(...fn((mi + 1) / NI, mj / NJ)), C = new THREE.Vector3(...fn(mi / NI, (mj + 1) / NJ));
  const n = new THREE.Vector3().subVectors(Bv, A).cross(new THREE.Vector3().subVectors(C, A));
  // triangle (a,c,b) = (A, B, C) → normal = (B-A)x(C-A)
  if (n.dot(outFn(A)) < 0) { const ix = g.index.array; for (let k = 0; k < ix.length; k += 3) { const t = ix[k + 1]; ix[k + 1] = ix[k + 2]; ix[k + 2] = t; } }
  g.computeVertexNormals();
  return g;
}

function tube(points, r, seg = 8, closed = false, tension = 0.5) {
  const curve = new THREE.CatmullRomCurve3(points, closed, 'catmullrom', tension);
  return new THREE.TubeGeometry(curve, Math.max(8, points.length * 6), r, seg, closed);
}
function cyl(r1, r2, h, seg = 16) { return new THREE.CylinderGeometry(r1, r2, h, seg); }
const T = (g, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1) => {
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(s, s, s));
  return g.applyMatrix4(m);
};
const clean = g => { g = g.index ? g : g; for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); if (!g.attributes.uv) { g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)); } g = g.index ? g.toNonIndexed() : g;
  if (!g.attributes.normal) g.computeVertexNormals();
  const nn = g.attributes.normal;
  for (let i = 0; i < nn.count; i++) { const x = nn.getX(i), y = nn.getY(i), z = nn.getZ(i); const l = Math.hypot(x, y, z); if (!(l > 1e-6)) nn.setXYZ(i, 0, 1, 0); else nn.setXYZ(i, x / l, y / l, z / l); }
  return g; };

// --- materials -------------------------------------------------------------
function grimeMat(params, opts, uniforms) {
  const m = new THREE.MeshPhysicalMaterial(params);
  m.onBeforeCompile = sh => {
    sh.uniforms.uNoise = uniforms.uNoise;
    sh.uniforms.uWet = uniforms.uWet;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLP; varying vec3 vLN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLP = position; vLN = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      uniform sampler2D uNoise; uniform float uWet; varying vec3 vLP; varying vec3 vLN;
      float tri(vec3 p, float s, int c){ vec3 w = abs(normalize(vLN)); w /= (w.x + w.y + w.z);
        vec4 a = texture(uNoise, p.yz * s), b = texture(uNoise, p.xz * s), d = texture(uNoise, p.xy * s);
        return (c == 0 ? a.r * w.x + b.r * w.y + d.r * w.z : c == 1 ? a.b * w.x + b.b * w.y + d.b * w.z : a.a * w.x + b.a * w.y + d.a * w.z); }
      float hB(float s){ if (s < 0.18) return 4.55 * (0.80 + 0.20 * sin(s / 0.18 * 1.5708)); if (s <= 0.55) return 4.55; float t = (s - 0.55) / 0.45; return 4.55 * sqrt(max(0.0, 1.0 - pow(t, 2.1))); }
      float hS(float s){ return 1.35 + 0.1 * s + 1.3 * pow(max(0.0, (s - 0.45) / 0.55), 2.0); }
      float lineAA(float d, float w){ float fw = fwidth(d) + 1e-4; return 1.0 - smoothstep(w, w + fw * 1.5, abs(d)); }
      // surface relief: plating seams, freeing ports, dents
      float relief(out float port, out float seam){
        port = 0.0; seam = 0.0;
        float h = (tri(vLP, 0.9, 1) - 0.5) * 0.006;
        ${opts.waterline ? `
        float s = (vLP.x + 13.0) / 26.0; float sh = hS(s);
        bool outer = abs(vLP.z) > hB(s) - 0.03;
        if (outer && vLP.y < sh + 1.2) {
          float yy = vLP.y - sh;
          seam = max(lineAA(fract((vLP.y + 0.35) / 1.25) * 1.25 - 0.625, 0.012), lineAA(fract((vLP.x + 0.7) / 2.4) * 2.4 - 1.2, 0.01));
          if (vLP.y > sh) seam = 0.0;
          h -= seam * 0.004;
          if (s > 0.14 && s < 0.64 && yy > 0.06 && yy < 0.36) { float f = fract((vLP.x + 0.4) / 1.7); port = smoothstep(0.14, 0.16, f) * (1.0 - smoothstep(0.52, 0.54, f)); h -= port * 0.05; }
        }` : ''}
        return h;
      }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      float gr = tri(vLP, 0.09, 0) * 0.6 + tri(vLP, 0.43, 1) * 0.4;
      float streak = texture(uNoise, vec2((vLP.x + vLP.z) * 0.37, vLP.y * 0.025)).a;
      float grime = smoothstep(0.35, 0.75, gr) * ${opts.grime.toFixed(2)};
      float port, seam; float rel = relief(port, seam);
      ${opts.waterline ? `
      float wl = vLP.y;
      float s2 = (vLP.x + 13.0) / 26.0;
      vec3 anti = vec3(0.075, 0.018, 0.014) * (0.8 + 0.4 * gr);
      vec3 boot = vec3(0.012, 0.012, 0.013);
      float wlN = (texture(uNoise, vec2(vLP.x * 0.21, 0.3)).b - 0.5) * 0.06;
      diffuseColor.rgb = wl < -0.05 + wlN ? anti : (wl < 0.32 + wlN ? boot : diffuseColor.rgb);
      // weed / slime line just above the waterline
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.04, 0.02), smoothstep(0.1, 0.0, abs(wl - 0.12 - wlN)) * 0.6 * gr);
      float rust = smoothstep(0.62, 0.8, streak) * smoothstep(1.5, 0.4, abs(wl - 0.9)) * 0.7;
      // rust bleeding under freeing ports
      float fp = fract((vLP.x + 0.4) / 1.7);
      float under = step(0.14, s2) * step(s2, 0.64) * smoothstep(0.1, 0.3, fp) * (1.0 - smoothstep(0.45, 0.6, fp));
      float yy2 = wl - hS(s2);
      rust = max(rust, under * smoothstep(-1.8, -0.2, yy2) * step(yy2, 0.06) * smoothstep(0.4, 0.7, texture(uNoise, vec2(vLP.x * 1.7, vLP.y * 0.08)).r) * 0.9);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.05, 0.022), rust);
      diffuseColor.rgb *= 1.0 - seam * 0.45;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.002), port);` : ''}
      // salt crust: pale streaks where spray dries
      float salt = smoothstep(0.66, 0.85, tri(vLP * vec3(1.0, 0.3, 1.0), 0.6, 2)) * ${(opts.salt ?? 0.25).toFixed(2)};
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.33, 0.32), salt * (1.0 - uWet * 0.6));
      // chipped paint showing primer / bare steel
      float chip = smoothstep(0.78, 0.86, tri(vLP, 2.3, 0)) * ${(opts.chip ?? 0.4).toFixed(2)};
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.11, 0.06, 0.035), chip);
      diffuseColor.rgb *= mix(1.0, 0.62, grime) * (0.92 + 0.16 * streak);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      roughnessFactor = clamp(roughnessFactor * mix(0.75, 1.35, gr) * mix(1.0, 0.55, uWet * smoothstep(0.3, 0.7, streak)) + chip * 0.3 + salt * 0.3, 0.04, 1.0);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      { float pp, ss; float hh = relief(pp, ss);
        vec3 dpdx = dFdx(-vViewPosition), dpdy = dFdy(-vViewPosition);
        float dhx = dFdx(hh), dhy = dFdy(hh);
        vec3 r1 = cross(dpdy, normal), r2 = cross(normal, dpdx);
        float det = dot(dpdx, r1);
        vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
        normal = normalize(abs(det) * normal - grad * 1.0); }`);
  };
  return m;
}

export function makeBoat(shared) {
  const uniforms = { uNoise: shared.uNoise, uWet: { value: 0.8 } };
  const M = {
    hull: grimeMat({ color: 0x0b0c0e, roughness: 0.42, metalness: 0.1, clearcoat: 0.55, clearcoatRoughness: 0.25 }, { grime: 0.35, waterline: true }, uniforms),
    house: grimeMat({ color: 0x101214, roughness: 0.45, metalness: 0.15, clearcoat: 0.4, clearcoatRoughness: 0.3 }, { grime: 0.45 }, uniforms),
    deck: grimeMat({ color: 0x1a1c1b, roughness: 0.82, metalness: 0.05 }, { grime: 0.7 }, uniforms),
    yellow: grimeMat({ color: 0xa87a08, roughness: 0.38, metalness: 0.05, clearcoat: 0.6, clearcoatRoughness: 0.2 }, { grime: 0.4 }, uniforms),
    rubber: grimeMat({ color: 0x0a0a0a, roughness: 0.78, metalness: 0 }, { grime: 0.2, salt: 0.35, chip: 0 }, uniforms),
    steel: grimeMat({ color: 0x5c6064, roughness: 0.42, metalness: 0.85 }, { grime: 0.5 }, uniforms),
    white: grimeMat({ color: 0x9a9c98, roughness: 0.5, metalness: 0.05, clearcoat: 0.3 }, { grime: 0.45 }, uniforms),
    orange: grimeMat({ color: 0xc23a06, roughness: 0.5, metalness: 0 }, { grime: 0.3 }, uniforms),
    rope: grimeMat({ color: 0x8a6a2a, roughness: 0.9, metalness: 0 }, { grime: 0.3, salt: 0, chip: 0 }, uniforms),
    fire: grimeMat({ color: 0x8a0d08, roughness: 0.45, metalness: 0.05, clearcoat: 0.4 }, { grime: 0.3 }, uniforms),
    wire: grimeMat({ color: 0x2a2c2e, roughness: 0.55, metalness: 0.9 }, { grime: 0.6, chip: 0 }, uniforms),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x050607, roughness: 0.04, metalness: 0.0, clearcoat: 1, clearcoatRoughness: 0.03, emissive: new THREE.Color(1.0, 0.62, 0.32), emissiveIntensity: 0.05 }),
    lamp: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.92, 0.75).multiplyScalar(18) }),
    red: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.05, 0.02).multiplyScalar(25) }),
    green: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.05, 1.0, 0.25).multiplyScalar(25) }),
    whiteLamp: new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.95, 0.85).multiplyScalar(30) }),
    window: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.58, 0.26).multiplyScalar(2.2) }),
  };
  const P = {}; for (const k in M) P[k] = [];
  const add = (k, g) => P[k].push(clean(g));

  // ---------- hull ----------
  const NS = 90, NT = 36;
  const sAt = i => 0.5 - 0.5 * Math.cos(Math.PI * i);
  for (const side of [1, -1]) {
    add('hull', gridSurface(NS, NT, (i, j) => { const s = sAt(i); const [b, y] = section(s, j * Math.PI / 2); return [xOf(s), y, side * b]; },
      p => new THREE.Vector3(0, -0.3, side)));
  }
  // transom
  {
    const s = 0, pts = [];
    for (let j = 0; j <= NT; j++) { const [b, y] = section(s, j * Math.PI / 2); pts.push([b, y]); }
    const shape = new THREE.Shape();
    shape.moveTo(-pts[0][0], pts[0][1]);
    for (let j = 1; j <= NT; j++) shape.lineTo(-pts[j][0], pts[j][1]);
    for (let j = NT; j >= 0; j--) shape.lineTo(pts[j][0], pts[j][1]);
    const g = new THREE.ShapeGeometry(shape);
    T(g, xOf(0), 0, 0, 0, -Math.PI / 2, 0); // shape x → world z (mirrored ok), facing -x
    add('hull', g);
  }
  // bulwarks (outer continues hull, inner offset), cap rail in yellow
  const BH = s => 0.95 + 0.2 * clamp01((s - 0.6) / 0.4);
  const TH = 0.14;
  for (const side of [1, -1]) {
    add('hull', gridSurface(NS, 2, (i, j) => { const s = sAt(i); return [xOf(s), sheer(s) + BH(s) * j, side * hullB(s)]; }, () => new THREE.Vector3(0, 0, side)));
    add('house', gridSurface(NS, 2, (i, j) => { const s = sAt(i); const b = Math.max(hullB(s) - TH, 0); return [xOf(s) - (s > 0.97 ? TH * (s - 0.97) / 0.03 : 0), sheer(s) - 0.2 + (BH(s) + 0.2) * j, side * b]; }, () => new THREE.Vector3(0, 0, -side)));
  }
  // transom bulwark
  {
    const b = hullB(0), y = sheer(0);
    add('hull', T(new THREE.BoxGeometry(TH, BH(0), 2 * b), xOf(0) + TH / 2, y + BH(0) / 2, 0));
  }
  // cap rail (yellow) along bulwark top
  {
    const pts = [];
    const ss = []; for (let i = 0; i <= 60; i++) ss.push(sAt(i / 60));
    for (const s of ss) pts.push(new THREE.Vector3(xOf(s), sheer(s) + BH(s) + 0.03, hullB(s) - TH / 2));
    for (const s of ss.slice().reverse().slice(1)) pts.push(new THREE.Vector3(xOf(s), sheer(s) + BH(s) + 0.03, -(hullB(s) - TH / 2)));
    add('yellow', tube(pts, 0.085, 8, true, 0.2));
  }
  // deck
  add('deck', gridSurface(70, 16, (i, j) => { const s = 0.003 + i * 0.99; const t = j * 2 - 1; return [xOf(s), sheer(s) + 0.06 * (1 - t * t), t * Math.max(hullB(s) - TH, 0)]; }, () => new THREE.Vector3(0, 1, 0)));

  // fender belt: heavy rubber along sheer + bow pudding
  {
    const pts = [];
    const ss = []; for (let i = 1; i < 60; i++) ss.push(sAt(i / 60));
    const off = 0.2;
    for (const s of ss) pts.push(new THREE.Vector3(xOf(s), sheer(s) - 0.12, hullB(s) + off * 0.9));
    pts.push(new THREE.Vector3(xOf(1) + off, sheer(1) - 0.12, 0));
    for (const s of ss.slice().reverse()) pts.push(new THREE.Vector3(xOf(s), sheer(s) - 0.12, -(hullB(s) + off * 0.9)));
    pts.push(new THREE.Vector3(xOf(0) - off, sheer(0) - 0.12, 0));
    add('rubber', tube(pts, 0.26, 10, true, 0.3));
    // bow pudding fender (layers)
    for (let k = 0; k < 3; k++) {
      const bp = [];
      for (let i = 0; i <= 20; i++) {
        const a = -1 + 2 * i / 20; const s = 0.86 + 0.14 * (1 - Math.abs(a));
        const y = sheer(s) - 0.65 - k * 0.55;
        bp.push(new THREE.Vector3(xOf(s) + 0.25, y, Math.sign(a) * hullB(s) + Math.sign(a) * 0.25));
      }
      add('rubber', tube(bp, 0.32, 10, false, 0.4));
    }
    // stern fender
    const sp = [];
    for (let i = 0; i <= 12; i++) { const z = -hullB(0) + 2 * hullB(0) * i / 12; sp.push(new THREE.Vector3(xOf(0) - 0.25, sheer(0) - 0.65, z)); }
    add('rubber', tube(sp, 0.3, 10));
  }
  // tyre fenders hung on chains
  for (const side of [1, -1]) for (const s of [0.2, 0.32, 0.44, 0.56]) {
    const x = xOf(s), b = hullB(s), y = sheer(s) - 0.9;
    add('rubber', T(new THREE.TorusGeometry(0.42, 0.19, 10, 22), x, y, side * (b + 0.22), 0, 0, 0));
    add('steel', T(cyl(0.018, 0.018, 1.1, 5), x, y + 0.9, side * (b + 0.12), side * 0.2, 0, 0));
  }

  // ---------- superstructure ----------
  const extr = (pts, h, y0, bevel = 0.06) => {
    const sh = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
    const g = new THREE.ExtrudeGeometry(sh, { depth: h - 2 * bevel, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 6 });
    g.rotateX(-Math.PI / 2); g.translate(0, y0 + bevel, 0);
    return g;
  };
  const roundPlan = (x0, x1, w, nose, ns = 10) => {
    const pts = [[x0, -w], [x1 - nose, -w]];
    for (let i = 1; i < ns; i++) { const a = -Math.PI / 2 + Math.PI * i / ns; pts.push([x1 - nose + Math.cos(a) * nose, Math.sin(a) * w]); }
    pts.push([x1 - nose, w], [x0, w]);
    return pts;
  };
  const MH0 = 1.3, MH1 = 4.0;
  const mainPlan = roundPlan(-5.6, 5.4, 3.35, 1.6);
  add('house', extr(mainPlan, MH1 - MH0, MH0, 0.08));
  // upper deck slab overhang
  add('house', extr(roundPlan(-5.75, 5.55, 3.5, 1.7), 0.14, MH1 - 0.02, 0.03));
  // main deckhouse windows (sides) + doors + portholes
  for (const side of [1, -1]) {
    for (const x of [-2.4, -0.9, 0.6, 2.1]) {
      add('glass', T(new RoundedBoxGeometry(0.95, 0.68, 0.06, 2, 0.08), x, 2.95, side * 3.36));
      add('house', T(new RoundedBoxGeometry(1.08, 0.8, 0.05, 2, 0.1), x, 2.95, side * 3.34));
    }
    add('house', T(new RoundedBoxGeometry(0.95, 2.0, 0.1, 2, 0.08), -4.3, 2.35, side * 3.37));
    add('steel', T(cyl(0.04, 0.04, 0.18, 8), -3.95, 2.3, side * 3.45, Math.PI / 2, 0, 0));
    add('orange', T(new THREE.TorusGeometry(0.36, 0.09, 10, 24), -1.6, 2.6, side * 3.47));
    add('white', T(new THREE.TorusGeometry(0.36, 0.092, 10, 24, Math.PI / 2), -1.6, 2.6, side * 3.47, 0, 0, 0.4));
    add('white', T(new THREE.TorusGeometry(0.36, 0.092, 10, 24, Math.PI / 2), -1.6, 2.6, side * 3.47, 0, 0, 0.4 + Math.PI));
  }
  // front windows of main house
  for (const z of [-1.2, 0, 1.2]) add('glass', T(new RoundedBoxGeometry(0.06, 0.6, 0.8, 2, 0.06), 5.38 - Math.abs(z) * 0.18, 3.0, z, 0, Math.atan2(z, 3) * 0.6, 0));
  // aft wall: door + winch
  add('house', T(new RoundedBoxGeometry(0.1, 2.0, 1.0, 2, 0.08), -5.66, 2.35, 0));

  // wheelhouse with outward-raked windows
  const WX = 3.0;
  const whPlan = [[-2.1, -2.95], [1.4, -2.95], [2.25, -2.2], [2.55, -0.95], [2.55, 0.95], [2.25, 2.2], [1.4, 2.95], [-2.1, 2.95]].map(([x, z]) => [x + WX, z]);
  const W0 = MH1 + 0.1, W1 = W0 + 0.85, W2 = W1 + 1.25, W3 = W2 + 0.22;
  const rake = (g, y0, y1, amt) => {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i); const t = clamp01((y - y0) / (y1 - y0));
      p.setX(i, WX + (p.getX(i) - WX) * (1 + amt * t)); p.setZ(i, p.getZ(i) * (1 + amt * t * 0.6));
    }
    g.computeVertexNormals(); return g;
  };
  add('house', extr(whPlan, W1 - W0, W0, 0.05));
  const whIn = whPlan.map(([x, z]) => [WX + (x - WX) * 0.985, z * 0.985]);
  add('glass', rake(extr(whIn, W2 - W1, W1, 0), W1, W2, 0.07));
  const whTop = whPlan.map(([x, z]) => [WX + (x - WX) * 1.07, z * 1.042]);
  add('house', extr(whTop, W3 - W2, W2, 0.03));
  // roof with visor overhang
  const roof = whPlan.map(([x, z]) => [WX + (x - WX) * 1.16, z * 1.08]);
  add('house', extr(roof, 0.16, W3, 0.04));
  // mullions
  for (let i = 0; i < whPlan.length; i++) {
    const [x, z] = whPlan[i];
    const g = new THREE.BoxGeometry(0.09, W2 - W1, 0.09); g.translate(x, (W1 + W2) / 2, z);
    add('house', rake(g, W1, W2, 0.07));
    const [x2, z2] = whPlan[(i + 1) % whPlan.length];
    if (Math.hypot(x2 - x, z2 - z) > 2.4) {
      const n = Math.floor(Math.hypot(x2 - x, z2 - z) / 1.2);
      for (let k = 1; k < n; k++) { const t = k / n; const gg = new THREE.BoxGeometry(0.06, W2 - W1, 0.06); gg.translate(x + (x2 - x) * t, (W1 + W2) / 2, z + (z2 - z) * t); add('house', rake(gg, W1, W2, 0.07)); }
    }
  }
  // warm interior glow card behind glass
  add('window', T(new THREE.PlaneGeometry(4.6, 0.7), WX + 0.4, W1 + 0.45, 0, 0, Math.PI / 2, 0));
  add('window', T(new THREE.PlaneGeometry(3.4, 0.5), WX - 0.6, W1 + 0.4, 2.4, 0, 0, 0));
  add('window', T(new THREE.PlaneGeometry(3.4, 0.5), WX - 0.6, W1 + 0.4, -2.4, 0, Math.PI, 0));
  add('house', T(new THREE.BoxGeometry(3.8, 0.9, 5.2), WX, W1 - 0.05, 0)); // console mass inside

  // yellow railings: upper deck aft part and around roof
  const rail = (pts, h, mat = 'yellow', postEvery = 1.1) => {
    const top = pts.map(p => new THREE.Vector3(p[0], p[1] + h, p[2]));
    const mid = pts.map(p => new THREE.Vector3(p[0], p[1] + h * 0.5, p[2]));
    add(mat, tube(top, 0.035, 6, false, 0.1));
    add(mat, tube(mid, 0.022, 6, false, 0.1));
    let acc = 0;
    for (let i = 0; i < pts.length; i++) {
      if (i > 0) acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]);
      if (i === 0 || i === pts.length - 1 || acc >= postEvery) { acc = 0; add(mat, T(cyl(0.028, 0.028, h, 6), pts[i][0], pts[i][1] + h / 2, pts[i][2])); }
    }
  };
  {
    const up = MH1 + 0.12;
    const path = [];
    const W = 3.42;
    path.push([WX - 2.1, up, W]);
    for (let x = WX - 2.1; x >= -5.6; x -= 0.6) path.push([x, up, W]);
    path.push([-5.66, up, W * 0.7], [-5.66, up, 0], [-5.66, up, -W * 0.7]);
    for (let x = -5.6; x <= WX - 2.1; x += 0.6) path.push([x, up, -W]);
    rail(path, 1.0);
    // front part of upper deck around wheelhouse nose
    const fp = [];
    for (let i = 0; i <= 16; i++) { const a = -Math.PI / 2 + Math.PI * i / 16; fp.push([4.0 + Math.cos(a) * 1.45, up, Math.sin(a) * 3.42]); }
    rail(fp, 1.0);
    // roof rail
    const rp = roof.map(([x, z]) => [WX + (x - WX) * 0.95, W3 + 0.16, z * 0.95]); rp.push(rp[0]);
    rail(rp, 0.55, 'yellow', 1.3);
    // grab rails on deckhouse sides
    for (const side of [1, -1]) add('yellow', tube([new THREE.Vector3(-5.2, 3.3, side * 3.47), new THREE.Vector3(4.0, 3.3, side * 3.47)], 0.03, 6));
    // ladder aft
    for (const z of [-0.35, 0.35]) add('yellow', T(cyl(0.03, 0.03, 2.7, 6), -5.95, 2.65, z));
    for (let k = 0; k < 8; k++) add('yellow', T(cyl(0.022, 0.022, 0.7, 6), -5.95, 1.6 + k * 0.32, 0, Math.PI / 2, 0, 0));
  }

  // mast & radar
  const MX = WX - 0.9, MY = W3 + 0.16;
  add('house', T(cyl(0.09, 0.14, 4.3, 12), MX, MY + 2.15, 0));
  add('house', T(cyl(0.05, 0.07, 2.9, 8), MX - 0.9, MY + 1.35, 0.55, 0.2, 0, -0.33));
  add('house', T(cyl(0.05, 0.07, 2.9, 8), MX - 0.9, MY + 1.35, -0.55, -0.2, 0, -0.33));
  add('house', T(new THREE.BoxGeometry(0.12, 0.12, 2.6), MX, MY + 3.3, 0));
  add('house', T(new THREE.BoxGeometry(0.1, 0.1, 1.6), MX, MY + 3.95, 0));
  add('house', T(new THREE.BoxGeometry(0.7, 0.3, 0.5), MX + 0.45, MY + 2.1, 0));
  for (const z of [-1.2, 1.2]) add('whiteLamp', T(new THREE.SphereGeometry(0.06, 8, 6), MX, MY + 3.42, z));
  add('whiteLamp', T(new THREE.SphereGeometry(0.07, 8, 6), MX, MY + 4.4, 0));
  add('house', T(cyl(0.012, 0.012, 2.2, 5), MX - 0.1, MY + 4.9, 0.6));
  add('house', T(cyl(0.012, 0.012, 1.7, 5), MX - 0.1, MY + 4.6, -0.7));
  add('white', T(cyl(0.18, 0.2, 0.35, 14), MX - 0.2, MY + 4.0, -0.75));
  // side lights on wheelhouse wings
  add('red', T(new THREE.BoxGeometry(0.12, 0.12, 0.05), WX + 0.6, W2 + 0.05, -3.12));
  add('green', T(new THREE.BoxGeometry(0.12, 0.12, 0.05), WX + 0.6, W2 + 0.05, 3.12));
  // searchlights on roof front
  for (const z of [-1.5, 1.5]) {
    add('steel', T(cyl(0.2, 0.2, 0.42, 16), WX + 2.0, MY + 0.95, z, 0, 0, Math.PI / 2));
    add('lamp', T(new THREE.CircleGeometry(0.17, 16), WX + 2.22, MY + 0.95, z, 0, Math.PI / 2, 0));
    add('steel', T(cyl(0.04, 0.05, 0.8, 8), WX + 2.0, MY + 0.4, z));
  }
  // exhaust stacks
  for (const z of [-2.35, 2.35]) {
    add('house', T(cyl(0.34, 0.38, 3.3, 18), 0.4, MH1 + 1.65, z));
    add('steel', T(cyl(0.36, 0.34, 0.22, 18), 0.4, MH1 + 3.4, z));
    add('rubber', T(cyl(0.25, 0.25, 0.05, 14), 0.4, MH1 + 3.52, z));
  }
  // life raft canisters on upper deck
  for (const z of [-2.6, 2.6]) {
    add('white', T(cyl(0.33, 0.33, 1.2, 16), -4.6, MH1 + 0.55, z, 0, 0, Math.PI / 2));
    add('steel', T(new THREE.BoxGeometry(1.3, 0.2, 0.7), -4.6, MH1 + 0.2, z));
  }
  // aft deck: towing winch, H-bitt, rope coil, towing pins, floodlight posts
  {
    const y = sheer(sOf(-7)) + 0.05;
    add('steel', T(cyl(0.45, 0.45, 2.2, 24), -6.6, y + 0.75, 0, Math.PI / 2, 0, 0));
    for (const z of [-1.15, 1.15]) add('house', T(cyl(0.78, 0.78, 0.08, 28), -6.6, y + 0.75, z, Math.PI / 2, 0, 0));
    for (const z of [-1.3, 1.3]) add('house', T(new THREE.BoxGeometry(1.4, 1.2, 0.12), -6.6, y + 0.6, z));
    for (let k = 0; k < 6; k++) add('rope', T(new THREE.TorusGeometry(0.5, 0.06, 6, 24), -6.6, y + 0.75, -0.9 + k * 0.36, 0, Math.PI / 2, 0));
    const yb = sheer(sOf(-9.5)) + 0.05;
    for (const z of [-0.95, 0.95]) add('house', T(cyl(0.2, 0.22, 1.0, 16), -9.5, yb + 0.5, z));
    add('house', T(cyl(0.12, 0.12, 2.4, 12), -9.5, yb + 0.72, 0, Math.PI / 2, 0, 0));
    // rope coil (Flemish coil)
    const yc = sheer(sOf(-10.8)) + 0.05;
    for (let k = 0; k < 5; k++) add('rope', T(new THREE.TorusGeometry(0.75 - k * 0.11, 0.07, 6, 30), -10.8, yc + 0.07 + (k % 2) * 0.05, 1.6, Math.PI / 2, 0, 0));
    for (let k = 0; k < 4; k++) add('rope', T(new THREE.TorusGeometry(0.62, 0.07, 6, 30), -10.8, yc + 0.18 + k * 0.12, -1.7, Math.PI / 2, 0, 0));
    for (const z of [-0.55, 0.55]) add('steel', T(cyl(0.08, 0.08, 0.9, 10), xOf(0) + 0.5, sheer(0) + 0.6, z));
    add('steel', T(cyl(0.22, 0.22, 2.2, 18), xOf(0) + 0.25, sheer(0) + BH(0) - 0.05, 0, Math.PI / 2, 0, 0));
  }
  // foredeck: windlass, bitts, hawse
  {
    const y = sheer(sOf(8.3)) + 0.05;
    add('house', T(new THREE.BoxGeometry(1.0, 0.6, 1.6), 8.3, y + 0.3, 0));
    for (const z of [-1.05, 1.05]) add('steel', T(cyl(0.32, 0.32, 0.4, 18), 8.3, y + 0.5, z, Math.PI / 2, 0, 0));
    for (const side of [1, -1]) for (const dx of [0, 0.7]) add('house', T(cyl(0.16, 0.18, 0.55, 14), 9.6 + dx, sheer(sOf(9.6)) + 0.3, side * 2.6));
    for (const side of [1, -1]) add('steel', T(new THREE.TorusGeometry(0.22, 0.06, 8, 16), 11.0, sheer(sOf(11)) - 0.9, side * (hullB(sOf(11)) + 0.02), 0, Math.PI / 2 * side * 0.6, 0));
  }


  // ---------- professional detailing ----------
  {
    // rubbing strakes (half-round steel bars) along the hull
    for (const side of [1, -1]) for (const yOff of [-0.95, -1.75]) {
      const pts = [];
      for (let i = 0; i <= 40; i++) { const s = 0.04 + i / 40 * 0.84; pts.push(new THREE.Vector3(xOf(s), sheer(s) + yOff, side * (hullB(s) + 0.03))); }
      add('hull', tube(pts, 0.065, 6, false, 0.3));
    }
    // bow push-knee pads (vertical rubber blocks) + anchor pocket & anchor
    for (const side of [1, -1]) {
      const s = 0.955, b = hullB(s);
      const ang = Math.atan2(hullB(0.97) - hullB(0.94), (0.03 * LEN));
      add('rubber', T(new RoundedBoxGeometry(0.5, sheer(s) + 0.6, 0.55, 3, 0.12), xOf(s) + 0.2, (sheer(s) - 0.6) / 2, side * (b + 0.2), 0, side * (Math.PI / 2 - Math.abs(ang)) * 0.5, 0));
      add('wire', T(new THREE.BoxGeometry(0.9, 0.7, 0.12), xOf(0.84), sheer(0.84) - 0.7, side * (hullB(0.84) + 0.02)));
      // anchor: shank + crown + flukes
      const ax = xOf(0.84), ay = sheer(0.84) - 0.95, az = side * (hullB(0.84) + 0.1);
      add('wire', T(new THREE.BoxGeometry(0.12, 0.9, 0.1), ax, ay, az));
      add('wire', T(new THREE.BoxGeometry(0.6, 0.16, 0.14), ax, ay - 0.45, az));
      for (const dx of [-0.3, 0.3]) add('wire', T(new THREE.ConeGeometry(0.12, 0.4, 4), ax + dx, ay - 0.3, az, 0, 0, Math.PI));
    }
    // hull portholes (forward accommodation)
    for (const side of [1, -1]) for (const s of [0.6, 0.66, 0.72]) {
      const b = hullB(s), y = sheer(s) - 0.85;
      const ry = side > 0 ? 0 : Math.PI;
      add('steel', T(new THREE.TorusGeometry(0.2, 0.035, 8, 20), xOf(s), y, side * (b + 0.01), 0, ry, 0));
      add('glass', T(new THREE.CircleGeometry(0.18, 18), xOf(s), y, side * (b + 0.005), 0, ry, 0));
    }
    // draft marks (generic white ticks) at bow and stern
    for (const side of [1, -1]) for (const s of [0.07, 0.9]) for (let k = 0; k < 5; k++) {
      const y = -1.2 + k * 0.4;
      add('white', T(new THREE.BoxGeometry(k % 2 ? 0.2 : 0.35, 0.05, 0.01), xOf(s), y, side * (hullB(s) + 0.005)));
    }
    // freeing-port flaps & inner bulwark stanchions
    for (const side of [1, -1]) {
      for (let x = -9.0; x < 3.4; x += 1.7) {
        const s = sOf(x + 0.6); if (s < 0.15 || s > 0.63) continue;
        add('wire', T(new THREE.BoxGeometry(0.66, 0.04, 0.06), x + 0.4 + 0.6 * 0 + 0.17, sheer(s) + 0.4, side * (hullB(s) + 0.03)));
      }
      for (let x = -11.8; x < 11; x += 1.25) {
        const s = sOf(x); const b = hullB(s) - TH; if (b < 0.6) continue;
        add('hull', T(new THREE.BoxGeometry(0.08, BH(s) * 0.8, 0.34), x, sheer(s) + BH(s) * 0.42, side * (b - 0.17)));
      }
    }
    // mushroom & gooseneck vents
    const mush = (x, y, z, r = 0.22) => { add('house', T(cyl(r * 0.5, r * 0.5, 0.7, 12), x, y + 0.35, z)); add('house', T(new THREE.SphereGeometry(r, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), x, y + 0.7, z)); add('house', T(cyl(r, r, 0.04, 16), x, y + 0.7, z)); };
    const goose = (x, y, z, rot) => { add('house', T(cyl(0.11, 0.11, 0.8, 12), x, y + 0.4, z)); add('house', T(new THREE.TorusGeometry(0.2, 0.11, 10, 16, Math.PI), x, y + 0.8, z + 0.2 * Math.sign(rot), 0, rot, 0)); };
    mush(9.3, sheer(sOf(9.3)), 1.2); mush(9.3, sheer(sOf(9.3)), -1.2); mush(-2.0, MH1 + 0.07, -2.7, 0.18); mush(-3.0, MH1 + 0.07, 2.7, 0.18);
    goose(10.4, sheer(sOf(10.4)), 0, Math.PI / 2); goose(-8.4, sheer(sOf(-8.4)), 2.6, 0); goose(-8.4, sheer(sOf(-8.4)), -2.6, Math.PI);
    // deck lockers & fire-hose box
    add('house', T(new RoundedBoxGeometry(1.4, 0.8, 0.7, 2, 0.06), -2.6, MH1 + 0.47, 2.7));
    add('house', T(new RoundedBoxGeometry(1.0, 0.6, 0.6, 2, 0.06), 7.4, sheer(sOf(7.4)) + 0.3, -2.9));
    add('fire', T(new RoundedBoxGeometry(0.55, 0.75, 0.25, 2, 0.04), 1.2, 2.4, 3.48));
    add('fire', T(new RoundedBoxGeometry(0.55, 0.75, 0.25, 2, 0.04), -4.8, 2.4, -3.48));
    // side ladder main deck → upper deck (starboard) with hand rails
    for (const dz of [-0.3, 0.3]) add('yellow', T(cyl(0.028, 0.028, 2.9, 6), 3.95, 2.75, 3.65 + dz, 0, 0, -0.18));
    for (let k = 0; k < 8; k++) add('yellow', T(cyl(0.02, 0.02, 0.6, 6), 3.95 + 0.06 * (k - 4), 1.6 + k * 0.33, 3.65, Math.PI / 2, 0, 0));
    // wheelhouse: window wipers, wing doors, hand rail around
    for (const z of [-0.6, 0.6]) add('wire', T(new THREE.BoxGeometry(0.03, 0.75, 0.03), WX + 2.62, W1 + 0.55, z, z * 0.4, 0, 0.12));
    for (const side of [1, -1]) {
      add('house', T(new RoundedBoxGeometry(0.85, 1.9, 0.08, 2, 0.05), WX - 1.2, W0 + 0.98, side * 2.99));
      add('glass', T(new THREE.PlaneGeometry(0.5, 0.55), WX - 1.2, W0 + 1.45, side * 3.04, 0, side > 0 ? 0 : Math.PI, 0));
      add('yellow', tube([new THREE.Vector3(WX - 2.0, W0 + 1.0, side * 3.05), new THREE.Vector3(WX + 1.3, W0 + 1.0, side * 3.05)], 0.025, 6));
    }
    // mast: radome, GPS mushrooms, horn, floodlights, halyards
    add('white', T(new THREE.SphereGeometry(0.42, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), MX - 0.1, MY + 3.38, -1.0));
    add('white', T(cyl(0.42, 0.42, 0.25, 20), MX - 0.1, MY + 3.25, -1.0));
    for (const [dx, dz] of [[-1.2, 1.6], [-1.6, -1.8], [0.9, 2.4]]) { add('white', T(cyl(0.06, 0.06, 0.4, 8), WX + dx, MY + 0.2, dz)); add('white', T(new THREE.SphereGeometry(0.1, 10, 6), WX + dx, MY + 0.42, dz)); }
    add('steel', T(new THREE.ConeGeometry(0.16, 0.5, 14, 1, true), MX + 0.3, MY + 2.9, 0.35, 0, 0, -Math.PI / 2));
    for (const z of [-0.5, 0.5]) { add('house', T(new THREE.BoxGeometry(0.22, 0.2, 0.3), MX - 0.25, MY + 2.6, z)); add('lamp', T(new THREE.PlaneGeometry(0.18, 0.15), MX - 0.37, MY + 2.6, z, 0, -Math.PI / 2, 0)); }
    for (const z of [-1.25, 1.25]) add('wire', tube([new THREE.Vector3(MX, MY + 3.3, z), new THREE.Vector3(MX - 2.6, MY + 0.2, z * 1.6)], 0.008, 4));
    add('wire', tube([new THREE.Vector3(MX, MY + 4.3, 0), new THREE.Vector3(MX + 2.4, MY + 0.2, 0)], 0.008, 4));
    // towing gear: wire on the winch drum, tow hook, wire led aft
    {
      const y = sheer(sOf(-7)) + 0.05;
      for (let k = 0; k < 14; k++) add('wire', T(new THREE.TorusGeometry(0.52, 0.045, 6, 28), -6.6, y + 0.75, -0.95 + k * 0.146));
      add('wire', tube([new THREE.Vector3(-6.6, y + 1.25, 0.2), new THREE.Vector3(-9.5, y + 0.95, 0.1), new THREE.Vector3(-12.6, sheer(0) + BH(0) + 0.15, 0)], 0.045, 6, false, 0.2));
      add('steel', T(new THREE.TorusGeometry(0.25, 0.07, 8, 16, Math.PI * 1.4), -8.2, y + 1.2, 0, 0, Math.PI / 2, 0.3));
      add('house', T(new THREE.BoxGeometry(0.3, 1.1, 0.3), -8.2, y + 0.55, 0));
      // side bitts
      for (const side of [1, -1]) for (const x of [-11.2, -4.5, 5.2]) for (const dx of [0, 0.6]) add('house', T(cyl(0.13, 0.15, 0.5, 12), x + dx, sheer(sOf(x)) + 0.27, side * (hullB(sOf(x)) - 0.55)));
    }
  }

  // green water layer on the deck (shown when seas come aboard)
  const deckWaterMat = new THREE.MeshPhysicalMaterial({ color: 0x0a1416, roughness: 0.03, metalness: 0, transparent: true, opacity: 0.0, clearcoat: 1, depthWrite: false });
  const deckWaterGeo = gridSurface(50, 10, (i, j) => { const s = 0.02 + i * 0.6; const t = j * 2 - 1; return [xOf(s), sheer(s) + 0.07, t * Math.max(hullB(s) - TH - 0.02, 0)]; }, () => new THREE.Vector3(0, 1, 0));
  const deckWater = new THREE.Mesh(deckWaterGeo, deckWaterMat);
  deckWater.renderOrder = 2;

  // ---------- assemble ----------
  const group = new THREE.Group();
  const meshes = {};
  for (const k in P) {
    if (!P[k].length) continue;
    const g = mergeGeometries(P[k], false);
    const mesh = new THREE.Mesh(g, M[k]);
    const lit = !(M[k] instanceof THREE.MeshBasicMaterial);
    mesh.castShadow = lit; mesh.receiveShadow = lit;
    group.add(mesh); meshes[k] = mesh;
  }

  // lights
  const lights = new THREE.Group();
  const flood = [];
  for (const z of [-1.5, 1.5]) {
    const sp = new THREE.SpotLight(0xffe2b8, 500, 160, 0.26, 0.6, 1.6);
    sp.position.set(WX + 2.3, MY + 0.95, z);
    sp.target.position.set(WX + 45, 1, z * 5);
    lights.add(sp, sp.target); flood.push(sp);
  }
  const aftFlood = new THREE.SpotLight(0xffd9a8, 260, 30, 0.9, 0.6, 1.5);
  aftFlood.position.set(-5.4, MH1 + 1.2, 0); aftFlood.target.position.set(-11, 0, 0);
  lights.add(aftFlood, aftFlood.target);
  const cabin = new THREE.PointLight(0xffa060, 6, 8, 2); cabin.position.set(WX, W1 + 0.6, 0); lights.add(cabin);
  group.add(lights);

  // radar scanners (separate, rotating)
  const radar = new THREE.Group();
  const rb = new THREE.Mesh(T(new THREE.BoxGeometry(0.22, 0.16, 2.3), 0, 0, 0), M.white);
  rb.castShadow = true;
  radar.add(rb); radar.position.set(MX + 0.45, MY + 2.42, 0);
  const radar2 = radar.clone(); radar2.position.set(MX, MY + 4.12, 0); radar2.scale.set(0.8, 0.8, 0.75);
  group.add(radar, radar2);
  for (const r of [radar, radar2]) r.add(new THREE.Mesh(T(cyl(0.08, 0.1, 0.18, 10), 0, -0.14, 0), M.house));

  const exhausts = [new THREE.Vector3(0.4, MH1 + 3.6, -2.35), new THREE.Vector3(0.4, MH1 + 3.6, 2.35)];
  const navLights = [new THREE.Vector3(MX, MY + 4.4, 0), new THREE.Vector3(WX + 0.6, W2 + 0.05, -3.12), new THREE.Vector3(WX + 0.6, W2 + 0.05, 3.12)];

  function update(t) {
    radar.rotation.y = t * 2.6;
    radar2.rotation.y = -t * 1.9 + 1;
  }
  group.add(deckWater);
  const api = {
    setDeckWater(v, t) { const k = Math.min(1, v * 0.5); deckWaterMat.opacity = k * 0.85; deckWater.visible = k > 0.02; deckWater.position.y = Math.min(0.25, v * 0.08); },
    group, meshes, materials: M, uniforms, update, lights, flood, aftFlood, exhausts, navLights,
    length: LEN, beam: BMAX * 2,
    bridge: new THREE.Vector3(WX + 3.4, W3 + 0.8, 0),
    setLights(on) { lights.visible = on; M.window.color.setRGB(1.0, 0.58, 0.26).multiplyScalar(on ? 2.2 : 0.05); M.lamp.color.setRGB(1, 0.92, 0.75).multiplyScalar(on ? 18 : 0.2); },
    hullB, sheer, xOf,
  };
  return api;
}
