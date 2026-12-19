// Recorded soundscape (CC0 samples, see CREDITS.md) mixed live from the simulation:
// sea, crashing waves, wind (gust-modulated), rain (on the sea / on steel near the boat), diesel engine with
// rpm-driven pitch, hull slams, creaks, thunder with distance delay + direction, rock splashes; underwater muffling.
const BASE = 'assets/audio/';
const LOOPS = ['sea_storm', 'sea_crash', 'engine_diesel', 'engine_heavy', 'wind_howl', 'wind_gust', 'rain_heavy', 'rain_metal'];
const SHOTS = ['thunder_a', 'thunder_b', 'thunder_near', 'thunder_far', 'creak_0', 'creak_1', 'creak_2', 'creak_3', 'creak_4', 'creak_5', 'creak_6',
  'slap_0', 'slap_1', 'slap_2', 'slap_3', 'slap_4', 'splash_big', 'splash_rock'];
const rnd = a => a[Math.floor(Math.random() * a.length)];
// Ogg Vorbis where supported, AAC (.m4a) otherwise (Safari / iOS); per-file fallback if decoding fails
const PREF = (() => { try { return document.createElement('audio').canPlayType('audio/ogg; codecs="vorbis"') ? ['.ogg', '.m4a'] : ['.m4a', '.ogg']; } catch (e) { return ['.m4a', '.ogg']; } })();

export class Sound {
  constructor() { this.ctx = null; this.on = false; this.ready = false; this.buf = {}; this.l = {}; this.t = 0; this.creakT = 2; this.listener = null; this.loaded = 0; this.total = LOOPS.length + SHOTS.length; this.failed = 0; }

  async start() {
    if (this.ctx) { await this.ctx.resume(); this.on = true; this.master.gain.setTargetAtTime(1, this.ctx.currentTime, 0.4); return; }
    const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.on = true;
    this.master = ctx.createGain(); this.master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.knee.value = 8; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.3;
    // environment filter (underwater muffling)
    this.env = ctx.createBiquadFilter(); this.env.type = 'lowpass'; this.env.frequency.value = 20000; this.env.Q.value = 0.5;
    this.env.connect(this.master); this.master.connect(comp); comp.connect(ctx.destination);
    this.master.gain.setTargetAtTime(1, ctx.currentTime, 0.8);
    // procedural noise for the deck-water wash and rock rumble (no good recording)
    const len = ctx.sampleRate * 3, nb = ctx.createBuffer(1, len, ctx.sampleRate), d = nb.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0527; d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2; }
    this.noise = nb;
    this.wash = this.noiseLoop('bandpass', 700, 0.7);
    this.ready = true;
    const decode = buf => new Promise((res, rej) => { const p = ctx.decodeAudioData(buf, res, rej); if (p && p.then) p.then(res, rej); });
    const load = async n => {
      for (const ext of PREF) {
        try {
          const r = await fetch(BASE + n + ext);
          if (!r.ok) continue;
          this.buf[n] = await decode(await r.arrayBuffer());
          return true;
        } catch (e) { /* try next format */ }
      }
      return false;
    };
    // loops first (they carry the atmosphere), each starts as soon as it is decoded
    const jobs = [...LOOPS, ...SHOTS].map(async n => {
      const ok = await load(n);
      if (ok) { if (LOOPS.includes(n)) this.l[n] = this.loop(n); } else { this.failed++; console.warn('audio failed', n); }
      this.loaded++;
    });
    await Promise.all(jobs);
  }

  loop(name) {
    const ctx = this.ctx, s = ctx.createBufferSource();
    s.buffer = this.buf[name]; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 18000;
    const g = ctx.createGain(); g.gain.value = 0;
    const p = ctx.createStereoPanner();
    s.connect(f); f.connect(g); g.connect(p); p.connect(this.env);
    s.start(0, Math.random() * s.buffer.duration);
    return { s, f, g, p };
  }
  noiseLoop(type, freq, q) {
    const ctx = this.ctx, s = ctx.createBufferSource(); s.buffer = this.noise; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain(); g.gain.value = 0;
    s.connect(f); f.connect(g); g.connect(this.env); s.start();
    return { s, f, g };
  }

  get label() {
    if (!this.on) return 'Səsi aç';
    if (this.loaded < this.total) return `Səs yüklənir ${this.loaded}/${this.total}`;
    if (this.failed === this.total) return 'Səs açılmadı';
    return 'Səsi bağla';
  }

  stop() { if (!this.ctx) return; this.on = false; this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.25); }

  // play a one-shot: gain, delay (s), pan (-1..1), lowpass (Hz), playback rate
  play(name, gain = 1, { delay = 0, pan = 0, lp = 18000, rate = 1 } = {}) {
    if (!this.ready || !this.on || !this.buf[name]) return;
    const ctx = this.ctx, t0 = ctx.currentTime + delay;
    const s = ctx.createBufferSource(); s.buffer = this.buf[name]; s.playbackRate.value = rate;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp; f.Q.value = 0.4;
    const g = ctx.createGain(); g.gain.value = gain;
    const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan));
    s.connect(f); f.connect(g); g.connect(p); p.connect(this.env);
    s.start(t0);
  }
  // low procedural rumble (rockfall weight)
  burst(gain, freq, decay, delay = 0) {
    if (!this.ready || !this.on) return;
    const ctx = this.ctx, t0 = ctx.currentTime + delay;
    const s = ctx.createBufferSource(); s.buffer = this.noise; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(gain, t0 + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
    s.connect(f); f.connect(g); g.connect(this.env); s.start(t0); s.stop(t0 + decay + 0.1);
  }

  // listener context from the camera: position, right vector, boat distance, underwater, mode
  setListener(L) { this.listener = L; }
  panFor(p) {
    const L = this.listener; if (!L || !p) return 0;
    const dx = p.x - L.pos.x, dz = p.z - L.pos.z, dl = Math.hypot(dx, dz) || 1;
    return ((dx * L.right.x + dz * L.right.z) / dl) * 0.8;
  }

  update(dt, st) {
    if (!this.ready || !this.on) return;
    const now = this.ctx.currentTime, l = this.l, L = this.listener || { boatDist: 30, under: false, height: 10, mode: 'chase' };
    this.t += dt;
    const set = (node, v, tc = 0.3) => { if (node) node.setTargetAtTime(v, now, tc); };
    for (const n of LOOPS) if (!l[n]) l[n] = { g: { gain: null }, f: { frequency: null }, p: { pan: null }, s: { playbackRate: null }, stub: true };
    const storm = st.storm;
    const near = 1 / (1 + Math.max(0, L.boatDist - 8) / 22);       // closeness to the boat
    const onBoat = L.mode === 'deck' ? 1 : 0;
    // sea bed + breaking crests (slow swell of intensity)
    const swell = 0.75 + 0.25 * Math.sin(this.t * 0.21) * Math.sin(this.t * 0.13 + 2);
    set(l.sea_storm.g.gain, (0.55 + 0.45 * storm) * swell);
    set(l.sea_crash.g.gain, (0.12 + 0.45 * storm) * (0.6 + 0.4 * Math.sin(this.t * 0.17 + 1)) * (1 - 0.5 * onBoat));
    set(l.sea_crash.f.frequency, 2500 + 6000 * near);
    // wind: howl + gusts, louder when high up / on the bridge roof
    const gust = Math.max(0, Math.sin(this.t * 0.31) * Math.sin(this.t * 0.083 + 1) + 0.25);
    const hW = Math.min(1.4, 0.75 + L.height / 40);
    set(l.wind_howl.g.gain, (0.18 + 0.5 * storm) * hW * (0.8 + 0.3 * gust));
    set(l.wind_gust.g.gain, (0.05 + 0.45 * storm) * gust * hW, 0.6);
    set(l.wind_gust.p.pan, Math.sin(this.t * 0.05) * 0.4, 1);
    // rain: on the sea everywhere, on steel near / aboard the boat
    set(l.rain_heavy.g.gain, 0.75 * st.rain);
    set(l.rain_metal.g.gain, st.rain * (0.15 + 0.6 * near + 0.45 * onBoat));
    // engine: rpm → pitch, distance → level & muffling
    const rpm = st.engine ? 0.3 + 0.7 * st.throttle : 0;
    const eNear = Math.max(near, onBoat);
    set(l.engine_diesel.g.gain, st.engine ? (0.25 + 0.4 * st.throttle) * (0.15 + 0.85 * eNear) : 0, 0.6);
    set(l.engine_heavy.g.gain, st.engine ? Math.max(0, st.throttle - 0.45) * 0.9 * (0.1 + 0.9 * eNear) : 0, 0.8);
    set(l.engine_diesel.s.playbackRate, 0.72 + 0.55 * rpm, 0.9);
    set(l.engine_heavy.s.playbackRate, 0.8 + 0.35 * rpm, 0.9);
    set(l.engine_diesel.f.frequency, 400 + 9000 * eNear * eNear);
    set(l.engine_heavy.f.frequency, 300 + 6000 * eNear * eNear);
    const ep = this.panFor(st.boatPos); set(l.engine_diesel.p.pan, ep * (1 - onBoat)); set(l.engine_heavy.p.pan, ep * (1 - onBoat));
    // hull creaks under load
    this.creakT -= dt;
    if (this.creakT < 0 && near > 0.35) {
      const load = Math.min(1, Math.abs(st.rollRate) * 3 + Math.abs(st.pitchRate) * 4);
      if (Math.random() < 0.3 + load) this.play(rnd(['creak_0', 'creak_1', 'creak_2', 'creak_3', 'creak_4', 'creak_5', 'creak_6']), (0.15 + 0.45 * load) * near * (0.6 + onBoat * 0.6), { rate: 0.85 + Math.random() * 0.3, pan: ep * 0.5 });
      this.creakT = 2.5 + Math.random() * 5 * (1.2 - load);
    }
    // underwater
    set(this.env.frequency, L.under ? 380 : 20000, 0.15);
    set(this.wash.g.gain, Math.min(0.5, st.deckWater * 0.4) * near, 0.2);
  }

  thunder(dist, pos) {
    const delay = Math.min(dist / 343, 7);
    const pan = this.panFor(pos);
    if (dist < 350) {
      this.play('thunder_near', 1.0, { delay: delay * 0.5, pan });
    } else {
      const v = Math.min(1, 900 / dist);
      this.play(rnd(['thunder_a', 'thunder_b', 'thunder_far']), 0.5 + 0.5 * v, { delay, pan, lp: 900 + 9000 * v, rate: 0.9 + Math.random() * 0.15 });
    }
  }
  slam(k, pos) {
    const L = this.listener;
    const near = L ? 1 / (1 + Math.max(0, L.boatDist - 8) / 22) : 0.6;
    const v = Math.min(1, k / 4) * (0.3 + 0.7 * Math.max(near, L && L.mode === 'deck' ? 1 : 0));
    this.play(rnd(['slap_0', 'slap_1', 'slap_2', 'slap_3', 'slap_4']), 0.35 + 0.8 * v, { rate: 0.7 + Math.random() * 0.25, pan: this.panFor(pos) * 0.6, lp: 2000 + 12000 * near });
    if (k > 2.8) this.burst(0.35 * v, 140, 0.8);       // body thump through the hull
  }
  splash(k, pos) {
    const pan = this.panFor(pos);
    this.play('splash_big', Math.min(1.2, 0.5 * k), { rate: 0.6 + Math.random() * 0.2, pan, lp: 3000 + 8000 * Math.min(1, k) });
    this.play('splash_rock', Math.min(1, 0.4 * k), { delay: 0.05, pan });
  }
  deckWater() {}
}
