// Sea cliffs: two flat-topped landmasses forming a narrow passage ("Dar keçid") north of the open sea.
import * as THREE from 'three';

export const ZC = -2600;             // passage centre line (z)
export const XR = 1500;              // passage half-length
export const chanW = x => 88 + 26 * Math.sin(x / 230) + 14 * Math.sin(x / 97 + 1.3);

export function makeCliffs(noise, atmosU) {
  const fbm = (x, z, oct = 4) => { let s = 0, a = 0.5, f = 1 / 900; for (let i = 0; i < oct; i++) { s += a * noise.sample(x * f + i * 0.31, z * f + i * 0.17, i % 4); a *= 0.5; f *= 2.07; } return s; };
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

  function landDist(x, z) {
    const w = chanW(x);
    const edge = (fbm(x, z, 3) - 0.47) * 160;
    // north block
    const dn = Math.min(ZC - w - z + edge * 0.25, z - (ZC - 1350) + edge, 1750 - Math.abs(x) + edge);
    // south block (smaller, ends before the open sea)
    const ds = Math.min(z - (ZC + w) + edge * 0.25, (ZC + 640) - z + edge * 1.4, 1620 - Math.abs(x) + edge * 1.2);
    return Math.max(dn, ds);
  }
  function height(x, z) {
    const d = landDist(x, z);
    const plateau = 95 + 70 * fbm(x * 0.6 + 400, z * 0.6, 4) + 25 * Math.abs(fbm(x * 3, z * 3, 3) - 0.5);
    const cliff = ss(-2, 30 + 20 * fbm(x * 4, z * 4, 2), d);
    let h = plateau * cliff;
    // ledges / strata on the face
    h += Math.sin(h * 0.22 + fbm(x * 8, z * 8, 2) * 6) * 2.2 * cliff * (1 - cliff) * 4;
    h -= 25 * (1 - ss(-60, 0, d));
    return h;
  }

  // non-uniform grid: dense around passage walls
  const xs = []; for (let x = -1800; x <= 1800; x += 3) xs.push(x);
  const zs = [];
  for (let z = ZC - 1420; z < ZC - 180; z += 9) zs.push(z);
  for (let z = ZC - 180; z < ZC + 180; z += 1.6) zs.push(z);
  for (let z = ZC + 180; z <= ZC + 760; z += 7) zs.push(z);
  const NX = xs.length, NZ = zs.length;
  const pos = new Float32Array(NX * NZ * 3);
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
    const x = xs[i], z = zs[j];
    const h = height(x, z);
    // horizontal jitter on steep faces breaks the height-field look
    const jx = (noise.sample(x * 0.011, z * 0.013, 2) - 0.5) * 6, jz = (noise.sample(x * 0.013 + 0.5, z * 0.011, 3) - 0.5) * 6;
    const steep = h > -10 && h < 140 ? 1 : 0;
    const o = (j * NX + i) * 3;
    pos[o] = x + jx * steep; pos[o + 1] = h; pos[o + 2] = z + jz * steep;
  }
  const idx = new Uint32Array((NX - 1) * (NZ - 1) * 6);
  let k = 0;
  for (let j = 0; j < NZ - 1; j++) for (let i = 0; i < NX - 1; i++) {
    const a = j * NX + i, b = a + 1, c = a + NX, d = c + 1;
    if (pos[a * 3 + 1] < -20 && pos[b * 3 + 1] < -20 && pos[c * 3 + 1] < -20 && pos[d * 3 + 1] < -20) continue;
    idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(idx.slice(0, k), 1));
  g.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({ color: 0x2a2b2c, roughness: 0.92, metalness: 0 });
  const wet = { value: 1 };
  mat.onBeforeCompile = sh => {
    sh.uniforms.uNoise = atmosU.uNoise; sh.uniforms.uWet = wet;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec3 vWN;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvW = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      uniform sampler2D uNoise; uniform float uWet; varying vec3 vW; varying vec3 vWN;
      vec4 tri(vec3 p, vec3 n, float s){ vec3 w = pow(abs(n), vec3(4.0)); w /= (w.x + w.y + w.z);
        return texture(uNoise, p.yz * s) * w.x + texture(uNoise, p.xz * s) * w.y + texture(uNoise, p.xy * s) * w.z; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec3 nW = normalize(vWN);
      vec4 t1 = tri(vW, nW, 0.013), t2 = tri(vW, nW, 0.07), t3 = tri(vW, nW, 0.31);
      float strata = sin(vW.y * 0.9 + t1.r * 9.0) * 0.5 + 0.5;
      float v = t1.g * 0.45 + t2.b * 0.35 + t3.a * 0.2;
      vec3 rock = mix(vec3(0.045, 0.046, 0.047), vec3(0.12, 0.115, 0.105), v) * (0.8 + 0.35 * strata);
      float top = smoothstep(0.75, 0.9, nW.y);
      rock = mix(rock, vec3(0.05, 0.06, 0.045), top * 0.8);          // dark moss on top
      float wl = 1.0 - smoothstep(0.0, 6.0 + 4.0 * t2.r, vW.y);
      rock *= mix(1.0, 0.35, wl);                                       // wet dark band at the waterline
      float streak = texture(uNoise, vec2(vW.x * 0.02 + vW.z * 0.02, vW.y * 0.002)).a;
      rock *= 0.8 + 0.4 * streak;
      diffuseColor.rgb = rock;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      roughnessFactor = mix(0.95, 0.35, max(wl, uWet * 0.35 * smoothstep(0.55, 0.75, streak)));`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      { vec3 g = (tri(vW + vec3(0.6, 0.0, 0.0), nW, 0.31).rgb - tri(vW, nW, 0.31).rgb) * 2.0 + (tri(vW + vec3(0.0, 1.3, 0.0), nW, 0.07).rgb - tri(vW, nW, 0.07).rgb) * 1.2;
        normal = normalize(normal + (viewMatrix * vec4(g.x, g.y * 0.5, g.z, 0.0)).xyz * 0.9); }`);
  };
  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;

  // boulders for rockfall
  const rockGeo = (() => {
    const gg = new THREE.IcosahedronGeometry(1, 2);
    const p = gg.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(p, i);
      const n = 0.75 + 0.5 * noise.sample(v.x * 0.3 + 0.5, v.y * 0.3 + v.z * 0.21, 1);
      v.multiplyScalar(n); p.setXYZ(i, v.x, v.y * 0.85, v.z);
    }
    gg.computeVertexNormals(); return gg;
  })();

  return { mesh, height, landDist, rockGeo, material: mat, wet };
}
