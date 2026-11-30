// Contact sheet of generated plans, for looking at the results.
//   node tools/sheet.js   writes data/sheet.html
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const G = require(path.join(ROOT, 'src', 'generator.js'));
require(path.join(ROOT, 'src', 'render.js'));
G.setKG(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'knowledge_graph.json'), 'utf8')));
const { CASES } = require(path.join(ROOT, 'tests', 'cases.js'));
const only = process.argv[2];
let html = '<!doctype html><meta charset=utf-8><title>sheet</title><style>body{font:12px Arial;margin:8px;background:#fff}.c{display:block;width:96vw;margin:4px;border:1px solid #ccc;padding:4px}.c svg{width:100%;height:auto;max-height:92vh}pre{white-space:pre-wrap;margin:2px;font-size:11px;max-height:90px;overflow:hidden}</style>';
for (const c of CASES) {
  if (only && !c.name.includes(only)) continue;
  const t0 = Date.now();
  const res = G.generate({ boundary: c.boundary, mix: c.mix, options: 1 });
  const p = res.options[0];
  const ms = Date.now() - t0;
  if (!p) { html += '<div class=c><b>' + c.name + '</b> NO OPTION</div>'; console.log(c.name, 'NO OPTION', ms + 'ms'); continue; }
  const errs = p.units.flatMap((u) => u.issues.filter((i) => i.sev === 'error').map((i) => u.id + ': ' + i.msg));
  const warns = p.units.flatMap((u) => u.issues.filter((i) => i.sev === 'warn').map((i) => u.id + ': ' + i.msg));
  const line = c.name + ' | ' + res.plateArea.toFixed(0) + ' m2 | ' + p.units.length + ' units | err ' + errs.length + ' warn ' + warns.length + ' | eff ' + p.metrics.efficiency.toFixed(2) + ' | ' + ms + 'ms | ' + p.units.map((u) => u.type + ':' + u.area.toFixed(0) + (u.sourceLayer === 'rule' ? 'R' : 'T')).join(' ');
  console.log(line);
  if (errs.length) console.log('   ' + errs.slice(0, 6).join('; '));
  html += '<div class=c><b>' + line + '</b><pre>' + errs.join('; ') + '\n' + warns.slice(0, 5).join('; ') + '</pre>' + G.svg(res, p) + '</div>';
}
fs.writeFileSync(path.join(ROOT, 'data', 'sheet.html'), html);
