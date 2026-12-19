// Rain streaks (GPU, wrap-around volume) + CPU spray / smoke billboards. Both soft-depth-tested
// against the opaque scene depth so they draw after the atmosphere pass.
import * as THREE from 'three';

export const DEPTH_GLSL = /* glsl */`
uniform sampler2D tDepth; uniform vec2 uRes; uniform float uNear; uniform float uFar;
float linDepth(float z){ float n = z * 2.0 - 1.0; return 2.0 * uNear * uFar / (uFar + uNear - n * (uFar - uNear)); }
float sceneDist(){ return linDepth(texture2D(tDepth, gl_FragCoord.xy / uRes).r); }
`;

export function depthUniforms(pipe, camera) {
  return { tDepth: { value: pipe.depthTex }, uRes: { value: pipe.uFinal.uRes.value }, uNear: { value: camera.near }, uFar: { value: camera.far } };
}

export function makeRain(atmos, du) {
  const COUNT = 26000;
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const a = new Float32Array(COUNT * 4);
  for (let i = 0; i < COUNT; i++) { a[i * 4] = Math.random(); a[i * 4 + 1] = Math.random(); a[i * 4 + 2] = Math.random(); a[i * 4 + 3] = Math.random(); }
  g.setAttribute('aR', new THREE.InstancedBufferAttribute(a, 4));
  g.instanceCount = COUNT;
  const u = Object.assign({
    uCamPos: { value: new THREE.Vector3() }, uTime: atmos.uniforms.uTime, uBox: { value: new THREE.Vector3(60, 34, 60) },
    uWind: { value: new THREE.Vector3(3.5, 0, 1.5) }, uSpeed: { value: 10.5 }, uDens: { value: 1 }, uBright: { value: 1 },
    uFogCol: atmos.uniforms.uFogCol, uFlash: atmos.uniforms.uFlash, uFlashCol: atmos.uniforms.uFlashCol, uAmbient: atmos.uniforms.uAmbient,
    uDt: { value: 1 / 60 },
  }, du);
  const mat = new THREE.ShaderMaterial({
    uniforms: u, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      attribute vec4 aR; uniform vec3 uCamPos; uniform float uTime; uniform vec3 uBox; uniform vec3 uWind; uniform float uSpeed; uniform float uDens;
      varying float vA; varying vec2 vQ; varying float vD;
      void main(){
        if (aR.w > uDens) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        vec3 vel = vec3(uWind.x, -uSpeed * (0.85 + 0.3 * aR.w), uWind.z);
        vec3 p = aR.xyz * uBox + vel * uTime;
        p = mod(p - uCamPos + uBox * 0.5, uBox) - uBox * 0.5 + uCamPos;
        float len = length(vel) * 0.035;  // motion blur length (shutter)
        vec3 dir = normalize(vel);
        vec3 toCam = normalize(cameraPosition - p);
        vec3 side = normalize(cross(dir, toCam));
        float w = 0.009 + 0.004 * aR.x;
        vec3 wp = p + side * position.x * w + dir * (position.y - 0.5) * len;
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        vD = -mv.z;
        vA = smoothstep(0.3, 1.5, vD) * (1.0 - smoothstep(18.0, 30.0, vD));
        vQ = position.xy;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: DEPTH_GLSL + /* glsl */`
      uniform vec3 uFogCol; uniform float uFlash; uniform vec3 uFlashCol; uniform float uAmbient; uniform float uBright;
      varying float vA; varying vec2 vQ; varying float vD;
      void main(){
        if (vD > sceneDist()) discard;
        float e = 1.0 - abs(vQ.x) * 2.0;
        float t = sin(vQ.y * 3.14159);
        vec3 c = (uFogCol * uAmbient * 1.6 + uFlashCol * uFlash * 2.0) * uBright;
        gl_FragColor = vec4(c * e * t * vA * 0.32, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false;
  return { mesh, uniforms: u };
}

// generic billboards: spray (bright, lit) & smoke (dark, soft)
export class Sprites {
  constructor(atmos, du, max = 3000) {
    this.max = max; this.n = 0;
    this.p = new Float32Array(max * 3); this.v = new Float32Array(max * 3);
    this.age = new Float32Array(max); this.life = new Float32Array(max);
    this.s0 = new Float32Array(max); this.s1 = new Float32Array(max);
    this.kind = new Uint8Array(max); this.alpha = new Float32Array(max); this.rot = new Float32Array(max);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.aA = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.aB = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.aA.setUsage(THREE.DynamicDrawUsage); this.aB.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aA', this.aA); g.setAttribute('aB', this.aB);
    g.instanceCount = 0; this.geo = g;
    const u = Object.assign({
      uNoise: atmos.uniforms.uNoise, uSunDir: atmos.uniforms.uSunDir, uSunCol: atmos.uniforms.uSunCol,
      uFogCol: atmos.uniforms.uFogCol, uAmbient: atmos.uniforms.uAmbient, uFlash: atmos.uniforms.uFlash, uFlashCol: atmos.uniforms.uFlashCol,
      uFogDens: atmos.uniforms.uFogDens, uLit: { value: 0.3 },
    }, du);
    this.mat = new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: /* glsl */`
        attribute vec4 aA; attribute vec4 aB; // pos.xyz,size | alpha, kind, rot, seed
        varying vec2 vQ; varying vec4 vB; varying float vD;
        void main(){
          vec4 mv = viewMatrix * vec4(aA.xyz, 1.0);
          float c = cos(aB.z), s = sin(aB.z);
          vec2 q = mat2(c, -s, s, c) * position.xy;
          mv.xy += q * aA.w;
          vQ = position.xy; vB = aB; vD = -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: DEPTH_GLSL + /* glsl */`
        uniform sampler2D uNoise; uniform vec3 uSunCol; uniform vec3 uFogCol; uniform float uAmbient; uniform float uFlash; uniform vec3 uFlashCol; uniform float uFogDens; uniform float uLit;
        varying vec2 vQ; varying vec4 vB; varying float vD;
        void main(){
          float sd = sceneDist();
          float soft = clamp((sd - vD) / 1.5, 0.0, 1.0);
          if (soft <= 0.0) discard;
          float r = length(vQ);
          float n = texture2D(uNoise, vQ * 0.18 + vB.w).b * 0.65 + texture2D(uNoise, vQ * 0.45 + vB.w * 1.7).a * 0.35;
          float m = smoothstep(1.0, 0.15, r) * smoothstep(0.25, 0.75, n + 0.35 * (1.0 - r));
          if (vB.y < 0.5) { float sp = texture2D(uNoise, vQ * 0.9 + vB.w * 3.1).a; m *= 0.35 + 1.3 * smoothstep(0.45, 0.8, sp); }
          float a = m * vB.x * soft;
          vec3 amb = uFogCol * uAmbient + uFlashCol * uFlash;
          vec3 c;
          if (vB.y < 0.5) c = vec3(0.85, 0.9, 0.95) * (amb * 1.6 + uSunCol * uLit * 0.12);   // spray
          else c = vec3(0.30, 0.31, 0.32) * (amb * 1.2 + uSunCol * uLit * 0.04);             // smoke
          float fog = 1.0 - exp(-vD * uFogDens * 1.3);
          c = mix(c, uFogCol * uAmbient, fog);
          gl_FragColor = vec4(c * a, a);
        }`,
    });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false;
  }
  emit(x, y, z, vx, vy, vz, life, s0, s1, alpha, kind = 0) {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.p[i * 3] = x; this.p[i * 3 + 1] = y; this.p[i * 3 + 2] = z;
    this.v[i * 3] = vx; this.v[i * 3 + 1] = vy; this.v[i * 3 + 2] = vz;
    this.age[i] = 0; this.life[i] = life; this.s0[i] = s0; this.s1[i] = s1; this.alpha[i] = alpha; this.kind[i] = kind; this.rot[i] = Math.random() * 6.28;
  }
  burst(x, y, z, n, speed, up, life, size, alpha = 0.6) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random());
      this.emit(x + (Math.random() - 0.5) * size, y, z + (Math.random() - 0.5) * size,
        Math.cos(a) * r * speed, up * (0.5 + Math.random() * 0.8), Math.sin(a) * r * speed,
        life * (0.6 + Math.random() * 0.6), size * 0.4, size * (1.5 + Math.random()), alpha);
    }
  }
  update(dt, wind) {
    let j = 0;
    const P = this.aA.array, B = this.aB.array;
    for (let i = 0; i < this.n; i++) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) continue;
      const k = this.kind[i];
      if (k === 0) { this.v[i * 3 + 1] -= 9.81 * dt; const d = Math.exp(-dt * 0.9); this.v[i * 3] = this.v[i * 3] * d + wind.x * (1 - d); this.v[i * 3 + 2] = this.v[i * 3 + 2] * d + wind.z * (1 - d); }
      else { this.v[i * 3 + 1] += (0.9 - this.v[i * 3 + 1]) * dt * 0.5; this.v[i * 3] += (wind.x - this.v[i * 3]) * dt * 0.6; this.v[i * 3 + 2] += (wind.z - this.v[i * 3 + 2]) * dt * 0.6; }
      for (let c = 0; c < 3; c++) this.p[i * 3 + c] += this.v[i * 3 + c] * dt;
      if (j !== i) {
        for (let c = 0; c < 3; c++) { this.p[j * 3 + c] = this.p[i * 3 + c]; this.v[j * 3 + c] = this.v[i * 3 + c]; }
        this.age[j] = this.age[i]; this.life[j] = this.life[i]; this.s0[j] = this.s0[i]; this.s1[j] = this.s1[i];
        this.alpha[j] = this.alpha[i]; this.kind[j] = this.kind[i]; this.rot[j] = this.rot[i];
      }
      j++;
    }
    this.n = j;
    for (let i = 0; i < this.n; i++) {
      const t = this.age[i] / this.life[i];
      P[i * 4] = this.p[i * 3]; P[i * 4 + 1] = this.p[i * 3 + 1]; P[i * 4 + 2] = this.p[i * 3 + 2];
      P[i * 4 + 3] = this.s0[i] + (this.s1[i] - this.s0[i]) * Math.sqrt(t);
      B[i * 4] = this.alpha[i] * Math.min(1, this.age[i] * 8) * (1 - t) * (1 - t);
      B[i * 4 + 1] = this.kind[i]; B[i * 4 + 2] = this.rot[i] + this.age[i] * 0.3; B[i * 4 + 3] = this.rot[i] * 0.159;
    }
    this.aA.needsUpdate = true; this.aB.needsUpdate = true;
    this.geo.instanceCount = this.n;
  }
}
