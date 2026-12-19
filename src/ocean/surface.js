// Ocean surface: camera-centred polar grid displaced by FFT cascades, physically based shading.
import * as THREE from 'three';
import { ATMOS_GLSL } from '../atmos.js';

export function makeOceanSurface(ocean, atmos, extra) {
  const NR = 520, NA = 560;
  const R0 = 0.25, R1 = 14000;
  const pos = new Float32Array((NR + 1) * NA * 3 + 3);
  let o = 0;
  pos[o++] = 0; pos[o++] = 0; pos[o++] = 0; // centre vertex
  for (let i = 0; i <= NR; i++) {
    const r = R0 * Math.pow(R1 / R0, i / NR);
    for (let j = 0; j < NA; j++) {
      const a = (j / NA) * Math.PI * 2;
      pos[o++] = Math.cos(a) * r; pos[o++] = r; pos[o++] = Math.sin(a) * r; // y holds ring radius (for LOD)
    }
  }
  const idx = [];
  for (let j = 0; j < NA; j++) idx.push(0, 1 + (j + 1) % NA, 1 + j);
  for (let i = 0; i < NR; i++) for (let j = 0; j < NA; j++) {
    const a = 1 + i * NA + j, b = 1 + i * NA + (j + 1) % NA, c = 1 + (i + 1) * NA + (j + 1) % NA, d = 1 + (i + 1) * NA + j;
    idx.push(a, c, d, a, b, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);

  const u = Object.assign({}, atmos.uniforms, ocean.uniforms, extra, {
    uCamPos: { value: new THREE.Vector3() },
    uGridStep: { value: Math.log(R1 / R0) / NR },
    uDeep: { value: new THREE.Color(0.0045, 0.0105, 0.0135) },
    uSSS: { value: new THREE.Color(0.035, 0.085, 0.085) },
    uFoamAmt: { value: 1.0 },
    uRain: { value: 1.0 },
    uRough: { value: 0.07 },
    uSpec: { value: 1.0 },
    uBoatInv: { value: new THREE.Matrix4() },
  });

  const mat = new THREE.ShaderMaterial({
    uniforms: u, side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      uniform sampler2D uDisp0; uniform sampler2D uDisp1; uniform sampler2D uDisp2;
      uniform vec3 uL; uniform vec3 uCamPos; uniform float uGridStep;
      uniform sampler2D uWake; uniform vec4 uWakeRect;
      varying vec3 vWP; varying vec2 vXZ; varying float vH; varying float vFoam; varying float vRing;
      void main(){
        float ring = position.y;
        vec2 xz = position.xz + uCamPos.xz;
        float spacing = max(ring * uGridStep, 0.02);
        float lod0 = log2(max(spacing / (uL.x / 256.0), 1.0));
        float lod1 = log2(max(spacing / (uL.y / 256.0), 1.0));
        float lod2 = log2(max(spacing / (uL.z / 256.0), 1.0));
        vec4 d0 = textureLod(uDisp0, xz / uL.x, lod0);
        vec4 d1 = textureLod(uDisp1, xz / uL.y, lod1);
        vec4 d2 = textureLod(uDisp2, xz / uL.z, lod2);
        float f2 = 1.0 - smoothstep(25.0, 90.0, ring);
        vec3 d = d0.xyz + d1.xyz + d2.xyz * f2;
        // wake / bow wave bump
        vec2 wuv = (xz - uWakeRect.xy) / uWakeRect.zw + 0.5;
        if (all(greaterThan(wuv, vec2(0.0))) && all(lessThan(wuv, vec2(1.0)))) d.y += textureLod(uWake, wuv, 0.0).b;
        float fade = 1.0 - smoothstep(5000.0, 12000.0, ring);
        d *= fade;
        vec3 wp = vec3(xz.x, 0.0, xz.y) + d;
        vWP = wp; vXZ = xz; vH = d.y; vRing = ring;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: ATMOS_GLSL + /* glsl */`
      uniform sampler2D uDisp0; uniform sampler2D uDisp1; uniform sampler2D uDisp2;
      uniform sampler2D uDer0; uniform sampler2D uDer1; uniform sampler2D uDer2;
      uniform vec3 uL; uniform vec3 uCamPos;
      uniform vec3 uDeep; uniform vec3 uSSS; uniform float uFoamAmt; uniform float uRain; uniform float uRough; uniform float uSpec;
      uniform sampler2D uWake; uniform vec4 uWakeRect;
      varying vec3 vWP; varying vec2 vXZ; varying float vH; varying float vRing;
      uniform mat4 uBoatInv;
      float hullBg(float s){ if (s < 0.18) return 4.55 * (0.80 + 0.20 * sin(s / 0.18 * 1.5708)); if (s <= 0.55) return 4.55; float t = (s - 0.55) / 0.45; return 4.55 * sqrt(max(0.0, 1.0 - pow(t, 2.1))); }
      float sheerg(float s){ return 1.35 + 0.1 * s + 1.3 * pow(max(0.0, (s - 0.45) / 0.55), 2.0); }
      float keelg(float s){ if (s < 0.15) return -2.7 + 1.3 * pow((0.15 - s) / 0.15, 1.4); if (s < 0.6) return -2.7; return -2.7 + 3.25 * pow((s - 0.6) / 0.4, 1.8); }
      float hullW(float s, float y){ float B = hullBg(s), D = sheerg(s), K = keelg(s); float n = s < 0.5 ? 3.4 : 3.4 - 1.3 * (s - 0.5) / 0.5;
        if (y >= D) return B; if (y <= K) return -1.0; return B * pow(max(0.0, 1.0 - pow((D - y) / (D - K), n)), 1.0 / n); }

      float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      vec2 ripples(vec2 p, float t){
        vec2 g = vec2(0.0);
        for (int l = 0; l < 2; l++) {
          vec2 q = p * (3.0 + float(l) * 2.3);
          vec2 id = floor(q);
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
            vec2 c = id + vec2(x, y);
            float h = h21(c + float(l) * 13.1);
            vec2 ctr = c + 0.2 + 0.6 * vec2(h, h21(c + 7.7));
            float tt = fract(t * 1.4 + h * 9.0);
            vec2 dv = q - ctr; float r = length(dv);
            float w = (r - tt * 0.7) * 16.0;
            g += dv / max(r, 1e-3) * sin(w * 3.14159) * exp(-w * w * 0.5) * (1.0 - tt) * 0.5;
          }
        }
        return g;
      }
      float D_GGX(float NoH, float a){ float a2 = a * a; float d = NoH * NoH * (a2 - 1.0) + 1.0; return a2 / (3.14159 * d * d); }

      void main(){
        { vec3 lp = (uBoatInv * vec4(vWP, 1.0)).xyz; float s = (lp.x + 13.0) / 26.0;
          if (s > 0.0 && s < 1.0 && lp.y < sheerg(s) + 1.2 && abs(lp.z) < hullW(s, lp.y) - 0.08) discard; }
        vec3 Vv = uCamPos - vWP; float dist = length(Vv); vec3 V = Vv / dist;
        vec2 xz = vXZ;
        float f2 = 1.0 - smoothstep(60.0, 260.0, dist);
        float f1 = 1.0 - smoothstep(900.0, 3000.0, dist);
        vec4 a0 = texture(uDer0, xz / uL.x), a1 = texture(uDer1, xz / uL.y), a2 = texture(uDer2, xz / uL.z);
        vec4 der = a0 + a1 * f1 * 0.8 + a2 * f2 * 0.5;
        vec2 slope = der.xy / max(vec2(1.0) + der.zw, vec2(0.45));
        slope *= 1.0 / (1.0 + 0.35 * length(slope));
        float foam = texture(uDisp0, xz / uL.x).w * 0.9 + texture(uDisp1, xz / uL.y).w * 0.7 * f1 + texture(uDisp2, xz / uL.z).w * 0.25 * f2;

        // wake
        vec2 wuv = (xz - uWakeRect.xy) / uWakeRect.zw + 0.5;
        vec4 wk = vec4(0.0);
        if (all(greaterThan(wuv, vec2(0.0))) && all(lessThan(wuv, vec2(1.0)))) wk = texture(uWake, wuv);
        // turbulent wake: chaotic normals
        float wt = wk.g;
        slope += (vec2(texture(uNoise, xz * 0.21 + uTime * 0.05).r, texture(uNoise, xz * 0.23 - uTime * 0.04).g) - 0.5) * 2.2 * wt;

        vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
        float rr = (1.0 - smoothstep(6.0, 40.0, dist)) * uRain;
        if (rr > 0.001) { vec2 rg = ripples(xz, uTime); N = normalize(N + vec3(rg.x, 0.0, rg.y) * 0.5 * rr); }

        bool below = !gl_FrontFacing;
        if (below) N = -N;

        // pixel footprint → roughness (normal variance lost to filtering)
        float foot = length(fwidth(xz));
        float rough = clamp(uRough + foot * 0.06 + 0.13 * smoothstep(200.0, 4000.0, dist), 0.02, 0.6);

        float NoV = max(dot(N, V), 1e-3);
        vec3 L = uSunDir;
        float lit = cloudLit(vWP);

        if (below) {
          // seen from underwater: Snell's window
          float win = smoothstep(0.64, 0.7, NoV);
          vec3 Rt = refract(-V, N, 0.75);
          vec3 sky = skyRadiance(normalize(Rt + vec3(0.0, 0.08, 0.0)), vWP);
          vec3 inside = vec3(0.012, 0.05, 0.056) * uAmbient * 0.8;
          vec3 col = mix(inside, sky * 0.9 + uSunCol * lit * 0.02, win);
          gl_FragColor = vec4(col, 1.0);
          return;
        }

        vec3 R = reflect(-V, N);
        R.y = abs(R.y) + 0.002;
        float F = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);
        vec3 sky = mix(skyRadiance(normalize(R), vWP), uFogCol * uAmbient * 1.1, clamp(rough * 1.6, 0.0, 0.6));
        vec3 col;
        // body: deep colour lit by sky + subsurface through crests toward the sun
        float crest = clamp(vH * 0.35 + 0.35, 0.0, 1.0);
        float back = pow(max(dot(-V, L) * 0.5 + 0.5, 0.0), 3.0);
        vec3 amb = uFogCol * uAmbient;
        vec3 body = uDeep * amb * 2.2 + uSSS * (amb * 0.35 + uSunCol * lit * 0.05 * back) * crest * crest * (0.6 + 0.6 * max(dot(N, -V), 0.0) + 0.6 * N.y);
        col = mix(body, sky, F);

        // sun specular
        vec3 H = normalize(L + V);
        float NoL = max(dot(N, L), 0.0);
        float NoH = max(dot(N, H), 0.0);
        float a = rough * rough;
        float Dg = D_GGX(NoH, a);
        float k = a * 0.5;
        float Gv = NoV / (NoV * (1.0 - k) + k), Gl = NoL / (NoL * (1.0 - k) + k);
        float Fs = 0.02 + 0.98 * pow(1.0 - max(dot(H, V), 0.0), 5.0);
        vec3 spec = uSunCol * lit * Dg * Gv * Gl * Fs / max(4.0 * NoV, 1e-3) * uSpec;
        col += min(spec, vec3(60.0));

        // foam (whitecaps + wake)
        float fm = clamp(foam * uFoamAmt, 0.0, 1.0);
        float tex = texture(uNoise, xz * 0.37 + vec2(0.0, uTime * 0.01)).b * 0.6 + texture(uNoise, xz * 1.3).a * 0.4;
        fm = smoothstep(0.15, 0.85, fm * (0.55 + tex));
        float wf = clamp(wk.r, 0.0, 1.0);
        float wtex = texture(uNoise, xz * 0.13 + vec2(uTime * 0.01, 0.0)).g * 0.4 + texture(uNoise, xz * 0.61).b * 0.35 + texture(uNoise, xz * 2.3).a * 0.25;
        wf = smoothstep(0.5, 0.92, wf * (0.15 + wtex * 1.3)) * min(wk.r * 2.5, 1.0);
        fm = max(fm, wf);
        vec3 foamCol = vec3(0.78, 0.82, 0.86) * (amb * 0.9 + uSunCol * lit * max(dot(N, L), 0.0) * 0.12);
        col = mix(col, foamCol, fm * 0.82);

        // lightning reflection boost
        col += uFlashCol * uFlash * 0.15 * F;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  mat.extensions = { derivatives: true };
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return { mesh, uniforms: u };
}
