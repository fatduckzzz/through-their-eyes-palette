/* ui.js: the result summary and the pair rows, in the same look as the story's palette studio.
   A short serif title, one quiet line, and small chips whose shape (triangle, diamond, ring) carries the meaning, so colour is never
   the only cue. ES5. Needs i18n.js (t, fill). */
var TTEUI = (function () {
  'use strict';
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function chip(kind, text) { return '<span class="chip ' + kind + '"><i aria-hidden="true"></i>' + esc(text) + '</span>'; }

  /* a plain name for a hex colour, from its CIELAB lightness, chroma and hue, so that nobody has to tell two swatches apart by eye to know
     which is which. Approximate by nature. */
  function colourName(hex) {
    var v = parseInt(String(hex).replace('#', ''), 16), l = CVD.rgb2lab((v >> 16) & 255, (v >> 8) & 255, v & 255);
    var L = l[0], C = Math.sqrt(l[1] * l[1] + l[2] * l[2]), h = Math.atan2(l[2], l[1]) * 180 / Math.PI;
    if (h < 0) h += 360;
    if (L < 12 && C < 20) return 'black';
    if (C < 8) return L > 95 ? 'white' : L > 76 ? 'light grey' : L > 42 ? 'grey' : L > 18 ? 'dark grey' : 'black';
    var n;
    if (h >= 345 || h < 20) n = L > 62 ? 'pink' : 'crimson';
    else if (h < 48) n = L > 68 ? 'pink' : L < 32 ? 'maroon' : 'red';
    else if (h < 80) n = L < 52 ? 'brown' : L > 80 && C < 40 ? 'beige' : 'orange';
    else if (h < 108) n = L < 58 ? 'olive' : L > 80 && C < 30 ? 'beige' : 'yellow';
    else if (h < 120) n = L < 58 ? 'olive' : 'yellow-green';
    else if (h < 170) n = 'green';
    else if (h < 225) n = L > 72 ? 'cyan' : 'teal';
    else if (h < 250) n = L > 60 ? 'sky blue' : 'blue';
    else if (h < 309) n = L > 62 && h > 295 ? 'lavender' : 'blue';
    else if (h < 325) n = L > 65 ? 'lavender' : 'violet';
    else n = L > 62 ? 'pink' : C > 70 ? 'magenta' : 'purple';
    if (n === 'beige' || n === 'maroon' || n === 'lavender') return n;
    var greyish = C < 18 ? 'greyish ' : '';
    var shade = L < 36 ? 'dark ' : L > 78 && n !== 'yellow' && n !== 'yellow-green' ? 'light ' : '';
    return shade + greyish + n;
  }

  /* n pairs flagged by the audited rule, nHigh of them nearly identical; nSoft more pairs that only lightness keeps apart (a heads-up) */
  function summaryHtml(n, nHigh, nSoft, nMaybe, nLow, nFade) {
    nHigh = nHigh || 0; nSoft = nSoft || 0; nMaybe = nMaybe || 0; nLow = nLow || 0; nFade = nFade || 0;
    if (!n && !nSoft && !nMaybe && !nLow && !nFade) return '<span class="sum-t">' + esc(t('sum.none.t')) + '</span><span class="sum-s">' + esc(t('sum.none.s')) + '</span>';
    var chips = [];
    if (nHigh) chips.push(chip('hi', fill(t('chip.hi'), { n: nHigh })));
    if (n - nHigh > 0) chips.push(chip('mid', fill(t('chip.mid'), { n: n - nHigh })));
    if (nFade) chips.push(chip('mid', fill(t('chip.fade'), { n: nFade })));
    if (nMaybe) chips.push(chip('lt', fill(t('chip.maybe'), { n: nMaybe })));
    if (nSoft) chips.push(chip('lt', fill(t('chip.lt'), { n: nSoft })));
    if (nLow) chips.push(chip('lt', fill(t('chip.low'), { n: nLow })));
    var title = n ? (n === 1 ? t('sum.t.one') : fill(t('sum.t.many'), { n: n })) : t('sum.t.outright');
    return '<span class="sum-t">' + esc(title) + '</span>' + (n ? '<span class="sum-s">' + esc(t('sum.s')) + '</span>' : '') +
      '<span class="sum-chips">' + chips.join('') + '</span>';
  }

  /* one pair as a glass row with two lettered swatches.
     o = { a, b (hex), i, j (0-based palette numbers or null), severity: 'high'|'moderate'|'soft', types: ['deutan',...], de } */
  function pairRow(o) {
    var kind = o.severity === 'high' ? 'sev-hi' : (o.severity === 'soft' || o.severity === 'maybe' || o.severity === 'low' || o.severity === 'near' || o.severity === 'all') ? 'sev-lt soft' : 'sev-mid';
    function named(h) { return h.toUpperCase() + ' ' + colourName(h); }
    var title = (o.i != null ? '#' + (o.i + 1) + ' ↔ #' + (o.j + 1) : named(o.a) + ' ↔ ' + named(o.b));
    var hexes = o.i != null ? '<span class="hexes">' + esc(named(o.a)) + ' / ' + esc(named(o.b)) + '</span>' : '';
    var types = o.types.map(function (x) { return t('ct.' + x); }).join(' / ');
    var status = o.severity === 'soft' ? fill(t('pair.soft'), { types: types })
      : o.severity === 'maybe' ? fill(t('pair.maybe'), { types: types })
      : o.severity === 'low' ? fill(t('pair.low'), { ratio: o.ratio })
      : o.severity === 'near' ? fill(t('pair.near'), { types: types, dl: o.dl })
      : o.severity === 'all' ? fill(t('pair.all'), { d: o.d })
      : o.severity === 'fade' ? fill(t('pair.fade'), { types: types })
      : fill(t('pair.affects'), { types: types }) + ' · ' + t(o.severity === 'high' ? 'sev.high' : 'sev.moderate');
    return '<li class="apair hit ' + kind + '"><div class="aswatches" aria-hidden="true">' +
      '<span class="asw" style="background:' + esc(o.a) + '"><i>A</i></span><span class="asw b" style="background:' + esc(o.b) + '"><i>B</i></span></div>' +
      '<div class="ameta"><b>' + esc(title) + hexes + '</b><span class="st">' + esc(status) + '</span></div></li>';
  }

  return { esc: esc, chip: chip, colourName: colourName, summaryHtml: summaryHtml, pairRow: pairRow };
})();
