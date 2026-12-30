/* Vanuatu sea-search drift engine. Runs in the browser and in Node.
   Method: Monte Carlo leeway drift (Allen & Plourde 1999; Allen 2005; Breivik & Allen 2008).
   Velocities m/s, time in ms UTC, positions in degrees. */
(function (root, make) { if (typeof module === 'object') module.exports = make(); else root.SAR = make(); })(this, function () {
'use strict';
const VERSION = '1.2';
const R = 6371000, D2R = Math.PI / 180, NM = 1852, HOUR = 3600e3;

/* [downwind slope %, offset cm/s, sd cm/s,  right slope, offset, sd,  left slope, offset, sd]
   Copied from the OBJECTPROP table of coefficients (Allen 2005; Breivik & Allen 2008), as distributed with OpenDrift. */
const OBJ = {
  skiff:   { name: 'Small open boat, engine failed, upright', code: 'SKIFF-1', c: [3.15,0,2.2, 1.29,0,2.2, -1.29,0,2.2], hull: true, sweep: 'boat5' },
  sport:   { name: 'Outboard sport boat, light, no canopy', code: 'SPORT-BOAT', c: [6.54,0,3, 2.19,0,2.8, -2.19,0,2.8], hull: true, sweep: 'boat6' },
  swamped: { name: 'Small boat swamped or capsized', code: 'SKIFF-3', c: [1.65,0,3.1, .39,0,2.9, -.39,0,2.9], hull: true, sweep: 'boat5' },
  fishing: { name: 'Fishing vessel, general', code: 'FISHING-VESSEL-1', c: [2.47,0,12, 2.76,0,9.4, -2.76,0,9.4], hull: true, sweep: 'boat12' },
  kayak:   { name: 'Canoe or sea kayak with person', code: 'PERSON-POWERED-VESSEL-1', c: [1.16,11.12,4.12, .41,0,4.39, -.41,0,4.39], sweep: 'piw' },
  surf:    { name: 'Surfboard with person', code: 'PERSON-POWERED-VESSEL-2', c: [1.93,0,8.3, .51,0,6.7, -.51,0,6.7], sweep: 'piw' },
  raft:    { name: 'Life raft, no ballast', code: 'LIFE-RAFT-NB-1', c: [3.7,0,12, 1.98,0,9.4, -1.98,0,9.4], hull: true, sweep: 'raft4' },
  raftb:   { name: 'Life raft, deep ballast', code: 'LIFE-RAFT-DB-10', c: [3.52,-2.5,6.1, .62,-3,3.5, -.45,-.2,3.6], hull: true, sweep: 'raft4' },
  piw:     { name: 'Person in water, condition unknown', code: 'PIW-1', c: [.96,0,12, .54,0,9.4, -.54,0,9.4], sweep: 'piw' },
  piwv:    { name: 'Person in water, upright, vest or no float', code: 'PIW-2', c: [.48,0,8.3, .15,0,6.7, -.15,0,6.7], sweep: 'piw' },
  piws:    { name: 'Person in water, lifejacket, sitting', code: 'PIW-3', c: [1.6,-3.98,2.42, .13,.33,2.11, -.13,-.33,2.11], sweep: 'piw' },
  diver:   { name: 'Diver in wetsuit, face up', code: 'PIW-5', c: [.63,0,5.3, .31,0,4.5, -.31,0,4.5], sweep: 'piw' },
  body:    { name: 'Deceased person, afloat', code: 'PIW-6', c: [1.117,10.2,3.04, .04,3.9,4.05, -.04,-3.9,4.05], sweep: 'piw' },
  drowned: { name: 'Presumed drowned: sinks, may resurface', code: 'PIW-1 then PIW-6', c: [.96,0,12, .54,0,9.4, -.54,0,9.4], sweep: 'piw', sinks: true }
};
/* Error model for the forcing. Fitted to drifting buoys near Vanuatu; see validation. */
const ERR = { curSD: 0.26, curTau: 12, windSD: 2, windTau: 24, jibe: 0.04 };

function rng(seed) { let a = seed >>> 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function gaussOf(u) { let s = null; return () => { if (s !== null) { const x = s; s = null; return x; } const r = Math.sqrt(-2 * Math.log(1 - u())), a = 2 * Math.PI * u(); s = r * Math.sin(a); return r * Math.cos(a); }; }
function dist(a, b, c, d) { const x = (d - b) * D2R * Math.cos((a + c) / 2 * D2R), y = (c - a) * D2R; return Math.hypot(x, y) * R; }
function move(lat, lon, dx, dy) { return [lat + dy / R / D2R, lon + dx / (R * Math.cos(lat * D2R)) / D2R]; }

/* ---------- gridded field held in tiles, bilinear in space, linear in time ---------- */
class Field {
  /* div: nodes per degree; nt: nodes per tile side; load(list of {i,j,lats,lons}) -> [{u:[][],v:[][]}] by node */
  constructor(div, nt, t0, dtH, load) { Object.assign(this, { div, nt, t0, dtH, load, tiles: new Map(), nodes: new Map() }); }
  key(i, j) { return i * 100000 + j; }
  need(lat, lon, set) { const y = Math.floor(lat * this.div), x = Math.floor(lon * this.div);
    for (const p of [y, y + 1]) for (const q of [x, x + 1]) { const k = this.key(Math.floor(p / this.nt) + 5000, Math.floor(q / this.nt)); if (!this.tiles.has(k)) { if (set instanceof Map) set.set(k, (set.get(k) || 0) + 1); else set.add(k); } } }
  async ensure(set) {
    if (!set.size) return; const pts = [];
    for (const k of set instanceof Map ? set.keys() : set) { this.tiles.set(k, 1); const ti = Math.floor(k / 100000) - 5000, tj = k % 100000;
      for (let a = 0; a < this.nt; a++) for (let b = 0; b < this.nt; b++) { const i = ti * this.nt + a, j = tj * this.nt + b; pts.push({ i, j, lat: i / this.div, lon: j / this.div }); } }
    const got = await this.load(pts);
    pts.forEach((p, n) => this.nodes.set(this.key(p.i + 5000, p.j), got[n]));
  }
  at(lat, lon, t, out) {
    const y = lat * this.div, x = lon * this.div, i = Math.floor(y), j = Math.floor(x), fy = y - i, fx = x - j;
    const h = (t - this.t0) / HOUR / this.dtH; let n = Math.floor(h), f = h - n; let u = 0, v = 0, w = 0;
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
      const nd = this.nodes.get(this.key(i + a + 5000, j + b)); if (!nd) continue;
      if (n < 0) { n = 0; f = 0; } const m = nd.u.length - 1; let n1 = n, g = f; if (n1 >= m) { n1 = m; g = 0; }
      const u0 = nd.u[n1], v0 = nd.v[n1]; if (u0 == null || v0 == null || u0 !== u0) continue;
      let u1 = g ? nd.u[n1 + 1] : u0, v1 = g ? nd.v[n1 + 1] : v0; if (u1 == null || u1 !== u1) { u1 = u0; v1 = v0; }
      const q = (a ? fy : 1 - fy) * (b ? fx : 1 - fx); u += q * (u0 + g * (u1 - u0)); v += q * (v0 + g * (v1 - v0)); w += q; }
    if (w > 0) { out[0] = u / w; out[1] = v / w; out[2] = 1; } else { out[0] = out[1] = 0; out[2] = 0; } return out;
  }
}
/* Fine grid where the drift is concentrated, coarse grid for the scattered edge. Keeps downloads small. */
class TwoField { constructor(fine, coarse, min) { this.f = fine; this.c = coarse; this.min = min; }
  need(a, o, m) { this.f.need(a, o, m.f || (m.f = new Map())); this.c.need(a, o, m.c || (m.c = new Map())); }
  async ensure(m) { const f = m.f || new Map(), c = m.c || new Map(), F = new Set(); let thin = false; for (const [k, n] of f) if (n >= this.min) F.add(k); else thin = true; await this.f.ensure(F); if (thin) await this.c.ensure(c); }
  at(a, o, t, out) { const y = Math.floor(a * this.f.div), x = Math.floor(o * this.f.div), N = this.f.nodes, k = this.f.key(y + 5000, x); if (N.has(k) && N.has(k + 1) && N.has(k + 100000) && N.has(k + 100001)) { this.f.at(a, o, t, out); if (out[2]) return out; } return this.c.at(a, o, t, out); } }
function constField(u, v) { return { need() {}, async ensure() {}, at(a, b, c, o) { o[0] = u; o[1] = v; o[2] = 1; return o; } }; }

/* ---------- land mask: coastline polygons rasterised around the case, about 150 m cells, grown in blocks ---------- */
class Land {
  constructor(coast) { this.B = 0.25; this.N = 180; this.blocks = new Map();
    /* coast: list of polygons, each a list of rings, each [x0,y0,dx,dy,...] in 1/10000 degree. Inner rings are holes. */
    this.poly = coast.map(rs => { let b = [1e9, 1e9, -1e9, -1e9]; const r = rs.map(d => { let x = d[0], y = d[1]; const p = [[x / 1e4, y / 1e4]]; for (let i = 2; i < d.length; i += 2) { x += d[i]; y += d[i + 1]; p.push([x / 1e4, y / 1e4]); }
      for (const q of p) b = [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[0]), Math.max(b[3], q[1])]; return p; }); return { r, b }; }); }
  block(bi, bj) { const k = (bi + 1000) * 10000 + bj; let m = this.blocks.get(k); if (m !== undefined) return m;
    const y0 = bi * this.B, x0 = bj * this.B, s = this.B / this.N; m = null;
    for (const g of this.poly) { if (g.b[0] > x0 + this.B || g.b[2] < x0 || g.b[1] > y0 + this.B || g.b[3] < y0) continue; m = m || new Uint8Array(this.N * this.N);
      for (let r = 0; r < this.N; r++) { const y = y0 + (r + .5) * s, xs = [];
        for (const p of g.r) for (let i = 1; i < p.length; i++) { const a = p[i - 1], b = p[i]; if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0])); }
        xs.sort((a, b) => a - b); for (let i = 0; i + 1 < xs.length; i += 2) { const c0 = Math.max(0, Math.ceil((xs[i] - x0) / s - .5)), c1 = Math.min(this.N - 1, Math.floor((xs[i + 1] - x0) / s - .5)); for (let c = c0; c <= c1; c++) m[r * this.N + c] = 1; } } }
    this.blocks.set(k, m); return m; }
  is(lat, lon) { const bi = Math.floor(lat / this.B), bj = Math.floor(lon / this.B), m = this.block(bi, bj); if (!m) return false; const s = this.B / this.N;
    return m[Math.min(this.N - 1, Math.floor((lat - bi * this.B) / s)) * this.N + Math.min(this.N - 1, Math.floor((lon - bj * this.B) / s))] === 1; }
}

/* ---------- drawn area: ring is [[lat,lon],...], not closed ---------- */
function inRing(la, lo, r) { let q = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][0] > la) !== (r[j][0] > la) && lo < (r[j][1] - r[i][1]) * (la - r[i][0]) / (r[j][0] - r[i][0]) + r[i][1]) q = !q; return q; }
function crosses(r) { const o = (a, b, c) => Math.sign((b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1])), n = r.length; for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) { if (!i && j === n - 1) continue; const a = r[i], b = r[i + 1], c = r[j], d = r[(j + 1) % n]; if (o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0) return true; } return false; }
function ringInfo(r, land) { const A = r.map(p => p[0]), O = r.map(p => p[1]), y0 = Math.min(...A), y1 = Math.max(...A), x0 = Math.min(...O), x1 = Math.max(...O), k = Math.cos((y0 + y1) / 2 * D2R), n = 120; let wet = 0, y = 0, x = 0; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const a = y0 + (i + .5) / n * (y1 - y0), o = x0 + (j + .5) / n * (x1 - x0); if (inRing(a, o, r) && !(land && land.is(a, o))) { wet++; y += a; x += o; } } return { sea: wet / n / n * (y1 - y0) * (x1 - x0) * k * 3600, mid: wet ? [y / wet, x / wet] : null, span: Math.hypot(y1 - y0, (x1 - x0) * k) * 60, pad: Math.max(y1 - y0, x1 - x0) / 2 }; }

/* ---------- simulation ----------
   c: {type:'point',lat,lon,radiusNm,t0,uncH} or {type:'route',pts:[[lat,lon]..],t0,t1,radiusNm} or {type:'area',ring:[[lat,lon]..],t0,uncH}
   objects: [{key,share}], end: ms, n, seed, sst, floatH (hours a person may stay up before sinking) */
const WAIT = 0, AFLOAT = 1, ASHORE = 2, SUNK = 3, REEF = 4;
async function simulate(o) {
  const { c, objects, end, cur, wind, land } = o, n = o.n || 4000, u = rng(o.seed || 1), g = gaussOf(u), E = Object.assign({}, ERR, o.err || {});
  const total = objects.reduce((s, x) => s + x.share, 0), P = [];
  const bb = c.type === 'area' ? [Math.min(...c.ring.map(p => p[0])), Math.max(...c.ring.map(p => p[0])), Math.min(...c.ring.map(p => p[1])), Math.max(...c.ring.map(p => p[1]))] : null, maxTry = bb ? 20000 : 200;
  let seg = null; if (c.type === 'route') { seg = [0]; for (let i = 1; i < c.pts.length; i++) seg.push(seg[i - 1] + dist(...c.pts[i - 1], ...c.pts[i])); }
  let k = 0, acc = objects[0].share / total;
  for (let i = 0; i < n; i++) {
    while ((i + .5) / n > acc && k < objects.length - 1) { k++; acc += objects[k].share / total; }
    const ob = OBJ[objects[k].key]; let la, lo, t, tries = 0;
    do { if (bb) { la = bb[0] + u() * (bb[1] - bb[0]); lo = bb[2] + u() * (bb[3] - bb[2]); t = c.t0 + (2 * u() - 1) * (c.uncH || 0) * HOUR; continue; }
      /* a point: the place given is the most likely one, and the chance falls away around it (circular normal, cut at 1.5 x the radius, 86% inside it). Its spread equals that of the even disc used before, so the drift tests still apply. An even disc has no top, and the most likely point was then picked by chance or pushed out by the coast */
      const rad = c.radiusNm * NM * (seg ? Math.sqrt(u()) : .516 * Math.sqrt(-2 * Math.log(1 - .9862 * u()))), an = 2 * Math.PI * u();
      if (seg) { const f = u(); t = c.t0 + f * (c.t1 - c.t0) + (2 * u() - 1) * (c.uncH || 0) * HOUR; const L = f * seg[seg.length - 1]; let s = 1; while (s < seg.length - 1 && seg[s] < L) s++;
        const q = (L - seg[s - 1]) / Math.max(1, seg[s] - seg[s - 1]); la = c.pts[s - 1][0] + q * (c.pts[s][0] - c.pts[s - 1][0]); lo = c.pts[s - 1][1] + q * (c.pts[s][1] - c.pts[s - 1][1]); }
      else { la = c.lat; lo = c.lon; t = c.t0 + (2 * u() - 1) * (c.uncH || 0) * HOUR; }
      [la, lo] = move(la, lo, rad * Math.cos(an), rad * Math.sin(an)); } while ((bb && !inRing(la, lo, c.ring) || land && land.is(la, lo)) && ++tries < maxTry);
    if (tries >= maxTry) throw new Error(bb ? 'There is no sea inside the area drawn. Draw it over the water.' : 'The start position is on land. Move it to the sea.');
    const side = u() < .5 ? 1 : 0, e1 = g(), e2 = g();
    P.push({ la, lo, t, obj: k, ob, side, e1, e2, cu: g() * E.curSD, cv: g() * E.curSD, wu: g() * E.windSD, wv: g() * E.windSD, st: WAIT, w: 1, tAsh: 0,
      sinkAt: ob.sinks ? t + u() * (o.floatH || 0) * HOUR : Infinity, up: 0, add: 97 + u() * 94, stops: !!ob.hull && u() < (o.reefStop ?? .5), inReef: false, rla: NaN, rlo: NaN, rt: 0 });
  }
  const start = Math.min(...P.map(p => p.t)), h0 = Math.floor(start / HOUR) * HOUR, H = Math.max(1, Math.ceil((end - h0) / HOUR));
  const X = new Float64Array(n * (H + 1)), Y = new Float64Array(n * (H + 1)), S = new Uint8Array(n * (H + 1)), dt = 600, sub = 6;
  const rc = Math.exp(-dt / 3600 / E.curTau), sc = E.curSD * Math.sqrt(1 - rc * rc), rw = Math.exp(-dt / 3600 / E.windTau), sw = E.windSD * Math.sqrt(1 - rw * rw), jb = 1 - Math.pow(1 - E.jibe, dt / 3600);
  const a = [0, 0, 0], b = [0, 0, 0]; let noCur = 0, steps = 0;
  const save = h => { for (let i = 0; i < n; i++) { X[h * n + i] = P[i].lo; Y[h * n + i] = P[i].la; S[h * n + i] = P[i].st; } };
  for (let h = 0; h < H; h++) {
    const nc = cur instanceof TwoField ? {} : new Set(), nw = new Set(); for (const p of P) if ((p.st < 2) && p.t < h0 + (h + 1) * HOUR || p.st === SUNK) { cur.need(p.la, p.lo, nc); wind.need(p.la, p.lo, nw); }
    await Promise.all([cur.ensure(nc), wind.ensure(nw)]);
    save(h);
    for (let s = 0; s < sub; s++) { const T = h0 + h * HOUR + s * dt * 1000, Tm = T + dt * 500;
      for (const p of P) {
        if (p.st === ASHORE || p.st === REEF) continue;
        if (p.st === WAIT) { if (p.t > T + dt * 1000) continue; p.st = AFLOAT; }
        if (p.st === AFLOAT && T + dt * 1000 >= p.sinkAt && !p.up) { p.st = SUNK; p.up = T + p.add / (o.sst || 28) * 24 * HOUR; }
        if (p.st === SUNK) { if (T >= p.up) { p.st = AFLOAT; p.sinkAt = Infinity; p.ob = OBJ.body; } else continue; }
        p.cu = p.cu * rc + g() * sc; p.cv = p.cv * rc + g() * sc; p.wu = p.wu * rw + g() * sw; p.wv = p.wv * rw + g() * sw;
        cur.at(p.la, p.lo, Tm, a); wind.at(p.la, p.lo, Tm, b); steps++; if (!a[2]) noCur++;
        const wu = b[0] + p.wu, wv = b[1] + p.wv, W = Math.hypot(wu, wv) || 1e-6; if (jb && u() < jb) p.side ^= 1;
        const q = p.ob.c, z = p.side ? 3 : 6, ed = p.e1 * q[2], ec = p.e2 * q[z + 2];
        const L = ((q[0] + ed / 20) * W + q[1] + ed / 2) / 100, C = ((q[z] + ec / 20) * W + q[z + 1] + ec / 2) / 100, ex = wu / W, ey = wv / W;
        const vx = a[0] + p.cu + L * ex + C * ey, vy = a[1] + p.cv + L * ey - C * ex;
        const m = move(p.la, p.lo, vx * dt, vy * dt);
        if (land && land.is(m[0], m[1])) { p.st = ASHORE; p.tAsh = T; }
        p.la = m[0]; p.lo = m[1];
        if (o.reef && p.st === AFLOAT) { const inside = o.reef.is(p.la, p.lo); if (inside && !p.inReef) { if (!p.rt) { p.rla = p.la; p.rlo = p.lo; p.rt = T; } if (p.stops) p.st = REEF; } p.inReef = inside; }
      } }
    if (o.progress) await o.progress((h + 1) / H);
  }
  save(H);
  return { n, H, h0, X, Y, S, obj: Uint8Array.from(P, p => p.obj), w: new Float64Array(n).fill(1), reefLat: Float64Array.from(P, p => p.rla), reefLon: Float64Array.from(P, p => p.rlo), reefT: Float64Array.from(P, p => p.rt), noCur: noCur / Math.max(1, steps), version: VERSION, err: E };
}

/* ---------- reading the result ---------- */
function snapshot(r, t) { const h = Math.max(0, Math.min(r.H, (t - r.h0) / HOUR)), i0 = Math.min(r.H - 1, Math.floor(h)), f = h - i0, n = r.n, out = [];
  for (let i = 0; i < n; i++) { const a = i0 * n + i, b = a + n, s = f < .5 ? r.S[a] : r.S[b]; out.push({ i, la: r.Y[a] + f * (r.Y[b] - r.Y[a]), lo: r.X[a] + f * (r.X[b] - r.X[a]), st: s, w: r.w[i], obj: r.obj[i] }); }
  return out; }
function density(pts, opt = {}) { /* smoothed probability grid of one class of particle; p sums to the class share of all weight */
  const all = pts.reduce((s, p) => s + p.w, 0), A = pts.filter(opt.keep || (p => p.st === AFLOAT || p.st === REEF)); if (A.length < 5 || !all) return null;
  const wA = A.reduce((s, p) => s + p.w, 0); if (!(wA > 0)) return null;
  const my = A.reduce((s, p) => s + p.w * p.la, 0) / wA, mx = A.reduce((s, p) => s + p.w * p.lo, 0) / wA, kx = Math.cos(my * D2R);
  const q = (f) => { const s = A.map(p => [f(p), p.w]).sort((a, b) => a[0] - b[0]); let c = 0, lo = s[0][0], hi = s[s.length - 1][0]; for (const e of s) { c += e[1]; if (c < .005 * wA) lo = e[0]; if (c < .995 * wA) hi = e[0]; } return [lo, hi]; };
  const [y0, y1] = q(p => p.la), [x0, x1] = q(p => p.lo); const span = Math.max((y1 - y0) * 60, (x1 - x0) * 60 * kx, .8);
  const cell = opt.cell || Math.max(.1, span / 90), pad = 8, dy = cell / 60, dx = cell / 60 / kx, ny = Math.ceil((y1 - y0) / dy) + 2 * pad, nx = Math.ceil((x1 - x0) / dx) + 2 * pad, Y0 = y0 - pad * dy, X0 = x0 - pad * dx;
  let G = new Float64Array(nx * ny); for (const p of A) { const i = Math.floor((p.la - Y0) / dy), j = Math.floor((p.lo - X0) / dx); if (i >= 0 && j >= 0 && i < ny && j < nx) G[i * nx + j] += p.w / all; }
  const neff = wA * wA / A.reduce((s, p) => s + p.w * p.w, 0), sd = q2 => Math.sqrt(A.reduce((s, p) => s + p.w * q2(p) ** 2, 0) / wA);
  const sig = Math.max(1, Math.min(7, .55 * Math.min(sd(p => p.la - my) / dy, sd(p => p.lo - mx) / dx) * Math.pow(neff, -1 / 6) * 1.7)), rad = Math.ceil(3 * sig), ker = []; let ks = 0; for (let i = -rad; i <= rad; i++) { const v = Math.exp(-i * i / 2 / sig / sig); ker.push(v); ks += v; }
  for (const hor of [1, 0]) { const O = new Float64Array(nx * ny); for (let i = 0; i < ny; i++) for (let j = 0; j < nx; j++) { const v = G[i * nx + j]; if (!v) continue; for (let d = -rad; d <= rad; d++) { const a = hor ? i : i + d, b = hor ? j + d : j; if (a >= 0 && b >= 0 && a < ny && b < nx) O[a * nx + b] += v * ker[d + rad] / ks; } } G = O; }
  if (opt.land) for (let i = 0; i < ny; i++) for (let j = 0; j < nx; j++) if (G[i * nx + j] && opt.land.is(Y0 + (i + .5) * dy, X0 + (j + .5) * dx)) G[i * nx + j] = 0;
  const s = G.reduce((x, y) => x + y, 0), share = wA / all; if (!s) return null; for (let i = 0; i < G.length; i++) G[i] *= share / s;
  const ord = Array.from(G.keys()).filter(i => G[i] > 0).sort((a, b) => G[b] - G[a]), lev = new Float32Array(G.length).fill(1), area = {}; let c = 0; const want = [.5, .75, .95]; let m = 0;
  ord.forEach((i, r) => { lev[i] = c / share; c += G[i]; while (m < 3 && c / share >= want[m] - 1e-9) area[want[m++]] = (r + 1) * cell * cell; });
  return { G, nx, ny, X0, Y0, dx, dy, cell, lev, area, share, mean: [my, mx], neff }; }

/* Most likely location: centre of the window, a quarter of the 50% area, that holds the most probability. Steadier than the single highest cell. */
function peak(d) { const { nx, ny, G } = d, r = Math.max(1, Math.round(Math.sqrt(d.area[.5] / 4) / d.cell / 2)), I = new Float64Array((nx + 1) * (ny + 1)); for (let i = 0; i < ny; i++) { let s = 0; for (let j = 0; j < nx; j++) { s += G[i * nx + j]; I[(i + 1) * (nx + 1) + j + 1] = I[i * (nx + 1) + j + 1] + s; } } const V = [];
  for (let i = 0; i < ny; i++) for (let j = 0; j < nx; j++) if (d.lev[i * nx + j] < .5 && G[i * nx + j]) { const a = Math.max(0, i - r), b = Math.min(ny, i + r + 1), c = Math.max(0, j - r), e = Math.min(nx, j + r + 1); V.push([I[b * (nx + 1) + e] - I[a * (nx + 1) + e] - I[b * (nx + 1) + c] + I[a * (nx + 1) + c], i, j]); } if (!V.length) return d.mean; const m = Math.max(...V.map(v => v[0])), T = V.filter(v => v[0] > .97 * m); let y = 0, x = 0, w = 0; for (const v of T) { y += v[1] * v[0]; x += v[2] * v[0]; w += v[0]; } y /= w; x /= w; let b = T[0], bd = 1e9; for (const v of T) { const q = (v[1] - y) ** 2 + (v[2] - x) ** 2; if (q < bd) { bd = q; b = v; } } return [d.Y0 + (b[1] + .5) * d.dy, d.X0 + (b[2] + .5) * d.dx]; }

/* Best rectangle for each search unit: maximises probability inside x chance of detection for the track miles available. */
function planSearch(d, units, W) { const G = Float64Array.from(d.G), { nx, ny, cell } = d, out = [];
  for (const un of units) { const track = un.speed * un.hours * .9; /* 10% lost to turns and checks */ const I = new Float64Array((nx + 1) * (ny + 1));
    for (let i = 0; i < ny; i++) { let r = 0; for (let j = 0; j < nx; j++) { r += G[i * nx + j]; I[(i + 1) * (nx + 1) + j + 1] = I[i * (nx + 1) + j + 1] + r; } }
    let best = null; const A1 = track * W;
    for (const cov of [.35, .5, .7, 1, 1.4, 2]) { const A = A1 / cov; for (const asp of [.33, .5, .75, 1, 1.5, 2, 3]) { const hNm = Math.sqrt(A * asp), wNm = A / hNm, hi = Math.max(1, Math.round(hNm / cell)), wj = Math.max(1, Math.round(wNm / cell)); if (hi > ny || wj > nx) continue;
      const C = track * W / (hi * wj * cell * cell), pod = 1 - Math.exp(-C); if (C > 3) continue;
      for (let i = 0; i + hi <= ny; i++) for (let j = 0; j + wj <= nx; j++) { const poc = I[(i + hi) * (nx + 1) + j + wj] - I[i * (nx + 1) + j + wj] - I[(i + hi) * (nx + 1) + j] + I[i * (nx + 1) + j], pos = poc * pod; if (!best || pos > best.pos + 1e-12) best = { pos, poc, pod, C, i, j, hi, wj }; } } }
    if (!best) continue; const b = best; for (let i = b.i; i < b.i + b.hi; i++) for (let j = b.j; j < b.j + b.wj; j++) G[i * nx + j] *= 1 - b.pod;
    const area = b.hi * b.wj * cell * cell; out.push({ unit: un, S: d.Y0 + b.i * d.dy, N: d.Y0 + (b.i + b.hi) * d.dy, W: d.X0 + b.j * d.dx, E: d.X0 + (b.j + b.wj) * d.dx, hNm: b.hi * cell, wNm: b.wj * cell, area, spacing: area / track, poc: b.poc, pod: b.pod, pos: b.pos, coverage: b.C }); }
  return out; }
function tracks(b, land) { const alongX = b.wNm >= b.hNm, across = alongX ? b.hNm : b.wNm, n = Math.max(1, Math.round(across / b.spacing)), legs = [];
  for (let k = 0; k < n; k++) { const f = (k + .5) / n, rev = k % 2; let p = alongX ? [[b.S + f * (b.N - b.S), b.W], [b.S + f * (b.N - b.S), b.E]] : [[b.S, b.W + f * (b.E - b.W)], [b.N, b.W + f * (b.E - b.W)]]; if (rev) p.reverse();
    const m = 200; let run = null; for (let i = 0; i <= m; i++) { const la = p[0][0] + i / m * (p[1][0] - p[0][0]), lo = p[0][1] + i / m * (p[1][1] - p[0][1]), L = land && land.is(la, lo); if (!L) { if (!run) run = [[la, lo], [la, lo]]; run[1] = [la, lo]; } if ((L || i === m) && run) { if (dist(...run[0], ...run[1]) > 200) legs.push(run); run = null; } } }
  return legs; }

/* Water route by A* on a grid that treats land and reef as closed. Returns points, or null when there is none. */
function route(from, to, land, reef) { let p = astar(from, to, land, reef); if (!p && reef) { p = astar(from, to, land, null); if (p) p.overReef = true; } return p; }
function astar(from, to, land, reef, deep) { const kx = Math.cos((from[0] + to[0]) / 2 * D2R), L = dist(...from, ...to) / NM;
  for (const [div, pad] of [[260, .25], [420, .35], [420, .8], [420, 1.7]]) { const c = Math.max(.06, L * (1 + 2 * pad) / div) / 60, m = Math.max(L * pad, 4) / 60, y0 = Math.min(from[0], to[0]) - m, x0 = Math.min(from[1], to[1]) - m / kx, ny = Math.ceil((Math.max(from[0], to[0]) + m - y0) / c), nx = Math.ceil((Math.max(from[1], to[1]) + m / kx - x0) / (c / kx)), P = i => [y0 + (Math.floor(i / nx) + .5) * c, x0 + (i % nx + .5) * c / kx], id = p => Math.floor((p[0] - y0) / c) * nx + Math.floor((p[1] - x0) / (c / kx)); const shut = new Int8Array(ny * nx).fill(-1), near = p => Math.min(dist(...p, ...from), dist(...p, ...to)) < .7 * NM;
    const bad = p => land.is(...p) || !!reef && reef.is(...p) && !near(p), closed = i => { if (shut[i] < 0) { const p = P(i); shut[i] = 0; for (const a of [-.4, 0, .4]) for (const b of [-.4, 0, .4]) if (bad([p[0] + a * c, p[1] + b * c / kx])) shut[i] = 1; } return shut[i]; };
    const dry = (a, b) => { const n = Math.ceil(dist(...a, ...b) / 40); for (let i = 1; i < n; i++) if (land.is(a[0] + i / n * (b[0] - a[0]), a[1] + i / n * (b[1] - a[1]))) return true; return false; };
    /* nearest open cell that is joined to open water, not a closed pocket of a harbour; a straight run to it is preferred */
    const open = i => { const S = new Set([i]), q = [i]; while (q.length && S.size < 80) { const a = q.pop(), x = a % nx; for (const b of [x ? a - 1 : -1, x < nx - 1 ? a + 1 : -1, a - nx, a + nx]) if (b >= 0 && b < ny * nx && !S.has(b) && !closed(b)) { S.add(b); q.push(b); } } return S.size >= 80; };
    const wet = p => { const r = Math.ceil(8 / 60 / c), k = id(p), ky = Math.floor(k / nx), kk = k % nx, C = []; for (let i = Math.max(0, ky - r); i <= Math.min(ny - 1, ky + r); i++) for (let j = Math.max(0, kk - r); j <= Math.min(nx - 1, kk + r); j++) C.push([dist(...P(i * nx + j), ...p), i * nx + j]); C.sort((a, b) => a[0] - b[0]); let first = null; for (const [d, q] of C) { if (d > 8 * NM || first !== null && d > 4 * NM) break; if (closed(q) || !open(q)) continue; if (first === null) first = q; if (land.is(...p) || !dry(p, P(q))) return q; } return first; };
    const s = wet(from), g = wet(to); if (s === null || g === null) continue; const gy = Math.floor(g / nx), gx = g % nx, hs = i => Math.hypot(Math.floor(i / nx) - gy, i % nx - gx), G = new Float32Array(ny * nx).fill(1e9), prev = new Int32Array(ny * nx).fill(-1), Q = [[hs(s), s]]; G[s] = 0; let ok = false;
    const push = e => { Q.push(e); let i = Q.length - 1; while (i) { const p = i - 1 >> 1; if (Q[p][0] <= Q[i][0]) break; [Q[p], Q[i]] = [Q[i], Q[p]]; i = p; } }, pop = () => { const t = Q[0], l = Q.pop(); if (Q.length) { Q[0] = l; let i = 0; for (;;) { let a = 2 * i + 1; if (a >= Q.length) break; if (a + 1 < Q.length && Q[a + 1][0] < Q[a][0]) a++; if (Q[i][0] <= Q[a][0]) break; [Q[a], Q[i]] = [Q[i], Q[a]]; i = a; } } return t; };
    while (Q.length) { const [f, i] = pop(); if (i === g) { ok = true; break; } if (f > G[i] + hs(i) + 1e-3) continue; const y = Math.floor(i / nx), x = i % nx; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { if (!a && !b) continue; const v = y + a, w = x + b; if (v < 0 || w < 0 || v >= ny || w >= nx) continue; const j = v * nx + w; if (closed(j)) continue; if (a && b && (closed(y * nx + w) || closed(v * nx + x))) continue; const n = G[i] + Math.hypot(a, b); if (n < G[j] - 1e-6) { G[j] = n; prev[j] = i; push([n + hs(j), j]); } } }
    if (!ok) continue; let path = []; for (let i = g; i >= 0; i = prev[i]) path.push(P(i)); path.reverse(); const clear = (a, b) => { const n = Math.ceil(dist(...a, ...b) / 60); for (let i = 1; i < n; i++) { const p = [a[0] + i / n * (b[0] - a[0]), a[1] + i / n * (b[1] - a[1])]; if (bad(p)) return false; } return true; };
    const out = [path[0]]; let i = 0; while (i < path.length - 1) { let j = path.length - 1; while (j > i + 1 && !clear(path[i], path[j])) j--; out.push(path[j]); i = j; } const join = (a, b) => land.is(...a) ? [] : !dry(a, b) || deep ? [a] : (astar(a, b, land, reef, true) || astar(a, b, land, null, true) || [a]).slice(0, -1); /* finer search out of a harbour */
    out.unshift(...join(from, out[0])); out.push(...join(to, out[out.length - 1]).reverse()); const f = []; for (let i = 0; i < out.length;) { f.push(out[i]); if (i === out.length - 1) break; let j = out.length - 1; while (j > i + 1 && !clear(out[i], out[j])) j--; i = j; } return f; /* cut corners that the harbour search left */ }
  return null; }

/* ---------- evidence updates ---------- */
function applyEvidence(r, list) { r.w.fill(1); const hrs = t => Math.max(0, Math.min(r.H, (t - r.h0) / HOUR));
  for (const e of list) {
    if (e.kind === 'searched') { const m = 6; for (let i = 0; i < r.n; i++) { let hit = 0; for (let k = 0; k < m; k++) { const h = Math.round(hrs(e.t0 + (k + .5) / m * (e.t1 - e.t0))), a = h * r.n + i; if ((r.S[a] === AFLOAT || r.S[a] === REEF) && r.Y[a] >= e.S && r.Y[a] <= e.N && r.X[a] >= e.W && r.X[a] <= e.E) hit++; } r.w[i] *= 1 - e.pod * hit / m; } }
    if (e.kind === 'found') { const h = Math.round(hrs(e.t)) * r.n, L = new Float64Array(r.n); let s = 0; for (let i = 0; i < r.n; i++) { const d = dist(r.Y[h + i], r.X[h + i], e.lat, e.lon) / NM; L[i] = r.S[h + i] ? Math.exp(-d * d / 2 / e.sigma / e.sigma) : 0; s += L[i]; }
      const near = s * s / Math.max(1e-300, L.reduce((x, y) => x + y * y, 0)); e.near = s > 1e-6 ? near : 0; if (e.near >= 20) for (let i = 0; i < r.n; i++) r.w[i] *= e.trust * L[i] * r.n / s + (1 - e.trust); } }
  const s = r.w.reduce((a, b) => a + b, 0); for (let i = 0; i < r.n; i++) r.w[i] *= r.n / s; return s / r.n; }
/* share of probability removed by searching: 1 - remaining = chance the target would already have been found */
return { VERSION, OBJ, ERR, NM, HOUR, WAIT, AFLOAT, ASHORE, SUNK, REEF, Field, TwoField, constField, Land, simulate, snapshot, density, peak, planSearch, tracks, route, inRing, crosses, ringInfo, applyEvidence, dist, move, rng };
});
