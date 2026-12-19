// Render pipeline: scene (MSAA + depth) → atmosphere/fog/shafts → particles → bloom → grade & tonemap.
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ATMOS_GLSL } from './atmos.js';

const QUAD_VS = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export class Pipeline {
  constructor(renderer, atmos) {
    this.r = renderer;
    this.scale = 1;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const W = size.x, H = size.y;
    this.depthTex = new THREE.DepthTexture(W, H, THREE.FloatType);
    this.rtMain = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4, depthTexture: this.depthTex, depthBuffer: true });
    this.rtB = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, depthBuffer: false });

    this.quadScene = new THREE.Scene();
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);

    this.uAtmos = Object.assign({}, atmos.uniforms, {
      tColor: { value: this.rtMain.texture }, tDepth: { value: this.depthTex },
      uInvProj: { value: new THREE.Matrix4() }, uInvView: { value: new THREE.Matrix4() },
      uCamPos: { value: new THREE.Vector3() }, uFrame: { value: 0 },
      uUnder: { value: 0 }, uUnderCol: { value: new THREE.Color(0.012, 0.05, 0.056) },
      uRainHaze: { value: 1 },
    });
    this.atmosMat = new THREE.ShaderMaterial({
      uniforms: this.uAtmos, vertexShader: QUAD_VS, depthTest: false, depthWrite: false,
      fragmentShader: ATMOS_GLSL + /* glsl */`
        uniform sampler2D tColor; uniform sampler2D tDepth;
        uniform mat4 uInvProj; uniform mat4 uInvView; uniform vec3 uCamPos; uniform float uFrame;
        uniform float uUnder; uniform vec3 uUnderCol; uniform float uRainHaze;
        varying vec2 vUv;
        float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
        void main(){
          float z = texture(tDepth, vUv).r;
          vec4 ndc = vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
          vec4 vp = uInvProj * ndc; vp /= vp.w;
          vec3 wp = (uInvView * vp).xyz;
          vec3 rd = normalize(wp - uCamPos);
          bool sky = z >= 0.99999;
          float dist = sky ? 12000.0 : length(wp - uCamPos);
          vec3 col = sky ? skyRadiance(rd, uCamPos) : texture(tColor, vUv).rgb;

          if (uUnder > 0.5) {
            float tr = exp(-dist * 0.035);
            float depthDark = exp(-max(-uCamPos.y, 0.0) * 0.05);
            vec3 uw = uUnderCol * uAmbient * depthDark * (0.35 + 1.6 * smoothstep(-0.6, 0.9, rd.y));
            // god rays from cloud breaks
            float ray = 0.0;
            for (int i = 0; i < 10; i++) { vec3 p = uCamPos + rd * (float(i) + ign(gl_FragCoord.xy)) * min(dist, 40.0) / 10.0;
              ray += texture(uNoise, p.xz * 0.06 + uTime * 0.01 + p.y * 0.02).b; }
            uw *= 0.75 + 0.5 * smoothstep(4.0, 7.0, ray);
            col = mix(uw, col, tr);
            gl_FragColor = vec4(col, 1.0);
            return;
          }

          float densBoost = 1.0 + 0.6 * uRainHaze;
          float tau = fogDepth(uCamPos, rd, dist) * densBoost;
          float T = exp(-tau);
          // light shafts: march cloud shadow through the fog volume
          float mu = dot(rd, uSunDir);
          float phase = mix(0.3, hgPhase(mu, 0.5) * 12.566, 0.6);
          float marchD = min(dist, 1600.0);
          const int STEPS = 18;
          float jit = ign(gl_FragCoord.xy + uFrame * 7.13);
          float acc = 0.0, wsum = 0.0;
          for (int i = 0; i < STEPS; i++) {
            float s = (float(i) + jit) / float(STEPS);
            s = s * s * marchD;
            vec3 p = uCamPos + rd * s;
            float w = exp(-uFogFall * max(p.y, 0.0)) * exp(-fogDepth(uCamPos, rd, s) * densBoost);
            acc += cloudLit(p) * w; wsum += w;
          }
          float shaftLit = acc / max(wsum, 1e-4);
          float farLit = 0.35;
          float litMix = mix(farLit, shaftLit, marchD / max(dist, 1.0));
          vec3 inscat = uFogCol * uAmbient + uSunCol * 0.011 * phase * mix(1.0, litMix * 2.2, uShaft);
          // lightning lights the fog
          vec3 toF = uFlashPos - uCamPos;
          float fmu = dot(rd, normalize(toF));
          inscat += uFlashCol * uFlash * (0.35 + 1.6 * pow(max(fmu, 0.0), 6.0));
          if (sky) {
            // sky already includes horizon haze; add only shafts/forward scatter near horizon
            float hz = exp(-max(rd.y, 0.0) * 8.0);
            col = mix(col, inscat, (1.0 - T) * 0.55 * hz);
          } else {
            col = col * T + inscat * (1.0 - T);
          }
          if (any(isnan(col)) || any(isinf(col))) col = vec3(0.0);
          gl_FragColor = vec4(min(col, vec3(200.0)), 1.0);
        }`,
    });

    this.bloom = new UnrealBloomPass(new THREE.Vector2(W, H), 0.32, 0.55, 1.1);

    this.uFinal = {
      tColor: { value: this.rtB.texture }, uExposure: { value: 1.0 }, uTime: { value: 0 },
      uVignette: { value: 0.32 }, uGrain: { value: 0.035 }, uCA: { value: 0.0016 }, uSat: { value: 0.78 },
      uContrast: { value: 1.06 }, uTint: { value: new THREE.Vector3(0.97, 1.0, 1.04) }, uGrade: { value: 1 },
      uFlashFx: { value: 0 }, uRes: { value: new THREE.Vector2(W, H) },
    };
    this.finalMat = new THREE.ShaderMaterial({
      uniforms: this.uFinal, vertexShader: QUAD_VS, depthTest: false, depthWrite: false,
      fragmentShader: /* glsl */`
        uniform sampler2D tColor; uniform float uExposure; uniform float uTime; uniform float uVignette; uniform float uGrain;
        uniform float uCA; uniform float uSat; uniform float uContrast; uniform vec3 uTint; uniform float uGrade; uniform float uFlashFx; uniform vec2 uRes;
        varying vec2 vUv;
        vec3 RRTAndODTFit(vec3 v){ vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
        vec3 aces(vec3 c){
          const mat3 I = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
          const mat3 O = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
          return clamp(O * RRTAndODTFit(I * c), 0.0, 1.0);
        }
        float hash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
        vec3 srgb(vec3 c){ return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
        void main(){
          vec2 d = vUv - 0.5;
          vec3 c;
          c.r = texture(tColor, vUv - d * uCA).r;
          c.g = texture(tColor, vUv).g;
          c.b = texture(tColor, vUv + d * uCA).b;
          c *= uExposure / 0.6;
          if (uGrade > 0.5) {
            float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
            c = mix(vec3(l), c, uSat);
            c *= uTint;
            // cool shadows, neutral highlights
            c += vec3(-0.004, 0.0, 0.006) * (1.0 - smoothstep(0.0, 0.2, l));
          }
          c = max(c, 0.0);
          c = aces(c);
          c = pow(c, vec3(uContrast));
          float v = smoothstep(0.85, 0.2, length(d * vec2(1.0, 0.85)));
          c *= mix(1.0 - uVignette, 1.0, v);
          c = srgb(c);
          float g = hash(gl_FragCoord.xy + fract(uTime * 13.7) * 371.0) - 0.5;
          c += g * uGrain;
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
  }

  setSize(W, H) {
    this.rtMain.setSize(W, H); this.rtB.setSize(W, H);
    this.depthTex.image.width = W; this.depthTex.image.height = H;
    this.bloom.setSize(W, H);
    this.uFinal.uRes.value.set(W, H);
  }

  render(scene, camera, particles, frame, t) {
    const r = this.r;
    camera.updateMatrixWorld();
    r.setRenderTarget(this.rtMain);
    r.setClearColor(0x000000, 1);
    r.clear(true, true, true);
    r.render(scene, camera);

    const u = this.uAtmos;
    u.uInvProj.value.copy(camera.projectionMatrixInverse);
    u.uInvView.value.copy(camera.matrixWorld);
    u.uCamPos.value.copy(camera.position);
    u.uFrame.value = frame;
    this.quad.material = this.atmosMat;
    r.setRenderTarget(this.rtB);
    r.render(this.quadScene, this.quadCam);

    if (particles) {
      const ac = r.autoClear; r.autoClear = false;
      r.setRenderTarget(this.rtB);
      r.render(particles, camera);
      r.autoClear = ac;
    }

    this.bloom.render(r, null, this.rtB, 0, false);

    this.uFinal.uTime.value = t;
    this.quad.material = this.finalMat;
    r.setRenderTarget(null);
    r.render(this.quadScene, this.quadCam);
  }
}
