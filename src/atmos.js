// Shared atmosphere: overcast cloud layer with sun breaks, cloud shadows, height fog with light shafts.
import * as THREE from 'three';

export function makeAtmos(noise) {
  const u = {
    uNoise: { value: noise.tex },
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.35, 0.42, -0.84).normalize() },
    uSunCol: { value: new THREE.Color(1.0, 0.95, 0.88).multiplyScalar(9.0) },
    uHorCol: { value: new THREE.Color(0.34, 0.38, 0.43) },
    uZenCol: { value: new THREE.Color(0.17, 0.21, 0.27) },
    uCloudCol: { value: new THREE.Color(0.22, 0.25, 0.30) },
    uCloudH: { value: 1400 },
    uCloudOff: { value: new THREE.Vector2() },
    uCover: { value: 0.72 },
    uShadowMin: { value: 0.07 },
    uFogDens: { value: 0.0011 },
    uFogFall: { value: 0.0045 },
    uFogCol: { value: new THREE.Color(0.25, 0.29, 0.34) },
    uShaft: { value: 1.0 },
    uFlash: { value: 0 },
    uFlashPos: { value: new THREE.Vector3(0, 600, -800) },
    uFlashCol: { value: new THREE.Color(0.75, 0.82, 1.0) },
    uAmbient: { value: 1.0 },
  };
  const wind = new THREE.Vector2(0.0000042, 0.0000017); // tile units / s
  const sunPlane = new THREE.Vector2();

  // CPU mirror of cloudBase (must match GLSL)
  function cloudBaseCPU(px, pz) {
    const qx = px / 9000 + u.uCloudOff.value.x, qz = pz / 9000 + u.uCloudOff.value.y;
    return 0.62 * noise.sample(qx, qz, 0) + 0.38 * noise.sample(qx * 2 + 0.31, qz * 2 + 0.17, 1);
  }
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  function cloudLitCPU(x, y, z) {
    const s = u.uSunDir.value;
    const k = (u.uCloudH.value - y) / Math.max(s.y, 0.05);
    const n = cloudBaseCPU(x + s.x * k, z + s.z * k);
    const c0 = 0.66 - u.uCover.value * 0.42;
    const d = ss(c0, c0 + 0.16, n);
    return u.uShadowMin.value + (1 - u.uShadowMin.value) * (1 - d);
  }
  function update(t) {
    u.uTime.value = t;
    u.uCloudOff.value.set(wind.x * t, wind.y * t);
  }
  return { uniforms: u, cloudLitCPU, update, sunPlane };
}

export const ATMOS_GLSL = /* glsl */`
uniform sampler2D uNoise;
uniform float uTime;
uniform vec3 uSunDir; uniform vec3 uSunCol;
uniform vec3 uHorCol; uniform vec3 uZenCol; uniform vec3 uCloudCol;
uniform float uCloudH; uniform vec2 uCloudOff; uniform float uCover; uniform float uShadowMin;
uniform float uFogDens; uniform float uFogFall; uniform vec3 uFogCol; uniform float uShaft;
uniform float uFlash; uniform vec3 uFlashPos; uniform vec3 uFlashCol; uniform float uAmbient;

float cloudBase(vec2 p){
  vec2 q = p / 9000.0 + uCloudOff;
  return 0.62 * texture(uNoise, q).r + 0.38 * texture(uNoise, q * 2.0 + vec2(0.31, 0.17)).g;
}
float coverEdge(){ return 0.66 - uCover * 0.42; }
float cloudFull(vec2 p){
  vec2 q = p / 9000.0 + uCloudOff;
  float n = cloudBase(p);
  vec2 w = vec2(texture(uNoise, q * 5.0 + 0.13).b, texture(uNoise, q * 5.0 + 0.71).a) - 0.5;
  n += 0.16 * (texture(uNoise, q * 9.0 + w * 0.08).b - 0.5);
  n += 0.08 * (texture(uNoise, q * 23.0 + w * 0.05 + uCloudOff * 3.0).a - 0.5);
  n += 0.04 * (texture(uNoise, q * 51.0 + uCloudOff * 7.0).r - 0.5);
  return n;
}
float cloudLit(vec3 x){
  float k = (uCloudH - x.y) / max(uSunDir.y, 0.05);
  float n = cloudBase(x.xz + uSunDir.xz * k);
  float c0 = coverEdge();
  float d = smoothstep(c0, c0 + 0.16, n);
  return uShadowMin + (1.0 - uShadowMin) * (1.0 - d);
}
float hgPhase(float mu, float g){ float g2 = g * g; return (1.0 - g2) / (12.566 * pow(1.0 + g2 - 2.0 * g * mu, 1.5)); }

vec3 skyRadiance(vec3 dir, vec3 ro){
  float mu = dot(dir, uSunDir);
  float y = dir.y;
  vec3 clear = mix(uHorCol * 1.25, uZenCol * 1.7, smoothstep(0.0, 0.6, max(y, 0.0)));
  clear += uSunCol * (0.02 * pow(max(mu, 0.0), 5.0) + 0.18 * pow(max(mu, 0.0), 60.0));
  vec3 col = uHorCol;
  float trans = 0.0;
  if (y > 0.002) {
    float t = (uCloudH - ro.y) / y;
    vec2 p = ro.xz + dir.xz * t;
    float n = cloudFull(p);
    float c0 = coverEdge();
    float d = smoothstep(c0 - 0.05, c0 + 0.22, n);
    float thick = smoothstep(c0, c0 + 0.45, n);
    vec2 sd = normalize(uSunDir.xz + 1e-4);
    float n2 = cloudFull(p + sd * 260.0);
    vec3 base = uCloudCol * (1.25 - 0.7 * thick);
    base *= 1.0 + 1.4 * clamp(n - n2, -0.25, 0.25);
    // forward-scattered sun through thinner cloud (silver lining / bright patches)
    float fw = pow(max(mu, 0.0), 6.0);
    base += uSunCol * (0.016 * fw * (1.0 - thick) + 0.004 * pow(max(mu, 0.0), 2.0) * (1.0 - thick * 0.7));
    // lightning illuminating cloud base
    float fd = length(p - uFlashPos.xz);
    base += uFlashCol * uFlash * (4.0 * exp(-fd / 700.0) + 0.6 * exp(-fd / 3000.0)) * (0.4 + thick);
    col = mix(clear, base, d);
    trans = 1.0 - d;
    float far = 1.0 - exp(-t * 0.00006);
    col = mix(col, uHorCol, far);
    trans *= 1.0 - far;
  }
  col += uSunCol * 40.0 * smoothstep(0.99955, 0.9998, mu) * pow(trans, 3.0);
  // horizon haze band
  col = mix(col, uHorCol * 1.05, exp(-max(y, 0.0) * 18.0) * 0.6);
  col += uFlashCol * uFlash * 0.25;
  return col * uAmbient;
}

// optical depth of exponential height fog along segment
float fogDepth(vec3 ro, vec3 rd, float dist){
  float b = uFogFall;
  float dy = rd.y * dist;
  float h0 = exp(-b * max(ro.y, -5.0));
  float f = abs(dy) < 1e-3 ? h0 : h0 * (1.0 - exp(-b * dy)) / (b * dy);
  return uFogDens * dist * f;
}
`;
