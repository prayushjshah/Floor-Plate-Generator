// Boundaries and briefs used by the contact sheet and the stress test.
'use strict';
const rect = (w, d) => [[0, 0], [w, 0], [w, d], [0, d]];
const rotAll = (p, deg) => { const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r); return p.map(([x, y]) => [x * c - y * s, x * s + y * c]); };
const SHAPES = {
  slab: rect(52, 22),
  long: rect(70, 19),
  point: rect(30, 30),
  block: rect(36, 26),
  small: rect(22, 16),
  L: [[0, 0], [46, 0], [46, 18], [18, 18], [18, 44], [0, 44]],
  T: [[0, 0], [54, 0], [54, 18], [36, 18], [36, 40], [18, 40], [18, 18], [0, 18]],
  U: [[0, 0], [52, 0], [52, 36], [36, 36], [36, 16], [16, 16], [16, 36], [0, 36]],
  cross: [[16, 0], [34, 0], [34, 16], [50, 16], [50, 34], [34, 34], [34, 50], [16, 50], [16, 34], [0, 34], [0, 16], [16, 16]],
  H: [[0, 0], [16, 0], [16, 16], [34, 16], [34, 0], [50, 0], [50, 46], [34, 46], [34, 30], [16, 30], [16, 46], [0, 46]],
  trapezoid: [[0, 0], [50, 0], [42, 24], [6, 24]],
  chamfer: [[6, 0], [44, 0], [50, 6], [50, 22], [44, 28], [6, 28], [0, 22], [0, 6]],
  skew: rotAll(rect(46, 22), 27),
  irregular: [[0, 0], [38, -4], [46, 20], [10, 28]],
  triangle: [[0, 0], [52, 0], [26, 40]],
  stepped: [[0, 0], [30, 0], [30, 6], [46, 6], [46, 22], [34, 22], [34, 28], [0, 28]],
};
const M = (s) => { const o = {}; for (const part of s.split(' ')) { const [n, t] = part.split('x'); o[t] = +n; } return o; };
// medians from the graph, for sizing a plate to its brief
const MED = { Studio: 29, '1BHK': 49, '2BHK': 77, '3BHK': 123, '4BHK': 192, '5BHK': 239 };
const area = (p) => { let a = 0; p.forEach((q, i) => { const n = p[(i + 1) % p.length]; a += q[0] * n[1] - n[0] * q[1]; }); return Math.abs(a) / 2; };
const fit = (shape, mix, k) => { const need = Object.keys(mix).reduce((t, m) => t + MED[m] * mix[m], 0) / 0.74 * (k || 1), s = Math.sqrt(need / area(shape)); return shape.map((q) => [q[0] * s, q[1] * s]); };
const C = (name, shape, mix, k) => { const m = M(mix); return { name: name + ' ' + mix, boundary: fit(SHAPES[shape], m, k), mix: m }; };
const CASES = [
  C('slab', 'slab', '2x3BHK 4x2BHK'),
  C('slab', 'slab', '6x2BHK'),
  C('slab', 'slab', '8x1BHK 2x2BHK'),
  C('long', 'long', '4x1BHK 6x2BHK'),
  C('point', 'point', '4x3BHK'),
  C('point', 'point', '2x5BHK'),
  C('point', 'point', '1x4BHK 2x3BHK'),
  C('block', 'block', '4x2BHK 2x1BHK'),
  C('small', 'small', '2x2BHK'),
  C('small', 'small', '4x1BHK'),
  C('L', 'L', '2x3BHK 4x2BHK'),
  C('L', 'L', '6x3BHK'),
  C('T', 'T', '3x3BHK 3x2BHK'),
  C('U', 'U', '4x3BHK 4x2BHK'),
  C('cross', 'cross', '8x2BHK'),
  C('cross', 'cross', '4x4BHK'),
  C('H', 'H', '4x3BHK 4x2BHK'),
  C('trapezoid', 'trapezoid', '2x3BHK 4x2BHK'),
  C('chamfer', 'chamfer', '4x3BHK 2x2BHK'),
  C('skew', 'skew', '2x3BHK 4x2BHK'),
  C('irregular', 'irregular', '2x3BHK 4x2BHK'),
  C('triangle', 'triangle', '6x2BHK'),
  C('stepped', 'stepped', '2x3BHK 4x2BHK'),
];
module.exports = { CASES, SHAPES, M };
