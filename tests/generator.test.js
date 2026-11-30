// Generator tests. No dependencies.   node tests/generator.test.js
// Plans are also opened by the Parametric Planner's own engine, so the check is
// independent of the generator's: same walls, same doors, same rules.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const G = require(path.join(ROOT, 'src', 'generator.js'));
require(path.join(ROOT, 'src', 'render.js'));
const K = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'knowledge_graph.json'), 'utf8'));
G.setKG(K);
const { CASES, SHAPES, M } = require('./cases.js');

// the planner, if it sits beside this folder (it is not in the zip)
let PP = null;
const planner = path.join(ROOT, '..', 'parametric_planner');
if (fs.existsSync(planner)) {
  const ctx = { console, Math, JSON };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['data/underlay.js', 'js/seed.js', 'js/model.js', 'js/graph.js', 'js/solver.js', 'js/function.js', 'js/units.js']) vm.runInContext(fs.readFileSync(path.join(planner, f), 'utf8'), ctx, { filename: f });
  PP = ctx.PP;
  ctx.PP_UNDERLAY = { lines: [], origin: [0, 0] };
}

let pass = 0, fail = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('  ok   ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + e.message); } };
const assert = (c, m) => { if (!c) throw new Error(m); };
const area = (p) => G.geo.absArea(p);

function coverage(res, plan) {
  // every point of the plate belongs to exactly one room
  const P = res.poly, b = G.geo.bbox(P), step = Math.sqrt(area(P)) / 70;
  const all = [];
  for (const u of plan.units) for (const r of u.rooms) all.push(r.rects);
  for (const c of plan.common) all.push(c.rects);
  let miss = 0, twice = 0, n = 0;
  for (let y = b[1] + step / 2; y < b[3]; y += step) for (let x = b[0] + step / 2; x < b[2]; x += step) {
    if (!G.geo.inPoly(P, x, y)) continue;
    n++;
    let c = 0;
    for (const rs of all) { if (rs.some((r) => x > r[0] && x < r[2] && y > r[1] && y < r[3])) c++; }
    if (c === 0) miss++; else if (c > 1) twice++;
  }
  return { miss: miss / n, twice: twice / n };
}

console.log('knowledge graph');
test('every link joins two known nodes', () => {
  const ids = new Set(K.nodes.map((n) => n.id));
  for (const e of K.edges) assert(ids.has(e.s) && ids.has(e.t), e.s + ' → ' + e.t);
});
test('holds the traced plates, cores, units, rooms and how they connect', () => {
  const n = (k, l) => K.nodes.filter((q) => q.kind === k && (!l || q.layer === l)).length;
  assert(n('plate', 'traced') === 3 && n('unit', 'traced') === 16, 'traced');
  assert(n('plate', 'drawn') === 20 && n('unit', 'drawn') === 138, 'drawn');
  const e = (k) => K.edges.filter((q) => q.k === k).length;
  assert(e('serves') > 16 && e('door') > 150 && e('shares_wall') > 0 && e('opens_onto') > 100, 'links');
});
test('every traced unit is served by its core through a room', () => {
  const units = K.nodes.filter((q) => q.kind === 'unit' && q.layer === 'traced');
  for (const u of units) assert(K.edges.some((e) => e.k === 'serves' && e.t === u.id && e.s.startsWith('core:')), u.id);
});
test('types with a layout: 1 to 5 BHK', () => {
  for (const t of ['1BHK', '2BHK', '3BHK', '4BHK', '5BHK']) assert(K.templates.some((q) => q.type === t), t);
});

console.log('geometry');
for (const c of CASES) {
  test(c.name + ': covers the plate, keeps the brief', () => {
    const res = G.generate({ boundary: c.boundary, mix: c.mix, options: 1 });
    const p = res.options[0];
    assert(p, 'no option');
    const want = Object.values(c.mix).reduce((a, b) => a + b, 0);
    assert(p.units.length === want, p.units.length + ' units, wanted ' + want);
    for (const t of Object.keys(c.mix)) assert(p.units.filter((u) => u.type === t).length === c.mix[t], 'mix ' + t);
    const cv = coverage(res, p);
    assert(cv.miss < 0.02, 'uncovered ' + (cv.miss * 100).toFixed(1) + '%');
    assert(cv.twice < 0.01, 'claimed twice ' + (cv.twice * 100).toFixed(1) + '%');
  });
}

console.log('exports');
test('DXF has double-line walls, openings and is plain ASCII', () => {
  const res = G.generate({ boundary: SHAPES.skew, mix: M('2x3BHK 4x2BHK'), options: 1 });
  const d = G.toDXF(res, res.options[0]);
  assert(/\r\nEOF\r\n$/.test(d), 'no EOF');
  assert(!/[^\x00-\x7f]/.test(d), 'non ASCII');
  for (const L of ['FG-WALL', 'FG-WALL-HATCH', 'FG-WINDOW', 'FG-DOOR', 'FG-ENTRANCE']) assert(d.includes('\r\n' + L + '\r\n'), L);
  assert((d.match(/\r\nSOLID\r\n/g) || []).length > 20, 'no poche');
});
test('SVG draws', () => {
  const res = G.generate({ boundary: SHAPES.point, mix: M('4x3BHK'), options: 1 });
  assert(G.svg(res, res.options[0]).includes('<polygon'), 'empty');
});

if (PP) {
  console.log('opened in the Parametric Planner');
  const rectCases = CASES.filter((c) => /^(slab|long|point|block|small|L|T|U|cross|H|stepped)/.test(c.name));
  const plans = rectCases.map((c) => { const res = G.generate({ boundary: c.boundary, mix: c.mix, options: 1 }); return { c, res, p: res.options[0], J: G.toPlannerPlan(res, res.options[0], c.name) }; });
  test('every orthogonal plan loads without overlapping rooms', () => {
    for (const q of plans) {
      const S = PP.deserialize(JSON.parse(JSON.stringify(q.J)));
      PP.build(S, { snap: false });
      const v = PP.validate(S);
      assert(!v.overlaps.length, q.c.name + ': ' + JSON.stringify(v.overlaps[0]));
    }
  });
  test('areas in the planner match the generator within 2%', () => {
    for (const q of plans) {
      const S = PP.deserialize(JSON.parse(JSON.stringify(q.J)));
      for (const u of q.p.units) {
        const a = PP.unitArea(S, u.id), mine = u.rooms.filter((r) => r.type !== 'shaft').reduce((t, r) => t + r.area, 0);
        assert(Math.abs(a - mine) / mine < 0.02, q.c.name + ' ' + u.id + ' ' + a.toFixed(1) + ' vs ' + mine.toFixed(1));
      }
    }
  });
  test('walls can still be dragged: a generated plate scales in the planner', () => {
    const q = plans[0];
    const S = PP.deserialize(JSON.parse(JSON.stringify(q.J)));
    const u = q.p.units[0].id, a0 = PP.unitArea(S, u);
    PP.scaleUnit(S, u, a0 * 0.03, { envTol: 1.5, snap: 0.05 });
    assert(Math.abs(PP.unitArea(S, u) - a0) > 0.01, 'unit did not change');
  });
  // the headline number: units that pass the planner's own functional check
  let ok = 0, all = 0;
  const bad = {};
  for (const q of plans) {
    const S = PP.deserialize(JSON.parse(JSON.stringify(q.J)));
    PP.build(S, { snap: false });
    const ev = PP.evaluateAll(S);
    for (const u in ev) { all++; if (ev[u].ok) ok++; else for (const i of ev[u].issues) if (i.sev === 'error') { const k = i.msg.replace(/[A-Z][a-z]+( \d)?/, 'X').replace(/\(.*\)/, ''); bad[k] = (bad[k] || 0) + 1; } }
  }
  console.log('  planner functional check: ' + ok + ' of ' + all + ' units pass');
  fs.writeFileSync(path.join(ROOT, 'data', 'planner_check.json'), JSON.stringify({ ok, all, bad }));
  console.log('  ' + JSON.stringify(Object.entries(bad).sort((a, b) => b[1] - a[1]).slice(0, 6)));
}
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
