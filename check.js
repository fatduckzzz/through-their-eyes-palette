/* check.js: the chart check the page runs, in one place so that it can be tested outside the browser with exactly the same code.

   1. Colours     analyse.js finds them (sensitive settings by default).
   2. First rule  analyse.js flags pairs of strongly coloured marks (the rule the audits froze).
   3. Every pair  of colours that mark data, strongly coloured or not (muted colours, greys, black and white count when they fill
                  bars, areas, dots or a curved line), is then judged by the strict criteria of clash.js for all three types:
                    confirmed  both colours are real colours of the chart, clearly different in typical vision, near-identical under two simulation models
                    borderline flagged by the first rule but not confirmed, or close under both models without reaching the limit
                    everyone   already close in typical vision
                    fades      a mark that becomes near-identical to the background
   4. Heads-up    pairs that only a narrow shade step keeps apart.

   The strict criteria are the pre-registered ones; judging every pair, the mark test for muted colours and greys, and the thin-line test
   were added later (post hoc) after tests on synthetic charts with known colours showed what the earlier version missed.
   ES5. Browser global TTECheck; make(CVD, CVDAnalyse, TTEClash, TTERepair). */
var TTECheck = (function () {
  'use strict';

  /* lower noise floors than the audited settings, shades of one hue kept as separate colours, and a colour that fills real area never
     taken for a faded version of another (a grey bar on white is not 50% black text, a light blue area is not a faded dark blue one) */
  var SENS = { MIN_BIN_SHARE: 0.0001, MIN_SHARE: 0.0001, HUE_MERGE_DEG: 0, RAY_KEEP_SHARE: 0.0025 };
  /* gates opened to obtain a record (position, contact) for every pair of colours; the judging is done here */
  var OPEN = { ORIGINAL_CHROMA_MIN: -1, SIM_CHROMA_MAX: 1e9, SIM_LIGHT_SAFE: 1e9, SIM_DE_MAX: 1e9, MIN_DE_LOSS: -1e9, CATEGORICAL_CHROMA: -1 };
  /* our own cut-offs, not validated against readers */
  var M = {
    CHROMATIC: 18,        // CIELAB chroma above which a colour is a category colour (the audited line)
    BG_NEAR: 5,           // a muted colour this close (CIEDE2000) to the background is a tint of it
    FILL_SHARE: 0.002,    // share of the image a muted colour must fill in solid pieces
    DOTS: 8,              // or: this many round dots
    CURVE_SPAN: 0.2,      // or: one curved line spanning this share of the width
    SOLID: 0.4,           // a colour with this share of its pixels inside solid patches is a fill; below it, it is checked as a thin colour
    ZONE: 0.95,           // a colour with this share of its pixels in the header or footer zone is decoration
    ZONE_LOGO: 0.6,       // so is one whose solid patches all sit there and which has this share of its pixels there (a logo plus stray edges)
    INK: 0.75,            // a colour without solid patches that runs along black ink this often is the coloured fringe of lettering
    INK_MAX: 70,          // (black ink: no channel above this)
    LIGHT_BG: 180,        // (a light background: every channel above this)
    PANEL: 0.2,           // a colour covering this share of the image is a plot panel, not a mark that others can be an edge of
    EDGE: 0.6,            // a thin colour hugging filled areas this often, and being a shade or mixture of them, is their outline or edge
    HUG: 0.2,             // (the areas counted as hugged: each near this share of its pixels)
    SHADE_DEG: 20,        // a shade: hue this close to a hugged area
    MIX_DIST: 30,         // a mixture: this close (RGB) to the line between two of background, hugged areas, black and white
    HALO: 0.7,            // a thin colour hugging a stronger colour of the same hue this often is its halo
    SOLID_MUTED: 0.3,     // muted colours need this share of solid pixels (letters do not have it), unless they draw a curve
    HAIR_TOTAL: 120,      // a hairline colour needs this many pixels ...
    HAIR_SPAN: 0.1,       // ... and one connected stroke this long (share of the longer side)
    VARIANT_DE: 12,       // a thin colour this close (CIEDE2000) to a bigger one of the same hue, and lying along it, is a shade of that mark
    VARIANT_SHARE: 0.5,
    VARIANT_HUG: 0.6,
    SMOOTH: 6,            // a pixel lies inside a smooth run when no neighbour differs by more than this (RGB, any channel)
    SHADED_PART: 0.6,     // two colours of one hue are one shaded fill when this share of one's smooth pixels sit in runs that also hold the other
    SHADED_MIN: 20,       // (a run counts as holding a colour from this many pixels)
    SHADED_SMOOTH: 0.15,  // (and the colour needs this share of its own pixels inside smooth runs)
    NEUTRAL: 8,           // chroma up to which a colour has no usable hue: greys only shade into greys
    BG_SHADE: 15,         // a background gradient: a colour this close (CIEDE2000) to the background and in one smooth run with it
    SHADED_PAIR: 0.5,     // two fills of which one is shaded are a confirmed pair when this share of their area pairings merge
    NEAR_DL: 24
  };

  function make(CVD, A, Clash, Repair) {
    var REP = Repair.make(CVD, A.CONFIG, Clash);

    function withConfig(over, fn) {
      var C = A.CONFIG, save = {}, k;
      for (k in over) { save[k] = C[k]; C[k] = over[k]; }
      try { return fn(); } finally { for (k in over) C[k] = save[k]; }
    }
    function merge(a, b) { var o = {}, k; for (k in a) o[k] = a[k]; for (k in b) o[k] = b[k]; return o; }
    function key(f) { return [f.hexA, f.hexB].sort().join('|'); }
    function lab(c) { return CVD.rgb2lab(c[0], c[1], c[2]); }
    function chroma(c) { var l = lab(c); return Math.sqrt(l[1] * l[1] + l[2] * l[2]); }

    function maskOf(I, rgb) {
      var d = I.data, n = I.width * I.height, tol = Clash.CRIT.TOL, m = new Uint8Array(n), i, p;
      for (i = 0, p = 0; i < n; i++, p += 4) if (Math.abs(d[p] - rgb[0]) <= tol && Math.abs(d[p + 1] - rgb[1]) <= tol && Math.abs(d[p + 2] - rgb[2]) <= tol) m[i] = 1;
      return m;
    }
    function dilate(I, mask, r) {
      var W = I.width, H = I.height, out = new Uint8Array(W * H), i, x, y, dx, dy;
      for (i = 0; i < W * H; i++) {
        if (!mask[i]) continue;
        x = i % W; y = (i - x) / W;
        for (dy = -r; dy <= r; dy++) for (dx = -r; dx <= r; dx++) if (x + dx >= 0 && x + dx < W && y + dy >= 0 && y + dy < H) out[(y + dy) * W + x + dx] = 1;
      }
      return out;
    }
    /* connected pieces of a mask; diagonal = true also joins pixels that touch at a corner (thin slanted lines) */
    function pieces(I, mask, diagonal) {
      var W = I.width, H = I.height, n = W * H, seen = new Uint8Array(n), stack = new Int32Array(n), out = [], i;
      var dx = diagonal ? [-1, 1, 0, 0, -1, -1, 1, 1] : [-1, 1, 0, 0], dy = diagonal ? [0, 0, -1, 1, -1, 1, -1, 1] : [0, 0, -1, 1];
      for (i = 0; i < n; i++) {
        if (!mask[i] || seen[i]) continue;
        var sp = 0, area = 0, x0 = W, x1 = 0, y0 = H, y1 = 0, rows = {}, cols = {};
        stack[sp++] = i; seen[i] = 1;
        while (sp) {
          var q = stack[--sp], x = q % W, y = (q - x) / W, k; area++;
          rows[y] = (rows[y] || 0) + 1; cols[x] = (cols[x] || 0) + 1;
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
          for (k = 0; k < dx.length; k++) {
            var nx = x + dx[k], ny = y + dy[k]; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            var r = ny * W + nx; if (mask[r] && !seen[r]) { seen[r] = 1; stack[sp++] = r; }
          }
        }
        if (area >= 8) {
          var bw = x1 - x0 + 1, bh = y1 - y0 + 1, line = 0, r2;
          for (r2 in rows) if (rows[r2] >= 0.5 * bw) line += rows[r2];
          for (r2 in cols) if (cols[r2] >= 0.5 * bh) line += cols[r2];
          out.push({ area: area, w: bw, h: bh, straight: Math.min(1, line / area) });
        }
      }
      return out;
    }

    /* the background: the colour that covers most of the image border; if none covers 30% of it, the most common colour */
    function backgroundOf(I, colours) {
      var W = I.width, H = I.height, d = I.data, t = Math.max(2, Math.round(Math.min(W, H) * 0.02)), hit = colours.map(function () { return 0; }), total = 0, x, y, i;
      for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
        if (x >= t && x < W - t && y >= t && y < H - t) { x = W - t - 1; continue; }
        var p = (y * W + x) * 4; total++;
        for (i = 0; i < colours.length; i++) { var c = colours[i].rgb; if (Math.abs(d[p] - c[0]) <= 12 && Math.abs(d[p + 1] - c[1]) <= 12 && Math.abs(d[p + 2] - c[2]) <= 12) { hit[i]++; break; } }
      }
      var best = -1; for (i = 0; i < colours.length; i++) if (best < 0 || hit[i] > hit[best]) best = i;
      if (best >= 0 && hit[best] >= 0.3 * total) return colours[best];
      return colours.reduce(function (m, c) { return !m || c.share > m.share ? c : m; }, null);
    }

    /* share of the pixels of mask that have black ink within two pixels */
    function alongInk(I, mask) {
      var W = I.width, H = I.height, d = I.data, seen = 0, hit = 0, i, dx, dy;
      for (i = 0; i < W * H; i++) {
        if (!mask[i]) continue;
        seen++;
        var x = i % W, y = (i - x) / W, found = false;
        for (dy = -2; dy <= 2 && !found; dy++) for (dx = -2; dx <= 2; dx++) {
          if (x + dx < 0 || x + dx >= W || y + dy < 0 || y + dy >= H) continue;
          var p = ((y + dy) * W + x + dx) * 4;
          if (d[p] <= M.INK_MAX && d[p + 1] <= M.INK_MAX && d[p + 2] <= M.INK_MAX) { found = true; break; }
        }
        if (found) hit++;
      }
      return seen ? hit / seen : 0;
    }

    /* measurements shared by the tests below, computed once per image and only when needed */
    function sceneOf(I, colours, bg) {
      var W = I.width, H = I.height, n = W * H, d = I.data, tol = Clash.CRIT.TOL, k = colours.length;
      var owner = null, inner = null;
      function ownerMap() {                                   /* for each pixel: 1 + the first colour it is close to, or 0 */
        if (owner) return owner;
        owner = new Uint8Array(n);
        for (var i = 0, p = 0; i < n; i++, p += 4) for (var c = 0; c < k; c++) {
          var x = colours[c].rgb;
          if (Math.abs(d[p] - x[0]) <= tol && Math.abs(d[p + 1] - x[1]) <= tol && Math.abs(d[p + 2] - x[2]) <= tol) { owner[i] = c + 1; break; }
        }
        return owner;
      }
      function innerMap() {                                   /* pixels inside a solid patch of a colour that is neither background nor panel */
        if (inner) return inner;
        var o = ownerMap(), count = new Int32Array(k + 1), x, y, i;
        inner = new Uint8Array(n);
        for (y = 1; y < H - 1; y++) for (x = 1; x < W - 1; x++) { i = y * W + x; var v = o[i]; if (v && o[i - 1] === v && o[i + 1] === v && o[i - W] === v && o[i + W] === v) { inner[i] = v; count[v]++; } }
        for (i = 0; i < n; i++) { var w = inner[i]; if (w && (count[w] < 100 || colours[w - 1].hex === bg.hex || colours[w - 1].share >= M.PANEL)) inner[i] = 0; }
        return inner;
      }
      /* of the listed pixels: the share with a label (map value passing keep) within r pixels, and that share for each label */
      function hugging(points, r, map, keep) {
        var per = {}, hit = 0, j, dx, dy;
        for (j = 0; j < points.length; j++) {
          var i = points[j], x = i % W, y = (i - x) / W, found = null;
          for (dy = -r; dy <= r; dy++) {
            if (y + dy < 0 || y + dy >= H) continue;
            for (dx = -r; dx <= r; dx++) {
              if (x + dx < 0 || x + dx >= W) continue;
              var v = map[i + dy * W + dx];
              if (v && (!found || !found[v]) && keep(v)) { found = found || {}; found[v] = 1; }
            }
          }
          if (found) { hit++; for (var k2 in found) per[k2] = (per[k2] || 0) + 1; }
        }
        var m = points.length || 1; for (var k3 in per) per[k3] /= m;
        return { any: hit / m, per: per };
      }
      return { ownerMap: ownerMap, innerMap: innerMap, hugging: hugging };
    }

    function hueOf(l) { return Math.atan2(l[2], l[1]) * 180 / Math.PI; }
    /* is rgb a darker or lighter shade of one of the areas, or a mixture of two of: those areas, the background, black, white? */
    function derived(rgb, areas, bg) {
      var me = lab(rgb);
      if (areas.some(function (x) { var o = lab(x), dh = Math.abs(hueOf(o) - hueOf(me)); if (dh > 180) dh = 360 - dh; return chroma(x) > M.CHROMATIC && chroma(rgb) > M.CHROMATIC && dh <= M.SHADE_DEG; })) return true;
      var ends = areas.concat([bg, [0, 0, 0], [255, 255, 255]]), i, j;
      for (i = 0; i < ends.length; i++) for (j = i + 1; j < ends.length; j++) {
        var a = ends[i], b = ends[j], v = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], dd = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
        if (dd < 900) continue;
        var t = ((rgb[0] - a[0]) * v[0] + (rgb[1] - a[1]) * v[1] + (rgb[2] - a[2]) * v[2]) / dd;
        if (t > 0.08 && t < 0.92 && dist([a[0] + t * v[0], a[1] + t * v[1], a[2] + t * v[2]], rgb) <= M.MIX_DIST) return true;
      }
      return false;
    }
    function dist(a, b) { var x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2]; return Math.sqrt(x * x + y * y + z * z); }

    /* is this colour really painted on the chart as a mark? Not a header or footer decoration, an edge blend, an outline, a halo
       or a speck. Clip art and photographs cannot be told from marks this way; the page says so. */
    function realness(I, rgb, ctx, s) {
      var C = Clash.CRIT, W = I.width, H = I.height;
      if (s.band) return { ok: false, why: 'band' };
      var mask = maskOf(I, rgb), top = 0, bottom = 0, solid = 0, solidZone = 0, i, topEnd = Math.round(H * C.BAND_TOP) * W, bottomStart = (H - Math.round(H * C.BAND_BOTTOM)) * W;
      for (i = 0; i < W * H; i++) {
        if (!mask[i]) continue;
        var zone = i < topEnd || i >= bottomStart, x = i % W;
        if (i < topEnd) top++; if (i >= bottomStart) bottom++;
        if (x > 0 && x < W - 1 && i >= W && i < W * H - W && mask[i - 1] && mask[i + 1] && mask[i - W] && mask[i + W]) { solid++; if (zone) solidZone++; }
      }
      if (s.total && (top / s.total >= M.ZONE || bottom / s.total >= M.ZONE)) return { ok: false, why: 'zone' };
      if (solid >= C.FLAT_MIN && solidZone >= M.ZONE * solid && (top + bottom) >= M.ZONE_LOGO * s.total) return { ok: false, why: 'zone' };
      /* (asked on light backgrounds only: on a dark one the background itself would pass for ink) */
      if (s.total && solid < 0.02 * s.total && Math.min(ctx.bg.rgb[0], ctx.bg.rgb[1], ctx.bg.rgb[2]) > M.LIGHT_BG && Math.max(rgb[0], rgb[1], rgb[2]) > M.INK_MAX + 40 && alongInk(I, mask) >= M.INK) return { ok: false, why: 'lettering' };
      if (s.flat >= C.FLAT_MIN && s.flat >= M.SOLID * s.total) return { ok: true, why: 'flat' };
      if (s.total < M.HAIR_TOTAL) return s.flat >= C.FLAT_MIN ? { ok: true, why: 'flat' } : { ok: false, why: 'tiny' };

      /* a thin or mostly unsolid colour: several ways it can be something other than a mark */
      var scene = ctx.scene(), inner = scene.innerMap(), cols = ctx.colours;
      function otherFill(v) { return Math.max(Math.abs(cols[v - 1].rgb[0] - rgb[0]), Math.abs(cols[v - 1].rgb[1] - rgb[1]), Math.abs(cols[v - 1].rgb[2] - rgb[2])) > 24; }
      /* a sample of the colour's pixels is enough for these shares */
      var points = [], step = Math.max(1, Math.floor(s.total / 1200)), count = 0, p2;
      for (p2 = 0; p2 < W * H; p2++) if (mask[p2] && !(count++ % step)) points.push(p2);
      var near = scene.hugging(points, 4, inner, otherFill);
      if (near.any >= M.EDGE) {
        var hugged = Object.keys(near.per).filter(function (v) { return near.per[v] >= M.HUG; }).map(function (v) { return cols[v - 1].rgb; });
        if (derived(rgb, hugged, ctx.bg.rgb)) return { ok: false, why: 'edge' };
      }
      if (s.flat < 0.1 * s.total) {
        var me = lab(rgb), own = scene.ownerMap();
        var strong = cols.map(function (c) {
          var other = lab(c.rgb), dh = Math.abs(hueOf(other) - hueOf(me)); if (dh > 180) dh = 360 - dh;
          return c.hex !== ctx.bg.hex && c.share * W * H >= 1.3 * s.total && chroma(c.rgb) > M.CHROMATIC && dh < 25 && dist(c.rgb, ctx.bg.rgb) > dist(rgb, ctx.bg.rgb) + 40;
        });
        if (strong.indexOf(true) >= 0 && scene.hugging(points, 3, own, function (v) { return strong[v - 1]; }).any >= M.HALO) return { ok: false, why: 'halo' };
      }
      var longer = Math.max(W, H), strokes = null;
      function stroke(span) {
        /* a hairline keeps its pure colour only here and there, so small gaps along the stroke are bridged before measuring it */
        strokes = strokes || pieces(I, dilate(I, mask, 3), true);
        return strokes.some(function (p) { return Math.max(p.w, p.h) >= span * longer; });
      }
      if (s.flat >= C.FLAT_MIN) return { ok: true, why: 'flat' };
      var others = ctx.partners().filter(function (x) { return dist(x, rgb) > 8; });
      if (Clash.isBlend(rgb, others)) return { ok: false, why: 'blend' };
      if (s.total >= C.THIN_TOTAL) return { ok: true, why: 'thin' };
      if (stroke(M.HAIR_SPAN)) return { ok: true, why: 'hairline' };
      return { ok: false, why: 'tiny' };
    }

    /* does a muted colour, grey, black or white draw data (and not only text, gridlines, axes or frames)? */
    function drawsData(I, rgb, s) {
      var mask = maskOf(I, rgb), ps = pieces(I, mask, false), filled = 0, dots = 0;
      if (s.flat >= M.SOLID_MUTED * s.total) {
        ps.forEach(function (p) {
          var fill = p.area / (p.w * p.h), lo = Math.min(p.w, p.h), hi = Math.max(p.w, p.h);
          if (p.area >= 400 && lo >= 5 && fill >= 0.45) filled += p.area;
          if (p.area >= 20 && p.area < 2000 && lo >= 5 && hi <= 1.4 * lo && fill >= 0.6 && fill <= 0.92) dots++;
        });
        if (filled >= M.FILL_SHARE * I.width * I.height || dots >= M.DOTS) return true;
      }
      return pieces(I, mask, true).some(function (p) { return p.w >= M.CURVE_SPAN * I.width && p.h >= 12 && p.area / (p.w * p.h) < 0.35 && p.area / p.w <= 10 && p.straight < 0.5; });
    }

    function run(data, w, h, ref, sensitive) {
      var I = { data: data, width: w, height: h }, D = { data: data };
      function go(over) { return withConfig(over, function () { return A.run(D, w, h, ref); }); }
      var mode = sensitive ? SENS : {};
      var base = go(mode), counted = sensitive ? go({}) : base;
      var res = { colours: base.colours, findings: [], borderline: [], everyone: [], fades: [], near: [], soft: [], allFindings: [],
        dropped: { obvious: 0, artefact: 0 }, categoricalCount: base.categoricalCount, colourOverloaded: counted.colourOverloaded, dataColours: 0, background: null, sensitive: !!sensitive };
      if (!base.colours.length) return res;
      var full = go(merge(mode, OPEN));

      var bg = backgroundOf(I, base.colours), info = {}, mix = null, scene = null;
      res.background = bg.hex;
      var ctx = { bg: bg, colours: base.colours, partners: partners, scene: function () { return scene || (scene = sceneOf(I, base.colours, bg)); } };
      /* the colours an edge pixel can be a mixture of: coloured ones, and greys that fill real area. Hairline greys (gridlines, axes) are
         themselves mixtures, and counting them as ingredients would explain away real thin colours */
      function partners() {
        return mix || (mix = base.colours.filter(function (c) { var x = colour(c.hex, c.rgb); return x.isBg || x.chromatic || x.support().flat >= Clash.CRIT.FLAT_MIN; })
          .map(function (c) { return c.rgb; }));
      }
      function colour(hex, rgb) {
        var c = info[hex];
        if (c) return c;
        c = info[hex] = { hex: hex, rgb: rgb, isBg: hex === bg.hex, chromatic: chroma(rgb) > M.CHROMATIC, labs: Clash.labsOf(CVD, rgb) };
        var r = null, mk = null, sh, sup = null, sm = null;
        c.support = function () { return sup || (sup = Clash.support(I, rgb)); };
        c.real = function () { return r || (r = realness(I, rgb, ctx, c.support())); };
        c.small = function () { return sm !== null ? sm : (sm = Clash.smallMarks(I, rgb)); };
        c.mark = function () {
          if (mk === null) mk = c.chromatic ? true : !c.isBg && Clash.de2000(c.labs.lab, lab(bg.rgb)) >= M.BG_NEAR && drawsData(I, rgb, c.support());
          return mk;
        };
        c.shape = function () { return sh !== undefined ? sh : (sh = Clash.markShape(I, rgb)); };
        return c;
      }
      base.colours.forEach(function (c) { var x = colour(c.hex, c.rgb); c.chromatic = x.chromatic; c.isBg = x.isBg; c.data = !x.isBg && x.mark() && x.real().ok; c.why = x.isBg ? 'background' : x.real().why; });
      variants(I, base.colours, info, ctx);
      var shaded = shadings(I, base.colours, info, bg);
      var data_ = base.colours.filter(function (c) { return c.data; });
      res.dataColours = data_.length;
      /* "N colours are carrying category information" counts the colours that mark data, not every shade the finder kept apart */
      res.categoricalCount = data_.length;
      res.colourOverloaded = counted.colourOverloaded && res.categoricalCount > A.CONFIG.CATEGORICAL_MAX;

      var first = {}; base.findings.forEach(function (f) { first[key(f)] = f; });
      var across = {}, area = {}, whole = {};                           // pairs of fills of which at least one is shaded
      base.colours.forEach(function (c) { area[c.hex] = c.share; var s = shaded[c.hex]; if (s) whole[s] = (whole[s] || 0) + c.share; });
      function confirm(g, j, f1) {
        var f = {}, k, src = f1 || g;
        for (k in src) f[k] = src[k];
        f.second = !f1; f.muted = !info[f.hexA].chromatic || !info[f.hexB].chromatic; f.orig00 = j.orig;
        f.tier = 'confirmed'; f.types = j.types; f.d = j.d;
        f.severity = f1 ? f1.severity : (j.d.b < 7 && j.d.m < 7 ? 'high' : 'moderate');
        res.findings.push(f);
      }
      full.findings.forEach(function (g) {
        var a = colour(g.hexA, g.a), b = colour(g.hexB, g.b), f1 = first[key(g)];
        if (!a.chromatic && !b.chromatic) return;                       // colour vision takes nothing from two greys
        var j = Clash.judgeLabs(a.labs, b.labs);
        if (shaded[a.hex] || shaded[b.hex]) {                           // shaded fills are judged as wholes
          var ra = shaded[a.hex] || a.hex, rb = shaded[b.hex] || b.hex, stands = a.hex === ra && b.hex === rb;
          if (ra === rb) return;
          if (ra === bg.hex || rb === bg.hex) { if (!stands) return; }
          else {
            if ((a.variant && !shaded[a.hex]) || (b.variant && !shaded[b.hex])) return;
            if (j.tier === 'confirmed') {
              if (!a.mark() || !b.mark() || !a.real().ok || !b.real().ok) return;
              var k2 = [ra, rb].sort().join('|'), x = across[k2] || (across[k2] = { merged: 0, all: (whole[ra] || area[ra]) * (whole[rb] || area[rb]), best: null });
              var rank = (stands ? 0 : 1000) + j.d.b + j.d.m;
              x.merged += area[a.hex] * area[b.hex];
              if (!x.best || rank < x.best.rank) x.best = { g: g, j: j, f1: f1, rank: rank };
              return;
            }
            if (!stands) return;
          }
        }
        if (a.isBg || b.isBg) {                                         // a mark against the background
          var m = a.isBg ? b : a, back = a.isBg ? a : b;
          if (j.tier === 'confirmed' && m.mark() && m.real().ok) res.fades.push({ hexA: m.hex, hexB: back.hex, a: m.rgb, b: back.rgb, types: j.types, d: j.d, orig: j.orig, tier: 'fades' });
          return;
        }
        if (!f1 && !j.tier) return;
        if (a.variant || b.variant) return;                             // spoken for by the bigger colour it is a shade of
        if (!a.mark() || !b.mark()) return;
        if (!a.real().ok || !b.real().ok) { if (f1) res.dropped.artefact++; return; }
        var f = {}, k, src = f1 || g;
        for (k in src) f[k] = src[k];
        f.second = !f1;
        f.muted = !a.chromatic || !b.chromatic;
        f.orig00 = j.orig;
        if (j.tier === 'confirmed') {
          f.tier = 'confirmed'; f.types = j.types; f.d = j.d;
          f.severity = f1 ? f1.severity : (j.d.b < 7 && j.d.m < 7 ? 'high' : 'moderate');
          res.findings.push(f);
        } else if (f1) {
          if (!j.types.length && j.tier !== 'close' && Clash.obvious(a.labs, b.labs, f1.types)) { res.dropped.obvious++; return; }
          f.tier = 'borderline'; if (j.closeTypes.length) f.types = j.closeTypes;
          res.borderline.push(f);
        } else if (j.tier === 'close') {
          f.tier = 'borderline'; f.types = j.closeTypes; res.borderline.push(f);
        } else if (j.tier === 'everyone' && !f.muted) {
          f.tier = 'everyone'; f.origDE00 = j.orig; f.fix = null; res.everyone.push(f);
        }
      });

      /* two fills of which at least one is shaded: a confirmed pair when most of what they paint merges (by area), a closer call when only
         some of their shades do */
      Object.keys(across).forEach(function (k2) {
        var x = across[k2], b = x.best;
        res.borderline = res.borderline.filter(function (f) { return [shaded[f.hexA] || f.hexA, shaded[f.hexB] || f.hexB].sort().join('|') !== k2; });
        if (x.merged >= M.SHADED_PAIR * x.all) { confirm(b.g, b.j, b.f1); res.findings[res.findings.length - 1].shaded = true; return; }
        var src = b.f1 || b.g, f = {}, k;
        for (k in src) f[k] = src[k];
        f.second = !b.f1; f.shaded = true; f.tier = 'borderline'; f.types = b.j.types; f.d = b.j.d; f.orig00 = b.j.orig;
        f.muted = !info[f.hexA].chromatic || !info[f.hexB].chromatic;
        res.borderline.push(f);
      });

      /* shapes, the mildest form, and a one-colour suggestion that is checked against every other mark colour */
      res.findings.concat(res.borderline).forEach(function (f) {
        var a = info[f.hexA], b = info[f.hexB], sa = a.shape(), sb = b.shape();
        f.markShape = sa === 'bar' || sb === 'bar' ? 'bar' : sa === 'line' || sb === 'line' ? 'line' : sa === 'point' || sb === 'point' ? 'point' : null;
        f.mildest = null; f.fix = null;
        if (f.tier !== 'confirmed') return;
        f.types.forEach(function (t) {
          var v = Clash.mildestSeverity(a.rgb, b.rgb, t, lab);
          if (v != null && (f.mildest == null || v < f.mildest.sev)) f.mildest = { sev: v, type: t };
        });
        f.fix = safeFix(a, b, f.types, data_, bg);
      });

      res.findings.sort(function (p, q) {
        if (p.severity !== q.severity) return p.severity === 'high' ? -1 : 1;
        if (p.touching !== q.touching) return p.touching ? -1 : 1;
        return (p.d.b + p.d.m) - (q.d.b + q.d.m);
      });
      res.borderline.sort(function (p, q) { return (p.second ? 1 : 0) - (q.second ? 1 : 0); });
      res.everyone.sort(function (p, q) { return p.origDE00 - q.origDE00; });
      res.everyone = res.everyone.slice(0, 4);
      res.fades.sort(function (p, q) { return (p.d.b + p.d.m) - (q.d.b + q.d.m); });
      res.fades = res.fades.slice(0, 4);
      res.allFindings = res.findings.concat(res.borderline, res.everyone, res.fades);
      headsUp(I, res, info);
      return res;
    }

    /* compression and soft edges paint one line in two or three close shades: keep the biggest, and let it speak for the others */
    function variants(I, colours, info, ctx) {
      var list = colours.filter(function (c) { return c.data; }).sort(function (p, q) { return q.share - p.share; });
      list.forEach(function (c, i) {
        var x = info[c.hex], s = x.support();
        if (s.flat >= M.SOLID * s.total) return;
        for (var j = 0; j < i; j++) {
          var p = list[j], y = info[p.hex];
          if (y.variant || c.share >= M.VARIANT_SHARE * p.share || Clash.de2000(x.labs.lab, y.labs.lab) >= M.VARIANT_DE) continue;
          var dh = Math.abs(hueOf(x.labs.lab) - hueOf(y.labs.lab)); if (dh > 180) dh = 360 - dh;
          if (dh > M.SHADE_DEG) continue;
          var mask = maskOf(I, c.rgb), points = [], step = Math.max(1, Math.floor(s.total / 1200)), n = 0, k;
          for (k = 0; k < mask.length; k++) if (mask[k] && !(n++ % step)) points.push(k);
          if (ctx.scene().hugging(points, 3, ctx.scene().ownerMap(), function (v) { return colours[v - 1].hex === p.hex; }).any < M.VARIANT_HUG) continue;
          x.variant = p.hex; c.variant = p.hex; c.data = false; c.why = 'shade of ' + p.hex;
          return;
        }
      });
    }

    /* A shaded fill (a gradient, a 3D-style bar, a shaded background) paints one thing in a run of light and dark colours. Colours of one
       hue that sit together in such smooth runs are read as one fill, stood for by the shade that covers the most of it. Shades with a hard
       edge between them (two flat series in a light and a dark blue, or the flat side face of a 3D block) are left as separate colours.
       Returns, for every shade of a fill (the standing one included), the hex of the colour that stands for it. */
    function shadings(I, colours, info, bg) {
      var out = {}, list = colours.filter(function (c) { return c.hex === bg.hex || c.data; }).sort(function (p, q) { return (q.hex === bg.hex) - (p.hex === bg.hex) || q.share - p.share; });
      var labs = list.map(function (c) { return info[c.hex].labs.lab; });
      function sameHue(i, j) {
        var ci = Math.sqrt(labs[i][1] * labs[i][1] + labs[i][2] * labs[i][2]), cj = Math.sqrt(labs[j][1] * labs[j][1] + labs[j][2] * labs[j][2]);
        if (ci <= M.NEUTRAL || cj <= M.NEUTRAL) return ci <= M.CHROMATIC && cj <= M.CHROMATIC;
        var dh = Math.abs(hueOf(labs[i]) - hueOf(labs[j])); if (dh > 180) dh = 360 - dh;
        return dh <= M.SHADE_DEG;
      }
      function may(h, i) { return sameHue(h, i) && (list[h].hex !== bg.hex || Clash.de2000(labs[h], labs[i]) < M.BG_SHADE); }
      var any = list.some(function (c, i) { for (var h = 0; h < i; h++) if (may(h, i)) return true; return false; });
      if (!any) return out;

      var runs = smoothRuns(I, list);
      function together(i, h) {
        var mine = 0, shared = 0, r;
        for (r in runs.per[i]) { mine += runs.per[i][r]; if ((runs.per[h][r] || 0) >= M.SHADED_MIN) shared += runs.per[i][r]; }
        return mine >= M.SHADED_MIN && mine >= M.SHADED_SMOOTH * runs.owned[i] && shared >= M.SHADED_PART * mine;
      }
      var fams = [];
      list.forEach(function (c, i) {
        for (var f = 0; f < fams.length; f++) if (may(fams[f][0], i) && together(i, fams[f][0])) { fams[f].push(i); return; }
        fams.push([i]);
      });
      fams.forEach(function (fam) {
        if (fam.length < 2) return;
        var stand = fam[0];                                           // the shade that covers the most (the list is in that order)
        fam.forEach(function (i) {
          var c = list[i];
          out[c.hex] = list[stand].hex;
          if (i === stand) return;
          c.variant = list[stand].hex; info[c.hex].variant = list[stand].hex; c.data = false;
          c.why = (list[stand].hex === bg.hex ? 'background shading' : 'shading of ' + list[stand].hex);
        });
      });
      return out;
    }
    /* connected runs of smooth pixels (no neighbour differs by more than SMOOTH: the pixels along a hard or anti-aliased edge are not),
       and for each listed colour how many of its pixels each run holds */
    function smoothRuns(I, list) {
      var W = I.width, H = I.height, n = W * H, d = I.data, tol = Clash.CRIT.TOL, smooth = new Uint8Array(n), i, x, y;
      function near(i1, i2) { var p = i1 * 4, q = i2 * 4; return Math.abs(d[p] - d[q]) <= M.SMOOTH && Math.abs(d[p + 1] - d[q + 1]) <= M.SMOOTH && Math.abs(d[p + 2] - d[q + 2]) <= M.SMOOTH; }
      for (i = 0; i < n; i++) {
        x = i % W; y = (i - x) / W;
        smooth[i] = (x === 0 || near(i, i - 1)) && (x === W - 1 || near(i, i + 1)) && (y === 0 || near(i, i - W)) && (y === H - 1 || near(i, i + W)) ? 1 : 0;
      }
      var per = list.map(function () { return {}; }), owned = list.map(function () { return 0; }), memo = {}, seen = new Uint8Array(n), stack = new Int32Array(n), run = 0;
      function ownerOf(i) {                                   /* the nearest listed colour within tolerance, or -1 */
        var p = i * 4, k = (d[p] << 16) | (d[p + 1] << 8) | d[p + 2], v = memo[k];
        if (v !== undefined) return v;
        var best = -1, bd = Infinity, c;
        for (c = 0; c < list.length; c++) {
          var r = list[c].rgb, a = Math.abs(d[p] - r[0]), b = Math.abs(d[p + 1] - r[1]), e = Math.abs(d[p + 2] - r[2]);
          if (a <= tol && b <= tol && e <= tol && a + b + e < bd) { bd = a + b + e; best = c; }
        }
        return (memo[k] = best);
      }
      for (i = 0; i < n; i++) { var o = ownerOf(i); if (o >= 0) owned[o]++; }
      for (i = 0; i < n; i++) {
        if (!smooth[i] || seen[i]) continue;
        run++;
        var sp = 0; stack[sp++] = i; seen[i] = 1;
        while (sp) {
          var q = stack[--sp], qx = q % W, own = ownerOf(q);
          if (own >= 0) per[own][run] = (per[own][run] || 0) + 1;
          if (qx > 0 && smooth[q - 1] && !seen[q - 1]) { seen[q - 1] = 1; stack[sp++] = q - 1; }
          if (qx < W - 1 && smooth[q + 1] && !seen[q + 1]) { seen[q + 1] = 1; stack[sp++] = q + 1; }
          if (q >= W && smooth[q - W] && !seen[q - W]) { seen[q - W] = 1; stack[sp++] = q - W; }
          if (q < n - W && smooth[q + W] && !seen[q + W]) { seen[q + W] = 1; stack[sp++] = q + W; }
        }
      }
      return { per: per, owned: owned };
    }

    /* change one colour of the pair by lightness alone; offer it only if the new colour does not merge with any other mark or the background */
    function safeFix(a, b, types, data_, bg) {
      var tries = [[a, b], [b, a]], i;
      for (i = 0; i < 2; i++) {
        var keep = tries[i][0], move = tries[i][1], s = A.suggest(keep.rgb, move.rgb, types);
        if (!s) continue;
        var others = data_.filter(function (c) { return c.hex !== move.hex; }).map(function (c) { return c.rgb; }).concat([bg.rgb]);
        if (others.every(function (o) { var j = Clash.judge(CVD, s.rgb, o); return !j.closeTypes.length && j.orig >= 10; })) {
          s.from = move.hex; return s;
        }
      }
      return null;
    }

    /* pairs whose hue merges and that only lightness keeps apart: 'near' when the step is narrow and both are small marks, else 'soft' */
    function headsUp(I, res, info) {
      var cs = res.colours.filter(function (c) { return c.chromatic && !c.isBg && !c.variant && c.share >= 0.0006; });
      var listed = {}; res.allFindings.forEach(function (f) { listed[key(f)] = 1; });
      var all = REP.softPairs(cs.map(function (c) { return c.rgb; }))
        .filter(function (q) { return !listed[[cs[q.i].hex, cs[q.j].hex].sort().join('|')]; })
        .sort(function (a, b) { return a.light - b.light; });
      function small(c) { return info[c.hex].small(); }
      function plenty(c) { return info[c.hex].support().total >= 150; }
      all.forEach(function (q) {
        var a = cs[q.i], b = cs[q.j], item = { a: a.hex, b: b.hex, types: q.types, dl: q.light };
        if (q.light >= 18 && q.light < M.NEAR_DL && res.near.length < 4 && plenty(a) && plenty(b) && small(a) && small(b)) res.near.push(item);
        else if (res.soft.length < 3 && info[a.hex].real().ok && info[b.hex].real().ok) res.soft.push(item);
      });
    }

    return { run: run, repair: REP, M: M };
  }

  return { make: make, SENS: SENS };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = TTECheck;
