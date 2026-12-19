// Lightning: fractal branching bolt rendered as camera-facing HDR ribbons, multi-stroke flicker,
// drives sky/fog flash uniforms and thunder.
import * as THREE from 'three';

function bolt(a, b, rough, depth, out, width) {
  const pts = [a];
  const segs = 28;
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  let p = a.clone();
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const q = a.clone().lerp(b, t);
    if (i < segs) q.add(new THREE.Vector3((Math.random() - 0.5), (Math.random() - 0.5) * 0.4, (Math.random() - 0.5)).multiplyScalar(len * rough * Math.sin(Math.PI * t) * 0.35 + len * rough * 0.06));
    pts.push(q);
  }
  // jitter refine
  const fine = [];
  for (let i = 0; i < pts.length - 1; i++) {
    fine.push(pts[i]);
    const m = pts[i].clone().lerp(pts[i + 1], 0.5);
    const l = pts[i].distanceTo(pts[i + 1]);
    m.add(new THREE.Vector3(Math.random() - 0.5, (Math.random() - 0.5) * 0.3, Math.random() - 0.5).multiplyScalar(l * 0.45));
    fine.push(m);
  }
  fine.push(pts[pts.length - 1]);
  for (let i = 0; i < fine.length - 1; i++) out.push([fine[i], fine[i + 1], width * (1 - 0.5 * i / fine.length)]);
  if (depth > 0) {
    const nb = 2 + Math.floor(Math.random() * 3);
    for (let k = 0; k < nb; k++) {
      const i = 2 + Math.floor(Math.random() * (fine.length * 0.6));
      const s = fine[i];
      const d = new THREE.Vector3(Math.random() - 0.5, -0.6 - Math.random() * 0.6, Math.random() - 0.5).normalize().multiplyScalar(len * (0.15 + Math.random() * 0.25));
      bolt(s, s.clone().add(d), rough * 1.2, depth - 1, out, width * 0.45);
    }
  }
}

export class Lightning {
  constructor(atmos, du, depthGLSL) {
    this.atmos = atmos;
    this.group = new THREE.Group();
    this.mat = new THREE.ShaderMaterial({
      uniforms: Object.assign({ uI: { value: 0 }, uFogDens: atmos.uniforms.uFogDens }, du), transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */`
        attribute vec3 aB; attribute float aSide; attribute float aW;
        varying float vS; varying float vD;
        void main(){
          vec4 a = modelViewMatrix * vec4(position, 1.0), b = modelViewMatrix * vec4(aB, 1.0);
          vec3 d = normalize(b.xyz - a.xyz);
          vec3 side = normalize(cross(d, normalize(-a.xyz)));
          a.xyz += side * aSide * aW;
          vS = aSide; vD = -a.z;
          gl_Position = projectionMatrix * a;
        }`,
      fragmentShader: depthGLSL + /* glsl */`
        uniform float uI; uniform float uFogDens; varying float vS; varying float vD;
        void main(){
          if (vD > sceneDist()) discard;
          float e = 1.0 - abs(vS);
          float fog = exp(-vD * uFogDens * 0.55);
          gl_FragColor = vec4(vec3(0.75, 0.82, 1.0) * uI * (pow(e, 3.0) * 60.0 + e * 4.0) * fog, 1.0);
        }`,
    });
    this.mesh = null;
    this.t = -1; this.strokes = []; this.pos = new THREE.Vector3();
    this.onStrike = null;
    this.auto = 0.0; this.nextAuto = 12;
  }

  strike(center, near = false) {
    const ang = Math.random() * Math.PI * 2;
    const d = near ? 70 + Math.random() * 120 : 450 + Math.random() * 900;
    const g = new THREE.Vector3(center.x + Math.cos(ang) * d, 0, center.z + Math.sin(ang) * d);
    const top = g.clone().add(new THREE.Vector3((Math.random() - 0.5) * 300, this.atmos.uniforms.uCloudH.value * 0.75, (Math.random() - 0.5) * 300));
    const segs = [];
    bolt(top, g, 0.22, 2, segs, near ? 1.2 : 2.6);
    const pos = [], bpos = [], side = [], w = [], idx = [];
    segs.forEach(([a, b, wd], i) => {
      for (const [p, s] of [[a, -1], [a, 1], [b, 1], [b, -1]]) { pos.push(p.x, p.y, p.z); side.push(s); w.push(wd); }
      for (let k = 0; k < 4; k++) bpos.push(...(k < 2 ? [b.x, b.y, b.z] : [b.x + (b.x - a.x), b.y + (b.y - a.y), b.z + (b.z - a.z)]));
      const o = i * 4; idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('aB', new THREE.Float32BufferAttribute(bpos, 3));
    geo.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
    geo.setAttribute('aW', new THREE.Float32BufferAttribute(w, 1));
    geo.setIndex(idx);
    if (this.mesh) { this.group.remove(this.mesh); this.mesh.geometry.dispose(); }
    this.mesh = new THREE.Mesh(geo, this.mat); this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
    this.pos.copy(g);
    this.atmos.uniforms.uFlashPos.value.set(g.x, top.y * 0.9, g.z);
    this.t = 0;
    const n = 2 + Math.floor(Math.random() * 3);
    this.strokes = [];
    let tt = 0;
    for (let i = 0; i < n; i++) { this.strokes.push([tt, 0.05 + Math.random() * 0.06, i === 0 ? 1 : 0.5 + Math.random() * 0.5]); tt += 0.07 + Math.random() * 0.12; }
    this.dur = tt + 0.25;
    this.near = near; this.dist = d;
    if (this.onStrike) this.onStrike(g, d, near);
  }

  update(dt, center) {
    if (this.auto > 0) {
      this.nextAuto -= dt * this.auto;
      if (this.nextAuto < 0) { this.strike(center, Math.random() < 0.15); this.nextAuto = 6 + Math.random() * 14; }
    }
    let I = 0;
    if (this.t >= 0) {
      this.t += dt;
      for (const [t0, len, amp] of this.strokes) {
        const x = this.t - t0;
        if (x > 0) I = Math.max(I, amp * Math.exp(-x / len) * (x < 0.012 ? x / 0.012 : 1));
      }
      if (this.t > this.dur) { this.t = -1; I = 0; }
    }
    this.mat.uniforms.uI.value = I;
    if (this.mesh) this.mesh.visible = I > 0.02;
    const dist = Math.max(this.dist || 800, 100);
    this.atmos.uniforms.uFlash.value = I * (this.near ? 2.5 : 1.2) * Math.min(1, 900 / dist);
    return I;
  }
}
