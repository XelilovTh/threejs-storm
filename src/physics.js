// Rigid-body boat: 6-DOF dynamics with column buoyancy sampled from GPU wave probes, hydrodynamic
// damping/slamming per column, propeller thrust, rudder lift, hull drag, wind; green water on deck.
import * as THREE from 'three';
import { hullB, sheer, keel, nexp } from './boat.js';

const KN = 0.514444;
const RHO = 1025, G = 9.81;
export const TELEGRAPH = [-0.5, -0.25, 0, 0.25, 0.5, 0.75, 1.0];
const LEN = 26, X0 = -13;

function bottomAt(s, zAbs) {
  const B = hullB(s), D = sheer(s), K = keel(s), n = nexp(s);
  const t = Math.min(0.999, zAbs / Math.max(B, 1e-3));
  return D - (D - K) * Math.pow(Math.max(0, 1 - Math.pow(t, n)), 1 / n);
}

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _f = new THREE.Vector3(), _r = new THREE.Vector3(), _t = new THREE.Vector3();
const _m3 = new THREE.Matrix3(), _q = new THREE.Quaternion();

export class BoatPhysics {
  constructor(ocean) {
    this.ocean = ocean;
    // ---- columns (hull discretisation) ----
    this.cols = [];
    const NS = 9, lat = [-0.62, 0, 0.62];
    const ds = 0.96 / NS;
    for (let i = 0; i < NS; i++) {
      const s = 0.02 + ds * (i + 0.5);
      const B = hullB(s);
      for (const f of lat) {
        const z = f * B;
        const w = (2 * B) / lat.length;
        const A = w * ds * LEN * (s > 0.85 ? 0.85 : 1);
        const yb = bottomAt(s, Math.abs(z) + w * 0.25);
        this.cols.push({ x: X0 + s * LEN, z, A, yb, yt: sheer(s) + 0.9, deck: sheer(s), d: 0, dPrev: 0, rel: 0, side: Math.sign(z), s });
      }
    }
    // mass properties from design waterline displacement
    let V = 0, mx = 0, my = 0;
    for (const c of this.cols) { const d = Math.max(0, -c.yb); V += c.A * d; mx += c.A * d * c.x; my += c.A * d * (c.yb / 2); }
    this.mass = RHO * V;
    this.cg = new THREE.Vector3(mx / V, -0.15, 0);
    this.cb0 = my / V;
    const m = this.mass;
    this.I = new THREE.Vector3(m * (0.36 * 9.1) ** 2, m * (0.27 * LEN) ** 2, m * (0.27 * LEN) ** 2); // body: x=roll, y=yaw, z=pitch
    // ---- state ----
    this.pos = new THREE.Vector3();       // CG, world
    this.quat = new THREE.Quaternion();
    this.vel = new THREE.Vector3();
    this.omega = new THREE.Vector3();
    this.matrix = new THREE.Matrix4();    // mesh matrix (local origin = waterline amidships)
    this.rudder = 0; this.level = 4; this.maxKn = 12; this.engineOn = true; this.helm = 0;
    this.autopilot = false; this.apHeading = 0; this.apTimer = 0;
    this.impacts = [];   // {p: Vector3, k}
    this.deckWater = 0;  // m³ on deck
    this.drain = [];     // freeing-port outflow points this frame
    this.bowImpact = 0;
    this.camProbe = this.cols.length;
    this.probeSerialSeen = -1;
    this.wind = new THREE.Vector3(3.5, 0, 1.5);
    this.heading = 0;
  }

  // --- convenience accessors (yaw-only frame) ---
  get forward() { return _f.set(1, 0, 0).applyQuaternion(this.quat); }
  get heading() { const f = this.forward; return Math.atan2(f.z, f.x); }
  set heading(h) {
    this.quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -h);
    this.omega.set(0, 0, 0);
    const sp = this.vel ? this.vel.length() : 0;
    if (this.vel) this.vel.set(Math.cos(h) * sp, 0, Math.sin(h) * sp);
  }
  get u() { return this.vel.dot(this.forward); }
  set u(v) { const f = this.forward; const h = Math.atan2(f.z, f.x); this.vel.set(Math.cos(h) * v, this.vel.y, Math.sin(h) * v); }
  get r() { return -this.omega.y; }
  set r(v) { this.omega.y = -v; }
  get pitch() { return Math.asin(THREE.MathUtils.clamp(this.forward.y, -1, 1)); }
  get roll() { const s = _r.set(0, 0, 1).applyQuaternion(this.quat); return Math.asin(THREE.MathUtils.clamp(-s.y, -1, 1)); }
  get heave() { return this.pos.y - this.cg.y; }
  get speedKn() { return this.u / KN; }

  toWorld(lx, ly, lz, out) { return out.set(lx - this.cg.x, ly - this.cg.y, lz - this.cg.z).applyQuaternion(this.quat).add(this.pos); }

  setProbes() {
    for (let i = 0; i < this.cols.length; i++) {
      const c = this.cols[i];
      this.toWorld(c.x, 0, c.z, _v);
      this.ocean.probePts[i].set(_v.x, _v.z);
    }
  }

  teleport(x, z, heading, speed = 3) {
    this.pos.set(x, this.cg.y - 0.1, z);
    this.vel.set(0, 0, 0);
    this.heading = heading;
    this.u = speed;
    this.omega.set(0, 0, 0);
    this.deckWater = 0;
  }

  step(dt, time) {
    this.impacts.length = 0; this.drain.length = 0;
    if (dt <= 0) return this.compose();
    const o = this.ocean;
    // water heights + vertical velocity per column
    const fresh = o.probeSerial !== this.probeSerialSeen;
    this.probeSerialSeen = o.probeSerial;
    const dtp = Math.max(o.probeTime - o.probePrevTime, 1e-3);
    const age = Math.max(0, o.time - o.probeTime);
    for (let i = 0; i < this.cols.length; i++) {
      const c = this.cols[i];
      const h = o.probeResult[i * 4], hp = o.probePrev[i * 4];
      c.wv = o.probeSerial > 1 ? THREE.MathUtils.clamp((h - hp) / dtp, -6, 6) : 0;
      c.h = h + c.wv * Math.min(age, 0.1);
    }
    if (!o.probeReady) return this.compose();

    // ---- control ----
    if (this.autopilot) {
      this.apTimer -= dt;
      if (this.apTimer < 0) { this.apHeading += (Math.random() - 0.5) * 0.9; this.apTimer = 8 + Math.random() * 10; }
      const err = Math.atan2(Math.sin(this.apHeading - this.heading), Math.cos(this.apHeading - this.heading));
      this.helm = THREE.MathUtils.clamp(err * 2.0 - this.r * 4.0, -1, 1);
    }
    this.rudder += THREE.MathUtils.clamp(this.helm - this.rudder, -dt * 1.4, dt * 1.4);
    const throttle = this.engineOn ? TELEGRAPH[this.level] : 0;

    const SUB = Math.max(2, Math.ceil(dt / 0.006));
    const h = dt / SUB;
    const m = this.mass;
    let impactMax = 0;
    for (let k = 0; k < SUB; k++) {
      const F = new THREE.Vector3(0, -m * G, 0);
      const T = new THREE.Vector3();
      const addF = (f, p) => { F.add(f); T.add(_t.subVectors(p, this.pos).cross(f)); };
      let sub = 0, sx = 0, sz = 0, swx = 0, swz = 0, swN = 0;
      // --- buoyancy + vertical hydrodynamic damping per column ---
      for (const c of this.cols) {
        this.toWorld(c.x, c.yb, c.z, _v);                  // column bottom
        const top = this.toWorld(c.x, c.yt, c.z, _w).y;
        const hgt = Math.max(top - _v.y, 0.2);
        const wl = c.h + c.wv * (k * h);
        const d = THREE.MathUtils.clamp(wl - _v.y, 0, hgt);
        c.dPrev = c.d; c.d = d;
        if (d <= 0) { c.rel = 0; continue; }
        const P = this.toWorld(c.x, c.yb + d * 0.5, c.z, _r);
        // velocity of the point
        const vp = _t.subVectors(P, this.pos); const vpy = this.vel.y + (this.omega.z * vp.x - this.omega.x * vp.z);
        const vpx = this.vel.x + (this.omega.y * vp.z - this.omega.z * vp.y);
        const vpz = this.vel.z + (this.omega.x * vp.y - this.omega.y * vp.x);
        const rel = vpy - c.wv;
        c.rel = rel;
        const wet = Math.min(1, d / 1.2);
        let fy = RHO * G * c.A * d;
        // pressure drag (heave/pitch/roll damping): linear + quadratic, stronger on flat bottom
        fy += -c.A * (2200 * rel + 380 * rel * Math.abs(rel)) * (0.35 + 0.65 * wet) * 1.4;
        // slamming: impulsive extra when entering fast
        if (c.dPrev < 0.25 && rel < -1.2) { const slam = -c.A * 900 * rel * rel * 0.6; fy += -Math.sign(rel) * Math.abs(slam); impactMax = Math.max(impactMax, -rel); if (k === 0) this.impacts.push({ p: P.clone(), k: -rel, s: c.s, z: c.z }); }
        _f.set(0, fy, 0);
        addF(_f.clone(), P.clone());
        // horizontal: viscous drag of submerged column moving through water (gives sway/surge resistance with roll coupling)
        sub += c.A * d; sx += c.x * c.A * d;
        // wave slope push (surfing / drift): gradient from neighbour columns handled globally below
        swx += c.x; swz += c.z; swN++;
      }
      this.submerged = sub;
      // plane fit of water over columns for wave slope (body frame)
      let n = 0, mxh = 0, mzh = 0, mh = 0, mxx = 0, mzz = 0, mx_ = 0, mz_ = 0;
      for (const c of this.cols) { n++; mx_ += c.x; mz_ += c.z; mh += c.h; mxx += c.x * c.x; mzz += c.z * c.z; mxh += c.x * c.h; mzh += c.z * c.h; }
      const ax = (mxh - mx_ * mh / n) / (mxx - mx_ * mx_ / n), az = (mzh - mz_ * mh / n) / (mzz - mz_ * mz_ / n);
      const fwd = _w.set(1, 0, 0).applyQuaternion(this.quat).clone();
      fwd.y = 0; fwd.normalize();
      const side = new THREE.Vector3(-fwd.z, 0, fwd.x); // starboard
      const disp = RHO * G * sub;
      F.addScaledVector(fwd, -disp * ax * 0.15);
      F.addScaledVector(side, -disp * az * 0.15);

      // --- body-frame hydrodynamics ---
      const qi = this.quat.clone().invert();
      const vb = this.vel.clone().applyQuaternion(qi);     // x surge, y heave, z sway
      const wb = this.omega.clone().applyQuaternion(qi);   // x roll, y yaw, z pitch
      const immersion = THREE.MathUtils.clamp(sub / 180, 0, 1.3);
      const vmax = this.maxKn * KN;
      // propeller thrust (bollard pull scaled so top speed ≈ maxKn)
      const Xuu = 0.25 * m / (LEN);          // quadratic surge resistance
      const thrust = throttle * Xuu * vmax * vmax * (throttle < 0 ? 0.7 : 1) * Math.min(1, immersion + 0.2);
      const fx = thrust - Xuu * vb.x * Math.abs(vb.x) - 0.02 * m * vb.x / LEN * 4;
      const fz = -(0.9 * m / LEN) * vb.z * Math.abs(vb.z) * 6 - 0.25 * m * vb.z / LEN * 4;
      const fb = new THREE.Vector3(fx * immersion, 0, fz * immersion).applyQuaternion(this.quat);
      F.add(fb);
      // thrust line is low → bow lifts with power; rudder at stern gives yaw + heel
      const prop = this.toWorld(-11.5, -1.9, 0, new THREE.Vector3());
      const thrustW = new THREE.Vector3(thrust * immersion, 0, 0).applyQuaternion(this.quat);
      T.add(new THREE.Vector3().subVectors(prop, this.pos).cross(thrustW).multiplyScalar(0.6));
      const flow = vb.x + 2.2 * Math.abs(throttle) * vmax * 0.35; // prop wash over rudder
      const lift = 0.055 * m / LEN * flow * Math.abs(flow) * this.rudder * immersion;
      const rudderP = this.toWorld(-12.4, -1.6, 0, new THREE.Vector3());
      addF(new THREE.Vector3(0, 0, -lift).applyQuaternion(this.quat), rudderP);
      // rotational damping (yaw, roll bilge keels, pitch extra)
      const tb = new THREE.Vector3(
        -this.I.x * (0.55 * wb.x + 1.4 * wb.x * Math.abs(wb.x)) * immersion,
        -this.I.y * (0.55 * wb.y + 1.6 * wb.y * Math.abs(wb.y)) * immersion,
        -this.I.z * (0.25 * wb.z) * immersion,
      );
      T.add(tb.applyQuaternion(this.quat));
      // wind on superstructure (lateral push + heel)
      const wrel = this.wind.clone().sub(this.vel); wrel.y = 0;
      const wf = wrel.clone().multiplyScalar(wrel.length() * 1.225 * 0.9 * 95);
      addF(wf, this.toWorld(0, 4.5, 0, new THREE.Vector3()));

      // --- integrate ---
      this.vel.addScaledVector(F, h / m);
      // world inertia
      const R = new THREE.Matrix4().makeRotationFromQuaternion(this.quat);
      _m3.setFromMatrix4(R);
      const Lb = this.omega.clone().applyMatrix3(_m3.clone().transpose()); // body omega
      const Tb = T.clone().applyMatrix3(_m3.clone().transpose());
      const Iw = this.I;
      // Euler's equations in body frame
      const gyro = new THREE.Vector3(Lb.x * Iw.x, Lb.y * Iw.y, Lb.z * Iw.z).cross(Lb).negate();
      // note: ω × (Iω) with sign: dω = I⁻¹(τ − ω×Iω)
      const wxIw = Lb.clone().cross(new THREE.Vector3(Lb.x * Iw.x, Lb.y * Iw.y, Lb.z * Iw.z));
      Lb.x += (Tb.x - wxIw.x) / Iw.x * h; Lb.y += (Tb.y - wxIw.y) / Iw.y * h; Lb.z += (Tb.z - wxIw.z) / Iw.z * h;
      void gyro;
      this.omega.copy(Lb.applyMatrix3(_m3));
      this.pos.addScaledVector(this.vel, h);
      const wq = new THREE.Quaternion(this.omega.x * h * 0.5, this.omega.y * h * 0.5, this.omega.z * h * 0.5, 0);
      _q.copy(wq).multiply(this.quat);
      this.quat.set(this.quat.x + _q.x, this.quat.y + _q.y, this.quat.z + _q.z, this.quat.w + _q.w).normalize();
    }
    this.bowImpact = impactMax;

    // ---- green water on deck & drainage through freeing ports ----
    let inflow = 0;
    for (const c of this.cols) {
      if (Math.abs(c.z) < 0.1) continue;
      const deckY = this.toWorld(c.x, c.deck, c.z, _v).y;
      const over = c.h - deckY;
      if (over > 0) inflow += over * c.A * 0.25;
    }
    this.deckWater = THREE.MathUtils.clamp(this.deckWater + inflow * dt * 4 - dt * (0.6 + this.deckWater * 0.9), 0, 3);
    if (this.deckWater > 0.05) {
      // the lower side drains: freeing ports along the bulwarks
      const roll = this.roll;
      for (const sideSign of [-1, 1]) {
        const lowSide = roll * sideSign > 0 ? 1.6 : 0.6;
        for (const s of [0.25, 0.4, 0.55]) {
          const x = X0 + s * LEN, z = sideSign * (hullB(s) + 0.05);
          this.drain.push({ p: this.toWorld(x, sheer(s) + 0.1, z, new THREE.Vector3()), out: sideSign, k: Math.min(1, this.deckWater * 0.6) * lowSide });
        }
      }
    }
    this.compose();
  }

  compose() {
    this.matrix.compose(this.pos, this.quat, new THREE.Vector3(1, 1, 1));
    this.matrix.multiply(new THREE.Matrix4().makeTranslation(-this.cg.x, -this.cg.y, -this.cg.z));
  }
}
