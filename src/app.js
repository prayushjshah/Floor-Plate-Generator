// Generator UI: boundary tools, brief, plan view, report, exports.
(function () {
  'use strict';
  const K = JSON.parse(document.getElementById('kg').textContent);
  const G = window.FG.setKG(K);
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const TYPES = ['Studio', '1BHK', '2BHK', '3BHK', '4BHK', '5BHK'];
  const rect = (w, d) => [[0, 0], [w, 0], [w, d], [0, d]];
  const PRESETS = {
    Slab: rect(48, 18),
    Point: rect(28, 26),
    L: [[0, 0], [40, 0], [40, 17], [17, 17], [17, 38], [0, 38]],
    T: [[0, 0], [50, 0], [50, 17], [34, 17], [34, 38], [16, 38], [16, 17], [0, 17]],
    U: [[0, 0], [50, 0], [50, 34], [33, 34], [33, 16], [17, 16], [17, 34], [0, 34]],
    Cross: [[15, 0], [33, 0], [33, 15], [48, 15], [48, 33], [33, 33], [33, 48], [15, 48], [15, 33], [0, 33], [0, 15], [15, 15]],
    Trapezium: [[0, 0], [48, 0], [41, 21], [7, 21]],
    Skewed: [[0, 0], [38, -4], [45, 18], [8, 24]],
  };
  const S = {
    boundary: null, preset: 'Slab', mix: { Studio: 0, '1BHK': 0, '2BHK': 4, '3BHK': 2, '4BHK': 0, '5BHK': 0 }, areas: {},
    res: null, opt: 0, sel: null, labels: true, vb: null, drawing: null, token: 0,
  };
  try { const a = JSON.parse(localStorage.getItem('fg:brief') || 'null'); if (a && a.boundary && a.mix) Object.assign(S, a); } catch (e) { /* no saved brief */ }
  if (!S.boundary) S.boundary = scaleTo(PRESETS.Slab, suggestArea());

  function polyA(p) { return G.geo.absArea(p); }
  function scaleTo(p, area) {
    const k = Math.sqrt(area / polyA(p));
    const c = p.reduce((t, q) => [t[0] + q[0] / p.length, t[1] + q[1] / p.length], [0, 0]);
    return p.map((q) => [Math.round((c[0] + (q[0] - c[0]) * k) * 100) / 100, Math.round((c[1] + (q[1] - c[1]) * k) * 100) / 100]);
  }
  function suggestArea() {
    let t = 0;
    for (const u of TYPES) t += (S.mix[u] || 0) * unitA(u);
    return Math.max(120, Math.round(t / (1 - K.stats.plate.commonShare.med) / 10) * 10);
  }
  function unitA(t) { return +S.areas[t] > 0 ? +S.areas[t] : K.stats.bhk[t].area.med; }
  const total = () => TYPES.reduce((t, u) => t + (S.mix[u] || 0), 0);

  // ---------------------------------------------------------------- brief UI
  function renderPresets() {
    $('#presets').innerHTML = Object.keys(PRESETS).map((k) => {
      const p = PRESETS[k], b = G.geo.bbox(p), sc = 14 / Math.max(b[2] - b[0], b[3] - b[1]);
      const pts = p.map((q) => ((q[0] - b[0]) * sc + 0.5).toFixed(1) + ',' + (14.5 - (q[1] - b[1]) * sc).toFixed(1)).join(' ');
      return '<button class="chip' + (S.preset === k ? ' on' : '') + '" data-p="' + k + '"><svg viewBox="0 0 15 15"><polygon points="' + pts + '" fill="#cfcdc4" stroke="#55534b" stroke-width="1"/></svg>' + k + '</button>';
    }).join('');
  }
  function renderMix() {
    $('#mix').innerHTML = TYPES.map((t) => {
      const st = K.stats.bhk[t].area;
      const rule = !K.templates.some((q) => q.bedrooms === G.typeOf(t));
      return '<tr class="' + (S.mix[t] ? '' : 'off') + '"><td class="t">' + t + '</td><td><span class="stepper"><button data-t="' + t + '" data-d="-1" aria-label="Fewer ' + t + '">−</button><output>' + (S.mix[t] || 0) + '</output><button data-t="' + t + '" data-d="1" aria-label="More ' + t + '">+</button></span></td>' +
        '<td class="a"><span class="inp" title="Drawn ' + t + ' units run ' + st.min + ' to ' + st.max + ' m²' + (rule ? '. No clean drawn layout: uses the rule scheme.' : '') + '"><input type="number" data-a="' + t + '" min="15" max="500" step="1" value="' + Math.round(unitA(t)) + '" aria-label="' + t + ' area"><i>m²</i></span></td></tr>';
    }).join('');
    $('#nUnits').textContent = total();
    const sug = G.suggestCount(polyA(S.boundary), S.mix);
    $('#nHint').textContent = total() ? 'At these sizes this plate suits about ' + sug.best + ' units (' + sug.min + ' to ' + sug.max + ').' : 'Add a unit to the mix below.';
    $('#plateArea').value = Math.round(polyA(S.boundary));
  }
  function setN(n) {
    n = Math.max(1, Math.min(24, n));
    const cur = total();
    if (!cur) { S.mix['2BHK'] = n; return; }
    // keep the proportions: largest remainder
    const rows = TYPES.map((t) => ({ t, exact: (S.mix[t] || 0) * n / cur }));
    rows.forEach((r) => { r.n = Math.floor(r.exact); });
    let left = n - rows.reduce((s, r) => s + r.n, 0);
    rows.slice().sort((a, b) => (b.exact - b.n) - (a.exact - a.n)).forEach((r) => { if (left > 0 && r.exact > 0) { r.n++; left--; } });
    rows.forEach((r) => { S.mix[r.t] = r.n; });
  }

  // ---------------------------------------------------------------- run
  let timer = null;
  function schedule() {
    clearTimeout(timer);
    try { localStorage.setItem('fg:brief', JSON.stringify({ boundary: S.boundary, mix: S.mix, areas: S.areas, preset: S.preset })); } catch (e) { /* storage blocked */ }
    timer = setTimeout(run, 120);
  }
  function run() {
    const tok = ++S.token;
    $('#busy').hidden = false;
    setTimeout(() => {
      if (tok !== S.token) return;
      const mix = {};
      for (const t of TYPES) if (S.mix[t]) mix[t] = S.mix[t];
      const areas = {};
      for (const t of TYPES) if (+S.areas[t] > 0) areas[t] = +S.areas[t];
      let res = null, err = null;
      try { res = G.generate({ boundary: S.boundary, mix, areas, options: 4 }); } catch (e) { err = e; console.error(e); }
      $('#busy').hidden = true;
      S.res = res;
      S.opt = 0; S.sel = null;
      S.error = err;
      renderAll();
    }, 20);
  }

  // ---------------------------------------------------------------- plan view
  const view = $('#view');
  function fitView() {
    const pts = S.boundary;
    const b = G.geo.bbox(pts);
    const r = view.getBoundingClientRect();
    const pad = Math.max(b[2] - b[0], b[3] - b[1]) * 0.07 + 1;
    let w = b[2] - b[0] + pad * 2, h = b[3] - b[1] + pad * 2;
    const asp = r.width / Math.max(r.height, 1);
    if (w / h < asp) { const W = h * asp; S.vb = [b[0] - pad - (W - w) / 2, -b[3] - pad, W, h]; } else { const H = w / asp; S.vb = [b[0] - pad, -b[3] - pad - (H - h) / 2, w, H]; }
    applyVB();
  }
  function applyVB() { if (S.vb) view.setAttribute('viewBox', S.vb.map((v) => v.toFixed(3)).join(' ')); }
  const plan = () => (S.res && S.res.options[S.opt]) || null;
  function renderPlan() {
    const p = plan();
    let inner = '';
    if (p) {
      const s = G.svg(S.res, p, { selected: S.sel, labels: S.labels });
      inner = s.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
    }
    const b = S.boundary;
    let over = '';
    if (!p && !S.drawing) over += '<polygon points="' + b.map((q) => q[0] + ',' + (-q[1])).join(' ') + '" fill="#f1efe8" stroke="#55534b" stroke-width=".12"/>';
    const scale = S.vb ? S.vb[2] / Math.max(view.getBoundingClientRect().width, 1) : 0.05;
    if (S.drawing) {
      const d = S.drawing.pts;
      if (d.length) over += '<polyline points="' + d.concat(S.drawing.at ? [S.drawing.at] : []).map((q) => q[0] + ',' + (-q[1])).join(' ') + '" fill="none" stroke="#1b62b3" stroke-width="' + 2 * scale + '"/>';
      d.forEach((q, i) => { over += '<circle cx="' + q[0] + '" cy="' + (-q[1]) + '" r="' + (i === 0 ? 7 : 4) * scale + '" fill="' + (i === 0 ? '#fff' : '#1b62b3') + '" stroke="#1b62b3" stroke-width="' + 2 * scale + '"/>'; });
    } else {
      // edit handles
      b.forEach((q, i) => {
        const n = b[(i + 1) % b.length];
        over += '<line class="hedge" data-e="' + i + '" x1="' + q[0] + '" y1="' + (-q[1]) + '" x2="' + n[0] + '" y2="' + (-n[1]) + '" stroke="transparent" stroke-width="' + 9 * scale + '"/>';
      });
      b.forEach((q, i) => { over += '<circle class="hv" data-v="' + i + '" cx="' + q[0] + '" cy="' + (-q[1]) + '" r="' + 5 * scale + '" fill="#fff" stroke="#1b62b3" stroke-width="' + 1.6 * scale + '" style="cursor:move"/>'; });
    }
    view.innerHTML = inner + over;
    view.classList.toggle('drawing', !!S.drawing);
    $('#drawHelp').hidden = !S.drawing;
  }
  const toWorld = (e) => {
    const pt = view.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const q = pt.matrixTransform(view.getScreenCTM().inverse());
    return [q.x, -q.y];
  };
  const snap = (q) => [Math.round(q[0] * 10) / 10, Math.round(q[1] * 10) / 10];
  let drag = null;
  view.addEventListener('pointerdown', (e) => {
    if (S.drawing) {
      const q = snap(toWorld(e));
      const d = S.drawing.pts;
      if (d.length >= 3 && Math.hypot(q[0] - d[0][0], q[1] - d[0][1]) < S.vb[2] * 0.015) return closeDraw();
      d.push(q);
      renderPlan();
      return;
    }
    const v = e.target.closest && e.target.closest('.hv');
    if (v) { drag = { v: +v.dataset.v }; view.setPointerCapture(e.pointerId); return; }
    drag = { pan: [e.clientX, e.clientY], vb: S.vb.slice(), moved: false, target: e.target };
    view.setPointerCapture(e.pointerId);
    view.classList.add('pan');
  });
  view.addEventListener('pointermove', (e) => {
    if (S.drawing) { S.drawing.at = snap(toWorld(e)); renderPlan(); return; }
    if (!drag) return;
    if (drag.v !== undefined) {
      S.boundary[drag.v] = snap(toWorld(e));
      S.preset = null;
      S.res = null;
      drag.moved = true;
      renderPlan();
      return;
    }
    const r = view.getBoundingClientRect(), k = drag.vb[2] / r.width;
    const dx = e.clientX - drag.pan[0], dy = e.clientY - drag.pan[1];
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    S.vb = [drag.vb[0] - dx * k, drag.vb[1] - dy * k, drag.vb[2], drag.vb[3]];
    applyVB();
  });
  view.addEventListener('pointerup', (e) => {
    const d = drag;
    drag = null;
    view.classList.remove('pan');
    if (!d) return;
    if (d.v !== undefined) { if (d.moved) { renderPresets(); renderMix(); schedule(); } return; }
    if (!d.moved) {
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      const g = hit && hit.closest && hit.closest('[data-unit]');
      S.sel = g && g.dataset.unit !== 'CORE' ? (S.sel === g.dataset.unit ? null : g.dataset.unit) : null;
      renderPlan(); renderReport();
    }
  });
  view.addEventListener('dblclick', (e) => {
    if (S.drawing) return;
    const v = e.target.closest && e.target.closest('.hv');
    if (v && S.boundary.length > 3) { S.boundary.splice(+v.dataset.v, 1); S.preset = null; renderPresets(); schedule(); return; }
    const ed = e.target.closest && e.target.closest('.hedge');
    if (ed) { S.boundary.splice(+ed.dataset.e + 1, 0, snap(toWorld(e))); S.preset = null; renderPresets(); renderPlan(); schedule(); }
  });
  view.addEventListener('wheel', (e) => {
    e.preventDefault();
    const k = Math.exp(e.deltaY * 0.0012), q = toWorld(e);
    const x = q[0], y = -q[1];
    S.vb = [x - (x - S.vb[0]) * k, y - (y - S.vb[1]) * k, S.vb[2] * k, S.vb[3] * k];
    applyVB();
    renderPlan();
  }, { passive: false });

  function closeDraw() {
    const d = S.drawing.pts;
    S.drawing = null;
    if (d.length >= 3 && polyA(d) > 30) {
      S.boundary = d; S.preset = null;
      renderPresets(); renderMix(); fitView(); schedule();
    } else renderPlan();
  }
  document.addEventListener('keydown', (e) => {
    if (!S.drawing) return;
    if (e.key === 'Enter') closeDraw();
    if (e.key === 'Escape') { S.drawing = null; renderPlan(); }
  });

  // ---------------------------------------------------------------- report
  const hueOf = (i) => G.HUES[i % G.HUES.length];
  const pctF = (v) => Math.round(v * 100) + '%';
  const planStatus = (p) => (p.errors ? 'err' : p.units.some((u) => u.issues.length > 3) ? 'warn' : 'ok');
  function renderVerdict() {
    const el = $('#verdict');
    const mix = {};
    for (const t of TYPES) if (S.mix[t]) mix[t] = S.mix[t];
    const f = G.feasibility({ mix, areas: S.areas }, polyA(S.boundary));
    if (!f.N) { el.className = 'verdict warn'; el.innerHTML = '<b>No units in the mix</b>Add at least one.'; return; }
    const pctAv = Math.round(f.ratio * 100);
    const need = Math.round(f.needed / (1 - K.stats.plate.commonShare.med));
    if (f.verdict === 'small') { el.className = 'verdict err'; el.innerHTML = '<b>Plate is small for this mix</b>The units would come out at about ' + pctAv + '% of their size. This mix wants about ' + need + ' m² of plate.'; }
    else if (f.verdict === 'large') { el.className = 'verdict warn'; el.innerHTML = '<b>Plate is large for this mix</b>The units would stretch to about ' + pctAv + '% of their size, past what the drawings show. This mix wants about ' + need + ' m² of plate.'; }
    else if (f.ratio < 0.88) { el.className = 'verdict warn'; el.innerHTML = '<b>Plate is tight for this mix</b>Units come out at about ' + pctAv + '% of their asked size, so some rooms may fall short. This mix wants about ' + need + ' m² of plate.'; }
    else { el.className = 'verdict ok'; el.innerHTML = '<b>Plate suits this mix</b>Units come out at about ' + pctAv + '% of their asked size.'; }
  }
  function renderOpts() {
    const el = $('#opts');
    if (!S.res || !S.res.options.length) { el.innerHTML = ''; return; }
    el.innerHTML = S.res.options.map((p, i) => '<button class="opt' + (i === S.opt ? ' on' : '') + '" data-o="' + i + '"><span class="dot ' + planStatus(p) + '"></span>Option ' + (i + 1) + '</button>').join('');
  }
  function renderReport() {
    const el = $('#report');
    const p = plan();
    if (S.error) { el.innerHTML = '<div class="empty">Could not plan this boundary: ' + esc(S.error.message) + '</div>'; return; }
    if (!p) {
      el.innerHTML = '<div class="empty">' + (S.res && total() ? 'No layout fits this boundary and count. The plate may be too narrow to take a core and corridor, or the count too high. Try fewer units or a larger plate.' : 'Set a boundary and a unit mix.') + '</div>';
      return;
    }
    const m = p.metrics, st = K.stats.plate.efficiency;
    const lost = p.missing && p.missing.length ? '<section><div class="verdict err" style="margin:0"><b>' + p.missing.length + ' unit' + (p.missing.length > 1 ? 's' : '') + ' did not fit</b>' + esc(p.missing.join(', ')) + ' could not be placed on this boundary. Try fewer units or a larger plate.</div></section>' : '';
    const errs = p.errors, warns = p.units.reduce((t, u) => t + u.issues.filter((q) => q.sev === 'warn').length, 0);
    let h = lost + '<section><div class="typ">' + esc(p.typology) + '</div><div class="stats">' +
      '<div><b>' + Math.round(m.plateArea) + '</b><span>plate m²</span></div>' +
      '<div><b>' + pctF(m.efficiency) + '</b><span title="Rooms less balconies and ducts, over the plate. Drawn residential plates: ' + pctF(st.p10) + ' to ' + pctF(st.p90) + '.">efficiency · drawn ' + pctF(st.p10) + '–' + pctF(st.p90) + '</span></div>' +
      '<div><b>' + Math.round(m.coreArea) + '</b><span>core + corridor m²</span></div>' +
      '<div><b>' + p.lifts + '</b><span>lifts</span></div>' +
      '<div><b>' + p.stairs + '</b><span>stairs</span></div>' +
      '<div><b>' + p.units.length + '</b><span>units</span></div></div></section>';
    h += '<section><h3>' + (errs ? errs + ' problem' + (errs > 1 ? 's' : '') + ' to fix' : 'Passes the functional check') + (warns ? ' · ' + warns + ' note' + (warns > 1 ? 's' : '') : '') + '</h3>' +
      '<table class="units"><tr><th>Unit</th><th class="num">Asked</th><th class="num">Got</th><th>Layout from</th><th></th></tr>' +
      p.units.map((u, i) => {
        const e = u.issues.filter((q) => q.sev === 'error').length, w = u.issues.length - e;
        const tag = u.sourceLayer === 'traced' ? 'traced' : u.sourceLayer === 'drawn' ? 'drawn' : 'rule';
        return '<tr data-u="' + u.id + '"' + (S.sel === u.id ? ' class="on"' : '') + '><td><span class="sw" style="background:' + hueOf(i) + '"></span>' + u.id + ' · ' + u.type + '</td><td class="num">' + Math.round(u.want) + '</td><td class="num">' + Math.round(u.area) + '</td><td><span class="src ' + tag + '">' + tag + '</span></td><td class="num"><span class="dot ' + (e ? 'err' : w > 3 ? 'warn' : 'ok') + '"></span></td></tr>';
      }).join('') + '</table>' +
      '<p class="hint"><b>traced</b> and <b>drawn</b> layouts are real units warped to fit. <b>rule</b> means no drawn layout fitted, so the arrangement comes from the patterns in the graph.</p></section>';
    if (S.sel) {
      const u = p.units.find((q) => q.id === S.sel);
      if (u) {
        h += '<section><h3>Unit ' + u.id + ' · ' + u.type + '</h3>';
        h += '<dl class="kv"><dt>Area</dt><dd>' + u.area.toFixed(1) + ' m², carpet ' + u.carpet.toFixed(1) + ' m²</dd><dt>Façade</dt><dd>' + u.facade.toFixed(1) + ' m lit</dd><dt>Layout from</dt><dd>' + (u.source !== 'scheme' ? '<button class="link" data-goto="' + esc(K.templates.find((t) => t.id === u.source).node) + '">' + esc(u.sourceName) + '</button>' : 'Rule scheme from graph patterns') + '</dd></dl>';
        if (u.issues.length) h += '<div style="margin-top:8px">' + u.issues.map((q) => '<div class="issue"><span class="dot ' + (q.sev === 'error' ? 'err' : 'warn') + '"></span>' + esc(q.msg) + '</div>').join('') + '</div>';
        h += '<table class="rooms" style="margin-top:8px">' + u.rooms.filter((r) => r.type !== 'shaft').map((r) => '<tr><td>' + esc(r.name) + '</td><td>' + r.area.toFixed(1) + ' m²</td></tr>').join('') + '</table></section>';
      }
    } else if (errs || warns) {
      const list = p.units.flatMap((u) => u.issues.filter((q) => q.sev === 'error').map((q) => [u.id, q]));
      if (list.length) h += '<section><h3>Problems</h3>' + list.slice(0, 12).map(([id, q]) => '<div class="issue"><span class="dot err"></span>' + id + ': ' + esc(q.msg) + '</div>').join('') + (list.length > 12 ? '<p class="hint">and ' + (list.length - 12) + ' more</p>' : '') + '</section>';
    }
    el.innerHTML = h;
  }
  function renderAll() { renderVerdict(); renderOpts(); renderPlan(); renderReport(); renderMix(); }

  $('#report').addEventListener('click', (e) => {
    const go = e.target.closest('[data-goto]');
    if (go) { showTab('graph'); window.KGView.focus(go.dataset.goto); return; }
    const tr = e.target.closest('tr[data-u]');
    if (tr) { S.sel = S.sel === tr.dataset.u ? null : tr.dataset.u; renderPlan(); renderReport(); }
  });
  $('#opts').addEventListener('click', (e) => { const b = e.target.closest('[data-o]'); if (b) { S.opt = +b.dataset.o; S.sel = null; renderOpts(); renderPlan(); renderReport(); } });
  $('#presets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-p]');
    if (!b) return;
    S.preset = b.dataset.p;
    S.boundary = scaleTo(PRESETS[S.preset], suggestArea());
    renderPresets(); renderMix(); fitView(); schedule();
  });
  $('#plateArea').addEventListener('change', (e) => {
    const v = +e.target.value;
    if (v >= 60) { S.boundary = scaleTo(S.boundary, v); fitView(); renderMix(); schedule(); }
  });
  document.querySelector('.stepper.big').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    setN(total() + +b.dataset.n);
    renderMix(); renderVerdict(); schedule();
  });
  $('#mix').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-t]');
    if (!b) return;
    S.mix[b.dataset.t] = Math.max(0, (S.mix[b.dataset.t] || 0) + +b.dataset.d);
    renderMix(); renderVerdict(); schedule();
  });
  $('#mix').addEventListener('change', (e) => {
    const t = e.target.dataset.a;
    if (!t) return;
    S.areas[t] = +e.target.value;
    renderVerdict(); schedule();
  });
  $('#drawBtn').addEventListener('click', () => { S.drawing = { pts: [] }; S.res = null; renderOpts(); renderReport(); renderPlan(); });
  $('#fitBtn').addEventListener('click', () => { fitView(); renderPlan(); });
  $('#lblBtn').addEventListener('click', (e) => { S.labels = !S.labels; e.target.setAttribute('aria-pressed', S.labels); renderPlan(); });
  $('#dxfFile').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      const p = boundaryFromDXF(String(rd.result));
      if (!p) { alert('No closed polyline found in ' + f.name + '. Save the boundary as a closed polyline in an ASCII DXF.'); return; }
      S.boundary = p; S.preset = null;
      renderPresets(); renderMix(); fitView(); schedule();
    };
    rd.readAsText(f);
    e.target.value = '';
  });
  // largest closed polyline in an ASCII DXF
  function boundaryFromDXF(txt) {
    const L = txt.split(/\r\n|\r|\n/);
    const polys = [];
    let cur = null, inPoly = false;
    const flush = () => { if (cur && cur.pts.length >= 3 && cur.closed) polys.push(cur.pts); cur = null; };
    let i = 0;
    while (i + 1 < L.length) {
      const c = +L[i], v = L[i + 1].trim();
      i += 2;
      if (c === 0) {
        if (v === 'LWPOLYLINE') { flush(); cur = { pts: [], closed: false, lw: true }; inPoly = false; continue; }
        if (v === 'POLYLINE') { flush(); cur = { pts: [], closed: false }; inPoly = true; continue; }
        if (v === 'VERTEX' && inPoly) { cur.v = true; continue; }
        if (v === 'SEQEND') { inPoly = false; flush(); continue; }
        if (!inPoly) flush();
        continue;
      }
      if (!cur) continue;
      if (c === 70 && !cur.v) cur.closed = (+v & 1) === 1;
      if (cur.lw) { if (c === 10) cur.pts.push([+v, 0]); if (c === 20 && cur.pts.length) cur.pts[cur.pts.length - 1][1] = +v; }
      else if (cur.v) { if (c === 10) cur.pts.push([+v, 0]); if (c === 20 && cur.pts.length) cur.pts[cur.pts.length - 1][1] = +v; }
    }
    flush();
    if (!polys.length) return null;
    let best = polys[0];
    for (const p of polys) if (polyA(p) > polyA(best)) best = p;
    const b = G.geo.bbox(best);
    const k = Math.max(b[2] - b[0], b[3] - b[1]) > 500 ? 0.001 : 1;
    return best.map((q) => [Math.round((q[0] - b[0]) * k * 100) / 100, Math.round((q[1] - b[1]) * k * 100) / 100]);
  }

  // ---------------------------------------------------------------- export
  const save = (text, name, type) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  $('#expBtn').addEventListener('click', (e) => { e.stopPropagation(); $('#expMenu').hidden = !$('#expMenu').hidden; });
  document.addEventListener('click', () => { $('#expMenu').hidden = true; });
  $('#expMenu').addEventListener('click', (e) => {
    const b = e.target.closest('[data-exp]');
    const p = plan();
    if (!b || !p) return;
    const base = 'floorplate-' + p.units.length + 'units-option' + (S.opt + 1);
    if (b.dataset.exp === 'dxf') save(G.toDXF(S.res, p), base + '.dxf', 'application/dxf');
    if (b.dataset.exp === 'plan') save(JSON.stringify(G.toPlannerPlan(S.res, p, base), null, 1), base + '.plan.json', 'application/json');
    if (b.dataset.exp === 'svg') save(G.svg(S.res, p, { labels: true }), base + '.svg', 'image/svg+xml');
    if (b.dataset.exp === 'json') save(JSON.stringify({ input: S.res.input, plan: p }, null, 1), base + '.json', 'application/json');
  });

  // ---------------------------------------------------------------- tabs
  let graphReady = false, dataReady = false;
  function showTab(t) {
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    for (const k of ['gen', 'graph', 'data']) $('#tab-' + k).hidden = k !== t;
    if (t === 'graph') {
      if (!graphReady) { graphReady = true; window.KGView.init(K); }
      window.KGView.resize();
      window.KGView.kick();
    }
    if (t === 'data' && !dataReady) { dataReady = true; renderData(); }
    if (t === 'gen') { fitViewIfNeeded(); }
  }
  function fitViewIfNeeded() { if (!S.vb) fitView(); renderPlan(); }
  document.querySelector('.tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) showTab(b.dataset.tab); });

  // ---------------------------------------------------------------- data tab
  function renderData() {
    const s = K.stats;
    const lab = { living: 'Living', bedroom: 'Bedroom', dining: 'Dining', study: 'Study', kitchen: 'Kitchen', toilet: 'Toilet', utility: 'Utility', dress: 'Dress', passage: 'Passage', foyer: 'Foyer', balcony: 'Balcony' };
    let h = '<h2 style="margin-top:0">What the generator learned, and from what</h2><p>Each number here is read from your drawings. Nothing is imported from outside except where it says so.</p>';
    h += '<h2>Units by type</h2><p>Area includes internal walls and balconies. Traced units come from the three plates we traced room by room. Drawn units come from the PIVOT CAD set.</p><div class="scroll"><table><tr><th>Type</th><th class="n">Traced</th><th class="n">Drawn</th><th class="n">Min m²</th><th class="n">Median m²</th><th class="n">Max m²</th><th class="n">Frontage m</th><th class="n">Depth m</th><th class="n">Layouts usable</th></tr>' +
      Object.keys(s.bhk).map((t) => { const b = s.bhk[t]; const n = K.templates.filter((q) => q.type === t).length; return '<tr><td>' + t + '</td><td class="n">' + b.tracedN + '</td><td class="n">' + b.drawnN + '</td><td class="n">' + (b.area.min ?? '–') + '</td><td class="n">' + (b.area.med ?? '–') + '</td><td class="n">' + (b.area.max ?? '–') + '</td><td class="n">' + (b.frontage ?? '–') + '</td><td class="n">' + (b.depth ?? '–') + '</td><td class="n">' + n + '</td></tr>'; }).join('') + '</table></div>';
    h += '<h2>Rooms, from the traced plates</h2><div class="scroll"><table><tr><th>Room</th><th class="n">Count</th><th class="n">Area p10</th><th class="n">Median</th><th class="n">p90</th><th class="n">Short side</th><th class="n">On façade</th><th class="n">Median in CAD labels</th></tr>' +
      Object.keys(lab).filter((t) => s.room[t]).map((t) => { const r = s.room[t]; return '<tr><td>' + lab[t] + '</td><td class="n">' + r.n + '</td><td class="n">' + r.area.p10 + '</td><td class="n">' + r.area.med + '</td><td class="n">' + r.area.p90 + '</td><td class="n">' + r.short.med + '</td><td class="n">' + Math.round(r.lit * 100) + '%</td><td class="n">' + (r.drawnLabels ? r.drawnLabels.areaMed : '–') + '</td></tr>'; }).join('') + '</table></div>';
    const doors = Object.entries(s.door).sort((a, b) => b[1] - a[1]).slice(0, 14);
    h += '<h2>How rooms connect</h2><p>Doors the functional check infers across the traced units, commonest first. Every traced unit is entered through a foyer off a core corridor.</p><div class="scroll"><table><tr><th>Door between</th><th class="n">Seen</th></tr>' + doors.map(([k, v]) => '<tr><td>' + k.replace('|', ' and ') + '</td><td class="n">' + v + '</td></tr>').join('') + '</table></div>';
    h += '<h2>Core</h2><p>Lift bank and stairs are sized from the data: one lift per ' + s.core.unitsPerLift + ' units (median of the traced plates), corridor ' + s.core.corridorWidth + ' m, lift shaft ' + s.core.lift.w.toFixed(2) + ' × ' + s.core.lift.d.toFixed(2) + ' m (' + esc(s.core.lift.why) + '), stair ' + s.core.stair.w + ' × ' + s.core.stair.d + ' m.</p>';
    h += '<h2>Plates</h2><p>Common area (core, corridor, ducts) on the traced plates: ' + Math.round(s.plate.commonShare.min * 100) + '% to ' + Math.round(s.plate.commonShare.max * 100) + '%. Efficiency on the drawn residential plates: ' + Math.round(s.plate.efficiency.p10 * 100) + '% to ' + Math.round(s.plate.efficiency.p90 * 100) + '%.</p><div class="scroll"><table><tr><th>Typology</th><th class="n">Plates</th><th class="n">Median efficiency</th></tr>' + Object.entries(s.plate.efficiencyByTypology).map(([k, v]) => '<tr><td>' + esc(k) + '</td><td class="n">' + v.n + '</td><td class="n">' + Math.round(v.med * 100) + '%</td></tr>').join('') + '</table></div>';
    h += '<h2>Layouts the generator can use</h2><p>' + K.templates.length + ' units are clean enough to warp into new shapes. A drawn unit only gets in if its rooms are named, its programme is complete and every room can be reached from the door.</p><div class="scroll"><table><tr><th>Layout</th><th>Type</th><th class="n">Area m²</th><th class="n">Rooms</th><th>Layer</th></tr>' + K.templates.map((t) => '<tr><td>' + esc(t.name) + '</td><td>' + t.type + '</td><td class="n">' + t.area + '</td><td class="n">' + t.rooms.length + '</td><td>' + t.layer + '</td></tr>').join('') + '</table></div>';
    h += '<h2>Drawn units that did not get in</h2><p>Kept for the statistics, not used as layouts.</p><div class="scroll"><table><tr><th>Unit</th><th>Why</th></tr>' + K.gate.filter((g) => g[1] !== 'admitted').map((g) => '<tr><td>' + esc(g[0]) + '</td><td>' + esc(g[1]) + '</td></tr>').join('') + '</table></div>';
    $('#dataBody').innerHTML = h;
  }

  // ---------------------------------------------------------------- start
  $('#kgCount').textContent = K.meta.counts.plates + ' plates · ' + K.meta.counts.units + ' units · ' + K.meta.counts.templates + ' usable layouts';
  renderPresets();
  renderMix();
  renderVerdict();
  new ResizeObserver(() => { if (!$('#tab-gen').hidden) { fitView(); renderPlan(); } }).observe($('#canvas'));
  fitView();
  run();
  window.FGApp = { S, run, showTab, renderAll };
})();
