// Turns a generated plan into drawable geometry, then SVG, DXF and a plan file
// the Parametric Planner can open.
(function (root) {
  'use strict';
  const G = root.FG || (typeof require !== 'undefined' ? require('./generator.js') : null);
  const { polyArea, absArea, rot, bbox, inPoly, clipRect, areaIn } = G.geo;
  const THICK = { exterior: 0.23, demising: 0.2, partition: 0.115, core: 0.25 };
  const HUES = ['#2f7dd1', '#d9822b', '#2e9e6b', '#b5478f', '#7a5fd0', '#c2a10a', '#1f9aa8', '#d1544c', '#5c8a2f', '#8a6d3b', '#4466bb', '#aa5533', '#338877', '#884488', '#667722', '#bb7711'];
  G.HUES = HUES;
  const WIN = { living: 2.4, dining: 1.8, bedroom: 1.8, study: 1.5, kitchen: 1.2, toilet: 0.6, utility: 0.9, dress: 0.9 };
  const FIXED = new Set(['corridor', 'lift', 'stair', 'shaft']);

  // inward offset of a polygon (counter-clockwise), mitred
  function inset(poly, d) {
    const n = poly.length, out = [];
    for (let i = 0; i < n; i++) {
      const a = poly[(i + n - 1) % n], b = poly[i], c = poly[(i + 1) % n];
      const u = norm(b[0] - a[0], b[1] - a[1]), v = norm(c[0] - b[0], c[1] - b[1]);
      const nu = [-u[1], u[0]], nv = [-v[1], v[0]];
      const den = 1 + nu[0] * nv[0] + nu[1] * nv[1];
      if (den < 0.05) { out.push([b[0] + nu[0] * d, b[1] + nu[1] * d]); continue; }
      out.push([b[0] + (nu[0] + nv[0]) * d / den, b[1] + (nu[1] + nv[1]) * d / den]);
    }
    return out;
  }
  const norm = (x, y) => { const L = Math.hypot(x, y) || 1; return [x / L, y / L]; };

  function unionRects(rects) {
    const key = (v) => Math.round(v * 1e4) / 1e4;
    const xs = [...new Set(rects.flatMap((r) => [key(r[0]), key(r[2])]))].sort((a, b) => a - b);
    const ys = [...new Set(rects.flatMap((r) => [key(r[1]), key(r[3])]))].sort((a, b) => a - b);
    const ix = new Map(xs.map((v, i) => [v, i])), iy = new Map(ys.map((v, i) => [v, i]));
    const nx = xs.length - 1, ny = ys.length - 1, on = new Uint8Array(Math.max(0, nx * ny));
    for (const r of rects) {
      const i0 = ix.get(key(r[0])), i1 = ix.get(key(r[2])), j0 = iy.get(key(r[1])), j1 = iy.get(key(r[3]));
      for (let j = j0; j < j1; j++) on.fill(1, j * nx + i0, j * nx + i1);
    }
    const at = (i, j) => (i >= 0 && j >= 0 && i < nx && j < ny ? on[j * nx + i] : 0);
    const fill = [], edges = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx;) {
      if (!at(i, j)) { i++; continue; }
      let e = i; while (e < nx && at(e, j)) e++;
      fill.push([xs[i], ys[j], xs[e], ys[j + 1]]);
      i = e;
    }
    for (let j = 0; j <= ny; j++) for (let i = 0; i < nx;) {
      const d = at(i, j) - at(i, j - 1);
      if (!d) { i++; continue; }
      let e = i; while (e < nx && at(e, j) - at(e, j - 1) === d) e++;
      edges.push([xs[i], ys[j], xs[e], ys[j]]);
      i = e;
    }
    for (let i = 0; i <= nx; i++) for (let j = 0; j < ny;) {
      const d = at(i, j) - at(i - 1, j);
      if (!d) { j++; continue; }
      let e = j; while (e < ny && at(i, e) - at(i - 1, e) === d) e++;
      edges.push([xs[i], ys[j], xs[i], ys[e]]);
      j = e;
    }
    return { fill, edges };
  }

  // part of segment a-b inside a polygon (or outside it)
  function clipSeg(a, b, poly, keepInside) {
    const ts = [0, 1];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      const ex = q[0] - p[0], ey = q[1] - p[1], den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((p[0] - a[0]) * ey - (p[1] - a[1]) * ex) / den, s = ((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / den;
      if (t > 1e-6 && t < 1 - 1e-6 && s >= -1e-6 && s <= 1 + 1e-6) ts.push(t);
    }
    ts.sort((x, y) => x - y);
    const out = [];
    for (let i = 0; i + 1 < ts.length; i++) {
      const m = (ts[i] + ts[i + 1]) / 2;
      if (ts[i + 1] - ts[i] < 1e-6) continue;
      if (inPoly(poly, a[0] + dx * m, a[1] + dy * m) === keepInside) out.push([[a[0] + dx * ts[i], a[1] + dy * ts[i]], [a[0] + dx * ts[i + 1], a[1] + dy * ts[i + 1]]]);
    }
    return out;
  }

  G.geometry = function (res, plan) {
    const W = (q) => rot(q, res.theta);
    let P = res.poly;
    if (polyArea(P) < 0) P = P.slice().reverse();
    const b = bbox(P);
    const clipBox = (r) => [Math.max(r[0], b[0] - 0.01), Math.max(r[1], b[1] - 0.01), Math.min(r[2], b[2] + 0.01), Math.min(r[3], b[3] + 0.01)];
    // every room, as rectangles in the plan frame
    const rooms = [];
    plan.units.forEach((u, ui) => {
      for (const r of u.rooms) rooms.push({ uid: u.id, unit: u, ui, id: r.id, type: r.type, name: r.name, rects: r.rects.map(clipBox), area: r.area, light: r.light });
    });
    plan.common.forEach((c, i) => rooms.push({ uid: 'CORE', ui: -1, id: 'core.' + i, type: c.type, name: c.name, rects: c.rects.map(clipBox), area: c.area }));
    const roomOf = new Map(rooms.map((r) => [r.id, r]));
    // the grid of everything
    const key = (v) => Math.round(v * 1000) / 1000;
    const xs = [...new Set(rooms.flatMap((r) => r.rects.flatMap((q) => [key(q[0]), key(q[2])])))].sort((p, q) => p - q);
    const ys = [...new Set(rooms.flatMap((r) => r.rects.flatMap((q) => [key(q[1]), key(q[3])])))].sort((p, q) => p - q);
    const nx = xs.length - 1, ny = ys.length - 1;
    const ix = new Map(xs.map((v, i) => [v, i])), iy = new Map(ys.map((v, i) => [v, i]));
    const grid = new Int32Array(Math.max(0, nx * ny)).fill(-1);
    rooms.forEach((r, k) => {
      for (const q of r.rects) {
        const i0 = ix.get(key(q[0])), i1 = ix.get(key(q[2])), j0 = iy.get(key(q[1])), j1 = iy.get(key(q[3]));
        for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) grid[j * nx + i] = k;
      }
    });
    const kindOf = (ra, rb) => {
      if (!ra || !rb) return null;
      if (ra === rb) return null;
      if (ra.uid === 'CORE' || rb.uid === 'CORE') {
        if (ra.uid === 'CORE' && rb.uid === 'CORE') { if (ra.type === 'corridor' && rb.type === 'corridor') return null; return 'partition'; }
        return 'core';
      }
      if (ra.uid !== rb.uid) return 'demising';
      return 'partition';
    };
    // openings
    const openings = [];
    const addDoor = (run, fromR, toR, layer) => {
      if (!run) return;
      const L = run.b - run.a;
      const kind = kindOf(fromR, toR) || 'core';
      const w = Math.min(layer === 'entrance' ? 1.05 : (toR.type === 'toilet' || fromR.type === 'toilet' ? 0.75 : 0.9), L - 0.1);
      if (w < 0.5) return;
      // hard against the corner nearest the room's middle reads better than the centre for wet rooms
      const a = (run.a + run.b) / 2 - w / 2;
      openings.push({ kind: 'door', layer, axis: run.axis, p: run.p, a, b: a + w, t: THICK[kind], to: toR });
    };
    for (const u of plan.units) {
      for (const d of u.doors) addDoor(d.run, roomOf.get(d.from), roomOf.get(d.to), 'door');
      if (u.entrance) {
        const r = roomOf.get(u.entrance.room);
        addDoor(u.entrance.run, r, r, 'entrance');
      }
    }
    const cuts = { x: new Map(), y: new Map() };
    const pk = (p) => Math.round(p * 100);
    for (const o of openings) { const m = cuts[o.axis]; const k = pk(o.p); (m.get(k) || m.set(k, []).get(k)).push(o); }
    // wall bands on every grid edge between two rooms
    const bands = [];
    const push = (axis, p, a, c, kind) => {
      const h = THICK[kind] / 2;
      a -= h; c += h;
      const list = [];
      const line = cuts[axis].get(pk(p)) || [];
      let u = a;
      for (const o of line.slice().sort((x, y) => x.a - y.a)) {
        if (o.b <= a || o.a >= c) continue;
        if (o.a > u) list.push([u, o.a]);
        u = Math.max(u, o.b);
      }
      if (c > u) list.push([u, c]);
      for (const [s0, s1] of list) if (s1 - s0 > 1e-4) bands.push(axis === 'x' ? [p - h, s0, p + h, s1] : [s0, p - h, s1, p + h]);
    };
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i + 1 < nx; i++) {
        const v = grid[j * nx + i], w = grid[j * nx + i + 1];
        if (v === w || v < 0 || w < 0) continue;
        const kind = kindOf(rooms[v], rooms[w]);
        if (!kind) continue;
        let e = j;
        while (e + 1 < ny && grid[(e + 1) * nx + i] === v && grid[(e + 1) * nx + i + 1] === w) e++;
        // only the first of a run
        if (j > 0 && grid[(j - 1) * nx + i] === v && grid[(j - 1) * nx + i + 1] === w) continue;
        push('x', xs[i + 1], ys[j], ys[e + 1], kind);
      }
    }
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j + 1 < ny; j++) {
        const v = grid[j * nx + i], w = grid[(j + 1) * nx + i];
        if (v === w || v < 0 || w < 0) continue;
        const kind = kindOf(rooms[v], rooms[w]);
        if (!kind) continue;
        let e = i;
        while (e + 1 < nx && grid[j * nx + e + 1] === v && grid[(j + 1) * nx + e + 1] === w) e++;
        if (i > 0 && grid[j * nx + i - 1] === v && grid[(j + 1) * nx + i - 1] === w) continue;
        push('y', ys[j + 1], xs[i], xs[e + 1], kind);
      }
    }
    const U = bands.length ? unionRects(bands) : { fill: [], edges: [] };
    const inner = inset(P, THICK.exterior);

    // façade openings: windows and balcony rails, as stretches of plate edges
    const facade = [];
    for (const r of rooms) {
      if (r.uid === 'CORE') continue;
      const isBal = r.type === 'balcony';
      const maxW = WIN[r.type];
      if (!isBal && !maxW) continue;
      for (let i = 0; i < P.length; i++) {
        const a = P[i], c = P[(i + 1) % P.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (L < 0.3) continue;
        // stretch of this edge inside the room
        let t0 = 2, t1 = -1;
        for (const q of r.rects) {
          const g = [q[0] - 0.01, q[1] - 0.01, q[2] + 0.01, q[3] + 0.01];
          const seg = segT(a, c, g);
          if (seg) { t0 = Math.min(t0, seg[0]); t1 = Math.max(t1, seg[1]); }
        }
        if (t1 <= t0) continue;
        const len = (t1 - t0) * L;
        if (isBal) { if (len > 0.3) facade.push({ kind: 'rail', edge: i, t0, t1 }); continue; }
        if (len < 0.5) continue;
        const w = Math.min(maxW, len - 0.4);
        if (w < 0.5) continue;
        const m = (t0 + t1) / 2;
        facade.push({ kind: 'window', edge: i, t0: m - w / 2 / L, t1: m + w / 2 / L });
      }
    }
    const quad = (o) => {
      const a = P[o.edge], c = P[(o.edge + 1) % P.length];
      const nrm = norm(-(c[1] - a[1]), c[0] - a[0]); // inward for CCW
      const p0 = [a[0] + (c[0] - a[0]) * o.t0, a[1] + (c[1] - a[1]) * o.t0], p1 = [a[0] + (c[0] - a[0]) * o.t1, a[1] + (c[1] - a[1]) * o.t1];
      const off = (q, d) => [q[0] + nrm[0] * d, q[1] + nrm[1] * d];
      return { p0, p1, off, nrm };
    };
    // rooms' display polygons
    for (const r of rooms) {
      r.polys = r.rects.map((q) => clipRect(P, q)).filter((c) => c.length > 2).map((c) => c.map(W));
      const big = r.rects.reduce((m, q) => (areaIn(P, q) > areaIn(P, m) ? q : m), r.rects[0]);
      const cl = clipRect(P, big);
      const cen = cl.length ? [cl.reduce((t, q) => t + q[0], 0) / cl.length, cl.reduce((t, q) => t + q[1], 0) / cl.length] : [0, 0];
      r.center = W(cen);
      const bb = cl.length ? bbox(cl) : [0, 0, 1, 1];
      r.bw = bb[2] - bb[0]; r.bh = bb[3] - bb[1];
    }
    const wquad = (r) => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
    // interior walls: only inside the plate's inner line
    const fillPolys = U.fill.map((r) => clipRect(P, r)).filter((c) => c.length > 2).map((c) => c.map(W));
    const edgeSegs = [];
    for (const e of U.edges) for (const s of clipSeg([e[0], e[1]], [e[2], e[3]], inner, true)) edgeSegs.push([W(s[0]), W(s[1])]);
    // inner line: broken where a wall runs into it, and at façade openings
    const innerSegs = [], outerSegs = [];
    const inU = (x, y) => U.fill.some((r) => x > r[0] && x < r[2] && y > r[1] && y < r[3]);
    for (let i = 0; i < P.length; i++) {
      const open = facade.filter((o) => o.edge === i).sort((x, y) => x.t0 - y.t0);
      const a = P[i], c = P[(i + 1) % P.length], ia = inner[i], ic = inner[(i + 1) % P.length];
      let t = 0;
      const emit = (t0, t1) => {
        if (t1 - t0 < 1e-5) return;
        const at = (q0, q1, s) => [q0[0] + (q1[0] - q0[0]) * s, q0[1] + (q1[1] - q0[1]) * s];
        outerSegs.push([W(at(a, c, t0)), W(at(a, c, t1))]);
        // inner line, walked in pieces so wall junctions break it
        const q0 = at(ia, ic, t0), q1 = at(ia, ic, t1);
        const stops = [0, 1];
        for (const r of U.fill) {
          const seg = segT(q0, q1, r);
          if (seg) stops.push(seg[0], seg[1]);
        }
        stops.sort((x, y) => x - y);
        for (let k = 0; k + 1 < stops.length; k++) {
          if (stops[k + 1] - stops[k] < 1e-5) continue;
          const m = at(q0, q1, (stops[k] + stops[k + 1]) / 2);
          if (!inU(m[0], m[1])) innerSegs.push([W(at(q0, q1, stops[k])), W(at(q0, q1, stops[k + 1]))]);
        }
      };
      for (const o of open) { emit(t, o.t0); t = o.t1; }
      emit(t, 1);
    }
    const windows = [], rails = [];
    for (const o of facade) {
      const q = quad(o), h = THICK.exterior;
      const corners = [q.p0, q.p1, q.off(q.p1, h), q.off(q.p0, h)].map(W);
      if (o.kind === 'window') windows.push({ gap: corners, lines: [[q.p0, q.p1], [q.off(q.p0, h), q.off(q.p1, h)], [q.off(q.p0, h / 2 - 0.025), q.off(q.p1, h / 2 - 0.025)], [q.off(q.p0, h / 2 + 0.025), q.off(q.p1, h / 2 + 0.025)]].map((s) => s.map(W)) });
      else rails.push({ gap: corners, lines: [[q.off(q.p0, 0.02), q.off(q.p1, 0.02)], [q.off(q.p0, 0.1), q.off(q.p1, 0.1)]].map((s) => s.map(W)) });
    }
    // doors in world space
    const doors = [];
    const inRects = (r, x, y) => r.rects.some((q) => x > q[0] && x < q[2] && y > q[1] && y < q[3]);
    for (const o of openings) {
      const h = o.t / 2, w = o.b - o.a, m = (o.a + o.b) / 2;
      // swing into the room it serves
      const probe = (d) => (o.axis === 'x' ? [o.p + d, m] : [m, o.p + d]);
      const pos = probe(0.2);
      const side = inRects(o.to, pos[0], pos[1]) ? 1 : -1;
      const face = o.p + side * h;
      const hinge = o.axis === 'x' ? [face, o.a] : [o.a, face];
      const leaf = o.axis === 'x' ? [face + side * w, o.a] : [o.a, face + side * w];
      const tip = o.axis === 'x' ? [face, o.b] : [o.b, face];
      const ang = (q) => Math.atan2(q[1] - hinge[1], q[0] - hinge[0]) * 180 / Math.PI + res.theta;
      let a0 = ang(leaf), a1 = ang(tip);
      // always the short way round, anticlockwise for DXF
      let sweep = ((a1 - a0) % 360 + 360) % 360;
      if (sweep > 180) { const t = a0; a0 = a1; a1 = t; sweep = 360 - sweep; }
      const wr = o.axis === 'x' ? [o.p - h, o.a, o.p + h, o.b] : [o.a, o.p - h, o.b, o.p + h];
      doors.push({ layer: o.layer, hinge: W(hinge), leaf: W(leaf), tip: W(tip), r: w, a0, a1: a0 + sweep, gap: wquad(wr).map(W), jamb: (o.axis === 'x' ? [[[o.p - h, o.a], [o.p + h, o.a]], [[o.p - h, o.b], [o.p + h, o.b]]] : [[[o.a, o.p - h], [o.a, o.p + h]], [[o.b, o.p - h], [o.b, o.p + h]]]).map((s) => s.map(W)) });
    }
    return { rooms, plate: P.map(W), inner: inner.map(W), wallFill: fillPolys, wallEdges: edgeSegs, innerSegs, outerSegs, windows, rails, doors };
  };

  // parameter range of segment a-b inside a rectangle
  function segT(a, b, r) {
    let t0 = 0, t1 = 1;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    for (const [p, q] of [[-dx, a[0] - r[0]], [dx, r[2] - a[0]], [-dy, a[1] - r[1]], [dy, r[3] - a[1]]]) {
      if (Math.abs(p) < 1e-9) { if (q < 0) return null; continue; }
      const t = q / p;
      if (p < 0) { if (t > t1) return null; if (t > t0) t0 = t; } else { if (t < t0) return null; if (t < t1) t1 = t; }
    }
    return t1 > t0 ? [t0, t1] : null;
  }

  const ROOM_TINT = { living: 0.2, dining: 0.2, bedroom: 0.12, study: 0.12, kitchen: 0.3, toilet: 0.32, utility: 0.3, balcony: 0.06, passage: 0.05, foyer: 0.05, dress: 0.12, shaft: 0.5 };
  const CORE_FILL = { corridor: '#f0efe9', lift: '#c9c6bb', stair: '#d8d5ca', shaft: '#bdbab0' };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (v) => (Math.round(v * 1000) / 1000).toString();
  const pts = (arr) => arr.map((q) => fmt(q[0]) + ',' + fmt(-q[1])).join(' ');
  const pathOf = (arr) => 'M' + arr.map((q) => fmt(q[0]) + ' ' + fmt(-q[1])).join('L') + 'Z';

  G.svg = function (res, plan, o) {
    o = o || {};
    const g = G.geometry(res, plan);
    const b = bbox(g.plate);
    const pad = o.pad === undefined ? 1.6 : o.pad;
    const vb = [b[0] - pad, -b[3] - pad, b[2] - b[0] + pad * 2, b[3] - b[1] + pad * 2];
    const sel = o.selected;
    const a = [];
    a.push('<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + vb.map(fmt).join(' ') + '" class="plan-svg" font-family="Inter,Segoe UI,Arial,sans-serif">');
    // room fills
    const hue = (i) => HUES[i % HUES.length];
    for (const r of g.rooms) {
      const dim = sel && r.uid !== sel && r.uid !== 'CORE';
      const fill = r.uid === 'CORE' ? CORE_FILL[r.type] || '#ddd' : hue(r.ui);
      const op = r.uid === 'CORE' ? 1 : (dim ? 0.04 : (ROOM_TINT[r.type] || 0.12) * (r.uid === sel ? 1.5 : 1));
      a.push('<g data-room="' + esc(r.id) + '" data-unit="' + esc(r.uid) + '">');
      for (const p of r.polys) a.push('<polygon points="' + pts(p) + '" fill="' + fill + '" fill-opacity="' + fmt(op) + '" stroke="none"/>');
      a.push('</g>');
    }
    // stair and lift marks
    for (const r of g.rooms) {
      if (r.uid !== 'CORE' || !r.polys[0] || (r.type !== 'lift' && r.type !== 'stair')) continue;
      const p = r.polys[0];
      if (p.length !== 4) continue;
      if (r.type === 'lift') a.push('<path d="M' + fmt(p[0][0]) + ' ' + fmt(-p[0][1]) + 'L' + fmt(p[2][0]) + ' ' + fmt(-p[2][1]) + 'M' + fmt(p[1][0]) + ' ' + fmt(-p[1][1]) + 'L' + fmt(p[3][0]) + ' ' + fmt(-p[3][1]) + '" stroke="#55534b" stroke-width=".04" fill="none"/>');
      else {
        const n = 11;
        let s = '';
        const long = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]) > Math.hypot(p[2][0] - p[1][0], p[2][1] - p[1][1]);
        const [A, B, C, D] = long ? [p[0], p[1], p[2], p[3]] : [p[1], p[2], p[3], p[0]];
        for (let i = 2; i < n - 1; i++) { const t = i / n; s += 'M' + fmt(A[0] + (B[0] - A[0]) * t) + ' ' + fmt(-(A[1] + (B[1] - A[1]) * t)) + 'L' + fmt(D[0] + (C[0] - D[0]) * t) + ' ' + fmt(-(D[1] + (C[1] - D[1]) * t)); }
        a.push('<path d="' + s + '" stroke="#77756b" stroke-width=".03" fill="none"/>');
      }
    }
    // walls
    const wall = o.wallColor || '#23242a';
    a.push('<path d="' + pathOf(g.plate) + pathOf(g.inner) + '" fill="' + wall + '" fill-rule="evenodd"/>');
    a.push('<g fill="' + wall + '">');
    for (const p of g.wallFill) a.push('<polygon points="' + pts(p) + '"/>');
    a.push('</g>');
    const bg = o.bg || '#ffffff';
    // windows and rails
    for (const w of g.windows) {
      a.push('<polygon points="' + pts(w.gap) + '" fill="' + bg + '"/>');
      a.push('<path d="' + w.lines.map((s) => 'M' + fmt(s[0][0]) + ' ' + fmt(-s[0][1]) + 'L' + fmt(s[1][0]) + ' ' + fmt(-s[1][1])).join('') + '" stroke="#1a78c2" stroke-width=".035" fill="none"/>');
    }
    for (const w of g.rails) {
      a.push('<polygon points="' + pts(w.gap) + '" fill="' + bg + '"/>');
      a.push('<path d="' + w.lines.map((s) => 'M' + fmt(s[0][0]) + ' ' + fmt(-s[0][1]) + 'L' + fmt(s[1][0]) + ' ' + fmt(-s[1][1])).join('') + '" stroke="' + wall + '" stroke-width=".05" fill="none"/>');
    }
    // doors
    for (const d of g.doors) {
      a.push('<polygon points="' + pts(d.gap) + '" fill="' + bg + '"/>');
      const col = d.layer === 'entrance' ? '#c8321f' : '#4a4d55', sw = d.layer === 'entrance' ? 0.055 : 0.035;
      const r0 = d.a0 * Math.PI / 180, r1 = d.a1 * Math.PI / 180;
      const s0 = [d.hinge[0] + d.r * Math.cos(r0), d.hinge[1] + d.r * Math.sin(r0)], s1 = [d.hinge[0] + d.r * Math.cos(r1), d.hinge[1] + d.r * Math.sin(r1)];
      a.push('<path d="M' + fmt(d.hinge[0]) + ' ' + fmt(-d.hinge[1]) + 'L' + fmt(d.leaf[0]) + ' ' + fmt(-d.leaf[1]) + '" stroke="' + col + '" stroke-width="' + sw + '" fill="none"/>');
      a.push('<path d="M' + fmt(s0[0]) + ' ' + fmt(-s0[1]) + 'A' + fmt(d.r) + ' ' + fmt(d.r) + ' 0 0 0 ' + fmt(s1[0]) + ' ' + fmt(-s1[1]) + '" stroke="' + col + '" stroke-width=".022" fill="none"/>');
    }
    // labels
    if (o.labels !== false) {
      for (const r of g.rooms) {
        const small = Math.min(r.bw, r.bh);
        const isCoreSmall = r.uid === 'CORE' && (r.type === 'shaft' || small < 2);
        if (isCoreSmall && r.area < 6) continue;
        if (r.type === 'shaft' && r.area < 3) continue;
        const words = r.name.toUpperCase();
        const long = Math.max(r.bw, r.bh);
        const size = Math.min(0.34, Math.max(0.15, Math.min(long / (words.length * 0.62), small * 0.24)));
        const [cx, cy] = r.center;
        const dim = sel && r.uid !== sel && r.uid !== 'CORE';
        const rotateIt = r.bh > r.bw * 1.5 && r.bw < words.length * size * 0.65;
        const tf = rotateIt ? ' transform="rotate(-90 ' + fmt(cx) + ' ' + fmt(-cy) + ')"' : '';
        a.push('<text x="' + fmt(cx) + '" y="' + fmt(-cy) + '"' + tf + ' font-size="' + fmt(size) + '" text-anchor="middle" fill="' + (dim ? '#aaa' : '#23242a') + '" font-weight="600" letter-spacing=".01">' + esc(words));
        if (r.uid !== 'CORE' && small > 1 && r.area >= 2.5) a.push('<tspan x="' + fmt(cx) + '" dy="' + fmt(size * 1.2) + '" font-size="' + fmt(size * 0.84) + '" font-weight="400" fill="' + (dim ? '#bbb' : '#55575f') + '">' + r.area.toFixed(1) + ' m²</tspan>');
        a.push('</text>');
      }
    }
    a.push('</svg>');
    return a.join('');
  };

  // ------------------------------------------------------------------ DXF
  const LAYERS = [['FG-WALL', 7], ['FG-WALL-HATCH', 253], ['FG-PLATE', 7], ['FG-WINDOW', 4], ['FG-RAIL', 8], ['FG-DOOR', 3], ['FG-ENTRANCE', 1], ['FG-LABEL', 2], ['FG-UNIT', 6], ['FG-CORE', 9]];
  const ascii = (s) => String(s).replace(/[^\x20-\x7e]/g, (c) => ({ '²': '2', '·': '-', '–': '-', '—': '-' }[c] || '?'));
  G.toDXF = function (res, plan) {
    const g = G.geometry(res, plan);
    const out = [];
    const w = (c, v) => out.push(String(c), String(v));
    const f = (v) => (Math.round(v * 1e4) / 1e4).toString();
    w(999, 'Floor plate generator - layers FG-*; units metres');
    w(0, 'SECTION'); w(2, 'HEADER'); w(9, '$ACADVER'); w(1, 'AC1009'); w(0, 'ENDSEC');
    w(0, 'SECTION'); w(2, 'TABLES');
    w(0, 'TABLE'); w(2, 'LTYPE'); w(70, 1); w(0, 'LTYPE'); w(2, 'CONTINUOUS'); w(70, 0); w(3, 'Solid line'); w(72, 65); w(73, 0); w(40, 0); w(0, 'ENDTAB');
    w(0, 'TABLE'); w(2, 'LAYER'); w(70, LAYERS.length);
    for (const [n, c] of LAYERS) { w(0, 'LAYER'); w(2, n); w(70, 0); w(62, c); w(6, 'CONTINUOUS'); }
    w(0, 'ENDTAB'); w(0, 'ENDSEC');
    w(0, 'SECTION'); w(2, 'ENTITIES');
    const line = (L, a, b) => { w(0, 'LINE'); w(8, L); w(10, f(a[0])); w(20, f(a[1])); w(30, 0); w(11, f(b[0])); w(21, f(b[1])); w(31, 0); };
    const solid = (L, q) => {
      // R12 SOLID corner order is 1 2 4 3
      w(0, 'SOLID'); w(8, L);
      const ord = q.length === 3 ? [q[0], q[1], q[2], q[2]] : [q[0], q[1], q[3], q[2]];
      ord.forEach((v, i) => { w(10 + i, f(v[0])); w(20 + i, f(v[1])); w(30 + i, 0); });
    };
    const text = (L, p, h, s) => { w(0, 'TEXT'); w(8, L); w(10, f(p[0])); w(20, f(p[1])); w(30, 0); w(40, f(h)); w(1, ascii(s)); w(72, 1); w(11, f(p[0])); w(21, f(p[1])); w(31, 0); };
    const arc = (L, c, r, a0, a1) => { w(0, 'ARC'); w(8, L); w(10, f(c[0])); w(20, f(c[1])); w(30, 0); w(40, f(r)); w(50, f(((a0 % 360) + 360) % 360)); w(51, f(((a1 % 360) + 360) % 360)); };
    // walls: double lines over a solid fill
    for (const s of g.outerSegs) line('FG-WALL', s[0], s[1]);
    for (const s of g.innerSegs) line('FG-WALL', s[0], s[1]);
    for (const s of g.wallEdges) line('FG-WALL', s[0], s[1]);
    for (const p of g.wallFill) { for (let i = 1; i + 2 < p.length; i += 2) solid('FG-WALL-HATCH', [p[0], p[i], p[i + 1], p[i + 2]]); if (p.length % 2 === 1 || p.length === 3) solid('FG-WALL-HATCH', [p[0], p[p.length - 2], p[p.length - 1]]); }
    for (let i = 0; i < g.plate.length; i++) { const a = g.plate[i], b = g.plate[(i + 1) % g.plate.length], c = g.inner[(i + 1) % g.plate.length], d = g.inner[i]; solid('FG-WALL-HATCH', [a, b, c, d]); }
    for (const o of g.windows) for (const s of o.lines) line('FG-WINDOW', s[0], s[1]);
    for (const o of g.rails) for (const s of o.lines) line('FG-RAIL', s[0], s[1]);
    for (const d of g.doors) {
      const L = d.layer === 'entrance' ? 'FG-ENTRANCE' : 'FG-DOOR';
      line(L, d.hinge, d.leaf);
      arc(L, d.hinge, d.r, d.a0, d.a1);
      for (const s of d.jamb) line('FG-WALL', s[0], s[1]);
    }
    for (const r of g.rooms) {
      if (r.area < 1.5) continue;
      text('FG-LABEL', [r.center[0], r.center[1] + 0.16], 0.2, r.name.toUpperCase());
      text('FG-LABEL', [r.center[0], r.center[1] - 0.16], 0.16, r.area.toFixed(2) + ' m2');
    }
    for (const u of plan.units) {
      const list = g.rooms.filter((r) => r.uid === u.id);
      const pts2 = list.flatMap((r) => r.polys.flat());
      const bb = bbox(pts2);
      text('FG-UNIT', [(bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2 + 0.9], 0.34, u.name + '  ' + u.type + '  ' + u.area.toFixed(1) + ' m2');
    }
    w(0, 'ENDSEC'); w(0, 'EOF');
    return out.join('\r\n') + '\r\n';
  };

  // ---------------------------------------------- Parametric Planner plan file
  // rooms are axis-aligned in the plan frame, so the planner can edit them
  G.toPlannerPlan = function (res, plan, name) {
    const J = { format: 'parametric-planner', version: 1, name: name || 'Generated floor plate', plate: 'generated', seq: 0, order: [], units: [], rooms: [], cells: [] };
    let n = 0;
    const r4 = (v) => Math.round(v * 1e4) / 1e4;
    const b = bbox(res.poly);
    const clip = (r) => [Math.max(r[0], b[0]), Math.max(r[1], b[1]), Math.min(r[2], b[2]), Math.min(r[3], b[3])].map(r4);
    for (const u of plan.units) {
      J.order.push(u.id);
      J.units.push({ id: u.id, name: u.name + ' - ' + u.type });
      for (const r of u.rooms) {
        // the planner keeps ducts with the core, not in the flat
        J.rooms.push({ id: r.id, unit: r.type === 'shaft' ? 'CORE' : u.id, type: r.type, name: r.name });
        for (const q of r.rects) { const c = clip(q); J.cells.push({ id: 'c' + (++n), room: r.id, rect: c, o: c }); }
      }
    }
    J.order.push('CORE');
    J.units.push({ id: 'CORE', name: 'Core + corridor', fixed: true });
    plan.common.forEach((c, i) => {
      const id = 'core.' + i;
      J.rooms.push({ id, unit: 'CORE', type: c.type, name: c.name });
      for (const q of c.rects) { const k = clip(q); if (k[2] - k[0] > 0.01 && k[3] - k[1] > 0.01) J.cells.push({ id: 'c' + (++n), room: id, rect: k, o: k }); }
    });
    J.seq = n;
    return J;
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = G;
})(typeof window !== 'undefined' ? window : globalThis);
