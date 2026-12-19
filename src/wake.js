// Wake: CPU particles (stern churn, Kelvin arms, hull wash, splash rings) splatted each frame into a
// boat-centred render target (R = foam, G = turbulence, B = height bump).
import * as THREE from 'three';

const MAX = 4096;
export class Wake {
  constructor(renderer, size = 240, res = 1024) {
    this.r = renderer; this.size = size; this.res = res;
    this.rt = new THREE.WebGLRenderTarget(res, res, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.rect = new THREE.Vector4(0, 0, size, size);
    this.n = 0;
    this.px = new Float32Array(MAX); this.pz = new Float32Array(MAX);
    this.vx = new Float32Array(MAX); this.vz = new Float32Array(MAX);
    this.age = new Float32Array(MAX); this.life = new Float32Array(MAX);
    this.r0 = new Float32Array(MAX); this.r1 = new Float32Array(MAX);
    this.foam = new Float32Array(MAX); this.turb = new Float32Array(MAX); this.bump = new Float32Array(MAX);
    this.seed = new Float32Array(MAX);
    this.ring = new Uint8Array(MAX);

    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.aP = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4); // x, z, radius, seed
    this.aV = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4); // foam, turb, bump, ring
    this.aP.setUsage(THREE.DynamicDrawUsage); this.aV.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aP', this.aP); g.setAttribute('aV', this.aV);
    g.instanceCount = 0;
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uRect: { value: this.rect }, uNoise: { value: null } },
      transparent: true, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      vertexShader: /* glsl */`
        uniform vec4 uRect; attribute vec4 aP; attribute vec4 aV;
        varying vec2 vQ; varying vec4 vV; varying vec2 vW;
        void main(){
          vQ = position.xy; vV = aV;
          vec2 w = aP.xy + position.xy * aP.z; vW = w + aP.w * 37.0;
          vec2 uv = (w - uRect.xy) / uRect.zw;
          gl_Position = vec4(uv * 2.0, 0.0, 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uNoise; varying vec2 vQ; varying vec4 vV; varying vec2 vW;
        void main(){
          float r = length(vQ);
          if (r > 1.0) discard;
          float m;
          if (vV.w > 0.5) { m = exp(-pow((r - 0.8) * 7.0, 2.0)); }
          else m = exp(-r * r * 3.0);
          float n = texture2D(uNoise, vW * 0.08).b * 0.6 + texture2D(uNoise, vW * 0.31).a * 0.4;
          float f = m * vV.x * smoothstep(0.2, 0.75, n + 0.2 * m);
          gl_FragColor = vec4(f, m * vV.y, (1.0 - smoothstep(0.0, 1.0, r)) * vV.z, 0.0);
        }`,
    });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.add(this.mesh);
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
    this.acc = { churn: 0, kelvin: 0, wash: 0 };
  }

  spawn(x, z, vx, vz, life, r0, r1, foam, turb, bump = 0, ring = 0) {
    if (this.n >= MAX) return;
    const i = this.n++;
    this.px[i] = x; this.pz[i] = z; this.vx[i] = vx; this.vz[i] = vz;
    this.age[i] = 0; this.life[i] = life; this.r0[i] = r0; this.r1[i] = r1;
    this.foam[i] = foam; this.turb[i] = turb; this.bump[i] = bump; this.seed[i] = Math.random() * 100; this.ring[i] = ring;
  }

  splashRing(x, z, strength = 1) {
    this.spawn(x, z, 0, 0, 9, 1.5 * strength, 26 * strength, 1.4, 1.0, 0, 1);
    this.spawn(x, z, 0, 0, 14, 2 * strength, 9 * strength, 2.0, 1.5, 0, 0);
  }

  update(dt, phys, noiseTex) {
    this.mat.uniforms.uNoise.value = noiseTex;
    const h = phys.heading, c = Math.cos(h), s = Math.sin(h);
    const L = (x, z) => [phys.pos.x + c * x - s * z, phys.pos.z + s * x + c * z];
    const u = Math.max(phys.u, 0), absU = Math.abs(phys.u);
    const thr = phys.engineOn ? Math.abs([-0.5, -0.25, 0, 0.25, 0.5, 0.75, 1][phys.level]) : 0;
    // stern churn (prop wash)
    this.acc.churn += dt * (6 + 26 * thr + 4 * absU);
    while (this.acc.churn > 1) {
      this.acc.churn -= 1;
      const z = (Math.random() - 0.5) * 3.5;
      const [x0, z0] = L(-13.2 - Math.random() * 1.5, z);
      const back = -(0.8 + thr * 2.5);
      this.spawn(x0, z0, c * back + (Math.random() - 0.5) * 0.6, s * back + (Math.random() - 0.5) * 0.6, 20 + Math.random() * 10, 1.2, 4 + absU * 0.55, 0.55 + thr * 0.35, 1.0 + thr, 0);
    }
    // Kelvin arms from bow shoulders
    if (u > 0.6) {
      this.acc.kelvin += dt * (4 + u * 2.5);
      while (this.acc.kelvin > 1) {
        this.acc.kelvin -= 1;
        for (const side of [-1, 1]) {
          const [x0, z0] = L(9.5 + Math.random(), side * 4.4);
          const out = u * 0.36;
          this.spawn(x0, z0, -s * side * out + c * u * 0.15, c * side * out + s * u * 0.15, 16, 0.9, 4.5, Math.min(1.2, u * 0.16), 0.35, 0.35 * Math.min(1, u / 5));
        }
      }
      // hull wash along the sides
      this.acc.wash += dt * u * 3;
      while (this.acc.wash > 1) {
        this.acc.wash -= 1;
        for (const side of [-1, 1]) {
          const x = -10 + Math.random() * 18;
          const [x0, z0] = L(x, side * (4.7 + Math.random() * 0.4));
          this.spawn(x0, z0, -s * side * 0.4, c * side * 0.4, 8, 0.6, 2.5, Math.min(1, u * 0.12), 0.6);
        }
      }
      // bow wave bump
      const [bx, bz] = L(12.6, 0);
      this.spawn(bx, bz, 0, 0, 0.25, 3.5, 3.5, 0.5 * Math.min(1, u / 4), 0.3, 0.12 * u * 0.2);
    }
    // integrate & compact
    let j = 0;
    for (let i = 0; i < this.n; i++) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) continue;
      const damp = Math.exp(-dt * 0.35);
      this.vx[i] *= damp; this.vz[i] *= damp;
      this.px[i] += this.vx[i] * dt; this.pz[i] += this.vz[i] * dt;
      if (j !== i) {
        for (const a of [this.px, this.pz, this.vx, this.vz, this.age, this.life, this.r0, this.r1, this.foam, this.turb, this.bump, this.seed, this.ring]) a[j] = a[i];
      }
      j++;
    }
    this.n = j;
    // write instances
    const P = this.aP.array, V = this.aV.array;
    for (let i = 0; i < this.n; i++) {
      const t = this.age[i] / this.life[i];
      const fadeIn = Math.min(1, this.age[i] * 4);
      const k = (1 - t) * (1 - t) * fadeIn;
      P[i * 4] = this.px[i]; P[i * 4 + 1] = this.pz[i];
      P[i * 4 + 2] = this.r0[i] + (this.r1[i] - this.r0[i]) * Math.sqrt(t); P[i * 4 + 3] = this.seed[i];
      V[i * 4] = this.foam[i] * k; V[i * 4 + 1] = this.turb[i] * k; V[i * 4 + 2] = this.bump[i] * (1 - t); V[i * 4 + 3] = this.ring[i];
    }
    this.aP.needsUpdate = true; this.aV.needsUpdate = true;
    this.geo.instanceCount = this.n;
    // follow boat, snapped to texel grid
    const texel = this.size / this.res;
    this.rect.set(Math.round(phys.pos.x / texel) * texel, Math.round(phys.pos.z / texel) * texel, this.size, this.size);
    // render: map uRect so that uv in [-0.5,0.5]
    const r = this.r, prev = r.getRenderTarget();
    r.setRenderTarget(this.rt);
    r.setClearColor(0x000000, 0); r.clear(true, false, false);
    r.render(this.scene, this.cam);
    r.setRenderTarget(prev);
  }
}
