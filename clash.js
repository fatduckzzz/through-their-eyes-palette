/* clash.js: the strict check. Takes the pairs the checker flagged and sorts each into one of four tiers by looking at the
   actual chart pixels and at two independent simulations. The criteria were written down before any pair was checked
   (chart_audit/v4_plan_b/protocol_v4_clash_check.md in the open repository); nothing here was tuned afterwards.

   confirmed   both colours are real colours of the chart, the two are near-identical under BOTH the Brettel simulation used
               by the checker and the Machado et al. 2009 dichromacy matrices (CIEDE2000 < 10 and lightness difference < 10
               for a flagged type), and they were clearly different in typical vision (CIEDE2000 >= 20)
   borderline  real colours, but only one simulation (or a slightly larger difference) says they collapse
   obvious     real colours, but under both simulations a visible shade step remains (lightness difference >= 12 or
               CIEDE2000 >= 12 for every flagged type): not a clash
   artefact    one of the two "colours" is not a chart colour: an antialiasing blend, a tiny speck, or a header or footer band

   Works in the browser (global TTEClash, needs CVD from cvd.js) and in Node (module.exports). ES5, no dependencies. */
var TTEClash = (function () {
  'use strict';

  var MACH = {
    protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
    deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
    tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]]
  };
  var TYPES = ['protan', 'deutan', 'tritan'];
  var CRIT = { CONF_DE: 10, CONF_DL: 10, ORIG_DE: 20, OBV: 12, TOL: 12, FLAT_MIN: 60, THIN_TOTAL: 300, BLEND_DIST: 10, BAND_TOP: 0.15, BAND_BOTTOM: 0.08, BAND_SHARE: 0.8, BAND_WIDTH: 0.25, BAND_EDGE: 0.01 };

  function hex2rgb(h) { var v = parseInt(h.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; }
  function toLin(v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
  function toSrgb(l) { l = Math.max(0, Math.min(1, l)); return 255 * (l <= 0.0031308 ? 12.92 * l : 1.055 * Math.pow(l, 1 / 2.4) - 0.055); }
  /* sev = 1 is dichromacy (the published matrix); lower values blend the matrix linearly with the identity,
     a common approximation of anomalous trichromacy (Machado et al. publish matrices for each severity; they are close to linear) */
  function machado(rgb, type, sev) {
    var M = MACH[type], l = [toLin(rgb[0]), toLin(rgb[1]), toLin(rgb[2])], k = sev == null ? 1 : sev;
    return [0, 1, 2].map(function (r) {
      var id = [0, 0, 0]; id[r] = 1;
      return toSrgb((1 - k) * l[r] + k * (M[r][0] * l[0] + M[r][1] * l[1] + M[r][2] * l[2]));
    });
  }
  /* the mildest severity (steps of 0.1) at which the pair is already near-identical under the Machado model for this type */
  function mildestSeverity(a, b, type, lab) {
    for (var k = 1; k <= 10; k++) {
      var s = k / 10, la = lab(machado(a, type, s)), lb = lab(machado(b, type, s));
      if (de2000(la, lb) < CRIT.CONF_DE && Math.abs(la[0] - lb[0]) < CRIT.CONF_DL) return s;
    }
    return null;
  }

  /* CIEDE2000, Sharma, Wu and Dalal 2005 */
  function de2000(l1, l2) {
    var rad = function (d) { return d * Math.PI / 180; }, deg = function (r) { return r * 180 / Math.PI; };
    var L1 = l1[0], a1 = l1[1], b1 = l1[2], L2 = l2[0], a2 = l2[1], b2 = l2[2];
    var C1 = Math.sqrt(a1 * a1 + b1 * b1), C2 = Math.sqrt(a2 * a2 + b2 * b2), Cb = (C1 + C2) / 2;
    var G = 0.5 * (1 - Math.sqrt(Math.pow(Cb, 7) / (Math.pow(Cb, 7) + Math.pow(25, 7))));
    var a1p = (1 + G) * a1, a2p = (1 + G) * a2, C1p = Math.sqrt(a1p * a1p + b1 * b1), C2p = Math.sqrt(a2p * a2p + b2 * b2);
    function hue(b, a) { if (b === 0 && a === 0) return 0; var x = deg(Math.atan2(b, a)); return x < 0 ? x + 360 : x; }
    var h1p = hue(b1, a1p), h2p = hue(b2, a2p), dLp = L2 - L1, dCp = C2p - C1p, dhp = 0;
    if (C1p * C2p !== 0) { dhp = h2p - h1p; if (dhp > 180) dhp -= 360; else if (dhp < -180) dhp += 360; }
    var dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin(rad(dhp / 2)), Lbp = (L1 + L2) / 2, Cbp = (C1p + C2p) / 2, hbp;
    if (C1p * C2p === 0) hbp = h1p + h2p; else if (Math.abs(h1p - h2p) <= 180) hbp = (h1p + h2p) / 2; else hbp = (h1p + h2p + (h1p + h2p < 360 ? 360 : -360)) / 2;
    var T = 1 - 0.17 * Math.cos(rad(hbp - 30)) + 0.24 * Math.cos(rad(2 * hbp)) + 0.32 * Math.cos(rad(3 * hbp + 6)) - 0.20 * Math.cos(rad(4 * hbp - 63));
    var dth = 30 * Math.exp(-Math.pow((hbp - 275) / 25, 2)), Rc = 2 * Math.sqrt(Math.pow(Cbp, 7) / (Math.pow(Cbp, 7) + Math.pow(25, 7)));
    var Sl = 1 + 0.015 * Math.pow(Lbp - 50, 2) / Math.sqrt(20 + Math.pow(Lbp - 50, 2)), Sc = 1 + 0.045 * Cbp, Sh = 1 + 0.015 * Cbp * T, Rt = -Math.sin(rad(2 * dth)) * Rc;
    return Math.sqrt(Math.pow(dLp / Sl, 2) + Math.pow(dCp / Sc, 2) + Math.pow(dHp / Sh, 2) + Rt * (dCp / Sc) * (dHp / Sh));
  }

  function rgbHex(c) { return '#' + c.map(function (v) { var s = Math.max(0, Math.min(255, Math.round(v))).toString(16); return s.length < 2 ? '0' + s : s; }).join('').toUpperCase(); }

  /* pixels within TOL (max channel) of a colour, how many of them have all four neighbours within TOL too (flat support),
     how many of those flat pixels lie outside the top and bottom bands, and the band statistics used for header detection */
  function support(img, rgb) {
    var data = img.data, W = img.width, H = img.height, tol = CRIT.TOL, n = W * H;
    var near = new Uint8Array(n), total = 0, i, p;
    for (i = 0, p = 0; i < n; i++, p += 4) {
      if (Math.abs(data[p] - rgb[0]) <= tol && Math.abs(data[p + 1] - rgb[1]) <= tol && Math.abs(data[p + 2] - rgb[2]) <= tol) { near[i] = 1; total++; }
    }
    var flat = 0, flatMid = 0, topRows = Math.round(H * CRIT.BAND_TOP), botFrom = H - Math.round(H * CRIT.BAND_BOTTOM);
    var inEdge = 0, rowMax = 0, minY = H, maxY = 0, x, y, rowCount;
    for (y = 0; y < H; y++) {
      rowCount = 0;
      for (x = 0; x < W; x++) {
        i = y * W + x;
        if (!near[i]) continue;
        rowCount++;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (y < topRows || y >= botFrom) inEdge++;
        if (y > 0 && y < H - 1 && x > 0 && x < W - 1 && near[i - 1] && near[i + 1] && near[i - W] && near[i + W]) { flat++; if (y >= topRows && y < botFrom) flatMid++; }
      }
      if ((y < topRows || y >= botFrom) && rowCount > rowMax) rowMax = rowCount;
    }
    var band = total > 0 && inEdge / total >= CRIT.BAND_SHARE && rowMax >= W * CRIT.BAND_WIDTH &&
      (minY <= H * CRIT.BAND_EDGE || maxY >= H - 1 - H * CRIT.BAND_EDGE);
    return { total: total, flat: flat, flatMid: flatMid, band: band };
  }

  /* is rgb a mixture of two of the other colours of the chart (an antialiasing edge)? */
  function isBlend(rgb, others) {
    for (var i = 0; i < others.length; i++) for (var j = i + 1; j < others.length; j++) {
      var a = others[i], b = others[j], d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [rgb[0] - a[0], rgb[1] - a[1], rgb[2] - a[2]];
      var dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2]; if (dd < 900) continue;
      var t = (v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) / dd; if (t < 0.08 || t > 0.92) continue;
      var q = [a[0] + t * d[0] - rgb[0], a[1] + t * d[1] - rgb[1], a[2] + t * d[2] - rgb[2]];
      if (Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2]) <= CRIT.BLEND_DIST) return true;
    }
    return false;
  }

  /* What kind of mark does this colour make? 'bar' when most of its pixels lie in axis-aligned filled rectangles that are not tiny
     (bars, stacked segments, legend boxes are too small to count); otherwise null and the caller keeps the checker's own point/line/area reading.
     The checker's shape rule has no bar class and describes bars as strokes. Connected components of pixels within 12 RGB units. */
  function markShape(img, rgb) {
    var data = img.data, W = img.width, H = img.height, tol = CRIT.TOL, n = W * H, mask = new Uint8Array(n), i, p, total = 0;
    for (i = 0, p = 0; i < n; i++, p += 4) {
      if (Math.abs(data[p] - rgb[0]) <= tol && Math.abs(data[p + 1] - rgb[1]) <= tol && Math.abs(data[p + 2] - rgb[2]) <= tol) mask[i] = 1;
    }
    var seen = new Uint8Array(n), stack = new Int32Array(n), rectArea = 0, bigRect = 0, all = 0, comps = 0, thick = {}, lineArea = 0, dotArea = 0, dots = 0;
    for (i = 0; i < n; i++) {
      if (!mask[i] || seen[i]) continue;
      var sp = 0, area = 0, x0 = W, x1 = 0, y0 = H, y1 = 0;
      stack[sp++] = i; seen[i] = 1;
      while (sp) {
        var q = stack[--sp], x = q % W, y = (q - x) / W; area++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && mask[q - 1] && !seen[q - 1]) { seen[q - 1] = 1; stack[sp++] = q - 1; }
        if (x < W - 1 && mask[q + 1] && !seen[q + 1]) { seen[q + 1] = 1; stack[sp++] = q + 1; }
        if (y > 0 && mask[q - W] && !seen[q - W]) { seen[q - W] = 1; stack[sp++] = q - W; }
        if (y < H - 1 && mask[q + W] && !seen[q + W]) { seen[q + W] = 1; stack[sp++] = q + W; }
      }
      if (area < 20) continue;
      var bw = x1 - x0 + 1, bh = y1 - y0 + 1, fill = area / (bw * bh);
      all += area; comps++;
      var longest = Math.max(bw, bh);
      if (longest >= 40 && fill < 0.35 && area / longest <= 7) lineArea += area;       // long, thin, winding: a line series
      else if (longest <= 25) { dotArea += area; dots++; }                            // compact: a marker
      if (fill >= 0.88 && bw >= 3 && bh >= 3 && area >= 30) {
        rectArea += area;
        if (bw >= 6 && bh >= 6 && area >= 400) bigRect++;
        var t = bh > bw ? 'v' + bw : 'h' + bh;          // bars of one series share a thickness (width if vertical, height if horizontal)
        thick[t] = (thick[t] || 0) + 1;
      }
    }
    var modal = 0, k;
    for (k in thick) { var c = (thick[k] || 0) + (thick[k.charAt(0) + (+k.slice(1) - 1)] || 0) + (thick[k.charAt(0) + (+k.slice(1) + 1)] || 0); if (c > modal) modal = c; }
    if (all < 400) return null;
    if (rectArea / all >= 0.6 && (bigRect >= 1 || modal >= 3)) return 'bar';
    if (lineArea / all >= 0.5) return 'line';
    if (dots >= 4 && dotArea / all >= 0.7) return 'point';
    return null;
  }

  /* Are most of this colour's pixels in thin lines or small dots? Smaller marks need bigger colour differences (Szafir 2018).
     True when the shape reading says line, or when at least half the pixels lie in small roundish blobs: under 2000 px, 40 px or less on the short side,
     no more than 1.4 times as long as wide, filling 60 to 92% of their box (at the analysis size of at most 1000 px). Bars, filled areas and the
     irregular pieces of a map do not qualify. The cut-offs are our own. */
  function smallMarks(img, rgb) {
    var sh = markShape(img, rgb);
    if (sh === 'line') return true;
    if (sh === 'bar') return false;
    var data = img.data, W = img.width, H = img.height, tol = CRIT.TOL, n = W * H, mask = new Uint8Array(n), i, p;
    for (i = 0, p = 0; i < n; i++, p += 4) if (Math.abs(data[p] - rgb[0]) <= tol && Math.abs(data[p + 1] - rgb[1]) <= tol && Math.abs(data[p + 2] - rgb[2]) <= tol) mask[i] = 1;
    var seen = new Uint8Array(n), stack = new Int32Array(n), small = 0, all = 0;
    for (i = 0; i < n; i++) {
      if (!mask[i] || seen[i]) continue;
      var sp = 0, area = 0, x0 = W, x1 = 0, y0 = H, y1 = 0;
      stack[sp++] = i; seen[i] = 1;
      while (sp) {
        var q = stack[--sp], x = q % W, y = (q - x) / W; area++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && mask[q - 1] && !seen[q - 1]) { seen[q - 1] = 1; stack[sp++] = q - 1; }
        if (x < W - 1 && mask[q + 1] && !seen[q + 1]) { seen[q + 1] = 1; stack[sp++] = q + 1; }
        if (y > 0 && mask[q - W] && !seen[q - W]) { seen[q - W] = 1; stack[sp++] = q - W; }
        if (y < H - 1 && mask[q + W] && !seen[q + W]) { seen[q + W] = 1; stack[sp++] = q + W; }
      }
      if (area < 20) continue;
      all += area;
      var bw = x1 - x0 + 1, bh = y1 - y0 + 1, fill = area / (bw * bh);
      if (area < 2000 && Math.min(bw, bh) <= 40 && Math.max(bw, bh) <= 1.4 * Math.min(bw, bh) && fill >= 0.6 && fill <= 0.92) small += area;
    }
    return all > 0 && small / all >= 0.5;
  }

  /* The strict criteria applied to two exact colours, over all three types (no image needed).
       types       types for which the two are near-identical under both simulations (CIEDE2000 and lightness difference both < 10)
       closeTypes  the same with 12
       orig        CIEDE2000 in typical vision
       tier        'confirmed' (types, and orig >= 20), 'close' (closeTypes, and orig >= 15), 'everyone' (orig < 10), or null */
  function labsOf(CVD, rgb) {
    var l = function (c) { return CVD.rgb2lab(c[0], c[1], c[2]); };
    return { rgb: rgb, lab: l(rgb), b: TYPES.map(function (t) { return l(CVD.simulate(rgb, t)); }), m: TYPES.map(function (t) { return l(machado(rgb, t, 1)); }) };
  }
  function judgeLabs(A, B) {
    var types = [], closeTypes = [], per = [], i, bl, ml, bd, md;
    for (i = 0; i < 3; i++) {
      bl = Math.abs(A.b[i][0] - B.b[i][0]); ml = Math.abs(A.m[i][0] - B.m[i][0]);
      if (bl >= EV.CLOSE || ml >= EV.CLOSE) continue;            // a visible shade step is left; skip the longer distance formula
      bd = de2000(A.b[i], B.b[i]); if (bd >= EV.CLOSE) continue;
      md = de2000(A.m[i], B.m[i]); if (md >= EV.CLOSE) continue;
      closeTypes.push(TYPES[i]);
      if (bd < CRIT.CONF_DE && md < CRIT.CONF_DE && bl < CRIT.CONF_DL && ml < CRIT.CONF_DL) { types.push(TYPES[i]); per.push({ t: TYPES[i], b: bd, m: md }); }
    }
    var orig = de2000(A.lab, B.lab);
    var tier = orig < EV.ALL ? 'everyone' : types.length && orig >= CRIT.ORIG_DE ? 'confirmed' : closeTypes.length && orig >= EV.ORIG_MIN ? 'close' : null;
    var worst = per.reduce(function (m, x) { return !m || x.b + x.m < m.b + m.m ? x : m; }, null);
    return { tier: tier, types: types, closeTypes: closeTypes, orig: orig, d: worst ? { b: worst.b, m: worst.m, type: worst.t } : null };
  }
  function judge(CVD, a, b) { return judgeLabs(labsOf(CVD, a), labsOf(CVD, b)); }
  /* a visible shade step is left under both simulations for every one of the given types */
  function obvious(A, B, types) {
    return types.every(function (t) {
      var i = TYPES.indexOf(t);
      return (Math.abs(A.b[i][0] - B.b[i][0]) >= CRIT.OBV || de2000(A.b[i], B.b[i]) >= CRIT.OBV) &&
             (Math.abs(A.m[i][0] - B.m[i][0]) >= CRIT.OBV || de2000(A.m[i], B.m[i]) >= CRIT.OBV);
    });
  }

  /* CVD is the cvd.js module (rgb2lab, simulate). img = {data, width, height} at the analysis size. res = CVDAnalyse.run(...) result.
     Returns one record per finding, in the order of res.findings. */
  function verify(CVD, img, res) {
    var lab = function (c) { return CVD.rgb2lab(c[0], c[1], c[2]); };
    var cache = {}, colourRgbs = res.colours.map(function (c) { return c.rgb; });
    function sup(rgb) { var k = rgbHex(rgb); return cache[k] || (cache[k] = support(img, rgb)); }
    function realness(rgb) {
      var s = sup(rgb);
      if (s.band) return { ok: false, why: 'band' };
      if (s.flat >= CRIT.FLAT_MIN) return { ok: true, why: 'flat' };
      var others = colourRgbs.filter(function (x) { var dx = x[0] - rgb[0], dy = x[1] - rgb[1], dz = x[2] - rgb[2]; return Math.sqrt(dx * dx + dy * dy + dz * dz) > 8; });
      if (s.total >= CRIT.THIN_TOTAL && !isBlend(rgb, others)) return { ok: true, why: 'thin' };
      return { ok: false, why: s.total >= CRIT.THIN_TOTAL ? 'blend' : 'tiny' };
    }
    return res.findings.map(function (f) {
      var a = hex2rgb(f.hexA), b = hex2rgb(f.hexB), ra = realness(a), rb = realness(b);
      var per = f.types.map(function (t) {
        var bA = lab(CVD.simulate(a, t)), bB = lab(CVD.simulate(b, t)), mA = lab(machado(a, t)), mB = lab(machado(b, t));
        return { t: t, bDE: de2000(bA, bB), bDL: Math.abs(bA[0] - bB[0]), mDE: de2000(mA, mB), mDL: Math.abs(mA[0] - mB[0]) };
      });
      var passes = per.filter(function (m) { return m.bDE < CRIT.CONF_DE && m.bDL < CRIT.CONF_DL && m.mDE < CRIT.CONF_DE && m.mDL < CRIT.CONF_DL; });
      var origDE = de2000(lab(a), lab(b));
      var obviousAll = per.every(function (m) { return (m.bDL >= CRIT.OBV || m.bDE >= CRIT.OBV) && (m.mDL >= CRIT.OBV || m.mDE >= CRIT.OBV); });
      var tier;
      if (!ra.ok || !rb.ok) tier = 'artefact';
      else if (passes.length && origDE >= CRIT.ORIG_DE) tier = 'confirmed';
      else if (!passes.length && obviousAll) tier = 'obvious';
      else tier = 'borderline';
      var best = per.reduce(function (m, x) { return x.bDE + x.mDE < m.bDE + m.mDE ? x : m; }, per[0]);
      var mild = null;
      if (tier === 'confirmed') passes.forEach(function (m) { var v = mildestSeverity(a, b, m.t, lab); if (v != null && (mild == null || v < mild.sev)) mild = { sev: v, type: m.t }; });
      var shape = null;
      if (tier === 'confirmed' || tier === 'borderline') { var sa = markShape(img, a), sb = markShape(img, b); shape = sa === 'bar' || sb === 'bar' ? 'bar' : sa === 'line' || sb === 'line' ? 'line' : sa === 'point' || sb === 'point' ? 'point' : null; }
      return { tier: tier, shape: shape, confirmedTypes: tier === 'confirmed' ? passes.map(function (m) { return m.t; }) : [], origDE: origDE, real: [ra.why, rb.why], mildest: mild,
               bDE: best.bDE, bDL: best.bDL, mDE: best.mDE, mDL: best.mDL };
    });
  }

  /* convenience for the tool: split a checker result into the strict view. Leaves res.findings as the confirmed pairs. */
  function applyStrict(CVD, img, res) {
    var tiers = verify(CVD, img, res), all = res.findings;
    res.allFindings = all;
    res.tiers = tiers;
    all.forEach(function (f, i) { f.tier = tiers[i].tier; f.mildest = tiers[i].mildest; f.markShape = tiers[i].shape; });
    res.findings = all.filter(function (f, i) { return tiers[i].tier === 'confirmed'; });
    res.borderline = all.filter(function (f, i) { return tiers[i].tier === 'borderline'; });
    res.dropped = { obvious: all.filter(function (f, i) { return tiers[i].tier === 'obvious'; }).length, artefact: all.filter(function (f, i) { return tiers[i].tier === 'artefact'; }).length };
    return res;
  }

  /* The second pass. The checker's first rule measures with CIE76 and an a*b* gate, which overstate differences between saturated blues and violets:
     a violet and a magenta that turn into the same blue under protanopia pass it. So every OTHER pair of the chart's colours goes through the strict
     check as well (CIEDE2000, two models):
       confirmed  same criteria as for flagged pairs; added to res.findings, marked second = true
       closer     real colours, 15 or more apart in typical vision, and under 12 (distance and lightness) in both models; added to res.borderline
       everyone   real colours already under 10 apart in typical vision: hard to tell apart for every reader; listed in res.everyone
     Must be called with the same CVDAnalyse.CONFIG the first run used; the gates are opened only to obtain a record for every pair, then restored.
     Not part of the audits, whose numbers come from the first rule. */
  var EV = { ORIG_MIN: 15, CLOSE: 12, ALL: 10 };
  function secondPass(CVD, CVDAnalyse, img, imageData, w, h, ref, res) {
    var C = CVDAnalyse.CONFIG, keys = ['ORIGINAL_CHROMA_MIN', 'SIM_CHROMA_MAX', 'SIM_LIGHT_SAFE', 'SIM_DE_MAX', 'MIN_DE_LOSS'], save = {};
    keys.forEach(function (k) { save[k] = C[k]; });
    var full;
    try {
      C.ORIGINAL_CHROMA_MIN = -1; C.SIM_CHROMA_MAX = 1e9; C.SIM_LIGHT_SAFE = 1e9; C.SIM_DE_MAX = 1e9; C.MIN_DE_LOSS = -1e9;
      full = CVDAnalyse.run(imageData, w, h, ref);
    } finally { keys.forEach(function (k) { C[k] = save[k]; }); }
    var done = {}; (res.allFindings || res.findings).forEach(function (f) { done[[f.hexA, f.hexB].sort().join('|')] = 1; });
    var others = full.findings.filter(function (f) { return !done[[f.hexA, f.hexB].sort().join('|')]; });
    var t = verify(CVD, img, { colours: full.colours, findings: others });
    var added = [], closer = [], everyone = [];
    others.forEach(function (f, i) {
      var x = t[i];
      if (x.tier === 'artefact') return;
      f.mildest = x.mildest; f.markShape = x.shape; f.second = true;
      if (x.origDE < EV.ALL) { f.origDE00 = x.origDE; everyone.push(f); return; }
      if (x.tier === 'confirmed') {
        f.tier = 'confirmed'; f.types = x.confirmedTypes; f.d = { b: x.bDE, m: x.mDE };
        var ty = f.types[0], a = CVD.rgb2lab.apply(null, CVD.simulate(f.a, ty)), b = CVD.rgb2lab.apply(null, CVD.simulate(f.b, ty));
        f.simLight = Math.abs(a[0] - b[0]); f.simDE = CVD.deltaE(a, b); f.simChroma = Math.sqrt(Math.pow(a[1] - b[1], 2) + Math.pow(a[2] - b[2], 2));
        f.severity = x.bDE < 7 && x.mDE < 7 ? 'high' : 'moderate';
        added.push(f);
        return;
      }
      if (x.origDE >= EV.ORIG_MIN && x.bDE < EV.CLOSE && x.mDE < EV.CLOSE && x.bDL < EV.CLOSE && x.mDL < EV.CLOSE) {
        /* name the types that come that close */
        f.types = ['protan', 'deutan', 'tritan'].filter(function (ty) {
          var l = function (c) { return CVD.rgb2lab(c[0], c[1], c[2]); };
          var bA = l(CVD.simulate(f.a, ty)), bB = l(CVD.simulate(f.b, ty)), mA = l(machado(f.a, ty, 1)), mB = l(machado(f.b, ty, 1));
          return de2000(bA, bB) < EV.CLOSE && de2000(mA, mB) < EV.CLOSE && Math.abs(bA[0] - bB[0]) < EV.CLOSE && Math.abs(mA[0] - mB[0]) < EV.CLOSE;
        });
        if (f.types.length) { f.tier = 'borderline'; closer.push(f); }
      }
    });
    everyone.sort(function (p, q) { return p.origDE00 - q.origDE00; });
    res.findings = res.findings.concat(added);
    res.borderline = (res.borderline || []).concat(closer);
    res.everyone = everyone.slice(0, 4);
    res.allFindings = (res.allFindings || []).concat(added, closer, everyone);
    res.secondCount = added.length;
    return res;
  }

  return { TYPES: TYPES, verify: verify, applyStrict: applyStrict, secondPass: secondPass, judge: judge, judgeLabs: judgeLabs, obvious: obvious, labsOf: labsOf, support: support, isBlend: isBlend, EV: EV, de2000: de2000, machado: machado, mildestSeverity: mildestSeverity, markShape: markShape, smallMarks: smallMarks, CRIT: CRIT };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = TTEClash;
