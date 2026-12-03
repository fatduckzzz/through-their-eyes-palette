# Doppelhue · chart colour check

Doppelhue (doppelgänger + hue: two colours that become each other's double) is the standalone palette and chart checker from [Through Their Eyes](https://fatduckzzz.github.io/through-their-eyes/), an interactive data story about colour vision deficiency (CVD). It runs entirely in your browser: no backend, no tracking, and images are never uploaded.

Live: https://fatduckzzz.github.io/through-their-eyes-palette/

It grew out of the checker behind the story's chart audit and has since gone further; the story itself no longer contains a tool.

## What it does

Three pages in the header: **Check a chart** (`#chart`), **Check a palette** (`#palette`), **How it works** (`#how`).

**Chart check.** Drop, paste (Ctrl+V) or upload a chart image, or try an example (U.S. Department of Agriculture, Economic Research Service, public domain). One verdict, then:

- **confirmed pairs**: both colours are painted on the chart, clearly different in typical vision, and near-identical under two dichromacy models; with plain colour names, the types affected, where they sit, the mildest severity at which they merge, a second cue that suits the marks, and a one-colour change only if it creates no new clash;
- **fades into the background**: a mark colour that becomes near-identical to the background;
- **closer calls**, **close for every reader**, pairs **only lightness keeps apart** (narrow steps on small marks first), and marks **below 3:1 contrast** with the background;
- a **repair of all the colours together** (the background stays fixed), an annotated image and a text copy of the findings.

A switch above the chart shows it as typical vision, protanopia, deuteranopia or tritanopia. "Look harder for thin and pale marks" (on by default) lowers the noise floor; switched off, colours are found with the audited settings.

**Palette check.** Edit colours or start from a known palette; the same tiers on the exact colours, with the repair and a text report.

## How the chart check decides (`check.js`)

1. `analyse.js` finds the colours on the image shrunk to at most 1000 px by averaging; transparent images are placed on white.
2. The **first rule** (below) runs on strongly coloured pairs. It is the rule the audits froze.
3. **Every pair** of colours that mark data is then judged for all three types. Colours with CIELAB chroma above 18 count; muted colours, greys and black count when they fill solid pieces, dots or a curved line.
4. **Strict criteria** (`clash.js`, pre-registered for the audits): CIEDE2000 and lightness difference both under 10 under Brettel et al. *and* Machado et al. (2009), and at least 20 apart in typical vision.
5. Filters: header or footer zone (and logos there), outlines and edge blends of filled areas, compression halos, coloured fringes of black lettering, specks; shades of one line are merged.
6. Smooth shading: lighter and darker shades of one hue that blend into each other pixel by pixel (gradients, soft 3D shading, shadows on the background) are read as one fill, and a pair of two shaded fills is confirmed only if the shade pairs that merge make up at least half of it by area.

The filter cut-offs are our own, tuned on the audited charts.

## The first rule

`analyse.js` holds the thresholds. A pair is flagged for a type of colour vision when:

| Condition | Threshold |
| --- | --- |
| The two colours were clearly different to begin with | chroma difference above 25 |
| After simulation the hue difference collapses | chroma difference below 13 |
| or the total difference is too small, and it was lost to the simulation | colour difference below 22, and a loss of at least 12 |
| and lightness does not rescue the pair | lightness difference below 18 |

Spatial contact is not required: bars do not touch, and readers compare them through the legend. The thresholds were frozen before the random audits. The rule agrees closely with a plain CIEDE2000 threshold of about 14, so it is not claimed to be more accurate.

`cvd.js` is byte-identical to the frozen copy used by the audits. `analyse.js` adds two settings (`CATEGORICAL_CHROMA`, `RAY_KEEP_SHARE`) and exports its suggestion function; with the default settings it gives identical output on all 480 audited charts (`chart_audit/v5_full_audit/regress_frozen.js`).

## Tests and what they show

All in `chart_audit/v5_full_audit/` (see its README). "Truth" is the strict criteria applied to known colours, not the judgement of readers.

- Colour maths: CIEDE2000 test data of Sharma et al., sRGB to CIELAB values, Brettel constants equal to libDaltonLens.
- 671,061 pairs over the whole screen gamut: the previous version of the chart check missed 51% of the 38,232 truly merging pairs, almost all because muted colours, greys and black were never compared.
- 264 synthetic charts: merging pairs confirmed 95% (previous version 84%); grey or muted merging pairs 52% (0%); none of 66 clearly distinct pairs confirmed.
- 480 audited charts: a confirmed pair on 109 of 360 ERS charts and 27 of 120 OWID charts. Some of the pairs it adds involve clip art or photographs, which it cannot tell from marks.
- The repair cleared every confirmed merge on 146 of 149 audited charts. It is the checker grading its own repair.

## Limits

- **Not validated against people with colour vision deficiency.** A flag is a warning, not proof that a reader fails.
- Simulation models dichromacy (Brettel, Viénot and Mollon 1997, constants from [libDaltonLens](https://github.com/DaltonLens/libDaltonLens)); milder forms are approximated by blending the Machado matrix.
- It cannot see labels or patterns, or know what a colour means. Clip art and photographs can be read as marks. A flat darker side of a 3D bar, with a hard edge, counts as its own colour. Very small or pale marks and most thin grey lines can be missed. Colour names are approximate.
- Very saturated colours fall outside the screen gamut after simulation and are clipped.
- It checks colour only: passing is not a guarantee of readability.
- A repair by lightness or hue can fight a chart's meaning, for example a sequential scale or a brand colour.

## Run it

No build step, no dependencies.

```bash
python -m http.server 8000
```

```
index.html      page structure
i18n.js         English text, t() and fill()
cvd.js          colour-vision simulation (Brettel 1997) and Lab helpers
analyse.js      colour finding and the first rule
clash.js        the strict criteria, second simulation model, CIEDE2000, mark shapes
check.js        the chart check the page runs (also runs in Node for the tests)
pairs.js        the same tiers on exact colours, for the palette page
repair.js       repair of all the colours together
ui.js           result summary, pair rows, colour names
ctool.js        palette page
app.js          page wiring and result rendering
style.css       base layout
prism.css       the look
```

Fonts are self-hosted (SIL Open Font License): Fraunces, Hanken Grotesk, Spline Sans Mono.
