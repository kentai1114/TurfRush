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
  const CAP = 40;             // max troops in any base
  const SHORT = 520;          // world size of the screen's short side
  const UNIT_SPEED = 100;     // world units / second
  const UNIT_R = 4.3;
  const HIT_D = 8;            // enemy units closer than this annihilate
  const EMIT_INTERVAL = 0.075;
  const EMIT_WAVE = 3;
  const LANE = 6.5;
  const GROWTH = 0.95;        // troops / second for a size-1 base
  const MIN_EDGE = 10;        // shared border length that counts as "adjacent"

  // ---------------------------------------------------------------- storage
  const store = {
    get(k, d) { try { const v = localStorage.getItem('turf.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('turf.' + k, JSON.stringify(v)); } catch (e) { /* ignore */ } },
  };
  let unlocked = Math.max(1, store.get('unlocked', 1) | 0);
  let menuLevel = Math.min(Math.max(1, store.get('level', unlocked) | 0), unlocked);
  let muted = !!store.get('muted', false);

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
  // Two cells are neighbours when they share a border edge of real length.
  function cellAdjacency(pts, cells) {
    const adj = pts.map(() => []);
    for (let i = 0; i < pts.length; i++) {
      const poly = cells[i], s = pts[i];
      if (poly.length < 3) continue;
      for (let j = i + 1; j < pts.length; j++) {
        if (cells[j].length < 3) continue;
        const o = pts[j];
        const a = o.x - s.x, b = o.y - s.y, c = (o.x * o.x + o.y * o.y - s.x * s.x - s.y * s.y) / 2;
        const nrm = Math.hypot(a, b);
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
  function levelConfig(lv) {
    const ais = lv <= 2 ? 1 : lv <= 5 ? 2 : lv <= 9 ? 3 : 4;
    return {
      ais,
      bases: Math.min(8 + Math.round(lv * 1.25) + ais, 32),
      mountains: lv <= 1 ? 0 : Math.min(1 + Math.floor(lv / 2), 6),
      playerStart: 15,
      aiStart: Math.round(14 + Math.min(lv, 25) * 0.5),
      neutralMin: 3 + Math.min(lv, 20) * 0.25,
      neutralMax: 9 + Math.min(lv, 30) * 0.6,
      think: Math.max(0.8, 3.1 - lv * 0.13),
      margin: Math.max(1.05, 1.5 - lv * 0.03),
      keep: lv < 4 ? 4 : lv < 10 ? 2 : 1,
      playerBias: 1 + Math.min(lv, 25) * 0.035,
      defend: Math.min(0.95, 0.3 + lv * 0.06),
      attacks: lv >= 7 ? 2 : 1,
      consolidate: lv >= 3,
    };
  }

  // ---------------------------------------------------------------- state
  let W = SHORT, H = SHORT * 1.6;
  let sites = [], bases = [], mountains = [], roads = [];
  let units = [], orders = [], routes = [], fx = [], ais = [];
  let inflightOwn = [];
  let cfg = levelConfig(1);
  let state = 'menu';            // menu | play | pause | over
  let demo = true;
  let level = 1, speed = 1, elapsed = 0;
  let autoMode = false;
  let DPR = 1;
  const view = { scale: 1, ox: 0, oy: 0 };

  // input
  let sel = [], dragging = false, tapSel = false, moved = false, activePointer = null;
  let pointer = null, hover = null, downPos = null;
  let hintVisible = false;

  // ---------------------------------------------------------------- map generation
  function availArea() {
    const cw = window.innerWidth, ch = window.innerHeight;
    const top = hudEl.getBoundingClientRect().bottom + 6;
    return { x: 10, y: top, w: cw - 20, h: Math.max(120, ch - top - 14) };
  }

  function genMap(seed, nLand, nMount, aspect) {
    const R = mulberry32(seed);
    if (aspect >= 1) { W = SHORT; H = Math.round(SHORT * clamp(aspect, 1, 2)); }
    else { H = SHORT; W = Math.round(SHORT * clamp(1 / aspect, 1, 2)); }

    const want = nLand + nMount;
    const nTotal = Math.round(want * 1.75) + 6;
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
    const cells = voronoi(pts, W, H);
    const adj = cellAdjacency(pts, cells);

    // blobby continent score
    const ph = [R() * TAU, R() * TAU, R() * TAU];
    for (const p of pts) {
      const dx = (p.x - W / 2) / (W / 2), dy = (p.y - H / 2) / (H / 2);
      const ang = Math.atan2(dy, dx);
      const wob = 0.18 * Math.sin(ang * 2 + ph[0]) + 0.12 * Math.sin(ang * 3 + ph[1]) + 0.08 * Math.sin(ang * 5 + ph[2]);
      p.score = 1 - Math.hypot(dx, dy) + wob + R() * 0.22;
    }
    // grow one connected landmass from the best cell
    const n = pts.length;
    const isLand = new Uint8Array(n), isMount = new Uint8Array(n);
    let start = -1;
    for (let i = 0; i < n; i++) if (cells[i].length >= 3 && (start < 0 || pts[i].score > pts[start].score)) start = i;
    isLand[start] = 1;
    for (let count = 1; count < want; count++) {
      let best = -1;
      for (let i = 0; i < n; i++) {
        if (isLand[i] || cells[i].length < 3 || !adj[i].some((j) => isLand[j])) continue;
        if (best < 0 || pts[i].score > pts[best].score) best = i;
      }
      if (best < 0) break;
      isLand[best] = 1;
    }
    // sprinkle impassable mountains, never splitting the land in two
    const connected = () => {
      let s = -1, total = 0;
      for (let i = 0; i < n; i++) if (isLand[i] && !isMount[i]) { total++; if (s < 0) s = i; }
      const seen = new Uint8Array(n), q = [s];
      seen[s] = 1;
      let c = 0;
      while (q.length) {
        const u = q.pop(); c++;
        for (const v of adj[u]) if (!seen[v] && isLand[v] && !isMount[v]) { seen[v] = 1; q.push(v); }
      }
      return c === total;
    };
    const cand = [];
    for (let i = 0; i < n; i++) if (isLand[i] && adj[i].filter((j) => isLand[j]).length >= 4) cand.push(i);
    for (let i = cand.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [cand[i], cand[j]] = [cand[j], cand[i]]; }
    let mCount = 0;
    for (const i of cand) {
      if (mCount >= nMount) break;
      if (adj[i].some((j) => isMount[j])) continue; // keep mountains apart
      isMount[i] = 1;
      if (connected()) mCount++; else isMount[i] = 0;
    }

    sites = pts;
    bases = []; mountains = []; roads = [];
    let areaSum = 0;
    pts.forEach((p, i) => {
      p.base = -1;
      if (!isLand[i]) return;
      const poly = cells[i];
      const area = polyArea(poly);
      if (isMount[i]) {
        const c = polyCentroid(poly) || p;
        mountains.push({ path: polyPath(poly), x: c.x, y: c.y, s: Math.sqrt(area) * 0.2 });
        return;
      }
      areaSum += area;
      p.base = bases.length;
      bases.push({ id: bases.length, site: i, x: p.x, y: p.y, area, path: polyPath(poly), owner: NEUTRAL, troops: 0, grow: 0, flash: 0, hit: 0, adj: [] });
    });
    const avg = areaSum / bases.length;
    for (const b of bases) {
      b.size = clamp(Math.sqrt(b.area / avg), 0.8, 1.3);
      b.r = 19 + (b.size - 0.8) * 16;
      for (const j of adj[b.site]) {
        const o = pts[j].base;
        if (o < 0) continue;
        b.adj.push([o, dist(b, bases[o])]);
        if (o > b.id) roads.push([b, bases[o]]);
      }
    }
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
      b.troops = Math.min(CAP, Math.round((cfg.neutralMin + R() * (cfg.neutralMax - cfg.neutralMin)) * (0.7 + b.size * 0.3)));
    }
    chosen.forEach((b, i) => {
      b.owner = i + 1;
      b.troops = i === 0 ? cfg.playerStart : cfg.aiStart;
    });
  }

  // ---------------------------------------------------------------- pathfinding
  // Shortest paths from src that only pass THROUGH bases owned by `owner`.
  // Any base next to that territory can be the final target.
  function pathsFrom(src, owner) {
    const n = bases.length;
    const d = new Float64Array(n).fill(Infinity), prev = new Int16Array(n).fill(-1), done = new Uint8Array(n);
    d[src.id] = 0;
    for (;;) {
      let u = -1, best = Infinity;
      for (let i = 0; i < n; i++) if (!done[i] && d[i] < best) { best = d[i]; u = i; }
      if (u < 0) break;
      done[u] = 1;
      if (u !== src.id && bases[u].owner !== owner) continue; // can't pass through
      for (const [v, w] of bases[u].adj) {
        const nd = d[u] + w;
        if (nd < d[v]) { d[v] = nd; prev[v] = u; }
      }
    }
    return { d, prev };
  }
  function pathTo(P, target) {
    if (!(P.d[target.id] < Infinity) || P.d[target.id] === 0) return null;
    const path = [];
    for (let v = target.id; v !== -1; v = P.prev[v]) path.push(v);
    return path.reverse();
  }

  // ---------------------------------------------------------------- game setup
  function startLevel(lv, isDemo) {
    demo = !!isDemo;
    level = lv;
    cfg = levelConfig(demo ? 6 : lv);
    const nAI = demo ? 3 : cfg.ais;
    const a = availArea();
    const seed = demo ? (Math.random() * 1e9) | 0 : lv * 7919 + 1013;
    const R = genMap(seed, cfg.bases, cfg.mountains, a.h / a.w);
    assignStarts(R, nAI);
    units = []; orders = []; routes = []; fx = [];
    sel = []; dragging = false; tapSel = false; hover = null; activePointer = null;
    elapsed = 0;
    ais = [];
    for (let id = demo ? 1 : 2; id <= nAI + 1; id++) ais.push({ id, t: 1.2 + Math.random() * 1.5 });
    computeView();
    buildPowerBar();
    if (!demo) {
      $('lvlLabel').textContent = '第 ' + lv + ' 關';
      hudEl.classList.remove('off');
      showHint(lv <= 2);
      state = 'play';
    }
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

  // ---------------------------------------------------------------- simulation
  function issueOrder(from, to, count, owner) {
    if (count <= 0 || from === to) return;
    orders.push({ from: from.id, to: to.id, owner, remaining: count, timer: 0 });
  }

  function legEnd(u) {
    return u.i === u.path.length - 2 ? Math.max(0.5, 1 - (bases[u.path[u.i + 1]].r * 0.5) / u.len) : 1;
  }
  function placeUnit(u) {
    const a = bases[u.path[u.i]], b = bases[u.path[u.i + 1]];
    const ux = (b.x - a.x) / u.len, uy = (b.y - a.y) / u.len;
    const f = Math.min(1, Math.sin(Math.PI * Math.min(u.t, 1)) * 2.5) * u.off; // lanes meet at bases
    u.x = a.x + ux * u.len * u.t - uy * f;
    u.y = a.y + uy * u.len * u.t + ux * f;
  }
  function spawnUnit(path, owner, off) {
    const a = bases[path[0]], b = bases[path[1]];
    const len = dist(a, b) || 1;
    const u = { path, i: 0, len, t: Math.min(0.45, (a.r * 0.9) / len), off, owner, to: path[path.length - 1], x: a.x, y: a.y, dead: false };
    placeUnit(u);
    units.push(u);
  }
  // Emit one wave from src toward tgt. Returns units sent, or -1 if no legal path.
  function emitWave(src, tgt, owner, max) {
    const path = pathTo(pathsFrom(src, owner), tgt);
    if (!path) return -1;
    const n = Math.min(EMIT_WAVE, max, src.troops);
    for (let k = 0; k < n; k++) spawnUnit(path, owner, (k - (n - 1) / 2) * LANE);
    src.troops -= n;
    return n;
  }

  function arrive(u, b) {
    if (b.owner === u.owner) { b.troops = Math.min(CAP, b.troops + 1); return; }
    b.troops--;
    b.hit = 0.12;
    if (b.troops < 0) {
      const prev = b.owner;
      b.owner = u.owner;
      b.troops = 1;
      b.grow = 0;
      b.flash = 0.45;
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
            if (v.dead || v.owner === u.owner) continue;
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

  function update(dt) {
    elapsed += dt;
    // growth (stops at CAP)
    for (const b of bases) {
      if (b.flash > 0) b.flash -= dt;
      if (b.hit > 0) b.hit -= dt;
      if (b.owner === NEUTRAL) continue;
      if (b.troops < CAP) {
        b.grow += dt * GROWTH * b.size;
        if (b.grow >= 1) { const k = Math.floor(b.grow); b.troops = Math.min(CAP, b.troops + k); b.grow -= k; }
      } else b.grow = 0;
    }
    // friendly units already heading to each base (so routes don't overfill)
    inflightOwn = new Array(bases.length).fill(0);
    for (const u of units) if (bases[u.to].owner === u.owner) inflightOwn[u.to]++;

    // one-shot orders -> streams of units
    for (let i = orders.length - 1; i >= 0; i--) {
      const o = orders[i], b = bases[o.from];
      if (b.owner !== o.owner) { orders.splice(i, 1); continue; }
      o.timer -= dt;
      while (o.timer <= 0 && o.remaining > 0 && b.troops > 0) {
        const k = emitWave(b, bases[o.to], o.owner, o.remaining);
        if (k < 0) { o.remaining = 0; break; }
        o.remaining -= k; o.timer += EMIT_INTERVAL;
      }
      if (o.remaining <= 0 || b.troops <= 0) orders.splice(i, 1);
    }
    // auto routes: keep sending whatever the base has
    for (let i = routes.length - 1; i >= 0; i--) {
      const r = routes[i], b = bases[r.from], t = bases[r.to];
      if (b.owner !== r.owner) { routes.splice(i, 1); continue; }
      r.timer -= dt;
      if (r.timer > 0 || b.troops <= 0) continue;
      const room = t.owner === r.owner ? CAP - t.troops - inflightOwn[t.id] : Infinity;
      if (room <= 0) { r.timer = 0.2; continue; }
      const k = emitWave(b, t, r.owner, room);
      r.ok = k >= 0;
      if (k > 0) inflightOwn[t.id] += t.owner === r.owner ? k : 0;
      r.timer = r.ok ? EMIT_INTERVAL : 0.3;
    }
    // move units along their road
    for (const u of units) {
      u.t += (UNIT_SPEED * dt) / u.len;
      if (u.t >= legEnd(u)) {
        const b = bases[u.path[u.i + 1]];
        // final stop, or a waypoint that is no longer ours -> fight it there
        if (u.i === u.path.length - 2 || b.owner !== u.owner) { u.dead = true; arrive(u, b); continue; }
        const over = (u.t - 1) * u.len;
        u.i++;
        u.len = dist(b, bases[u.path[u.i + 1]]) || 1;
        u.t = Math.max(0, over) / u.len;
      }
      placeUnit(u);
    }
    collide();
    units = units.filter((u) => !u.dead);
    // fx
    for (const f of fx) f.t += dt;
    fx = fx.filter((f) => f.t < f.life);
    // AI
    for (const ai of ais) {
      ai.t -= dt;
      if (ai.t <= 0) {
        ai.t = cfg.think * (0.7 + Math.random() * 0.6);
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
    else if (![...alive].some((o) => o >= 2)) endGame(true);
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
    const isFront = (b) => b.adj.some(([v]) => bases[v].owner !== id);

    // 1. defend threatened bases
    if (Math.random() < cfg.defend) {
      for (const m of mine) {
        let enemy = 0;
        for (let k = 1; k < OWNERS.length; k++) if (k !== id) enemy += inc[m.id][k];
        if (!enemy) continue;
        const have = m.troops + inc[m.id][id];
        if (enemy < have) continue;
        let need = Math.min(enemy - have + 3, CAP - have);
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

    // 2. attack / expand into neighbouring territory
    const frontier = new Set();
    for (const m of mine) for (const [v] of m.adj) if (bases[v].owner !== id) frontier.add(v);
    for (let attack = 0; attack < cfg.attacks; attack++) {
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
        if (t.owner !== NEUTRAL) def = Math.min(CAP, def + (d0 / UNIT_SPEED) * t.size * GROWTH) + inc[t.id][t.owner];
        let others = 0;
        for (let k = 1; k < OWNERS.length; k++) if (k !== id && k !== t.owner) others += inc[t.id][k];
        def -= others * 0.5 + inc[t.id][id];
        const need = Math.ceil(def * cfg.margin + 2);
        if (need <= 0) continue;
        let sum = 0;
        const used = [];
        for (const s of srcs) {
          const take = Math.min(avail(s), need - sum);
          used.push([s, take]); sum += take;
          if (sum >= need) break;
        }
        if (sum < need) continue;
        const w = t.owner === NEUTRAL ? 1 : t.owner === PLAYER && !demo ? cfg.playerBias : 0.9;
        const avgD = used.reduce((acc, [s]) => acc + P(s).d[tid], 0) / used.length;
        const score = (w * (0.6 + t.size * 0.4)) / (need + avgD * 0.06);
        if (!best || score > best.score) best = { score, t, used };
      }
      if (!best) break;
      for (const [s, n] of best.used) send(s, best.t, n);
      frontier.delete(best.t.id);
    }

    // 3. push surplus from safe back-line bases to the front
    if (!cfg.consolidate) return;
    for (const m of mine) {
      if (busy.has(m.id) || m.troops < CAP * 0.7 || isFront(m)) continue;
      let best = null, bd = Infinity;
      for (const f of mine) {
        if (f === m || !isFront(f)) continue;
        if (CAP - f.troops - inc[f.id][id] < 6) continue;
        const d = P(m).d[f.id];
        if (d < bd) { bd = d; best = f; }
      }
      if (best) send(m, best, Math.min(avail(m), CAP - best.troops - inc[best.id][id]));
    }
  }

  // ---------------------------------------------------------------- player commands
  function canReach(src, target) {
    return pathTo(pathsFrom(src, PLAYER), target) !== null;
  }
  function deny(target) {
    fx.push({ kind: 'deny', x: target.x, y: target.y, r: target.r, t: 0, life: 0.5 });
    sfx('deny');
    toast('只可以攻打同你地盤相連嘅格');
  }

  function command(sources, target) {
    const ok = sources.filter((s) => s !== target && s.owner === PLAYER && canReach(s, target));
    if (!ok.length) { if (sources.some((s) => s !== target)) deny(target); return; }
    for (const s of ok) {
      orders = orders.filter((o) => !(o.from === s.id && o.owner === PLAYER));
      routes = routes.filter((r) => r.from !== s.id);
      if (autoMode) {
        routes.push({ from: s.id, to: target.id, owner: PLAYER, timer: 0, ok: true });
      } else {
        let n = s.troops;
        if (target.owner === PLAYER) n = Math.min(n, Math.max(0, CAP - target.troops - inflightOwn[target.id]));
        issueOrder(s, target, n, PLAYER);
      }
    }
    sfx('send');
    buzz(8);
    if (hintVisible) showHint(false);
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

  canvas.addEventListener('pointerdown', (e) => {
    if (state !== 'play' || activePointer !== null) return;
    unlockAudio();
    activePointer = e.pointerId;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    const p = toWorld(e);
    pointer = p; moved = false; downPos = { x: e.clientX, y: e.clientY };
    const b = baseAtRegion(p);

    if (tapSel && sel.length) {
      // second tap of tap-mode
      tapSel = false;
      if (b && !(sel.length === 1 && sel[0] === b)) command(sel, b);
      sel = [];
      dragging = false;
      return;
    }
    sel = [];
    if (b && b.owner === PLAYER) { sel = [b]; dragging = true; }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== activePointer || !dragging) return;
    pointer = toWorld(e);
    if (!moved && Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 10) moved = true;
    if (!moved) return;
    const near = baseNear(pointer, 1.15);
    if (near && near.owner === PLAYER && !sel.includes(near)) { sel.push(near); sfx('tick'); }
    hover = baseAtRegion(pointer);
  });

  function pointerEnd(e) {
    if (e.pointerId !== activePointer) return;
    activePointer = null;
    if (!dragging) return;
    dragging = false;
    if (!moved) {
      // tap on own base: cancel its auto route, or start tap-to-target
      const b = sel[0];
      const ri = routes.findIndex((r) => r.from === b.id);
      if (ri >= 0) {
        routes.splice(ri, 1);
        sel = [];
        sfx('tick');
        toast('已取消自動送兵');
      } else tapSel = true;
      hover = null;
      return;
    }
    const t = e.type === 'pointercancel' ? null : baseAtRegion(toWorld(e));
    if (t) command(sel, t);
    sel = []; hover = null;
  }
  canvas.addEventListener('pointerup', pointerEnd);
  canvas.addEventListener('pointercancel', pointerEnd);
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('gesturestart', (e) => e.preventDefault());

  // ---------------------------------------------------------------- rendering
  function strokePath(ids, startOff, endOff, arrow) {
    const pts = ids.map((i) => bases[i]);
    const a = pts[0], b = pts[1];
    let L = dist(a, b) || 1;
    ctx.beginPath();
    ctx.moveTo(a.x + ((b.x - a.x) / L) * startOff, a.y + ((b.y - a.y) / L) * startOff);
    for (let k = 1; k < pts.length - 1; k++) ctx.lineTo(pts[k].x, pts[k].y);
    const p = pts[pts.length - 2], q = pts[pts.length - 1];
    L = dist(p, q) || 1;
    const ux = (q.x - p.x) / L, uy = (q.y - p.y) / L;
    const ex = q.x - ux * endOff, ey = q.y - uy * endOff;
    ctx.lineTo(ex - (arrow ? ux * 10 : 0), ey - (arrow ? uy * 10 : 0));
    ctx.stroke();
    if (arrow) {
      ctx.beginPath();
      ctx.moveTo(ex, ey);
      ctx.lineTo(ex - ux * 16 - uy * 10, ey - uy * 16 + ux * 10);
      ctx.lineTo(ex - ux * 16 + uy * 10, ey - uy * 16 - ux * 10);
      ctx.closePath();
      ctx.fill();
    }
  }
  function straightArrow(a, b, startOff, endOff) {
    const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
    if (L < startOff + endOff + 8) return;
    const ux = dx / L, uy = dy / L;
    ctx.beginPath();
    ctx.moveTo(a.x + ux * startOff, a.y + uy * startOff);
    ctx.lineTo(b.x - ux * endOff, b.y - uy * endOff);
    ctx.stroke();
  }

  function render() {
    const cw = window.innerWidth, ch = window.innerHeight;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, cw, ch);

    const s = view.scale;
    ctx.setTransform(DPR * s, 0, 0, DPR * s, DPR * view.ox, DPR * view.oy);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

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
      ctx.fillStyle = OWNERS[b.owner].cell;
      ctx.fill(b.path);
      if (b.flash > 0) {
        ctx.globalAlpha = clamp(b.flash * 1.6, 0, 0.7);
        ctx.fillStyle = '#fff';
        ctx.fill(b.path);
        ctx.globalAlpha = 1;
      }
    }
    // mountains (impassable)
    for (const m of mountains) {
      ctx.fillStyle = '#3a3430';
      ctx.fill(m.path);
      drawPeak(m.x - m.s * 0.55, m.y + m.s * 0.35, m.s * 0.8);
      drawPeak(m.x + m.s * 0.45, m.y + m.s * 0.45, m.s * 0.62);
    }
    ctx.strokeStyle = BG;
    ctx.lineWidth = 5;
    for (const b of bases) ctx.stroke(b.path);
    for (const m of mountains) ctx.stroke(m.path);

    // roads between neighbouring territories
    ctx.strokeStyle = 'rgba(255,255,255,.09)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (const [a, b] of roads) { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
    ctx.stroke();

    // player's auto routes
    if (routes.length) {
      ctx.setLineDash([2, 12]);
      ctx.lineDashOffset = -elapsed * 40;
      ctx.lineWidth = 5;
      for (const r of routes) {
        if (r.owner !== PLAYER) continue;
        const path = pathTo(pathsFrom(bases[r.from], PLAYER), bases[r.to]);
        ctx.strokeStyle = path ? 'rgba(147,197,253,.9)' : 'rgba(248,113,113,.7)';
        if (path) strokePath(path, bases[r.from].r + 3, bases[r.to].r + 3, false);
        else straightArrow(bases[r.from], bases[r.to], bases[r.from].r + 3, bases[r.to].r + 3);
      }
      ctx.setLineDash([]);
    }

    // selection: legal targets, drag arrows
    if (state === 'play' && sel.length) {
      const Ps = sel.map((b) => pathsFrom(b, PLAYER));
      // ring every enemy / neutral base that can be attacked from here
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255,255,255,.55)';
      for (const b of bases) {
        if (b.owner === PLAYER) continue;
        if (Ps.some((P) => P.d[b.id] < Infinity)) {
          ctx.beginPath();
          ctx.arc(b.x, b.y, b.r + 6 + Math.sin(elapsed * 6) * 1.5, 0, TAU);
          ctx.stroke();
        }
      }
      if (dragging && moved) {
        const target = hover && !(sel.length === 1 && hover === sel[0]) ? hover : null;
        const col = autoMode ? 'rgba(147,197,253,.95)' : 'rgba(255,255,255,.85)';
        ctx.lineWidth = 5;
        let anyOk = false;
        sel.forEach((b, k) => {
          if (b === target) return;
          const path = target ? pathTo(Ps[k], target) : null;
          if (path) {
            anyOk = true;
            ctx.strokeStyle = col; ctx.fillStyle = col;
            strokePath(path, b.r + 4, target.r + 6, true);
          } else {
            ctx.strokeStyle = target ? 'rgba(248,113,113,.8)' : col;
            ctx.setLineDash(target ? [8, 8] : []);
            straightArrow(b, target || pointer, b.r + 4, target ? target.r + 6 : 0);
            ctx.setLineDash([]);
          }
        });
        if (target) {
          ctx.beginPath();
          ctx.arc(target.x, target.y, target.r + 9, 0, TAU);
          ctx.strokeStyle = anyOk ? (autoMode ? '#93c5fd' : '#fff') : '#f87171';
          ctx.lineWidth = 3;
          ctx.stroke();
        }
      }
      ctx.setLineDash([7, 6]);
      ctx.lineDashOffset = -elapsed * 30;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2.5;
      for (const b of sel) {
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r + 7, 0, TAU);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // units
    for (let o = 1; o < OWNERS.length; o++) {
      ctx.beginPath();
      let any = false;
      for (const u of units) {
        if (u.owner !== o) continue;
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
    for (const b of bases) {
      const c = OWNERS[b.owner];
      let x = b.x, y = b.y;
      if (b.hit > 0) { x += (Math.random() - 0.5) * 3; y += (Math.random() - 0.5) * 3; }
      const full = b.troops >= CAP;
      ctx.beginPath();
      ctx.arc(x, y + 3, b.r, 0, TAU);
      ctx.fillStyle = 'rgba(0,0,0,.35)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, b.r, 0, TAU);
      ctx.fillStyle = c.base;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = full ? '#fcd34d' : 'rgba(255,255,255,.9)';
      ctx.stroke();
      // growth progress arc
      if (b.owner !== NEUTRAL && !full && b.grow > 0) {
        ctx.beginPath();
        ctx.arc(x, y, b.r - 4, -Math.PI / 2, -Math.PI / 2 + b.grow * TAU);
        ctx.strokeStyle = 'rgba(255,255,255,.35)';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
      if (b.size >= 1.15) { // big base: grows faster
        ctx.beginPath();
        ctx.arc(x, y, b.r + 4, 0, TAU);
        ctx.strokeStyle = 'rgba(255,255,255,.35)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.fillStyle = full ? '#fef3c7' : '#fff';
      ctx.font = `800 ${Math.round(b.r * 0.85)}px system-ui,-apple-system,sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(b.troops), x, y + 1);
    }
    // auto-route badge on source bases
    for (const r of routes) {
      const b = bases[r.from];
      ctx.beginPath();
      ctx.arc(b.x + b.r * 0.78, b.y - b.r * 0.78, 7.5, 0, TAU);
      ctx.fillStyle = '#1d4ed8';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = '800 10px system-ui,sans-serif';
      ctx.fillText('↻', b.x + b.r * 0.78, b.y - b.r * 0.78 + 1);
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
      } else if (f.kind === 'deny') {
        ctx.globalAlpha = 1 - k;
        ctx.strokeStyle = '#f87171';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r + 8, 0, TAU);
        ctx.stroke();
        const d = f.r * 0.55;
        ctx.beginPath();
        ctx.moveTo(f.x - d, f.y - d); ctx.lineTo(f.x + d, f.y + d);
        ctx.moveTo(f.x + d, f.y - d); ctx.lineTo(f.x - d, f.y + d);
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else {
        ctx.beginPath();
        ctx.arc(f.x, f.y, 2 + k * 6, 0, TAU);
        ctx.fillStyle = `rgba(255,255,255,${0.7 * (1 - k)})`;
        ctx.fill();
      }
    }
  }

  function drawPeak(x, y, s) {
    ctx.beginPath();
    ctx.moveTo(x - s, y);
    ctx.lineTo(x, y - s * 1.25);
    ctx.lineTo(x + s, y);
    ctx.closePath();
    ctx.fillStyle = '#6b625a';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x - s * 0.36, y - s * 0.8);
    ctx.lineTo(x, y - s * 1.25);
    ctx.lineTo(x + s * 0.36, y - s * 0.8);
    ctx.closePath();
    ctx.fillStyle = '#e2e8f0';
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
    else if (name === 'deny') tone(180, 0.15, 'square', 0.05, 120);
    else if (name === 'capture') { tone(520, 0.1, 'square', 0.04, 780); setTimeout(() => tone(780, 0.14, 'square', 0.04, 1040), 80); }
    else if (name === 'lost') tone(300, 0.25, 'sawtooth', 0.05, 140);
    else if (name === 'win') [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.22, 'triangle', 0.08), i * 120));
    else if (name === 'lose') [392, 330, 262].forEach((f, i) => setTimeout(() => tone(f, 0.3, 'triangle', 0.08), i * 160));
  }
  function buzz(p) {
    if (muted) return;
    try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------- screens
  function show(id, on) { $(id).classList.toggle('hidden', !on); }
  function showHint(on) { hintVisible = on; show('hint', on); }
  let toastTimer = 0;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 1800);
  }
  function refreshMode() {
    const b = $('btnMode');
    b.textContent = autoMode ? '↻ 自動' : '➜ 單次';
    b.classList.toggle('on', autoMode);
  }

  function refreshMenu() {
    $('menuLv').textContent = menuLevel;
    $('prevLv').disabled = menuLevel <= 1;
    $('nextLv').disabled = menuLevel >= unlocked;
    $('btnPlay').textContent = menuLevel === unlocked && unlocked > 1 ? '繼續' : '開始';
    $('btnMute').textContent = muted ? '🔇 聲音：關' : '🔊 聲音：開';
  }

  function goMenu() {
    show('pauseScr', false);
    show('resultScr', false);
    showHint(false);
    hudEl.classList.add('off');
    state = 'menu';
    refreshMenu();
    show('menu', true);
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
    sel = []; dragging = false; tapSel = false;
    showHint(false);
    const secs = Math.round(elapsed);
    const time = Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0');
    if (won) {
      unlocked = Math.max(unlocked, level + 1);
      menuLevel = level + 1;
      store.set('unlocked', unlocked);
      store.set('level', menuLevel);
      sfx('win');
    } else sfx('lose');
    setTimeout(() => {
      $('resTitle').textContent = won ? '勝利！' : '失敗…';
      $('resTitle').style.color = won ? '#60a5fa' : '#f87171';
      $('resSub').textContent = won ? `第 ${level} 關完成 · 用時 ${time}` : `第 ${level} 關 · 撐咗 ${time}`;
      show('btnNext', won);
      $('btnRetry').textContent = won ? '再玩一次' : '再試一次';
      $('btnRetry').className = won ? 'mid' : 'big';
      show('resultScr', true);
    }, 900);
  }

  function pauseGame() {
    if (state !== 'play') return;
    state = 'pause';
    sel = []; dragging = false; tapSel = false; activePointer = null;
    show('pauseScr', true);
  }

  $('btnPlay').onclick = () => { unlockAudio(); play(menuLevel); };
  $('prevLv').onclick = () => { menuLevel = Math.max(1, menuLevel - 1); refreshMenu(); };
  $('nextLv').onclick = () => { menuLevel = Math.min(unlocked, menuLevel + 1); refreshMenu(); };
  $('btnMute').onclick = () => { muted = !muted; store.set('muted', muted); refreshMenu(); unlockAudio(); };
  $('btnReset').onclick = () => {
    if (!confirm('確定要重設所有關卡進度？')) return;
    unlocked = 1; menuLevel = 1;
    store.set('unlocked', 1); store.set('level', 1);
    refreshMenu();
  };
  $('btnPause').onclick = pauseGame;
  $('btnSpeed').onclick = () => { speed = speed === 1 ? 2 : 1; $('btnSpeed').textContent = speed + '×'; };
  $('btnMode').onclick = () => {
    autoMode = !autoMode;
    refreshMode();
    toast(autoMode ? '自動模式：拖去目標會不停送兵，撳基地取消' : '單次模式：拖一次送一次');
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
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (state === 'play' || state === 'menu' || state === 'over') {
      const step = dt * (state === 'play' ? speed : 1);
      // sub-step at 2x so units don't tunnel through each other
      if (step > 0.034) { update(step / 2); update(step / 2); } else update(step);
    }
    updatePowerBar(dt);
    render();
    requestAnimationFrame(frame);
  }

  resize();
  refreshMode();
  goMenu();
  requestAnimationFrame(frame);

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

  // tiny debug handle for testing in the console
  window.__turf = {
    get state() { return state; }, get bases() { return bases; }, get units() { return units; },
    get routes() { return routes; }, get mountains() { return mountains; },
    view, toScreen: (b) => ({ x: view.ox + b.x * view.scale, y: view.oy + b.y * view.scale }),
  };
})();
