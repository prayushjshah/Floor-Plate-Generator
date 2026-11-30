// Knowledge graph explorer: a force layout on a canvas, scoped views, search,
// and a node inspector. window.KGView.init(K) then .focus(id).
(function () {
  'use strict';
  const KIND = {
    plate: ['Floor plate', '#1b62b3', 9], core: ['Core', '#55534b', 7], coreElement: ['Core element', '#9a978c', 4], unit: ['Unit', '#2e9e6b', 6], room: ['Room', '#8fc7aa', 3.2],
    unitType: ['Unit type', '#d9822b', 9], roomType: ['Room type', '#b5478f', 8], typology: ['Typology', '#7a5fd0', 8], rule: ['Rule', '#c2a10a', 4.5], project: ['Project', '#1f9aa8', 6], facade: ['Façade', '#6fa8dc', 5],
  };
  const EDGE = {
    has_core: ['has core', '#55534b'], has_unit: ['has unit', '#2e9e6b'], serves: ['core serves unit', '#d1544c'], shares_wall: ['shares a wall', '#d9822b'], contains: ['contains', '#b9b7ae'],
    door: ['door', '#1f6feb'], adjacent: ['adjacent', '#ccd6cf'], opens_onto: ['opens onto façade', '#6fa8dc'], instance_of: ['is a room type', '#e3d3de'], is_type: ['is unit type', '#efd4b6'],
    is_a: ['is typology', '#cfc6ec'], from_project: ['from project', '#b8e0e4'], needs: ['type needs room', '#efc99b'], door_pattern: ['door pattern', '#9dbff0'], adjacent_pattern: ['adjacent pattern', '#d7c7d2'],
    constrains: ['rule constrains', '#e0d27c'], template_for: ['layout for', '#7fc9a4'], layout_of: ['layout of', '#d5e8dd'], has_facade: ['has façade', '#bcd4ea'],
    rule_formula: ['rule: drives', '#ded49b'], rule_adjacency: ['rule: adjacency', '#ded49b'], rule_threshold: ['rule: threshold', '#ded49b'], rule_influence: ['rule: influence', '#ded49b'], rule_constraint: ['rule: constraint', '#ded49b'],
  };
  const SCOPES = [
    { id: 'map', label: 'How a plate is put together', note: 'Our 3 traced plates, their cores, units, types and rules', f: (n) => (n.layer === 'traced' && ['plate', 'core', 'unit'].includes(n.kind)) || ['unitType', 'roomType'].includes(n.kind) || (n.kind === 'typology' && /slab with end|wing point|quadrant/.test(n.label)) || (n.kind === 'rule' && /^frule/.test(n.id)) },
    { id: 'plates', label: 'All plates and units', note: '23 plates, 154 units, typologies, projects', f: (n) => ['plate', 'unit', 'unitType', 'typology', 'project', 'core'].includes(n.kind) },
    { id: 'rooms', label: 'Every traced room', note: 'Rooms, doors, adjacency, façade', f: (n) => n.layer === 'traced' || n.kind === 'facade' || n.kind === 'roomType' },
    { id: 'rules', label: 'Rules', note: 'PIVOT rule graph: room, unit, floorplate', f: (n) => n.kind === 'rule' || n.kind === 'roomType' },
    { id: 'all', label: 'Everything', note: 'The whole graph', f: () => true },
  ];
  const HIDE_BY_DEFAULT = new Set(['instance_of', 'adjacent', 'layout_of', 'contains']);

  const V = {
    K: null, nodes: [], edges: [], byId: new Map(), scope: 'map', sel: null, offKinds: new Set(), offEdges: new Set(), view: { x: 0, y: 0, k: 1 }, drag: null, alpha: 1, extra: new Set(),
    init(K) {
      this.K = K;
      this.all = K.nodes.map((n) => ({ ...n, x: 0, y: 0, vx: 0, vy: 0 }));
      this.allById = new Map(this.all.map((n) => [n.id, n]));
      this.adj = new Map();
      for (const e of K.edges) {
        (this.adj.get(e.s) || this.adj.set(e.s, []).get(e.s)).push(e);
        (this.adj.get(e.t) || this.adj.set(e.t, []).get(e.t)).push(e);
      }
      for (const k of HIDE_BY_DEFAULT) this.offEdges.add(k);
      this.cv = document.getElementById('gc');
      this.ctx = this.cv.getContext('2d');
      this.tip = document.getElementById('gtip');
      this.bindUI();
      this.applyScope();
      this.info();
    },
    bindUI() {
      const sc = document.getElementById('scope');
      sc.innerHTML = SCOPES.map((s) => '<button data-s="' + s.id + '"' + (s.id === this.scope ? ' class="on"' : '') + '>' + s.label + '<small>' + s.note + '</small></button>').join('');
      sc.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; this.scope = b.dataset.s; this.extra.clear(); [...sc.children].forEach((c) => c.classList.toggle('on', c === b)); this.applyScope(); });
      const q = document.getElementById('gSearch'), res = document.getElementById('gResults');
      q.addEventListener('input', () => {
        const t = q.value.trim().toLowerCase();
        if (t.length < 2) { res.innerHTML = ''; return; }
        const hit = this.all.filter((n) => (n.label + ' ' + (n.type || '') + ' ' + n.id).toLowerCase().includes(t)).slice(0, 40);
        res.innerHTML = hit.map((n) => '<button data-id="' + esc(n.id) + '">' + esc(n.label) + ' <span class="muted">' + KIND[n.kind][0] + '</span></button>').join('') || '<div class="hint">Nothing found.</div>';
      });
      res.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) this.focus(b.dataset.id); });
      document.getElementById('ginfo').addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) this.focus(b.dataset.id); });
      // canvas
      const pos = (e) => { const r = this.cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
      const world = (p) => [(p[0] - this.view.x) / this.view.k, (p[1] - this.view.y) / this.view.k];
      const hit = (p) => {
        const [x, y] = world(p);
        let best = null, bd = 1e9;
        for (const n of this.nodes) { const d = Math.hypot(n.x - x, n.y - y), r = Math.max(this.radius(n), this.radius(n) * 0.75 / this.view.k) + 3 / this.view.k; if (d < r && d < bd) { bd = d; best = n; } }
        return best;
      };
      this.cv.addEventListener('pointerdown', (e) => {
        const p = pos(e), n = hit(p);
        this.cv.setPointerCapture(e.pointerId);
        this.drag = n ? { n, moved: false } : { pan: p, x: this.view.x, y: this.view.y, moved: false };
      });
      this.cv.addEventListener('pointermove', (e) => {
        const p = pos(e);
        if (this.drag) {
          this.drag.moved = true;
          if (this.drag.n) { const w = world(p); this.drag.n.x = w[0]; this.drag.n.y = w[1]; this.drag.n.fx = true; this.alpha = Math.max(this.alpha, 0.25); this.kick(); } else { this.view.x = this.drag.x + p[0] - this.drag.pan[0]; this.view.y = this.drag.y + p[1] - this.drag.pan[1]; this.draw(); }
          return;
        }
        const n = hit(p);
        if (n !== this.hover) { this.hover = n; this.draw(); }
        this.cv.style.cursor = n ? 'pointer' : 'grab';
        if (n) { this.tip.hidden = false; this.tip.textContent = n.label + ' · ' + KIND[n.kind][0]; this.tip.style.left = (p[0] + 12) + 'px'; this.tip.style.top = (p[1] + 12) + 'px'; } else this.tip.hidden = true;
      });
      this.cv.addEventListener('pointerup', (e) => {
        const d = this.drag;
        this.drag = null;
        if (d && !d.moved) {
          if (d.n) this.select(d.n.id); else this.select(null);
        }
        if (d && d.n) d.n.fx = false;
      });
      this.cv.addEventListener('dblclick', (e) => { const n = hit(pos(e)); if (n) this.expand(n.id); });
      this.cv.addEventListener('wheel', (e) => {
        e.preventDefault();
        const p = pos(e), k = Math.exp(-e.deltaY * 0.0012);
        this.view.x = p[0] - (p[0] - this.view.x) * k; this.view.y = p[1] - (p[1] - this.view.y) * k; this.view.k *= k;
        this.draw();
      }, { passive: false });
      new ResizeObserver(() => this.resize()).observe(this.cv);
    },
    resize() {
      const r = this.cv.getBoundingClientRect();
      if (!r.width) return;
      const d = window.devicePixelRatio || 1;
      this.cv.width = r.width * d; this.cv.height = r.height * d;
      this.W = r.width; this.H = r.height; this.dpr = d;
      if (!this.fitted && this.nodes.length) this.fit();
      this.draw();
    },
    radius(n) { return KIND[n.kind][2] * (n.layer === 'drawn' && n.kind === 'unit' ? 0.7 : 1); },
    visibleKinds() { return this.nodes; },
    applyScope(keep) {
      const f = SCOPES.find((s) => s.id === this.scope).f;
      const on = this.all.filter((n) => (f(n) || this.extra.has(n.id)) && !this.offKinds.has(n.kind));
      const ids = new Set(on.map((n) => n.id));
      this.nodes = on;
      this.byId = new Map(on.map((n) => [n.id, n]));
      this.edges = this.K.edges.filter((e) => ids.has(e.s) && ids.has(e.t) && !this.offEdges.has(e.k));
      // the first layout: rings by kind, so the simulation starts untangled
      const placed = on.filter((n) => n.placed);
      if (placed.length < on.length) {
        const R = 40 + Math.sqrt(on.length) * 26;
        on.forEach((n, i) => {
          if (n.placed) return;
          // start next to a placed neighbour when there is one
          const e = (this.adj.get(n.id) || []).find((q) => { const o = this.byId.get(q.s === n.id ? q.t : q.s); return o && o.placed; });
          const o = e && this.byId.get(e.s === n.id ? e.t : e.s);
          const a = i * 2.399963;
          if (o) { n.x = o.x + Math.cos(a) * 30; n.y = o.y + Math.sin(a) * 30; } else { const r = R * Math.sqrt((i + 1) / on.length); n.x = Math.cos(a) * r; n.y = Math.sin(a) * r; }
          n.placed = true;
        });
      }
      this.alpha = 1;
      this.fitted = false;
      this.legends();
      this.settle(on.length > 400 ? 60 : 220);
      this.fit();
      this.kick();
    },
    legends() {
      const countsN = {};
      for (const n of this.all) countsN[n.kind] = (countsN[n.kind] || 0) + 1;
      document.getElementById('legend').innerHTML = Object.keys(KIND).filter((k) => countsN[k]).map((k) => '<label><input type="checkbox" data-k="' + k + '"' + (this.offKinds.has(k) ? '' : ' checked') + '><span class="swatch" style="background:' + KIND[k][1] + '"></span>' + KIND[k][0] + '<small>' + countsN[k] + '</small></label>').join('');
      const countsE = {};
      for (const e of this.K.edges) countsE[e.k] = (countsE[e.k] || 0) + 1;
      document.getElementById('legendE').innerHTML = Object.keys(EDGE).filter((k) => countsE[k]).map((k) => '<label><input type="checkbox" data-e="' + k + '"' + (this.offEdges.has(k) ? '' : ' checked') + '><span class="bar" style="background:' + EDGE[k][1] + '"></span>' + EDGE[k][0] + '<small>' + countsE[k] + '</small></label>').join('');
      if (!this.boundLegend) {
        this.boundLegend = true;
        document.getElementById('legend').addEventListener('change', (e) => { const k = e.target.dataset.k; if (e.target.checked) this.offKinds.delete(k); else this.offKinds.add(k); this.applyScope(); });
        document.getElementById('legendE').addEventListener('change', (e) => { const k = e.target.dataset.e; if (e.target.checked) this.offEdges.delete(k); else this.offEdges.add(k); this.applyScope(); });
      }
    },
    step() {
      const N = this.nodes, a = this.alpha;
      const rep = 700 * a;
      // repulsion on a coarse grid when large
      if (N.length <= 360) {
        for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) {
          const p = N[i], q = N[j];
          let dx = p.x - q.x, dy = p.y - q.y, d2 = dx * dx + dy * dy;
          if (d2 < 1) { dx = (i % 2) - 0.5; dy = (j % 2) - 0.5; d2 = 1; }
          const f = rep / d2;
          p.vx += dx * f; p.vy += dy * f; q.vx -= dx * f; q.vy -= dy * f;
        }
      } else {
        const cell = 90, grid = new Map();
        for (const n of N) { const k = Math.floor(n.x / cell) + ':' + Math.floor(n.y / cell); (grid.get(k) || grid.set(k, []).get(k)).push(n); }
        for (const [k, list] of grid) {
          const [cx, cy] = k.split(':').map(Number);
          for (let ax = -1; ax <= 1; ax++) for (let ay = -1; ay <= 1; ay++) {
            const o = grid.get((cx + ax) + ':' + (cy + ay));
            if (!o) continue;
            for (const p of list) for (const q of o) {
              if (p === q) continue;
              const dx = p.x - q.x, dy = p.y - q.y, d2 = dx * dx + dy * dy + 1, f = rep / d2 * 0.5;
              p.vx += dx * f; p.vy += dy * f;
            }
          }
        }
      }
      for (const e of this.edges) {
        const p = this.byId.get(e.s), q = this.byId.get(e.t);
        if (!p || !q) continue;
        const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 1;
        const rest = ['instance_of', 'is_type', 'needs', 'constrains', 'is_a', 'door_pattern', 'adjacent_pattern'].includes(e.k) ? 90 : e.k === 'door' || e.k === 'adjacent' ? 26 : 46;
        const strong = ['instance_of', 'needs', 'door_pattern', 'adjacent_pattern'].includes(e.k) ? 0.012 : 0.05;
        const f = (d - rest) * strong * a / d;
        p.vx += dx * f; p.vy += dy * f; q.vx -= dx * f; q.vy -= dy * f;
      }
      let cx = 0, cy = 0;
      for (const n of N) { cx += n.x; cy += n.y; }
      cx /= N.length || 1; cy /= N.length || 1;
      for (const n of N) {
        n.vx -= (n.x - cx) * 0.03 * a; n.vy -= (n.y - cy) * 0.03 * a;
        const sp = Math.hypot(n.vx, n.vy);
        if (sp > 24) { n.vx *= 24 / sp; n.vy *= 24 / sp; }
        if (!n.fx) { n.x += n.vx; n.y += n.vy; }
        n.vx *= 0.72; n.vy *= 0.72;
      }
      this.alpha *= 0.985;
    },
    settle(n) { for (let i = 0; i < n; i++) this.step(); },
    kick() {
      if (this.running) return;
      this.running = true;
      const loop = () => {
        if (this.alpha < 0.015 || document.getElementById('tab-graph').hidden) { this.running = false; this.draw(); return; }
        this.step();
        this.draw();
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    },
    fit() {
      if (!this.W || !this.nodes.length) return;
      const xs = this.nodes.map((n) => n.x).sort((p, q) => p - q), ys = this.nodes.map((n) => n.y).sort((p, q) => p - q);
      const cut = Math.floor(xs.length * 0.01);
      const a = xs[cut], b = xs[xs.length - 1 - cut], c = ys[cut], d = ys[ys.length - 1 - cut];
      const k = Math.min(this.W / (b - a + 80), this.H / (d - c + 80), 2.2);
      this.view = { k, x: this.W / 2 - k * (a + b) / 2, y: this.H / 2 - k * (c + d) / 2 };
      this.fitted = true;
    },
    draw() {
      const g = this.ctx;
      if (!g || !this.W) return;
      const { k, x, y } = this.view, d = this.dpr;
      g.setTransform(d, 0, 0, d, 0, 0);
      g.clearRect(0, 0, this.W, this.H);
      g.translate(x, y); g.scale(k, k);
      const sel = this.sel;
      const near = sel ? new Set((this.adj.get(sel) || []).flatMap((e) => [e.s, e.t])) : null;
      for (const e of this.edges) {
        const p = this.byId.get(e.s), q = this.byId.get(e.t);
        const on = sel && (e.s === sel || e.t === sel);
        g.globalAlpha = sel ? (on ? 1 : 0.12) : 0.75;
        g.strokeStyle = (EDGE[e.k] || ['', '#ccc'])[1];
        g.lineWidth = (on ? 1.8 : 0.9) / Math.max(k, 0.5);
        g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(q.x, q.y); g.stroke();
      }
      for (const n of this.nodes) {
        const dim = sel && n.id !== sel && !near.has(n.id);
        g.globalAlpha = dim ? 0.2 : 1;
        g.fillStyle = KIND[n.kind][1];
        const r = Math.max(this.radius(n), this.radius(n) * 0.75 / k);
        g.beginPath(); g.arc(n.x, n.y, r, 0, 6.2832); g.fill();
        if (n.id === sel || n === this.hover) { g.strokeStyle = '#1f2126'; g.lineWidth = 1.6 / k; g.stroke(); }
      }
      // labels: big nodes always, others on zoom or selection
      g.textAlign = 'center'; g.textBaseline = 'top';
      for (const n of this.nodes) {
        const big = ['plate', 'unitType', 'roomType', 'typology', 'core'].includes(n.kind) && (n.layer !== 'drawn' || k > 0.9);
        const isNear = sel && (n.id === sel || near.has(n.id));
        if (!(big && (!sel || isNear)) && !(k > 1.6 && n.kind !== 'room') && !isNear && n !== this.hover && !(k > 3)) continue;
        const fs = 11 / k;
        g.font = (n.id === sel ? '600 ' : '') + fs + 'px Inter, Segoe UI, Arial';
        g.globalAlpha = 1;
        const t = n.label.length > 34 ? n.label.slice(0, 33) + '…' : n.label;
        g.lineWidth = 3 / k; g.strokeStyle = 'rgba(255,255,255,.92)';
        g.strokeText(t, n.x, n.y + Math.max(this.radius(n), this.radius(n) * 0.75 / k) + 2 / k);
        g.fillStyle = '#1f2126';
        g.fillText(t, n.x, n.y + Math.max(this.radius(n), this.radius(n) * 0.75 / k) + 2 / k);
      }
      g.globalAlpha = 1;
    },
    expand(id) {
      // bring a node's whole neighbourhood onto the canvas
      for (const e of this.adj.get(id) || []) { this.extra.add(e.s); this.extra.add(e.t); }
      if (id.startsWith('unit:')) { for (const k of ['contains', 'door']) this.offEdges.delete(k); }
      this.applyScopeKeep(id);
    },
    applyScopeKeep(id) {
      const v = { ...this.view };
      this.applyScope();
      this.view = v;
      this.select(id);
    },
    focus(id) {
      if (!this.allById.has(id)) return;
      if (!this.byId.has(id)) this.extra.add(id);
      this.offKinds.delete(this.allById.get(id).kind);
      if (!this.byId.has(id)) this.applyScope();
      this.select(id);
      const n = this.byId.get(id);
      if (n && this.W) { this.view.x = this.W / 2 - n.x * this.view.k; this.view.y = this.H / 2 - n.y * this.view.k; }
      this.draw();
    },
    select(id) { this.sel = id; this.info(); this.draw(); },
    info() {
      const el = document.getElementById('ginfo');
      if (!this.sel) {
        const m = this.K.meta;
        el.innerHTML = '<section><h3>What this graph holds</h3><p class="hint" style="margin-top:0">Click a node to see what it is connected to. Double-click to bring its neighbours onto the canvas. Scroll to zoom, drag to move.</p>' +
          '<dl class="kv" style="margin-top:10px"><dt>Plates</dt><dd>' + m.counts.plates + '</dd><dt>Units</dt><dd>' + m.counts.units + '</dd><dt>Sized room labels</dt><dd>' + m.counts.roomLabels.toLocaleString('en') + '</dd><dt>Unit layouts</dt><dd>' + m.counts.templates + ' clean enough to generate from</dd><dt>Nodes / links</dt><dd>' + this.K.nodes.length + ' / ' + this.K.edges.length + '</dd></dl></section>' +
          '<section><h3>Layers, most certain first</h3>' + Object.entries(m.layers).map(([k, v]) => '<p class="hint" style="margin:0 0 6px"><b style="color:var(--ink)">' + k + '</b>: ' + esc(v) + '</p>').join('') + '</section>';
        return;
      }
      const n = this.allById.get(this.sel);
      const skip = new Set(['id', 'kind', 'label', 'x', 'y', 'vx', 'vy', 'placed', 'fx', 'layer']);
      const rows = Object.entries(n).filter(([k, v]) => !skip.has(k) && v !== null && v !== undefined && v !== '' && typeof v !== 'object');
      const names = { area: 'Area (m²)', short: 'Short side (m)', long: 'Long side (m)', facade: 'Façade (m)', w: 'Width (m)', d: 'Depth (m)', rooms: 'Rooms', works: 'Passes checks', entry: 'Entered through', type: 'Type', units: 'Units', lifts: 'Lifts', stairs: 'Stairs', efficiency: 'Efficiency', desc: 'What it does', source: 'Source', note: 'Note', carpet: 'Carpet (m²)', sqft: 'Stated carpet (sqft)', frontage: 'Frontage (m)', depth: 'Depth (m)', namedShare: 'Rooms named', coreArea: 'Core (m²)', unitShare: 'Units share of plate', length: 'Length (m)', width: 'Width (m)', program: 'Programme', value: 'Value', scale: 'Scale', group: 'Group', unit: 'Unit' };
      let h = '<section><div class="typ">' + esc(n.label) + '<span class="ltag">' + KIND[n.kind][0] + '</span>' + (n.layer ? '<span class="ltag">' + n.layer + '</span>' : '') + '</div><dl class="kv">' +
        rows.map(([k, v]) => '<dt>' + (names[k] || k) + '</dt><dd>' + (k === 'unit' && String(v).startsWith('unit:') ? '<button class="link" data-id="' + esc(v) + '">' + esc(this.allById.get(v).label) + '</button>' : esc(String(v === true ? 'yes' : v === false ? 'no' : v))) + '</dd>').join('') + '</dl>';
      if (n.limits) h += '<p class="hint">Takes ' + n.limits.min + ' to ' + n.limits.max + ' units a core. Fewer: ' + esc(n.limits.minWhy) + '. More: ' + esc(n.limits.maxWhy) + '.</p>';
      h += '</section><section><h3>Connected to</h3>';
      const groups = new Map();
      for (const e of this.adj.get(n.id) || []) {
        const other = e.s === n.id ? e.t : e.s;
        const key = (EDGE[e.k] || [e.k])[0];
        (groups.get(key) || groups.set(key, []).get(key)).push({ other, e });
      }
      for (const [key, list] of [...groups].sort((a, b) => a[1].length - b[1].length)) {
        h += '<div class="nbh">' + key + ' · ' + list.length + '</div>';
        for (const { other, e } of list.slice(0, 40)) {
          const o = this.allById.get(other);
          const extra = e.len ? ' · ' + e.len + ' m' : e.n ? ' · seen ' + e.n + '×' : e.avg ? ' · ' + e.avg + ' on average' : e.via ? ' · through ' + e.via : '';
          h += '<button class="nb" data-id="' + esc(other) + '">' + esc(o.label) + '<span class="muted">' + esc(extra) + '</span></button>';
          if (e.note) h += '<div class="hint" style="margin:0 4px 4px">' + esc(e.note) + '</div>';
        }
        if (list.length > 40) h += '<div class="hint">and ' + (list.length - 40) + ' more</div>';
      }
      el.innerHTML = h + '</section>';
    },
  };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  window.KGView = V;
})();
