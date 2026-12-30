/*
 * garden.js — shared garden logic for the Palia Garden Optimizer.
 *
 * This is the single source of truth for the garden model. It is inlined into
 * the browser app (index.html — a self-contained single file, kept in sync by
 * test/app.test.js) and require'd by Node tests. The yield model, the
 * placement/optimizer algorithm, the layout type checker, and the forward
 * simulator all live here so tests exercise exactly what the app computes.
 *
 * UMD: in a browser it sets global `Garden`; in Node it exports.
 */
(function (root, factory) {
  // In Node (no `self`), export via module.exports so `require()` works.
  // In a browser, ALWAYS set `root.Garden` — even if a global `module` object
  // exists (some mobile webviews/PWAs inject one), which would otherwise make
  // the check above take the module.exports branch and never expose `Garden`.
  if (typeof module === 'object' && module.exports && typeof self === 'undefined') {
    module.exports = factory();
  } else {
    root.Garden = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- crop data ----------
   * sz    footprint [rows, cols]
   * buff  the buff this crop PROVIDES (H/Q/W/N/None)
   * need  number of same-buff neighbours required to RECEIVE that buff
   * first days until first harvest
   * cycle total days of one planting (first + re-harvests)
   * harv  number of harvests per planting
   * yld   base yield per harvest
   * yldB  harvest-boosted yield per harvest (x1.5)
   * pv    per-unit sell value
   */
  const CROP = {
    A: { name: 'Apple', sz: [3, 3], buff: 'H', need: 3, first: 12, cycle: 30, harv: 4, yld: 16, yldB: 24, pv: 96, seed: 700, seedStar: 1050, color: '#c9543f', icon: 'A' },
    F: { name: 'Batterfly Beans', sz: [2, 2], buff: 'H', need: 2, first: 6, cycle: 12, harv: 4, yld: 6, yldB: 9, pv: 41, seed: 90, seedStar: 135, color: '#8a5ab8', icon: 'F' },
    B: { name: 'Blueberry', sz: [2, 2], buff: 'H', need: 2, first: 9, cycle: 18, harv: 4, yld: 6, yldB: 9, pv: 59, seed: 112, seedStar: 168, color: '#4c6fb8', icon: 'B' },
    K: { name: 'Bok Choy', sz: [1, 1], buff: 'N', need: 1, first: 3, cycle: 3, harv: 1, yld: 2, yldB: 3, pv: 45, seed: 15, seedStar: 22, color: '#3f8f7a', icon: 'K' },
    r: { name: 'Carrot', sz: [1, 1], buff: 'N', need: 1, first: 3, cycle: 3, harv: 1, yld: 2, yldB: 3, pv: 34, seed: 7, seedStar: 10, color: '#c9802e', icon: 'r' },
    o: { name: 'Corn', sz: [1, 1], buff: 'H', need: 1, first: 5, cycle: 5, harv: 1, yld: 2, yldB: 3, pv: 60, seed: 15, seedStar: 22, color: '#c9a83a', icon: 'o' },
    t: { name: 'Cotton', sz: [1, 1], buff: 'Q', need: 1, first: 5, cycle: 5, harv: 1, yld: 2, yldB: 3, pv: 48, seed: 20, seedStar: 30, color: '#b8b8c0', icon: 't' },
    C: { name: 'Napa Cabbage', sz: [1, 1], buff: 'W', need: 1, first: 6, cycle: 6, harv: 1, yld: 2, yldB: 3, pv: 60, seed: 10, seedStar: 15, color: '#4f8f4f', icon: 'C' },
    n: { name: 'Onion', sz: [1, 1], buff: 'N', need: 1, first: 4, cycle: 4, harv: 1, yld: 2, yldB: 3, pv: 45, seed: 10, seedStar: 15, color: '#b07ac8', icon: 'n' },
    p: { name: 'Potato', sz: [1, 1], buff: 'W', need: 1, first: 5, cycle: 5, harv: 1, yld: 2, yldB: 3, pv: 68, seed: 20, seedStar: 30, color: '#b08a5a', icon: 'p' },
    i: { name: 'Rice', sz: [1, 1], buff: 'H', need: 1, first: 3, cycle: 3, harv: 1, yld: 2, yldB: 3, pv: 27, seed: 11, seedStar: 16, color: '#d8d8d8', icon: 'i' },
    P: { name: 'Rockhopper Pumpkin', sz: [2, 2], buff: 'Q', need: 2, first: 9, cycle: 15, harv: 4, yld: 2, yldB: 3, pv: 101, seed: 25, seedStar: 37, color: '#c97f2e', icon: 'P' },
    S: { name: 'Spicy Pepper', sz: [2, 2], buff: 'Q', need: 2, first: 6, cycle: 15, harv: 4, yld: 6, yldB: 9, pv: 48, seed: 85, seedStar: 127, color: '#b23a2a', icon: 'S' },
    T: { name: 'Tomato', sz: [1, 1], buff: 'W', need: 1, first: 4, cycle: 10, harv: 4, yld: 2, yldB: 3, pv: 34, seed: 40, seedStar: 60, color: '#b83333', icon: 'T' },
    w: { name: 'Wheat', sz: [1, 1], buff: 'H', need: 1, first: 4, cycle: 4, harv: 1, yld: 2, yldB: 3, pv: 33, seed: 12, seedStar: 18, color: '#d0b040', icon: 'w' },
  };
  const SYMS = ['A', 'F', 'B', 'K', 'r', 'o', 't', 'C', 'n', 'p', 'i', 'P', 'S', 'T', 'w'];
  const FILL = ['o', 'T', 'C', 'r', 'n', 'K', 't', 'i', 'w', 'p'];   // 1x1 crops available to autofill
  const PROVIDERS = ['F', 'B', 'P', 'S'];                                  // 2x2 crops autofill can insert
  const FERTBUFFS = ['H', 'Q', 'W', 'N'];
  // sell price of each fertilizer class (palia.wiki.gg): HarvestBoost 5, QualityUp 2,
  // HydratePro 1, WeedBlock 1. Full benefit consumes 1 fertilizer per day per tile.
  const FERT_PRICE = { H: 5, Q: 2, W: 1, N: 1 };
  const GROUPS = ['H', 'Q', 'W', 'N', 'None'];
  // Rank weights for the buff-priority order (the first-ranked buff gets
  // RANK_W[0]), used by the yield objective's coverage tie-break — see TIEBREAK.
  const RANK_W = [3, 2, 1, 1];

  const DEFAULT_OPT = {
    fert: { H: true, Q: true, W: true, N: true },  // opt-in per fertilizer class
    preferBig: false,                              // prefer 2x2 crops over 1x1
    objective: 'income',                           // 'income' (net gold/day) | 'yield' (items/day)
    cropMix: true,                                 // apply the user's crop-mix proportions; false => optimizer decides
    buffOrder: ['Q', 'H', 'W', 'N'],               // priority order of buffs (income: fully user-configurable; yield: H is locked top)
    share: {},                                     // sym -> share within its buff group
    level: 0,                                      // Gardening level (star chance scales +2%/level)
    starSeeds: false,                              // use star-quality seeds (+25% base star chance)
  };
  // Buff-coverage tie-breaker scale per objective. Under 'income' there is none:
  // Harvest Boost and Quality Boost already pay through the primary (gross
  // gold), and Water Retain / Weed Block pay nothing, so a coverage bonus could
  // only trade real income away for a gold-free convenience. Under 'yield' the
  // primary is items/day (tens) and is blind to Quality / Water / Weed, so the
  // ranked coverage bonus is how the user's buff priority expresses itself —
  // scaled down so it never overrides a real difference in items/day.
  const TIEBREAK = { income: 0, yield: 0.02 };
  const PREFSCALE = { income: 0.1, yield: 0.002 };
  function normalizeLevel(value) {
    return Math.max(0, Math.min(50, Math.round(Number(value) || 0)));
  }
  /* Community star-chance model (Aisen's Palia Garden Planner, cited by the wiki):
   * base = 0.25 + (starSeeds ? 0.25 : 0) + level*0.02 ; Quality Boost adds +0.5, capped at 1.0.
   * The author labels this "NOT the actual in-game formula — based off player observations". */
  function starChanceOf(opts, hasQ) {
    const level = normalizeLevel(opts.level);
    const starSeeds = opts.starSeeds != null ? opts.starSeeds : DEFAULT_OPT.starSeeds;
    const base = 0.25 + (starSeeds ? 0.25 : 0) + level * 0.02;
    return hasQ ? Math.min(1, base + 0.5) : base;
  }

  /* ---------- buff / share helpers ---------- */
  function groupSyms(b) { return SYMS.filter(s => s !== 'A' && CROP[s].buff === b); } // A (3x3 apple) is user-only
  function initShares(opts) {
    for (const b of GROUPS) {
      const syms = groupSyms(b);
      if (!syms.length) continue;
      const eq = 1 / syms.length;
      for (const s of syms) if (opts.share[s] === undefined) opts.share[s] = eq;
    }
  }
  /* Harvest Boost is the only buff that raises yield/items directly, so under the
   * yield objective it is locked to the top-ranked buff spot (the user may only
   * reorder Q/W/N below it). Under the income objective the order is fully
   * user-configurable. */
  function normalizeBuffOrder(order, objective) {
    const src = order || DEFAULT_OPT.buffOrder;
    if (objective === 'yield') {
      const rest = src.filter(b => b !== 'H');
      return ['H'].concat(rest);
    }
    return src.slice();
  }
  /* The buff order the model actually applies, given the objective (pins H top
   * for yield, keeps the user's order for income). */
  function effectiveBuffOrder(opts) {
    return normalizeBuffOrder(opts.buffOrder, opts.objective);
  }
  /* Convenience: fresh default options with shares initialised, plus overrides. */
  function makeOpts(overrides) {
    const o = JSON.parse(JSON.stringify(DEFAULT_OPT));
    Object.assign(o, overrides || {});
    o.buffOrder = normalizeBuffOrder(o.buffOrder, o.objective);
    initShares(o);
    return o;
  }
  function shareOf(sym, opts) {
    const b = CROP[sym].buff;
    const syms = groupSyms(b);
    const tot = syms.reduce((a, s) => a + (opts.share[s] || 0), 0);
    return tot > 0 ? (opts.share[sym] || 0) / tot : 1 / syms.length;
  }
  function cropBias(sym, opts) { return 100 * shareOf(sym, opts); }  // higher share => favoured in autofill

  function buffWeights(opts) {
    const w = { H: 0, Q: 0, W: 0, N: 0 };
    effectiveBuffOrder(opts).forEach((b, i) => { w[b] = RANK_W[i] || 2; });
    return w;
  }

  /* Gross gold/day for one crop instance in a given buff state. The single place
   * the units -> gold formula lives: analyzeLayout and the fertiliser chooser
   * both go through it. Star quality is probabilistic; Quality Boost raises the
   * chance, not to 100%. */
  function instanceGross(d, hasH, hasQ, opts) {
    const units = hasH ? d.yldB : d.yld;
    const starChance = starChanceOf(opts, hasQ);
    const expectedValue = d.pv * (1 + starChance * 0.5); // pv*(1-s) + pv*1.5*s
    return units * d.harv * expectedValue / d.cycle;
  }

  /* Pick one crop instance's fertiliser class. The objective decides; the user's
   * buff priority only breaks ties:
   *   income — Harvest Boost and Quality Up are the only classes that can pay:
   *            each is taken only where its buff raises the harvest value by more
   *            than its price per tile per day. Water Retain / Weed Block leave
   *            the harvest value untouched and cost gold, so they are never
   *            bought, and a buff the crop already receives from its neighbours
   *            cannot be bought either.
   *   yield  — Harvest Boost is the only class that raises items/day, so it is
   *            bought wherever it is missing and allowed; otherwise the first of
   *            Quality / Water / Weed in the user's priority order is (the
   *            score's coverage tie-break is what makes that worth doing — see
   *            TIEBREAK). */
  function chooseFertilizer(d, tiles, got, opts) {
    const order = effectiveBuffOrder(opts);
    if (opts.objective === 'yield') {
      for (const b of order) if (FERTBUFFS.includes(b) && !got[b] && opts.fert[b]) return b;
      return 'None';
    }
    let best = null, bestVal = -Infinity;
    for (const b of order) {
      if ((b !== 'H' && b !== 'Q') || !opts.fert[b] || got[b]) continue;
      const v = instanceGross(d, got.H || b === 'H', got.Q || b === 'Q', opts) - tiles * FERT_PRICE[b];
      if (v > bestVal + 1e-9) { best = b; bestVal = v; }
    }
    if (best === null) return 'None';
    return bestVal > instanceGross(d, got.H, got.Q, opts) + 1e-9 ? best : 'None';
  }

  /* ---------- instance identification (lenient, matches app display) ----------
   * Scans the grid top-left; a crop whose footprint block is complete becomes a
   * full instance, otherwise it is treated as a 1x1 fragment. This is how the
   * app *displays* a grid; the strict type checker below rejects the fragments
   * a valid layout should never contain. */
  function buildInstances(grid) {
    const insts = [];
    const seen = new Set();
    for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
      if (grid[r][c] == null || seen.has(r * 9 + c)) continue;
      const sym = grid[r][c], h = CROP[sym].sz[0], w = CROP[sym].sz[1];
      let ok = true;
      const cells = [];
      for (let dr = 0; dr < h; dr++) for (let dc = 0; dc < w; dc++) {
        const rr = r + dr, cc = c + dc;
        if (rr >= 9 || cc >= 9 || grid[rr][cc] !== sym) ok = false;
        cells.push(rr * 9 + cc);
      }
      if (ok) { insts.push({ sym, anchor: [r, c], cells }); cells.forEach(k => seen.add(k)); }
      else { insts.push({ sym, anchor: [r, c], cells: [r * 9 + c] }); seen.add(r * 9 + c); }
    }
    return insts;
  }

  /* ---------- canonical analysis (single source of truth for yield) ---------- */
  function analyzeLayout(grid, opts) {
    const insts = buildInstances(grid);
    const cellmap = new Map();
    insts.forEach((it, idx) => it.cells.forEach(k => cellmap.set(k, idx)));
    let income = 0, Hc = 0, Qc = 0, Wc = 0, Nc = 0, pref = 0, yieldTotal = 0;
    let grossTotal = 0, seedTotal = 0;
    const fertBy = { H: 0, Q: 0, W: 0, N: 0 };
    const cellinfo = {}, yields = {};
    for (let idx = 0; idx < insts.length; idx++) {
      const it = insts[idx], d = CROP[it.sym];
      const cnt = { H: 0, Q: 0, W: 0, N: 0 };
      const sup = { H: {}, Q: {}, W: {}, N: {} };
      const cs = new Set(it.cells);
      for (const k of it.cells) {
        const r = Math.floor(k / 9), c = k % 9;
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nr = r + dr, nc = c + dc;
          if (nr >= 0 && nr < 9 && nc >= 0 && nc < 9 && cellmap.has(nr * 9 + nc) && cellmap.get(nr * 9 + nc) !== idx) {
            const nsym = insts[cellmap.get(nr * 9 + nc)].sym;
            if (nsym === it.sym) continue; // a crop's buff affects only OTHER crop types
            const b = CROP[nsym].buff;
            if (b !== 'None') { cnt[b]++; sup[b][nsym] = (sup[b][nsym] || 0) + 1; }
          }
        }
      }
      const got = { H: cnt.H >= d.need, Q: cnt.Q >= d.need, W: cnt.W >= d.need, N: cnt.N >= d.need };
      if (got.H) Hc++; if (got.Q) Qc++; if (got.W) Wc++; if (got.N) Nc++;
      const tiles = d.sz[0] * d.sz[1];
      // the objective picks the class — income: whichever pays most; yield:
      // Harvest Boost when missing, else the user's buff priority
      const fb = chooseFertilizer(d, tiles, got, opts);
      const hasH = got.H || fb === 'H', hasQ = got.Q || fb === 'Q';
      const units = (hasH ? d.yldB : d.yld);
      const yd = units * d.harv / d.cycle;                 // units/day
      yieldTotal += yd;
      const gross = instanceGross(d, hasH, hasQ, opts);    // gross gold/day
      // seed cost = the seed's gold SELL value (opportunity cost), star seed if
      // starSeeds is enabled; matches the community (Aisen) convention.
      const useStar = opts.starSeeds != null ? opts.starSeeds : DEFAULT_OPT.starSeeds;
      const seedVal = useStar && d.seedStar != null ? d.seedStar : (d.seed || 0);
      const seedCost = seedVal / d.cycle;                           // seed gold/day
      // full benefit consumes 1 fertilizer per day per tile
      const fertCost = FERTBUFFS.includes(fb) ? tiles * FERT_PRICE[fb] : 0;
      const income_p = gross - seedCost - fertCost;             // net gold/day
      income += income_p;
      grossTotal += gross; seedTotal += seedCost;
      pref += cropBias(it.sym, opts);
      yields[it.sym] = (yields[it.sym] || 0) + yd;
      if (FERTBUFFS.includes(fb)) fertBy[fb] += tiles;
      for (const k of it.cells) {
        const r = Math.floor(k / 9), c = k % 9;
        cellinfo[r * 9 + c] = { sym: it.sym, got, fert: fb, tiles, income: income_p, yield: yd };
      }
      it.got = got; it.fert = fb; it.yd = yd; it.tiles = tiles; it.sup = sup; it.cnt = cnt;
    }
    const fert = fertBy.H + fertBy.Q + fertBy.W + fertBy.N;
    const fertCost = fertBy.H * FERT_PRICE.H + fertBy.Q * FERT_PRICE.Q + fertBy.W * FERT_PRICE.W + fertBy.N * FERT_PRICE.N;
    return { income, yield: yieldTotal, gross: grossTotal, seedCost: seedTotal, fertCost, fert, fertBy, H: Hc, Q: Qc, W: Wc, N: Nc, yields, instances: insts, cellinfo, pref };
  }

  function scoreFull(grid, opts) {
    const a = analyzeLayout(grid, opts);
    return { income: a.income, yield: a.yield, H: a.H, Q: a.Q, W: a.W, N: a.N, pref: a.pref };
  }
  function scoreTotal(grid, opts) {
    const s = scoreFull(grid, opts);
    const objective = opts.objective === 'yield' ? 'yield' : 'income';
    const primary = objective === 'yield' ? s.yield : s.income;
    // the crop-mix bias is applied only when the user wants it; otherwise the
    // optimizer is free to pick the crop mix purely on the objective
    const prefTerm = opts.cropMix === false ? 0 : PREFSCALE[objective] * s.pref;
    // ranked coverage bonus — yield objective only, see TIEBREAK
    let buffTerm = 0;
    if (TIEBREAK[objective]) {
      const w = buffWeights(opts);
      buffTerm = TIEBREAK[objective] * (w.H * s.H + w.Q * s.Q + w.W * s.W + w.N * s.N);
    }
    return primary + buffTerm + prefTerm;
  }

  /* ---------- layout type checker ---------- */
  /* Verifies a 9x9 grid is a valid packing of complete crop footprints:
   * no cell superimposed, every crop instance a full rectangle of its size,
   * nothing spilling past the plot edge, only known symbols, no stray cells
   * that look like a partial crop. */
  function validateLayout(grid) {
    const errors = [];
    if (!Array.isArray(grid) || grid.length !== 9) {
      return { valid: false, errors: ['grid must be a 9x9 array'] };
    }
    for (let r = 0; r < 9; r++) {
      if (!Array.isArray(grid[r]) || grid[r].length !== 9) {
        errors.push(`row ${r} must have 9 cells`);
      }
    }
    if (errors.length) return { valid: false, errors };
    const seen = new Set();
    for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
      const sym = grid[r][c];
      if (sym == null) continue;
      if (seen.has(r * 9 + c)) continue;
      if (!CROP[sym]) {
        errors.push(`unknown crop symbol '${sym}' at (${r},${c})`);
        seen.add(r * 9 + c);
        continue;
      }
      const d = CROP[sym], h = d.sz[0], w = d.sz[1];
      let incomplete = false;
      if (r + h > 9 || c + w > 9) {
        errors.push(`${d.name} at (${r},${c}) extends beyond the plot edge`);
        incomplete = true;
      }
      const block = [];
      for (let dr = 0; dr < h; dr++) for (let dc = 0; dc < w; dc++) {
        const rr = r + dr, cc = c + dc;
        if (rr < 9 && cc < 9 && grid[rr][cc] === sym) block.push(rr * 9 + cc);
      }
      if (block.length !== h * w) {
        errors.push(`${d.name} at (${r},${c}) is an incomplete or superimposed instance (${block.length}/${h * w} cells)`);
        // mark the same-symbol cells of this footprint so we never reprocess a
        // fragment as the start of another instance
        block.forEach(k => seen.add(k));
        seen.add(r * 9 + c);
        continue;
      }
      // a complete block must not overlap any cell already claimed by an earlier
      // instance (a superimposition). Check before adding to `seen`.
      if (block.some(k => seen.has(k))) {
        errors.push(`${d.name} at (${r},${c}) overlaps another crop`);
      }
      block.forEach(k => seen.add(k));
      seen.add(r * 9 + c);
    }
    return { valid: errors.length === 0, errors };
  }

  /* ---------- placement / optimizer (ported from the app, opts-parameterised) ---------- */
  function canPlace(grid, sym, r, c) {
    const h = CROP[sym].sz[0], w = CROP[sym].sz[1];
    if (r + h > 9 || c + w > 9) return false;
    for (let dr = 0; dr < h; dr++) for (let dc = 0; dc < w; dc++) if (grid[r + dr][c + dc] != null) return false;
    return true;
  }
  function localBuff(grid, sym, cells) {
    const cnt = { H: 0, Q: 0, W: 0, N: 0 };
    const cs = new Set(cells);
    for (const k of cells) {
      const r = Math.floor(k / 9), c = k % 9;
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < 9 && nc >= 0 && nc < 9 && grid[nr][nc] != null && grid[nr][nc] !== sym && !cs.has(nr * 9 + nc)) {
          const b = CROP[grid[nr][nc]].buff;
          if (b !== 'None') cnt[b]++;
        }
      }
    }
    const need = CROP[sym].need;
    return Object.values(cnt).filter(x => x >= need).length;
  }
  /* Build a 9x9 grid for a selection, placing any pinned crops first at their
   * exact anchors. Only pinned cells are marked in `user` (immutable): the
   * remaining selection is free to move in the hill-climb, subject to the
   * selection multiset. `pins` is an array of { sym, r, c } anchors (top-left
   * tile of each pinned crop); it is optional. `policy` picks how each crop's
   * position is chosen when several fit:
   *   'buff'     (default) the placement that satisfies the most neighbour buffs,
   *              random among ties — the best starting point for the hill-climb;
   *   'firstfit' the top-left-most legal anchor (a tight first-fit packing);
   *   'random'   uniform among the legal anchors (a spread packing).
   * Returns null if a pin cannot be placed (overlap / out of bounds) or the
   * remaining selection cannot fit. */
  function buildGrid(selection, pins, policy) {
    const grid = Array.from({ length: 9 }, () => Array(9).fill(null));
    const user = Array(81).fill(false);
    const pinCounts = {};
    if (pins) {
      for (const p of pins) {
        const h = CROP[p.sym].sz[0], w = CROP[p.sym].sz[1];
        if (p.r + h > 9 || p.c + w > 9) return null;
        for (let dr = 0; dr < h; dr++) for (let dc = 0; dc < w; dc++) {
          if (grid[p.r + dr][p.c + dc] != null) return null;
        }
        for (let dr = 0; dr < h; dr++) for (let dc = 0; dc < w; dc++) {
          grid[p.r + dr][p.c + dc] = p.sym;
          user[(p.r + dr) * 9 + p.c + dc] = true;
        }
        pinCounts[p.sym] = (pinCounts[p.sym] || 0) + 1;
      }
    }
    const order = SYMS.filter(s => selection[s] > 0).sort((a, b) => CROP[b].sz[0] * CROP[b].sz[1] - CROP[a].sz[0] * CROP[a].sz[1]);
    for (const sym of order) {
      const remaining = (selection[sym] || 0) - (pinCounts[sym] || 0);
      for (let k = 0; k < remaining; k++) {
        const h = CROP[sym].sz[0], w = CROP[sym].sz[1];
        const cands = [];
        let mx = -1;
        for (let r = 0; r <= 9 - h; r++) for (let c = 0; c <= 9 - w; c++) if (canPlace(grid, sym, r, c)) {
          let v = 0;                       // 'firstfit' / 'random' do not rank candidates
          if (policy !== 'firstfit' && policy !== 'random') {
            const cells = [];
            for (let dr = 0; dr < h; dr++) for (let dc = 0; dc < w; dc++) cells.push((r + dr) * 9 + c + dc);
            v = localBuff(grid, sym, cells);
          }
          if (v > mx) mx = v;
          cands.push([r, c, v]);
        }
        if (!cands.length) return null;
        let p;
        if (policy === 'firstfit') p = cands[0];                                        // row-major: top-left-most
        else if (policy === 'random') p = cands[Math.floor(Math.random() * cands.length)];
        else { const top = cands.filter(x => x[2] === mx); p = top[Math.floor(Math.random() * top.length)]; }
        for (let dr = 0; dr < h; dr++) for (let dc = 0; dc < w; dc++) grid[p[0] + dr][p[1] + dc] = sym;
      }
    }
    return { grid, user };
  }
  function fillInitial(grid, f1, f2) {
    grid = grid.map(r => r.slice());
    for (const sym of f2) {
      const h = CROP[sym].sz[0], w = CROP[sym].sz[1];
      for (;;) {
        let best = null, bs = -1;
        for (let r = 0; r <= 9 - h; r++) for (let c = 0; c <= 9 - w; c++) if (canPlace(grid, sym, r, c)) {
          const cells = [];
          for (let dr = 0; dr < h; dr++) for (let dc = 0; dc < w; dc++) cells.push((r + dr) * 9 + c + dc);
          const sc = localBuff(grid, sym, cells);
          if (sc > bs) { bs = sc; best = [r, c]; }
        }
        if (!best) break;
        for (let dr = 0; dr < h; dr++) for (let dc = 0; dc < w; dc++) grid[best[0] + dr][best[1] + dc] = sym;
      }
    }
    const order = f1;
    let i = 0;
    for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) if (grid[r][c] == null) { grid[r][c] = order[i % order.length]; i++; }
    return grid;
  }
  /* One random move applied to `g2` in place; returns true if a move was made.
   * The move space always keeps the layout a valid packing and, when `lock` is
   * non-empty, preserves the instance count of every locked symbol — the user's
   * selection acts as a bill of materials (relocatable, never deletable), while
   * autofill material (f1 1x1s / f2 providers) is free. Pinned cells (`user`)
   * never move. */
  function hillMove(g2, user, f1, f2, lock) {
    const insts = buildInstances(g2);
    const instByCell = new Map();
    insts.forEach((it, i) => it.cells.forEach(k => instByCell.set(k, i)));
    const one = [];
    for (let k = 0; k < 81; k++) {
      if (user[k] || g2[Math.floor(k / 9)][k % 9] == null) continue;
      if (insts[instByCell.get(k)].cells.length === 1) one.push(k);
    }
    const selInsts = insts.filter(it => it.cells.length > 1 && lock.has(it.sym) && !it.cells.some(x => user[x]));
    // move shares: swap/retype .40, convert .20, break .15, relocate .25 — the
    // relocate slice is renormalised away when there is no selected multi-cell
    // crop to move, so a fixed budget is not wasted on it
    const wSwap = 0.40, wConv = 0.20, wBreak = 0.15, wReloc = 0.25;
    const tot = selInsts.length ? wSwap + wConv + wBreak + wReloc : wSwap + wConv + wBreak;
    const r = Math.random() * tot;
    if (r < wSwap) { // swap two 1x1 cells (any symbols — preserves counts), or retype an autofill 1x1
      if (one.length < 2) return false;
      const a = one[Math.floor(Math.random() * one.length)];
      const ar = Math.floor(a / 9), ac = a % 9, asym = g2[ar][ac];
      if (f1.includes(asym) && Math.random() < 0.5) {
        const ns = f1[Math.floor(Math.random() * f1.length)];
        if (ns === asym) return false;
        g2[ar][ac] = ns;
      } else {
        const b = one[Math.floor(Math.random() * one.length)];
        if (b === a) return false;
        const br = Math.floor(b / 9), bc = b % 9;
        const t = g2[ar][ac]; g2[ar][ac] = g2[br][bc]; g2[br][bc] = t;
      }
      return true;
    }
    if (r < wSwap + wConv) { // convert a 2x2 all-autofill block into a provider
      const spots = [];
      for (let rr = 0; rr < 8; rr++) for (let cc = 0; cc < 8; cc++) {
        const k0 = rr * 9 + cc, ks = [k0, k0 + 1, k0 + 9, k0 + 10];
        if (ks.some(x => user[x])) continue;
        if (ks.every(x => f1.includes(g2[Math.floor(x / 9)][x % 9]))) spots.push([rr, cc]);
      }
      if (!spots.length || !f2.length) return false;
      const [rr, cc] = spots[Math.floor(Math.random() * spots.length)];
      const sym = f2[Math.floor(Math.random() * f2.length)];
      for (let dr = 0; dr < 2; dr++) for (let dc = 0; dc < 2; dc++) g2[rr + dr][cc + dc] = sym;
      return true;
    }
    if (r < wSwap + wConv + wBreak) { // break a provider back into 1x1s
      const provs = insts.filter(it => it.cells.length === 4 && f2.includes(it.sym) && !it.cells.some(x => user[x]));
      if (!provs.length) return false;
      const it = provs[Math.floor(Math.random() * provs.length)];
      for (const x of it.cells) g2[Math.floor(x / 9)][x % 9] = f1[Math.floor(Math.random() * f1.length)];
      return true;
    }
    // Relocate a selected multi-cell crop: drop it, fill its old footprint with
    // autofill 1x1s, and place it over an all-autofill block of the same size.
    const it = selInsts[Math.floor(Math.random() * selInsts.length)];
    const h = CROP[it.sym].sz[0], w = CROP[it.sym].sz[1];
    const own = new Set(it.cells);
    const targets = [];
    for (let rr = 0; rr <= 9 - h; rr++) for (let cc = 0; cc <= 9 - w; cc++) {
      const cells = [];
      for (let dr = 0; dr < h; dr++) for (let dc = 0; dc < w; dc++) cells.push((rr + dr) * 9 + cc + dc);
      if (cells.some(x => user[x] || own.has(x))) continue;
      // every cell must belong to autofill material: a 1x1 autofill crop, or a
      // single multi-cell autofill crop that exactly covers the block
      const ids = new Set(cells.map(x => instByCell.get(x)));
      let ok = true;
      for (const id of ids) {
        const ci = insts[id];
        if (ci.cells.length === 1 && !lock.has(ci.sym)) continue;
        if (ids.size === 1 && ci.cells.length === h * w && !lock.has(ci.sym) && ci.cells.every(x => cells.includes(x))) continue;
        ok = false; break;
      }
      if (ok) targets.push([rr, cc]);
    }
    if (!targets.length) return false;
    const [tr, tc] = targets[Math.floor(Math.random() * targets.length)];
    for (const x of it.cells) g2[Math.floor(x / 9)][x % 9] = f1[Math.floor(Math.random() * f1.length)];
    for (let dr = 0; dr < h; dr++) for (let dc = 0; dc < w; dc++) g2[tr + dr][tc + dc] = it.sym;
    return true;
  }
  /* Simulated-annealing hill-climb over the full move space. `user` marks
   * pinned (immutable) cells; `lock` is the set of symbols whose instance
   * counts must be preserved (the user's selection). Acceptance is Metropolis
   * with geometric cooling: the search escapes local optima early and refines
   * late, instead of freezing at the first local optimum a greedy climb
   * reaches (the bug #9 reports: the old hill-climb never converged on its own
   * score function, and a plain anneal over the same moves beat it). */
  function hillfill(grid, user, iters, f1, f2, opts, lock) {
    const lockSyms = lock || new Set();
    grid = grid.map(r => r.slice());
    let cur = scoreTotal(grid, opts), best = cur, bg = grid.map(r => r.slice());
    // start warm enough to take moderate steps, cool to near-greedy
    const T0 = Math.max(1e-6, 0.01 * cur);
    const Tmin = 1e-3;
    // T0=0.01·score (colder than 0.02) measured best: it keeps the search near
    // greedy while still escaping local optima, and wins on every scenario
    // tried for both objectives (see issue #8/#9 verification runs).
    const cool = Math.pow(Tmin / T0, 1 / Math.max(1, iters));
    let T = T0;
    for (let it = 0; it < iters; it++) {
      const g2 = grid.map(r => r.slice());
      if (hillMove(g2, user, f1, f2, lockSyms)) {
        const sc = scoreTotal(g2, opts);
        if (sc >= cur || Math.random() < Math.exp((sc - cur) / T)) {
          grid = g2; cur = sc;
          if (sc > best) { best = sc; bg = g2.map(r => r.slice()); }
        }
      }
      T *= cool;
    }
    return [bg, best];
  }
  /* `pins` is an optional array of { sym, r, c } crops that must stay at their
   * exact anchors. The optimizer places them first (immutable), then places the
   * remaining selection around them, then fills and anneals the whole plot.
   * Unpinned selected crops are part of the move space — as a bill of materials
   * they may be relocated, never deleted or retyped away — and a pinned crop's
   * symbol is added to the selection set so the autofill pools never re-insert
   * it. */
  function optimizeSynergy(selection, fill, iters, opts, pins) {
    const sel = new Set(SYMS.filter(s => selection[s] > 0));
    if (pins) for (const p of pins) sel.add(p.sym);
    let f1 = FILL.filter(s => !sel.has(s)); if (!f1.length) f1 = FILL.slice();
    let f2 = PROVIDERS.filter(s => !sel.has(s)); if (!f2.length) f2 = PROVIDERS.slice();
    if (opts.preferBig) {
      const bigBuffs = new Set(f2.map(s => CROP[s].buff));
      const reduced = f1.filter(s => !bigBuffs.has(CROP[s].buff));
      if (reduced.length) f1 = reduced;
    }
    // Symbols whose instance count the search must preserve: the user's
    // selection, minus anything the (fallback) autofill pools can re-insert.
    const locked = new Set([...sel].filter(s => !f1.includes(s) && !f2.includes(s)));
    // Placement. buildGrid is a randomised greedy placer, so a single attempt can
    // fail — or pack differently — by chance even when the selection fits. A
    // failed attempt costs ~0.1 ms, so instead of calling a run unfittable while
    // packings go untried, the search keeps trying until it has `restarts`
    // packings to hill-climb. The tail of tight multi-species mixes packs on
    // ~1-2% of tries, so `maxTries` is sized against the worst rate measured
    // (~1.3%): 1200 tries puts a false refusal below 1 in 10^6 there, and costs
    // at most ~0.13 s on a selection that is genuinely unfittable (which pays it
    // before reporting that). Only when every one of those tries fails does one
    // systematic first-fit placement get a turn — a complementary policy,
    // measured to pack mixes the buff-seeking placement never finds.
    const restarts = 10;
    const maxTries = 1200;
    const placed = [];
    for (let k = 0; k < maxTries && placed.length < restarts; k++) {
      const r = buildGrid(selection, pins);
      if (r) placed.push(r);
    }
    if (!placed.length) {
      const r = buildGrid(selection, pins, 'firstfit');
      if (!r) return [null, 0];
      placed.push(r);
    }
    // Anneal every packing; the iters budget is split across the restarts.
    let bestg = null, bestsc = -Infinity;
    for (const r of placed) {
      let g = r.grid;
      const user = r.user;
      if (fill) {
        g = fillInitial(g, f1, f2);
        const [bg, b] = hillfill(g, user, Math.max(1500, Math.floor(iters / restarts)), f1, f2, opts, locked);
        if (bg && b > bestsc) { bestsc = b; bestg = bg; }
      } else {
        const s = scoreTotal(g, opts);
        if (s > bestsc) { bestsc = s; bestg = g; }
      }
    }
    return bestg ? [bestg, bestsc] : [null, 0];
  }

  /* ---------- harvest schedule (forward simulation) ---------- */
  /* Returns the set of day-offsets (within one planting cycle, 1-based) on
   * which a harvest occurs. For harv==1 that is just `first` (= cycle). */
  function harvestSchedule(d) {
    const s = new Set();
    if (d.harv <= 1) { s.add(d.first); return s; }
    const re = (d.cycle - d.first) / (d.harv - 1);
    for (let j = 0; j < d.harv; j++) s.add(d.first + j * re);
    return s;
  }
  function cycleText(d) {
    if (d.harv <= 1) return `ready ${d.first}d · single harvest`;
    const re = (d.cycle - d.first) / (d.harv - 1);
    return `ready ${d.first}d, +${d.harv - 1}× every ${re}d (${d.cycle}d total)`;
  }

  /* ---------- simulator ----------
   * Takes a valid layout (a 9x9 grid) and runs it forward over `horizon` days.
   * Returns the analytic steady-state yield (what the app/optimizer claims)
   * alongside a day-by-day forward simulation that accumulates actual harvests,
   * so the two can be cross-checked. */
  function simulate(grid, opts, horizon) {
    const v = validateLayout(grid);
    if (!v.valid) return { valid: false, errors: v.errors };
    const a = analyzeLayout(grid, opts);
    const total = { units: 0, income: 0 };
    const perCrop = [];
    const perCropTotals = {};
    for (const it of a.instances) {
      const d = CROP[it.sym];
      const hasH = it.got.H || it.fert === 'H';
      const hasQ = it.got.Q || it.fert === 'Q';
      const units = (hasH ? d.yldB : d.yld);
      const starChance = starChanceOf(opts, hasQ);
      const expectedValue = d.pv * (1 + starChance * 0.5);
      const perHarvest = units * expectedValue;
      const sched = harvestSchedule(d);
      let count = 0;
      for (let day = 1; day <= horizon; day++) {
        const off = ((day - 1) % d.cycle) + 1;
        if (sched.has(off)) count++;
      }
      const plantings = Math.ceil(horizon / d.cycle);
      const useStar = opts.starSeeds != null ? opts.starSeeds : DEFAULT_OPT.starSeeds;
      const seedVal = useStar && d.seedStar != null ? d.seedStar : (d.seed || 0);
      const seedCost = plantings * seedVal;
      const fertCost = (it.fert !== 'None') ? it.cells.length * FERT_PRICE[it.fert] * horizon : 0;
      const instUnits = count * units;
      const instIncome = count * perHarvest - seedCost - fertCost;
      total.units += instUnits;
      total.income += instIncome;
      perCrop.push({ sym: it.sym, cells: it.cells, harvests: count, units: instUnits, income: instIncome });
      if (!perCropTotals[it.sym]) perCropTotals[it.sym] = { units: 0, income: 0 };
      perCropTotals[it.sym].units += instUnits;
      perCropTotals[it.sym].income += instIncome;
    }
    const yieldsPerDay = {};
    for (const s in perCropTotals) yieldsPerDay[s] = perCropTotals[s].units / horizon;
    return {
      valid: true,
      horizon,
      analytic: {
        incomePerDay: a.income,
        yieldsPerDay: a.yields,
        buffCoverage: { H: a.H, Q: a.Q, W: a.W, N: a.N },
        fert: a.fert,
        fertBy: a.fertBy,
      },
      forward: {
        totalUnits: total.units,
        totalIncome: total.income,
        incomePerDay: total.income / horizon,
        yieldsPerDay,
      },
      perCrop,
    };
  }

  /* ---------- Aisen export codec ----------
   * Aisen's Palia Garden Planner (github.com/VincentAmante/palia-tools) shares a
   * full layout as a versioned save code in the ?layout= URL param. We encode our
   * 9x9 layout into that v0.5 format so an optimized layout can be opened directly
   * in Aisen's planner (https://palia-garden-planner.vercel.app/?layout=<code>).
   *
   * Format (from Aisen saveHandler.ts / gardenGrid.ts, version 0.5):
   *   <version>_D-<W>x<H>_CR-<plot><code>-<plot><code>-...[_<settings>]
   *   - version    : '0.5'
   *   - D-<W>x<H>  : total garden size in tiles
   *   - each plot  : '<startX>x<startY>' + a run-length-compressed 9-tile string
   *   - each tile  : '<cropCode>' | '<cropCode>.<fertCode>' | 'N' (empty)
   * A crop is written only at its start (top-left) tile; every other tile of its
   * footprint is 'N'. We split the 9x9 grid into nine 3x3 plots (0,0)..(6,6).
   */
  const AISEN_CROP = {
    A: 'A',   // Apple
    F: 'Bt',  // Batterfly Beans
    B: 'B',   // Blueberry
    K: 'Bk',  // Bok Choy
    r: 'C',   // Carrot
    o: 'Cr',  // Corn
    t: 'Co',  // Cotton
    C: 'Cb',  // Napa Cabbage
    n: 'O',   // Onion
    p: 'P',   // Potato
    i: 'R',   // Rice
    P: 'Pm',  // Rockhopper Pumpkin
    S: 'S',   // Spicy Pepper
    T: 'T',   // Tomato
    w: 'W',   // Wheat
  };
  // our fertilizer buff -> Aisen fertiliser code. Aisen codes: H HarvestBoost,
  // Q QualityUp, Y HydratePro, W WeedBlock. Our 'W' buff is Water Retain
  // (= HydratePro), our 'N' buff is Weed Block (= WeedBlock).
  const AISEN_FERT = { H: 'H', Q: 'Q', W: 'Y', N: 'W' };

  /* Run-length compress a plot's 9 tile strings (Aisen's compressPlotString):
   * consecutive identical tiles collapse to '<tile><count>'. */
  function compressPlotTiles(tiles) {
    if (!tiles.length) return '';
    const out = [];
    let cur = tiles[0], count = 1;
    for (let i = 1; i < tiles.length; i++) {
      if (tiles[i] === cur) count++;
      else { out.push(cur + (count > 1 ? count : '')); cur = tiles[i]; count = 1; }
    }
    out.push(cur + (count > 1 ? count : ''));
    return out.join('');
  }

  /* Encode the two settings that affect Aisen's computed numbers and map cleanly:
   * gardening level (L<n>) and star-seed use. Aisen defaults useStarSeeds to true,
   * so we only emit 'Nss' when we are NOT using star seeds; the level is emitted
   * only when non-zero. Omitted when they match Aisen's own defaults. */
  function aisenSettingsCode(opts) {
    let s = '';
    const level = normalizeLevel(opts.level);
    if (level > 0) s += 'L' + level;
    const useStar = opts.starSeeds != null ? opts.starSeeds : DEFAULT_OPT.starSeeds;
    if (!useStar) s += 'Nss';
    return s;
  }

  /* Encode a 9x9 layout into Aisen's v0.5 save code. Throws if the grid is not a
   * valid layout (validateLayout). opts supplies the fertilizer assignment and the
   * level/star-seed settings. */
  function encodeAisen(grid, opts) {
    const o = opts || DEFAULT_OPT;
    const v = validateLayout(grid);
    if (!v.valid) throw new Error('Cannot export to Aisen: ' + v.errors.join('; '));
    const a = analyzeLayout(grid, o);
    const start = new Map(); // cell index -> { crop, fert }
    for (const it of a.instances) {
      const [r, c] = it.anchor;
      start.set(r * 9 + c, {
        crop: AISEN_CROP[it.sym],
        fert: it.fert && it.fert !== 'None' ? AISEN_FERT[it.fert] : null,
      });
    }
    const plots = [];
    for (let py = 0; py < 9; py += 3) {
      for (let px = 0; px < 9; px += 3) {
        const tiles = [];
        for (let y = 0; y < 3; y++) {
          for (let x = 0; x < 3; x++) {
            const s = start.get((py + y) * 9 + (px + x));
            tiles.push(s ? (s.fert ? s.crop + '.' + s.fert : s.crop) : 'N');
          }
        }
        plots.push(px + 'x' + py + compressPlotTiles(tiles));
      }
    }
    const code = '0.5_D-9x9_CR-' + plots.join('-');
    const settings = aisenSettingsCode(o);
    return settings ? code + '_' + settings : code;
  }

  /* ---------- Aisen import codec ----------
   * Decode an Aisen v0.5 save code (the `?layout=` value from palia-tools) back
   * into our 9x9 grid. This is the inverse of encodeAisen and the mirror of
   * Aisen's own `expandPlotCode` + `GardenGridBasic.placeCrop`. Aisen writes a
   * crop only at its start (top-left) tile; every other tile of its footprint is
   * 'N', so we reconstruct the full footprint from the start tile.
   *
   * A "partially finished" plot is one with empty ('N') tiles — the 9x9 grid is
   * left with null cells there, which validateLayout and the app both accept.
   * Returns { grid, level, starSeeds }. The per-tile fertilizer Aisen carries is
   * parsed but not returned: the app stores only crop symbols and re-derives the
   * fertilizer assignment in analyzeLayout on the next Optimize.
   */
  /* Run-length decode a plot's compressed tile string (Aisen's expandPlotCode). */
  function expandPlotCode(code) {
    const tokens = code.match(/[A-Z][a-z]*(?:\.[A-Z][a-z]*)?\d*/g) || [];
    const out = [];
    for (const token of tokens) {
      const m = token.match(/^([A-Z][a-z]*(?:\.[A-Z][a-z]*)?)(\d*)$/);
      if (!m) continue;
      const count = m[2] ? parseInt(m[2], 10) : 1;
      for (let i = 0; i < Math.min(count, 1000); i++) out.push(m[1]);
    }
    return out;
  }

  /* Decode an Aisen v0.5 save code into a 9x9 grid. Throws with a readable
   * message on an unsupported version, malformed section, unknown crop code,
   * overlapping/out-of-bounds crop, or a plot dimension other than 9x9. */
  function decodeAisen(code) {
    if (typeof code !== 'string' || !code) throw new Error('Empty Aisen save code');
    const parts = code.split('_');
    const version = (parts[0] || '').replace(/^v/, '');
    if (version !== '0.5') throw new Error(`Unsupported Aisen save version '${version || '(none)'}' (only 0.5 is supported)`);
    const dimension = parts[1] || '';
    const cropInfo = parts[2] || '';
    const settings = parts.slice(3).join('_');
    // Aisen trims empty edge rows/columns (trimGarden), so a partially finished
    // plot can have a dimension smaller than 9x9 (e.g. D-3x3, D-9x3). Accept any
    // WxH; crops are placed into our 9x9 grid at their (trimmed) coordinates and
    // are rejected if they would extend past the 9x9 plot.
    const dm = dimension.match(/^D-(\d+)x(\d+)$/);
    if (!dm) throw new Error(`Invalid Aisen dimension '${dimension}'`);
    const plots = cropInfo.split('-');
    if (plots[0] !== 'CR') throw new Error('Invalid Aisen crop section');
    const rev = Object.fromEntries(Object.entries(AISEN_CROP).map(([s, c]) => [c, s]));
    const grid = Array.from({ length: 9 }, () => Array(9).fill(null));
    const filled = new Set();
    for (const p of plots.slice(1)) {
      const m = p.match(/^(\d+)x(\d+)(.*)$/);
      if (!m) throw new Error(`Invalid Aisen plot '${p}'`);
      const px = +m[1], py = +m[2];
      if (px > 9 || py > 9) throw new Error(`Aisen plot at ${px}x${py} is out of bounds`);
      const tiles = expandPlotCode(m[3]);
      if (tiles.length !== 9) throw new Error(`Aisen plot ${px}x${py} must decode to 9 tiles (got ${tiles.length})`);
      for (let i = 0; i < 9; i++) {
        const r = py + Math.floor(i / 3), c = px + (i % 3);
        if (r >= 9 || c >= 9) throw new Error(`Aisen tile at ${r},${c} is out of bounds`);
        const key = r * 9 + c;
        const tm = tiles[i].match(/^([A-Z][a-z]*)(?:\.([A-Z][a-z]*))?$/);
        if (!tm) throw new Error(`Invalid Aisen tile '${tiles[i]}'`);
        const cropCode = tm[1];
        if (filled.has(key)) {
          // An already-filled tile must be an empty 'N' (the rest of a crop's
          // footprint); a crop code here would be a superimposition.
          if (cropCode !== 'N') throw new Error(`Overlapping crops at ${r},${c}`);
          continue;
        }
        if (cropCode === 'N') { filled.add(key); continue; }
        const sym = rev[cropCode];
        if (!sym) throw new Error(`Unknown Aisen crop code '${cropCode}'`);
        const [h, w] = CROP[sym].sz;
        if (r + h > 9 || c + w > 9) throw new Error(`${CROP[sym].name} at ${r},${c} exceeds the 9x9 plot`);
        for (let dr = 0; dr < h; dr++) for (let dc = 0; dc < w; dc++) {
          const rr = r + dr, cc = c + dc;
          if (grid[rr][cc] != null) throw new Error(`Overlapping crops at ${rr},${cc}`);
          grid[rr][cc] = sym;
          filled.add(rr * 9 + cc);
        }
      }
    }
    // settings: L<level> (gardening level), Nss (star seeds OFF; Aisen defaults ON)
    const levelMatch = settings.match(/L(\d+)/);
    const level = levelMatch ? +levelMatch[1] : null;
    const starSeeds = !settings.includes('Nss');
    return { grid, level, starSeeds };
  }

  return {
    CROP, SYMS, FILL, PROVIDERS, FERTBUFFS, GROUPS, RANK_W, DEFAULT_OPT,
    groupSyms, initShares, shareOf, cropBias, buffWeights, makeOpts, normalizeBuffOrder, normalizeLevel, starChanceOf,
    buildInstances, analyzeLayout, scoreFull, scoreTotal,
    analyze: analyzeLayout,
    validateLayout,
    canPlace, localBuff, buildGrid, fillInitial,
    hillfill, optimizeSynergy,
    harvestSchedule, cycleText, simulate,
    encodeAisen, AISEN_CROP, AISEN_FERT,
    decodeAisen, expandPlotCode,
  };
});
