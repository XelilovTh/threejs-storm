// Overlay UI: title block, shortcut legend, action bar, panel tabs with slider panels, toasts.
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

const ICON = {
  stop: '<svg viewBox="0 0 16 16"><rect x="4" y="4" width="8" height="8" rx="1"/></svg>',
  back: '<svg viewBox="0 0 16 16"><path d="M2 11h12M4 11l1.5-5h5L12 11M8 6V3"/></svg>',
  chase: '<svg viewBox="0 0 16 16"><circle cx="8" cy="5" r="2.5"/><path d="M3 14c0-3 2.2-5 5-5s5 2 5 5"/></svg>',
  deck: '<svg viewBox="0 0 16 16"><rect x="2.5" y="5" width="11" height="7" rx="2"/><path d="M5 5V3.5h6V5"/></svg>',
  drift: '<svg viewBox="0 0 16 16"><path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5V5h-2.5"/></svg>',
  free: '<svg viewBox="0 0 16 16"><path d="M8 1.5v13M1.5 8h13M8 1.5l-2 2M8 1.5l2 2M8 14.5l-2-2M8 14.5l2-2M1.5 8l2-2M1.5 8l2 2M14.5 8l-2-2M14.5 8l-2 2"/></svg>',
  narrows: '<svg viewBox="0 0 16 16"><path d="M2 14V4l2 1v9M14 14V4l-2 1v9M6 14h4"/></svg>',
  end: '<svg viewBox="0 0 16 16"><path d="M2 14V3M14 14V3M2 6h3v8M14 6h-3v8M7 9h2"/></svg>',
  sea: '<svg viewBox="0 0 16 16"><path d="M1.5 6c1.5-1.2 3-1.2 4.5 0s3 1.2 4.5 0 3-1.2 4 0M1.5 10c1.5-1.2 3-1.2 4.5 0s3 1.2 4.5 0 3-1.2 4 0"/></svg>',
  bolt: '<svg viewBox="0 0 16 16"><path d="M9.5 1.5 4 9h4l-1.5 5.5L12 7H8z"/></svg>',
  rock: '<svg viewBox="0 0 16 16"><path d="M2 14l3-6 3 2 2-5 4 9z"/></svg>',
  sound: '<svg viewBox="0 0 16 16"><path d="M2.5 6h2.5l3.5-3v10L5 10H2.5zM11 5.5c1 1.4 1 3.6 0 5M12.8 4c1.8 2.4 1.8 5.6 0 8"/></svg>',
  pilot: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="1.5"/><path d="M8 2.5v4M8 9.5v4M2.5 8h4M9.5 8h4"/></svg>',
  rain: '<svg viewBox="0 0 16 16"><path d="M4 9a3 3 0 0 1 .5-6 4 4 0 0 1 7 1.5A2.5 2.5 0 0 1 12 9zM5 11l-1 3M8 11l-1 3M11 11l-1 3"/></svg>',
  studio: '<svg viewBox="0 0 16 16"><path d="M2 4h12M2 8h12M2 12h12"/><circle cx="5" cy="4" r="1.3"/><circle cx="10" cy="8" r="1.3"/><circle cx="7" cy="12" r="1.3"/></svg>',
  play: '<svg viewBox="0 0 16 16"><path d="M5 3l8 5-8 5z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 16 16"><path d="M5 3v10M11 3v10" stroke-width="2.4"/></svg>',
};

export function buildUI(api) {
  const root = document.getElementById('ui');
  root.innerHTML = '';

  // --- top-left title block ---
  const tl = el('div', 'tl');
  tl.innerHTML = `<div class="kicker">FIRTINA KEÇİDİ</div><div class="title" id="u-title">Açıq dəniz</div><div class="sub" id="u-speed">0.0 kn</div><div class="rule"></div>`;
  const row = el('div', 'pills');
  const slowBtn = el('button', 'pill', 'Yavaş · 1×'); slowBtn.onclick = () => api.actions.cycleSlow();
  const stepBtn = el('button', 'pill hidden', 'Addım'); stepBtn.onclick = () => api.actions.step();
  row.append(slowBtn, stepBtn); tl.append(row);
  const badge = el('div', 'badge', `<svg class="logo" viewBox="0 0 40 40"><path d="M4 6l32 14L10 34z M4 6l6 28 M4 6l17 7 M10 34l11-21 M21 13l15 7 M7 20l8 4 M15 24l-3 7 M15 24l13-4" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>
    <div><div class="b1">THREE.JS R187</div><div class="b2">JAVASCRIPT · WEBGL2</div></div><div class="fps"><div id="u-fps">60</div><div class="b2">FPS</div></div>`);
  tl.append(badge);
  root.append(tl);

  // --- top-right legend ---
  const tr = el('div', 'tr');
  tr.innerHTML = [
    '<b>W S</b> qaz · <b>X</b> tam stop · <b>A D</b> sükan · <b>R</b> avtopilot',
    '<b>Sürüşdür</b> gəminin ətrafında fırlat · <b>Təkər</b> / + − yaxınlaş · <b>C</b> kamera',
    '<b>F</b> sərbəst kamera: <b>WASD Q E</b> uç, <b>Shift</b> sürətli, oxlar sükan',
    '<b>B</b> növbəti gəmi · <b>Space</b> pauza · <b>T</b> ildırım · <b>Shift T</b> dənizə zərbə · <b>G</b> qaya uçqunu · <b>P</b> studiya',
    '<b>H</b> gizlət (incə zolaq) · <b>J</b> rəng · <b>K</b> işıq · <b>L</b> su · <b>O</b> kadr',
  ].map(s => `<div>${s}</div>`).join('');
  root.append(tr);

  // --- action bar ---
  const bar = el('div', 'bar');
  const r1 = el('div', 'brow'), r2 = el('div', 'brow');
  const btn = (icon, label, fn, id) => { const b = el('button', 'act', `${ICON[icon] || ''}<span>${label}</span>`); b.onclick = fn; if (id) b.id = id; return b; };
  const A = api.actions;
  r1.append(
    btn('stop', 'Mühərriki dayandır', A.toggleEngine, 'u-engine'),
    btn('back', 'Gəmiyə qayıt', A.backToBoat),
    btn('chase', 'İzləmə', () => A.setCam('chase'), 'cam-chase'),
    btn('deck', 'Körpü', () => A.setCam('deck'), 'cam-deck'),
    btn('drift', 'Sürüklənmə', () => A.setCam('drift'), 'cam-drift'),
    btn('free', 'Sərbəst', () => A.setCam('free'), 'cam-free'),
    btn('narrows', 'Dar keçid', () => A.go('narrows')),
    btn('end', 'Keçidin sonu', () => A.go('end')),
    btn('sea', 'Açıq dəniz', () => A.go('sea')),
    btn('bolt', 'İldırım', () => A.lightning(false)),
  );
  r2.append(
    btn('pilot', 'Avtopilot', A.toggleAutopilot, 'u-ap'),
    btn('rock', 'Qaya uçqunu', A.rockfall),
    btn('sound', 'Səsi aç', A.toggleSound, 'u-sound'),
  );
  bar.append(r1, r2);
  root.append(bar);

  // --- bottom tabs + pause ---
  const bottom = el('div', 'bottom');
  const pauseBtn = el('button', 'pausebtn', ICON.pause); pauseBtn.onclick = () => A.togglePause();
  const pauseLbl = el('div', 'pauselbl hidden', 'PAUZA · BAXMAQ ÜÇÜN SÜRÜŞDÜR');
  const tabs = el('div', 'tabs');
  const panelBox = el('div', 'panel hidden');
  let openId = null;
  for (const p of api.panels) {
    const t = el('button', 'tab', p.toggle ? `${ICON.rain}<span id="tab-${p.id}">${p.label}</span>` : p.icon ? `${ICON[p.icon]}<span>${p.label}</span>` : `<i class="sw" style="background:${p.swatch}"></i><span>${p.label}</span>`);
    t.onclick = () => {
      if (p.toggle) { p.toggle(); return; }
      if (openId === p.id) { panelBox.classList.add('hidden'); openId = null; t.classList.remove('on'); return; }
      tabs.querySelectorAll('.tab').forEach(x => x.classList.remove('on')); t.classList.add('on');
      openId = p.id; showPanel(p, t);
    };
    p.tabEl = t;
    tabs.append(t);
  }
  bottom.append(pauseBtn, pauseLbl, tabs);
  root.append(bottom, panelBox);

  function showPanel(p, tabEl) {
    panelBox.innerHTML = `<div class="ph">${p.label}</div>`;
    for (const c of p.controls) {
      if (c.type === 'range') {
        const w = el('label', 'ctl');
        const v = c.get();
        w.innerHTML = `<span class="cl">${c.label}</span><input type="range" min="${c.min}" max="${c.max}" step="${c.step}" value="${v}"><span class="cv">${fmt(v, c.step)}</span>`;
        const inp = w.querySelector('input'), out = w.querySelector('.cv');
        inp.oninput = () => { const x = +inp.value; c.set(x); out.textContent = fmt(x, c.step); };
        panelBox.append(w);
      } else if (c.type === 'toggle') {
        const b = el('button', 'pill' + (c.get() ? ' on' : ''), c.label);
        b.onclick = () => { c.set(!c.get()); b.classList.toggle('on', c.get()); };
        panelBox.append(b);
      } else if (c.type === 'button') {
        const b = el('button', 'pill', c.label); b.onclick = c.fn; panelBox.append(b);
      } else if (c.type === 'select') {
        const w = el('div', 'seg');
        c.options.forEach((o, i) => { const b = el('button', 'pill' + (c.get() === i ? ' on' : ''), o); b.onclick = () => { c.set(i); w.querySelectorAll('.pill').forEach((x, j) => x.classList.toggle('on', j === i)); }; w.append(b); });
        panelBox.append(el('div', 'cl', c.label), w);
      }
    }
    panelBox.classList.remove('hidden');
    const r = tabEl.getBoundingClientRect();
    panelBox.style.left = Math.max(10, Math.min(innerWidth - 300, r.left + r.width / 2 - 140)) + 'px';
  }
  const fmt = (v, step) => (step >= 1 ? v.toFixed(0) : step >= 0.1 ? v.toFixed(1) : step >= 0.01 ? v.toFixed(2) : v.toFixed(4));

  // toast
  const toast = el('div', 'toast hidden'); root.append(toast);
  let toastT = 0;

  // prevent UI clicks from reaching the canvas drag
  root.addEventListener('pointerdown', e => { if (e.target !== root) e.stopPropagation(); });

  let fpsAcc = 0, fpsN = 0, fpsT = 0;
  return {
    toast(msg, sec = 2.5) { toast.textContent = msg; toast.classList.remove('hidden'); toastT = sec; },
    openPanel(id) { const p = api.panels.find(x => x.id === id); if (p) p.tabEl.click(); },
    update(dt, st) {
      fpsAcc += dt; fpsN++; fpsT += dt;
      if (fpsT > 0.5) { document.getElementById('u-fps').textContent = Math.round(fpsN / fpsAcc); fpsAcc = 0; fpsN = 0; fpsT = 0; }
      document.getElementById('u-speed').textContent = `${Math.abs(st.kn).toFixed(1)} kn${st.kn < -0.05 ? ' geri' : ''} · ${st.telegraph}`;
      document.getElementById('u-title').textContent = st.place;
      slowBtn.textContent = `Yavaş · ${st.slow}`;
      stepBtn.classList.toggle('hidden', !st.paused);
      pauseBtn.innerHTML = st.paused ? ICON.play : ICON.pause;
      pauseLbl.classList.toggle('hidden', !st.paused);
      document.querySelector('#u-engine span').textContent = st.engine ? 'Mühərriki dayandır' : 'Mühərriki işə sal';
      document.querySelector('#u-sound span').textContent = st.soundLabel || (st.sound ? 'Səsi bağla' : 'Səsi aç');
      document.getElementById('u-ap').classList.toggle('on', st.autopilot);
      for (const m of ['chase', 'deck', 'drift', 'free']) document.getElementById('cam-' + m).classList.toggle('on', st.cam === m);
      const rt = document.getElementById('tab-rain'); if (rt) rt.textContent = st.rain ? 'Yağış açıq' : 'Yağış bağlı';
      if (toastT > 0) { toastT -= dt; if (toastT <= 0) toast.classList.add('hidden'); }
      root.classList.toggle('slim', st.slim);
    },
  };
}
