// GPU FFT ocean (Tessendorf) — 3 cascades, JONSWAP + swell spectrum, Jacobian foam with persistence,
// async height probes for buoyancy. WebGL2, RawShaderMaterial GLSL3, MRT.
import * as THREE from 'three';

export const N = 256;
const LOG2N = 8;
const G = 9.81;

const VERT = /* glsl */`
in vec3 position;
void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }`;

function fsTri() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  return g;
}

function raw(frag, uniforms) {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VERT,
    fragmentShader: 'precision highp float;\nprecision highp int;\n' + frag,
    uniforms, depthTest: false, depthWrite: false,
  });
}

function mrt(type, filter, mips = false) {
  const rt = new THREE.WebGLRenderTarget(N, N, {
    count: 2, type, format: THREE.RGBAFormat, depthBuffer: false,
    minFilter: filter, magFilter: filter === THREE.NearestFilter ? THREE.NearestFilter : THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: mips,
  });
  for (const t of rt.textures) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = filter; t.magFilter = filter === THREE.NearestFilter ? THREE.NearestFilter : THREE.LinearFilter;
    t.generateMipmaps = mips;
    if (mips) t.anisotropy = 8;
  }
  return rt;
}

const SPECTRUM_FRAG = /* glsl */`
uniform sampler2D uH0; uniform float uL; uniform float uT;
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
vec2 cm(vec2 a, vec2 b){ return vec2(a.x*b.x - a.y*b.y, a.x*b.y + a.y*b.x); }
void main(){
  ivec2 id = ivec2(gl_FragCoord.xy);
  vec4 h0 = texelFetch(uH0, id, 0);
  vec2 n = vec2(id.x < ${N / 2} ? id.x : id.x - ${N}, id.y < ${N / 2} ? id.y : id.y - ${N});
  vec2 k = 6.28318530718 * n / uL;
  float kl = max(length(k), 1e-5);
  float w = sqrt(${G} * kl);
  float ph = w * uT;
  vec2 e = vec2(cos(ph), sin(ph));
  vec2 h = cm(h0.xy, e) + cm(h0.zw, vec2(e.x, -e.y));
  vec2 ih = vec2(-h.y, h.x);
  vec2 Dx = -(k.x / kl) * ih, Dz = -(k.y / kl) * ih;
  vec2 hx = k.x * ih, hz = k.y * ih;
  vec2 Dxx = (k.x * k.x / kl) * h, Dzz = (k.y * k.y / kl) * h, Dxz = (k.x * k.y / kl) * h;
  // pack two hermitian spectra into one complex signal: A + iB
  o0 = vec4(Dx + vec2(-Dz.y, Dz.x), h + vec2(-Dxz.y, Dxz.x));
  o1 = vec4(hx + vec2(-hz.y, hz.x), Dxx + vec2(-Dzz.y, Dzz.x));
}`;

const FFT_FRAG = /* glsl */`
uniform sampler2D uIn0; uniform sampler2D uIn1; uniform float uSub; uniform int uHoriz;
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
vec2 cm(vec2 a, vec2 b){ return vec2(a.x*b.x - a.y*b.y, a.x*b.y + a.y*b.x); }
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  float idx = float(uHoriz == 1 ? p.x : p.y);
  float hs = uSub * 0.5;
  int ev = int(floor(idx / uSub) * hs + mod(idx, hs));
  ivec2 pe = uHoriz == 1 ? ivec2(ev, p.y) : ivec2(p.x, ev);
  ivec2 po = uHoriz == 1 ? ivec2(ev + ${N / 2}, p.y) : ivec2(p.x, ev + ${N / 2});
  float a = 6.28318530718 * idx / uSub;
  vec2 w = vec2(cos(a), sin(a));
  vec4 e0 = texelFetch(uIn0, pe, 0), q0 = texelFetch(uIn0, po, 0);
  vec4 e1 = texelFetch(uIn1, pe, 0), q1 = texelFetch(uIn1, po, 0);
  o0 = vec4(e0.xy + cm(w, q0.xy), e0.zw + cm(w, q0.zw));
  o1 = vec4(e1.xy + cm(w, q1.xy), e1.zw + cm(w, q1.zw));
}`;

const ASSEMBLE_FRAG = /* glsl */`
uniform sampler2D uIn0; uniform sampler2D uIn1; uniform sampler2D uPrev;
uniform float uChop; uniform float uDt; uniform float uFoamBias; uniform float uFoamDecay; uniform float uFoamGain;
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 a = texelFetch(uIn0, p, 0), b = texelFetch(uIn1, p, 0);
  float Dx = a.x, Dz = a.y, h = a.z, Dxz = a.w;
  float hx = b.x, hz = b.y, Dxx = b.z, Dzz = b.w;
  float jxx = 1.0 + uChop * Dxx, jzz = 1.0 + uChop * Dzz, jxz = uChop * Dxz;
  float J = jxx * jzz - jxz * jxz;
  float prev = texelFetch(uPrev, p, 0).w;
  float f = max(prev * exp(-uFoamDecay * uDt), clamp((uFoamBias - J) * uFoamGain, 0.0, 1.0));
  o0 = vec4(uChop * Dx, h, uChop * Dz, f);
  o1 = vec4(hx, hz, uChop * Dxx, uChop * Dzz);
}`;

const PROBE_FRAG = /* glsl */`
uniform sampler2D uD0; uniform sampler2D uD1; uniform sampler2D uD2;
uniform vec3 uL; uniform vec2 uPts[32];
layout(location=0) out vec4 o0;
vec3 disp(vec2 x){
  return texture(uD0, x / uL.x).xyz + texture(uD1, x / uL.y).xyz + texture(uD2, x / uL.z).xyz;
}
void main(){
  int i = int(gl_FragCoord.x);
  vec2 target = uPts[i];
  vec2 x = target;
  for (int it = 0; it < 4; it++) { vec3 d = disp(x); x = target - d.xz; }
  vec3 d = disp(x);
  o0 = vec4(d.y, x + d.xz - target, 1.0);
}`;

// --- deterministic RNG ---
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function gauss(r) { let u = 0; while (u === 0) u = r(); const v = r(); return [Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v), Math.sqrt(-2 * Math.log(u)) * Math.sin(2 * Math.PI * v)]; }

function spreadNorm(s) { // ∫ |cos(θ/2)|^(2s) dθ over [-π, π]
  let sum = 0; const M = 2000;
  for (let i = 0; i < M; i++) { const th = -Math.PI + (i + 0.5) / M * 2 * Math.PI; sum += Math.pow(Math.abs(Math.cos(th / 2)), 2 * s); }
  return sum * 2 * Math.PI / M;
}

function jonswap(w, U, F, gamma) {
  const alpha = 0.076 * Math.pow(U * U / (F * G), 0.22);
  const wp = 22 * Math.pow(G * G / (U * F), 1 / 3);
  const sig = w <= wp ? 0.07 : 0.09;
  const r = Math.exp(-((w - wp) ** 2) / (2 * sig * sig * wp * wp));
  return alpha * G * G / Math.pow(w, 5) * Math.exp(-1.25 * Math.pow(wp / w, 4)) * Math.pow(gamma, r);
}

export class Ocean {
  constructor(renderer, params) {
    this.r = renderer;
    this.p = Object.assign({
      wind: 11.5, fetch: 120000, windDir: 0.35, gamma: 3.3, spread: 7,
      swell: 0.25, swellDir: 0.9, swellLen: 120, height: 0.72, chop: 1.15,
      foamBias: 0.78, foamGain: 1.6, foamDecay: 0.55, seed: 1337,
    }, params);
    this.L = [251, 47.3, 9.17];
    this.time = 0;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.mesh = new THREE.Mesh(fsTri()); this.mesh.frustumCulled = false; this.scene.add(this.mesh);

    this.h0 = this.L.map(() => {
      const t = new THREE.DataTexture(new Float32Array(N * N * 4), N, N, THREE.RGBAFormat, THREE.FloatType);
      t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t;
    });
    this.ping = mrt(THREE.FloatType, THREE.NearestFilter);
    this.pong = mrt(THREE.FloatType, THREE.NearestFilter);
    // assembled (filterable, mipmapped) – double buffered for foam persistence
    this.out = this.L.map(() => [mrt(THREE.HalfFloatType, THREE.LinearMipmapLinearFilter, true), mrt(THREE.HalfFloatType, THREE.LinearMipmapLinearFilter, true)]);
    this.cur = 0;

    this.mSpec = raw(SPECTRUM_FRAG, { uH0: { value: null }, uL: { value: 1 }, uT: { value: 0 } });
    this.mFFT = raw(FFT_FRAG, { uIn0: { value: null }, uIn1: { value: null }, uSub: { value: 2 }, uHoriz: { value: 1 } });
    this.mAsm = raw(ASSEMBLE_FRAG, {
      uIn0: { value: null }, uIn1: { value: null }, uPrev: { value: null }, uChop: { value: 1 }, uDt: { value: 0 },
      uFoamBias: { value: 0.8 }, uFoamDecay: { value: 0.5 }, uFoamGain: { value: 1.5 },
    });

    // probes
    this.probeCount = 32;
    this.probeRT = new THREE.WebGLRenderTarget(this.probeCount, 1, { type: THREE.FloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.probePts = Array.from({ length: 32 }, () => new THREE.Vector2());
    this.mProbe = raw(PROBE_FRAG, { uD0: { value: null }, uD1: { value: null }, uD2: { value: null }, uL: { value: new THREE.Vector3(...this.L) }, uPts: { value: this.probePts } });
    this.probeBuf = new Float32Array(this.probeCount * 4);
    this.probeResult = new Float32Array(this.probeCount * 4);
    this.probePrev = new Float32Array(this.probeCount * 4);
    this.probeTime = 0; this.probePrevTime = 0; this.probeSerial = 0;
    this.probePending = false;
    this.probeReady = false;

    // shared uniforms for materials
    this.uniforms = {
      uDisp0: { value: null }, uDisp1: { value: null }, uDisp2: { value: null },
      uDer0: { value: null }, uDer1: { value: null }, uDer2: { value: null },
      uL: { value: new THREE.Vector3(...this.L) },
    };
    this.buildSpectrum();
  }

  buildSpectrum() {
    const p = this.p, r = rng(p.seed);
    const swNorm = spreadNorm(12);
    const cache = new Map();
    const spreadNormC = sp => { const k = Math.round(sp * 20); if (!cache.has(k)) cache.set(k, spreadNorm(k / 20)); return cache.get(k); };
    // cascade band edges in k
    const kc = [0, 2 * Math.PI / this.L[1] * 6, 2 * Math.PI / this.L[2] * 6, 1e9];
    const swellK = 2 * Math.PI / p.swellLen, swellW = Math.sqrt(G * swellK);
    this.L.forEach((L, c) => {
      const dk = 2 * Math.PI / L;
      const tmp = new Float32Array(N * N * 2);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const nx = i < N / 2 ? i : i - N, nz = j < N / 2 ? j : j - N;
        const kx = nx * dk, kz = nz * dk, k = Math.hypot(kx, kz);
        const g = gauss(r);
        let amp = 0;
        if (k > 1e-6 && k >= kc[c] && k < kc[c + 1]) {
          const w = Math.sqrt(G * k), dwdk = G / (2 * w);
          const th = Math.atan2(kz, kx);
          // Mitsuyasu: spreading broadens away from the spectral peak
          const wp = 22 * Math.pow(G * G / (p.wind * p.fetch), 1 / 3);
          const sp = Math.max(1.2, p.spread * Math.pow(w / wp, w > wp ? -2.5 : 5));
          const d1 = Math.pow(Math.abs(Math.cos((th - p.windDir) / 2)), 2 * sp) / spreadNormC(sp);
          let S = jonswap(w, p.wind, p.fetch, p.gamma) * d1;
          // swell: narrow gaussian in ω around swell peak
          const ds = Math.pow(Math.abs(Math.cos((th - p.swellDir) / 2)), 24) / swNorm;
          S += p.swell * 0.35 * Math.exp(-((w - swellW) ** 2) / (2 * (0.06 * swellW) ** 2)) * ds;
          // damp tiny ripples a little (capillary cutoff) and very long waves on small cascades
          const damp = Math.exp(-k * k * 0.0004);
          amp = Math.sqrt(2 * S * dwdk / k * dk * dk) * damp * p.height;
        }
        tmp[(j * N + i) * 2] = g[0] * amp / Math.SQRT2;
        tmp[(j * N + i) * 2 + 1] = g[1] * amp / Math.SQRT2;
      }
      const d = this.h0[c].image.data;
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const mi = (N - i) % N, mj = (N - j) % N;
        const o = (j * N + i) * 4, m = (mj * N + mi) * 2;
        d[o] = tmp[(j * N + i) * 2]; d[o + 1] = tmp[(j * N + i) * 2 + 1];
        d[o + 2] = tmp[m]; d[o + 3] = -tmp[m + 1];
      }
      this.h0[c].needsUpdate = true;
    });
  }

  pass(mat, target) {
    this.mesh.material = mat;
    this.r.setRenderTarget(target);
    this.r.render(this.scene, this.cam);
  }

  update(dt) {
    this.time += dt;
    const r = this.r, prevRT = r.getRenderTarget();
    const ac = r.autoClear; r.autoClear = false;
    const nxt = 1 - this.cur;
    for (let c = 0; c < 3; c++) {
      this.mSpec.uniforms.uH0.value = this.h0[c];
      this.mSpec.uniforms.uL.value = this.L[c];
      this.mSpec.uniforms.uT.value = this.time;
      this.pass(this.mSpec, this.ping);
      let src = this.ping, dst = this.pong;
      for (let dir = 1; dir >= 0; dir--) {
        for (let s = 0; s < LOG2N; s++) {
          const u = this.mFFT.uniforms;
          u.uIn0.value = src.textures[0]; u.uIn1.value = src.textures[1];
          u.uSub.value = 2 << s; u.uHoriz.value = dir;
          this.pass(this.mFFT, dst);
          [src, dst] = [dst, src];
        }
      }
      const a = this.mAsm.uniforms;
      a.uIn0.value = src.textures[0]; a.uIn1.value = src.textures[1];
      a.uPrev.value = this.out[c][this.cur].textures[0];
      a.uChop.value = this.p.chop * [0.9, 0.55, 0.25][c]; a.uDt.value = dt;
      a.uFoamBias.value = this.p.foamBias; a.uFoamGain.value = this.p.foamGain * (c === 2 ? 0.5 : 1); a.uFoamDecay.value = this.p.foamDecay;
      this.pass(this.mAsm, this.out[c][nxt]);
    }
    this.cur = nxt;
    const u = this.uniforms;
    u.uDisp0.value = this.out[0][nxt].textures[0]; u.uDer0.value = this.out[0][nxt].textures[1];
    u.uDisp1.value = this.out[1][nxt].textures[0]; u.uDer1.value = this.out[1][nxt].textures[1];
    u.uDisp2.value = this.out[2][nxt].textures[0]; u.uDer2.value = this.out[2][nxt].textures[1];

    // probes (async readback, one frame latency)
    if (!this.probePending) {
      const m = this.mProbe.uniforms;
      m.uD0.value = u.uDisp0.value; m.uD1.value = u.uDisp1.value; m.uD2.value = u.uDisp2.value;
      this.pass(this.mProbe, this.probeRT);
      this.probePending = true;
      const tDispatch = this.time;
      r.readRenderTargetPixelsAsync(this.probeRT, 0, 0, this.probeCount, 1, this.probeBuf).then(() => {
        this.probePrev.set(this.probeResult); this.probePrevTime = this.probeTime; this.probeResult.set(this.probeBuf); this.probeTime = tDispatch; this.probeSerial++; this.probePending = false; this.probeReady = true;
      }).catch(() => { this.probePending = false; });
    }
    r.autoClear = ac;
    r.setRenderTarget(prevRT);
  }

  // CPU-side fallback / quick estimate of probe height (last readback)
  probeHeight(i) { return this.probeResult[i * 4]; }
}
