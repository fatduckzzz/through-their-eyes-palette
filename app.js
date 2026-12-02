/* ============================================================
   app.js — 页面装配

   职责有三：把 i18n 文案填进 DOM、语言切换、以及把 analyse.js
   的分析结果画出来（标注图 + 问题清单）。

   配色表本身在 ctool.js 里，那是从主站原样抽来的，本文件不碰它。
   ============================================================ */

(function () {
  'use strict';

  /* ---------- i18n ---------- */

  function applyLang() {
    document.documentElement.lang = 'en';
    document.querySelectorAll('[data-i]').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-i'));
    });
    if (window.__ctoolRerender) window.__ctoolRerender();
  }

  applyLang();

  /* ---------- 图片分析 ---------- */

  var MAXDIM = 1000;                // 分析的最长边。480 会把细线的颜色混进底色，主色提取就找不到它们；ctool.js 的四宫格另有自己的 480
  var TYPE_KEY = { protan: 'ct.protan', deutan: 'ct.deutan', tritan: 'ct.tritan' };

  var wrap = document.getElementById('ctAnalysis');
  var statusEl = document.getElementById('anStatus');
  var canvas = document.getElementById('anCanvas');
  var listEl = document.getElementById('anFindings');
  var input = document.getElementById('ctImgInput');

  var lastAnalysis = null;          // {result, imageData, w, h}

  if (input) {
    input.addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) load(f);
    });
  }

  /* Shrink the image to w x h for the analysis by averaging the source pixels that fall in each
     output pixel (the same step the batch audit uses in Node). canvas drawImage() samples instead of
     averaging, which on thin lines gave different colours and, on 8 of the 120 audit charts, a different
     result. Images above 16 million pixels fall back to drawImage so the page stays responsive. */
  function scaleForAnalysis(img, w, h) {
    var W = img.naturalWidth, H = img.naturalHeight;
    if (w === W && h === H) {
      var c0 = document.createElement('canvas'); c0.width = W; c0.height = H;
      var x0 = c0.getContext('2d'); x0.drawImage(img, 0, 0);
      return x0.getImageData(0, 0, W, H);
    }
    if (W * H > 16e6) {
      var cf = document.createElement('canvas'); cf.width = w; cf.height = h;
      var xf = cf.getContext('2d'); xf.drawImage(img, 0, 0, w, h);
      return xf.getImageData(0, 0, w, h);
    }
    var cs = document.createElement('canvas'); cs.width = W; cs.height = H;
    var xs = cs.getContext('2d'); xs.drawImage(img, 0, 0);
    var src = xs.getImageData(0, 0, W, H).data;
    var out = new Uint8ClampedArray(w * h * 4);
    for (var y = 0; y < h; y++) {
      var y0 = Math.floor(y * H / h), y1 = Math.max(y0 + 1, Math.floor((y + 1) * H / h));
      for (var x = 0; x < w; x++) {
        var xa = Math.floor(x * W / w), xb = Math.max(xa + 1, Math.floor((x + 1) * W / w));
        var r = 0, g = 0, b = 0, a = 0, n = 0;
        for (var yy = y0; yy < y1; yy++) {
          for (var xx = xa; xx < xb; xx++) {
            var i = (yy * W + xx) * 4;
            r += src[i]; g += src[i + 1]; b += src[i + 2]; a += src[i + 3]; n++;
          }
        }
        var o = (y * w + x) * 4;
        out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = a / n;
      }
    }
    return new ImageData(out, w, h);
  }

  function load(file) {
    wrap.hidden = false;
    statusEl.textContent = t('an.working');
    listEl.innerHTML = '';
    pressEye('normal');
    document.getElementById('anVerdict').innerHTML = '';
    document.getElementById('anVerdict').className = 'an-verdict';

    var reader = new FileReader();
    reader.onload = function (ev) {
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, MAXDIM / Math.max(img.naturalWidth, img.naturalHeight));
        var w = Math.max(1, Math.round(img.naturalWidth * scale));
        var h = Math.max(1, Math.round(img.naturalHeight * scale));

        var data = scaleForAnalysis(img, w, h);

        /* 分析是同步的纯计算，480px 的图在几十毫秒量级；先让"分析中"
           渲染出来再开跑，按钮才不会看起来没反应。

           这里用 setTimeout 而不是 requestAnimationFrame：页面被切到
           后台时浏览器不再合成帧，rAF 的回调会一直不执行，界面就永远
           停在"分析中"。setTimeout 不受此影响。 */
        setTimeout(function () {
          /* 把上面那张配色表一起传进去：分析器据此把图里的主色对回
             使用者自己的色号，报告才能说"撞的是你配色里的 2 号和 4 号"。 */
          var ref = window.__ctoolPalette ? window.__ctoolPalette() : [];
          var result = analyseNow(data, w, h, ref);
          /* 留住原图与缩放比：分析在 480px 上跑（快），但导出要用原分辨率 */
          lastAnalysis = { result: result, imageData: data, w: w, h: h,
                           source: img, scale: scale, palette: ref };
          renderAnalysis(lastAnalysis);
        }, 16);
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  }

  /* Sensitivity. Standard = the settings frozen before the audits. Sensitive lowers the noise floor and merges fewer hue steps, which finds thin and pale marks
     and the middle classes of a sequential scale, and also more header-band colours (the strict check drops those as artefacts). Development numbers: sens_strict.js. */
  var STD = {}, SENS = { MIN_BIN_SHARE: 0.0001, MIN_SHARE: 0.0001, HUE_MERGE_DEG: 3 };
  Object.keys(SENS).forEach(function (k) { STD[k] = CVDAnalyse.CONFIG[k]; });
  function setMode(sens) { var m = sens ? SENS : STD; Object.keys(m).forEach(function (k) { CVDAnalyse.CONFIG[k] = m[k]; }); }
  function analyseNow(data, w, h, ref) {
    var sensBox = document.getElementById('anSens'), sens = !!(sensBox && sensBox.checked), over = null;
    if (sens) { setMode(false); over = CVDAnalyse.run(data, w, h, ref).colourOverloaded; }   /* the overload warning counts colours as the audit did */
    setMode(sens);
    var result = CVDAnalyse.run(data, w, h, ref);
    setMode(false);
    if (over !== null) result.colourOverloaded = over;
    TTEClash.applyStrict(CVD, data, result);   /* confirmed pairs stay in result.findings; borderline in result.borderline */
    result.sensitive = sens;
    return result;
  }
  (function () {
    var box = document.getElementById('anSens'); if (!box) return;
    box.addEventListener('change', function () {
      if (!lastAnalysis) return;
      statusEl.textContent = t('an.working'); listEl.innerHTML = '';
      setTimeout(function () {
        lastAnalysis.result = analyseNow(lastAnalysis.imageData, lastAnalysis.w, lastAnalysis.h, lastAnalysis.palette);
        renderAnalysis(lastAnalysis);
      }, 16);
    });
  })();

  /* the pages in the header: #chart, #palette, #how */
  (function () {
    var views = { chart: 'viewChart', palette: 'viewPalette', how: 'viewHow' };
    var links = document.querySelectorAll('.topnav a');
    function show(which) {
      if (!views[which]) which = 'chart';
      Object.keys(views).forEach(function (k) { document.getElementById(views[k]).hidden = k !== which; });
      [].forEach.call(links, function (l) { if (l.getAttribute('data-view') === which) l.setAttribute('aria-current', 'page'); else l.removeAttribute('aria-current'); });
    }
    function fromHash() { show(location.hash.replace('#', '')); window.scrollTo(0, 0); }
    window.addEventListener('hashchange', fromHash);
    fromHash();
  })();

  /* start from a drop, a paste or an example, as well as the file button */
  function take(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) { wrap.hidden = false; document.getElementById('anVerdict').innerHTML = ''; statusEl.textContent = t('drop.bad'); listEl.innerHTML = ''; return; }
    if (location.hash && location.hash !== '#chart') location.hash = '#chart';
    load(file);
    setTimeout(function () { wrap.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); }, 120);
  }
  (function () {
    var drop = document.getElementById('drop');
    if (drop) {
      ['dragenter', 'dragover'].forEach(function (n) { drop.addEventListener(n, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
      ['dragleave', 'drop'].forEach(function (n) { drop.addEventListener(n, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
      drop.addEventListener('drop', function (e) { take(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]); });
    }
    ['dragover', 'drop'].forEach(function (n) { window.addEventListener(n, function (e) { e.preventDefault(); }); });   /* a drop beside the box must not navigate away */
    window.addEventListener('paste', function (e) {
      var items = e.clipboardData && e.clipboardData.items; if (!items) return;
      for (var i = 0; i < items.length; i++) if (items[i].kind === 'file') { take(items[i].getAsFile()); e.preventDefault(); return; }
    });
    [].forEach.call(document.querySelectorAll('.ex'), function (b) {
      b.addEventListener('click', function () {
        var url = b.getAttribute('data-ex');
        fetch(url).then(function (r) { return r.blob(); }).then(function (bl) { take(new File([bl], url.split('/').pop(), { type: bl.type || 'image/png' })); });
      });
    });
  })();

  /* see the analysed chart as each type of colour vision; the badges stay */
  var shownEye = 'normal';
  function paintChart(state) {
    var ctx = canvas.getContext('2d'), src = state.imageData;
    if (shownEye === 'normal') ctx.putImageData(src, 0, 0);
    else {
      state.sims = state.sims || {};
      if (!state.sims[shownEye]) {
        var d = new Uint8ClampedArray(src.data), memo = {}, i, k, v;
        for (i = 0; i < d.length; i += 4) {
          k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
          v = memo[k] || (memo[k] = CVD.simulate([d[i], d[i + 1], d[i + 2]], shownEye));
          d[i] = v[0]; d[i + 1] = v[1]; d[i + 2] = v[2];
        }
        state.sims[shownEye] = new ImageData(d, src.width, src.height);
      }
      ctx.putImageData(state.sims[shownEye], 0, 0);
    }
    if (state.result.findings.length) drawMarkers(ctx, state.result.findings, 1);
  }
  function pressEye(eye) {
    shownEye = eye;
    [].forEach.call(document.querySelectorAll('#anView button'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-eye') === eye)); });
  }
  [].forEach.call(document.querySelectorAll('#anView button'), function (b) {
    b.addEventListener('click', function () { pressEye(b.getAttribute('data-eye')); if (lastAnalysis) paintChart(lastAnalysis); });
  });

  function renderAnalysis(state) {
    var result = state.result, w = state.w, h = state.h;

    canvas.width = w; canvas.height = h;
    var ctx = canvas.getContext('2d');
    state.sims = null;
    ctx.putImageData(state.imageData, 0, 0);

    listEl.innerHTML = '';
    shownCues = {};

    var lit = softOf(state), near = lit.near, soft = lit.soft, maybe = result.borderline || [], low = lowContrastOf(state);
    renderVerdict(result, maybe, near);
    if (!result.findings.length) {
      statusEl.innerHTML = TTEUI.summaryHtml(0, 0, soft.length, maybe.length + near.length, low.length);
      statusEl.className = 'an-status is-clean';
      paintChart(state);
      addNear(near);
      addMaybe(maybe);
      addSoft(soft);
      addLow(low);
      addStrictNote(result);
      addCaveat();
      return;
    }

    statusEl.className = 'an-status is-warn';
    var nHigh = result.findings.filter(function (f) { return f.severity === 'high'; }).length;
    statusEl.innerHTML = TTEUI.summaryHtml(result.findings.length, nHigh, soft.length, maybe.length + near.length, low.length);

    /* 颜色本身是不是超载了？这跟色觉障碍无关，是更上游的问题：
       类别多到一定程度，谁都记不住颜色对应哪一类。放在最前面，
       因为如果这条成立，下面逐对调色其实是在治标。 */
    if (result.colourOverloaded) {
      var over = document.createElement('div');
      over.className = 'an-overload';
      over.textContent = fill(t('an.overload'), { n: result.categoricalCount });
      listEl.appendChild(over);
    }

    addNear(near);

    /* 每处问题：图上标一处 + 清单里一条 */
    paintChart(state);
    result.findings.forEach(function (f, i) {
      listEl.appendChild(findingRow(f, i + 1));
    });
    addMaybe(maybe);
    addSoft(soft);
    addLow(low);
    addStrictNote(result);

    addRepair(state);
    addExportButton(state);
    addCopyButton(result);
    addCaveat();
  }

  /* ---------- repair the chart's colours, all of them at once (repair.js) ----------
     The checker's old per-pair suggestion moved one colour of one pair and never looked at the others; on the
     120 test charts 43% of those suggestions made a new clash. The repair changes the colours together, then
     the repaired image is checked again with the same checker so the page can say what is left. */
  var REP = TTERepair.make(CVD, CVDAnalyse.CONFIG);
  function r8(c) { return [Math.max(0, Math.min(255, Math.round(c[0]))), Math.max(0, Math.min(255, Math.round(c[1]))), Math.max(0, Math.min(255, Math.round(c[2])))]; }

  /* the heads-up tier: pairs that only lightness keeps apart (outside the audited rule), at most three, same definition as the story */
  /* Pairs whose hue merges and that only lightness keeps apart (outside the audited rule). Two kinds:
     near  the shade step is narrow (under NEAR_DL, where the rule flags under 18) AND both colours are drawn as small marks: shown with the main results;
     soft  the rest, at most three, as before. NEAR_DL is our own cut-off, not validated against readers. */
  var NEAR_DL = 24;
  function softOf(state) {
    var result = state.result, img = { data: state.imageData.data, width: state.w, height: state.h };
    var cs = result.colours.filter(function (c) {
      var l = CVD.rgb2lab(c.rgb[0], c.rgb[1], c.rgb[2]);
      return Math.sqrt(l[1] * l[1] + l[2] * l[2]) > 18 && c.share >= 0.0006;
    });
    var hard = {}; (result.allFindings || result.findings).forEach(function (f) { hard[[f.hexA, f.hexB].sort().join('|')] = 1; });
    var all = REP.softPairs(cs.map(function (c) { return c.rgb; }))
      .filter(function (q) { return !hard[[cs[q.i].hex, cs[q.j].hex].sort().join('|')]; })
      .sort(function (a, b) { return a.light - b.light; });
    var cache = {};
    function small(c) { return c.hex in cache ? cache[c.hex] : (cache[c.hex] = TTEClash.smallMarks(img, c.rgb)); }
    function real(c) { var n = 0, d = img.data, i; for (i = 0; i < d.length; i += 4) if (Math.abs(d[i] - c.rgb[0]) <= 12 && Math.abs(d[i + 1] - c.rgb[1]) <= 12 && Math.abs(d[i + 2] - c.rgb[2]) <= 12) n++; return n >= 150; }
    var near = [], soft = [];
    all.forEach(function (q) {
      var item = { a: cs[q.i].hex, b: cs[q.j].hex, types: q.types, dl: q.light };
      if (q.light >= 18 && q.light < NEAR_DL && near.length < 4 && real(cs[q.i]) && real(cs[q.j]) && small(cs[q.i]) && small(cs[q.j])) near.push(item);
      else if (soft.length < 3) soft.push(item);
    });
    return { near: near, soft: soft };
  }
  function addNear(near) {
    if (!near.length) return;
    var h = document.createElement('div'); h.className = 'ct-check-subhead'; h.textContent = t('ct.near.head'); listEl.appendChild(h);
    var ul = document.createElement('ul'); ul.className = 'ct-pairs';
    ul.innerHTML = near.map(function (q) { return TTEUI.pairRow({ a: q.a, b: q.b, i: null, j: null, severity: 'near', types: q.types, dl: q.dl.toFixed(1) }); }).join('');
    listEl.appendChild(ul);
  }
  /* one plain sentence per chart, above the details */
  function renderVerdict(result, maybe, near) {
    var el = document.getElementById('anVerdict'); if (!el) return;
    var n = result.findings.length, kind, tt, ss;
    if (!n && result.categoricalCount <= 1) { kind = 'one'; tt = t('vd.one.t'); ss = t('vd.one.s'); }
    else if (n) { kind = 'need'; tt = n === 1 ? t('vd.need.t1') : fill(t('vd.need.t'), { n: n }); ss = t('vd.need.s'); }
    else if (maybe.length) { kind = 'maybe'; tt = fill(t('vd.maybe.t'), { n: maybe.length }); ss = t('vd.maybe.s'); }
    else { kind = 'none'; tt = t('vd.none.t'); ss = t('vd.none.s'); }
    if (near.length) {
      var more = near.length === 1 ? t('vd.near.one') : fill(t('vd.near'), { n: near.length });
      if (kind === 'none' || kind === 'one') { kind = 'maybe'; tt = t('vd.near.t'); ss = more; } else ss += ' ' + more;
    }
    el.className = 'an-verdict is-' + kind;
    el.innerHTML = '<b>' + TTEUI.esc(tt) + '</b><span>' + TTEUI.esc(ss) + '</span>';
  }

  /* marks that nearly vanish against the background: WCAG 1.4.11 asks for 3:1 for the parts of a graphic that carry meaning. Background = the most common colour of the image. */
  function relLum(c) { function f(v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); } return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); }
  function ratio(a, b) { var x = relLum(a), y = relLum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  function lowContrastOf(state) {
    var d = state.imageData.data, n = d.length / 4, cnt = {}, best = null, bestN = 0, i, k;
    for (i = 0; i < n; i += 3) {
      k = (d[i * 4] >> 4) * 256 + (d[i * 4 + 1] >> 4) * 16 + (d[i * 4 + 2] >> 4);
      cnt[k] = (cnt[k] || 0) + 1; if (cnt[k] > bestN) { bestN = cnt[k]; best = k; }
    }
    if (best == null) return [];
    var bg = [((best >> 8) & 15) * 17, ((best >> 4) & 15) * 17, (best & 15) * 17];
    return state.result.colours.filter(function (c) {
      var l = CVD.rgb2lab(c.rgb[0], c.rgb[1], c.rgb[2]);
      return Math.sqrt(l[1] * l[1] + l[2] * l[2]) > 18 && c.share >= 0.0006 && ratio(c.rgb, bg) < 3;
    }).slice(0, 3).map(function (c) { return { a: c.hex, b: CVDAnalyse.rgb2hex(bg), ratio: ratio(c.rgb, bg).toFixed(1) }; });
  }
  function addLow(low) {
    if (!low.length) return;
    var h = document.createElement('div'); h.className = 'ct-check-subhead'; h.textContent = t('ct.low.head'); listEl.appendChild(h);
    var ul = document.createElement('ul'); ul.className = 'ct-pairs';
    ul.innerHTML = low.map(function (q) { return TTEUI.pairRow({ a: q.a, b: q.b, i: null, j: null, severity: 'low', types: [], ratio: q.ratio }); }).join('');
    listEl.appendChild(ul);
  }
  /* the closer-call tier: flagged by the checker, real chart colours, but only one of the two simulations (or a slightly larger difference) says they merge */
  function addMaybe(maybe) {
    if (!maybe.length) return;
    var h = document.createElement('div'); h.className = 'ct-check-subhead'; h.textContent = t('ct.maybe.head'); listEl.appendChild(h);
    var ul = document.createElement('ul'); ul.className = 'ct-pairs';
    ul.innerHTML = maybe.slice(0, 6).map(function (f) { return TTEUI.pairRow({ a: f.hexA, b: f.hexB, i: null, j: null, severity: 'maybe', types: f.types }); }).join('');
    listEl.appendChild(ul);
  }
  function addStrictNote(result) {
    if (!result.dropped || !(result.dropped.obvious + result.dropped.artefact)) return;
    var p = document.createElement('p'); p.className = 'an-caveat mono-note';
    var parts = [];
    if (result.dropped.obvious) parts.push(fill(t('an.strict.obv'), { n: result.dropped.obvious }));
    if (result.dropped.artefact) parts.push(fill(t('an.strict.art'), { n: result.dropped.artefact }));
    p.textContent = fill(t('an.strict.note'), { n: result.dropped.obvious + result.dropped.artefact, parts: parts.join('; ') });
    listEl.appendChild(p);
  }
  function addSoft(soft) {
    if (!soft.length) return;
    var h = document.createElement('div'); h.className = 'ct-check-subhead'; h.textContent = t('ct.soft.head'); listEl.appendChild(h);
    var ul = document.createElement('ul'); ul.className = 'ct-pairs';
    ul.innerHTML = soft.map(function (q) { return TTEUI.pairRow({ a: q.a, b: q.b, i: null, j: null, severity: 'soft', types: q.types }); }).join('');
    listEl.appendChild(ul);
  }

  function addRepair(state) {
    var head = '<div class="ct-repair-k">' + TTEUI.esc(t('ct.repair.title')) + '</div>';
    var box = document.createElement('div');
    box.className = 'ct-repair an-repair';
    box.innerHTML = head + '<p class="ct-repair-p">' + TTEUI.esc(t('ct.repair.working')) + '</p>';
    listEl.appendChild(box);

    setTimeout(function () {
      if (!document.body.contains(box)) return;
      var cols = state.result.colours, inF = {}, idx = [];
      (state.result.allFindings || state.result.findings).forEach(function (f) { inF[f.hexA] = 1; inF[f.hexB] = 1; });
      cols.forEach(function (c, i) {
        var l = CVD.rgb2lab(c.rgb[0], c.rgb[1], c.rgb[2]);
        if (inF[c.hex] || Math.sqrt(l[1] * l[1] + l[2] * l[2]) > 18) idx.push(i);
      });
      var rep = REP.repair(idx.map(function (i) { return cols[i].rgb; }));
      if (rep.stage <= 0 || rep.remaining > 0) {
        box.innerHTML = head + '<p class="ct-repair-p">' + TTEUI.esc(t('an.repair.none')) + '</p>';
        return;
      }
      var how = t('ct.repair.how' + (rep.stage >= 1 && rep.stage <= 3 ? rep.stage : 1)), list = [];
      var h = head + '<p class="ct-repair-p">' + TTEUI.esc(fill(t('ct.repair.p'), { n: rep.moved.length, m: idx.length, how: how })) + '</p><div class="ct-repair-sw">';
      rep.moved.forEach(function (k) {
        var o = cols[idx[k]].hex, n = CVDAnalyse.rgb2hex(r8(rep.colours[k]));
        list.push(o + ' -> ' + n);
        h += '<span class="ct-chg"><i style="background:' + o + '"></i><em aria-hidden="true">\u2192</em><i style="background:' + n + '"></i><span class="ct-chg-hex">' + o + ' \u2192 ' + n + '</span></span>';
      });
      h += '</div>';
      if (rep.soft > 0) h += '<p class="ct-repair-p ct-repair-left">' + TTEUI.esc(fill(t('ct.repair.softleft'), { n: rep.soft })) + '</p>';
      h += '<button type="button" class="btn ghost ct-copy">' + TTEUI.esc(t('ct.repair.copy')) + '</button> <button type="button" class="btn ghost ct-copy2" data-f="css">' + TTEUI.esc(t('ct.export.css')) + '</button> <button type="button" class="btn ghost ct-copy2" data-f="json">' + TTEUI.esc(t('ct.export.json')) + '</button>' +
        '<p class="mono-note ct-repair-caveat">' + TTEUI.esc(t('an.repair.note')) + '</p>' +
        '<p class="mono-note ct-repair-caveat">' + TTEUI.esc(t('ct.repair.caveat')) + '</p>';
      box.innerHTML = h;
      var newCols = rep.moved.map(function (k) { return CVDAnalyse.rgb2hex(r8(rep.colours[k])); });
      [].forEach.call(box.querySelectorAll('.ct-copy2'), function (b2) {
        b2.addEventListener('click', function () {
          var tx = b2.getAttribute('data-f') === 'css' ? ':root {\n' + newCols.map(function (c, j) { return '  --chart-' + (j + 1) + ': ' + c + ';'; }).join('\n') + '\n}' : JSON.stringify(newCols);
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(tx).then(function () { var o = b2.textContent; b2.textContent = t('ct.repair.copied'); setTimeout(function () { b2.textContent = o; }, 2000); }, function () {});
        });
      });
      var btn = box.querySelector('.ct-copy'), text = 'Colour changes (old -> new):\n' + list.join('\n');
      btn.addEventListener('click', function () {
        function done() { btn.textContent = t('ct.repair.copied'); setTimeout(function () { btn.textContent = t('ct.repair.copy'); }, 2000); }
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () {});
        else { var ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch (e) {} document.body.removeChild(ta); }
      });
    }, 30);
  }

  /* 把结果拼成一段文字复制走。

     这个工具量的是颜色，量不了语义——它不知道这张图是折线图还是
     饼图、红色在这里代不代表"错误"。那部分交给别的工具：复制过去，
     粘到任意 AI 里问就行。不接 API：纯静态站藏不住 key，而浏览器内
     跑模型对被试的手机来说太重。 */
  /* 导出标注图（原分辨率）。分析在 480px 缩略图上跑是为了快，
     但给设计师的图不该跟着糊。 */
  function addExportButton(state) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn an-export';
    btn.textContent = fill(t('an.export'), {
      w: state.source.naturalWidth, h: state.source.naturalHeight
    });
    btn.addEventListener('click', function () { exportAnnotated(state); });
    listEl.appendChild(btn);
  }

  function addCopyButton(result) {
    var wrapEl = document.createElement('div');
    wrapEl.className = 'an-copy-wrap';

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn ghost an-copy';
    btn.textContent = t('an.copy');
    btn.addEventListener('click', function () {
      var lines = ['Colour-accessibility findings from an automated check of a design image.',
                   'Measured in CIELAB; "hue difference" is distance on the a*b* plane.', ''];
      if (result.colourOverloaded) {
        lines.push('- ' + result.categoricalCount + ' colours are carrying category information.');
      }
      result.findings.forEach(function (f, i) {
        lines.push((i + 1) + '. ' + f.hexA + ' against ' + f.hexB +
          ' — affects ' + f.types.join(', ') +
          '; hue difference ' + f.origChroma.toFixed(0) + ' -> ' + f.simChroma.toFixed(0) +
          ', lightness left ' + f.simLight.toFixed(0) +
          '; regions read as ' + f.shape +
          (f.fix ? '; a lightness-only fix exists (' + f.hexB + ' -> ' + f.fix.hex + ')'
                 : '; no lightness-only fix'));
      });
      lines.push('', 'What is this image trying to communicate, and which of these actually',
                 'matter for reading it? Suggest fixes that encode the information rather',
                 'than re-encoding the colour.');

      var text = lines.join('\n');
      function done() {
        btn.textContent = t('an.copied');
        setTimeout(function () { btn.textContent = t('an.copy'); }, 2400);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, fallback);
      } else { fallback(); }

      function fallback() {
        var ta = document.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); done(); } catch (e) { /* 复制失败就算了 */ }
        document.body.removeChild(ta);
      }
    });

    var note = document.createElement('p');
    note.className = 'mono-note';
    note.textContent = t('an.copy.note');

    wrapEl.appendChild(btn);
    wrapEl.appendChild(note);
    listEl.appendChild(wrapEl);
  }

  /* 标注一处冲突。

     经历过两版都不好：
       第一版画一个虚线外接框——两块颜色沿长边相接时框会横跨整张图，
       等于没指出位置。
       第二版沿整条接缝点圆点——把被检查的色块本身盖住了，比框更糟。

     现在的做法是"指出来，但不盖住"：每处冲突只落一枚紧凑徽章，徽章上
     嵌着冲突的那两个颜色；徽章用细引线连到两块颜色各自的位置。挨着的
     一对，引线指向接缝；不挨着的（柱状图里常见的分行系列），两端分别
     指向两块颜色的质心——这恰恰是最需要说清楚"是这两个撞了"的情形。 */
  /* 一次排完所有徽章的位置，再统一画。

     上一版是每处冲突各自定位：取两端中点、往上让 18px、画完收工。单独看
     每一枚都合理，放在一起就糊了——多处冲突涉及的往往是同几个颜色，两端
     中点于是全落在同一小片区域，徽章互相叠住、引线交叉成一团。而且每处
     "先画线再画徽章"，后一条引线会直接横穿前一枚徽章。

     所以拆成两步。先给每枚徽章找一个不与已放置徽章相撞的位置：从"正上方
     18px"开始试，不行就一圈圈往外找，角度从正上方起、优先往上——图表的
     标注习惯是往上引，往下容易压到坐标轴。然后**所有引线先画、所有徽章
     后画**，引线就永远压在徽章底下。 */

  function markerEnds(f, k) {
    /* 挨着就指接缝中点，否则两端分别指向两块颜色的质心——柱状图里分行
       摆放的系列不接壤，恰恰最需要说清"是这两个撞了"。 */
    if (f.touching && f.seam && f.seam.length >= 2) {
      var mid = (f.seam.length / 2) | 0; mid -= mid % 2;
      return [{ x: f.seam[mid] * k, y: f.seam[mid + 1] * k }];
    }
    return [{ x: f.centreA.x * k, y: f.centreA.y * k },
            { x: f.centreB.x * k, y: f.centreB.y * k }];
  }

  /* 把画布切成网格，每处冲突认领离它最近的一个空格。

     试过"从锚点出发一圈圈往外找空位"，不行：它不保证有解。画布小、冲突
     多的时候，外圈的候选点会被逐个截回边界，于是彼此重合、全部判为相撞，
     最后落到兜底分支硬放——实测 13 处冲突只画出 5 枚可辨认的徽章，其余
     叠成了一团。

     网格分配则是构造上不会重叠：槽位互不相交，一个槽只发一次。只要
     槽位数够（480×206 的画布能切出 8×8 = 64 格，而结果通常十几条），
     就一定排得开。代价是徽章吸附到网格、可能离内容远一点——但引线本来
     就是干这个的，而"看得清是哪一枚"比"贴得近"重要。 */
  function layoutMarkers(findings, W, H, k) {
    var bw = 52 * k, bh = 22 * k, pad = 4 * k, gap = 4 * k;
    var stepX = bw + gap, stepY = bh + gap;
    var cols = Math.max(1, Math.floor((W - pad * 2) / stepX));
    var rows = Math.max(1, Math.floor((H - pad * 2) / stepY));

    var slots = [];
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        slots.push({ x: pad + bw / 2 + c * stepX + (W - pad * 2 - cols * stepX) / 2,
                     y: pad + bh / 2 + r * stepY + (H - pad * 2 - rows * stepY) / 2,
                     used: false });
      }
    }

    return findings.map(function (f, i) {
      var ends = markerEnds(f, k);
      var ax = ends.reduce(function (s, p) { return s + p.x; }, 0) / ends.length;
      var ay = ends.reduce(function (s, p) { return s + p.y; }, 0) / ends.length;
      ay -= 14 * k;                     // 略微偏上：图表的标注习惯是往上引

      var best = null, bestD = Infinity;
      for (var si = 0; si < slots.length; si++) {
        if (slots[si].used) continue;
        var dx = slots[si].x - ax, dy = slots[si].y - ay;
        var d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = si; }
      }
      /* 槽位用光了就不画了，返回 null。

         试过把多出来的沿边缘排一列，那等于把"不重叠"这个保证又丢掉——
         480×206 的画布只有 56 格，塞 70 处时边缘列自己就叠了 48 对。
         结果是按严重程度排序的，先占到槽位的正是最要紧的那些；剩下的
         在右侧清单里一条不少。图上少标几处，好过标成一团看不清哪是哪。 */
      if (best === null) return null;
      slots[best].used = true;
      return { f: f, n: i + 1, ends: ends, cx: slots[best].x, cy: slots[best].y };
    });
  }

  function drawMarkers(ctx, findings, k) {
    k = k || 1;
    var items = layoutMarkers(findings, ctx.canvas.width, ctx.canvas.height, k)
                  .filter(Boolean);          // 放不下的不画，见 layoutMarkers

    // ── 第一遍：所有引线和端点小环，细，不遮挡
    ctx.lineCap = ctx.lineJoin = 'round';
    items.forEach(function (it) {
      it.ends.forEach(function (p) {
        [['rgba(255,255,255,.95)', 3.4 * k], ['#111', 1.4 * k]].forEach(function (pass) {
          ctx.strokeStyle = pass[0]; ctx.lineWidth = pass[1];
          ctx.beginPath(); ctx.moveTo(it.cx, it.cy); ctx.lineTo(p.x, p.y); ctx.stroke();
        });
        [['rgba(255,255,255,.95)', 5.2 * k], ['#111', 3.4 * k]].forEach(function (pass) {
          ctx.strokeStyle = pass[0]; ctx.lineWidth = 1.6 * k;
          ctx.beginPath(); ctx.arc(p.x, p.y, pass[1], 0, 6.2832); ctx.stroke();
        });
      });
    });

    // ── 第二遍：徽章压在引线之上
    items.forEach(function (it) { drawBadge(ctx, it, k); });
  }

  function drawBadge(ctx, it, k) {
    var f = it.f, cx = it.cx, cy = it.cy;
    var bw = 52 * k, bh = 22 * k;
    var x = cx - bw / 2, y = cy - bh / 2, r = bh / 2;

    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, bw, bh, r);
    else { ctx.moveTo(x + r, y); ctx.arcTo(x + bw, y, x + bw, y + bh, r);
           ctx.arcTo(x + bw, y + bh, x, y + bh, r); ctx.arcTo(x, y + bh, x, y, r);
           ctx.arcTo(x, y, x + bw, y, r); }
    ctx.fillStyle = '#111'; ctx.fill();
    ctx.lineWidth = 2 * k; ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.stroke();

    ctx.fillStyle = '#fff';
    ctx.font = 'bold ' + (12 * k) + 'px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(it.n), x + 12 * k, cy);

    var sw = 12 * k, sy = cy - sw / 2;
    [f.hexA, f.hexB].forEach(function (hex, i) {
      var sx = x + (23 + i * 14) * k;
      ctx.fillStyle = hex; ctx.fillRect(sx, sy, sw, sw);
      ctx.lineWidth = 1 * k; ctx.strokeStyle = 'rgba(255,255,255,.9)';
      ctx.strokeRect(sx, sy, sw, sw);
    });
  }

  /* 导出：按原图分辨率重画，而不是把 480px 的分析图放大。
     分析在缩略图上跑是为了快，导出给设计师的图不该跟着糊。 */
  function exportAnnotated(state) {
    var src = state.source;
    var W = src.naturalWidth, H = src.naturalHeight;
    var k = W / state.w;                       // 分析坐标 → 原图坐标

    var c = document.createElement('canvas');
    c.width = W; c.height = H;
    var x = c.getContext('2d');
    x.drawImage(src, 0, 0, W, H);
    drawMarkers(x, state.result.findings, k);

    c.toBlob(function (blob) {
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = 'cvd-check-annotated.png';
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }, 'image/png');
  }

  var shownCues = {};

  function findingRow(f, n) {
    var row = document.createElement('div');
    row.className = 'an-row is-' + f.severity;

    /* 标题行：编号 · 两个色块 · 色值 · 严重度 */
    var head = document.createElement('div');
    head.className = 'an-row-head';
    head.appendChild(badge(n));

    var pair = document.createElement('span');
    pair.className = 'an-pair';
    pair.appendChild(swatch(f.hexA));
    pair.appendChild(swatch(f.hexB));
    head.appendChild(pair);

    var title = document.createElement('span');
    title.className = 'an-row-title';
    title.textContent = fill(t('an.row.title'), { a: label(f.hexA, f.paletteA), b: label(f.hexB, f.paletteB) });
    head.appendChild(title);

    var sev = document.createElement('span');
    sev.className = 'an-sev is-' + f.severity;
    sev.textContent = t('an.sev.' + f.severity);
    head.appendChild(sev);
    row.appendChild(head);

    /* 直接把"塌成什么样"画出来。

       原来这里只写一句"影响：蓝黄色盲"和几个数字，而真正有说服力的
       证据——两个颜色在那种色觉下看起来一模一样——被埋在页面最底部的
       四宫格里，得一路划到底再自己对回来。数字要读，色块一眼就懂。 */
    var sims = document.createElement('div');
    sims.className = 'an-sims';

    var normal = document.createElement('div');
    normal.className = 'an-sim';
    normal.appendChild(pairSwatch(f.hexA, f.hexB));
    var nlab = document.createElement('span');
    nlab.textContent = t('an.sim.normal');
    normal.appendChild(nlab);
    sims.appendChild(normal);

    f.types.forEach(function (tp) {
      var cell = document.createElement('div');
      cell.className = 'an-sim is-hit';
      cell.appendChild(pairSwatch(simHex(f.hexA, tp), simHex(f.hexB, tp)));
      var lab = document.createElement('span');
      lab.textContent = t('ct.' + tp + '.short');
      cell.appendChild(lab);
      sims.appendChild(cell);
    });
    if (f.mildest && f.mildest.sev < 1) {
      var mc = document.createElement('div');
      mc.className = 'an-sim is-hit';
      var ha = hexAt(f.hexA, f.mildest.type, f.mildest.sev), hb = hexAt(f.hexB, f.mildest.type, f.mildest.sev);
      mc.appendChild(pairSwatch(ha, hb));
      var ml = document.createElement('span');
      ml.textContent = fill(t('an.sev.cell'), { pct: Math.round(f.mildest.sev * 100) });
      mc.appendChild(ml);
      sims.appendChild(mc);
    }
    row.appendChild(sims);

    if (f.mildest) {
      var sp = document.createElement('p');
      sp.className = 'an-row-types';
      sp.textContent = fill(t('an.sev.mild'), { pct: Math.round(f.mildest.sev * 100), type: t('ct.' + f.mildest.type) });
      row.appendChild(sp);
    }

    var types = document.createElement('p');
    types.className = 'an-row-types';
    types.textContent = t(f.touching ? 'an.touching' : 'an.apart');
    row.appendChild(types);

    var detail = document.createElement('p');
    detail.className = 'an-row-detail';
    detail.textContent = fill(t('an.row.detail.' + f.severity), {
      orig: f.origChroma.toFixed(0),
      sim: f.simChroma.toFixed(0),
      light: f.simLight.toFixed(0)
    });
    row.appendChild(detail);

    /* 改色建议 —— 只有真能拉开明度时才给 */
    var fix = document.createElement('div');
    fix.className = 'an-row-fix';
    if (f.fix) {
      fix.appendChild(swatch(f.hexB, 'is-from'));
      var arrow = document.createElement('span');
      arrow.className = 'an-arrow';
      arrow.textContent = '→';
      fix.appendChild(arrow);
      fix.appendChild(swatch(f.fix.hex));
      var txt = document.createElement('span');
      txt.className = 'an-fix-text';
      txt.textContent = fill(t('an.row.fix'), { b: f.hexB, new: f.fix.hex });
      var gain = document.createElement('em');
      gain.textContent = fill(t('an.row.fix.gain'), { light: f.fix.simLight.toFixed(0) });
      txt.appendChild(gain);
      fix.appendChild(txt);
    } else {
      fix.classList.add('is-nofix');
      fix.textContent = t('an.row.nofix');
    }
    row.appendChild(fix);

    /* 补什么线索，取决于这两块颜色在图上是线、是面还是散点。
       同一种形状的建议只出一次——四条结果重复同一段话是噪音。 */
    var shapeKey = f.markShape || f.shape;
    if (shownCues[shapeKey]) return row;
    shownCues[shapeKey] = 1;

    var cue = document.createElement('div');
    cue.className = 'an-cue';
    var cueH = document.createElement('span');
    cueH.className = 'an-cue-h';
    cueH.textContent = t('an.cue.title');
    var cueP = document.createElement('span');
    cueP.textContent = t('an.cue.' + shapeKey);
    cue.appendChild(cueH);
    cue.appendChild(cueP);
    row.appendChild(cue);

    return row;
  }

  /* 对得上使用者配色表的，显示成"#2 · #1E88E5"；对不上的只给色值。
     设计师看到序号就知道回上面那张表改哪一行。 */
  /* 原来拼成 "#2 · #249424"，那个 "#2" 看上去像另一个十六进制色号，
     读者要停一下才知道是"配色表里的第 2 格"。写清楚。 */
  function label(hex, match) {
    return match ? fill(t('an.swatchref'), { n: match.index + 1, hex: hex }) : hex;
  }

  /* the pair as seen with a milder (anomalous) deficiency: Machado model at a severity below 1 */
  function hexAt(hex, type, sev) {
    var v = parseInt(hex.slice(1), 16);
    return CVDAnalyse.rgb2hex(r8(TTEClash.machado([(v >> 16) & 255, (v >> 8) & 255, v & 255], type, sev)));
  }

  function simHex(hex, type) {
    var v = parseInt(hex.slice(1), 16);
    return CVDAnalyse.rgb2hex(CVDAnalyse.simulate([(v >> 16) & 255, (v >> 8) & 255, v & 255], type));
  }

  /* 两个色块贴在一起：中间没有缝，塌了就真的看成一块 */
  function pairSwatch(a, b) {
    var w = document.createElement('span');
    w.className = 'an-pairsw';
    [a, b].forEach(function (hex) {
      var i = document.createElement('i');
      i.style.background = hex;
      i.title = hex;
      w.appendChild(i);
    });
    return w;
  }

  function badge(n) {
    var b = document.createElement('span');
    b.className = 'an-badge';
    b.textContent = n;
    return b;
  }

  function swatch(hex, extra) {
    var s = document.createElement('span');
    s.className = 'an-sw' + (extra ? ' ' + extra : '');
    s.style.background = hex;
    s.title = hex;
    return s;
  }

  /* 工具会漏报，这一点要写在结果旁边而不是藏在页脚。
     Geddes 等 (2025) 特别提醒：模拟"可能出错，并可能误导设计师，
     使其注意力只集中在难以区分的颜色上，而非更广泛的可用性挑战"。 */
  function addCaveat() {
    [t('an.legend'), t('an.caveat')].forEach(function (text) {
      var p = document.createElement('p');
      p.className = 'an-caveat mono-note';
      p.textContent = text;
      listEl.appendChild(p);
    });
  }
})();
