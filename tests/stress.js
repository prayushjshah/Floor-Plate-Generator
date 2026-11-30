// Random plates and briefs: nothing may crash, every result must cover its plate.
//   node tests/stress.js [count]
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const G = require(path.join(ROOT, 'src', 'generator.js'));
require(path.join(ROOT, 'src', 'render.js'));
G.setKG(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'knowledge_graph.json'), 'utf8')));
const { SHAPES } = require('./cases.js');

let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const MED = { Studio: 29, '1BHK': 49, '2BHK': 77, '3BHK': 123, '4BHK': 192, '5BHK': 239 };
const TYPES = Object.keys(MED);
const area = (p) => G.geo.absArea(p);
const N = +process.argv[2] || 200;
let lost = 0, crash = 0, none = 0, clean = 0, unitsOK = 0, unitsAll = 0, slow = 0, maxMs = 0, ran = 0;
const byShape = {};
const fails = [];
for (let i = 0; i < N; i++) {
  const name = pick(Object.keys(SHAPES));
  // brief: 1-3 types, 1-14 units
  const nT = 1 + Math.floor(rnd() * 3), mix = {};
  let n = 0;
  for (let k = 0; k < nT; k++) { const t = pick(TYPES), c = 1 + Math.floor(rnd() * 5); mix[t] = (mix[t] || 0) + c; n += c; }
  const need = Object.keys(mix).reduce((t, m) => t + MED[m] * mix[m], 0) / 0.74;
  const fit = 0.8 + rnd() * 0.5; // from a tight plate to a roomy one
  const s = Math.sqrt(need * fit / area(SHAPES[name]));
  const ang = rnd() < 0.3 ? rnd() * 90 : 0, c = Math.cos(ang * Math.PI / 180), d = Math.sin(ang * Math.PI / 180);
  const boundary = SHAPES[name].map(([x, y]) => [(x * c - y * d) * s, (x * d + y * c) * s]);
  const t0 = Date.now();
  ran++;
  try {
    const res = G.generate({ boundary, mix, options: 1, tries: 40, polish: 4 });
    const p = res.options[0];
    const ms = Date.now() - t0;
    maxMs = Math.max(maxMs, ms);
    if (ms > 6000) slow++;
    const st = byShape[name] || (byShape[name] = { n: 0, clean: 0, none: 0, ok: 0, all: 0 });
    st.n++;
    if (!p) { none++; st.none++; fails.push(name + ' ' + JSON.stringify(mix) + ' fit ' + fit.toFixed(2)); continue; }
    if (p.units.length !== n) { lost++; fails.push('LOST ' + name + ' ' + JSON.stringify(mix) + ' fit ' + fit.toFixed(2)); }
    G.toDXF(res, p); G.svg(res, p);
    const good = p.units.filter((u) => !u.errors).length;
    unitsOK += good; unitsAll += n; st.ok += good; st.all += n;
    if (good === n) { clean++; st.clean++; }
  } catch (e) {
    crash++;
    console.log('CRASH', name, JSON.stringify(mix), e.stack.split('\n').slice(0, 3).join(' | '));
  }
}
console.log('briefs', ran, '| crashes', crash, '| lost a unit', lost, '| no layout', none, '| all units clean', clean, '| units passing', unitsOK + '/' + unitsAll, '(' + Math.round(unitsOK / Math.max(unitsAll, 1) * 100) + '%)', '| slowest', maxMs + 'ms', '| over 6 s', slow);
for (const k of Object.keys(byShape)) { const s = byShape[k]; console.log('  ' + k.padEnd(10), 'briefs', String(s.n).padStart(3), 'clean', String(s.clean).padStart(3), 'none', String(s.none).padStart(2), 'units', Math.round(s.ok / Math.max(s.all, 1) * 100) + '%'); }
if (fails.length) console.log('no layout:', fails.slice(0, 8).join('; '));
process.exit(crash ? 1 : 0);
