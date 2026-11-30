// Floor plate generator. Everything it knows comes from the knowledge graph:
// unit layouts (real drawn units), room size statistics, door rules, core kits.
//
//   boundary + number of units + unit mix
//     1. frame     : straighten the plate on its longest edge
//     2. wings     : find the bars of the plate (hub + arms)
//     3. core      : size it from the data, put it on a corridor (the spine)
//     4. zones     : bands, end caps, rear rooms and arms round that spine
//     5. slots     : cut zones into unit spaces by area
//     6. rooms     : warp every fitting drawn unit into each slot, in all 8
//                    orientations, check it, keep the best; a rule-built
//                    scheme competes when nothing drawn fits
//     7. checks    : the planner's functional rules on the result
//
// Works in the browser (window.FG) and in node (module.exports).
(function (root) {
  'use strict';
  const G = {};
  const EPS = 1e-6;

  // ------------------------------------------------------------ geometry
  const polyArea = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; };
  const absArea = (p) => Math.abs(polyArea(p));
  const rot = (q, deg) => { const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r); return [q[0] * c - q[1] * s, q[0] * s + q[1] * c]; };
  const bbox = (p) => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const q of p) { if (q[0] < a) a = q[0]; if (q[1] < b) b = q[1]; if (q[0] > c) c = q[0]; if (q[1] > d) d = q[1]; } return [a, b, c, d]; };
  const inPoly = (p, x, y) => {
    let c = false;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const a = p[i], b = p[j];
      if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  };
  // Sutherland-Hodgman: subject polygon against an axis-aligned window
  function clipRect(poly, r) {
    let out = poly;
    const pass = (ins, cut) => {
      const res = [];
      for (let i = 0; i < out.length; i++) {
        const a = out[i], b = out[(i + 1) % out.length], ia = ins(a), ib = ins(b);
        if (ia) res.push(a);
        if (ia !== ib) res.push(cut(a, b));
      }
      out = res;
    };
    const tx = (x) => (a, b) => [x, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])];
    const ty = (y) => (a, b) => [a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]), y];
    pass((q) => q[0] >= r[0], tx(r[0])); if (!out.length) return out;
    pass((q) => q[0] <= r[2], tx(r[2])); if (!out.length) return out;
    pass((q) => q[1] >= r[1], ty(r[1])); if (!out.length) return out;
    pass((q) => q[1] <= r[3], ty(r[3]));
    return out;
  }
  const areaIn = (poly, r) => { const c = clipRect(poly, r); return c.length > 2 ? absArea(c) : 0; };
  // length of segment a-b inside a rectangle (Liang-Barsky)
  function segIn(a, b, r) {
    let t0 = 0, t1 = 1;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    for (const [p, q] of [[-dx, a[0] - r[0]], [dx, r[2] - a[0]], [-dy, a[1] - r[1]], [dy, r[3] - a[1]]]) {
      if (Math.abs(p) < EPS) { if (q < 0) return 0; continue; }
      const t = q / p;
      if (p < 0) { if (t > t1) return 0; if (t > t0) t0 = t; } else { if (t < t0) return 0; if (t < t1) t1 = t; }
    }
    return Math.max(0, t1 - t0) * Math.hypot(dx, dy);
  }
  G.geo = { polyArea, absArea, rot, bbox, inPoly, clipRect, areaIn, segIn };

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const r3 = (v) => Math.round(v * 1000) / 1000;

  // ------------------------------------------------------------ door rules
  // the planner's own (parametric_planner/js/function.js), carried in the graph
  let RULES = {
    public: ['living', 'dining', 'foyer', 'passage'],
    serves: { bedroom: ['dress', 'toilet', 'balcony'], dress: ['toilet'], study: ['balcony', 'toilet'], kitchen: ['utility', 'balcony'], utility: ['balcony'] },
    size: { bedroom: { hard: [2.4, 7.5], soft: [2.7, 9] }, living: { hard: [2.7, 9], soft: [3, 11] }, dining: { hard: [2, 4], soft: [2.4, 6] }, study: { hard: [1.8, 4], soft: [2.1, 5] }, kitchen: { hard: [1.5, 4], soft: [1.8, 5] }, toilet: { hard: [0.9, 1.8], soft: [1.2, 2.5] } },
  };
  let PUBLIC = new Set(RULES.public);
  const canDoor = (a, b) => {
    if (PUBLIC.has(a) && PUBLIC.has(b)) return true;
    if (PUBLIC.has(a) || PUBLIC.has(b)) {
      const o = PUBLIC.has(a) ? b : a;
      return o !== 'balcony' || a === 'living' || b === 'living' || a === 'dining' || b === 'dining';
    }
    return (RULES.serves[a] || []).includes(b) || (RULES.serves[b] || []).includes(a);
  };
  const doorMin = (a, b) => (a === 'toilet' || b === 'toilet' || a === 'dress' || b === 'dress' ? 0.75 : 0.9);

  // ------------------------------------------------------------ wings
  // largest axis-aligned rectangle in a mask (histogram method)
  function largestRect(mask, nx, ny) {
    const h = new Int32Array(nx);
    let best = { a: 0 };
    for (let j = 0; j < ny; j++) {
      const st = [];
      for (let i = 0; i <= nx; i++) {
        if (i < nx) h[i] = mask[j * nx + i] ? h[i] + 1 : 0;
        const cur = i < nx ? h[i] : 0;
        let s = i;
        while (st.length && st[st.length - 1][1] >= cur) {
          const [p, ph] = st.pop();
          const a = ph * (i - p);
          if (a > best.a) best = { a, i0: p, i1: i, j0: j - ph + 1, j1: j + 1 };
          s = p;
        }
        st.push([s, cur]);
      }
    }
    return best;
  }
  function findWings(poly) {
    const b = bbox(poly), step = Math.max(0.2, Math.max(b[2] - b[0], b[3] - b[1]) / 240);
    const nx = Math.ceil((b[2] - b[0]) / step), ny = Math.ceil((b[3] - b[1]) / step), mask = new Uint8Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (inPoly(poly, b[0] + (i + 0.5) * step, b[1] + (j + 0.5) * step)) mask[j * nx + i] = 1;
    const out = [];
    for (let k = 0; k < 8; k++) {
      const r = largestRect(mask, nx, ny);
      if (!r.a) break;
      const R = [b[0] + r.i0 * step, b[1] + r.j0 * step, b[0] + r.i1 * step, b[1] + r.j1 * step];
      const w = R[2] - R[0], d = R[3] - R[1];
      if (out.length && (Math.min(w, d) < 5 || w * d < 30)) break;
      out.push(R);
      for (let j = r.j0; j < r.j1; j++) mask.fill(0, j * nx + r.i0, j * nx + r.i1);
    }
    return out;
  }

  // ------------------------------------------------------------ units
  G.typeOf = (t) => ({ Studio: 0, '1BHK': 1, '2BHK': 2, '3BHK': 3, '4BHK': 4, '5BHK': 5 }[t]);
  const unitArea = (K, t, o) => (o && o.areas && +o.areas[t] > 0 ? +o.areas[t] : K.stats.bhk[t].area.med);

  // ------------------------------------------------------------ layout
  // Working frame "S": the spine runs along x. For a spine along y every
  // coordinate is swapped first and swapped back at the end.
  const swap = (p) => p.map((q) => [q[1], q[0]]);
  const swapR = (r) => [r[1], r[0], r[3], r[2]];

  // solve position s so that the area of poly in rectFn(s) meets a target
  function bisect(poly, rectFn, lo, hi, target) {
    for (let it = 0; it < 26; it++) {
      const m = (lo + hi) / 2;
      if (areaIn(poly, rectFn(m)) < target) lo = m; else hi = m;
    }
    return (lo + hi) / 2;
  }

  // the longest run of the plate along a horizontal line
  function lineExtent(poly, y, x0Hint) {
    const xs = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]));
    }
    xs.sort((p, q) => p - q);
    let best = null;
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const has = x0Hint !== undefined && xs[i] <= x0Hint && xs[i + 1] >= x0Hint;
      if (!best || has || (!best.has && xs[i + 1] - xs[i] > best.b - best.a)) { if (!(best && best.has)) best = { a: xs[i], b: xs[i + 1], has }; }
    }
    return best;
  }

  function coreSpec(K, N, plateArea) {
    const c = K.stats.core;
    const lifts = clamp(Math.ceil(N / c.unitsPerLift), plateArea < 260 ? 1 : 2, 6);
    const stairs = plateArea < 260 ? 1 : 2;
    return { lifts, stairs, stair: c.stair, lift: c.lift, cw: c.corridorWidth };
  }

  // core rooms for one block in front of the spine. dir = +1 up, -1 down.
  function coreBlock(sp, x0, yFront, dir, depth, lifts, stairs, link, cw) {
    const out = [];
    const put = (type, name, xa, xb, d) => out.push({ type, name, rect: dir > 0 ? [xa, yFront, xb, yFront + d] : [xa, yFront - d, xb, yFront] });
    let x = x0, st = 0, lf = 0;
    const stairW = sp.stair.w * Math.max(1, sp.stair.d / depth);
    const stairD = Math.min(sp.stair.d, depth);
    const doStair = () => {
      put('stair', 'Stair ' + String.fromCharCode(65 + st + (dir < 0 ? stairs : 0)), x, x + stairW, stairD);
      if (depth - stairD > 0.2) out.push({ type: 'shaft', name: 'Services', rect: dir > 0 ? [x, yFront + stairD, x + stairW, yFront + depth] : [x, yFront - depth, x + stairW, yFront - stairD] });
      x += stairW; st++;
    };
    const doLifts = (n) => {
      if (!n) return;
      const w = n * sp.lift.w, d = Math.min(sp.lift.d, depth);
      for (let i = 0; i < n; i++) { put('lift', 'Lift ' + (++lf + (dir < 0 ? 10 : 0)), x + i * sp.lift.w, x + (i + 1) * sp.lift.w, d); }
      if (depth - d > 0.2) { const rr = dir > 0 ? [x, yFront + d, x + w, yFront + depth] : [x, yFront - depth, x + w, yFront - d]; out.push({ type: 'shaft', name: 'Services', rect: rr }); }
      x += w;
    };
    const n1 = link ? Math.ceil(lifts / 2) : lifts;
    if (stairs >= 1) doStair();
    doLifts(n1);
    let lk = null;
    if (link) { lk = [x, x + cw]; x += cw; doLifts(lifts - n1); }
    if (stairs >= 2) doStair();
    return { rooms: out, x1: x, link: lk };
  }
  const coreWidth = (sp, depth, lifts, stairs, link) => stairs * sp.stair.w * Math.max(1, sp.stair.d / depth) + lifts * sp.lift.w + (link ? sp.cw : 0);

  // all candidate layouts of one hub / spine: returns scored configurations
  function layouts(K, poly, units, o) {
    const out = [];
    const plateA = absArea(poly), N = units.length;
    const wings = findWings(poly);
    const sp = coreSpec(K, N, plateA);
    const totalT = units.reduce((t, u) => t + u.want, 0);
    const hubs = wings.filter((w) => (w[2] - w[0]) * (w[3] - w[1]) > 0.14 * plateA).slice(0, 3);
    for (const R of hubs) for (const axis of ['x', 'y']) {
      const P = axis === 'x' ? poly : swap(poly).reverse();
      const H = axis === 'x' ? R : swapR(R);
      const W = axis === 'x' ? wings : wings.map(swapR);
      const hubL = H[2] - H[0], hubD = H[3] - H[1];
      if (hubL < 8) continue;
      // positions of the spine across the hub: the middle, and hugging an
      // edge on a thin plate (single-loaded)
      const ycs = [(H[1] + H[3]) / 2];
      if (hubD < 20) ycs.push(H[1] + sp.cw / 2, H[3] - sp.cw / 2);
      if (hubD >= 15) ycs.push((H[1] + H[3]) / 2 - hubD * 0.08, (H[1] + H[3]) / 2 + hubD * 0.08);
      // arms that need a corridor of their own
      const armsUp = [], armsDn = [];
      for (const q of W) {
        if (q === H) continue;
        const ov = Math.min(q[2], H[2]) - Math.max(q[0], H[0]);
        const wq = q[2] - q[0];
        if (ov < Math.min(5, wq * 0.5)) continue;
        if (q[1] >= H[3] - 0.5 && q[3] - H[3] >= 10 && wq >= 8) armsUp.push(q);
        else if (q[3] <= H[1] + 0.5 && H[1] - q[1] >= 10 && wq >= 8) armsDn.push(q);
      }
      const cx0m = (() => { const c = (P.reduce((t, q) => t + q[0], 0) / P.length + (H[0] + H[2]) / 2) / 2; return (H[0] + H[2]) / 2 * 0.7 + c * 0.3; })();
      const coreXs = N === 1 ? [H[2] - coreWidth(sp, Math.min(hubD, sp.stair.d), sp.lifts, sp.stairs, false) / 2 - 0.6] : [cx0m, cx0m - hubL * 0.1, cx0m + hubL * 0.1];
      for (const yc of ycs) for (const cx of coreXs) {
        const span = lineExtent(P, yc, cx);
        if (!span || span.b - span.a < 8) continue;
        for (const side of ['up', 'dn', 'both']) {
          for (const capL of [0, 1]) for (const capR of [0, 1]) {
            if (capL + capR > N) continue;
            for (const rear of side === 'both' ? [0] : [0, 1, 2]) {
              const c = buildConfig(K, P, H, { axis, yc, side, capL, capR, rear, cx, span, sp, units, totalT, armsUp, armsDn, plateA });
              if (c) out.push(c);
            }
          }
        }
      }
    }
    out.sort((a, b) => a.cost - b.cost);
    return { list: out, sp };
  }

  function buildConfig(K, P, H, cf) {
    const { yc, side, capL, capR, rear, cx, span, sp, units, totalT, armsUp, armsDn, plateA, axis } = cf;
    const cw = sp.cw, top = yc + cw / 2, bot = yc - cw / 2;
    const bP = bbox(P), BIG = 1e4;
    const hubUp = H[3] - top, hubDn = bot - H[1];
    // single loaded: the spine hugs an edge, the core goes on the deep side
    if (side === 'up' && hubUp < 4.5) return null;
    if (side === 'dn' && hubDn < 4.5) return null;
    if (side === 'both' && (hubUp < 4.5 || hubDn < 4.5)) return null;
    const single = hubUp < 3 || hubDn < 3;
    if (single && side === 'both') return null;
    const depthFor = (d) => clamp(d, 3.6, Math.max(sp.stair.d, sp.lift.d));
    const depU = depthFor(hubUp), depD = depthFor(hubDn);
    // core blocks
    const blocks = [];
    let cx0, cx1;
    let rearLink = !!rear;
    if (side === 'both') {
      const nU = Math.ceil(sp.lifts / 2), wU = coreWidth(sp, depU, nU, 1, false), wD = coreWidth(sp, depD, sp.lifts - nU, sp.stairs - 1, false);
      blocks.push({ dir: 1, x0: cx - wU / 2, depth: depU, lifts: nU, stairs: 1, w: wU });
      blocks.push({ dir: -1, x0: cx - wD / 2, depth: depD, lifts: sp.lifts - nU, stairs: sp.stairs - 1, w: wD });
      cx0 = Math.min(cx - wU / 2, cx - wD / 2); cx1 = Math.max(cx + wU / 2, cx + wD / 2);
    } else {
      const dep = side === 'up' ? depU : depD, w = coreWidth(sp, dep, sp.lifts, sp.stairs, rearLink);
      const room = side === 'up' ? hubUp : hubDn;
      if (rear && room - dep < 5.5) return null;
      blocks.push({ dir: side === 'up' ? 1 : -1, x0: cx - w / 2, depth: dep, lifts: sp.lifts, stairs: sp.stairs, w, link: rearLink });
      cx0 = cx - w / 2; cx1 = cx + w / 2;
    }
    if (cx0 < span.a + 0.5 || cx1 > span.b - 0.5) return null;
    const coreRoom = sp.lifts * sp.lift.w * sp.lift.d + sp.stairs * sp.stair.w * sp.stair.d;

    // what each flat will get
    const usable = Math.max(plateA - coreRoom * 1.25 - (span.b - span.a) * cw * 0.55, plateA * 0.3);
    const sc = usable / totalT;
    const order = units.slice().sort((a, b) => b.want - a.want);
    let nextU = 0;
    const take = () => order[nextU++];

    // end caps: the largest flats; where the spine stops depends on them
    let e0 = span.a, e1 = span.b;
    const zones = [];
    const yU = BIG, yD = -BIG;
    if (capL) {
      const u = take();
      e0 = units.length === 1 ? cx0 - 1.2 : bisect(P, (s) => [-BIG, -BIG, s, BIG], span.a, cx0 - 1.2, u.want * sc);
      if (e0 > cx0 - 1 || e0 < span.a) return null;
      zones.push({ id: 'capL', kind: 'cap', rect: [-BIG, yD, e0, yU], end: 'L', units: [u] });
    }
    if (capR && nextU < units.length) {
      const u = take();
      e1 = bisect(P, (s) => [s, -BIG, BIG, BIG], span.b, cx1 + 1.2, u.want * sc);
      if (e1 < cx1 + 1) return null;
      zones.push({ id: 'capR', kind: 'cap', rect: [e1, yD, BIG, yU], end: 'R', units: [u] });
    }
    // arms split the bands and take the zones beyond the hub's edge
    const arms = [];
    for (const [list, dir] of [[armsUp, 1], [armsDn, -1]]) for (const q of list) {
      const wq = q[2] - q[0];
      let xa = (q[0] + q[2]) / 2;
      let oneSide = 0;
      if (wq < 18) { // too thin to load both sides: the corridor hugs the side nearer the core
        if (xa > cx) { xa = q[0] + cw / 2; oneSide = 1; } else { xa = q[2] - cw / 2; oneSide = -1; }
      }
      if (xa - cw / 2 < cx1 + 0.5 && xa + cw / 2 > cx0 - 0.5 && ((dir > 0) === (side === 'up') || side === 'both')) return null; // arm behind the core
      arms.push({ q, dir, xa, oneSide });
    }
    // bands
    const bandZones = (dir) => {
      const y0 = dir > 0 ? top : yD, y1 = dir > 0 ? yU : bot;
      const hubEdge = dir > 0 ? H[3] : H[1];
      const mine = arms.filter((a) => a.dir === dir).sort((a, b) => a.xa - b.xa);
      const stops = [];
      const blk = blocks.find((b) => b.dir === dir);
      for (const a of mine) stops.push([a.xa - cw / 2, a.xa + cw / 2]);
      if (blk) stops.push([blk.x0, blk.x0 + blk.w]);
      stops.sort((a, b) => a[0] - b[0]);
      const res = [];
      // with no cap, the end flats run out to whatever the plate does beyond the spine
      let x = capL ? e0 : bP[0] - 1;
      const lim = (xa, xb) => {
        if (xb - xa < 0.1) return;
        const yLim = mine.length ? (dir > 0 ? [top, hubEdge] : [hubEdge, bot]) : [y0, y1];
        res.push({ id: 'band' + (dir > 0 ? 'T' : 'B') + res.length, kind: 'band', dir, rect: [xa, yLim[0], xb, yLim[1]], line: dir > 0 ? top : bot });
      };
      for (const s of stops) { lim(x, s[0]); x = s[1]; }
      lim(x, capR ? e1 : bP[2] + 1);
      return res;
    };
    let bands = [...bandZones(1), ...bandZones(-1)];
    for (const b of bands) b.area = areaIn(P, b.rect);
    const avg = usable / units.length;
    // arm zones
    const armZones = [];
    for (const a of arms) {
      const yE = a.dir > 0 ? H[3] : H[1];
      const yFar = a.dir > 0 ? a.q[3] : a.q[1];
      const r = (x0, x1) => (a.dir > 0 ? [x0, yE, x1, BIG] : [x0, -BIG, x1, yE]);
      if (a.oneSide >= 0) armZones.push({ id: 'armR', kind: 'arm', arm: a, rect: r(a.xa + cw / 2, a.oneSide ? BIG : BIG), side: 1 });
      if (a.oneSide <= 0) armZones.push({ id: 'armL', kind: 'arm', arm: a, rect: r(-BIG, a.xa - cw / 2), side: -1 });
      a.far = yFar;
      // in a thin arm the corridor may run to the end wall: keep its strip with the flats
    }
    for (const z of armZones) z.area = areaIn(P, z.rect);
    // bars of an arm's far neighbours overlap at mid-lines
    for (const z of armZones) for (const y of armZones) {
      if (z === y || z.arm === y.arm || z.arm.dir !== y.arm.dir) continue;
      if (z.side > 0 && y.side < 0 && z.arm.xa < y.arm.xa) { const m = (z.arm.xa + y.arm.xa) / 2; z.rect[2] = m; y.rect[0] = m; }
    }
    for (const z of armZones) z.area = areaIn(P, z.rect);
    // rear zone
    const rearZ = [];
    if (rear) {
      const b = blocks[0];
      const yF = b.dir > 0 ? top + b.depth : bot - b.depth;
      rearZ.push({ id: 'rear', kind: 'rear', dir: b.dir, rect: b.dir > 0 ? [cx0, yF, cx1, BIG] : [cx0, -BIG, cx1, yF], k: rear });
      rearZ[0].area = areaIn(P, rearZ[0].rect);
      if (rearZ[0].area < 18 * rear) return null;
    }
    // how many flats in each zone: in proportion to its area, tiny zones get
    // none and wrap into a neighbour
    const free = [...bands, ...armZones, ...rearZ];
    const leftN = units.length - nextU;
    if (leftN < (rear ? rear : 0) + armZones.length) return null;
    if (rear) { rearZ[0].n = rear; }
    const open = free.filter((z) => z.kind !== 'rear');
    const openN = leftN - rear;
    const areaOpen = open.reduce((t, z) => t + z.area, 0);
    if (openN === 0 && areaOpen > 0.25 * plateA && !(capL + capR)) return null;
    // greedy largest remainder, arms at least one
    for (const z of open) { z.exact = areaOpen ? openN * z.area / areaOpen : 0; z.n = z.kind === 'arm' ? Math.max(1, Math.floor(z.exact)) : Math.floor(z.exact); }
    let used = open.reduce((t, z) => t + z.n, 0);
    const byRem = open.slice().sort((a, b) => (b.exact - b.n) - (a.exact - a.n));
    for (let i = 0; used < openN && i < 40; i++) { const z = byRem[i % byRem.length]; if (z.area / (z.n + 1) > 12) { z.n++; used++; } }
    if (used > openN) { for (const z of byRem.slice().reverse()) { while (used > openN && z.n > (z.kind === 'arm' ? 1 : 0)) { z.n--; used--; } } }
    if (used !== openN) return null;
    // a zone with no flat must have somewhere to go
    const wraps = open.filter((z) => z.n === 0);
    // fill: biggest flats to the emptiest zones
    for (const z of free) { z.units = []; }
    const rest = order.slice(nextU);
    const zs = free.filter((z) => z.n > 0);
    for (const u of rest) {
      let best = null, bv = -Infinity;
      for (const z of zs) {
        if (z.units.length >= z.n) continue;
        const have = z.units.reduce((t, q) => t + q.want * sc, 0);
        const v = (z.area - have) / (z.n - z.units.length);
        if (v > bv) { bv = v; best = z; }
      }
      if (!best) return null;
      best.units.push(u);
    }
    // cost: how far the flats are from what they asked for
    let cost = 0;
    for (const z of zs) {
      const have = z.units.reduce((t, q) => t + q.want * sc, 0);
      cost += Math.pow(Math.log(Math.max(z.area, 1) / Math.max(have, 1)), 2) * z.n * 40;
      const each = z.area / z.n;
      if (each < 16) cost += 200;
    }
    for (const z of wraps) cost += Math.min(30, 8 + z.area / 8);
    if (side === 'both' && units.length < 3) cost += 15;
    if (rear) cost += 4;
    // spine length is common area
    cost += (e1 - e0) * cw / plateA * 40;
    if (axis === 'y') cost += 0.01;
    return { cost, H, P, yc, side, capL, capR, rear, cx, cx0, cx1, span, sp, top, bot, e0, e1, blocks, zones, bands, armZones, rearZ, arms, wraps, sc, axis, cw };
  }

  // ------------------------------------------------------------ slots
  // Cut every zone into slots. A slot is rectangles + the stretch of corridor
  // it opens onto, in S coordinates.
  function makeSlots(cfg) {
    const { P, yc, sp, top, bot, blocks, cw, cx } = cfg;
    let { e0, e1 } = cfg;
    const slots = [];
    const spines = [];
    const common = [];
    const BIG = 1e4;
    const sc = cfg.sc;
    const sliceX = (z, dirOuterFirst) => {
      const [xa, y0, xb, y1] = z.rect;
      const list = z.units.slice();
      const tot = list.reduce((t, u) => t + u.want, 0);
      const cuts = [xa];
      let acc = 0;
      for (let i = 0; i + 1 < list.length; i++) {
        acc += list[i].want;
        const tgt = areaIn(P, z.rect) * acc / tot;
        cuts.push(bisect(P, (s) => [xa, y0, s, y1], xa, xb, tgt));
      }
      cuts.push(xb);
      return list.map((u, i) => ({ u, rects: [[cuts[i], y0, cuts[i + 1], y1]], x0: cuts[i], x1: cuts[i + 1], line: z.line, zone: z, kind: 'band' }));
    };
    const sliceY = (z) => {
      const [x0, ya, x1, yb] = z.rect;
      const a = z.arm;
      const inner = a.dir > 0 ? z.rect[1] : z.rect[3];
      const far = a.far;
      const list = z.units.slice();
      const tot = list.reduce((t, u) => t + u.want, 0);
      const cuts = [inner];
      const rectTo = (s) => (a.dir > 0 ? [x0, inner, x1, s] : [x0, s, x1, inner]);
      let acc = 0;
      const A = areaIn(P, z.rect);
      for (let i = 0; i + 1 < list.length; i++) {
        acc += list[i].want;
        let lo = inner, hi = far;
        for (let it = 0; it < 26; it++) { const m = (lo + hi) / 2; const v = areaIn(P, rectTo(m)); if (v < A * acc / tot) lo = m; else hi = m; }
        cuts.push((lo + hi) / 2);
      }
      cuts.push(a.dir > 0 ? BIG : -BIG);
      return list.map((u, i) => {
        const p = cuts[i], q = cuts[i + 1];
        return { u, rects: [a.dir > 0 ? [x0, p, x1, q] : [x0, q, x1, p]], y0: Math.min(p, q), y1: Math.max(p, q), zone: z, kind: 'arm', arm: a };
      });
    };

    // band slots
    const bandSlots = [];
    for (const z of cfg.bands) {
      if (!z.n) continue;
      // bigger flats towards the plate's ends: corners get the most façade
      const outerLeft = (z.rect[0] + z.rect[2]) / 2 < cx;
      z.units.sort((a, b) => (outerLeft ? b.want - a.want : a.want - b.want));
      bandSlots.push(...sliceX(z));
    }
    for (const s of bandSlots) slots.push(s);

    // how far the spine must run, if no cap ends it
    const touch = 1.9;
    const bandFirst = bandSlots.length ? Math.min(...bandSlots.map((s) => s.x1)) : Infinity;
    const bandLast = bandSlots.length ? Math.max(...bandSlots.map((s) => s.x0)) : -Infinity;
    const armXs = cfg.arms.map((a) => a.xa);
    const coreMin = cfg.cx0, coreMax = cfg.cx1;
    if (!cfg.capL) e0 = Math.max(cfg.span.a, Math.min(coreMin, bandFirst - touch, ...armXs.map((x) => x - cw / 2)));
    if (!cfg.capR) e1 = Math.min(cfg.span.b, Math.max(coreMax, bandLast + touch, ...armXs.map((x) => x + cw / 2)));
    // a cap-less plate end: the corridor strip beyond the spine's end goes to the flats either side
    const endStrip = (x0, x1, list) => {
      if (x1 - x0 < 0.01) return;
      const up = list.find((s) => s.line === top), dn = list.find((s) => s.line === bot);
      if (up && dn) { up.rects.push([x0, yc, x1, top]); dn.rects.push([x0, bot, x1, yc]); } else if (up || dn) (up || dn).rects.push([x0, bot, x1, top]);
      else common.push({ type: 'corridor', name: 'Lobby', rect: [x0, bot, x1, top] });
    };
    if (!cfg.capL) { const L = bandSlots.filter((s) => s.x0 < e0 - 0.01).sort((a, b) => a.x0 - b.x0); endStrip(-BIG, e0, L); }
    if (!cfg.capR) { const R = bandSlots.filter((s) => s.x1 > e1 + 0.01).sort((a, b) => b.x1 - a.x1); endStrip(e1, BIG, R); }

    // caps
    for (const z of cfg.zones) {
      const u = z.units[0];
      slots.push({ u, rects: [z.rect.slice()], zone: z, kind: 'cap', end: z.end });
    }
    // core rooms, corridor
    const coreRooms = [];
    const blockRects = [];
    for (const b of blocks) {
      const yF = b.dir > 0 ? top : bot;
      const res = coreBlock(sp, b.x0, yF, b.dir, b.depth, b.lifts, b.stairs, b.link, cw);
      coreRooms.push(...res.rooms);
      blockRects.push({ b, rect: b.dir > 0 ? [b.x0, top, b.x0 + b.w, top + b.depth] : [b.x0, bot - b.depth, b.x0 + b.w, bot] });
      if (res.link) {
        const yB = b.dir > 0 ? top + b.depth : bot - b.depth;
        common.push({ type: 'corridor', name: 'Lobby link', rect: b.dir > 0 ? [res.link[0], top, res.link[1], yB] : [res.link[0], yB, res.link[1], bot] });
        b.linkAt = res.link;
      }
    }
    common.push({ type: 'corridor', name: 'Lift lobby / corridor', rect: [e0, bot, e1, top] });
    // arms: their corridor and slots
    for (const a of cfg.arms) {
      const yE = a.dir > 0 ? top : bot;
      // run the corridor until the last flat is touched
      const zs = cfg.armZones.filter((z) => z.arm === a);
      let reach = a.dir > 0 ? -Infinity : Infinity;
      for (const z of zs) {
        if (!z.units.length) continue;
        z.units.sort((p, q) => p.want - q.want);
        const list = sliceY(z);
        for (const s of list) {
          s.xLine = z.side > 0 ? a.xa + cw / 2 : a.xa - cw / 2;
          slots.push(s);
          const inner = a.dir > 0 ? s.y0 : s.y1;
          if (a.dir > 0) reach = Math.max(reach, inner + touch); else reach = Math.min(reach, inner - touch);
        }
      }
      const edge = a.dir > 0 ? a.far : a.far;
      if (a.dir > 0) reach = Math.min(reach, edge); else reach = Math.max(reach, edge);
      common.push({ type: 'corridor', name: 'Wing corridor', rect: a.dir > 0 ? [a.xa - cw / 2, yE, a.xa + cw / 2, reach] : [a.xa - cw / 2, reach, a.xa + cw / 2, yE] });
      a.reach = reach;
      // past the corridor's end its strip goes to the end flat
      const zSlots = slots.filter((s) => s.arm === a);
      const farSlots = zSlots.slice().sort((p, q) => (a.dir > 0 ? q.y1 - p.y1 : p.y0 - q.y0));
      const rectEnd = a.dir > 0 ? [a.xa - cw / 2, reach, a.xa + cw / 2, BIG] : [a.xa - cw / 2, -BIG, a.xa + cw / 2, reach];
      if (farSlots.length && areaIn(P, rectEnd) > 0.01) {
        const first = farSlots[0], second = farSlots.find((s) => s.zone !== first.zone && (a.dir > 0 ? s.y1 > reach : s.y0 < reach));
        if (second) { const m = a.xa; const l = first.zone.side < 0 ? first : second, r = first.zone.side < 0 ? second : first; l.rects.push([rectEnd[0], rectEnd[1], m, rectEnd[3]]); r.rects.push([m, rectEnd[1], rectEnd[2], rectEnd[3]]); } else first.rects.push(rectEnd);
      }
    }
    // rear flats, at the end of the link
    for (const z of cfg.rearZ) {
      const b = blocks[0], k = z.k, list = z.units.slice();
      const yF = b.dir > 0 ? z.rect[1] : z.rect[3];
      const L = b.linkAt;
      if (k === 1) slots.push({ u: list[0], rects: [z.rect.slice()], kind: 'rear', linkAt: L, yF, dir: b.dir, zone: z });
      else {
        const m = (L[0] + L[1]) / 2;
        slots.push({ u: list[0], rects: [[z.rect[0], z.rect[1], m, z.rect[3]]], kind: 'rear', linkAt: [L[0], m], yF, dir: b.dir, zone: z });
        slots.push({ u: list[1], rects: [[m, z.rect[1], z.rect[2], z.rect[3]]], kind: 'rear', linkAt: [m, L[1]], yF, dir: b.dir, zone: z });
      }
    }
    // behind a core block with no rear flats: thin leftovers join the core,
    // anything else wraps round into the flats either side
    for (const br of blockRects) {
      const { b, rect } = br;
      if (b.link) continue;
      const hubEdge = b.dir > 0 ? cfg.H[3] : cfg.H[1];
      const armBeyond = cfg.arms.some((q) => q.dir === b.dir);
      const rr = b.dir > 0 ? [rect[0], rect[3], rect[2], armBeyond ? hubEdge : BIG] : [rect[0], armBeyond ? hubEdge : -BIG, rect[2], rect[1]];
      if (rr[3] - rr[1] < 0.05) continue;
      const A = areaIn(P, rr);
      if (A < 0.05) continue;
      const depth = Math.abs((b.dir > 0 ? rect[3] : rect[1]) - hubEdge);
      if (depth < 2.2) { coreRooms.push({ type: 'shaft', name: 'Services', rect: rr }); continue; }
      const m = (rect[0] + rect[2]) / 2;
      const nb = (x, left) => slots.filter((s) => (s.line === (b.dir > 0 ? top : bot) && (left ? Math.abs(s.x1 - rect[0]) < 0.02 : Math.abs(s.x0 - rect[2]) < 0.02)));
      const L = nb(m, true)[0], R = nb(m, false)[0];
      const lr = [rr[0], rr[1], m, rr[3]], rrr = [m, rr[1], rr[2], rr[3]];
      if (L && R) { L.rects.push(lr); R.rects.push(rrr); } else if (L || R) (L || R).rects.push(rr);
      else coreRooms.push({ type: 'shaft', name: 'Services', rect: rr });
    }
    // zones with no flat wrap into a neighbour
    for (const z of cfg.wraps) {
      if (z.area < 0.05) continue;
      const near = slots.map((s) => {
        let d = Infinity;
        for (const r of s.rects) {
          const dx = Math.max(z.rect[0] - r[2], r[0] - z.rect[2], 0), dy = Math.max(z.rect[1] - r[3], r[1] - z.rect[3], 0);
          d = Math.min(d, dx + dy);
        }
        return { s, d };
      }).sort((a, b) => a.d - b.d)[0];
      if (near && near.d < 3) near.s.rects.push(z.rect.slice());
      else common.push({ type: 'shaft', name: 'Services', rect: z.rect.slice() });
    }
    // caps also take the end of the corridor line (already in their rect);
    // openings of each slot
    for (const s of slots) {
      s.access = [];
      if (s.kind === 'band') { const a = Math.max(s.x0, e0), b = Math.min(s.x1, e1); if (b - a > 0.05) s.access.push({ axis: 'y', p: s.line, a, b, out: s.line === top ? 1 : -1 }); }
      if (s.kind === 'cap') s.access.push({ axis: 'x', p: s.end === 'L' ? e0 : e1, a: bot, b: top, out: s.end === 'L' ? -1 : 1 });
      if (s.kind === 'rear') s.access.push({ axis: 'y', p: s.yF, a: s.linkAt[0], b: s.linkAt[1], out: s.dir });
      if (s.kind === 'arm') {
        const a = s.arm, lo = Math.max(s.y0, a.dir > 0 ? (a.dir > 0 ? top : a.reach) : a.reach), hi = Math.min(s.y1, a.dir > 0 ? a.reach : bot);
        if (hi - lo > 0.05) s.access.push({ axis: 'x', p: s.xLine, a: lo, b: hi, out: s.zone.side });
      }
    }
    // one grid for everything, so neighbours meet exactly
    const q5 = (v) => Math.round(v * 200) / 200;
    for (const c of [...common, ...coreRooms]) c.rect = c.rect.map(q5);
    for (const s of slots) {
      s.rects = s.rects.map((r) => r.map(q5));
      for (const a of s.access) { a.p = q5(a.p); a.a = q5(a.a); a.b = q5(a.b); }
    }
    const fixedR = [...common, ...coreRooms].map((c) => c.rect);
    const earlier = [];
    for (const s of slots) { s.blocked = fixedR.concat(earlier); earlier.push(...s.rects); }
    return { slots, common, coreRooms, e0, e1 };
  }

  // ------------------------------------------------------------ warp
  // A template is grid lines + rectangles. Warp keeps its topology and moves
  // the lines: rooms that must stay compact keep their size, habitable rooms
  // take the difference. The room with the entrance is slid to the door.
  const RIGID = { toilet: [0.85, 1.25], utility: [0.8, 1.3], passage: [0.85, 1.2], foyer: [0.8, 1.4], balcony: [0.75, 1.35], shaft: [0.9, 1.1], dress: [0.75, 1.4], kitchen: [0.8, 1.35] };
  function warpAxis(lines, spans, types, total, anchor) {
    // lines: sorted template coordinates; returns mapped positions from 0 to total
    const n = lines.length - 1, base = [];
    for (let i = 0; i < n; i++) base.push(lines[i + 1] - lines[i]);
    const flex = new Array(n), lo = new Array(n), hi = new Array(n);
    for (let i = 0; i < n; i++) {
      let l = 0.55, h = 2.2, isRigid = true, anyFlex = false;
      for (const t of spans[i]) { const q = RIGID[t]; if (q) { l = Math.max(l, q[0]); h = Math.min(h, q[1]); } else anyFlex = true; }
      if (anyFlex) { isRigid = false; }
      flex[i] = !isRigid; lo[i] = l * base[i]; hi[i] = Math.max(l, h) * base[i];
    }
    const solve = (from, to, T) => {
      // scale intervals from..to-1 to sum T: flex intervals absorb first
      const sum = (f) => { let s = 0; for (let i = from; i < to; i++) s += f(i); return s; };
      const B = sum((i) => base[i]);
      if (B < EPS) return { sizes: [], ok: true };
      const k = T / B, sizes = [];
      for (let i = from; i < to; i++) sizes.push(flex[i] ? base[i] * k : clamp(base[i] * k, lo[i], hi[i]));
      const fixedSum = (() => { let s = 0; for (let i = from; i < to; i++) if (!flex[i]) s += sizes[i - from]; return s; })();
      const flexBase = sum((i) => (flex[i] ? base[i] : 0));
      if (flexBase > EPS && T - fixedSum > 0) { const kf = (T - fixedSum) / flexBase; for (let i = from; i < to; i++) if (flex[i]) sizes[i - from] = base[i] * kf; } else if (flexBase <= EPS) {
        const kk = T / sizes.reduce((a, b) => a + b, 0); for (let i = 0; i < sizes.length; i++) sizes[i] *= kk;
      } else { const kk = T / sizes.reduce((a, b) => a + b, 0); for (let i = 0; i < sizes.length; i++) sizes[i] *= kk; }
      return { sizes };
    };
    let sizes;
    if (anchor && anchor.i0 >= 0) {
      // keep the entry room's span at its size, centred on the door
      const { i0, i1, at } = anchor;
      const wid = solve(i0, i1, (lines[i1] - lines[i0]) * (total / (lines[n] - lines[0]))).sizes;
      const w = wid.reduce((a, b) => a + b, 0);
      const startAt = clamp(at - w / 2, Math.min(i0, 1) ? 0.9 * Math.min(1, (lines[i0] - lines[0]) / 3) : 0, Math.max(0, total - w - (i1 < n ? 0.5 : 0)));
      const left = i0 > 0 ? solve(0, i0, startAt).sizes : [];
      const right = i1 < n ? solve(i1, n, total - startAt - w).sizes : [];
      sizes = [...left, ...wid, ...right];
      if (i0 === 0 && startAt > 0.01) sizes[0] += 0;
    } else sizes = solve(0, n, total).sizes;
    const res = [0];
    for (const s of sizes) res.push(res[res.length - 1] + s);
    const k = total / (res[res.length - 1] || 1);
    return res.map((v) => v * k);
  }

  function applySym(tpl, sym) {
    const W = tpl.w, D = tpl.d;
    return tpl.rects.map(([r, x0, y0, x1, y1]) => {
      let a = x0, b = y0, c = x1, d = y1;
      if (sym & 1) { const t = W - a; a = W - c; c = t; }
      if (sym & 2) { const t = D - b; b = D - d; d = t; }
      if (sym & 4) { let t = a; a = b; b = t; t = c; c = d; d = t; }
      return [r, a, b, c, d];
    });
  }

  // ------------------------------------------------------------ fit
  function slotInfo(slot, plate, cfg) {
    const rects = slot.rects.map((r) => { const c = clipRect(plate.P, r); if (c.length < 3) return null; const b = bbox(c); return [Math.max(r[0], b[0]), Math.max(r[1], b[1]), Math.min(r[2], b[2]), Math.min(r[3], b[3])]; }).filter(Boolean);
    if (!rects.length) return null;
    const b = [Math.min(...rects.map((r) => r[0])), Math.min(...rects.map((r) => r[1])), Math.max(...rects.map((r) => r[2])), Math.max(...rects.map((r) => r[3]))];
    const blocked = slot.blocked || [];
    let area = rects.reduce((t, r) => t + areaIn(plate.P, r), 0);
    for (const q of blocked) for (const r of rects) { const o = [Math.max(q[0], r[0]), Math.max(q[1], r[1]), Math.min(q[2], r[2]), Math.min(q[3], r[3])]; if (o[2] > o[0] && o[3] > o[1]) area -= areaIn(plate.P, o); }
    return { rects, box: b, area, access: slot.access, blocked };
  }

  // Grid plan of one flat: cells keyed by room, from warped rectangles.
  function gridFrom(rw, info, plate, roomsMeta) {
    const P = plate.P;
    const xs = new Set(), ys = new Set();
    const round = (v) => Math.round(v * 200) / 200;
    for (const r of rw) { if (r[3] - r[1] > 0.02) { xs.add(round(r[1])); xs.add(round(r[3])); ys.add(round(r[2])); ys.add(round(r[4])); } }
    for (const r of info.rects) { xs.add(round(r[0])); xs.add(round(r[2])); ys.add(round(r[1])); ys.add(round(r[3])); }
    for (const r of info.blocked || []) { xs.add(round(r[0])); xs.add(round(r[2])); ys.add(round(r[1])); ys.add(round(r[3])); }
    const X = [...xs].filter((v) => v >= info.box[0] - 0.01 && v <= info.box[2] + 0.01).sort((a, b) => a - b);
    const Y = [...ys].filter((v) => v >= info.box[1] - 0.01 && v <= info.box[3] + 0.01).sort((a, b) => a - b);
    const nx = X.length - 1, ny = Y.length - 1;
    if (nx < 1 || ny < 1) return null;
    const cell = new Int16Array(nx * ny).fill(-2); // -2 outside the slot, -1 unassigned
    for (let j = 0; j < ny; j++) {
      const ym = (Y[j] + Y[j + 1]) / 2;
      for (let i = 0; i < nx; i++) {
        const xm = (X[i] + X[i + 1]) / 2;
        let inside = false;
        for (const r of info.rects) if (xm > r[0] && xm < r[2] && ym > r[1] && ym < r[3]) { inside = true; break; }
        if (!inside) continue;
        if (info.blocked && info.blocked.some((r) => xm > r[0] && xm < r[2] && ym > r[1] && ym < r[3])) continue;
        if (plate.ortho ? !inPoly(P, xm, ym) : areaIn(P, [X[i], Y[j], X[i + 1], Y[j + 1]]) < 0.012) continue;
        let v = -1;
        for (const r of rw) if (xm > r[1] && xm < r[3] && ym > r[2] && ym < r[4]) { v = r[0]; break; }
        cell[j * nx + i] = v;
      }
    }
    // fill holes into the neighbour that can best take them
    const pref = (t) => ({ living: 5, dining: 5, bedroom: 4, study: 4, passage: 3, foyer: 3, balcony: 2, dress: 2, kitchen: 2, utility: 1, toilet: 1, shaft: 0 }[t] || 1);
    for (let pass = 0; pass < 40; pass++) {
      let left = 0;
      const next = cell.slice();
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        if (cell[j * nx + i] !== -1) continue;
        const score = new Map();
        const add = (ii, jj, len) => { if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) return; const v = cell[jj * nx + ii]; if (v >= 0) score.set(v, (score.get(v) || 0) + len * (1 + pref(roomsMeta[v].type))); };
        add(i - 1, j, Y[j + 1] - Y[j]); add(i + 1, j, Y[j + 1] - Y[j]); add(i, j - 1, X[i + 1] - X[i]); add(i, j + 1, X[i + 1] - X[i]);
        if (!score.size) { left++; continue; }
        let bv = -1, br = -1;
        for (const [k, v] of score) if (v > bv) { bv = v; br = k; }
        next[j * nx + i] = br;
      }
      cell.set(next);
      if (!left) break;
    }
    return { X, Y, nx, ny, cell };
  }

  const fullCellCache = new Map();
  function evalGrid(g, meta, info, plate) {
    const { X, Y, nx, ny, cell } = g, P = plate.P;
    const n = meta.length;
    const R = meta.map((m, k) => ({ k, type: m.type, name: m.name, area: 0, light: 0, big: null, cells: [], x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 }));
    const adj = new Map();
    const key = (a, b) => (a < b ? a * 1000 + b : b * 1000 + a);
    const addRun = (a, b, axis, p, s0, s1) => {
      if (!plate.ortho) {
        const inP = (t) => (axis === 'x' ? inPoly(P, p, t) : inPoly(P, t, p));
        const i0 = inP(s0 + 0.02), i1 = inP(s1 - 0.02);
        if (!i0 && !i1) { if (!inP((s0 + s1) / 2)) return; }
        else if (i0 !== i1) {
          let lo = i0 ? s0 : s1, hi = i0 ? s1 : s0;
          for (let it = 0; it < 12; it++) { const m = (lo + hi) / 2; if (inP(m)) lo = m; else hi = m; }
          if (i0) s1 = lo - 0.08; else s0 = lo + 0.08;
          if (s1 - s0 < 0.05) return;
        }
      }
      const k = key(a, b);
      let e = adj.get(k);
      if (!e) { e = { a: Math.min(a, b), b: Math.max(a, b), len: 0, best: null, cur: null }; adj.set(k, e); }
      e.len += s1 - s0;
      if (e.cur && e.cur.axis === axis && Math.abs(e.cur.p - p) < 1e-6 && Math.abs(e.cur.s1 - s0) < 1e-6) e.cur.s1 = s1; else e.cur = { axis, p, s0, s1, low: 0 };
      e.cur.low = a;
      if (!e.best || e.cur.s1 - e.cur.s0 > e.best.s1 - e.best.s0) e.best = e.cur;
    };
    const pe = plate.edges;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const v = cell[j * nx + i];
      if (v < 0) continue;
      const r = R[v];
      const rect = [X[i], Y[j], X[i + 1], Y[j + 1]];
      const whole = (rect[2] - rect[0]) * (rect[3] - rect[1]);
      let edgeCell = i === 0 || j === 0 || i === nx - 1 || j === ny - 1 || cell[j * nx + i - 1] === -2 || cell[j * nx + i + 1] === -2 || cell[(j - 1) * nx + i] === -2 || cell[(j + 1) * nx + i] === -2;
      let A = whole;
      if (!plate.ortho && edgeCell) A = areaIn(P, rect);
      r.area += A;
      r.cells.push(rect);
      if (whole > (r.big ? r.big : 0)) r.big = whole;
      if (rect[0] < r.x0) r.x0 = rect[0]; if (rect[1] < r.y0) r.y0 = rect[1]; if (rect[2] > r.x1) r.x1 = rect[2]; if (rect[3] > r.y1) r.y1 = rect[3];
      if (edgeCell) {
        const g2 = [rect[0] - 0.01, rect[1] - 0.01, rect[2] + 0.01, rect[3] + 0.01];
        for (const e of pe) {
          if (e.x1 < g2[0] || e.x0 > g2[2] || e.y1 < g2[1] || e.y0 > g2[3]) continue;
          r.light += segIn(e.a, e.b, g2);
        }
      }
      if (i + 1 < nx) { const w = cell[j * nx + i + 1]; if (w >= 0 && w !== v) addRun(v, w, 'x', X[i + 1], Y[j], Y[j + 1]); }
    }
    for (let i = 0; i < nx; i++) for (let j = 0; j + 1 < ny; j++) {
      const v = cell[j * nx + i], w = cell[(j + 1) * nx + i];
      if (v >= 0 && w >= 0 && v !== w) addRun(v, w, 'y', Y[j + 1], X[i], X[i + 1]);
    }
    const live = R.filter((r) => r.cells.length);
    // merged main body: largest single rectangle from cells
    for (const r of live) {
      r.long = Math.max(r.x1 - r.x0, r.y1 - r.y0);
      r.side = Math.min(r.x1 - r.x0, r.y1 - r.y0);
      if (r.cells.length > 1 && r.area < (r.x1 - r.x0) * (r.y1 - r.y0) * 0.985) {
        let best = 0, sd = 0;
        for (const c of mergeCells(r.cells)) { const a = (c[2] - c[0]) * (c[3] - c[1]); if (a > best) { best = a; sd = Math.min(c[2] - c[0], c[3] - c[1]); } }
        r.side = sd;
      }
    }
    // access: which room touches the corridor
    const accessLen = new Map();
    const accessRun = new Map();
    for (const a of info.access) {
      for (const r of live) for (const c of r.cells) {
        let ov = 0, s0, s1;
        if (a.axis === 'y') { if (Math.abs((a.out > 0 ? c[1] : c[3]) - a.p) > 0.011) continue; s0 = Math.max(a.a, c[0]); s1 = Math.min(a.b, c[2]); } else { if (Math.abs((a.out > 0 ? c[0] : c[2]) - a.p) > 0.011) continue; s0 = Math.max(a.a, c[1]); s1 = Math.min(a.b, c[3]); }
        ov = s1 - s0;
        if (ov <= 0) continue;
        accessLen.set(r.k, (accessLen.get(r.k) || 0) + ov);
        const q = accessRun.get(r.k);
        if (!q || ov > q.s1 - q.s0) accessRun.set(r.k, { axis: a.axis === 'y' ? 'y' : 'x', p: a.p, s0, s1, out: a.out });
      }
    }
    // light from balconies
    const nb = new Map(live.map((r) => [r.k, []]));
    for (const e of adj.values()) {
      if (!nb.has(e.a) || !nb.has(e.b)) continue;
      nb.get(e.a).push([e.b, e]); nb.get(e.b).push([e.a, e]);
      if (R[e.a].type === 'balcony' && e.len > 0.5) R[e.b].light += e.len;
      if (R[e.b].type === 'balcony' && e.len > 0.5) R[e.a].light += e.len;
    }
    return { R, live, adj, nb, accessLen, accessRun };
  }

  function judge(ev, want, K) {
    const { R, live, nb, accessLen, accessRun } = ev;
    const issues = [];
    let score = 0;
    const add = (sev, w, msg, room) => { issues.push({ sev, msg, room }); score += w; };
    const types = live.map((r) => r.type);
    const count = (t) => types.filter((x) => x === t).length;
    const beds = count('bedroom');
    if (want !== undefined && beds !== want) add('error', 500 * Math.abs(beds - want), beds + ' bedrooms instead of ' + want);
    if (!count('living')) add('error', 400, 'no living room');
    if (count('living') > 1) add('warn', 30, count('living') + ' living rooms');
    if (!count('kitchen')) add('error', 400, 'no kitchen');
    if (count('kitchen') > 1) add('warn', 30, count('kitchen') + ' kitchens');
    if (!count('toilet')) add('error', 400, 'no toilet');
    if (beds >= 2 && count('toilet') < 2) add('warn', 12, beds + ' bedrooms share one toilet');
    // entrance
    const pref = { foyer: 0, passage: 1, dining: 2, living: 3 };
    const entries = live.filter((r) => PUBLIC.has(r.type) && (accessLen.get(r.k) || 0) >= 0.95).sort((a, b) => pref[a.type] - pref[b.type] || (accessLen.get(b.k) - accessLen.get(a.k)));
    const walk = (start) => {
      const parent = new Map([[start, null]]), q = [start];
      while (q.length) {
        const r = q.shift(), tr = R[r].type;
        const list = nb.get(r).slice().sort((x, y) => PUBLIC.has(R[y[0]].type) - PUBLIC.has(R[x[0]].type));
        for (const [m, e] of list) {
          if (parent.has(m)) continue;
          const tm = R[m].type;
          if (!canDoor(tr, tm)) continue;
          const run = e.best ? e.best.s1 - e.best.s0 : 0;
          if (run < doorMin(tr, tm)) continue;
          if (!PUBLIC.has(tr) && !(RULES.serves[tr] || []).includes(tm)) continue;
          parent.set(m, { from: r, e });
          if (PUBLIC.has(tm)) q.unshift(m); else q.push(m);
        }
      }
      return parent;
    };
    let entry = null, reach = new Map();
    for (const e of entries.slice(0, 4)) {
      const p = walk(e.k);
      if (p.size > reach.size) { reach = p; entry = e; }
    }
    if (!entry) add('error', 900, 'no entrance onto the corridor');
    else if (entry.type === 'living' || entry.type === 'dining') score += 6;
    if (entry) {
      for (const r of live) {
        if (reach.has(r.k) || r.type === 'shaft') continue;
        add('error', r.type === 'balcony' ? 45 : 170, r.name + ' cannot be reached', r.k);
      }
      for (const r of live) {
        if (r.type !== 'kitchen' || !reach.has(r.k)) continue;
        const f = reach.get(r.k);
        if (f && !['living', 'dining', 'foyer', 'passage'].includes(R[f.from].type)) add('warn', 22, r.name + ' is not off the living or dining', r.k);
      }
      for (const r of live) if (r.type === 'living' && reach.has(r.k)) {
        let h = 0, x = r.k; while (reach.get(x)) { x = reach.get(x).from; h++; }
        if (h > 2) add('warn', 10, 'Living is ' + h + ' rooms from the door', r.k);
      }
      if (beds >= 2 && count('toilet') >= 2 && !live.some((r) => r.type === 'toilet' && reach.has(r.k) && reach.get(r.k) && PUBLIC.has(R[reach.get(r.k).from].type))) add('warn', 6, 'no common toilet', null);
    }
    // light and size
    for (const r of live) {
      const t = r.type;
      if ((t === 'living' || t === 'bedroom') && r.light < 1) add('error', 240, r.name + ' has no window', r.k);
      else if (t === 'living' && r.light < 2.2) add('warn', 18, 'Living has a short window wall', r.k);
      else if (t === 'study' && r.light < 0.9 && r.area > 6) add('warn', 8, r.name + ' has no window', r.k);
      else if (t === 'kitchen' && r.light < 0.6 && !nb.get(r.k).some((q) => R[q[0]].type === 'shaft') && !live.some((u) => u.type === 'utility' && u.light >= 0.6 && nb.get(r.k).some((q) => q[0] === u.k))) add('warn', 18, r.name + ' has no window or ventilation duct', r.k);
      else if (t === 'toilet' && r.light < 0.4 && !nb.get(r.k).some((q) => R[q[0]].type === 'shaft')) score += 1.5;
      const z = RULES.size[t];
      if (z) {
        if (r.side < z.hard[0] - 1e-6 || r.area < z.hard[1] - 1e-6) add('error', 130, r.name + ' is too small (' + r.side.toFixed(2) + ' m, ' + r.area.toFixed(1) + ' m²)', r.k);
        else if (r.side < z.soft[0] - 1e-6 || r.area < z.soft[1] - 1e-6) add('warn', 14, r.name + ' is tight (' + r.side.toFixed(2) + ' m, ' + r.area.toFixed(1) + ' m²)', r.k);
      }
      // proportion and size against what the drawings use
      const st = K.stats.room[t];
      if (st && st.area && r.area > st.area.p90 * 1.9 && t !== 'passage') add('warn', Math.min(40, 6 * (r.area / st.area.p90)), r.name + ' is oversized (' + r.area.toFixed(1) + ' m²)', r.k);
      const asp = r.long / Math.max(r.side, 0.1);
      if (['living', 'bedroom', 'dining', 'kitchen', 'study'].includes(t) && asp > 2.4) score += (asp - 2.4) * 16;
      if (t === 'toilet' && asp > 3) score += 8;
      if (r.cells.length > 12 && t !== 'passage') score += 2;
      if (t === 'passage' && r.side > 2.6) score += (r.side - 2.6) * 6;
      if (t === 'balcony' && r.side > 3) score += (r.side - 3) * 8;
    }
    const doors = [];
    for (const [k, p] of reach) if (p) doors.push({ from: p.from, to: k, run: p.e.best });
    const errors = issues.filter((i) => i.sev === 'error').length;
    return { score, issues, doors, entry: entry ? { room: entry.k, run: accessRun.get(entry.k) } : null, errors };
  }

  // role swaps: a bedroom or living stuck without a window trades places with
  // a dry room that has one (the planner's organiser, on rooms that fit)
  function repairRoles(ev, meta) {
    const { R, live } = ev;
    let changed = false;
    const fit = (r, t) => { const z = RULES.size[t]; return !z || (r.side >= z.soft[0] && r.area >= z.soft[1]); };
    for (const r of live) {
      if ((r.type !== 'bedroom' && r.type !== 'living') || r.light >= 1) continue;
      const cand = live.filter((q) => ['dining', 'study', 'bedroom', 'dress'].includes(q.type) && q !== r && q.light >= 1.2 && fit(q, r.type) && fit(r, q.type === 'dress' ? 'study' : q.type)).sort((a, b) => b.area - a.area)[0];
      if (cand && !(cand.type === 'bedroom' && r.type === 'bedroom')) {
        const ta = meta[r.k].type, na = meta[r.k].name, tb = meta[cand.k].type, nb = meta[cand.k].name;
        meta[r.k].type = tb; meta[r.k].name = nb; meta[cand.k].type = ta; meta[cand.k].name = na;
        r.type = tb; r.name = nb; cand.type = ta; cand.name = na;
        changed = true;
      }
    }
    return changed;
  }

  // ------------------------------------------------------------ rule scheme
  // When no drawn unit fits a slot: the commonest arrangement in the data for
  // a single-façade flat. Service row on the corridor, a passage behind it,
  // habitable rooms on the façade, en-suite cut from the bedroom's back.
  function scheme(type, W, D, at, K, v) {
    v = v || 0;
    const n = G.typeOf(type);
    const rooms = [], rects = [];
    const add = (t, name, x0, y0, x1, y1) => { if (x1 - x0 < 0.3 || y1 - y0 < 0.3) return; let k = rooms.findIndex((r) => r.name === name); if (k < 0) { k = rooms.length; rooms.push({ type: t, name }); } rects.push([k, x0, y0, x1, y1]); };
    const ds = clamp(D * 0.27, D < 7.5 ? 2.0 : 2.3, 3.3), pd = n >= 2 ? (D < 7.5 ? 1.0 : 1.15) : 0;
    const foyW = clamp(W * 0.12, 1.5, 2.1);
    const fx0 = clamp(at - foyW / 2, 0, W - foyW);
    const fx1 = fx0 + foyW;
    const yC = ds + pd;
    const facDepth = D - yC;
    const liveW = clamp(W * ((n >= 3 ? 0.34 : n === 2 ? 0.42 : n === 1 ? 0.55 : 1) + (v === 1 ? 0.08 : v === 2 ? -0.05 : 0)), Math.min(3.4, W), Math.min(6.4, W));
    // living sits over the door
    const lx0 = clamp((fx0 + fx1) / 2 - liveW / 2, 0, W - liveW), lx1 = lx0 + liveW;
    const balD = facDepth > 5.6 ? clamp(facDepth * 0.2, 1.2, 1.8) : 0;
    add('foyer', 'Foyer', fx0, 0, fx1, ds);
    add('living', 'Living', lx0, ds, lx1, D - balD);
    if (balD) add('balcony', 'Balcony', lx0, D - balD, lx1, D);
    // kitchen beside the foyer, under the living
    const leftW = fx0 - lx0, rightW = lx1 - fx1;
    if (n === 0) {
      add('kitchen', 'Kitchenette', fx1, 0, Math.min(fx1 + 2.2, W), ds);
      add('toilet', 'Toilet', 0, 0, fx0, ds);
      if (fx1 + 2.2 < W) add('living', 'Living', fx1 + 2.2, 0, W, ds);
      return { rooms, rects, w: W, d: D, name: 'Rule scheme' };
    }
    const kOnRight = rightW >= leftW;
    const kW = clamp(Math.max(leftW, rightW), 0, 4);
    const kx0 = kOnRight ? fx1 : fx0 - Math.max(kW, 2.2);
    const kx1 = kOnRight ? fx1 + Math.max(kW, 2.2) : fx0;
    {
      const k0 = Math.max(kx0, 0), k1 = Math.min(kx1, W), dw = 0.75, dd = Math.min(1.1, ds * 0.4);
      if (k1 - k0 > 2.4) {
        // duct at the kitchen's outer end, against the corridor wall
        const dx0 = kOnRight ? k1 - dw : k0;
        add('shaft', 'Duct', dx0, 0, dx0 + dw, dd);
        add('kitchen', 'Kitchen', k0, dd, k1, ds);
        if (kOnRight) add('kitchen', 'Kitchen', k0, 0, dx0, dd); else add('kitchen', 'Kitchen', dx0 + dw, 0, k1, dd);
      } else add('kitchen', 'Kitchen', k0, 0, k1, ds);
    }
    const otherSide = kOnRight ? [lx0, fx0] : [fx1, lx1];
    if (otherSide[1] - otherSide[0] > 0.3) add('living', 'Living', otherSide[0], 0, otherSide[1], ds);
    // bedrooms left and right of the living
    const wL = lx0, wR = W - lx1;
    let nL = n === 1 ? (wL >= wR ? 1 : 0) : Math.round(n * wL / Math.max(wL + wR, 0.1));
    nL = clamp(nL, wL > 2.4 ? 1 : 0, n);
    if (n - nL > 0 && wR < 2.4) nL = n;
    const nR = n - nL;
    let bedNo = 0, tNo = 0;
    const sideRooms = (x0, x1, k, leftSide) => {
      if (x1 - x0 < 0.3) return;
      // service row and passage on this side
      const kEnd = leftSide ? Math.max(kx1 > x1 ? x1 : x0, x0) : x0;
      const svc0 = leftSide ? x0 : Math.max(x0, kOnRight ? kx1 : x0);
      const svc1 = leftSide ? Math.min(x1, kOnRight ? x1 : kx0) : x1;
      if (k === 0) {
        if (x1 - x0 > 0.3) { add('living', 'Living', x0, ds, x1, D); }
        if (svc1 - svc0 > 0.3) add('utility', 'Utility', svc0, 0, svc1, ds);
        return;
      }
      if (pd) add('passage', leftSide ? 'Passage' : 'Passage 2', x0, ds, x1, ds + pd);
      const w = (x1 - x0) / k;
      for (let i = 0; i < k; i++) {
        const bx0 = x0 + i * w, bx1 = bx0 + w, no = ++bedNo;
        const yb = pd ? ds + pd : ds;
        const master = no === 1 && facDepth > 4.8 && w > 3.6;
        if (master) {
          const tw = Math.min(1.7, w * 0.42), td = 2.2;
          const tx0 = leftSide ? bx0 : bx1 - tw;
          add('toilet', 'Toilet ' + (++tNo), tx0, yb, tx0 + tw, yb + td);
          add('bedroom', 'Bedroom ' + no, leftSide ? bx0 + tw : bx0, yb, leftSide ? bx1 : bx1 - tw, yb + td);
          add('bedroom', 'Bedroom ' + no, bx0, yb + td, bx1, D);
        } else add('bedroom', 'Bedroom ' + no, bx0, yb, bx1, D);
      }
      // service row on this side: toilets, then a utility by the kitchen
      const span = svc1 - svc0;
      if (span > 0.3) {
        const tw = clamp(span >= 3.6 ? 2.1 : span, 1.3, 2.6);
        const fromOuter = leftSide;
        const a0 = fromOuter ? svc0 : svc1 - tw;
        add('toilet', 'Toilet ' + (++tNo), a0, 0, a0 + tw, ds);
        if (span - tw > 0.3) {
          const rest0 = fromOuter ? a0 + tw : svc0, rest1 = fromOuter ? svc1 : a0;
          add(rest1 - rest0 > 2.2 ? 'dress' : 'utility', rest1 - rest0 > 2.2 ? 'Store ' + tNo : 'Utility ' + tNo, rest0, 0, rest1, ds);
        }
      }
    };
    sideRooms(0, lx0, nL, true);
    sideRooms(lx1, W, nR, false);
    return { rooms, rects, w: W, d: D, name: 'Rule scheme' };
  }

  // Deep slot with a façade down one long side: door, foyer and services at
  // the corridor end, living at the far end, bedrooms stacked along the lit
  // side off a passage. The arrangement of the drawn end flats.
  function schemeCol(type, W, D, at, K, litLeft) {
    const n = G.typeOf(type);
    if (n < 1) return null;
    const rooms = [], rects = [];
    const add = (t, name, x0, y0, x1, y1) => { if (x1 - x0 < 0.3 || y1 - y0 < 0.3) return; let k = rooms.findIndex((r) => r.name === name); if (k < 0) { k = rooms.length; rooms.push({ type: t, name }); } rects.push([k, x0, y0, x1, y1]); };
    const X = (a, b) => (litLeft ? [a, b] : [W - b, W - a]);
    const cW = clamp(W * 0.46, 3, 4.2), pW = 1.1;
    const main0 = cW + pW;
    if (W - main0 < 2.6) return null;
    const svc = clamp(D * 0.26, 2.4, 3.6);
    const [m0, m1] = X(main0, W);
    const mid = clamp(at - 0.9, m0, m1 - 1.8);
    add('foyer', 'Foyer', mid, 0, mid + 1.8, svc);
    if (m1 - (mid + 1.8) > 1.6) add('kitchen', 'Kitchen', mid + 1.8, 0, m1, svc);
    else if (mid - m0 > 1.6) add('kitchen', 'Kitchen', m0, 0, mid, svc);
    if (mid - m0 > 0.3 && m1 - (mid + 1.8) > 1.6) add('utility', 'Utility', m0, 0, mid, svc);
    if (m1 - (mid + 1.8) > 0.3 && m1 - (mid + 1.8) <= 1.6) add('utility', 'Utility', mid + 1.8, 0, m1, svc);
    const balD = D - svc > 7 ? 1.5 : 0;
    add('living', 'Living', m0, svc, m1, D - balD);
    if (balD) add('balcony', 'Balcony', m0, D - balD, m1, D);
    const [p0, p1] = X(cW, main0);
    add('passage', 'Passage', p0, 0, p1, D - 3.2 < 0 ? D : D - Math.min(2.8, D * 0.2));
    if (D - Math.min(2.8, D * 0.2) < D) add('toilet', 'Toilet 2', p0, D - Math.min(2.8, D * 0.2), p1, D);
    const [c0, c1] = X(0, cW);
    const T = Math.min(2.4, D * 0.2);
    add('toilet', 'Toilet 1', c0, 0, c1, T);
    const h = (D - T) / n;
    for (let i = 0; i < n; i++) add('bedroom', 'Bedroom ' + (i + 1), c0, T + i * h, c1, T + (i + 1) * h);
    return { rooms, rects, w: W, d: D, name: 'Rule scheme' };
  }

  // ------------------------------------------------------------ unit fit
  function fitUnit(K, slot, plate, cfg, tried) {
    const info = slotInfo(slot, plate, cfg);
    if (!info) return null;
    const want = G.typeOf(slot.u.type);
    const W = info.box[2] - info.box[0], D = info.box[3] - info.box[1];
    const cands = [];
    const tpls = K.templates.filter((t) => t.bedrooms === want);
    const slotA = info.area;
    for (const t of tpls) {
      const ratio = slotA / t.area;
      if (ratio < 0.55 || ratio > 1.9) continue;
      cands.push(t);
    }
    // the door, in slot coordinates
    const door = info.access.length ? info.access.reduce((m, a) => (a.b - a.a > m.b - m.a ? a : m)) : null;
    let best = null;
    const consider = (t, rw, meta, label, prior) => {
      const g = gridFrom(rw, info, plate, meta);
      if (!g) return;
      let ev = evalGrid(g, meta, info, plate);
      if (repairRoles(ev, meta)) ev = evalGrid(g, meta, info, plate);
      const j = judge(ev, want, K);
      const score = j.score + prior;
      if (!best || score < best.score) best = { score, g, meta: meta.map((m) => ({ ...m })), ev, j, source: t, label, plateArea: info.area };
    };
    for (const t of cands) {
      for (let sym = 0; sym < 8; sym++) {
        const rs = applySym(t, sym);
        const tw = sym & 4 ? t.d : t.w, td = sym & 4 ? t.w : t.d;
        const kx = W / tw, ky = D / td;
        if (kx < 0.55 || kx > 1.9 || ky < 0.55 || ky > 1.9) continue;
        const lx = [...new Set(rs.flatMap((r) => [r[1], r[3]]).map(r3))].sort((a, b) => a - b);
        const ly = [...new Set(rs.flatMap((r) => [r[2], r[4]]).map(r3))].sort((a, b) => a - b);
        if (lx.length < 2 || ly.length < 2) continue;
        const spans = (lines, lo, hi) => lines.slice(0, -1).map((v, i) => { const m = (v + lines[i + 1]) / 2; const s = new Set(); for (const r of rs) if (r3(r[lo]) <= m && r3(r[hi]) >= m) s.add(t.rooms[r[0]].type); return s; });
        // entrance side must land on the corridor
        let ancX = null, ancY = null;
        if (door && t.entry) {
          const eRects = rs.filter((r) => r[0] === t.entry.room);
          const a0 = Math.min(...eRects.map((r) => r[1])), a1 = Math.max(...eRects.map((r) => r[3])), b0 = Math.min(...eRects.map((r) => r[2])), b1 = Math.max(...eRects.map((r) => r[4]));
          const c = (door.a + door.b) / 2;
          if (door.axis === 'y') ancX = { i0: lx.indexOf(r3(a0)), i1: lx.indexOf(r3(a1)), at: c - info.box[0] };
          else ancY = { i0: ly.indexOf(r3(b0)), i1: ly.indexOf(r3(b1)), at: c - info.box[1] };
        }
        const mx = warpAxis(lx, spans(lx, 1, 3), null, W, ancX);
        const my = warpAxis(ly, spans(ly, 2, 4), null, D, ancY);
        const px = new Map(lx.map((v, i) => [v, info.box[0] + mx[i]])), py = new Map(ly.map((v, i) => [v, info.box[1] + my[i]]));
        const rw = rs.map((r) => [r[0], px.get(r3(r[1])), py.get(r3(r[2])), px.get(r3(r[3])), py.get(r3(r[4]))]);
        const scaleP = Math.abs(Math.log(kx)) + Math.abs(Math.log(ky));
        consider(t, rw, t.rooms.map((m) => ({ ...m })), t.name, scaleP * 18 - (t.layer === 'traced' ? 4 : 0));
      }
    }
    // a rule scheme competes, oriented so its service row is on the corridor
    if (door) {
      const horiz = door.axis === 'y'; // corridor runs along x
      const sW = horiz ? W : D, sD = horiz ? D : W;
      const at = horiz ? (door.a + door.b) / 2 - info.box[0] : (door.a + door.b) / 2 - info.box[1];
      const flip = door.out < 0; // the service row must touch the corridor
      const place = (sc) => {
        if (!sc) return;
        const rw = sc.rects.map(([k, x0, y0, x1, y1]) => {
          let a = x0, b = y0, c = x1, d = y1;
          if (flip) { const t = sD - b; b = sD - d; d = t; }
          if (!horiz) { let q = a; a = b; b = q; q = c; c = d; d = q; }
          return [k, a + info.box[0], b + info.box[1], c + info.box[0], d + info.box[1]];
        });
        consider({ id: 'scheme', name: 'Rule scheme', layer: 'rule' }, rw, sc.rooms.map((m) => ({ ...m })), 'Rule scheme', 22);
      };
      for (const v of [0, 1, 2]) place(scheme(slot.u.type, sW, sD, at, K, v));
      place(schemeCol(slot.u.type, sW, sD, at, K, true));
      place(schemeCol(slot.u.type, sW, sD, at, K, false));
    }
    return best ? { ...best, slot, info } : null;
  }

  // ------------------------------------------------------------ wall nudge
  // The planner's wall drag, automated: move the walls of a failing room, in
  // steps, keeping any move that improves the flat. Walls on the slot's edge,
  // the corridor or the core stay put.
  function relax(f, plate, K) {
    const want = G.typeOf(f.slot.u.type);
    const info = f.info;
    const locked = (v, axis) => {
      for (const r of info.rects) if (Math.abs((axis === 'x' ? r[0] : r[1]) - v) < 0.006 || Math.abs((axis === 'x' ? r[2] : r[3]) - v) < 0.006) return true;
      for (const r of info.blocked || []) if (Math.abs((axis === 'x' ? r[0] : r[1]) - v) < 0.006 || Math.abs((axis === 'x' ? r[2] : r[3]) - v) < 0.006) return true;
      return false;
    };
    let g = { ...f.g, X: f.g.X.slice(), Y: f.g.Y.slice() };
    let ev = f.ev, j = f.j, score = j.score;
    const STEPS = [0.1, 0.2, 0.35, 0.55, 0.8];
    for (let round = 0; round < 14; round++) {
      const bad = j.issues.filter((q) => q.room !== null && q.room !== undefined && (/too small|tight|cannot be reached/.test(q.msg) || q.sev === 'error'));
      if (!bad.length) break;
      let best = null;
      const tried = new Set();
      for (const q of bad.slice(0, 5)) {
        const r = ev.R[q.room];
        if (!r || !r.cells.length) continue;
        for (const [axis, v] of [['x', r.x0], ['x', r.x1], ['y', r.y0], ['y', r.y1]]) {
          const L = axis === 'x' ? g.X : g.Y;
          const i = L.findIndex((t) => Math.abs(t - v) < 1e-6);
          if (i <= 0 || i >= L.length - 1 || locked(v, axis) || tried.has(axis + i)) continue;
          tried.add(axis + i);
          for (const st of STEPS) for (const sg of [-1, 1]) {
            const nv = L[i] + sg * st;
            if (nv <= L[i - 1] + 0.25 || nv >= L[i + 1] - 0.25) continue;
            const old = L[i];
            L[i] = nv;
            const ev2 = evalGrid(g, f.meta, info, plate);
            const j2 = judge(ev2, want, K);
            L[i] = old;
            if (j2.score < score - 0.5 && (!best || j2.score < best.score)) best = { axis, i, nv, score: j2.score };
          }
        }
      }
      if (!best) break;
      (best.axis === 'x' ? g.X : g.Y)[best.i] = best.nv;
      ev = evalGrid(g, f.meta, info, plate);
      j = judge(ev, want, K);
      score = j.score;
    }
    return { ...f, g, ev, j, score: f.score - f.j.score + score };
  }

  // ------------------------------------------------------------ plan
  function mergeCells(cells) {
    // greedy merge of grid rects that form bigger rectangles (for drawing)
    const list = cells.map((c) => c.slice());
    let changed = true;
    while (changed) {
      changed = false;
      outer: for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        const sameY = Math.abs(a[1] - b[1]) < 1e-6 && Math.abs(a[3] - b[3]) < 1e-6;
        const sameX = Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[2] - b[2]) < 1e-6;
        if (sameY && (Math.abs(a[2] - b[0]) < 1e-6 || Math.abs(b[2] - a[0]) < 1e-6)) { a[0] = Math.min(a[0], b[0]); a[2] = Math.max(a[2], b[2]); list.splice(j, 1); changed = true; break outer; }
        if (sameX && (Math.abs(a[3] - b[1]) < 1e-6 || Math.abs(b[3] - a[1]) < 1e-6)) { a[1] = Math.min(a[1], b[1]); a[3] = Math.max(a[3], b[3]); list.splice(j, 1); changed = true; break outer; }
      }
    }
    return list;
  }

  const NAMES = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  function buildPlan(K, cfg, built, fits, plate, input) {
    const swapBack = cfg.axis === 'y';
    const T = swapBack ? swapR : (r) => r;
    const units = [];
    const rooms = [];
    let unplaced = 0;
    fits.forEach((f, i) => {
      if (!f) { unplaced++; return; }
      const id = NAMES[i] || 'U' + i;
      const j = f.j, ev = f.ev;
      const rs = [];
      const bedroomsSeen = new Map();
      for (const r of ev.live) {
        const cellsM = mergeCells(r.cells);
        rs.push({ id: id + '.' + r.k, k: r.k, type: f.meta[r.k].type, name: f.meta[r.k].name, rects: cellsM.map(T), area: r.area, light: r.light, side: r.side });
      }
      const conv = (run, out) => {
        if (!run) return null;
        // run.axis 'x' = wall at x = p; in swapped frames x and y trade places
        const axis = swapBack ? (run.axis === 'x' ? 'y' : 'x') : run.axis;
        return { axis, p: run.p, a: run.s0, b: run.s1 };
      };
      const doors = j.doors.map((d) => ({ from: id + '.' + d.from, to: id + '.' + d.to, run: conv(d.run) }));
      let entrance = null;
      if (j.entry && j.entry.run) {
        const run = j.entry.run;
        entrance = { room: id + '.' + j.entry.room, run: { axis: swapBack ? (run.axis === 'y' ? 'x' : 'y') : (run.axis === 'y' ? 'y' : 'x'), p: run.p, a: run.s0, b: run.s1 } };
      }
      const area = rs.reduce((t, r) => t + r.area, 0);
      const carpet = rs.filter((r) => r.type !== 'balcony' && r.type !== 'shaft').reduce((t, r) => t + r.area, 0);
      units.push({
        id, name: 'Unit ' + id, type: f.slot.u.type, want: f.slot.u.want, target: f.slot.u.want * cfg.sc, area, carpet, rooms: rs, doors, entrance,
        source: f.source.id, sourceName: f.label, sourceLayer: f.source.layer || 'rule', issues: j.issues.map((q) => ({ sev: q.sev, msg: q.msg })), errors: j.errors, score: f.score,
        kind: f.slot.kind, facade: rs.reduce((t, r) => t + r.light, 0),
      });
    });
    const common = [];
    const addCommon = (c) => { if (areaIn(plate.P, c.rect) > 0.02) common.push({ type: c.type, name: c.name, rects: [T(c.rect)], area: areaIn(plate.P, c.rect) }); };
    built.common.forEach(addCommon);
    built.coreRooms.forEach(addCommon);
    // merge same-named services
    const sum = (arr, f) => arr.reduce((t, x) => t + f(x), 0);
    const plateArea = absArea(plate.poly);
    const coreA = sum(common, (c) => c.area);
    const carpetTotal = sum(units, (u) => u.carpet);
    const scoreT = sum(units, (u) => u.score) + cfg.cost * 2 + unplaced * 5000;
    const errs = sum(units, (u) => u.errors) + unplaced * 20;
    const areaOK = units.map((u) => u.area / u.target);
    return {
      axis: cfg.axis, side: cfg.side, caps: cfg.capL + cfg.capR, rear: cfg.rear, arms: cfg.arms.length, units, common, score: scoreT, errors: errs, unplaced,
      lifts: cfg.sp.lifts, stairs: cfg.sp.stairs,
      missing: fits.map((f, i) => (f ? null : built.slots[i].u.type)).filter(Boolean),
      metrics: { plateArea, coreArea: coreA, carpet: carpetTotal, efficiency: carpetTotal / plateArea, unitArea: sum(units, (u) => u.area), areaFit: areaOK },
      typology: plateTypology(plate, cfg),
    };
  }
  function plateTypology(plate, cfg) {
    const b = bbox(plate.P), l = b[2] - b[0], d = b[3] - b[1], asp = Math.max(l, d) / Math.max(1, Math.min(l, d));
    if (cfg.arms.length >= 2) return 'Cruciform / multi-wing point tower';
    if (cfg.arms.length === 1) return 'L or T wing plate';
    if (asp > 2) return 'Double-loaded slab';
    return 'Compact point block';
  }

  // what a slot needs: façade for its habitable rooms, a door, sensible depth
  function slotCost(K, cfg, built, plate) {
    let cost = 0;
    const P = plate.P;
    {
      const b = bbox(P), step = Math.max(0.7, Math.sqrt(absArea(P)) / 40);
      const all = [];
      for (const s of built.slots) all.push(s.rects);
      for (const c of built.common) all.push([c.rect]);
      for (const c of built.coreRooms) all.push([c.rect]);
      let miss = 0, twice = 0, inside = 0;
      for (let y = b[1] + step / 2; y < b[3]; y += step) for (let x = b[0] + step / 2; x < b[2]; x += step) {
        if (!inPoly(P, x, y)) continue;
        inside++;
        let n = 0;
        for (const rs of all) { for (const r of rs) if (x > r[0] && x < r[2] && y > r[1] && y < r[3]) { n++; break; } }
        if (n === 0) miss++; else if (n > 1) twice++;
      }
      cost += (miss / Math.max(inside, 1)) * 800 + (twice / Math.max(inside, 1)) * 1500;
    }
    for (const s of built.slots) {
      const area = s.rects.reduce((t, r) => t + areaIn(P, r), 0);
      const want = s.u.want * cfg.sc;
      if (area < 10) cost += 3000;
      cost += Math.pow(Math.log(Math.max(area, 1) / want), 2) * 120;
      const floor = K.stats.bhk[s.u.type].area.min;
      if (area < floor * 0.85) cost += 160 + (floor * 0.85 - area) * 4;
      const n = G.typeOf(s.u.type);
      let face = 0;
      for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; for (const r of s.rects) face += segIn(a, b, [r[0] - 0.01, r[1] - 0.01, r[2] + 0.01, r[3] + 0.01]); }
      const need = 3.4 + n * 3.1;
      if (face < need) cost += (need - face) * 14;
      const doorLen = s.access.reduce((t, q) => t + q.b - q.a, 0);
      if (doorLen < 1) cost += 300;
      // width and depth of the main rectangle
      const big = s.rects.reduce((m, r) => (areaIn(P, r) > areaIn(P, m) ? r : m));
      const c = clipRect(P, big), bb = c.length ? bbox(c) : [0, 0, 1, 1], w = bb[2] - bb[0], d = bb[3] - bb[1];
      const lo = Math.min(w, d), hi = Math.max(w, d);
      if (lo < 5.2) cost += (5.2 - lo) * 40;
      if (hi / Math.max(lo, 1) > 2.6) cost += (hi / lo - 2.6) * 18;
      if (s.rects.length > 1) cost += (s.rects.length - 1) * 2;
    }
    return cost;
  }

  // ------------------------------------------------------------ main
  G.setKG = function (K) {
    if (K.rules) { RULES = { ...RULES, ...K.rules }; PUBLIC = new Set(RULES.public); }
    G.K = K;
    return G;
  };

  // input: { boundary:[[x,y]...], mix:{ '2BHK':4,... }, areas:{ '2BHK':90 }, options:3 }
  G.generate = function (input) {
    const K = G.K;
    const t0 = Date.now();
    let world = input.boundary.slice();
    if (polyArea(world) < 0) world = world.slice().reverse();
    // frame: the direction carrying most edge length (mod 90°)
    const hist = new Map();
    for (let i = 0; i < world.length; i++) {
      const a = world[i], b = world[(i + 1) % world.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 0.01) continue;
      let ang = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
      ang = ((ang % 90) + 90) % 90;
      if (ang > 45) ang -= 90;
      const k = Math.round(ang * 2) / 2;
      hist.set(k, (hist.get(k) || 0) + L);
    }
    let theta = 0, bv = -1;
    for (const [k, v] of hist) if (v > bv + 1e-9) { bv = v; theta = k; }
    const poly = world.map((q) => rot(q, -theta));
    const plateArea = absArea(poly);
    const ortho = poly.every((q, i) => { const n = poly[(i + 1) % poly.length]; return Math.abs(q[0] - n[0]) < 1e-3 || Math.abs(q[1] - n[1]) < 1e-3; });
    const units = [];
    for (const t of Object.keys(input.mix)) for (let i = 0; i < input.mix[t]; i++) units.push({ type: t, want: unitArea(K, t, input) });
    const N = units.length;
    const res = { input, theta, poly, plateArea, ortho, options: [], feasibility: G.feasibility(input, plateArea), ms: 0 };
    if (!N) return res;

    const lay = layouts(K, poly, units, input);
    // keep distinct layouts: a good one of each family
    const fam = new Map();
    for (const c of lay.list) {
      const key = [c.axis, c.side, c.capL, c.capR, c.rear].join('|');
      const f = fam.get(key) || [];
      if (f.length < 8) { f.push(c); fam.set(key, f); }
    }
    // judge every layout on its real slots: area against the brief, façade
    // against what the type needs, depth against what the drawings use
    const scored = [];
    for (const list of fam.values()) for (const cfg of list) {
      const plate = { P: cfg.P, poly, ortho };
      const built = makeSlots(cfg);
      const sc = slotCost(K, cfg, built, plate);
      cfg.cost += sc;
      scored.push({ cfg, built, plate });
    }
    scored.sort((a, b) => a.cfg.cost - b.cfg.cost);
    const shortlist = scored.slice(0, input.tries || 90);
    const cache = new Map();
    for (const { cfg, built, plate } of shortlist) {
      plate.edges = cfg.P.map((a, i) => { const b = cfg.P[(i + 1) % cfg.P.length]; return { a, b, x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) }; });
      const fits = built.slots.map((s) => {
        const k = cfg.axis + s.u.type + s.rects.map((r) => r.map((v) => v.toFixed(2)).join()).join(';') + s.access.map((a) => a.axis + a.p.toFixed(2) + a.a.toFixed(2) + a.b.toFixed(2)).join() + '|' + s.blocked.map((r) => r.map((v) => v.toFixed(1)).join()).join(';');
        if (cache.has(k)) return cache.get(k);
        const f = fitUnit(K, s, plate, cfg);
        cache.set(k, f);
        return f;
      });
      const plan = buildPlan(K, cfg, built, fits, plate, input);
      plan.work = { cfg, built, fits, plate };
      res.options.push(plan);
    }
    res.options.sort((a, b) => a.errors - b.errors || a.score - b.score);
    // the leading plans get their walls nudged, then the ranking is redone
    res.options = res.options.slice(0, input.polish || 8).map((pl) => {
      const w = pl.work;
      const fits2 = w.fits.map((f) => (f && (f.j.errors || f.j.issues.some((q) => /tight/.test(q.msg))) ? relax(f, w.plate, K) : f));
      return buildPlan(K, w.cfg, w.built, fits2, w.plate, input);
    });
    res.options.sort((a, b) => a.errors - b.errors || a.score - b.score);
    // distinct results only
    const seen = new Set();
    res.options = res.options.filter((p) => { const k = p.units.map((u) => u.source + Math.round(u.area)).join('|') + p.side; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, input.options || 4);
    res.ms = Date.now() - t0;
    return res;
  };

  // how the brief compares with the drawings, before any geometry
  G.feasibility = function (input, plateArea) {
    const K = G.K;
    let total = 0, N = 0;
    const rows = [];
    for (const t of Object.keys(input.mix)) {
      const n = input.mix[t];
      if (!n) continue;
      const a = unitArea(K, t, input);
      total += n * a; N += n;
      rows.push({ type: t, n, area: a, min: K.stats.bhk[t].area.min, max: K.stats.bhk[t].area.max });
    }
    const eff = K.stats.plate.efficiency;
    // unit area here includes internal walls and balconies; common area from the plates
    const usable = plateArea * (1 - K.stats.plate.commonShare.med);
    const ratio = total ? usable / total : 0;
    return { plateArea, needed: total, usable, ratio, N, rows, suggest: K.stats.plate.commonShare, verdict: !N ? 'none' : ratio < 0.72 ? 'small' : ratio > 1.45 ? 'large' : 'ok', eff };
  };

  // a range of sensible flat counts for a plate and a mix ratio
  G.suggestCount = function (plateArea, mix) {
    const K = G.K;
    let tot = 0, n = 0;
    for (const t of Object.keys(mix)) { tot += mix[t] * K.stats.bhk[t].area.med; n += mix[t]; }
    const avg = n ? tot / n : K.stats.bhk['2BHK'].area.med;
    const usable = plateArea * (1 - K.stats.plate.commonShare.med);
    return { avg, min: Math.max(1, Math.floor(usable / (avg * 1.4))), max: Math.ceil(usable / (avg * 0.72)), best: Math.max(1, Math.round(usable / avg)) };
  };

  // native check, used by the build to admit a drawn unit as a template
  G.checkTemplate = function (t, K) {
    const W = t.w, D = t.d;
    const poly = [[0, 0], [W, 0], [W, D], [0, D]];
    const plate = { P: poly, poly, ortho: true };
    plate.edges = poly.map((a, i) => { const b = poly[(i + 1) % 4]; return { a, b, x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) }; });
    const info = { rects: [[0, 0, W, D]], box: [0, 0, W, D], area: W * D, access: [] };
    const meta = t.rooms.map((m) => ({ ...m }));
    const g = gridFrom(t.rects, info, plate, meta);
    const ev = evalGrid(g, meta, info, plate);
    for (const r of ev.live) if (r.k === (t.entry && t.entry.room)) ev.accessLen.set(r.k, 2);
    return judge(ev, t.bedrooms, K);
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = G;
  root.FG = G;
})(typeof window !== 'undefined' ? window : globalThis);
