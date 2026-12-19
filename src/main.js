import * as THREE from 'three';
import { makeNoise } from './noise.js';
import { makeAtmos, ATMOS_GLSL } from './atmos.js';
import { Ocean } from './ocean/fft.js';
import { makeOceanSurface } from './ocean/surface.js';
import { Pipeline } from './post.js';
import { makeBoat } from './boat.js';
import { BoatPhysics, TELEGRAPH } from './physics.js';
import { Wake } from './wake.js';
import { makeRain, Sprites, depthUniforms, DEPTH_GLSL } from './particles.js';
import { Lightning } from './lightning.js';
import { makeCliffs, ZC, XR, chanW } from './cliffs.js';
import { Sound } from './audio.js';
import { buildUI } from './ui.js';

const Q = new URLSearchParams(location.search);
const TEST = Q.has('test');
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: TEST });
const S = { renderScale: Math.min(devicePixelRatio, 1.25), fov: 50, shake: 1, slowIdx: 0, rain: true, rainDens: 1, sunInt: 9, exposure: 1.0 };
renderer.setPixelRatio(S.renderScale);
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

// ---------- world ----------
const noise = makeNoise();
const atmos = makeAtmos(noise);
const AU = atmos.uniforms;
const ocean = new Ocean(renderer);
const wake = new Wake(renderer);
const surface = makeOceanSurface(ocean, atmos, { uWake: { value: wake.rt.texture }, uWakeRect: { value: wake.rect } });

const scene = new THREE.Scene();
scene.add(surface.mesh);
const camera = new THREE.PerspectiveCamera(S.fov, innerWidth / innerHeight, 0.2, 24000);

const pipe = new Pipeline(renderer, atmos);
const DU = depthUniforms(pipe, camera);
const particles = new THREE.Scene();

const boat = makeBoat({ uNoise: AU.uNoise });
boat.group.matrixAutoUpdate = false;
scene.add(boat.group);
const phys = new BoatPhysics(ocean);
phys.heading = -Math.PI / 2 + 0.25;
phys.apHeading = phys.heading;

const cliffs = makeCliffs(noise, AU);
scene.add(cliffs.mesh);

// sun + flash lights
const sun = new THREE.DirectionalLight(0xfff1e0, 9);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const sc = sun.shadow.camera; sc.left = -22; sc.right = 22; sc.top = 22; sc.bottom = -22; sc.near = 1; sc.far = 200;
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);
const flashLight = new THREE.DirectionalLight(0xc8d4ff, 0);
scene.add(flashLight, flashLight.target);

// environment (IBL) from the sky
const pmrem = new THREE.PMREMGenerator(renderer);
const envScene = new THREE.Scene();
const envU = Object.assign({}, AU, { uRo: { value: new THREE.Vector3(0, 15, 0) }, uSeaCol: { value: new THREE.Color(0.02, 0.028, 0.034) } });
envScene.add(new THREE.Mesh(new THREE.SphereGeometry(500, 64, 32), new THREE.ShaderMaterial({
  side: THREE.BackSide, uniforms: envU, depthWrite: false,
  vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: ATMOS_GLSL + `uniform vec3 uRo; uniform vec3 uSeaCol; varying vec3 vD;
    void main(){ vec3 d = normalize(vD); vec3 c = d.y > 0.0 ? skyRadiance(d, uRo) : mix(uHorCol * 0.55, uSeaCol, smoothstep(0.0, -0.3, d.y));
      gl_FragColor = vec4(c, 1.0); }`,
})));
let envRT = null, envDirty = true, envTimer = 0;
function rebuildEnv() {
  const prev = AU.uFlash.value; AU.uFlash.value = 0;
  const rt = pmrem.fromScene(envScene, 0.0, 0.1, 2000);
  AU.uFlash.value = prev;
  if (envRT) envRT.dispose();
  envRT = rt; scene.environment = rt.texture; envDirty = false;
}

// particles
const rain = makeRain(atmos, DU);
particles.add(rain.mesh);
const sprites = new Sprites(atmos, DU, 4000);
particles.add(sprites.mesh);
const lightning = new Lightning(atmos, DU, DEPTH_GLSL);
particles.add(lightning.group);
const sound = new Sound();
lightning.onStrike = (p, d, near) => {
  sound.thunder(d, p);
  if (near) { sprites.burst(p.x, 1, p.z, 90, 9, 16, 3.5, 4, 0.7); wake.splashRing(p.x, p.z, 1.3); }
};

// rocks (rockfall)
const rockMat = new THREE.MeshStandardMaterial({ color: 0x2c2b29, roughness: 0.9 });
const rocks = [];
function rockfall() {
  const inPassage = Math.abs(phys.pos.z - ZC) < 260 && Math.abs(phys.pos.x) < XR + 100;
  if (!inPassage) { ui.toast('Qaya uçqunu dar keçiddə olur — “Dar keçid” düyməsini bas'); return; }
  const side = Math.random() < 0.5 ? -1 : 1;
  const fwd = Math.cos(phys.heading) >= 0 ? 1 : -1;
  const x0 = phys.pos.x + fwd * (35 + Math.random() * 50);
  const zEdge = ZC + side * (chanW(x0) + 6);
  let top = 0; for (let k = 0; k < 6; k++) top = Math.max(top, cliffs.height(x0, zEdge + side * k * 6));
  const n = 5 + Math.floor(Math.random() * 5);
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(cliffs.rockGeo, rockMat);
    const s = 1.2 + Math.random() * 3.2; m.scale.setScalar(s);
    m.position.set(x0 + (Math.random() - 0.5) * 25, top + 4 + Math.random() * 20, zEdge + side * Math.random() * 10);
    m.castShadow = true;
    scene.add(m);
    rocks.push({ m, v: new THREE.Vector3((Math.random() - 0.5) * 3, Math.random() * 2, -side * (3 + Math.random() * 4)), w: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(3), s, delay: i * 0.18 + Math.random() * 0.3 });
  }
  for (let k = 0; k < 40; k++) sprites.emit(x0 + (Math.random() - 0.5) * 30, top + Math.random() * 8, zEdge, (Math.random() - 0.5) * 2, 1 + Math.random(), -side * Math.random() * 2, 8, 4, 22, 0.35, 1);
  sound.burst(0.9, 220, 3.5, 0.2);
}
function updateRocks(dt) {
  for (let i = rocks.length - 1; i >= 0; i--) {
    const r = rocks[i];
    if (r.delay > 0) { r.delay -= dt; continue; }
    r.v.y -= 9.81 * dt;
    r.m.position.addScaledVector(r.v, dt);
    r.m.rotation.x += r.w.x * dt; r.m.rotation.y += r.w.y * dt; r.m.rotation.z += r.w.z * dt;
    const p = r.m.position;
    const ground = cliffs.height(p.x, p.z);
    if (ground > 0.5 && p.y - r.s < ground) { p.y = ground + r.s; r.v.y = Math.abs(r.v.y) * 0.35; r.v.x *= 0.7; r.v.z *= 0.7; sprites.emit(p.x, p.y, p.z, 0, 1, 0, 4, 2, 9, 0.3, 1); }
    if (p.y < -0.5 && !r.splashed) {
      r.splashed = true;
      const k = r.s / 3;
      sprites.burst(p.x, 0.5, p.z, Math.floor(30 + 50 * k), 4 + 4 * k, 9 + 9 * k, 3.2, 2 + 1.5 * k, 0.75);
      wake.splashRing(p.x, p.z, 0.6 + k * 0.7);
      const d = camera.position.distanceTo(p);
      sound.splash(Math.min(1.5, (0.5 + k) * 120 / Math.max(d, 40)), p);
      r.v.multiplyScalar(0.2);
    }
    if (p.y < -15) { scene.remove(r.m); rocks.splice(i, 1); }
  }
}

// ---------- camera rig ----------
const C = {
  mode: 'chase', yaw: 0.35, pitch: 0.2, dist: 38, smoothPos: new THREE.Vector3(), smoothTgt: new THREE.Vector3(), init: false,
  look: { yaw: 0, pitch: 0 }, free: { pos: new THREE.Vector3(), yaw: 0, pitch: -0.1 },
  drift: { pos: new THREE.Vector3(), vel: new THREE.Vector3() },
  waterAtCam: 0, shakeT: 0,
};
const keys = new Set();
let dragging = false, lastX = 0, lastY = 0;
canvas.addEventListener('pointerdown', e => { dragging = true; lastX = e.clientX; lastY = e.clientY; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointerup', e => { dragging = false; canvas.releasePointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', e => {
  if (!dragging) return;
  const dx = (e.clientX - lastX) / innerHeight, dy = (e.clientY - lastY) / innerHeight; lastX = e.clientX; lastY = e.clientY;
  if (C.mode === 'chase' || C.mode === 'drift') { C.yaw -= dx * 3.2; C.pitch = THREE.MathUtils.clamp(C.pitch + dy * 2.4, -0.15, 1.45); }
  else if (C.mode === 'deck') { C.look.yaw -= dx * 2.5; C.look.pitch = THREE.MathUtils.clamp(C.look.pitch - dy * 2.2, -1.0, 1.0); }
  else { C.free.yaw -= dx * 2.5; C.free.pitch = THREE.MathUtils.clamp(C.free.pitch - dy * 2.2, -1.5, 1.5); }
});
canvas.addEventListener('wheel', e => { C.dist = THREE.MathUtils.clamp(C.dist * Math.exp(e.deltaY * 0.001), 12, 220); e.preventDefault(); }, { passive: false });

function setCam(m) {
  if (m === 'free') { C.free.pos.copy(camera.position); const d = camera.getWorldDirection(new THREE.Vector3()); C.free.yaw = Math.atan2(-d.x, -d.z); C.free.pitch = Math.asin(d.y); }
  if (m === 'drift') {
    const ang = phys.heading + (Math.random() < 0.5 ? 1 : -1) * (0.5 + Math.random() * 0.6);
    C.drift.pos.set(phys.pos.x + Math.cos(ang) * 70, 0, phys.pos.z + Math.sin(ang) * 70);
  }
  if (m === 'deck') { C.look.yaw = 0; C.look.pitch = -0.3; }
  C.mode = m;
}

const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3();
function updateCamera(dt, t) {
  const bp = phys.pos;
  C.shakeT += dt;
  const wobble = (a, f) => Math.sin(t * f) * a + Math.sin(t * f * 2.31 + 1.7) * a * 0.5;
  if (C.mode === 'chase') {
    const ang = phys.heading + Math.PI + C.yaw;
    const tgt = tmpV.set(bp.x, bp.y + 3.5, bp.z);
    const want = tmpV2.set(bp.x + Math.cos(ang) * Math.cos(C.pitch) * C.dist, bp.y * 0.4 + 2.0 + Math.sin(C.pitch) * C.dist, bp.z + Math.sin(ang) * Math.cos(C.pitch) * C.dist);
    if (!C.init) { C.smoothPos.copy(want); C.smoothTgt.copy(tgt); C.init = true; }
    const k = 1 - Math.exp(-dt * 2.5), kt = 1 - Math.exp(-dt * 6);
    C.smoothPos.lerp(want, k); C.smoothTgt.lerp(tgt, kt);
    camera.position.copy(C.smoothPos);
    camera.position.y = Math.max(camera.position.y, C.waterAtCam + 1.2);
    camera.position.y += wobble(0.12 * S.shake, 0.7);
    camera.up.set(0, 1, 0);
    camera.lookAt(C.smoothTgt);
  } else if (C.mode === 'deck') {
    const p = boat.bridge.clone().applyMatrix4(phys.matrix);
    camera.position.copy(p);
    const q = phys.quat.clone();
    const look = new THREE.Quaternion().setFromEuler(new THREE.Euler(C.look.pitch, -Math.PI / 2 + C.look.yaw, 0, 'YXZ'));
    camera.quaternion.copy(q).multiply(look);
  } else if (C.mode === 'drift') {
    const d = C.drift;
    d.pos.y = C.waterAtCam + 1.6;
    camera.position.copy(d.pos);
    camera.position.y += wobble(0.08 * S.shake, 1.1);
    const tgt = tmpV.set(bp.x, bp.y + 3, bp.z);
    camera.up.set(Math.sin(t * 0.6) * 0.04 * S.shake, 1, 0).normalize();
    camera.lookAt(tgt);
    // stay within sensible distance
    if (d.pos.distanceTo(bp) > 260) setCam('drift');
  } else {
    const f = C.free;
    const sp = (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 60 : 14) * dt;
    const fwd = new THREE.Vector3(-Math.sin(f.yaw) * Math.cos(f.pitch), Math.sin(f.pitch), -Math.cos(f.yaw) * Math.cos(f.pitch));
    const right = new THREE.Vector3(Math.cos(f.yaw), 0, -Math.sin(f.yaw));
    if (keys.has('KeyW')) f.pos.addScaledVector(fwd, sp);
    if (keys.has('KeyS')) f.pos.addScaledVector(fwd, -sp);
    if (keys.has('KeyA')) f.pos.addScaledVector(right, -sp);
    if (keys.has('KeyD')) f.pos.addScaledVector(right, sp);
    if (keys.has('KeyE')) f.pos.y += sp;
    if (keys.has('KeyQ')) f.pos.y -= sp;
    camera.position.copy(f.pos);
    camera.quaternion.setFromEuler(new THREE.Euler(f.pitch, f.yaw, 0, 'YXZ'));
  }
  camera.updateMatrixWorld();
}

// ---------- state / actions ----------
const SLOWS = [1, 0.5, 0.25, 0.1];
const st = { paused: false, stepOnce: false, slim: false, place: 'Açıq dəniz', grade: true };
let lightPreset = 0, waterPreset = 1, boatVariant = 0;

const LIGHTS = [
  { name: 'Fırtına', sun: 9, elev: 0.42, az: -1.18, cover: 0.72, amb: 1.0, hor: [0.34, 0.38, 0.43], zen: [0.17, 0.21, 0.27], cloud: [0.22, 0.25, 0.30], fog: [0.25, 0.29, 0.34], sunCol: [1, 0.95, 0.88], exp: 1.0 },
  { name: 'Axşam', sun: 7, elev: 0.12, az: -1.5, cover: 0.66, amb: 0.65, hor: [0.42, 0.33, 0.30], zen: [0.12, 0.14, 0.2], cloud: [0.2, 0.18, 0.2], fog: [0.27, 0.24, 0.25], sunCol: [1, 0.62, 0.36], exp: 1.15 },
  { name: 'Gecə', sun: 0.6, elev: 0.5, az: -0.9, cover: 0.8, amb: 0.07, hor: [0.30, 0.36, 0.46], zen: [0.1, 0.13, 0.2], cloud: [0.2, 0.24, 0.32], fog: [0.22, 0.27, 0.35], sunCol: [0.6, 0.7, 1.0], exp: 1.6 },
  { name: 'Boz səhər', sun: 4, elev: 0.6, az: -1.0, cover: 0.93, amb: 1.25, hor: [0.40, 0.43, 0.46], zen: [0.25, 0.28, 0.32], cloud: [0.28, 0.30, 0.33], fog: [0.31, 0.34, 0.37], sunCol: [1, 0.97, 0.94], exp: 0.95 },
];
const WATERS = [
  { name: 'Sakit', wind: 7, height: 0.72, chop: 0.9 },
  { name: 'Fırtınalı', wind: 11.5, height: 0.72, chop: 1.15 },
  { name: 'Sərt', wind: 16, height: 0.72, chop: 1.25 },
  { name: 'Tufan', wind: 21, height: 0.72, chop: 1.35 },
];
const BOATS = [
  { hull: 0x0b0c0e, house: 0x101214 },
  { hull: 0x0c1626, house: 0x9b9d9a },
  { hull: 0x3a0d0b, house: 0x111213 },
  { hull: 0x0f1d16, house: 0x8f8c80 },
];
function applyLight(i) {
  const L = LIGHTS[i];
  S.sunInt = L.sun;
  const el = L.elev, az = L.az;
  AU.uSunDir.value.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)).normalize();
  AU.uSunCol.value.setRGB(...L.sunCol).multiplyScalar(L.sun);
  AU.uCover.value = L.cover; AU.uAmbient.value = L.amb;
  AU.uHorCol.value.setRGB(...L.hor); AU.uZenCol.value.setRGB(...L.zen); AU.uCloudCol.value.setRGB(...L.cloud); AU.uFogCol.value.setRGB(...L.fog);
  pipe.uFinal.uExposure.value = L.exp; S.exposure = L.exp;
  boat.setLights(i === 1 || i === 2 || i === 0);
  envDirty = true;
}
function applyWater(i) { Object.assign(ocean.p, { wind: WATERS[i].wind, height: WATERS[i].height, chop: WATERS[i].chop }); ocean.buildSpectrum(); }
function applyBoat(i) { boat.materials.hull.color.setHex(BOATS[i].hull); boat.materials.house.color.setHex(BOATS[i].house); }

function go(where) {
  wake.n = 0;
  const sp = Math.max(phys.u, 3);
  if (where === 'sea') { phys.teleport(0, 0, -Math.PI / 2 + 0.25, sp); st.place = 'Açıq dəniz'; }
  if (where === 'narrows') { phys.teleport(-XR + 120, ZC, 0, sp); st.place = 'Dar keçid'; }
  if (where === 'end') { phys.teleport(XR - 160, ZC, 0, sp); st.place = 'Keçidin sonu'; }
  phys.apHeading = phys.heading; phys.rudder = 0;
  C.init = false; if (C.mode === 'drift') setCam('drift');
}

const actions = {
  toggleEngine: () => { phys.engineOn = !phys.engineOn; },
  backToBoat: () => { setCam('chase'); C.yaw = 0.35; C.pitch = 0.2; C.dist = 38; C.init = false; },
  setCam,
  go,
  lightning: near => lightning.strike(phys.pos, near),
  rockfall,
  toggleSound: () => { if (sound.on) sound.stop(); else { if (!sound.ready) ui.toast('Səslər yüklənir…', 1.5); sound.start(); } },
  togglePause: () => { st.paused = !st.paused; },
  step: () => { st.stepOnce = true; },
  cycleSlow: () => { S.slowIdx = (S.slowIdx + 1) % SLOWS.length; },
  toggleAutopilot: () => { phys.autopilot = !phys.autopilot; phys.apHeading = phys.heading; },
};

const R = (label, min, max, step, get, set) => ({ type: 'range', label, min, max, step, get, set });
let specTimer = null;
const respec = () => { clearTimeout(specTimer); specTimer = setTimeout(() => ocean.buildSpectrum(), 120); };
const panels = [
  { id: 'boat', label: 'Gəmi', swatch: 'linear-gradient(135deg,#1b1f24,#3c434c)', controls: [
    { type: 'select', label: 'Rəng', options: ['Qara', 'Göy/ağ', 'Qırmızı', 'Yaşıl'], get: () => boatVariant, set: i => { boatVariant = i; applyBoat(i); } },
    R('Maks. sürət (kn)', 4, 18, 0.5, () => phys.maxKn, v => phys.maxKn = v),
    R('Yaşlıq', 0, 1, 0.01, () => boat.uniforms.uWet.value, v => boat.uniforms.uWet.value = v),
    { type: 'toggle', label: 'Gəmi işıqları', get: () => boat.lights.visible, set: v => boat.setLights(v) },
    { type: 'toggle', label: 'Avtopilot', get: () => phys.autopilot, set: () => actions.toggleAutopilot() },
  ] },
  { id: 'water', label: 'Su', swatch: 'linear-gradient(135deg,#9aa7b0,#2b3a44)', controls: [
    { type: 'select', label: 'Dəniz', options: WATERS.map(w => w.name), get: () => waterPreset, set: i => { waterPreset = i; applyWater(i); } },
    R('Külək (m/s)', 4, 28, 0.5, () => ocean.p.wind, v => { ocean.p.wind = v; respec(); }),
    R('Dalğa hündürlüyü', 0.2, 2, 0.05, () => ocean.p.height, v => { ocean.p.height = v; respec(); }),
    R('Uzaq ləpə (swell)', 0, 2, 0.05, () => ocean.p.swell, v => { ocean.p.swell = v; respec(); }),
    R('Kəskinlik', 0, 2, 0.05, () => ocean.p.chop, v => ocean.p.chop = v),
    R('Köpük', 0, 2, 0.05, () => surface.uniforms.uFoamAmt.value, v => surface.uniforms.uFoamAmt.value = v),
    R('Parıltı', 0, 2, 0.05, () => surface.uniforms.uSpec.value, v => surface.uniforms.uSpec.value = v),
    R('Pürüzlülük', 0.02, 0.3, 0.005, () => surface.uniforms.uRough.value, v => surface.uniforms.uRough.value = v),
  ] },
  { id: 'under', label: 'Sualtı', swatch: 'linear-gradient(135deg,#0d3b40,#05161a)', controls: [
    { type: 'button', label: 'Suya dal', fn: () => { setCam('free'); C.free.pos.set(phys.pos.x - 22, -4, phys.pos.z + 6); C.free.yaw = -Math.PI / 2 - phys.heading + 0.3; C.free.pitch = 0.15; } },
    { type: 'button', label: 'Səthə çıx', fn: () => { C.free.pos.y = 6; } },
  ] },
  { id: 'light', label: 'İşıq', swatch: 'linear-gradient(135deg,#e8c48a,#4a3a2a)', controls: [
    { type: 'select', label: 'Vaxt', options: LIGHTS.map(l => l.name), get: () => lightPreset, set: i => { lightPreset = i; applyLight(i); } },
    R('Günəş hünd.', 0.03, 1.2, 0.01, () => Math.asin(AU.uSunDir.value.y), v => { const d = AU.uSunDir.value; const az = Math.atan2(d.z, d.x); d.set(Math.cos(v) * Math.cos(az), Math.sin(v), Math.cos(v) * Math.sin(az)); envDirty = true; }),
    R('Günəş istiq.', -3.14, 3.14, 0.01, () => Math.atan2(AU.uSunDir.value.z, AU.uSunDir.value.x), v => { const d = AU.uSunDir.value; const el = Math.asin(d.y); d.set(Math.cos(el) * Math.cos(v), Math.sin(el), Math.cos(el) * Math.sin(v)); envDirty = true; }),
    R('Günəş gücü', 0, 20, 0.1, () => S.sunInt, v => { S.sunInt = v; AU.uSunCol.value.setRGB(...LIGHTS[lightPreset].sunCol).multiplyScalar(v); envDirty = true; }),
    R('Ekspozisiya', 0.3, 3, 0.01, () => pipe.uFinal.uExposure.value, v => pipe.uFinal.uExposure.value = v),
  ] },
  { id: 'rock', label: 'Qaya', swatch: 'linear-gradient(135deg,#5b5a56,#1d1d1c)', controls: [
    { type: 'toggle', label: 'Qayalar görünür', get: () => cliffs.mesh.visible, set: v => cliffs.mesh.visible = v },
    R('Yaşlıq', 0, 1, 0.01, () => cliffs.wet.value, v => cliffs.wet.value = v),
    { type: 'button', label: 'Qaya uçqunu (G)', fn: rockfall },
  ] },
  { id: 'rain', label: 'Yağış', toggle: () => { S.rain = !S.rain; } },
  { id: 'weather', label: 'Hava', swatch: 'linear-gradient(135deg,#d7dde2,#6b7680)', controls: [
    R('Bulud örtüyü', 0.3, 1, 0.01, () => AU.uCover.value, v => { AU.uCover.value = v; envDirty = true; }),
    R('Yağış sıxlığı', 0, 1, 0.01, () => S.rainDens, v => S.rainDens = v),
    R('Avto ildırım', 0, 3, 0.05, () => lightning.auto, v => lightning.auto = v),
    R('Bulud hünd.', 600, 2500, 10, () => AU.uCloudH.value, v => { AU.uCloudH.value = v; envDirty = true; }),
    { type: 'button', label: 'İldırım çaxsın (T)', fn: () => lightning.strike(phys.pos, false) },
    { type: 'button', label: 'Yaxına zərbə (Shift T)', fn: () => lightning.strike(phys.pos, true) },
  ] },
  { id: 'fog', label: 'Duman', swatch: 'linear-gradient(135deg,#c9cfd4,#9aa3ab)', controls: [
    R('Sıxlıq', 0, 0.006, 0.0001, () => AU.uFogDens.value, v => AU.uFogDens.value = v),
    R('Hündürlük azalması', 0.0005, 0.02, 0.0005, () => AU.uFogFall.value, v => AU.uFogFall.value = v),
    R('İşıq sütunları', 0, 3, 0.05, () => AU.uShaft.value, v => AU.uShaft.value = v),
    R('Kölgə dərinliyi', 0, 1, 0.01, () => AU.uShadowMin.value, v => AU.uShadowMin.value = v),
  ] },
  { id: 'camera', label: 'Kamera', swatch: 'linear-gradient(135deg,#3a4048,#111418)', controls: [
    { type: 'select', label: 'Rejim', options: ['İzləmə', 'Körpü', 'Sürüklənmə', 'Sərbəst'], get: () => ['chase', 'deck', 'drift', 'free'].indexOf(C.mode), set: i => setCam(['chase', 'deck', 'drift', 'free'][i]) },
    R('FOV', 25, 90, 1, () => camera.fov, v => { camera.fov = v; camera.updateProjectionMatrix(); }),
    R('Məsafə', 12, 220, 1, () => C.dist, v => C.dist = v),
    R('Silkələnmə', 0, 3, 0.05, () => S.shake, v => S.shake = v),
    R('Render miqyası', 0.5, 2, 0.05, () => S.renderScale, v => { S.renderScale = v; renderer.setPixelRatio(v); onResize(); }),
  ] },
  { id: 'studio', label: 'Studiya', icon: 'studio', controls: [
    { type: 'toggle', label: 'Rəng korreksiyası (J)', get: () => pipe.uFinal.uGrade.value > 0.5, set: v => pipe.uFinal.uGrade.value = v ? 1 : 0 },
    R('Bloom', 0, 2, 0.01, () => pipe.bloom.strength, v => pipe.bloom.strength = v),
    R('Bloom həddi', 0.2, 3, 0.01, () => pipe.bloom.threshold, v => pipe.bloom.threshold = v),
    R('Dən', 0, 0.12, 0.001, () => pipe.uFinal.uGrain.value, v => pipe.uFinal.uGrain.value = v),
    R('Viqnet', 0, 0.8, 0.01, () => pipe.uFinal.uVignette.value, v => pipe.uFinal.uVignette.value = v),
    R('Xromatik', 0, 0.01, 0.0001, () => pipe.uFinal.uCA.value, v => pipe.uFinal.uCA.value = v),
    R('Doyma', 0, 1.6, 0.01, () => pipe.uFinal.uSat.value, v => pipe.uFinal.uSat.value = v),
    R('Kontrast', 0.7, 1.5, 0.01, () => pipe.uFinal.uContrast.value, v => pipe.uFinal.uContrast.value = v),
  ] },
];
const ui = buildUI({ actions, panels });

addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  keys.add(e.code);
  const free = C.mode === 'free';
  switch (e.code) {
    case 'KeyW': if (!free) phys.level = Math.min(TELEGRAPH.length - 1, phys.level + 1); break;
    case 'KeyS': if (!free) phys.level = Math.max(0, phys.level - 1); break;
    case 'KeyX': phys.level = 2; break;
    case 'KeyR': actions.toggleAutopilot(); break;
    case 'KeyC': setCam(['chase', 'deck', 'drift', 'free'][(['chase', 'deck', 'drift', 'free'].indexOf(C.mode) + 1) % 4]); break;
    case 'KeyF': setCam(free ? 'chase' : 'free'); break;
    case 'KeyB': boatVariant = (boatVariant + 1) % BOATS.length; applyBoat(boatVariant); ui.toast(`Gəmi: ${['Qara', 'Göy/ağ', 'Qırmızı', 'Yaşıl'][boatVariant]}`); break;
    case 'Space': actions.togglePause(); e.preventDefault(); break;
    case 'KeyT': lightning.strike(phys.pos, e.shiftKey); break;
    case 'KeyG': rockfall(); break;
    case 'KeyP': ui.openPanel('studio'); break;
    case 'KeyH': st.slim = !st.slim; break;
    case 'KeyJ': pipe.uFinal.uGrade.value = pipe.uFinal.uGrade.value > 0.5 ? 0 : 1; break;
    case 'KeyK': lightPreset = (lightPreset + 1) % LIGHTS.length; applyLight(lightPreset); ui.toast(`İşıq: ${LIGHTS[lightPreset].name}`); break;
    case 'KeyL': waterPreset = (waterPreset + 1) % WATERS.length; applyWater(waterPreset); ui.toast(`Dəniz: ${WATERS[waterPreset].name}`); break;
    case 'KeyO': shotRequested = true; break;
    case 'Equal': case 'NumpadAdd': C.dist = Math.max(12, C.dist * 0.88); break;
    case 'Minus': case 'NumpadSubtract': C.dist = Math.min(220, C.dist * 1.14); break;
  }
});
addEventListener('keyup', e => keys.delete(e.code));
let shotRequested = false;

// ---------- frame ----------
let time = 0, frame = 0;
const wind = new THREE.Vector3(3.5, 0, 1.5);
function helmInput() {
  if (phys.autopilot) return;
  const free = C.mode === 'free';
  let h = 0;
  if (!free && keys.has('KeyA')) h -= 1;
  if (!free && keys.has('KeyD')) h += 1;
  if (keys.has('ArrowLeft')) h -= 1;
  if (keys.has('ArrowRight')) h += 1;
  phys.helm = h;
  if (free) { if (keys.has('ArrowUp') && !keys._u) { phys.level = Math.min(6, phys.level + 1); } if (keys.has('ArrowDown') && !keys._d) phys.level = Math.max(0, phys.level - 1); keys._u = keys.has('ArrowUp'); keys._d = keys.has('ArrowDown'); }
}

const camProbe = phys.camProbe;
function update(realDt) {
  const simDt = st.paused ? (st.stepOnce ? 1 / 60 : 0) : realDt * SLOWS[S.slowIdx];
  st.stepOnce = false;
  time += simDt;
  atmos.update(time);
  helmInput();

  // probes: boat + camera
  phys.setProbes();
  ocean.probePts[camProbe].set(camera.position.x, camera.position.z);
  ocean.update(simDt);
  C.waterAtCam = ocean.probeHeight(camProbe);
  phys.step(simDt, time);
  // keep the boat out of the cliffs
  const land = cliffs.landDist(phys.pos.x + Math.cos(phys.heading) * 13, phys.pos.z + Math.sin(phys.heading) * 13);
  if (land > -6) { phys.u *= 0.9; phys.u = Math.min(phys.u, 0.5); phys.r += (land > 0 ? 0.02 : 0.005); }
  boat.group.matrix.copy(phys.matrix); boat.group.matrixWorldNeedsUpdate = true;
  surface.uniforms.uBoatInv.value.copy(phys.matrix).invert();
  boat.setDeckWater(phys.deckWater, time);
  boat.update(time);

  wake.update(simDt, phys, noise.tex);

  // spray at the bow
  const c = Math.cos(phys.heading), s = Math.sin(phys.heading);
  const W = (x, y, z) => tmpV.set(x, y, z).applyMatrix4(phys.matrix);
  if (simDt > 0) {
    // hull slamming: spray sheets thrown out from where the hull hits the water
    let slamK = 0;
    for (const im of phys.impacts) {
      const k = Math.min(4, im.k);
      if (k < 1.4) continue;
      slamK = Math.max(slamK, k * (im.s > 0.6 ? 1 : 0.6));
      const side = im.z === 0 ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(im.z);
      const off = im.z === 0 ? 4.6 : 1.9;
      const n = Math.floor(k * k * (im.s > 0.6 ? 7 : 3));
      for (let i = 0; i < n; i++) {
        const sd = Math.random() < 0.85 ? side : -side;
        const out = 2 + Math.random() * 3 * k;
        const fwdK = phys.u * (0.5 + Math.random() * 0.5);
        sprites.emit(im.p.x - s * sd * off, im.p.y + 0.3, im.p.z + c * sd * off, -s * sd * out + c * fwdK, 1.5 + Math.random() * 2.2 * k, c * sd * out + s * fwdK, 0.7 + Math.random() * 0.9, 0.12, 0.5 + Math.random() * 0.7 * k, 0.2);
      }
      wake.spawn(im.p.x - s * side * (off + 0.8), im.p.z + c * side * (off + 0.8), -s * side * 1.5, c * side * 1.5, 7, 1.5, 3 + k, Math.min(1, k * 0.3), 0.9);
    }
    if (slamK > 1.8 && phys.slamCooldown <= 0) { sound.slam(slamK, phys.pos); phys.slamCooldown = 0.3; }
    phys.slamCooldown = (phys.slamCooldown || 0) - simDt;
    // green water draining out of the freeing ports
    for (const d of phys.drain) {
      if (Math.random() > d.k * 0.8) continue;
      const out = d.out * (0.8 + Math.random());
      sprites.emit(d.p.x - s * out * 0.3, d.p.y, d.p.z + c * out * 0.3, -s * out, -0.5, c * out, 0.9, 0.12, 0.6, 0.25);
      if (Math.random() < 0.15) wake.spawn(d.p.x - s * d.out * 1.5, d.p.z + c * d.out * 1.5, 0, 0, 4, 0.6, 2, 0.6 * d.k, 0.5);
    }
    sound.deckWater(phys.deckWater);
    // waterline foam where the hull works up and down in the waves
    for (const col of phys.cols) {
      if (col.d <= 0 || Math.abs(col.z) < 0.1) continue;
      const rr = Math.abs(col.rel);
      if (Math.random() > rr * 0.25 * simDt * 60) continue;
      const sd = Math.sign(col.z);
      const B = boat.hullB(col.s);
      const p = phys.toWorld(col.x + (Math.random() - 0.5) * 2.5, 0, sd * (B + 0.5), tmpV2);
      wake.spawn(p.x, p.z, -s * sd * 0.6, c * sd * 0.6, 6 + Math.random() * 4, 0.6, 2.2 + rr, Math.min(1, 0.25 + rr * 0.35), 0.7);
    }
    if (phys.u > 2.5 && Math.random() < phys.u * 0.05 * simDt * 60) {
      const side = Math.random() < 0.5 ? -1 : 1;
      const p = W(11.8, 0.5, side * 1.5).clone();
      sprites.emit(p.x, p.y, p.z, -s * side * 2.5, 2 + Math.random() * 2, c * side * 2.5, 1.0, 0.3, 1.5, 0.35);
    }
    // exhaust smoke
    if (phys.engineOn && Math.random() < 0.5) for (const e of boat.exhausts) {
      const p = W(e.x, e.y, e.z).clone();
      sprites.emit(p.x, p.y, p.z, wind.x * 0.3, 2 + Math.random(), wind.z * 0.3, 4 + Math.random() * 3, 0.4, 2.5 + Math.random() * 1.5, 0.07, 1);
    }
  }
  sprites.update(simDt, wind);
  updateRocks(simDt);
  const flash = lightning.update(simDt, phys.pos);
  sprites.mat.uniforms.uLit.value = atmos.cloudLitCPU(phys.pos.x, 5, phys.pos.z);

  // lights
  const lit = atmos.cloudLitCPU(phys.pos.x, 5, phys.pos.z);
  sun.intensity = S.sunInt * lit;
  sun.color.copy(AU.uSunCol.value).multiplyScalar(1 / Math.max(S.sunInt, 1e-3));
  const sd = AU.uSunDir.value;
  sun.position.set(phys.pos.x + sd.x * 80, phys.pos.y + sd.y * 80, phys.pos.z + sd.z * 80);
  sun.target.position.copy(phys.pos); sun.target.updateMatrixWorld();
  const fp = AU.uFlashPos.value;
  flashLight.position.copy(fp); flashLight.target.position.copy(phys.pos); flashLight.target.updateMatrixWorld();
  flashLight.intensity = AU.uFlash.value * 6;
  scene.environmentIntensity = AU.uAmbient.value * (1 + AU.uFlash.value * 1.5);
  envTimer -= realDt;
  if (envDirty && envTimer <= 0) { rebuildEnv(); envTimer = 0.5; }

  updateCamera(realDt, performance.now() / 1000);
  surface.uniforms.uCamPos.value.copy(camera.position);
  rain.uniforms.uCamPos.value.copy(camera.position);
  rain.uniforms.uDens.value = S.rain ? S.rainDens : 0;
  surface.uniforms.uRain.value = S.rain ? S.rainDens : 0;
  pipe.uAtmos.uRainHaze.value = S.rain ? S.rainDens : 0;
  const under = camera.position.y < C.waterAtCam - 0.05;
  pipe.uAtmos.uUnder.value = under ? 1 : 0;
  rain.mesh.visible = !under;
  boat.uniforms.uWet.value = Math.max(boat.uniforms.uWet.value * 0.999, S.rain ? 0.6 : 0.2);

  const camRight = tmpV.set(1, 0, 0).applyQuaternion(camera.quaternion);
  sound.setListener({ pos: camera.position, right: { x: camRight.x, z: camRight.z }, boatDist: camera.position.distanceTo(phys.pos), under, height: camera.position.y - C.waterAtCam, mode: C.mode });
  const wb = phys.omega.clone().applyQuaternion(phys.quat.clone().invert());
  sound.update(realDt, { storm: Math.min(1, ocean.p.wind / 18), rain: S.rain ? S.rainDens : 0, speed: phys.u, engine: phys.engineOn, throttle: Math.abs(TELEGRAPH[phys.level]),
    boatPos: phys.pos, rollRate: wb.x, pitchRate: wb.z, deckWater: phys.deckWater });
  const telegraph = ['Tam geri', 'Yavaş geri', 'Stop', 'Yavaş irəli', 'Yarım irəli', 'İrəli', 'Tam irəli'][phys.level];
  ui.update(realDt, {
    kn: phys.speedKn, telegraph, place: st.place, slow: SLOWS[S.slowIdx] + '×', paused: st.paused, engine: phys.engineOn, sound: sound.on,
    autopilot: phys.autopilot, cam: C.mode, rain: S.rain, slim: st.slim,
  });
}

function render() {
  pipe.render(scene, camera, particles, frame++, time);
  if (shotRequested) {
    shotRequested = false;
    canvas.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `firtina-${Date.now()}.png`; a.click(); });
  }
}

function onResize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  const sz = renderer.getDrawingBufferSize(new THREE.Vector2());
  pipe.setSize(sz.x, sz.y);
}
addEventListener('resize', onResize);

applyLight(0);
rebuildEnv();
go('sea');
phys.u = 4;

let last = performance.now();
function loop(now) {
  const dt = Math.min((now - last) / 1000, 0.05); last = now;
  update(dt); render();
  requestAnimationFrame(loop);
}

window.STORM = {
  ready: true, sound, C, atmos, ocean, surface, pipe, camera, phys, boat, lightning, wake, sprites, cliffs, actions, S, st, ui,
  async step(n = 1, dt = 1 / 60) {
    for (let i = 0; i < n; i++) { update(dt); render(); if (i % 3 === 2) await new Promise(r => setTimeout(r, 0)); }
    return `t=${time.toFixed(2)} kn=${phys.speedKn.toFixed(1)} heave=${phys.heave.toFixed(2)} pitch=${phys.pitch.toFixed(3)} roll=${phys.roll.toFixed(3)} wake=${wake.n} spr=${sprites.n} cam=${camera.position.toArray().map(v => v.toFixed(1))}`;
  },
};
if (!TEST) requestAnimationFrame(loop);
