// Inlines everything into one standalone index.html.   node tools/build_html.js
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const rd = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const safe = (s) => s.replace(/<\/script/gi, '<\\/script');
let h = rd('src/app.html');
const put = (mark, text) => { const i = h.indexOf(mark); if (i < 0) throw new Error(mark); h = h.slice(0, i) + text + h.slice(i + mark.length); };
put('/*CSS*/', rd('src/app.css'));
put('/*KG*/', rd('data/knowledge_graph.json').replace(/<\//g, '<\\/'));
put('/*GEN*/', safe(rd('src/generator.js')));
put('/*RENDER*/', safe(rd('src/render.js')));
put('/*GRAPH*/', safe(rd('src/graph.js')));
put('/*APP*/', safe(rd('src/app.js')));
fs.writeFileSync(path.join(ROOT, 'index.html'), h);
console.log('index.html', (h.length / 1024).toFixed(0) + ' kB');
