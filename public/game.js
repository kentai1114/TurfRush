/* Turf Rush 地盤戰 — single-file, no-server territory conquest game. */
'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const canvas = $('game');
  const ctx = canvas.getContext('2d');
  const hudEl = $('hud');
  const TAU = Math.PI * 2;

  // ---------------------------------------------------------------- constants
  const OWNERS = [
    { base: '#94a3b8', cell: '#273449', name: '中立' }, // 0 neutral
    { base: '#3b82f6', cell: '#1e4fbf', name: '你' },   // 1 player
    { base: '#ef4444', cell: '#a51f1f', name: '紅' },
    { base: '#f59e0b', cell: '#a85a07', name: '橙' },
    { base: '#a855f7', cell: '#6d23b0', name: '紫' },
    { base: '#10b981', cell: '#04765a', name: '綠' },
  ];
  const NEUTRAL = 0, PLAYER = 1;
  const BG = '#0b1220';
  const SHORT = 520;          // world size of the screen's short side
  const UNIT_SPEED = 95;      // world units / second
  const UNIT_R = 4.3;
  const HIT_D = 8;            // enemy units closer than this annihilate
  const EMIT_INTERVAL = 0.075;
  const EMIT_WAVE = 3;
  const LANE = 6;
  const GROWTH = 0.95;        // troops / second for a size-1, level-1 base
  const HOLD_TIME = 1;        // seconds holding on a target to turn a send into an auto route
  const MIN_EDGE = 10;        // shared border length for two territories to count as neighbours
  const DOUBLE_TAP = 350;     // ms

  const LVL_CAP = [40, 60, 80];      // troop cap per base level
  const LVL_GROW = [1, 1.35, 1.7];   // growth multiplier per base level
  const UPGRADE_COST = [20, 30];     // Lv1→2, Lv2→3
  const TOWER_RANGE = 72;
  const TOWER_RATE = 0.5;            // seconds between arrows
  const KINDS = {
    barracks: { icon: '⚒️', name: '兵營', tip: '⚒️ 兵營：加兵快一倍' },
    castle: { icon: '🛡️', name: '城堡', tip: '🛡️ 城堡：敵兵要兩個先扣到一兵' },
    tower: { icon: '🏹', name: '箭塔', tip: '🏹 箭塔：會射走附近經過嘅敵兵' },
  };
  const MAP_TYPES = [
    { id: 'continent', name: '大陸' },
    { id: 'islands', name: '群島' },
    { id: 'ring', name: '環湖' },
    { id: 'river', name: '大河' },
    { id: 'twin', name: '雙城' },
    { id: 'range', name: '山脈' },
  ];
  const DIFFS = [
    { name: '簡單', think: 1.5, margin: 0.25, aiStart: -4, defend: 0.6, attacks: 0, upgrade: 0.3, bias: 0.5, aiGrow: 1,
      note: 'AI 反應慢、少啲主動攻擊、開局兵少' },
    { name: '普通', think: 1, margin: 0, aiStart: 0, defend: 1, attacks: 0, upgrade: 1, bias: 1, aiGrow: 1,
      note: '標準難度' },
    { name: '困難', think: 0.7, margin: -0.12, aiStart: 5, defend: 1.3, attacks: 1, upgrade: 1.6, bias: 1.4, aiGrow: 1.3,
      note: 'AI 更醒、更進取、開局兵多，敵人加兵快 30%' },
  ];
  const capOf = (b) => LVL_CAP[b.lvl - 1];
  // troops / second; on Hard, enemy (AI) bases grow faster
  const growRate = (b) => GROWTH * b.size * LVL_GROW[b.lvl - 1] * (b.kind === 'barracks' ? 2 : 1)
    * (b.owner >= 2 && !demo ? cfg.aiGrow : 1) * (b.owner === bossId ? BOSS_GROW : 1);
  // Boss levels: everyone except the boss is on one team (player + allied AIs).
  const team = (o) => (bossId && o !== NEUTRAL ? (o === bossId ? 2 : 1) : o);
  const hostile = (a, b) => team(a) !== team(b);

  // ---------------------------------------------------------------- storage
  const store = {
    get(k, d) { try { const v = localStorage.getItem('turf.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('turf.' + k, JSON.stringify(v)); } catch (e) { /* ignore */ } },
  };
  let unlocked = Math.max(1, store.get('unlocked', 1) | 0);
  let diff = clampInt(store.get('diff', 1), 0, 2);
  let stars = store.get('stars', {}) || {};
  let muted = !!store.get('muted', false);
  function clampInt(v, a, b) { v = v | 0; return v < a ? a : v > b ? b : v; }

  // ---------------------------------------------------------------- helpers
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  function shuffle(arr, R) {
    for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
    return arr;
  }

  function clipPoly(poly, a, b, c) { // keep half-plane a*x + b*y <= c
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      const dp = a * p[0] + b * p[1] - c, dq = a * q[0] + b * q[1] - c;
      if (dp <= 0) out.push(p);
      if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) {
        const t = dp / (dp - dq);
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
    return out;
  }
  function voronoi(pts, w, h) {
    return pts.map((s, i) => {
      let poly = [[0, 0], [w, 0], [w, h], [0, h]];
      for (let j = 0; j < pts.length && poly.length >= 3; j++) {
        if (j === i) continue;
        const o = pts[j];
        poly = clipPoly(poly, o.x - s.x, o.y - s.y, (o.x * o.x + o.y * o.y - s.x * s.x - s.y * s.y) / 2);
      }
      return poly;
    });
  }
  // two cells are neighbours when they share a border of at least MIN_EDGE
  function siteAdjacency(pts, cells) {
    const adj = pts.map(() => []);
    for (let i = 0; i < pts.length; i++) {
      const poly = cells[i], s = pts[i];
      if (poly.length < 3) continue;
      for (let j = i + 1; j < pts.length; j++) {
        const o = pts[j];
        const a = o.x - s.x, b = o.y - s.y, c = (o.x * o.x + o.y * o.y - s.x * s.x - s.y * s.y) / 2;
        const nrm = Math.hypot(a, b) || 1;
        const on = poly.filter((v) => Math.abs(a * v[0] + b * v[1] - c) / nrm < 0.05);
        if (on.length < 2) continue;
        let L = 0;
        for (const p of on) for (const q of on) L = Math.max(L, Math.hypot(p[0] - q[0], p[1] - q[1]));
        if (L >= MIN_EDGE) { adj[i].push(j); adj[j].push(i); }
      }
    }
    return adj;
  }
  function polyArea(p) {
    let a = 0;
    for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; }
    return Math.abs(a / 2);
  }
  function polyCentroid(p) {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < p.length; i++) {
      const q = p[(i + 1) % p.length];
      const f = p[i][0] * q[1] - q[0] * p[i][1];
      a += f; cx += (p[i][0] + q[0]) * f; cy += (p[i][1] + q[1]) * f;
    }
    if (Math.abs(a) < 1e-6) return null;
    return { x: cx / (3 * a), y: cy / (3 * a) };
  }
  function polyPath(poly) {
    const path = new Path2D();
    poly.forEach((v, k) => (k ? path.lineTo(v[0], v[1]) : path.moveTo(v[0], v[1])));
    path.closePath();
    return path;
  }

  // ---------------------------------------------------------------- level config
  const isBossLevel = (lv) => lv % 10 === 0;
  const isFogLevel = (lv) => lv % 5 === 0 && !isBossLevel(lv);
  const mapTypeOf = (lv) => MAP_TYPES[(lv - 1) % MAP_TYPES.length];
  const BOSS_GROW = 1.2;      // boss bases grow this much faster (on top of difficulty)
  const BOSS_THINK = 1.2;     // ...but the boss decides a little slower
  function levelConfig(lv, d) {
    const D = DIFFS[d];
    const ais = lv <= 2 ? 1 : lv <= 5 ? 2 : lv <= 9 ? 3 : 4;
    const kinds = lv >= 4 ? ['barracks', 'castle', 'tower'] : lv >= 3 ? ['barracks', 'castle'] : ['barracks'];
    return {
      ais,
      bases: Math.min(8 + Math.round(lv * 1.25) + ais, 32),
      mapType: mapTypeOf(lv),
      fog: isFogLevel(lv),
      boss: isBossLevel(lv),
      specials: lv < 2 ? 0 : Math.min(1 + Math.floor(lv / 3), 6),
      kinds,
      playerStart: 15,
      aiStart: Math.max(8, Math.round(14 + Math.min(lv, 25) * 0.5 + D.aiStart)),
      neutralMin: 3 + Math.min(lv, 20) * 0.25,
      neutralMax: 9 + Math.min(lv, 30) * 0.6,
      think: Math.max(0.6, 3.1 - lv * 0.13) * D.think,
      margin: Math.max(1.0, Math.max(1.05, 1.5 - lv * 0.03) + D.margin),
      keep: lv < 4 ? 4 : lv < 10 ? 2 : 1,
      playerBias: 1 + Math.min(lv, 25) * 0.035 * D.bias,
      defend: Math.min(0.97, (0.3 + lv * 0.06) * D.defend),
      attacks: (lv >= 7 ? 2 : 1) + D.attacks,
      consolidate: lv >= 3 || d === 2,
      upgrade: Math.min(0.9, (lv >= 4 ? 0.25 : 0.08) * D.upgrade),
      aiGrow: D.aiGrow, // growth multiplier for enemy bases
    };
  }
  const parTime = (nBases) => 25 + nBases * 5; // game seconds for 3 stars

  // ---------------------------------------------------------------- state
  let W = SHORT, H = SHORT * 1.6;
  let sites = [], bases = [], mountains = [], roads = [], water = [];
  let units = [], orders = [], routes = [], fx = [], ais = [];
  let ownInc = new Int32Array(0); // units heading to a base that already belongs to their owner
  let vis = new Uint8Array(0);    // fog of war: visible bases
  let cfg = levelConfig(1, 1);
  let bossId = 0;                // owner id of the boss on boss levels, else 0
  let state = 'menu';            // menu | play | pause | over
  let demo = true;
  let level = 1, speed = 1, sendPct = 1, elapsed = 0, realTime = 0;
  let DPR = 1;
  const view = { scale: 1, ox: 0, oy: 0 };

  // input
  let sel = [], selP = null, dragging = false, tapSel = false, moved = false, activePointer = null;
  let pointer = null, hover = null, downPos = null, holdDone = false;
  const hold = { t: null, time: 0 };
  const lastTap = { b: null, time: 0, route: null };
  let hintVisible = false, routeTipShown = false;

  // ---------------------------------------------------------------- map generation
  function availArea() {
    const cw = window.innerWidth, ch = window.innerHeight;
    const top = hudEl.getBoundingClientRect().bottom + 6;
    const hint = $('hint'); // keep the tutorial hint from covering the bottom bases
    const bottom = hint.classList.contains('hidden') ? 14 : ch - hint.getBoundingClientRect().top + 8;
    return { x: 10, y: top, w: cw - 20, h: Math.max(120, ch - top - bottom) };
  }

  function landConnected(land, mount, adj) {
    let start = -1, total = 0;
    for (let i = 0; i < land.length; i++) if (land[i] && !mount[i]) { total++; if (start < 0) start = i; }
    if (start < 0) return false;
    const seen = new Uint8Array(land.length);
    const stack = [start];
    seen[start] = 1;
    let c = 0;
    while (stack.length) {
      const u = stack.pop(); c++;
      for (const v of adj[u]) if (!seen[v] && land[v] && !mount[v]) { seen[v] = 1; stack.push(v); }
    }
    return c === total;
  }

  // shape of the land for each map type; u = long axis, v = short axis, both -1..1
  function shapeScorer(type, R) {
    const ph = [R() * TAU, R() * TAU, R() * TAU];
    const wobble = (ang) => 0.18 * Math.sin(ang * 2 + ph[0]) + 0.12 * Math.sin(ang * 3 + ph[1]) + 0.08 * Math.sin(ang * 5 + ph[2]);
    if (type === 'islands') {
      const isl = [-0.58, 0, 0.58].map((u) => ({ u: u + (R() - 0.5) * 0.15, v: (R() - 0.5) * 0.7 }));
      return (u, v) => Math.max(...isl.map((c) => 0.6 - Math.hypot(u - c.u, (v - c.v) * 0.9) * 1.25)) + R() * 0.14;
    }
    if (type === 'ring') {
      const f = (u, v) => { const r = Math.hypot(u, v); return 0.5 - Math.abs(r - 0.62) * 1.6 + wobble(Math.atan2(v, u)) * 0.4 + R() * 0.14; };
      f.water = { kind: 'lake', r: 0.34 };
      return f;
    }
    if (type === 'river') {
      const bridges = [-0.55 + R() * 0.3, 0.25 + R() * 0.3];
      const ru = (v) => 0.12 * Math.sin(v * 2.6 + ph[0]);
      const f = (u, v) => {
        let s = 1 - Math.hypot(u, v) + wobble(Math.atan2(v, u)) + R() * 0.22;
        if (Math.abs(u - ru(v)) < 0.17 && !bridges.some((bv) => Math.abs(v - bv) < 0.13)) s -= 3;
        return s;
      };
      f.water = { kind: 'river', ru, half: 0.17 };
      return f;
    }
    if (type === 'twin') {
      return (u, v) => Math.max(0.55 - Math.hypot(u - 0.5, v * 0.9), 0.55 - Math.hypot(u + 0.5, v * 0.9))
        + (Math.abs(v) < 0.15 && Math.abs(u) < 0.5 ? 0.35 : 0) + R() * 0.14;
    }
    return (u, v) => 1 - Math.hypot(u, v) + wobble(Math.atan2(v, u)) + R() * 0.22; // continent / range
  }

  function genMap(seed, nLand, aspect, type) {
    const R = mulberry32(seed);
    if (aspect >= 1) { W = SHORT; H = Math.round(SHORT * clamp(aspect, 1, 2)); }
    else { H = SHORT; W = Math.round(SHORT * clamp(1 / aspect, 1, 2)); }
    const portrait = H >= W;

    const nMount = type === 'range' ? Math.max(3, Math.round(nLand * 0.3)) : Math.max(1, Math.round(nLand * 0.15));
    const want = nLand + nMount;
    const nTotal = Math.round(want * (type === 'continent' || type === 'range' ? 1.7 : 2.1)) + 6;
    const pts = [];
    // best-candidate sampling: evenly spread points
    for (let i = 0; i < nTotal; i++) {
      let best = null, bd = -1;
      for (let k = 0; k < 24; k++) {
        const x = 6 + R() * (W - 12), y = 6 + R() * (H - 12);
        let d = Infinity;
        for (const p of pts) { const dd = (p.x - x) ** 2 + (p.y - y) ** 2; if (dd < d) d = dd; }
        if (d > bd) { bd = d; best = { x, y }; }
      }
      pts.push(best);
    }
    // Lloyd relaxation for rounder cells
    for (let it = 0; it < 2; it++) {
      voronoi(pts, W, H).forEach((c, i) => {
        if (c.length >= 3) { const ce = polyCentroid(c); if (ce) { pts[i].x = ce.x; pts[i].y = ce.y; } }
      });
    }
    const score = shapeScorer(type, R);
    for (const p of pts) {
      const nx = (p.x - W / 2) / (W / 2), ny = (p.y - H / 2) / (H / 2);
      p.u = portrait ? ny : nx;
      p.v = portrait ? nx : ny;
      p.score = score(p.u, p.v);
    }
    const cells = voronoi(pts, W, H);
    const adj = siteAdjacency(pts, cells);
    const n = pts.length;

    // grow ONE connected landmass from the best cell
    const land = new Uint8Array(n);
    let s0 = -1;
    for (let i = 0; i < n; i++) if (cells[i].length >= 3 && (s0 < 0 || pts[i].score > pts[s0].score)) s0 = i;
    land[s0] = 1;
    let count = 1;
    while (count < want) {
      let best = -1;
      for (let i = 0; i < n; i++) {
        if (land[i] || cells[i].length < 3 || !adj[i].some((j) => land[j])) continue;
        if (best < 0 || pts[i].score > pts[best].score) best = i;
      }
      if (best < 0) break;
      land[best] = 1; count++;
    }

    // visible water (drawn under the land) so rivers and lakes read as water, not gaps
    water = [];
    const wv = score.water;
    if (wv && wv.kind === 'lake') water.push({ kind: 'lake', x: W / 2, y: H / 2, rx: wv.r * W / 2, ry: wv.r * H / 2 });
    if (wv && wv.kind === 'river') {
      const vs = pts.filter((p, i) => land[i] && Math.abs(p.u - wv.ru(p.v)) < 0.4).map((p) => p.v);
      const L = portrait ? H : W, pts2 = [];
      for (let v = Math.min(...vs) - 0.08; v <= Math.max(...vs) + 0.08; v += 0.04) {
        const u = wv.ru(v);
        pts2.push(portrait ? { x: W / 2 + v * W / 2, y: H / 2 + u * H / 2 } : { x: W / 2 + u * W / 2, y: H / 2 + v * H / 2 });
      }
      if (pts2.length > 1) water.push({ kind: 'river', pts: pts2, width: wv.half * L * 0.9 });
    }

    // mountains: impassable cells that never split the map in two
    const mount = new Uint8Array(n);
    let cand = [];
    for (let i = 0; i < n; i++) if (land[i] && adj[i].filter((j) => land[j]).length >= (type === 'range' ? 2 : 3)) cand.push(i);
    shuffle(cand, R);
    if (type === 'range') { // a ridge across the middle with a few passes
      const ph = R() * TAU;
      const ridge = (v) => 0.15 * Math.sin(v * 2.2 + ph);
      cand.sort((a, b) => Math.abs(pts[a].u - ridge(pts[a].v)) - Math.abs(pts[b].u - ridge(pts[b].v)));
    }
    let mc = 0;
    for (const i of cand) {
      if (mc >= nMount) break;
      if (type !== 'range' && adj[i].some((j) => mount[j])) continue;
      mount[i] = 1;
      if (landConnected(land, mount, adj)) mc++; else mount[i] = 0;
    }

    sites = pts;
    bases = []; mountains = []; roads = [];
    let areaSum = 0;
    pts.forEach((p, i) => {
      p.base = -1;
      p.mount = !!mount[i];
      if (!land[i]) return;
      const poly = cells[i];
      const area = polyArea(poly);
      if (mount[i]) {
        const c = polyCentroid(poly) || p;
        mountains.push({ path: polyPath(poly), x: c.x, y: c.y, s: Math.sqrt(area) });
        return;
      }
      areaSum += area;
      p.base = bases.length;
      bases.push({ id: bases.length, site: i, x: p.x, y: p.y, area, path: polyPath(poly), adj: [],
        owner: NEUTRAL, troops: 0, grow: 0, flash: 0, hit: 0, lvl: 1, kind: 'normal', fire: 0, absorb: false });
    });
    const avg = areaSum / bases.length;
    for (const b of bases) {
      b.size = clamp(Math.sqrt(b.area / avg), 0.8, 1.3);
      b.r = 19 + (b.size - 0.8) * 16;
      for (const j of adj[b.site]) {
        const o = pts[j].base;
        if (o < 0) continue;
        b.adj.push(o);
        if (o > b.id) roads.push([b, bases[o]]);
      }
    }
    ownInc = new Int32Array(bases.length);
    vis = new Uint8Array(bases.length).fill(1);
    return R;
  }

  function assignStarts(R, nAI) {
    const portrait = H >= W;
    let first = bases[0], bs = -Infinity;
    for (const b of bases) {
      const s = portrait ? b.y - Math.abs(b.x - W / 2) * 0.6 : -b.x - Math.abs(b.y - H / 2) * 0.6;
      if (s > bs) { bs = s; first = b; }
    }
    const chosen = [first];
    for (let i = 0; i < nAI; i++) {
      let best = null, bd = -1;
      for (const b of bases) {
        if (chosen.includes(b)) continue;
        const d = Math.min(...chosen.map((c) => dist(b, c)));
        if (d > bd) { bd = d; best = b; }
      }
      chosen.push(best);
    }
    for (const b of bases) {
      b.owner = NEUTRAL;
      b.troops = Math.round((cfg.neutralMin + R() * (cfg.neutralMax - cfg.neutralMin)) * (0.7 + b.size * 0.3));
    }
    chosen.forEach((b, i) => {
      b.owner = i + 1;
      b.troops = i === 0 ? cfg.playerStart : cfg.aiStart;
    });
    // special buildings on neutral bases that don't touch a starting base
    const pool = shuffle(bases.filter((b) => b.owner === NEUTRAL && !b.adj.some((v) => bases[v].owner !== NEUTRAL)), R);
    for (let i = 0; i < cfg.specials && i < pool.length; i++) {
      const b = pool[i];
      b.kind = cfg.kinds[i % cfg.kinds.length];
      if (b.kind === 'tower' || b.kind === 'castle') b.troops += 4;
    }
    // boss: a fortified home castle plus a few Lv2/Lv3 bases around it, one of them a tower
    if (bossId) {
      const home = bases.find((b) => b.owner === bossId);
      home.kind = 'castle'; home.lvl = 3; home.troops = [45, 60, 75][diff];
      const ring = home.adj.map((v) => bases[v]).filter((b) => b.owner === NEUTRAL)
        .sort((a, b) => b.size - a.size).slice(0, 2);
      ring.forEach((b, i) => {
        b.owner = bossId;
        b.kind = i === 0 ? 'tower' : 'normal';
        b.lvl = i === 0 ? 3 : 2;
        b.troops = [25, 35, 45][diff];
      });
    }
    for (const b of bases) b.troops = Math.min(capOf(b), b.troops);
  }

  // ---------------------------------------------------------------- game setup
  function startLevel(lv, isDemo) {
    demo = !!isDemo;
    level = lv;
    cfg = levelConfig(demo ? 6 : lv, demo ? 1 : diff);
    if (demo) { cfg.mapType = MAP_TYPES[(Math.random() * MAP_TYPES.length) | 0]; cfg.fog = false; }
    const nAI = demo ? 3 : cfg.ais;
    bossId = !demo && cfg.boss ? 2 : 0; // the start farthest from the player is the boss
    if (!demo) showHint(lv <= 2); // before measuring, so the map leaves room for it
    const a = availArea();
    const seed = demo ? (Math.random() * 1e9) | 0 : lv * 7919 + 1013;
    const R = genMap(seed, cfg.bases, a.h / a.w, cfg.mapType.id);
    assignStarts(R, nAI);
    units = []; orders = []; routes = []; fx = [];
    clearInput();
    elapsed = 0;
    ais = [];
    for (let id = demo ? 1 : 2; id <= nAI + 1; id++) ais.push({ id, t: 1.2 + Math.random() * 1.5 });
    computeView();
    buildPowerBar();
    if (!demo) {
      $('lvlLabel').textContent = `第 ${lv} 關 · ${cfg.mapType.name}` + (cfg.fog ? ' · 迷霧' : '') + (bossId ? ' · 魔王' : '');
      hudEl.classList.remove('off');
      // tell the player which buildings this map has (and what a brand-new one does)
      const present = {};
      for (const b of bases) if (b.kind !== 'normal') present[b.kind] = (present[b.kind] || 0) + 1;
      const newKind = lv === 2 ? 'barracks' : lv === 3 ? 'castle' : lv === 4 ? 'tower' : null;
      let intro = null;
      if (newKind && present[newKind]) intro = '新建築！' + KINDS[newKind].tip;
      else if (Object.keys(present).length) {
        intro = '本關建築：' + Object.keys(present).map((k) => `${KINDS[k].icon}${KINDS[k].name}×${present[k]}`).join('　');
      }
      if (cfg.fog) intro = (intro ? intro + '\n' : '') + '迷霧關：只睇到同你相連嘅格，遠啲嘅顯示 ?';
      if (bossId) intro = '👑 魔王關！其他電腦同你聯手，一齊打低 👑 魔王就贏\n魔王加兵特別快，有城堡同箭塔守住';
      if (intro) setTimeout(() => toast(intro, 3800), 400);
      state = 'play';
    }
  }

  function clearInput() {
    sel = []; selP = null; dragging = false; tapSel = false; moved = false;
    hover = null; activePointer = null; hold.t = null; hold.time = 0;
  }

  function computeView() {
    const a = availArea();
    view.scale = Math.min(a.w / W, a.h / H);
    view.ox = a.x + (a.w - W * view.scale) / 2;
    view.oy = a.y + (a.h - H * view.scale) / 2;
  }

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(window.innerWidth * DPR);
    canvas.height = Math.round(window.innerHeight * DPR);
    canvas.style.width = window.innerWidth + 'px';
    canvas.style.height = window.innerHeight + 'px';
    computeView();
  }

  // ---------------------------------------------------------------- pathing
  // Troops may only step into a neighbouring territory. They can walk through
  // any number of their own territories to reach it (Dijkstra over the map).
  function pathsFrom(src, owner) {
    const n = bases.length;
    const d = new Float64Array(n).fill(Infinity);
    const prev = new Int16Array(n).fill(-1);
    const done = new Uint8Array(n);
    d[src.id] = 0;
    for (;;) {
      let u = -1, best = Infinity;
      for (let i = 0; i < n; i++) if (!done[i] && d[i] < best) { best = d[i]; u = i; }
      if (u < 0) break;
      done[u] = 1;
      const bu = bases[u];
      if (u !== src.id && bu.owner !== owner) continue; // enemy / neutral: can be reached, not passed
      for (const v of bu.adj) {
        const nd = d[u] + dist(bu, bases[v]);
        if (nd < d[v]) { d[v] = nd; prev[v] = u; }
      }
    }
    return { d, prev };
  }
  function pathTo(P, tid) {
    if (P.d[tid] === Infinity) return null;
    const p = [];
    for (let v = tid; v !== -1; v = P.prev[v]) p.push(v);
    p.reverse();
    return p.length >= 2 ? p : null;
  }

  // ---------------------------------------------------------------- simulation
  function issueOrder(from, to, count, owner) {
    if (count <= 0 || from === to) return;
    orders.push({ from: from.id, to: to.id, owner, remaining: count, timer: 0 });
  }

  function placeUnit(u) {
    const a = bases[u.path[u.i]], b = bases[u.path[u.i + 1]];
    const ux = (b.x - a.x) / u.len, uy = (b.y - a.y) / u.len;
    const f = Math.min(1, Math.sin(Math.PI * clamp(u.t, 0, 1)) * 2.5) * u.off; // lanes merge at each base
    u.x = a.x + ux * u.len * u.t - uy * f;
    u.y = a.y + uy * u.len * u.t + ux * f;
  }
  function legEnd(u) {
    if (u.i < u.path.length - 2) return 1;
    return Math.max(0.5, 1 - (bases[u.path[u.i + 1]].r * 0.5) / u.len);
  }
  function spawnUnit(path, owner, off) {
    const a = bases[path[0]], b = bases[path[1]];
    const len = dist(a, b) || 1;
    const u = { path, i: 0, len, t: Math.min(0.4, (a.r * 0.9) / len), owner, off, to: path[path.length - 1], x: 0, y: 0, dead: false };
    placeUnit(u);
    units.push(u);
  }
  // returns units sent, or -1 when the target can't be reached
  function emitWave(src, tgt, owner, max) {
    const path = pathTo(pathsFrom(src, owner), tgt.id);
    if (!path) return -1;
    const n = Math.min(EMIT_WAVE, max, src.troops);
    for (let k = 0; k < n; k++) spawnUnit(path, owner, (k - (n - 1) / 2) * LANE);
    src.troops -= n;
    return n;
  }

  function doUpgrade(b) {
    const cost = UPGRADE_COST[b.lvl - 1];
    b.troops -= cost;
    b.lvl++;
    b.flash = 0.35;
    fx.push({ kind: 'ring', x: b.x, y: b.y, r: b.r, t: 0, life: 0.7, color: '#fbbf24' });
  }

  function arrive(u, b) {
    if (!hostile(b.owner, u.owner)) { if (b.troops < capOf(b)) b.troops++; return; } // own or allied base: reinforce
    if (b.kind === 'castle') { b.absorb = !b.absorb; if (b.absorb) { b.hit = 0.08; return; } } // every 2nd hit absorbed
    b.troops--;
    b.hit = 0.12;
    if (b.troops < 0) {
      const prev = b.owner;
      b.owner = u.owner;
      b.troops = 1;
      b.grow = 0;
      b.flash = 0.45;
      b.lvl = Math.max(1, b.lvl - 1);
      fx.push({ kind: 'ring', x: b.x, y: b.y, r: b.r, t: 0, life: 0.6, color: OWNERS[u.owner].base });
      if (prev === PLAYER) sel = sel.filter((s) => s !== b);
      if (state === 'play') {
        if (u.owner === PLAYER) { sfx('capture'); buzz(15); }
        else if (prev === PLAYER) { sfx('lost'); buzz([30, 40, 30]); }
      }
    }
  }

  const grid = new Map();
  function collide() {
    grid.clear();
    const C = 16;
    for (const u of units) {
      if (u.dead) continue;
      const k = ((u.x / C) | 0) * 4096 + ((u.y / C) | 0);
      let arr = grid.get(k);
      if (!arr) grid.set(k, (arr = []));
      arr.push(u);
    }
    const hd2 = HIT_D * HIT_D;
    for (const u of units) {
      if (u.dead) continue;
      const cx = (u.x / C) | 0, cy = (u.y / C) | 0;
      outer:
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const arr = grid.get((cx + dx) * 4096 + cy + dy);
          if (!arr) continue;
          for (const v of arr) {
            if (v.dead || !hostile(v.owner, u.owner)) continue;
            const ddx = v.x - u.x, ddy = v.y - u.y;
            if (ddx * ddx + ddy * ddy < hd2) {
              u.dead = v.dead = true;
              if (fx.length < 250) fx.push({ kind: 'spark', x: (u.x + v.x) / 2, y: (u.y + v.y) / 2, t: 0, life: 0.3 });
              break outer;
            }
          }
        }
      }
    }
  }

  function towers(dt) {
    const r2 = TOWER_RANGE * TOWER_RANGE;
    for (const b of bases) {
      if (b.kind !== 'tower') continue;
      b.fire -= dt;
      if (b.fire > 0) continue;
      let best = null, bd = r2;
      for (const u of units) {
        if (u.dead || !hostile(u.owner, b.owner)) continue;
        const d = (u.x - b.x) ** 2 + (u.y - b.y) ** 2;
        if (d < bd) { bd = d; best = u; }
      }
      if (!best) { b.fire = 0.05; continue; }
      best.dead = true;
      b.fire = TOWER_RATE;
      if (fx.length < 250) fx.push({ kind: 'shot', x: b.x, y: b.y, x2: best.x, y2: best.y, t: 0, life: 0.15 });
    }
  }

  function update(dt) {
    elapsed += dt;
    // growth (stops at the base's cap)
    for (const b of bases) {
      if (b.flash > 0) b.flash -= dt;
      if (b.hit > 0) b.hit -= dt;
      if (b.owner === NEUTRAL) continue;
      const cap = capOf(b);
      if (b.troops < cap) {
        b.grow += dt * growRate(b);
        if (b.grow >= 1) { const n = Math.floor(b.grow); b.troops = Math.min(cap, b.troops + n); b.grow -= n; }
      } else b.grow = 0;
    }
    ownInc.fill(0);
    for (const u of units) if (bases[u.to].owner === u.owner) ownInc[u.to]++;

    // one-shot orders -> streams of units
    for (let i = orders.length - 1; i >= 0; i--) {
      const o = orders[i], b = bases[o.from];
      if (b.owner !== o.owner) { orders.splice(i, 1); continue; }
      o.timer -= dt;
      while (o.timer <= 0 && o.remaining > 0 && b.troops > 0) {
        const n = emitWave(b, bases[o.to], o.owner, o.remaining);
        if (n < 0) { o.remaining = 0; break; }
        o.remaining -= n; o.timer += EMIT_INTERVAL;
      }
      if (o.remaining <= 0 || b.troops <= 0) orders.splice(i, 1);
    }
    // auto routes: keep sending whatever the base has
    for (let i = routes.length - 1; i >= 0; i--) {
      const r = routes[i], b = bases[r.from], t = bases[r.to];
      if (b.owner !== r.owner) { routes.splice(i, 1); continue; }
      r.timer -= dt;
      if (r.timer > 0 || b.troops <= 0) continue;
      let room = EMIT_WAVE;
      if (t.owner === r.owner) room = Math.min(room, capOf(t) - t.troops - ownInc[t.id]);
      if (room <= 0) { r.timer = 0.2; continue; } // target is full: wait
      const n = emitWave(b, t, r.owner, room);
      r.blocked = n < 0;
      r.timer = n < 0 ? 0.3 : EMIT_INTERVAL;
      if (n > 0 && t.owner === r.owner) ownInc[t.id] += n;
    }
    // move units along their paths
    for (const u of units) {
      u.t += (UNIT_SPEED * dt) / u.len;
      if (u.t >= legEnd(u)) {
        const b = bases[u.path[u.i + 1]];
        if (u.i === u.path.length - 2 || b.owner !== u.owner) { u.dead = true; arrive(u, b); continue; }
        const over = (u.t - 1) * u.len;
        u.i++;
        u.len = dist(b, bases[u.path[u.i + 1]]) || 1;
        u.t = over / u.len;
      }
      placeUnit(u);
    }
    towers(dt);
    collide();
    units = units.filter((u) => !u.dead);
    // fx
    for (const f of fx) f.t += dt;
    fx = fx.filter((f) => f.t < f.life);
    // AI
    for (const ai of ais) {
      ai.t -= dt;
      if (ai.t <= 0) {
        ai.t = cfg.think * (0.7 + Math.random() * 0.6) * (ai.id === bossId ? BOSS_THINK : 1);
        aiThink(ai.id);
      }
    }
    checkEnd();
  }

  function aliveOwners() {
    const s = new Set();
    for (const b of bases) if (b.owner) s.add(b.owner);
    for (const u of units) s.add(u.owner);
    return s;
  }

  function checkEnd() {
    const alive = aliveOwners();
    if (demo) {
      if (alive.size <= 1 || elapsed > 120) startLevel(1, true);
      return;
    }
    if (state !== 'play') return;
    if (!alive.has(PLAYER)) endGame(false);
    else if (bossId ? !alive.has(bossId) : ![...alive].some((o) => o >= 2)) endGame(true);
  }

  // ---------------------------------------------------------------- AI
  function tallyIncoming() {
    const inc = bases.map(() => new Array(OWNERS.length).fill(0));
    for (const u of units) inc[u.to][u.owner]++;
    for (const o of orders) inc[o.to][o.owner] += Math.min(o.remaining, bases[o.from].troops);
    return inc;
  }

  function aiThink(id) {
    const mine = bases.filter((b) => b.owner === id);
    if (!mine.length) return;
    const inc = tallyIncoming();
    const busy = new Set(orders.filter((o) => o.owner === id).map((o) => o.from));
    const avail = (b) => (busy.has(b.id) ? 0 : Math.max(0, b.troops - cfg.keep));
    const cache = new Map();
    const P = (s) => { let p = cache.get(s.id); if (!p) cache.set(s.id, (p = pathsFrom(s, id))); return p; };
    const send = (s, t, n) => { if (n > 0) { issueOrder(s, t, n, id); busy.add(s.id); } };
    const isFront = (b) => b.adj.some((v) => hostile(bases[v].owner, id));

    // 1. defend threatened bases
    if (Math.random() < cfg.defend) {
      for (const m of mine) {
        let enemy = 0;
        for (let k = 1; k < OWNERS.length; k++) if (hostile(k, id)) enemy += inc[m.id][k];
        if (!enemy) continue;
        if (m.kind === 'castle') enemy = Math.ceil(enemy / 2);
        const have = m.troops + inc[m.id][id];
        if (enemy < have) continue;
        let need = Math.min(enemy - have + 3, capOf(m) - have);
        if (need <= 0) continue;
        const helpers = mine
          .filter((h) => h !== m && avail(h) >= 3 && P(h).d[m.id] < Infinity)
          .sort((a, b) => P(a).d[m.id] - P(b).d[m.id])
          .slice(0, 3);
        let sent = false;
        for (const h of helpers) {
          const n = Math.min(avail(h), need);
          send(h, m, n); need -= n; sent = true;
          if (need <= 0) break;
        }
        if (sent) return;
      }
    }

    // 2. attack a neighbouring territory
    const frontier = new Set();
    for (const m of mine) for (const v of m.adj) if (hostile(bases[v].owner, id)) frontier.add(v);
    // the boss is strong but deliberate: one attack at a time (two on Hard) and a wider safety margin
    const isBoss = id === bossId;
    const nAttacks = isBoss ? (diff === 2 ? 2 : 1) : cfg.attacks;
    const margin = cfg.margin + (isBoss ? 0.2 : 0);
    for (let attack = 0; attack < nAttacks; attack++) {
      let best = null;
      for (const tid of frontier) {
        const t = bases[tid];
        const srcs = mine
          .filter((s) => avail(s) >= 2 && P(s).d[tid] < Infinity)
          .sort((a, b) => P(a).d[tid] - P(b).d[tid])
          .slice(0, 4);
        if (!srcs.length) continue;
        const d0 = P(srcs[0]).d[tid];
        let def = t.troops;
        if (t.owner !== NEUTRAL) {
          const rate = growRate(t);
          def = Math.min(capOf(t), def + (d0 / UNIT_SPEED) * rate) + inc[tid][t.owner];
        }
        let others = 0;
        for (let k = 1; k < OWNERS.length; k++) if (k !== id && hostile(k, t.owner)) others += inc[tid][k];
        def -= others * 0.5 + inc[tid][id];
        if (t.kind === 'castle') def *= 2;
        if (t.kind === 'tower') def += 5;
        const need = Math.ceil(def * margin + 2);
        if (need <= 0) continue;
        let sum = 0;
        const used = [];
        for (const s of srcs) {
          const take = Math.min(avail(s), need - sum);
          used.push([s, take]); sum += take;
          if (sum >= need) break;
        }
        if (sum < need) continue;
        let w = t.owner === NEUTRAL ? 1 : t.owner === PLAYER && !demo ? cfg.playerBias : 0.9;
        if (bossId && t.owner === bossId) w = 2.2; // allies gang up on the boss
        if (t.kind !== 'normal') w *= 1.25;
        const avgD = used.reduce((acc, [s]) => acc + P(s).d[tid], 0) / used.length;
        const score = (w * (0.6 + t.size * 0.4)) / (need + avgD * 0.06);
        if (!best || score > best.score) best = { score, t, used };
      }
      if (!best) break;
      for (const [s, n] of best.used) send(s, best.t, n);
      frontier.delete(best.t.id);
    }

    // 3. upgrade full bases
    for (const m of mine) {
      if (m.lvl >= 3 || busy.has(m.id)) continue;
      if (m.troops >= capOf(m) - 2 && m.troops >= UPGRADE_COST[m.lvl - 1] + 5 && Math.random() < cfg.upgrade) doUpgrade(m);
    }

    // 4. move surplus from safe back-line bases to the front
    if (!cfg.consolidate) return;
    for (const m of mine) {
      if (busy.has(m.id) || m.troops < capOf(m) * 0.7 || isFront(m)) continue;
      let best = null, bd = Infinity;
      for (const f of mine) {
        if (f === m || !isFront(f) || capOf(f) - f.troops - inc[f.id][id] < 5) continue;
        const d = P(m).d[f.id];
        if (d < bd) { bd = d; best = f; }
      }
      if (best) send(m, best, Math.min(avail(m), capOf(best) - best.troops - inc[best.id][id]));
    }
  }

  // ---------------------------------------------------------------- player commands
  function playerCommand(sources, target, auto) {
    let any = false, full = false;
    for (const s of sources) {
      if (s === target || s.owner !== PLAYER) continue;
      if (!pathTo(pathsFrom(s, PLAYER), target.id)) continue;
      if (auto) {
        orders = orders.filter((o) => !(o.from === s.id && o.owner === PLAYER));
        routes = routes.filter((r) => r.from !== s.id);
        routes.push({ from: s.id, to: target.id, owner: PLAYER, timer: 0, blocked: false });
        any = true;
        continue;
      }
      let n = Math.ceil(s.troops * sendPct);
      if (target.owner === PLAYER) n = Math.min(n, Math.max(0, capOf(target) - target.troops - ownInc[target.id]));
      if (n <= 0) { full = full || s.troops > 0; continue; }
      orders = orders.filter((o) => !(o.from === s.id && o.owner === PLAYER));
      routes = routes.filter((r) => r.from !== s.id);
      issueOrder(s, target, n, PLAYER);
      any = true;
    }
    if (any) {
      sfx(auto ? 'route' : 'send');
      buzz(auto ? [20, 40, 20] : 8);
      if (hintVisible) showHint(false);
      if (auto) {
        fx.push({ kind: 'ring', x: target.x, y: target.y, r: target.r, t: 0, life: 0.6, color: '#bfdbfe' });
        if (!routeTipShown) { toast('⟳ 自動送兵已開啟　撳一下出發基地可以取消'); routeTipShown = true; }
      }
    } else {
      denyAt(target, full ? `目標已滿 ${capOf(target)}` : '只可以攻打同你地盤相連嘅格');
    }
    return any;
  }

  function denyAt(b, msg) {
    fx.push({ kind: 'ring', x: b.x, y: b.y, r: b.r, t: 0, life: 0.5, color: '#f87171' });
    sfx('deny');
    toast(msg);
  }

  function tryUpgrade(b) {
    if (b.lvl >= 3) { denyAt(b, '已經係最高級 Lv3'); return; }
    const cost = UPGRADE_COST[b.lvl - 1];
    if (b.troops < cost) { denyAt(b, `升級要 ${cost} 兵（而家 ${b.troops}）`); return; }
    doUpgrade(b);
    sfx('upgrade');
    buzz(20);
    toast(`⬆ 升到 Lv${b.lvl}！上限 ${capOf(b)}，加兵更快`);
  }

  // ---------------------------------------------------------------- input
  function toWorld(e) {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left - view.ox) / view.scale, y: (e.clientY - r.top - view.oy) / view.scale };
  }
  function baseNear(p, mult) {
    let best = null, bd = Infinity;
    for (const b of bases) {
      const d = dist(b, p);
      const reach = Math.max(b.r * mult, 26 / view.scale);
      if (d < reach && d < bd) { bd = d; best = b; }
    }
    return best;
  }
  function baseAtRegion(p) {
    const near = baseNear(p, 1.4);
    if (near) return near;
    if (p.x < 0 || p.y < 0 || p.x > W || p.y > H) return null;
    let best = null, bd = Infinity;
    for (const s of sites) {
      const d = (s.x - p.x) ** 2 + (s.y - p.y) ** 2;
      if (d < bd) { bd = d; best = s; }
    }
    return best && best.base >= 0 ? bases[best.base] : null;
  }
  // can any selected base reach t?
  function selCanReach(t) {
    if (!t || !selP) return false;
    for (let i = 0; i < sel.length; i++) if (sel[i] !== t && selP[i].d[t.id] < Infinity) return true;
    return false;
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (state !== 'play' || activePointer !== null) return;
    unlockAudio();
    activePointer = e.pointerId;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    const p = toWorld(e);
    pointer = p; moved = false; holdDone = false; downPos = { x: e.clientX, y: e.clientY };
    const b = baseAtRegion(p);
    const now = performance.now();

    // double-tap own base = upgrade
    if (b && b.owner === PLAYER && lastTap.b === b && now - lastTap.time < DOUBLE_TAP) {
      if (lastTap.route && !routes.some((r) => r.from === b.id)) routes.push(lastTap.route); // undo the 1st tap's cancel
      lastTap.b = null; lastTap.route = null;
      tapSel = false; sel = [];
      tryUpgrade(b);
      return;
    }
    if (tapSel && sel.length) {
      // second tap: aim at b (release = send once, hold = auto)
      tapSel = false;
      if (!b || (sel.length === 1 && sel[0] === b)) { sel = []; return; }
      dragging = true; moved = true; hover = b;
      return;
    }
    sel = [];
    if (b && b.owner === PLAYER) { sel = [b]; dragging = true; return; }
    explainAt(p, b); // tapping someone else's building or a mountain says what it is
  });

  function explainAt(p, b) {
    if (b) { if (b.kind !== 'normal' && vis[b.id]) toast(KINDS[b.kind].tip, 2600); return; }
    if (p.x < 0 || p.y < 0 || p.x > W || p.y > H) return;
    let best = null, bd = Infinity;
    for (const s of sites) { const d = (s.x - p.x) ** 2 + (s.y - p.y) ** 2; if (d < bd) { bd = d; best = s; } }
    if (best && best.mount) toast('⛰️ 山：過唔到，兵要行其他路', 2000);
  }

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== activePointer || !dragging) return;
    pointer = toWorld(e);
    if (!moved && Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 10) moved = true;
    if (!moved) return;
    const near = baseNear(pointer, 1.15);
    if (near && near.owner === PLAYER && !sel.includes(near) && near !== hold.t) { sel.push(near); sfx('tick'); }
    hover = baseAtRegion(pointer);
  });

  function pointerEnd(e) {
    if (e.pointerId !== activePointer) return;
    activePointer = null;
    if (!dragging) return;
    dragging = false;
    if (holdDone) { holdDone = false; return; } // auto route already made while holding
    if (!moved) {
      // tap on own base: cancel its auto route, or select it for tap-to-send
      const b = sel[0];
      if (!b) return;
      lastTap.b = b; lastTap.time = performance.now(); lastTap.route = null;
      const ri = routes.findIndex((r) => r.from === b.id);
      if (ri >= 0) { lastTap.route = routes.splice(ri, 1)[0]; sel = []; sfx('tick'); toast('已取消自動送兵'); return; }
      tapSel = true; hover = null;
      if (b.kind !== 'normal') toast(KINDS[b.kind].tip, 2600);
      return;
    }
    const t = e.type === 'pointercancel' ? null : baseAtRegion(toWorld(e));
    if (t && !(sel.length === 1 && sel[0] === t)) playerCommand(sel, t, false);
    sel = []; hover = null; hold.t = null; hold.time = 0;
  }
  canvas.addEventListener('pointerup', pointerEnd);
  canvas.addEventListener('pointercancel', pointerEnd);
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('gesturestart', (e) => e.preventDefault());

  // holding the finger on a target fills a ring; full ring = auto route
  function updateHold(realDt) {
    selP = sel.length ? sel.map((s) => pathsFrom(s, PLAYER)) : null;
    const t = state === 'play' && dragging && moved ? hover : null;
    if (!t || !selCanReach(t)) { hold.t = null; hold.time = 0; return; }
    if (hold.t !== t) { hold.t = t; hold.time = 0; }
    hold.time += realDt;
    if (hold.time >= HOLD_TIME) {
      playerCommand(sel, t, true);
      holdDone = true;
      dragging = false;
      sel = []; selP = null; hover = null; hold.t = null; hold.time = 0;
    }
  }

  // ---------------------------------------------------------------- rendering
  function updateVisibility() {
    const fog = cfg.fog && !demo && state !== 'over';
    if (!fog) { vis.fill(1); return false; }
    vis.fill(0);
    for (const b of bases) {
      if (b.owner !== PLAYER) continue;
      vis[b.id] = 1;
      for (const v of b.adj) vis[v] = 1;
    }
    return true;
  }

  function render() {
    const cw = window.innerWidth, ch = window.innerHeight;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, cw, ch);
    const fogOn = updateVisibility();

    const s = view.scale;
    ctx.setTransform(DPR * s, 0, 0, DPR * s, DPR * view.ox, DPR * view.oy);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // rivers / lakes
    ctx.fillStyle = ctx.strokeStyle = '#12304f';
    for (const w of water) {
      ctx.beginPath();
      if (w.kind === 'lake') { ctx.ellipse(w.x, w.y, w.rx, w.ry, 0, 0, TAU); ctx.fill(); continue; }
      w.pts.forEach((p, k) => (k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.lineWidth = w.width;
      ctx.stroke();
    }

    // land glow
    ctx.save();
    ctx.shadowColor = 'rgba(80,130,255,.18)';
    ctx.shadowBlur = 28 * s * DPR;
    ctx.fillStyle = '#1a2436';
    for (const b of bases) ctx.fill(b.path);
    for (const m of mountains) ctx.fill(m.path);
    ctx.restore();

    // territory cells
    for (const b of bases) {
      ctx.fillStyle = vis[b.id] ? OWNERS[b.owner].cell : '#161e2e';
      ctx.fill(b.path);
      if (b.flash > 0 && vis[b.id]) {
        ctx.globalAlpha = clamp(b.flash * 1.6, 0, 0.7);
        ctx.fillStyle = '#fff';
        ctx.fill(b.path);
        ctx.globalAlpha = 1;
      }
    }
    ctx.fillStyle = '#3a332d';
    for (const m of mountains) ctx.fill(m.path);
    ctx.strokeStyle = BG;
    ctx.lineWidth = 5;
    for (const b of bases) ctx.stroke(b.path);
    for (const m of mountains) ctx.stroke(m.path);
    for (const m of mountains) drawMountain(m);

    // roads between neighbouring territories
    ctx.strokeStyle = 'rgba(255,255,255,.10)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const [a, b] of roads) { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
    ctx.stroke();

    // tower ranges
    ctx.setLineDash([4, 7]);
    ctx.lineWidth = 1.5;
    for (const b of bases) {
      if (b.kind !== 'tower' || !vis[b.id]) continue;
      ctx.beginPath();
      ctx.arc(b.x, b.y, TOWER_RANGE, 0, TAU);
      ctx.strokeStyle = b.owner === NEUTRAL ? 'rgba(253,230,138,.35)' : OWNERS[b.owner].base + '66';
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // auto routes
    for (const r of routes) {
      const a = bases[r.from], t = bases[r.to];
      const path = pathTo(pathsFrom(a, r.owner), t.id);
      ctx.setLineDash([10, 8]);
      ctx.lineDashOffset = -realTime * 40;
      ctx.lineWidth = 3;
      ctx.strokeStyle = path ? 'rgba(191,219,254,.85)' : 'rgba(248,113,113,.7)';
      ctx.beginPath();
      if (path) path.forEach((id, k) => (k ? ctx.lineTo(bases[id].x, bases[id].y) : ctx.moveTo(bases[id].x, bases[id].y)));
      else { ctx.moveTo(a.x, a.y); ctx.lineTo(t.x, t.y); }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // selection: rings on targets you can reach, preview arrows
    if (state === 'play' && sel.length) {
      ctx.strokeStyle = 'rgba(255,255,255,.45)';
      ctx.lineWidth = 2;
      for (const b of bases) {
        if (b.owner === PLAYER || !selCanReach(b)) continue;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r + 6, 0, TAU);
        ctx.stroke();
      }
      if (dragging && moved) {
        const target = hover && !(sel.length === 1 && hover === sel[0]) ? hover : null;
        const ok = target && selCanReach(target);
        ctx.lineWidth = 5;
        if (ok) {
          ctx.strokeStyle = ctx.fillStyle = 'rgba(255,255,255,.85)';
          sel.forEach((b, i) => {
            if (b === target) return;
            const path = pathTo(selP[i], target.id);
            if (path) drawPathArrow(path);
          });
          ctx.beginPath();
          ctx.arc(target.x, target.y, target.r + 9, 0, TAU);
          ctx.strokeStyle = target.owner === PLAYER ? '#93c5fd' : '#fff';
          ctx.lineWidth = 3;
          ctx.stroke();
        } else {
          const bad = !!target;
          ctx.strokeStyle = ctx.fillStyle = bad ? 'rgba(248,113,113,.8)' : 'rgba(255,255,255,.6)';
          if (bad) ctx.setLineDash([8, 8]);
          const tp = target || pointer;
          for (const b of sel) if (b !== target) drawArrow(b, tp, b.r + 4, target ? target.r + 6 : 0);
          ctx.setLineDash([]);
          if (bad) {
            ctx.beginPath();
            ctx.arc(target.x, target.y, target.r + 9, 0, TAU);
            ctx.lineWidth = 3;
            ctx.stroke();
          }
        }
      }
      ctx.setLineDash([7, 6]);
      ctx.lineDashOffset = -realTime * 30;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2.5;
      for (const b of sel) {
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r + 7 + (b.lvl - 1) * 2, 0, TAU);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // units (hidden inside the fog)
    for (let o = 1; o < OWNERS.length; o++) {
      ctx.beginPath();
      let any = false;
      for (const u of units) {
        if (u.owner !== o) continue;
        if (fogOn && !vis[u.path[u.i]] && !vis[u.path[u.i + 1]]) continue;
        ctx.moveTo(u.x + UNIT_R, u.y);
        ctx.arc(u.x, u.y, UNIT_R, 0, TAU);
        any = true;
      }
      if (!any) continue;
      ctx.fillStyle = OWNERS[o].base;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.55)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // bases
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const b of bases) drawBase(b);

    // auto-route badge on the sending base
    for (const r of routes) {
      const b = bases[r.from];
      const rr = b.r + (b.lvl - 1) * 2;
      const bx = b.x + rr * 0.78, by = b.y - rr * 0.78;
      ctx.beginPath();
      ctx.arc(bx, by, 8, 0, TAU);
      ctx.fillStyle = '#1d4ed8';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = '800 11px system-ui,-apple-system,sans-serif';
      ctx.fillText('⟳', bx, by + 1);
    }

    // upgrade hint above a tap-selected base
    if (state === 'play' && tapSel && sel.length === 1) {
      const b = sel[0];
      const txt = b.lvl >= 3 ? 'Lv3 最高級' : `雙擊升級 ⬆${UPGRADE_COST[b.lvl - 1]}`;
      ctx.font = '800 12px system-ui,-apple-system,sans-serif';
      const w = ctx.measureText(txt).width + 14, y = b.y - b.r - 24;
      ctx.fillStyle = 'rgba(15,23,42,.9)';
      roundRect(b.x - w / 2, y - 10, w, 20, 10);
      ctx.fill();
      ctx.fillStyle = b.lvl < 3 && b.troops >= UPGRADE_COST[b.lvl - 1] ? '#fcd34d' : '#94a3b8';
      ctx.fillText(txt, b.x, y + 1);
    }

    // hold-to-auto progress ring
    if (hold.t && hold.time > 0.15) {
      const t = hold.t, k = Math.min(1, hold.time / HOLD_TIME);
      ctx.beginPath();
      ctx.arc(t.x, t.y, t.r + 15, 0, TAU);
      ctx.strokeStyle = 'rgba(0,0,0,.35)';
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(t.x, t.y, t.r + 15, -Math.PI / 2, -Math.PI / 2 + k * TAU);
      ctx.strokeStyle = '#60a5fa';
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = '800 13px system-ui,-apple-system,sans-serif';
      ctx.fillText('自動', t.x, t.y - t.r - 28);
    }

    // fx
    for (const f of fx) {
      const k = f.t / f.life;
      if (f.kind === 'ring') {
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r + k * 30, 0, TAU);
        ctx.strokeStyle = f.color;
        ctx.globalAlpha = 1 - k;
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else if (f.kind === 'shot') {
        ctx.beginPath();
        ctx.moveTo(f.x, f.y);
        ctx.lineTo(f.x2, f.y2);
        ctx.strokeStyle = `rgba(253,230,138,${1 - k})`;
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(f.x, f.y, 2 + k * 6, 0, TAU);
        ctx.fillStyle = `rgba(255,255,255,${0.7 * (1 - k)})`;
        ctx.fill();
      }
    }
  }

  function drawBase(b) {
    const seen = vis[b.id];
    const c = OWNERS[b.owner];
    const rr = b.r + (b.lvl - 1) * 2;
    let x = b.x, y = b.y;
    if (b.hit > 0 && seen) { x += (Math.random() - 0.5) * 3; y += (Math.random() - 0.5) * 3; }
    ctx.beginPath();
    ctx.arc(x, y + 3, rr, 0, TAU);
    ctx.fillStyle = 'rgba(0,0,0,.35)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, rr, 0, TAU);
    ctx.fillStyle = seen ? c.base : '#334155';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = !seen ? 'rgba(255,255,255,.25)' : b.troops >= capOf(b) ? '#fbbf24' : 'rgba(255,255,255,.9)';
    ctx.stroke();
    if (!seen) {
      ctx.fillStyle = 'rgba(255,255,255,.55)';
      ctx.font = `800 ${Math.round(b.r * 0.85)}px system-ui,-apple-system,sans-serif`;
      ctx.fillText('?', x, y + 1);
      return;
    }
    if (b.owner !== NEUTRAL && b.troops < capOf(b) && b.grow > 0) {
      ctx.beginPath();
      ctx.arc(x, y, rr - 4, -Math.PI / 2, -Math.PI / 2 + b.grow * TAU);
      ctx.strokeStyle = 'rgba(255,255,255,.35)';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
    if (b.size >= 1.15) { // big base: grows faster
      ctx.beginPath();
      ctx.arc(x, y, rr + 4, 0, TAU);
      ctx.strokeStyle = 'rgba(255,255,255,.35)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    const up = b.lvl > 1 ? 3 : 0;
    ctx.fillStyle = '#fff';
    ctx.font = `800 ${Math.round(b.r * 0.85)}px system-ui,-apple-system,sans-serif`;
    ctx.fillText(String(b.troops), x, y + 1 - up);
    if (b.lvl > 1) { // level pips
      ctx.fillStyle = '#fde68a';
      for (let i = 0; i < b.lvl; i++) {
        ctx.beginPath();
        ctx.arc(x + (i - (b.lvl - 1) / 2) * 6, y + rr * 0.58, 2.1, 0, TAU);
        ctx.fill();
      }
    }
    if (b.kind !== 'normal') { // building badge
      const bx = x - rr * 0.85, by = y - rr * 0.85;
      ctx.beginPath();
      ctx.arc(bx, by, 12, 0, TAU);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fde68a';
      ctx.stroke();
      ctx.font = '15px system-ui,-apple-system,"Apple Color Emoji","Segoe UI Emoji",sans-serif';
      ctx.fillText(KINDS[b.kind].icon, bx, by + 1);
    }
    if (bossId && b.owner === bossId) { // crown marks the boss's bases
      ctx.font = '16px system-ui,-apple-system,"Apple Color Emoji","Segoe UI Emoji",sans-serif';
      ctx.fillText('👑', x, y - rr - 9);
    }
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawMountain(m) {
    const h = m.s * 0.2;
    peak(m.x - h * 0.45, m.y + h * 0.55, h * 1.1);
    peak(m.x + h * 0.6, m.y + h * 0.6, h * 0.8);
  }
  function peak(x, baseY, h) {
    ctx.beginPath();
    ctx.moveTo(x - h * 0.8, baseY);
    ctx.lineTo(x, baseY - h * 1.25);
    ctx.lineTo(x + h * 0.8, baseY);
    ctx.closePath();
    ctx.fillStyle = '#6b6158';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x - h * 0.27, baseY - h * 0.83);
    ctx.lineTo(x, baseY - h * 1.25);
    ctx.lineTo(x + h * 0.27, baseY - h * 0.83);
    ctx.closePath();
    ctx.fillStyle = '#e7e5e4';
    ctx.fill();
  }

  function drawPathArrow(path) {
    const pts = path.map((id) => bases[id]);
    const a = pts[0], b = pts[1], last = pts[pts.length - 1], pen = pts[pts.length - 2];
    const L0 = dist(a, b), L1 = dist(pen, last);
    if (L1 < last.r + 20) return;
    const ex = last.x - ((last.x - pen.x) / L1) * (last.r + 6), ey = last.y - ((last.y - pen.y) / L1) * (last.r + 6);
    const ll = Math.hypot(ex - pen.x, ey - pen.y) || 1;
    const ux = (ex - pen.x) / ll, uy = (ey - pen.y) / ll;
    ctx.beginPath();
    ctx.moveTo(a.x + ((b.x - a.x) / L0) * (a.r + 4), a.y + ((b.y - a.y) / L0) * (a.r + 4));
    for (let i = 1; i < pts.length - 1; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.lineTo(ex - ux * 10, ey - uy * 10);
    ctx.stroke();
    arrowHead(ex, ey, ux, uy);
  }
  function drawArrow(a, b, startOff, endOff) {
    const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
    if (L < startOff + endOff + 8) return;
    const ux = dx / L, uy = dy / L;
    const ex = b.x - ux * endOff, ey = b.y - uy * endOff;
    ctx.beginPath();
    ctx.moveTo(a.x + ux * startOff, a.y + uy * startOff);
    ctx.lineTo(ex - ux * 10, ey - uy * 10);
    ctx.stroke();
    arrowHead(ex, ey, ux, uy);
  }
  function arrowHead(ex, ey, ux, uy) {
    ctx.beginPath();
    ctx.moveTo(ex, ey);
    ctx.lineTo(ex - ux * 16 - uy * 10, ey - uy * 16 + ux * 10);
    ctx.lineTo(ex - ux * 16 + uy * 10, ey - uy * 16 - ux * 10);
    ctx.closePath();
    ctx.fill();
  }

  // ---------------------------------------------------------------- HUD power bar
  let powerOwners = [];
  function buildPowerBar() {
    const bar = $('powerBar');
    bar.innerHTML = '';
    const owners = [...new Set(bases.map((b) => b.owner).filter((o) => o))].sort((a, b) => a - b);
    powerOwners = owners.map((o) => {
      const d = document.createElement('div');
      d.style.background = OWNERS[o].base;
      bar.appendChild(d);
      return { o, el: d };
    });
  }
  let powerT = 0;
  function updatePowerBar(dt) {
    powerT -= dt;
    if (powerT > 0 || state === 'menu') return;
    powerT = 0.25;
    const tot = new Array(OWNERS.length).fill(0);
    for (const b of bases) if (b.owner) tot[b.owner] += b.troops + 3;
    for (const u of units) tot[u.owner]++;
    for (const p of powerOwners) p.el.style.flexGrow = String(tot[p.o]);
  }

  // ---------------------------------------------------------------- audio / haptics
  let actx = null;
  function unlockAudio() {
    if (muted) return;
    try {
      if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
    } catch (e) { actx = null; }
  }
  function tone(freq, dur, type, vol, slide) {
    if (muted || !actx) return;
    try {
      const t0 = actx.currentTime;
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, t0);
      if (slide) o.frequency.exponentialRampToValueAtTime(slide, t0 + dur);
      g.gain.setValueAtTime(vol, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g).connect(actx.destination);
      o.start(t0);
      o.stop(t0 + dur + 0.02);
    } catch (e) { /* ignore */ }
  }
  function sfx(name) {
    if (demo) return;
    if (name === 'send') tone(420, 0.12, 'triangle', 0.08, 720);
    else if (name === 'tick') tone(900, 0.05, 'sine', 0.05);
    else if (name === 'deny') tone(220, 0.15, 'square', 0.04, 160);
    else if (name === 'route') [440, 660, 880].forEach((f, i) => setTimeout(() => tone(f, 0.12, 'triangle', 0.07), i * 70));
    else if (name === 'upgrade') [523, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.14, 'square', 0.04), i * 60));
    else if (name === 'capture') { tone(520, 0.1, 'square', 0.04, 780); setTimeout(() => tone(780, 0.14, 'square', 0.04, 1040), 80); }
    else if (name === 'lost') tone(300, 0.25, 'sawtooth', 0.05, 140);
    else if (name === 'win') [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.22, 'triangle', 0.08), i * 120));
    else if (name === 'lose') [392, 330, 262].forEach((f, i) => setTimeout(() => tone(f, 0.3, 'triangle', 0.08), i * 160));
  }
  function buzz(p) {
    if (muted) return;
    try {
      const ua = navigator.userActivation;
      if (navigator.vibrate && (!ua || ua.hasBeenActive)) navigator.vibrate(p);
    } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------- screens
  function show(id, on) { $(id).classList.toggle('hidden', !on); }
  function showHint(on) { hintVisible = on; show('hint', on); }
  let toastTimer = 0;
  function toast(msg, ms) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), ms || 2200);
  }

  const starKey = (lv) => diff + ':' + lv;
  const starsOf = (lv) => stars[starKey(lv)] | 0;
  const fmtTime = (secs) => Math.floor(secs / 60) + ':' + String(Math.floor(secs % 60)).padStart(2, '0');
  const starHtml = (n) => [1, 2, 3].map((i) => `<span class="${i <= n ? 'on' : ''}">★</span>`).join('');

  function refreshMenu() {
    $('btnPlay').textContent = unlocked > 1 ? `繼續 第 ${unlocked} 關` : '開始';
    $('btnMute').textContent = muted ? '🔇 聲音：關' : '🔊 聲音：開';
    for (const b of $('diffSeg').children) b.classList.toggle('on', +b.dataset.d === diff);
    $('diffNote').textContent = DIFFS[diff].note;
    const grid = $('lvlGrid');
    const total = Math.max(15, Math.ceil((unlocked + 3) / 5) * 5);
    let html = '';
    for (let lv = 1; lv <= total; lv++) {
      const locked = lv > unlocked;
      html += `<button class="lvl-cell${lv === unlocked ? ' cur' : ''}${locked ? ' locked' : ''}" data-lv="${lv}">`
        + (isFogLevel(lv) ? '<i class="fog">霧</i>' : '')
        + (isBossLevel(lv) ? '<i class="fog boss">魔王</i>' : '')
        + `<b>${locked ? '🔒' : lv}</b><span class="st">${starHtml(locked ? 0 : starsOf(lv))}</span>`
        + `<span class="mt">${mapTypeOf(lv).name}</span></button>`;
    }
    grid.innerHTML = html;
    const cur = grid.querySelector('.cur');
    if (cur) cur.scrollIntoView({ block: 'nearest' });
  }

  function goMenu() {
    show('pauseScr', false);
    show('resultScr', false);
    show('helpScr', false);
    showHint(false);
    hudEl.classList.add('off');
    state = 'menu';
    show('menu', true);
    refreshMenu();
    startLevel(1, true);
  }

  function play(lv) {
    show('menu', false);
    show('pauseScr', false);
    show('resultScr', false);
    speed = 1;
    $('btnSpeed').textContent = '1×';
    startLevel(lv, false);
  }

  function endGame(won) {
    state = 'over';
    clearInput();
    showHint(false);
    const secs = elapsed;
    const par = parTime(bases.length);
    let got = 0;
    if (won) {
      got = secs <= par ? 3 : secs <= par * 1.7 ? 2 : 1;
      if (got > starsOf(level)) { stars[starKey(level)] = got; store.set('stars', stars); }
      unlocked = Math.max(unlocked, level + 1);
      store.set('unlocked', unlocked);
      sfx('win');
    } else sfx('lose');
    setTimeout(() => {
      $('resTitle').textContent = won ? (bossId ? '👑 打低魔王！' : '勝利！') : '失敗…';
      $('resTitle').style.color = won ? '#60a5fa' : '#f87171';
      $('resStars').innerHTML = won ? starHtml(got) : '';
      $('resSub').textContent = won
        ? `第 ${level} 關完成 · 用時 ${fmtTime(secs)} · ${DIFFS[diff].name}`
        : `第 ${level} 關 · 撐咗 ${fmtTime(secs)}`;
      $('resPar').textContent = `★★★ ${fmtTime(par)} 內　★★ ${fmtTime(par * 1.7)} 內`;
      show('btnNext', won);
      $('btnRetry').textContent = won ? '再玩一次' : '再試一次';
      $('btnRetry').className = won ? 'mid' : 'big';
      show('resultScr', true);
    }, 900);
  }

  function pauseGame() {
    if (state !== 'play') return;
    state = 'pause';
    clearInput();
    show('pauseScr', true);
  }

  $('btnPlay').onclick = () => { unlockAudio(); play(unlocked); };
  $('lvlGrid').onclick = (e) => {
    const cell = e.target.closest('.lvl-cell');
    if (!cell || cell.classList.contains('locked')) return;
    unlockAudio();
    play(+cell.dataset.lv);
  };
  $('diffSeg').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    diff = +b.dataset.d;
    store.set('diff', diff);
    refreshMenu();
  };
  function openHelp(section) {
    show('menu', false);
    show('helpScr', true);
    const el = section && $(section);
    const box = document.querySelector('.help');
    box.scrollTop = el ? el.offsetTop - box.offsetTop - 8 : 0;
  }
  $('btnHelp').onclick = () => openHelp();
  $('legend').onclick = () => openHelp('helpBuildings');
  $('btnHelpClose').onclick = () => { store.set('seenHelp', true); show('helpScr', false); show('menu', true); };
  $('btnMute').onclick = () => { muted = !muted; store.set('muted', muted); refreshMenu(); unlockAudio(); };
  $('btnReset').onclick = () => {
    if (!confirm('確定要重設所有關卡進度同星星？')) return;
    unlocked = 1; stars = {};
    store.set('unlocked', 1); store.set('stars', {});
    refreshMenu();
  };
  $('btnPause').onclick = pauseGame;
  $('btnSpeed').onclick = () => { speed = speed === 1 ? 2 : 1; $('btnSpeed').textContent = speed + '×'; };
  $('btnHalf').onclick = () => {
    sendPct = sendPct === 1 ? 0.5 : 1;
    $('btnHalf').textContent = sendPct === 1 ? '100%' : '50%';
    $('btnHalf').classList.toggle('on', sendPct !== 1);
    toast(sendPct === 1 ? '每次出全部兵' : '每次出一半兵', 1200);
  };
  $('btnResume').onclick = () => { show('pauseScr', false); state = 'play'; };
  $('btnRestart').onclick = () => play(level);
  $('btnQuit').onclick = goMenu;
  $('btnNext').onclick = () => play(level + 1);
  $('btnRetry').onclick = () => play(level);
  $('btnHome').onclick = goMenu;

  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });
  window.addEventListener('resize', resize);

  // ---------------------------------------------------------------- main loop
  let last = performance.now();
  function frame(now) {
    const realDt = Math.min(0.05, (now - last) / 1000);
    last = now;
    realTime += realDt;
    if (state === 'play' || state === 'menu' || state === 'over') {
      const step = realDt * (state === 'play' ? speed : 1);
      // sub-step at 2x so units don't tunnel through each other
      if (step > 0.034) { update(step / 2); update(step / 2); } else update(step);
    }
    updateHold(realDt);
    updatePowerBar(realDt);
    render();
    requestAnimationFrame(frame);
  }

  resize();
  goMenu();
  if (!store.get('seenHelp', false)) openHelp(); // first launch: show how to play
  requestAnimationFrame(frame);

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

  // tiny debug handle for testing in the console
  window.__turf = {
    get state() { return state; }, get bases() { return bases; }, get units() { return units; }, get routes() { return routes; },
    get mountains() { return mountains; }, get cfg() { return cfg; }, get elapsed() { return elapsed; },
    view, toScreen: (b) => ({ x: view.ox + b.x * view.scale, y: view.oy + b.y * view.scale }),
  };
})();
