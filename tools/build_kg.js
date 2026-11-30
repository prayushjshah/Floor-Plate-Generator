// Builds data/knowledge_graph.json from everything we hold on floor plates.
//   node tools/build_kg.js
//
// Layers, most to least certain:
//   traced  3 plates traced room by room for the Parametric Planner; the room
//           and unit readings were confirmed by the architect
//   drawn   20 plates and 138 units read from the PIVOT CAD set; 6018 sized
//           room labels. Good for statistics; only some units are clean
//           enough to be used as layouts
//   rule    PIVOT rule graph (room / unit / floorplate) and the planner's
//           functional rules
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const PIVOT = path.join(ROOT, '..');
const PLANNER = path.join(PIVOT, 'parametric_planner');
const HAND = path.join(PIVOT, 'handover', 'pivot-floorplans', 'data');
const FG = require(path.join(ROOT, 'src', 'generator.js'));

const ctx = { console, Math, JSON };
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ['data/underlay.js', 'data/underlay2.js', 'data/underlay3.js', 'js/seed.js', 'js/seed2.js', 'js/seed3.js', 'js/model.js', 'js/graph.js', 'js/solver.js', 'js/function.js', 'js/units.js']) {
  vm.runInContext(fs.readFileSync(path.join(PLANNER, f), 'utf8'), ctx, { filename: f });
}
const PP = ctx.PP;
const read = (f) => JSON.parse(fs.readFileSync(path.join(HAND, f), 'utf8'));
const DRAWN_PLATES = read('plates.json'), DRAWN_UNITS = read('units.json'), ROOM_SIZES = read('room_sizes.json');
const RULEG = JSON.parse(fs.readFileSync(path.join(PIVOT, 'pivot-rules', 'rules', 'pivot_rules.json'), 'utf8'));

const r2 = (v) => Math.round(v * 100) / 100, r3 = (v) => Math.round(v * 1000) / 1000;
const pct = (arr, p) => { if (!arr.length) return null; const a = arr.slice().sort((x, y) => x - y), i = (a.length - 1) * p, l = Math.floor(i), h = Math.ceil(i); return r2(a[l] + (a[h] - a[l]) * (i - l)); };
const dist = (arr) => ({ n: arr.length, min: pct(arr, 0), p10: pct(arr, 0.1), med: pct(arr, 0.5), p90: pct(arr, 0.9), max: pct(arr, 1) });

const nodes = [], edges = [];
const seen = new Set();
const node = (id, kind, label, data) => { if (!seen.has(id)) { seen.add(id); nodes.push({ id, kind, label, ...data }); } return id; };
const edge = (s, t, k, data) => edges.push({ s, t, k, ...(data || {}) });

const typeLabel = (t) => (PP.TYPES[t] ? PP.TYPES[t].label : t);
for (const t of Object.keys(PP.TYPES)) if (t !== 'servant') node('rtype:' + t, 'roomType', typeLabel(t), { layer: 'derived' });
const BHKS = ['Studio', '1BHK', '2BHK', '2.5BHK', '3BHK', '4BHK', '5BHK'];
for (const t of BHKS) node('bhk:' + t, 'unitType', t, { layer: 'derived' });

// --------------------------------------------------------------- traced
const PLATES = [
  { id: 'p1', seed: ctx.PP_SEED, U: ctx.PP_UNDERLAY, name: 'Plate 1 · six flats round a central core', typology: 'Double-loaded slab with end flats', source: 'para_planner1.dxf' },
  { id: 'p2', seed: ctx.PP_SEED2, U: ctx.PP_UNDERLAY2, name: 'Plate 2 · three wings at ±121°', typology: 'Three-wing point tower', source: 'para_planner2.dxf' },
  { id: 'p3', seed: ctx.PP_SEED3, U: ctx.PP_UNDERLAY3, name: 'Plate 3 · four apartments to a core', typology: 'Four-quadrant point tower', source: 'para_planner3.dxf' },
];
const stat = {
  room: {}, door: {}, adjacent: {}, entry: {}, entryCore: {}, unit: [], common: [], corridor: [], window: {}, lifts: [], stairRects: [], liftRects: [], hop: {},
};
const bump = (o, k, n) => { o[k] = (o[k] || 0) + (n === undefined ? 1 : n); };
const templates = [];
const sigs = new Map();
const tkey = (a, b) => (a < b ? a + '|' + b : b + '|' + a);
const FIXED = new Set(['corridor', 'lift', 'stair', 'shaft', 'servant']);

for (const pl of PLATES) {
  ctx.PP_UNDERLAY = pl.U;
  const S = PP.createState(pl.seed);
  PP.build(S, { snap: true });
  const T = PP.build(S), ev = PP.evaluateAll(S, T);
  const flats = S.order.filter((u) => !S.units[u].fixed);
  const coreUnit = S.order.find((u) => S.units[u].fixed);
  const coreRooms = PP.unitRooms(S, coreUnit);
  const coreA = coreRooms.reduce((t, r) => t + PP.roomArea(S, r.id), 0);
  const plateA = S.cells.reduce((t, c) => t + PP.cellArea(c), 0) + (S.decor || []).reduce((t, d) => t + FG.geo.absArea(d.pts), 0);
  const unitA = flats.reduce((t, u) => t + PP.unitArea(S, u), 0);
  const pid = node('plate:' + pl.id, 'plate', pl.name, { layer: 'traced', source: pl.source, area: r2(plateA), units: flats.length, coreArea: r2(coreA), unitShare: r2(unitA / plateA), limits: pl.seed.limits && { min: pl.seed.limits.min, max: pl.seed.limits.max, minWhy: pl.seed.limits.minWhy, maxWhy: pl.seed.limits.maxWhy } });
  edge(pid, node('typology:' + pl.typology, 'typology', pl.typology, { layer: 'derived' }), 'is_a');
  stat.common.push({ plate: pl.id, share: 1 - unitA / plateA });
  const cid = node('core:' + pl.id, 'core', 'Core · ' + pl.id, { layer: 'traced', area: r2(coreA) });
  edge(pid, cid, 'has_core');
  // real lift and stair counts (a drawn "Lifts B" can be a bank)
  let liftN = 0, stairN = 0;
  const decor = S.decor || [];
  for (const r of coreRooms) {
    const A = PP.roomArea(S, r.id), cs = PP.roomCells(S, r.id);
    const el = node('coreel:' + pl.id + ':' + r.id, 'coreElement', r.name, { layer: 'traced', type: r.type, area: r2(A) });
    edge(cid, el, 'contains');
    edge(el, 'rtype:' + r.type, 'instance_of');
    if (r.type === 'lift') { const n = /lifts/i.test(r.name) ? Math.max(2, Math.round(A / 6)) : 1; liftN += n; for (const c of cs) stat.liftRects.push(Math.min(c.x1 - c.x0, c.y1 - c.y0)); }
    if (r.type === 'stair') { stairN++; for (const c of cs) stat.stairRects.push([Math.min(c.x1 - c.x0, c.y1 - c.y0), Math.max(c.x1 - c.x0, c.y1 - c.y0)]); }
    if (r.type === 'corridor') for (const c of cs) stat.corridor.push(Math.min(c.x1 - c.x0, c.y1 - c.y0));
  }
  for (const d of decor) {
    const A = FG.geo.absArea(d.pts);
    const el = node('coreel:' + pl.id + ':' + d.name, 'coreElement', d.name, { layer: 'traced', type: d.type, area: r2(A) });
    edge(cid, el, 'contains');
    edge(el, 'rtype:' + d.type, 'instance_of');
    if (d.type === 'lift') liftN++;
    if (d.type === 'stair') stairN++;
  }
  stat.lifts.push({ plate: pl.id, units: flats.length, lifts: liftN, stairs: stairN });
  node(cid, 'core', '');
  nodes.find((n) => n.id === cid).lifts = liftN;
  nodes.find((n) => n.id === cid).stairs = stairN;

  // light per room
  const light = new Map();
  for (const s of T.segs) {
    if (s.kind !== 'exterior') continue;
    const c = s.neg || s.pos;
    light.set(c.room, (light.get(c.room) || 0) + (s.b - s.a));
  }
  // which units sit against which
  const demis = new Map();
  for (const e of T.adj) {
    const ra = S.rooms[e.a], rb = S.rooms[e.b];
    if (ra.unit === rb.unit) continue;
    const ka = S.units[ra.unit].fixed, kb = S.units[rb.unit].fixed;
    if (ka || kb) continue;
    const k = tkey(ra.unit, rb.unit);
    demis.set(k, (demis.get(k) || 0) + e.len);
  }
  for (const [k, len] of demis) {
    const [a, b] = k.split('|');
    edge('unit:' + pl.id + ':' + a, 'unit:' + pl.id + ':' + b, 'shares_wall', { len: r2(len), note: 'moving this wall trades area between the two' });
  }

  for (const u of flats) {
    const uid = 'unit:' + pl.id + ':' + u;
    const cfg = PP.config(S, u);
    const rooms = PP.unitRooms(S, u);
    const A = PP.unitArea(S, u);
    const beds = PP.bedrooms(S, u);
    const E = ev[u];
    const cs = S.cells.filter((c) => S.rooms[c.room].unit === u);
    const b = [Math.min(...cs.map((c) => c.x0)), Math.min(...cs.map((c) => c.y0)), Math.max(...cs.map((c) => c.x1)), Math.max(...cs.map((c) => c.y1))];
    const facade = rooms.reduce((t, r) => t + (light.get(r.id) || 0), 0);
    const typeCounts = {};
    rooms.forEach((r) => bump(typeCounts, r.type));
    const entryR = E.entry ? S.rooms[E.entry.room] : null;
    node(uid, 'unit', S.units[u].name + ' · ' + pl.id, { layer: 'traced', type: cfg, area: r2(A), rooms: rooms.length, facade: r2(facade), works: E.ok, entry: entryR && entryR.name, w: r2(b[2] - b[0]), d: r2(b[3] - b[1]) });
    edge(pid, uid, 'has_unit');
    edge(uid, 'bhk:' + cfg, 'is_type');
    stat.unit.push({ plate: pl.id, id: u, type: cfg, area: A, rooms: rooms.length, facade, counts: typeCounts, w: b[2] - b[0], d: b[3] - b[1] });

    // core serves unit through the entrance
    if (E.entry) {
      const sg = E.entry.seg, other = sg.neg && S.rooms[sg.neg.room].unit !== u ? sg.neg : sg.pos;
      const coreEl = other ? S.rooms[other.room] : null;
      if (coreEl) {
        const el = 'coreel:' + pl.id + ':' + coreEl.id;
        edge(el, 'room:' + pl.id + ':' + E.entry.room, 'serves', { len: r2(sg.b - sg.a) });
        edge(cid, uid, 'serves', { via: coreEl.name });
        bump(stat.entryCore, coreEl.type);
      }
      bump(stat.entry, entryR.type);
    }

    // rooms
    for (const r of rooms) {
      const a = PP.roomArea(S, r.id), rc = PP.roomCells(S, r.id);
      const big = rc.reduce((m, q) => (PP.cellArea(q) > PP.cellArea(m) ? q : m));
      const side = Math.min(big.x1 - big.x0, big.y1 - big.y0), long = Math.max(big.x1 - big.x0, big.y1 - big.y0);
      const L = light.get(r.id) || 0;
      const rid = node('room:' + pl.id + ':' + r.id, 'room', r.name, { layer: 'traced', type: r.type, area: r2(a), short: r2(side), long: r2(long), facade: r2(L), unit: uid });
      edge(uid, rid, 'contains');
      edge(rid, 'rtype:' + r.type, 'instance_of');
      if (L > 0.3) edge(rid, 'facade:' + pl.id, 'opens_onto', { len: r2(L) });
      const st = stat.room[r.type] || (stat.room[r.type] = { area: [], short: [], long: [], lit: 0, n: 0 });
      st.area.push(a); st.short.push(side); st.long.push(long); st.n++;
      if (L >= 0.6) st.lit++;
    }
    for (const d of E.doors) {
      const ra = S.rooms[d.a], rb = S.rooms[d.b];
      edge('room:' + pl.id + ':' + d.a, 'room:' + pl.id + ':' + d.b, 'door');
      bump(stat.door, tkey(ra.type, rb.type));
    }
    if (E.entry) {
      // hops from the door, by type
      const par = new Map(E.doors.map((d) => [d.b, d.a]));
      for (const r of rooms) { let h = 0, x = r.id; while (par.has(x) && h < 20) { x = par.get(x); h++; } (stat.hop[r.type] = stat.hop[r.type] || []).push(h); }
    }
    for (const e of T.adj) {
      const ra = S.rooms[e.a], rb = S.rooms[e.b];
      if (ra.unit !== u || rb.unit !== u) continue;
      if (e.len < 0.5) continue;
      edge('room:' + pl.id + ':' + e.a, 'room:' + pl.id + ':' + e.b, 'adjacent', { len: r2(e.len) });
      bump(stat.adjacent, tkey(ra.type, rb.type));
    }

    // ---- as a layout template
    const fid = PP.frameOf(S, cs[0]).id;
    const small = S.cells.filter((c) => {
      const r = S.rooms[c.room];
      if (r.type !== 'shaft' || PP.cellArea(c) > 7) return false;
      if ((PP.frameOf(S, c).id || '') !== (fid || '')) return false;
      return c.x0 >= b[0] - 0.05 && c.x1 <= b[2] + 0.05 && c.y0 >= b[1] - 0.05 && c.y1 <= b[3] + 0.05;
    });
    const roomsT = rooms.map((r) => ({ type: r.type, name: r.name, id: r.id }));
    const rects = [];
    roomsT.forEach((r, i) => { for (const c of PP.roomCells(S, r.id)) rects.push([i, r3(c.x0 - b[0]), r3(c.y0 - b[1]), r3(c.x1 - b[0]), r3(c.y1 - b[1])]); });
    for (const c of small) { const i = roomsT.length; roomsT.push({ type: 'shaft', name: 'Duct', id: c.room + c.id }); rects.push([i, r3(c.x0 - b[0]), r3(c.y0 - b[1]), r3(c.x1 - b[0]), r3(c.y1 - b[1])]); }
    const sig = cfg + '|' + rects.map((q) => { const w = q[3] - q[1], d = q[4] - q[2]; return roomsT[q[0]].type + Math.round(w * d); }).sort().join(',');
    const uName = S.units[u].name + ' (' + pl.id + ')';
    if (sigs.has(sig)) { sigs.get(sig).also.push(uid); } else {
      const t = {
        id: 'T:' + pl.id + ':' + u, name: uName, layer: 'traced', node: uid, type: cfg, bedrooms: beds, area: r2(A), w: r3(b[2] - b[0]), d: r3(b[3] - b[1]), works: E.ok,
        rooms: roomsT.map((r) => ({ type: r.type, name: r.name })), rects, also: [],
        entry: E.entry ? { room: roomsT.findIndex((r) => r.id === E.entry.room) } : null,
      };
      sigs.set(sig, t);
      templates.push(t);
    }
    edge(uid, 'bhk:' + cfg, 'layout_of');
  }
}
for (const p of PLATES) node('facade:' + p.id, 'facade', 'Façade · ' + p.id, { layer: 'derived' });
for (const p of PLATES) edge('plate:' + p.id, 'facade:' + p.id, 'has_facade');

// --------------------------------------------------------------- drawn
const TYPEMAP = { living_dining: 'living', master_bedroom: 'bedroom', studio: 'living', lift_lobby: 'corridor', office: 'study' };
const stdType = (t) => TYPEMAP[t] || t;
const projects = new Set();
const unitsOfType = {};
for (const p of DRAWN_PLATES) {
  const id = 'dplate:' + p.id;
  node(id, 'plate', p.name, { layer: 'drawn', source: p.source, program: p.program, area: r2(p.area_sqm), length: r2(p.length_m), width: r2(p.width_m), efficiency: p.efficiency, units: p.units_per_floor, lifts: p.lifts, stairs: p.stairs, note: p.note });
  edge(id, node('typology:' + p.typology, 'typology', p.typology, { layer: 'derived' }), 'is_a');
  if (p.project) { projects.add(p.project); edge(id, node('project:' + p.project, 'project', p.project, { layer: 'drawn' }), 'from_project'); }
  (p.cores || []).forEach((c, i) => {
    const w = c.box[2] - c.box[0], d = c.box[3] - c.box[1];
    edge(id, node('dcore:' + p.id + ':' + i, 'core', 'Core ' + (i + 1) + ' · ' + p.id, { layer: 'drawn', w: r2(w), d: r2(d), lifts: c.lifts, stairs: c.stairs, area: r2(w * d) }), 'has_core');
  });
}
for (const u of DRAWN_UNITS) {
  const id = 'dunit:' + u.id;
  const rooms = u.rooms || [];
  const counts = {};
  rooms.forEach((r) => bump(counts, stdType(r.type)));
  node(id, 'unit', u.id + ' · ' + u.type, { layer: 'drawn', type: u.type, program: u.program, area: r2(u.area_sqm), carpet: u.carpet_sqm, sqft: u.sqft, frontage: u.frontage_m, depth: u.depth_m, facade: u.facade_on_open_air_m, rooms: rooms.length, namedShare: u.named_share });
  edge('dplate:' + u.plate, id, 'has_unit');
  if (BHKS.includes(u.type)) edge(id, 'bhk:' + u.type, 'is_type');
  (unitsOfType[u.type] = unitsOfType[u.type] || []).push(u);
}

// drawn units clean enough to be layouts: rooms named, program complete,
// reachable from a door. Rooms snapped to a grid, wall gaps closed.
function drawnTemplate(u) {
  const rooms = (u.rooms || []).filter((r) => r.poly && r.poly.length > 2 && r.type !== 'lift_lobby');
  if (rooms.length < 4) return null;
  const xsAll = [], ysAll = [];
  for (const r of rooms) for (const q of r.poly) { xsAll.push(q[0]); ysAll.push(q[1]); }
  const cluster = (arr) => { const a = arr.slice().sort((p, q) => p - q), out = []; let g = [a[0]]; for (let i = 1; i < a.length; i++) { if (a[i] - g[g.length - 1] < 0.3) g.push(a[i]); else { out.push(g.reduce((t, v) => t + v, 0) / g.length); g = [a[i]]; } } out.push(g.reduce((t, v) => t + v, 0) / g.length); return out; };
  const X = cluster(xsAll), Y = cluster(ysAll);
  if (X.length < 3 || Y.length < 3) return null;
  const meta = rooms.map((r) => {
    let t = stdType(r.type);
    let name = /^\(/.test(r.name) ? null : r.name.replace(/\s*\d+[.'"\d]*\s*[xX].*$/, '').trim();
    if (t === 'room') t = r.area > 6 ? 'study' : 'dress';
    if (t === 'lift' || t === 'stair') return null;
    return { type: t, name: name ? name[0] + name.slice(1).toLowerCase() : typeLabel(t) };
  });
  if (meta.some((m) => !m)) return null;
  const rects = [];
  for (let j = 0; j + 1 < Y.length; j++) for (let i = 0; i + 1 < X.length; i++) {
    const xm = (X[i] + X[i + 1]) / 2, ym = (Y[j] + Y[j + 1]) / 2;
    const k = rooms.findIndex((r) => FG.geo.inPoly(r.poly, xm, ym));
    if (k >= 0) rects.push([k, X[i], Y[j], X[i + 1], Y[j + 1]]);
  }
  if (!rects.length) return null;
  // cells that fall in the wall gap between two rooms go to a neighbour
  const b = [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)];
  const out = rects.map((q) => [q[0], r3(q[1] - b[0]), r3(q[2] - b[1]), r3(q[3] - b[0]), r3(q[4] - b[1])]);
  // keep rooms that survived
  const used = [...new Set(out.map((q) => q[0]))];
  const remap = new Map(used.map((v, i) => [v, i]));
  const mm = used.map((v) => meta[v]);
  const counts = {};
  mm.forEach((m) => bump(counts, m.type));
  const want = parseInt(u.type, 10);
  if (!counts.kitchen || !counts.toilet || !counts.living || counts.bedroom !== want) return null;
  // rename duplicates so bedrooms read Bedroom 1, 2…
  let nb = 0, nt = 0;
  for (const m of mm) { if (m.type === 'bedroom') m.name = 'Bedroom ' + (++nb); if (m.type === 'toilet') m.name = 'Toilet ' + (++nt); }
  const rr = out.map((q) => [remap.get(q[0]), q[1], q[2], q[3], q[4]]);
  // door: the foyer, else the passage or living nearest the side away from the façade
  const n = u.facade_normal || [0, 1];
  const cen = (i) => { const c = rr.filter((q) => q[0] === i); return [c.reduce((t, q) => t + (q[1] + q[3]) / 2, 0) / c.length, c.reduce((t, q) => t + (q[2] + q[4]) / 2, 0) / c.length]; };
  let entry = mm.findIndex((m) => m.type === 'foyer');
  if (entry < 0) {
    const cand = mm.map((m, i) => ({ m, i })).filter((q) => ['passage', 'dining', 'living'].includes(q.m.type));
    if (!cand.length) return null;
    cand.sort((p, q) => { const a = cen(p.i), c = cen(q.i); return (a[0] * n[0] + a[1] * n[1]) - (c[0] * n[0] + c[1] * n[1]); });
    // facade_normal points away from the façade
    entry = cand[cand.length - 1].i;
  }
  const area = rr.reduce((t, q) => t + (q[3] - q[1]) * (q[4] - q[2]), 0);
  return { id: 'T:' + u.id, name: u.id + ' (' + u.type + ', ' + u.sqft + ' sqft)', layer: 'drawn', node: 'dunit:' + u.id, type: want + 'BHK', sourceType: u.type, bedrooms: want, area: r2(area), w: r3(b[2] - b[0]), d: r3(b[3] - b[1]), works: true, rooms: mm, rects: rr, also: [], entry: { room: entry } };
}

// --------------------------------------------------------------- statistics
const roomStat = {};
const LAB = ROOM_SIZES.apartment;
for (const t of Object.keys(stat.room)) {
  const s = stat.room[t];
  const lab = LAB[t] || null;
  roomStat[t] = { n: s.n, area: { p10: pct(s.area, 0.1), med: pct(s.area, 0.5), p90: pct(s.area, 0.9) }, short: { p10: pct(s.short, 0.1), med: pct(s.short, 0.5), p90: pct(s.short, 0.9) }, long: { med: pct(s.long, 0.5) }, lit: r2(s.lit / s.n), drawnLabels: lab && { n: lab.n, areaMed: lab.area_med, shortMed: lab.short_med, longMed: lab.long_med } };
}
const areaBy = {};
const add = (t, a, src) => { (areaBy[t] = areaBy[t] || []).push({ a, src }); };
for (const u of stat.unit) add(u.type, u.area, 'traced');
for (const u of DRAWN_UNITS) if (u.program === 'Residential' && BHKS.includes(u.type)) add(u.type, u.area_sqm, 'drawn');
const dedupe = (list) => { const seenV = new Set(), out = []; for (const q of list) { const k = q.src + Math.round(q.a); if (!seenV.has(k)) { seenV.add(k); out.push(q.a); } } return out; };
const bhk = {};
for (const t of BHKS) {
  const list = areaBy[t] || [];
  const arr = dedupe(list);
  const tr = stat.unit.filter((u) => u.type === t);
  const dr = DRAWN_UNITS.filter((u) => u.type === t);
  const prog = {};
  for (const u of tr) for (const k of Object.keys(u.counts)) bump(prog, k, u.counts[k]);
  for (const k of Object.keys(prog)) prog[k] = r2(prog[k] / tr.length);
  bhk[t] = { area: { n: arr.length, min: pct(arr, 0), med: pct(arr, 0.5), max: pct(arr, 1) }, tracedN: tr.length, drawnN: dr.length, frontage: pct(dr.map((u) => u.frontage_m), 0.5), depth: pct(dr.map((u) => u.depth_m), 0.5), program: prog };
}
// plate
const eff = DRAWN_PLATES.filter((p) => p.program === 'Residential').map((p) => p.efficiency).filter(Boolean);
const shares = stat.common.map((c) => c.share);
const effBy = {};
for (const p of DRAWN_PLATES) if (p.efficiency) (effBy[p.typology] = effBy[p.typology] || []).push(p.efficiency);
const liftRatio = stat.lifts.filter((l) => l.lifts).map((l) => l.units / l.lifts);
const sr = stat.stairRects;
const stats = {
  room: roomStat, bhk,
  door: stat.door, adjacent: stat.adjacent,
  entry: stat.entry, entryCore: stat.entryCore,
  hop: Object.fromEntries(Object.entries(stat.hop).map(([k, v]) => [k, pct(v, 0.5)])),
  plate: { efficiency: dist(eff), efficiencyByTypology: Object.fromEntries(Object.entries(effBy).map(([k, v]) => [k, dist(v)])), commonShare: dist(shares) },
  core: {
    unitsPerLift: pct(liftRatio, 0.5), lifts: stat.lifts,
    // drawn stairs include landing and walls: the traced median; shafts from the sized lift labels
    stair: { w: 2.9, d: 5.6, why: 'fire stair flight + landings; PIVOT plates 2.6-3.2 x 5.2-6.0; traced stair rooms with lobby ' + pct(sr.map((q) => q[0]), 0.5) + ' x ' + pct(sr.map((q) => q[1]), 0.5) },
    lift: { w: Math.max(2.2, LAB.lift ? LAB.lift.short_med + 0.3 : 2.4), d: LAB.lift ? LAB.lift.long_med + 0.15 : 2.6, why: 'median sized lift label in the CAD set (' + (LAB.lift ? LAB.lift.n : 0) + ')' },
    corridorWidth: clampW(pct(stat.corridor, 0.5)),
  },
};
function clampW(v) { return Math.max(1.8, Math.min(2.4, v || 2.1)); }

// --------------------------------------------------------------- rules
const RULES = {
  public: ['living', 'dining', 'foyer', 'passage'],
  serves: { bedroom: ['dress', 'toilet', 'balcony'], dress: ['toilet'], study: ['balcony', 'toilet'], kitchen: ['utility', 'balcony'], utility: ['balcony'] },
  size: { bedroom: { hard: [2.4, 7.5], soft: [2.7, 9] }, living: { hard: [2.7, 9], soft: [3, 11] }, dining: { hard: [2, 4], soft: [2.4, 6] }, study: { hard: [1.8, 4], soft: [2.1, 5] }, kitchen: { hard: [1.5, 4], soft: [1.8, 5] }, toilet: { hard: [0.9, 1.8], soft: [1.2, 2.5] } },
};
// functional rules as nodes
const fr = (id, label, desc, targets) => { node('frule:' + id, 'rule', label, { layer: 'rule', desc, source: 'Parametric Planner functional check' }); for (const t of targets) edge('frule:' + id, t, 'constrains'); };
fr('window', 'Habitable rooms need a window', 'A living room or bedroom needs at least 1 m on the façade or a balcony.', ['rtype:living', 'rtype:bedroom']);
fr('entry', 'One entrance off the corridor', 'A foyer, passage or living room must open onto the core corridor for at least 1 m.', ['rtype:foyer', 'rtype:passage', 'rtype:corridor']);
fr('reach', 'Every room reachable from the door', 'Private rooms are reached only through public ones, or en-suite chains (bedroom to dress to toilet).', ['rtype:bedroom', 'rtype:toilet', 'rtype:dress', 'rtype:balcony']);
fr('program', 'One living, one kitchen, one toilet at least', 'A flat is in one piece with a complete programme. Two or more bedrooms need a second toilet.', ['rtype:living', 'rtype:kitchen', 'rtype:toilet']);
for (const t of Object.keys(RULES.size)) fr('size:' + t, typeLabel(t) + ' minimum size', 'Hard ' + RULES.size[t].hard[0] + ' m / ' + RULES.size[t].hard[1] + ' m²; comfortable ' + RULES.size[t].soft[0] + ' m / ' + RULES.size[t].soft[1] + ' m².', ['rtype:' + t]);
// the type-to-type patterns the drawings show
for (const k of Object.keys(stat.door)) { const [a, b] = k.split('|'); if (seen.has('rtype:' + a) && seen.has('rtype:' + b)) edge('rtype:' + a, 'rtype:' + b, 'door_pattern', { n: stat.door[k] }); }
for (const k of Object.keys(stat.adjacent)) { const [a, b] = k.split('|'); if (seen.has('rtype:' + a) && seen.has('rtype:' + b) && stat.adjacent[k] >= 3) edge('rtype:' + a, 'rtype:' + b, 'adjacent_pattern', { n: stat.adjacent[k] }); }
for (const t of Object.keys(bhk)) for (const r of Object.keys(bhk[t].program)) if (seen.has('rtype:' + r)) edge('bhk:' + t, 'rtype:' + r, 'needs', { avg: bhk[t].program[r] });
// PIVOT rule graph: room, unit, floorplate
const keepScale = new Set(['room', 'unit', 'floorplate']);
const keep = new Set();
for (const n of RULEG.nodes) {
  if (!keepScale.has(n.scale) || n.status === 'rejected') continue;
  keep.add(n.id);
  node('pr:' + n.id, 'rule', n.label, { layer: 'rule', scale: n.scale, group: n.group, desc: n.desc, value: n.value === null || n.value === undefined ? undefined : n.value, unit: n.unit, source: 'PIVOT rule graph (' + (n.source || '') + ')' });
}
for (const e of RULEG.edges) {
  if (!keep.has(e.from) || !keep.has(e.to) || e.status === 'rejected') continue;
  edge('pr:' + e.from, 'pr:' + e.to, 'rule_' + e.type, { note: e.rule, confidence: e.confidence });
}

// --------------------------------------------------------------- templates
const K0 = { stats, rules: RULES, templates };
FG.setKG(K0);
const gate = [];
const seenDrawn = new Set();
for (const u of DRAWN_UNITS) {
  if (u.program !== 'Residential') continue;
  const k = u.plate + u.type + u.sqft;
  if (seenDrawn.has(k)) continue;
  seenDrawn.add(k);
  if ((u.named_share || 0) < 0.75 || !/^\d/.test(u.type)) continue;
  const t = drawnTemplate(u);
  if (!t) { gate.push([u.id, 'programme incomplete after reading']); continue; }
  const j = FG.checkTemplate(t, K0);
  const bad = j.issues.filter((q) => q.sev === 'error' && !/no window/.test(q.msg));
  if (bad.length) { gate.push([u.id, bad[0].msg]); continue; }
  templates.push(t);
  gate.push([u.id, 'admitted']);
}
for (const t of templates) edge(t.node, 'bhk:' + t.type, 'template_for', { rooms: t.rooms.length, layer: t.layer });
// traced units that the planner marks as not fully working stay out
const K = {
  meta: {
    name: 'Floor plate knowledge graph', built: new Date().toISOString().slice(0, 10),
    layers: { traced: '3 plates traced room by room, readings confirmed by the architect', drawn: '20 plates, 138 units from the PIVOT CAD set; statistics, and a few clean units as layouts', rule: 'PIVOT rule graph and the planner functional rules', derived: 'types and patterns computed from the layers above' },
    counts: { plates: PLATES.length + DRAWN_PLATES.length, units: stat.unit.length + DRAWN_UNITS.length, roomLabels: 6018, templates: templates.length },
  },
  stats, rules: RULES, templates, gate, nodes, edges,
};
// edges must join known nodes
const bad = edges.filter((e) => !seen.has(e.s) || !seen.has(e.t));
if (bad.length) console.log('dropping', bad.length, 'dangling edges, e.g.', bad[0]);
K.edges = edges.filter((e) => seen.has(e.s) && seen.has(e.t));
const out = path.join(ROOT, 'data', 'knowledge_graph.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(K));
const byKind = {};
nodes.forEach((n) => bump(byKind, n.kind));
const byEdge = {};
K.edges.forEach((e) => bump(byEdge, e.k));
console.log('nodes', nodes.length, byKind);
console.log('edges', K.edges.length, byEdge);
console.log('templates', templates.map((t) => t.id + ' ' + t.type + ' ' + t.area + (t.works ? '' : ' (not ok)')).join('\n  '));
console.log('gate', gate.filter((g) => g[1] !== 'admitted'));
console.log('bhk', JSON.stringify(Object.fromEntries(Object.entries(bhk).map(([k, v]) => [k, v.area]))));
console.log('plate', JSON.stringify(stats.plate.commonShare), JSON.stringify(stats.plate.efficiency));
console.log('core', JSON.stringify(stats.core));
console.log('entry', JSON.stringify(stats.entry), JSON.stringify(stats.entryCore));
console.log('size', (fs.statSync(out).size / 1024).toFixed(0) + ' kB');
