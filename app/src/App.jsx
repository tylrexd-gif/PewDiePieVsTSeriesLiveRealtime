import React, { useState, useEffect, useRef, useCallback, useMemo, useReducer, useLayoutEffect } from "react";
import { FLARE_NEWS_ENTRIES as _REAL_NEWS, FLARE_PROMOTIONS as _REAL_PROMOS, PROMO_DISPLAY_START_MS, ALT_NEWS_ENTRIES, ALT_PROMOTIONS } from './flareNewsData.js';
import { VOTE_LOG } from './flareVoteData.js';
import ReactDOM from 'react-dom/client';
import { createPortal, flushSync } from 'react-dom';
import { Btn } from './ui.jsx';

/*
 * Layout ownership map:
 * - Top-level views are socialblade, flare, dashboard, and inflections.
 * - SocialBlade owns the fixed 1280x720 v1/v2 JSX blocks, sbChannelCard,
 *   renderCounter, sbWatermark, and its SB-style table/chart chrome.
 * - Flare owns FlareView, renderScoreCard, renderFlareCount,
 *   FlareCasinoCounter, FlareNewsTicker, and FlareBackground.
 * - Dashboard owns renderAltDashboard, renderDefaultDashboard,
 *   renderDualDashboard, dashRenderCounter, dashRenderGap, DashRateDisplay,
 *   DashChartCard, DashMilestone, and the milestone card.
 * - Dashboard channel cards are inline inside renderAltDashboard,
 *   and renderDefaultDashboard; do not reuse
 *   sbChannelCard there.
 * See app/LAYOUTS.md before moving or reusing counter/card/milestone code.
 */
const { H } = window.__DATA;
// - ALT SCENARIO ("AltScen") -
// One mode per Scenario export (ALT_DATASETS), each at its own URL (/aleksander, /superbowl). When on, the real data is swapped for that export from ALT_START_MS (the
// export's start: where its scenario leaves the real data) through ALT_END_MS (Jun 30 23:00 EDT). Scenario files
// are on a US Eastern clock labelled as UTC; _etToUtc puts their timestamps on this app's UTC.
// The DATA dropdown switches modes in place (pushState, no page reload): _setDataMode / _setAltDataset swap the
// data under the running app, re-running every _onAltScen block below.
// - 100M MODE -
// Site URL /100m: a dataset of its own, Aug 18 00:00 EDT to Aug 30 00:00 EDT, unrelated to
// the Oct 2018 - Jun 2019 timeline: the playhead, seek bar and charts cover only this
// interval, with their own saved position. No audit list or news exist for it; YT Music
// has no data this late, so SocialBlade and Flare use their pre-Music layouts.
// DATA_MODE is 'real', 'alt' (with ALT_DS the scenario) or '100m' (the DATA dropdown picks them).
// URL flags: the mode and /live combine in either order (/live/superbowl, /superbowl/live).
// Alt Scenario datasets: the Scenario exports ({ id, file, audits, start }, from the data bundle). Each has a name
// and URL slug: SCENARIO_INFO by export id ('' = the unnamed legacy export), else its id (lower case for the slug).
const SCENARIO_INFO = {
  '':          { slug: 'aleksander', name: 'Aleksander Effect' },
  v45:         { slug: 'aleksander', name: 'Aleksander Effect' },
  SuperbowlV2: { slug: 'superbowl',  name: 'Superbowl', title: 'Super Bowl Ad',
    // Dynamic-mode slowdowns: [from, to, factor on the gap ladder's rate]; the strongest one wins.
    slow: [
      [Date.UTC(2019, 1, 4, 2, 0), Date.UTC(2019, 1, 4, 3, 0), 0.1],      // Feb 3 21:00 - 22:00 EST
      [Date.UTC(2019, 1, 4, 2, 17), Date.UTC(2019, 1, 4, 2, 27), 0.01],   // Feb 3 21:17 - 21:27 EST
    ] },
};
const _scenSlug = (d) => SCENARIO_INFO[d.id]?.slug ?? d.id.toLowerCase();
const _scenName = (d) => SCENARIO_INFO[d.id]?.name ?? d.id;
// The race title of the data shown. A scenario adds its `title`, or its name when it has none.
const _raceTitle = () => DATA_100M ? 'PewDiePie to 100M'
  : 'PewDiePie vs T-Series' + (ALT_SCEN ? ' - ' + (SCENARIO_INFO[ALT_DS.id]?.title ?? _scenName(ALT_DS)) : '');
const ALT_DATASETS = Array.isArray(window.__DATA.ALT_DATASETS) ? window.__DATA.ALT_DATASETS : [];
const _urlHas = (seg) => typeof window !== 'undefined' && window.location.pathname.split('/').includes(seg);
const _urlDataset = () => ALT_DATASETS.find(d => _urlHas(_scenSlug(d))) || null;
const _urlMode = () => _urlHas('100m') ? '100m' : _urlDataset() ? 'alt' : 'real';
// The scenario shown: the URL's, else the last one picked (localStorage pvt_alt_ds), else the first.
let ALT_DS = (() => {
  let saved = null;
  try { saved = localStorage.getItem('pvt_alt_ds'); } catch {}
  return _urlDataset() || ALT_DATASETS.find(d => d.id === saved) || ALT_DATASETS[0] || { id: '', file: 'scenario-pdp-ts.pvd.gz', audits: [] };
})();
const _urlFor = (mode, live) => ((live ? '/live' : '') + (mode === 'real' ? '' : '/' + (mode === 'alt' ? _scenSlug(ALT_DS) : mode)) || '/')
  + window.location.search + window.location.hash;
let DATA_MODE = _urlMode();
let ALT_SCEN = DATA_MODE === 'alt';
let DATA_100M = DATA_MODE === '100m';
const ALT_END_MS   = Date.UTC(2019, 6, 1, 3, 0, 0);     // Jun 30 23:00 EDT
// The whole alt range of the old exports was EDT: a fixed +4h, still used for data known to be EDT throughout.
const ALT_TZ_SHIFT_MS = 4 * 3600000;
// US Eastern wall clock labelled as UTC -> UTC: EDT (+4h) from the second Sunday of March 02:00 to the first
// Sunday of November 02:00, EST (+5h) otherwise.
const _nthSundayUTC = (y, mon, nth) => { const d = new Date(Date.UTC(y, mon, 1)).getUTCDay(); return Date.UTC(y, mon, 1 + (7 - d) % 7 + 7 * (nth - 1)); };
const _etToUtc = (ms) => {
  const y = new Date(ms).getUTCFullYear();
  const edt = ms >= _nthSundayUTC(y, 2, 2) + 2 * 3600000 && ms < _nthSundayUTC(y, 10, 1) + 2 * 3600000;
  return ms + (edt ? 4 : 5) * 3600000;
};
// Real-data extension (real-pdp-ts.bin + real-pdp-ts-audits.csv): continues the real data
// from its end (May 1 00:00 EDT) to the file's last sample (header, via the data bundle's EXT_RANGE),
// at most Jun 30 23:00 EDT. Same NPT1 export format and
// Eastern-labelled-as-UTC clock as the Scenario export. Used whenever AltScen is off.
const EXT_START_MS = Date.UTC(2019, 4, 1, 4, 0, 0);    // May 1 00:00 EDT (= end of the real binary)
const EXT_END_MS   = window.__DATA.EXT_RANGE?.end != null ? Math.min(ALT_END_MS, _etToUtc(window.__DATA.EXT_RANGE.end)) : ALT_END_MS;
const EXT_FILE     = 'real-pdp-ts.pvd.gz';
const M100_FILE     = 'PVTS_8_18_to_8_30.pvd.gz';
const M100_START_MS = Date.UTC(2019, 7, 18, 4, 0, 0);   // Aug 18 00:00 EDT
const M100_END_MS   = Date.UTC(2019, 7, 30, 4, 0, 0);   // Aug 30 00:00 EDT
const M100_TS_LEAD_SINCE = Date.UTC(2019, 3, 14, 8, 57, 56);   // last lead change of the real timeline
// Module-level data that depends on the data mode is built in _onAltScen blocks: each runs
// once at load (in file order) and again, in the same order, whenever the mode changes.
const _altScenBlocks = [];
const _onAltScen = (fn) => { fn(); _altScenBlocks.push(fn); };
// The chosen Alt Scenario export's start (its file header, read by the server), on UTC; exports without one
// (older bundles) start Apr 11 12:00 EDT.
let ALT_START_MS;
_onAltScen(() => { ALT_START_MS = ALT_DS.start != null ? _etToUtc(ALT_DS.start) : Date.UTC(2019, 3, 11, 16, 0, 0); });
// The chosen export's start on the Eastern clock, as "Apr 11 12:00 ET".
const _altStartText = () => {
  const d = new Date(ALT_DS.start ?? Date.UTC(2019, 3, 11, 12, 0, 0)), p = (v) => String(v).padStart(2, '0');
  return `${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()]} ${d.getUTCDate()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} ET`;
};
const _arr = (k) => Array.isArray(window.__DATA[k]) ? window.__DATA[k] : [];

// Dev-only Estimated vs Exact data spans per channel: [[startMs, endMs, method], ...].
// Sorted, non-overlapping UTC intervals from helper/detect-estimated.js.
const ESTIMATED_SPANS = (() => {
  const raw = window.__DATA?.ESTIMATED_SPANS;
  return {
    pdp: Array.isArray(raw?.pdp) ? raw.pdp : [],
    ts:  Array.isArray(raw?.ts)  ? raw.ts  : [],
    m100: {
      pdp: Array.isArray(raw?.m100?.pdp) ? raw.m100.pdp : [],
      ts:  Array.isArray(raw?.m100?.ts)  ? raw.m100.ts  : [],
    },
  };
})();
const _estList = (ch) => DATA_100M ? ESTIMATED_SPANS.m100[ch] : ESTIMATED_SPANS[ch];
function estMethodAt(t, ch) {
  if (t == null) return null;
  if (ALT_SCEN && t >= ALT_START_MS) return null;
  const list = _estList(ch);
  if (!list || !list.length) return null;
  let lo = 0, hi = list.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = list[mid];
    if (t < s[0]) hi = mid - 1;
    else if (t >= s[1]) lo = mid + 1;
    else return s[2];
  }
  return null;
}
function estRawSpansInRange(t0, t1, ch) {
  if (t1 <= t0) return [];
  const hiLim = ALT_SCEN ? Math.min(t1, ALT_START_MS) : t1;
  if (hiLim <= t0) return [];
  const list = _estList(ch);
  if (!list || !list.length) return [];
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid][1] <= t0) lo = mid + 1;
    else hi = mid;
  }
  const out = [];
  for (let i = lo; i < list.length && list[i][0] < hiLim; i++) {
    out.push(list[i]);
  }
  return out;
}
function estSpansInRange(t0, t1, ch) {
  const hiLim = ALT_SCEN ? Math.min(t1, ALT_START_MS) : t1;
  return estRawSpansInRange(t0, t1, ch).map(s => [Math.max(s[0], t0), Math.min(s[1], hiLim), s[2]]);
}
// Merges PDP and/or TS estimated spans in [t0, t1] into non-overlapping full-height vertical bands:
// PDP only -> blue, TS only -> red/pink, both -> purple (no horizontal split seam across the plot).
function estMergedBands(t0, t1, chans) {
  const wantP = chans.includes('pdp'), wantT = chans.includes('ts');
  const pSpans = wantP ? estSpansInRange(t0, t1, 'pdp') : [];
  const tSpans = wantT ? estSpansInRange(t0, t1, 'ts') : [];
  if (!pSpans.length && !tSpans.length) return [];
  const pts = [];
  for (let i = 0; i < pSpans.length; i++) pts.push(pSpans[i][0], pSpans[i][1]);
  for (let i = 0; i < tSpans.length; i++) pts.push(tSpans[i][0], tSpans[i][1]);
  pts.sort((a, b) => a - b);
  const out = [];
  let pi = 0, ti = 0;
  for (let k = 0; k < pts.length - 1; k++) {
    const s = pts[k], e = pts[k + 1];
    if (e <= s) continue;
    const mid = (s + e) / 2;
    while (pi < pSpans.length && pSpans[pi][1] <= mid) pi++;
    while (ti < tSpans.length && tSpans[ti][1] <= mid) ti++;
    const pk = (pi < pSpans.length && pSpans[pi][0] <= mid && mid < pSpans[pi][1]) ? pSpans[pi][2] : null;
    const tk = (ti < tSpans.length && tSpans[ti][0] <= mid && mid < tSpans[ti][1]) ? tSpans[ti][2] : null;
    if (!pk && !tk) continue;
    const prev = out[out.length - 1];
    if (prev && prev.e === s && prev.pk === pk && prev.tk === tk) { prev.e = e; continue; }
    const both = !!(pk && tk);
    const fill = both ? 'rgba(168,85,247,0.17)' : pk ? 'rgba(79,142,247,0.16)' : 'rgba(247,79,116,0.16)';
    const bar  = both ? 'rgba(192,132,252,0.78)' : pk ? 'rgba(79,142,247,0.72)' : 'rgba(247,79,116,0.72)';
    const txt  = both ? 'rgba(216,180,254,0.94)' : pk ? 'rgba(147,197,253,0.92)' : 'rgba(253,164,175,0.92)';
    const label = both ? (pk === tk ? pk : `${pk} / ${tk}`) : (pk || tk);
    out.push({ s, e, pk, tk, fill, bar, txt, label });
  }
  return out;
}
const _estParents = (sp) => Array.isArray(sp[3]) && sp[3].length ? sp[3]
  : sp[2] === '4d-avg' ? [-2, -1, 1, 2]
  : sp[2] === '3d-avg' ? [-2, -1, 1]
  : sp[2] === '2d-fwd' ? [1, 2]
  : sp[2] === '2d-sym' ? [-1, 1]
  : sp[2] === '1d' ? [-1]
  : sp[2] === '1d-fwd' ? [1]
  : sp[2] === '2d' ? [-2]
  : [-2, -1];

// Cached per-span piecewise-constant anchor model keyed by (_realDataVersion, ch, spanS, spanE).
// Strictly anchored to the fixed span boundaries — NEVER to the moving viewport [t0, t1] —
// so panning/zooming ChartExplorer never warps or shifts a single point.
// Est Fit ALWAYS runs on the raw (unsmoothed) binary so anchor boundaries, multipliers,
// and r= figures are identical regardless of whether Smooth or Raw is selected in the UI.
const _RAW_FILE = 'every_second_counts_pvt_raw.pvd.gz';
const _getEstRawBuf = () => DATA_100M ? _realDataBuf : ((_realDataFile === _RAW_FILE && _realDataBuf) ? _realDataBuf : _rawAltBuf);

const _estFitModelCache = new Map();
let _estFitCacheBuf = null;

function _getEstSpanModel(ch, spanS, spanE, parents) {
  const rawBuf = _getEstRawBuf();
  if (!rawBuf) return null;
  if (_estFitCacheBuf !== rawBuf) {
    _estFitModelCache.clear();
    _estFitCacheBuf = rawBuf;
  }
  const key = `${ch}|${spanS}|${spanE}`;
  if (_estFitModelCache.has(key)) return _estFitModelCache.get(key);

  const chIdx = ch === 'pdp' ? 0 : 1;
  const maxIdx = Math.min(REAL_DATA_PAIR_COUNT - 1, (rawBuf.length >> 1) - 1);
  const DAY_SEC = 86400;
  const iSpanS = Math.max(1, Math.round((spanS - REAL_DATA_START_MS) / 1000));
  const iSpanE = Math.min(maxIdx, Math.round((spanE - REAL_DATA_START_MS) / 1000));
  const spanLen = iSpanE - iSpanS;
  if (spanLen < 30 || spanLen > 24 * 3600) {
    _estFitModelCache.set(key, null);
    return null;
  }

  // 10-second block prefix sums across [iSpanS, iSpanE): averages out Smooth-mode per-second
  // jitter while keeping full sensitivity for ~2–4 minute anchors and exact sum ratios (sy/sx).
  const stepSec = 10;
  const B = Math.floor(spanLen / stepSec);
  if (B < 3) {
    _estFitModelCache.set(key, null);
    return null;
  }
  const pN = new Float64Array(B + 1), pX = new Float64Array(B + 1), pY = new Float64Array(B + 1);
  const pXX = new Float64Array(B + 1), pYY = new Float64Array(B + 1), pXY = new Float64Array(B + 1);
  for (let b = 0; b < B; b++) {
    const i0 = iSpanS + b * stepSec;
    let ok = true, x = 0, y = 0;
    for (let s = 0; s < stepSec; s++) {
      const i = i0 + s;
      const dy = rawBuf.at(i * 2 + chIdx) - rawBuf.at((i - 1) * 2 + chIdx);
      if (Math.abs(dy) > 150) { ok = false; break; }
      y += dy;
      let xs = 0;
      for (let p = 0; p < parents.length; p++) {
        const j = i + parents[p] * DAY_SEC;
        if (j < 1 || j > maxIdx) { ok = false; break; }
        const dv = rawBuf.at(j * 2 + chIdx) - rawBuf.at((j - 1) * 2 + chIdx);
        if (Math.abs(dv) > 150) { ok = false; break; }
        xs += dv;
      }
      if (!ok) break;
      x += xs / parents.length;
    }
    x /= stepSec; y /= stepSec;
    pN[b + 1] = pN[b] + (ok ? 1 : 0);
    pX[b + 1] = pX[b] + (ok ? x : 0);
    pY[b + 1] = pY[b] + (ok ? y : 0);
    pXX[b + 1] = pXX[b] + (ok ? x * x : 0);
    pYY[b + 1] = pYY[b] + (ok ? y * y : 0);
    pXY[b + 1] = pXY[b] + (ok ? x * y : 0);
  }

  // Run multi-scale local Chow F-test under each physical gap-filler family once for the whole span:
  // - 'scale': y = a * x  (Oct–Feb multipliers; a = sy / sx is 100% immune to Smooth attenuation bias)
  // - 'drift': y = x + b  (Mar–Apr constant drift; b = (sy - sx) / n is likewise invariant to smoothing)
  const runFamily = (family) => {
    const fitRange = (L, R) => {
      const n = pN[R] - pN[L];
      if (n < 3) return { a: 1, b: 0, r: 0, sse: 0, n };
      const sx = pX[R] - pX[L], sy = pY[R] - pY[L];
      const sxx = pXX[R] - pXX[L], syy = pYY[R] - pYY[L], sxy = pXY[R] - pXY[L];
      const mx = sx / n, my = sy / n;
      const vx = sxx - n * mx * mx, vy = syy - n * my * my, cov = sxy - n * mx * my;
      const r = (vx > 1e-4 && vy > 1e-4) ? cov / Math.sqrt(vx * vy) : 0;
      if (family === 'drift') {
        const b = (sy - sx) / n;
        const sse = Math.max(0, syy + sxx + n * b * b - 2 * sxy - 2 * b * sy + 2 * b * sx);
        return { a: 1, b, r, sse, n };
      }
      const ratio = Math.abs(sx) > 0.1 * n ? (sy / sx) : 1;
      const a = (isFinite(ratio) && ratio > 0.05 && ratio < 12) ? ratio : 1;
      const sse = Math.max(0, syy + a * a * sxx - 2 * a * sxy);
      return { a, b: 0, r, sse, n };
    };

    const score = new Float64Array(B);
    const wins = [10, 24, 54]; // 100s, 4m, 9m local half-windows
    for (let wi = 0; wi < wins.length; wi++) {
      const W = wins[wi];
      if (B < 2 * W + 2) continue;
      for (let k = W; k <= B - W; k++) {
        const fL = fitRange(k - W, k), fR = fitRange(k, k + W), fW = fitRange(k - W, k + W);
        if (fL.n < 6 || fR.n < 6) continue;
        const resid = fL.sse + fR.sse;
        const gain = fW.sse - resid;
        if (gain <= 0) continue;
        const denom = Math.max(0.02, resid / Math.max(1, fW.n - 2));
        const fStat = gain / denom;
        if (fStat > score[k]) score[k] = fStat;
      }
    }

    const cands = [];
    const minSep = 9; // 90s minimum anchor spacing
    for (let k = minSep; k <= B - minSep; k++) {
      const v = score[k];
      if (v < 10) continue;
      let isPeak = true;
      for (let j = Math.max(minSep, k - minSep); j <= Math.min(B - minSep, k + minSep); j++) {
        if (score[j] > v) { isPeak = false; break; }
      }
      if (isPeak) cands.push(k);
    }

    const bounds = [0, ...cands, B];
    const refineAll = () => {
      for (let bi = 1; bi < bounds.length - 1; bi++) {
        const prev = bounds[bi - 1], cur = bounds[bi], next = bounds[bi + 1];
        const lo = Math.max(prev + 4, cur - 6), hi = Math.min(next - 4, cur + 6);
        let bestK = cur, bestSSE = Infinity;
        for (let k = lo; k <= hi; k++) {
          const s = fitRange(prev, k).sse + fitRange(k, next).sse;
          if (s < bestSSE) { bestSSE = s; bestK = k; }
        }
        bounds[bi] = bestK;
      }
    };
    refineAll();

    while (bounds.length > 2) {
      let worstIdx = -1, worstEff = Infinity;
      for (let bi = 1; bi < bounds.length - 1; bi++) {
        const prev = bounds[bi - 1], cur = bounds[bi], next = bounds[bi + 1];
        const fL = fitRange(prev, cur), fR = fitRange(cur, next), fW = fitRange(prev, next);
        const resid = fL.sse + fR.sse;
        const gain = Math.max(0, fW.sse - resid);
        const denom = Math.max(0.02, resid / Math.max(1, fW.n - 2));
        const fStat = gain / denom;
        const smallDiff = family === 'scale' ? Math.abs(fR.a - fL.a) < 0.08 : Math.abs(fR.b - fL.b) < 0.20;
        const edgeSliver = (bi === 1 && cur - prev < 8) || (bi === bounds.length - 2 && next - cur < 8);
        const eff = edgeSliver ? fStat * 0.1 : smallDiff ? fStat * 0.25 : fStat;
        if (eff < worstEff) { worstEff = eff; worstIdx = bi; }
      }
      if (worstEff < 15) {
        bounds.splice(worstIdx, 1);
        refineAll();
      } else break;
    }

    let totSSE = 0, totN = 0, rWeighted = 0;
    const rawSegs = [];
    for (let k = 0; k < bounds.length - 1; k++) {
      const f = fitRange(bounds[k], bounds[k + 1]);
      totSSE += f.sse; totN += f.n; rWeighted += f.r * f.n;
      rawSegs.push({ bL: bounds[k], bR: bounds[k + 1], a: f.a, b: f.b, r: f.r });
    }
    const bic = totN * Math.log(Math.max(1e-4, totSSE / Math.max(1, totN))) + rawSegs.length * Math.log(Math.max(2, totN)) * 3;
    return { family, bounds, rawSegs, bic, r: totN ? rWeighted / totN : 0 };
  };

  const resS = runFamily('scale');
  const resD = runFamily('drift');
  const best = resD.bic < resS.bic ? resD : resS;

  // Refine each interior 10s boundary to exact second within +-12s
  const secBounds = best.bounds.map((bk, idx) => idx === best.bounds.length - 1 ? iSpanE : iSpanS + bk * stepSec);
  for (let bi = 1; bi < secBounds.length - 1; bi++) {
    const sgL = best.rawSegs[bi - 1], sgR = best.rawSegs[bi];
    const iBase = Math.max(secBounds[bi - 1] + 15, secBounds[bi] - 12);
    const iHi = Math.min(secBounds[bi + 1] - 15, secBounds[bi] + 12);
    const len = iHi - iBase;
    if (len < 4) continue;
    let bestI = secBounds[bi], bestErr = Infinity;
    for (let sp = 0; sp <= len; sp++) {
      let err = 0;
      for (let s = 0; s < len; s++) {
        const i = iBase + s;
        const y = rawBuf.at(i * 2 + chIdx) - rawBuf.at((i - 1) * 2 + chIdx);
        if (Math.abs(y) > 150) continue;
        let xs = 0, bad = false;
        for (let p = 0; p < parents.length; p++) {
          const j = i + parents[p] * DAY_SEC;
          if (j < 1 || j > maxIdx) { bad = true; break; }
          const v = rawBuf.at(j * 2 + chIdx) - rawBuf.at((j - 1) * 2 + chIdx);
          if (Math.abs(v) > 150) { bad = true; break; }
          xs += v;
        }
        if (bad) continue;
        const x = xs / parents.length;
        const pred = s < sp ? (sgL.a * x + sgL.b) : (sgR.a * x + sgR.b);
        err += (y - pred) ** 2;
      }
      if (err < bestErr) { bestErr = err; bestI = iBase + sp; }
    }
    secBounds[bi] = bestI;
  }

  const segs = best.rawSegs.map((sg, k) => {
    const s = secBounds[k], e = secBounds[k + 1];
    return { s, e, sMs: REAL_DATA_START_MS + s * 1000, eMs: REAL_DATA_START_MS + e * 1000, a: sg.a, b: sg.b, r: sg.r };
  });
  const rWeighted = best.r, nWeighted = 1;

  // Precompute ONE fixed audit-free predicted & actual cumulative pair across [iSpanS - 4200, iSpanE + 600]
  // (covers up to 1hr lookback + 10m wings cleanly, 100% invariant to viewport panning/zooming).
  const iCumS = Math.max(1, iSpanS - 4200);
  const iCumE = Math.min(maxIdx, iSpanE + 600);
  const cumLen = iCumE - iCumS + 1;
  const predCum = new Float64Array(cumLen + 1);
  const actCum = new Float64Array(cumLen + 1);
  let sgIdx = 0;
  for (let k = 0; k < cumLen; k++) {
    const i = iCumS + k;
    while (sgIdx + 1 < segs.length && i >= segs[sgIdx + 1].s) sgIdx++;
    const sg = segs[sgIdx];
    const y = rawBuf.at(i * 2 + chIdx) - rawBuf.at((i - 1) * 2 + chIdx);
    const yClean = Math.abs(y) <= 150 ? y : 0;
    let xs = 0, bad = false;
    for (let p = 0; p < parents.length; p++) {
      const j = i + parents[p] * DAY_SEC;
      if (j < 1 || j > maxIdx) { bad = true; break; }
      const v = rawBuf.at(j * 2 + chIdx) - rawBuf.at((j - 1) * 2 + chIdx);
      if (Math.abs(v) > 150) { bad = true; break; }
      xs += v;
    }
    const pred1 = bad ? yClean : (sg.a * (xs / parents.length) + sg.b);
    predCum[k + 1] = predCum[k] + pred1;
    actCum[k + 1] = actCum[k] + yClean;
  }

  const model = { segs, predCum, actCum, iCumS, iCumE, cumLen, r: nWeighted ? rWeighted / nWeighted : 0 };
  _estFitModelCache.set(key, model);
  return model;
}

// Evaluates cached piecewise-constant anchor models across [t0, t1] for gain charts & ChartExplorer.
// Panning/zooming only slices the fixed cached predCum array — zero warping, zero recomputation.
function computeEstFitGain(ch, t0, t1, lbMs, perMinDiv, stripAudits, opts = {}) {
  const rawBuf = _getEstRawBuf();
  if (!rawBuf || t1 <= t0) return [];
  const spans = estRawSpansInRange(t0, t1, ch).filter(sp => sp[2] !== 'hourly');
  if (!spans.length) return [];
  const lbSec = Math.max(1, Math.round(lbMs / 1000));
  const div = perMinDiv > 1 ? perMinDiv : 1;
  const sampleTs = Array.isArray(opts.sampleTs) ? opts.sampleTs : null;
  const exactEverySec = !!opts.exactEverySec;
  const maxPts = opts.maxPts || 300;
  if (lbSec > 3600) return []; // 24hr gain lookback exceeds cached 1hr prefix padding
  const chIdx = ch === 'pdp' ? 0 : 1;
  const maxIdx = Math.min(REAL_DATA_PAIR_COUNT - 1, (rawBuf.length >> 1) - 1);

  const out = [];
  for (let si = 0; si < spans.length; si++) {
    const sp = spans[si];
    const spanS = sp[0], spanE = sp[1], kind = sp[2];
    if (kind === 'linear') {
      if (lbSec > 600) continue;
      const iS = Math.max(0, Math.min(maxIdx, Math.round((spanS - REAL_DATA_START_MS) / 1000)));
      const iE = Math.max(0, Math.min(maxIdx, Math.round((spanE - REAL_DATA_START_MS) / 1000)));
      if (iE <= iS) continue;
      const yS = rawBuf.at(iS * 2 + chIdx), yE = rawBuf.at(iE * 2 + chIdx);
      const rate = (yE - yS) / (iE - iS);
      const drawS = Math.max(t0, spanS), drawE = Math.min(t1, spanE);
      if (drawE <= drawS) continue;
      // Distinguish a single straight ramp (|y - line| <= 1.5) from a multi-step
      // piecewise-linear square-wave block: single ramps plot their exact constant line,
      // while stepped blocks plot the exact raw stepped waveform from the raw archive.
      let maxDev = 0;
      const checkStep = Math.max(1, Math.floor((iE - iS) / 200));
      for (let ii = iS; ii <= iE; ii += checkStep) {
        const dev = Math.abs(rawBuf.at(ii * 2 + chIdx) - (yS + rate * (ii - iS)));
        if (dev > maxDev) maxDev = dev;
      }
      if (maxDev <= 1.5) {
        const v = rate * lbSec / div;
        out.push({ kind, parents: null, r: null, mult: null, rate, segs: null, spanS, spanE, inPts: [[drawS, v], [drawE, v]], prePts: [], postPts: [] });
      } else {
        const tsList = [];
        if (sampleTs && sampleTs.length) {
          for (let k = 0; k < sampleTs.length; k++) {
            const t = sampleTs[k];
            if (t >= drawS && t <= drawE) tsList.push(t);
          }
        } else if (exactEverySec && (drawE - drawS) <= 12 * HOUR_MS) {
          const s0 = Math.ceil(drawS / 1000) * 1000;
          for (let t = s0; t <= drawE; t += 1000) tsList.push(t);
        } else {
          const stepMs = Math.max(1000, Math.round((t1 - t0) / maxPts / 1000) * 1000);
          const s0 = Math.ceil(drawS / stepMs) * stepMs;
          for (let t = s0; t <= drawE; t += stepMs) tsList.push(t);
        }
        const inPts = [];
        for (let k = 0; k < tsList.length; k++) {
          const t = tsList[k];
          const i1 = Math.floor((t - REAL_DATA_START_MS) / 1000);
          const i0 = i1 - lbSec;
          if (i0 < 0 || i1 > maxIdx) continue;
          inPts.push([t, (rawBuf.at(i1 * 2 + chIdx) - rawBuf.at(i0 * 2 + chIdx)) / div]);
        }
        if (inPts.length >= 2) out.push({ kind, parents: null, r: null, mult: null, rate: null, stepped: true, segs: null, spanS, spanE, inPts, prePts: [], postPts: [] });
      }
      continue;
    }
    const parents = _estParents(sp);
    if (spanE - spanS < lbMs * 1.1) continue;
    const model = _getEstSpanModel(ch, spanS, spanE, parents);
    if (!model) continue;

    // Fixed wing padding (independent of viewport width so wings don't jump while zooming!)
    const pad = Math.min((spanE - spanS) * 0.25, 10 * 60000);
    const prevEnd = si > 0 ? spans[si - 1][1] : -Infinity;
    const nextStart = si + 1 < spans.length ? spans[si + 1][0] : Infinity;
    const drawS = Math.max(t0, prevEnd, spanS - pad);
    const drawE = Math.min(t1, nextStart, spanE + pad);
    if (drawE <= drawS) continue;

    const tsList = [];
    if (sampleTs && sampleTs.length) {
      for (let k = 0; k < sampleTs.length; k++) {
        const t = sampleTs[k];
        if (t >= drawS && t <= drawE) tsList.push(t);
      }
    } else if (exactEverySec && (drawE - drawS) <= 12 * HOUR_MS) {
      const s0 = Math.ceil(drawS / 1000) * 1000;
      for (let t = s0; t <= drawE; t += 1000) tsList.push(t);
    } else {
      const stepMs = Math.max(1000, Math.round((t1 - t0) / maxPts / 1000) * 1000);
      const s0 = Math.ceil(drawS / stepMs) * stepMs;
      for (let t = s0; t <= drawE; t += stepMs) tsList.push(t);
    }

    const { predCum, actCum, iCumS, cumLen, segs, r: r1s } = model;
    const inPts = [], prePts = [], postPts = [];
    let rn = 0, rsx = 0, rsy = 0, rsxx = 0, rsyy = 0, rsxy = 0;
    for (let k = 0; k < tsList.length; k++) {
      const t = tsList[k];
      const i1 = Math.floor((t - REAL_DATA_START_MS) / 1000);
      const k1 = i1 - iCumS + 1;
      const k0 = k1 - lbSec;
      if (k0 < 0 || k1 > cumLen) continue;
      const v = (predCum[k1] - predCum[k0]) / div;
      if (t < spanS) prePts.push([t, v]);
      else if (t > spanE) postPts.push([t, v]);
      else {
        inPts.push([t, v]);
        const av = (actCum[k1] - actCum[k0]) / div;
        rn++; rsx += v; rsy += av; rsxx += v * v; rsyy += av * av; rsxy += v * av;
      }
    }
    if (prePts.length && inPts.length) prePts.push(inPts[0]);
    if (postPts.length && inPts.length) postPts.unshift(inPts[inPts.length - 1]);
    // Compute plotted-curve correlation so the badge always reflects the curves on screen
    let r = r1s;
    if (rn >= 12) {
      const rmx = rsx / rn, rmy = rsy / rn;
      const rvx = rsxx - rn * rmx * rmx, rvy = rsyy - rn * rmy * rmy, rcov = rsxy - rn * rmx * rmy;
      if (rvx > 1e-6 && rvy > 1e-6) r = Math.max(-1, Math.min(1, rcov / Math.sqrt(rvx * rvy)));
    }
    // Visible segments (for anchor markers and exact segment multiplier badges)
    const visSegs = segs.filter(sg => sg.eMs > t0 && sg.sMs < t1);
    const mult = visSegs.length === 1 ? visSegs[0].a : null;
    if (inPts.length >= 2) out.push({ kind, parents, r, mult, segs: visSegs, spanS, spanE, inPts, prePts, postPts });
  }
  return out;
}

// Reconstructs cumulative subscriber counts over each estimated span by integrating the
// neighbor-average trajectory anchored to the span's exact start & end counts.
function computeEstFitSubs(ch, t0, t1, maxPts = 140) {
  const rawBuf = _getEstRawBuf();
  if (!rawBuf || t1 <= t0) return [];
  const spans = estRawSpansInRange(t0, t1, ch).filter(sp => sp[2] !== 'hourly');
  if (!spans.length) return [];
  const chIdx = ch === 'pdp' ? 0 : 1;
  const maxIdx = Math.min(REAL_DATA_PAIR_COUNT - 1, (rawBuf.length >> 1) - 1);
  const valAt = (t) => {
    const i = Math.floor((t - REAL_DATA_START_MS) / 1000);
    return (i >= 0 && i <= maxIdx) ? rawBuf.at(i * 2 + chIdx) : null;
  };
  const avgValAt = (t, parents) => {
    let sum = 0;
    for (let k = 0; k < parents.length; k++) {
      const v = valAt(t + parents[k] * DAY_MS);
      if (v == null) return null;
      sum += v;
    }
    return sum / parents.length;
  };
  const out = [];
  for (const sp of spans) {
    const spanS = sp[0], spanE = sp[1], kind = sp[2];
    const y0 = valAt(spanS), y1 = valAt(spanE);
    if (y0 == null || y1 == null) continue;
    const drawS = Math.max(t0, spanS), drawE = Math.min(t1, spanE);
    if (drawE <= drawS) continue;
    if (kind === 'linear') {
      const rate = (y1 - y0) / Math.max(1, (spanE - spanS) / 1000);
      const n = Math.min(maxPts, Math.max(12, Math.round((drawE - drawS) / Math.max(1000, (t1 - t0) / maxPts))));
      const inPts = [];
      for (let k = 0; k <= n; k++) {
        const t = drawS + (drawE - drawS) * (k / n);
        const vt = valAt(t);
        if (vt != null) inPts.push([t, vt]);
      }
      if (inPts.length >= 2) out.push({ kind, parents: null, r: null, rate, spanS, spanE, inPts, prePts: [], postPts: [] });
      continue;
    }
    const parents = _estParents(sp);
    const x0 = avgValAt(spanS, parents), x1 = avgValAt(spanE, parents);
    if (x0 == null || x1 == null) continue;
    const totalDrift = (y1 - y0) - (x1 - x0);
    const n = Math.min(maxPts, Math.max(12, Math.round((drawE - drawS) / Math.max(1000, (t1 - t0) / maxPts))));
    const inPts = [];
    for (let k = 0; k <= n; k++) {
      const t = drawS + (drawE - drawS) * (k / n);
      const xt = avgValAt(t, parents);
      if (xt == null) continue;
      const frac = (t - spanS) / (spanE - spanS);
      inPts.push([t, y0 + (xt - x0) + totalDrift * frac]);
    }
    if (inPts.length >= 2) out.push({ kind, parents, r: null, spanS, spanE, inPts, prePts: [], postPts: [] });
  }
  return out;
}
const fmtEstTag = (kind, showMethod) => !kind ? null : (showMethod ? `(estimated · ${kind})` : '(estimated)');
// SocialBlade / FlareTV channel daily counts ([labelMs, value]; each value is the
// labelled day's 23:00 ET snapshot). AltScen: real snapshots up to the last one before
// ALT_START_MS, then the Alt Scenario series shifted by (alt - real) at that snapshot,
// so the counter continues from the real value with the alt daily gains (SB's offset
// is 0 there; FTV's alt series had already pulled ahead).
const _spliceDailyAlt = (real, alt) => {
  if (!ALT_SCEN || !alt.length) return real;
  const snap = (a) => a[0] + 27 * 3600000;   // 23:00 EDT
  const before = real.filter(a => snap(a) < ALT_START_MS);
  const last = before[before.length - 1];
  const altLast = last && alt.find(a => a[0] === last[0]);
  const off = altLast ? altLast[1] - last[1] : 0;
  return [...before, ...alt.filter(a => snap(a) >= ALT_START_MS).map(a => [a[0], a[1] - off])];
};
// Flare news / promotions: AltScen keeps real entries before ALT_START_MS, then only
// the Alt Scenario exclusive lists (real later events would contradict the scenario).
let FLARE_NEWS_ENTRIES, FLARE_PROMOTIONS, SBD_REAL, FTVD_REAL, REAL_AUDITS, REAL_AUDITS_MAJOR, REAL_AUDITS_SHOWN;
// For display (markers, labels, the Audit Time table): an audit spread over consecutive
// seconds of one channel (+700, +268 a second later) is one audit at its first second with
// the summed magnitude. Gain stripping keeps the per-second rows, which match the data.
// minute_total: the TSV repeats its per-minute total on every row of that minute (12 rows
// of +122 each carry 1463), so it counts once per minute; rows without one (exports) add
// their own magnitude.
function _groupAuditSeconds(list) {
  const out = [], open = {};
  const minuteOf = (a) => Math.floor(a.ms / 60000);
  for (const a of list) {
    const g = open[a.channel];
    if (g && a.ms - g.lastMs <= 1000) {
      g.magnitude += a.magnitude;
      if (a.minute_total == null) g.minute_total += a.magnitude;
      else if (!g.minutes.has(minuteOf(a))) { g.minutes.add(minuteOf(a)); g.minute_total += a.minute_total; }
      g.lastMs = a.ms;
      continue;
    }
    const n = { ...a, minute_total: a.minute_total ?? a.magnitude, lastMs: a.ms,
      minutes: new Set(a.minute_total != null ? [minuteOf(a)] : []) };
    open[a.channel] = n;
    out.push(n);
  }
  return out;
}
_onAltScen(() => {
  FLARE_NEWS_ENTRIES = DATA_100M ? [] : ALT_SCEN ? [..._REAL_NEWS.filter(e => e.ms < ALT_START_MS), ...ALT_NEWS_ENTRIES] : _REAL_NEWS;
  FLARE_PROMOTIONS   = DATA_100M ? [] : ALT_SCEN ? [..._REAL_PROMOS.filter(e => e.ms < ALT_START_MS), ...ALT_PROMOTIONS] : _REAL_PROMOS;
  // Blank CSV rows parse as 0 (SB has none from Aug 25): drop them, so the count holds its last value.
  const daily = (k) => _arr(k).filter(a => a[1] > 0);
  SBD_REAL  = _spliceDailyAlt(daily('SBD_REAL'),  _arr('SB_ALT'));
  FTVD_REAL = _spliceDailyAlt(daily('FTVD_REAL'), _arr('FTV_ALT'));
  // Real Data audit events: [{ms, channel, type, magnitude}], sorted chronologically.
  // AltScen: real audits before ALT_START_MS, then the Scenario export's audits.
  // Otherwise: real audits, then the extension export's audits (from EXT_START_MS).
  // Export audit times carry milliseconds; a per-second export only includes an audit
  // from the first whole second at/after it, so round up to that second - otherwise
  // Filter Audits strips the jump one second before it appears.
  const fromExport = (key, from) => (key === 'ALT_AUDITS' ? ALT_DS.audits : _arr(key))
    .map(a => ({ ms: Math.ceil(_etToUtc(a.ms) / 1000) * 1000, channel: a.channel, type: 'audit', magnitude: a.delta }))
    .filter(a => a.ms >= from);
  REAL_AUDITS = DATA_100M
    ? [..._arr('M100_AUDITS')].sort((x, y) => x.ms - y.ms)
    : ALT_SCEN
    ? [..._arr('REAL_AUDITS').filter(a => a.ms < ALT_START_MS), ...fromExport('ALT_AUDITS', ALT_START_MS)].sort((x, y) => x.ms - y.ms)
    : [..._arr('REAL_AUDITS').filter(a => a.ms < EXT_START_MS), ...fromExport('EXT_AUDITS', EXT_START_MS)].sort((x, y) => x.ms - y.ms);
  // Only major events (type === 'audit') are used for chart markers, gain stripping, and the
  // Audit Time table. Minor events are detected but excluded from all UI.
  REAL_AUDITS_MAJOR = REAL_AUDITS.filter(a => a.type === 'audit');
  REAL_AUDITS_SHOWN = _groupAuditSeconds(REAL_AUDITS_MAJOR);
});

import pdpIcon from './assets/pdpIcon.jpg';
import tsIcon from './assets/tsIcon.jpg';
import musicIcon from './assets/musicIcon.jpg';
import { gunzipIfNeeded, openPVD, PairSeries, unpackPVD } from './pvd.js';
import pdpBanner from './assets/pdpBanner.jpg';
import pdpBannerMilestone from './assets/Banner_PDPMilestoneCollection.jpg';
import tsBanner_3103 from './assets/tsBanner_3103.jpg';
import tsBanner_0104 from './assets/tsBanner_0104.jpg';
import tsBanner_0304 from './assets/tsBanner_0304.jpg';
import tsBanner_0604 from './assets/tsBanner_0604.jpg';
import tsBanner_0704 from './assets/tsBanner_0704.jpg';
import tsBanner_0904 from './assets/tsBanner_0904.jpg';
import tsBanner_1204 from './assets/tsBanner_1204.jpg';
import tsBanner_1504 from './assets/tsBanner_1504.jpg';
import tsBanner_1904 from './assets/tsBanner_1904.jpg';
import tsBanner_2204 from './assets/tsBanner_2204.jpg';
import tsBanner_2304 from './assets/tsBanner_2304.jpg';
import tsBanner_2404 from './assets/tsBanner_2404.jpg';
import tsBanner_2504 from './assets/tsBanner_2504.jpg';
import tsBanner_2604 from './assets/tsBanner_2604.jpg';
import tsBanner_2904 from './assets/tsBanner_2904.jpg';
import tsBanner_0205 from './assets/tsBanner_0205.jpg';
import tsBanner_0305 from './assets/tsBanner_0305.jpg';
import tsBanner_0905 from './assets/tsBanner_0905.jpg';
import tsBanner_1005 from './assets/tsBanner_1005.jpg';
import tsBanner_1305 from './assets/tsBanner_1305.jpg';
import tsBanner_1505 from './assets/tsBanner_1505.jpg';
import tsBanner_1605 from './assets/tsBanner_1605.jpg';
import tsBanner_1805 from './assets/tsBanner_1805.jpg';
import tsBanner_2005 from './assets/tsBanner_2005.jpg';
import tsBanner_2205 from './assets/tsBanner_2205.jpg';
import tsBanner_2505 from './assets/tsBanner_2505.jpg';
import tsBanner_0106 from './assets/tsBanner_0106.jpg';
import tsBanner_0306 from './assets/tsBanner_0306.jpg';
import tsBanner_0606 from './assets/tsBanner_0606.jpg';
import tsBanner_0906 from './assets/tsBanner_0906.jpg';
import tsBanner_1710 from './assets/tsBanner_1710.jpg';
import tsBanner_2110 from './assets/tsBanner_2110.jpg';
import tsBanner_2710 from './assets/tsBanner_2710.jpg';
import tsBanner_0111 from './assets/tsBanner_0111.jpg';
import tsBanner_0411 from './assets/tsBanner_0411.jpg';
import tsBanner_0611 from './assets/tsBanner_0611.jpg';
import tsBanner_1311 from './assets/tsBanner_1311.jpg';
import tsBanner_1411 from './assets/tsBanner_1411.jpg';
import tsBanner_1711 from './assets/tsBanner_1711.jpg';
import tsBanner_2411 from './assets/tsBanner_2411.jpg';
import tsBanner_2511 from './assets/tsBanner_2511.jpg';
import tsBanner_2711 from './assets/tsBanner_2711.jpg';
import tsBanner_2811 from './assets/tsBanner_2811.jpg';
import tsBanner_0112 from './assets/tsBanner_0112.jpg';
import tsBanner_0412 from './assets/tsBanner_0412.jpg';
import tsBanner_0512 from './assets/tsBanner_0512.jpg';
import tsBanner_0712 from './assets/tsBanner_0712.jpg';
import tsBanner_0812 from './assets/tsBanner_0812.jpg';
import tsBanner_1112 from './assets/tsBanner_1112.jpg';
import tsBanner_1412 from './assets/tsBanner_1412.jpg';
import tsBanner_1512 from './assets/tsBanner_1512.jpg';
import tsBanner_1812 from './assets/tsBanner_1812.jpg';
import tsBanner_1912 from './assets/tsBanner_1912.jpg';
import tsBanner_2012 from './assets/tsBanner_2012.jpg';
import tsBanner_2112 from './assets/tsBanner_2112.jpg';
import tsBanner_2212 from './assets/tsBanner_2212.jpg';
import tsBanner_2712 from './assets/tsBanner_2712.jpg';
import tsBanner_2812 from './assets/tsBanner_2812.jpg';
import tsBanner_3012 from './assets/tsBanner_3012.jpg';
import tsBanner_0501 from './assets/tsBanner_0501.jpg';
import tsBanner_0901 from './assets/tsBanner_0901.jpg';
import tsBanner_1001 from './assets/tsBanner_1001.jpg';
import tsBanner_1101 from './assets/tsBanner_1101.jpg';
import tsBanner_1301 from './assets/tsBanner_1301.jpg';
import tsBanner_1801 from './assets/tsBanner_1801.jpg';
import tsBanner_1901 from './assets/tsBanner_1901.jpg';
import tsBanner_2301 from './assets/tsBanner_2301.jpg';
import tsBanner_2401 from './assets/tsBanner_2401.jpg';
import tsBanner_2601 from './assets/tsBanner_2601.jpg';
import tsBanner_3001 from './assets/tsBanner_3001.jpg';
import tsBanner_0102 from './assets/tsBanner_0102.jpg';
import tsBanner_0502 from './assets/tsBanner_0502.jpg';
import tsBanner_0802 from './assets/tsBanner_0802.jpg';
import tsBanner_1302 from './assets/tsBanner_1302.jpg';
import tsBanner_1402 from './assets/tsBanner_1402.jpg';
import tsBanner_1602 from './assets/tsBanner_1602.jpg';
import tsBanner_1902 from './assets/tsBanner_1902.jpg';
import tsBanner_2202 from './assets/tsBanner_2202.jpg';
import tsBanner_2302 from './assets/tsBanner_2302.jpg';
import tsBanner_0103 from './assets/tsBanner_0103.jpg';
import tsBanner_0703 from './assets/tsBanner_0703.jpg';
import tsBanner_0803 from './assets/tsBanner_0803.jpg';
import tsBanner_1403 from './assets/tsBanner_1403.jpg';
import tsBanner_1603 from './assets/tsBanner_1603.jpg';
import tsBanner_1903 from './assets/tsBanner_1903.jpg';
import tsBanner_2103 from './assets/tsBanner_2103.jpg';
import tsBanner_2603 from './assets/tsBanner_2603.jpg';
import tsBanner_3003 from './assets/tsBanner_3003.jpg';
import flareTvIcon from './assets/flareTvIcon.jpg';
import sbIcon from './assets/sbIcon.jpg';
import sbLogo from './assets/sbLogo.png';
import sbLogoV2 from './assets/SBLOGO_V2.png';
import twitterIcon from './assets/twitterIcon.png';
import pollCheckmarkIcon from './assets/pollCheckmarkIcon.png';
import discordIcon from './assets/discordIcon.png';
import { LineChart, Line, XAxis, YAxis, Tooltip, ReferenceLine, Customized } from "./dashChart.jsx";
import Highcharts from "highcharts";

// Drop-in for recharts' ResponsiveContainer. Recharts applies a new size asynchronously,
// so after a zoom/resize every chart is drawn one frame at its old size. Here the size
// is committed with flushSync inside the ResizeObserver callback (after layout, before paint).
const ResponsiveContainer = ({ width = "100%", height = "100%", children }) => {
  const ref = useRef(null);
  const [size, setSize] = useState(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[entries.length - 1].contentRect;
      const w = Math.floor(r.width), h = Math.floor(r.height);
      flushSync(() => setSize(s => (s && s.w === w && s.h === h) ? s : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // The chart sits in an absolutely positioned layer so its fixed pixel size never feeds back
  // into the parent's min-content width (which would stop grid/flex cells from shrinking).
  return (
    <div ref={ref} style={{ width, height, position: "relative", minWidth: 0, minHeight: 0 }}>
      <div style={{ position: "absolute", left: 0, top: 0 }}>
        {size && size.w > 0 && size.h > 0 && React.cloneElement(React.Children.only(children), { width: size.w, height: size.h })}
      </div>
    </div>
  );
};

// - SOCIALBLADE CHARTS: Highcharts 7.0.1, the build socialblade.com/youtube/realtime shipped -
// Global options copied from SB's sb.js: Highcharts.setOptions({global:{useUTC:true},lang:{thousandsSep:','},credits:{enabled:false}})
Highcharts.setOptions({ global: { useUTC: true }, lang: { thousandsSep: ',' }, credits: { enabled: false } });
// Tick marks: Highcharts snaps them to whole pixels (crispLine) while labels sit at the exact
// position, so on a sliding axis the mark lagged and then jumped. Draw it unsnapped instead.
Highcharts.Tick.prototype.getMarkPath = function (x, y, tickLength, tickWidth, horiz) {
  return ['M', x, y, 'L', x + (horiz ? 0 : -tickLength), y + (horiz ? tickLength : 0)];
};
const SB_HC_FONT ='"Lucida Grande", "Lucida Sans Unicode", Arial, Helvetica, sans-serif';
// Per-chart options follow SB's #realtime-live-chart config: spline, no markers, datetime x
// axis with tickPixelInterval 150, no title/legend, yAxis plotLine at 0 (1px #808080),
// allowDecimals false. Tooltip/hover and animation are off (playback redraws every frame).
// Props: width/height (from ResponsiveContainer), data [{t, [yKey]}], color, lineWidth,
// margin [top,right,bottom,left] (fixed plot box, matches the old recharts layout),
// xMin/xMax, and either yMin/yMax (exact bounds) or yNice + ySoft (Highcharts picks round
// tick-aligned bounds over the data plus the live value ySoft).
// xLabels / yLabels: null hides the axis; else {fontSize, color, line, tick, tickLength, grid}.
// hcPlotW: draw the chart at the size SB's did (its plot this many px wide) and CSS-scale it into
// the box, so Highcharts' own tick choice, label sizes and wrapping match the real chart. Then
// Helper: min/max bucket decimation for Highcharts historical (yNice) charts only.
// Preserves exact first/last point and chronological min/max per bucket so no spike or audit is lost.
const _decimateMinMax = (data, yKey, maxPts) => {
  const n = data.length;
  if (n <= maxPts || maxPts < 6) {
    const pts = new Array(n);
    for (let i = 0; i < n; i++) pts[i] = [data[i].t, data[i][yKey] ?? null];
    return pts;
  }
  const buckets = Math.floor((maxPts - 2) / 2);
  const span = n - 2;
  const out = [[data[0].t, data[0][yKey] ?? null]];
  for (let b = 0; b < buckets; b++) {
    const lo = 1 + Math.floor((b * span) / buckets);
    const hi = 1 + Math.floor(((b + 1) * span) / buckets);
    let minI = -1, maxI = -1, minV = Infinity, maxV = -Infinity;
    for (let i = lo; i < hi; i++) {
      const v = data[i][yKey];
      if (v == null) continue;
      if (v < minV) { minV = v; minI = i; }
      if (v > maxV) { maxV = v; maxI = i; }
    }
    if (minI < 0) continue;
    if (minI === maxI) {
      out.push([data[minI].t, minV]);
    } else if (minI < maxI) {
      out.push([data[minI].t, minV], [data[maxI].t, maxV]);
    } else {
      out.push([data[maxI].t, maxV], [data[minI].t, minV]);
    }
  }
  out.push([data[n - 1].t, data[n - 1][yKey] ?? null]);
  return out;
};

// Lightweight direct-SVG sparkline for bare (!xLabels && !yLabels) SbHighchart slots.
// Renders every point without decimation and avoids Highcharts Point allocation/teardown
// across the 7 bare sparklines in SB V2 (and 2 in SB V1).
const _SbBareSparkline = ({ width, height, data, yKey, color, lineWidth, margin, xMin, xMax, yMin, yMax }) => {
  const svgRef = useRef(null);
  const clipIdRef = useRef('sbsp-' + Math.random().toString(36).slice(2, 9));
  const [mT, mR, mB, mL] = margin;
  const pw = Math.max(1, width - mL - mR);
  const ph = Math.max(1, height - mT - mB);

  const dPath = useMemo(() => {
    const n = data?.length || 0;
    if (!n || xMax <= xMin || yMax <= yMin) return '';
    const sx = pw / (xMax - xMin);
    const sy = ph / (yMax - yMin);
    const parts = [];
    let open = false;
    for (let i = 0; i < n; i++) {
      const pt = data[i];
      const v = pt[yKey];
      if (v == null) { open = false; continue; }
      const x = mL + (pt.t - xMin) * sx;
      const y = mT + (yMax - v) * sy;
      parts.push((open ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1));
      open = true;
    }
    return parts.join(' ');
  }, [data, yKey, mL, mT, pw, ph, xMin, xMax, yMin, yMax]);

  return (
    <svg ref={svgRef} width={width} height={height} style={{ display: 'block', overflow: 'hidden' }}>
      <defs>
        <clipPath id={clipIdRef.current}>
          <rect x={mL} y={mT} width={pw} height={ph}/>
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipIdRef.current})`}>
        {dPath && <path d={dPath} fill="none" stroke={color} strokeWidth={lineWidth} strokeLinecap="round" strokeLinejoin="round"/>}
      </g>
    </svg>
  );
};

// xLabels/yLabels sizes and tick intervals are in SB's pixels; width/height/margin/lineWidth stay
// in box pixels. Bare sparklines (!xLabels && !yLabels) bypass Highcharts via _SbBareSparkline.
const SbHighchart = (props) => {
  if (!props.xLabels && !props.yLabels && !props.yNice) {
    return <_SbBareSparkline {...props} yKey={props.yKey ?? 'g'} lineWidth={props.lineWidth ?? 2} margin={props.margin ?? [0, 0, 0, 0]}/>;
  }
  return <_SbHighchartAxes {...props}/>;
};

const _SbHighchartAxes = ({ width, height, data, yKey = 'g', color, lineWidth = 2, margin = [0, 0, 0, 0],
                       xMin, xMax, yMin, yMax, yNice = false, ySoft = null, xLabels = null, yLabels = null, hcPlotW = null }) => {
  const elRef = useRef(null), chartRef = useRef(null), lastRef = useRef({});
  const plotW = width - margin[1] - margin[3];
  const k = hcPlotW && plotW > 0 ? plotW / hcPlotW : 1;   // box px per chart px
  const cw = width / k, ch = height / k;
  const styleKey = JSON.stringify([color, lineWidth, margin, xLabels, yLabels, yNice, yKey, _dispTz, k]);
  useLayoutEffect(() => {
    const lblStyle = (l) => ({ fontSize: l.fontSize + 'px', color: l.color, fontFamily: SB_HC_FONT });
    chartRef.current = Highcharts.chart(elRef.current, {
      chart: { type: 'spline', animation: false, backgroundColor: 'transparent', width: cw, height: ch, margin: margin.map(m => m / k),
               spacing: [0, 0, 0, 0], reflow: false, style: { fontFamily: SB_HC_FONT } },
      time: { getTimezoneOffset: (t) => -_getDisplayOffset(t) * 60 },
      title: { text: '' }, legend: { enabled: false }, tooltip: { enabled: false }, exporting: { enabled: false },
      plotOptions: { series: { lineWidth: lineWidth / k, marker: { enabled: false }, animation: false, enableMouseTracking: false,
                               states: { hover: { enabled: false } } } },
      xAxis: {
        type: 'datetime', title: { text: '' }, tickPixelInterval: xLabels?.tickPixelInterval ?? 150, visible: !!xLabels,
        minPadding: 0, maxPadding: 0, startOnTick: false, endOnTick: false,
        ...(xLabels ? {
          labels: { style: { ...lblStyle(xLabels), ...(xLabels.nowrap ? { whiteSpace: 'nowrap' } : {}) }, autoRotation: false },
          lineWidth: xLabels.line ? 1 : 0, lineColor: xLabels.line || undefined,
          tickWidth: 1, tickColor: xLabels.tick, tickLength: xLabels.tickLength ?? 10,
        } : {}),
      },
      yAxis: {
        title: { text: '' }, allowDecimals: false, visible: !!yLabels,
        plotLines: [{ value: 0, width: 1, color: '#808080' }],
        minPadding: yNice ? 0.05 : 0, maxPadding: yNice ? 0.05 : 0, startOnTick: yNice, endOnTick: yNice,
        ...(yLabels ? {
          labels: { style: lblStyle(yLabels), formatter() { return Highcharts.numberFormat(this.value, -1); } },
          gridLineColor: yLabels.grid, gridLineWidth: yLabels.grid ? 1 : 0,
          ...(yLabels.tickPixelInterval ? { tickPixelInterval: yLabels.tickPixelInterval } : {}),
        } : { gridLineWidth: 0 }),
      },
      series: [{ data: [], color }],
    });
    lastRef.current = {};
    return () => { chartRef.current?.destroy(); chartRef.current = null; };
  }, [styleKey]);
  useLayoutEffect(() => {
    const c = chartRef.current;
    if (!c) return;
    const last = lastRef.current;
    let dirty = false;
    if (last.w !== cw || last.h !== ch) { c.setSize(cw, ch, false); last.w = cw; last.h = ch; dirty = true; }
    if (last.data !== data) {
      let pts;
      if (yNice) {
        // Historical charts only: min/max decimate to ~2 pts/px so Highcharts never
        // rebuilds 4,000 spline Point objects per redraw.
        const maxPts = Math.max(400, Math.round((plotW / k) * 2));
        pts = _decimateMinMax(data, yKey, maxPts);
      } else {
        pts = new Array(data.length);
        for (let i = 0; i < data.length; i++) pts[i] = [data[i].t, data[i][yKey] ?? null];
      }
      c.series[0].setData(pts, false, false, true);
      last.data = data; dirty = true;
    }
    let lo = yMin, hi = yMax;
    if (yNice) {
      if (last.extData !== data) {
        let a = Infinity, b = -Infinity;
        for (const d of data) { const v = d[yKey]; if (v != null) { if (v < a) a = v; if (v > b) b = v; } }
        last.extData = data; last.ext = [a, b];
      }
      [lo, hi] = last.ext;
      if (ySoft != null) { lo = Math.min(lo, ySoft); hi = Math.max(hi, ySoft); }
      if (!isFinite(lo)) { lo = undefined; hi = undefined; } else if (lo === hi) { lo -= 1; hi += 1; }
    }
    if (last.xMin !== xMin || last.xMax !== xMax) { c.xAxis[0].setExtremes(xMin, xMax, false, false); last.xMin = xMin; last.xMax = xMax; dirty = true; }
    if (last.yMin !== lo || last.yMax !== hi) { c.yAxis[0].setExtremes(lo, hi, false, false); last.yMin = lo; last.yMax = hi; dirty = true; }
    if (dirty) c.redraw(false);
  });
  return (
    <div style={{ width, height, overflow: 'hidden' }}>
      <div ref={elRef} style={{ width: cw, height: ch, transform: k !== 1 ? `scale(${k})` : undefined, transformOrigin: '0 0' }}/>
    </div>
  );
};

// - HOURLY DATA: H -
// Each row is [t, pt, tt] - three fields, no derivatives stored.
//   t  : timestamp in milliseconds since UNIX epoch (UTC). Each row
//        represents the cumulative state observed at this exact instant;
//        consecutive rows are spaced 1 hour apart.
//   pt : PDP cumulative subscriber count at time t, with audit
//        corrections applied (the displayed scenario value).
//   tt : TS  cumulative subscriber count at time t, with audit
//        corrections applied.
//
// Every other quantity the dashboard cares about - organic counts,
// hourly/daily growth deltas, the PDP-vs-TS gap - is a pure function of
// (pt, tt, audit history) and is computed once at module load by the
// derived-fields post-pass below the audit infrastructure. See that
// block for the exact formulas. This keeps the source of truth small
// and prevents staleness when pt or tt are edited.

// - AUDIT INFRASTRUCTURE: RAW HOURS + GENERATOR -
//
// Audits are defined in two layers. The raw layer specifies only the
// hour bucket and value of each audit - no within-hour position. The
// generator places each audit at a deterministic timestamp inside its
// hour using a fixed-seed PRNG, so the same set of timestamps is
// produced on every load. Re-running with a different seed reshuffles
// only positions within each hour; values and hour assignments are
// fixed inputs.
//
// Hour buckets are identified by their END timestamp. By the convention
// used elsewhere in this file, "hour slot 15:00" denotes the 60-minute
// window (14:00, 15:00] - the slot ending at 15:00.
//
// Pairing at placement time:
//   • PDP+TS audits in the same hour: bivariate gaussian, mildly
//     correlated so the two draws tend to occupy the same neighborhood
//     of the hour without sitting on top of each other (sigma = 4 min,
//     rho = 0.5; std of signed t1-t2 is about 4.0 min).
//   • Lone audits: univariate gaussian, same sigma.
// Generated gaussian draws are clamped to [hour_start+1min, hour_end-1s].

const _AUDIT_RNG_SEED = 0x5a17c0de;
const _AUDIT_SIGMA_MIN = 4;
const _AUDIT_RHO = 0.5;

const _auditMulberry = (s0) => {
  let s = s0 >>> 0;
  return () => {
    let t = (s = (s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

// One Box-Muller call yields two independent N(0,1) draws.
const _gaussPair = (rng) => {
  let u = rng(); while (u === 0) u = rng();
  const v = rng();
  const r = Math.sqrt(-2 * Math.log(u));
  return [r * Math.cos(2 * Math.PI * v), r * Math.sin(2 * Math.PI * v)];
};

const _fmtAuditDisplayTime = (ts) => {
  const d = new Date(ts + _getDisplayOffset(ts) * 3600000);
  const yr = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dy = String(d.getUTCDate()).padStart(2, '0');
  const h24 = d.getUTCHours();
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const ampm = h24 >= 12 ? 'pm' : 'am';
  const h12 = ((h24 + 11) % 12) + 1;
  return `${yr}-${mo}-${dy} ${h12}:${mi} ${ampm}`;
};

// Per-channel slices of REAL_AUDITS_MAJOR with prefix sums for O(log n) cumulative magnitude lookup.
// REAL_AUDITS is chronologically sorted (detect-audits.js guarantees this).
const _rdMkPfx = (arr) => arr.reduce((acc, a) => { acc.push((acc.length ? acc[acc.length - 1] : 0) + a.magnitude); return acc; }, []);
let _rdAuditPdp, _rdAuditTs, _rdAuditPdpPfx, _rdAuditTsPfx;
_onAltScen(() => {
  _rdAuditPdp = REAL_AUDITS_MAJOR.filter(a => a.channel === 'pdp');
  _rdAuditTs  = REAL_AUDITS_MAJOR.filter(a => a.channel === 'ts');
  _rdAuditPdpPfx = _rdMkPfx(_rdAuditPdp);
  _rdAuditTsPfx  = _rdMkPfx(_rdAuditTs);
});
// Cumulative magnitude of the events in arr (sorted, prefix sums pfx) with ms <= t.
const _cumAuditIn = (arr, pfx, t) => {
  if (!arr.length) return 0;
  let lo = 0, hi = arr.length - 1, res = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (arr[mid].ms <= t) { res = mid; lo = mid + 1; } else hi = mid - 1; }
  return res < 0 ? 0 : pfx[res];
};
// Returns cumulative audit magnitude for channel ch at all events with ms <= t.
const getRdCumAudit = (t, ch) => ch === 'pdp' ? _cumAuditIn(_rdAuditPdp, _rdAuditPdpPfx, t) : _cumAuditIn(_rdAuditTs, _rdAuditTsPfx, t);
// Channel ch's latest audit at or before t, if it fell within windowMs: { mag, ms } (ms =
// when it began), else null. The detector often splits one audit over neighbouring seconds
// (+7917 then +92 a second later), so rows chained <= AUDIT_MERGE_MS apart count as one
// audit and are summed.
const AUDIT_MERGE_MS = 60_000;
const getRdLastAudit = (t, ch, windowMs) => {
  const arr = ch === 'pdp' ? _rdAuditPdp : _rdAuditTs;
  let lo = 0, hi = arr.length - 1, res = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (arr[mid].ms <= t) { res = mid; lo = mid + 1; } else hi = mid - 1; }
  if (res < 0 || t - arr[res].ms > windowMs) return null;
  let mag = arr[res].magnitude, i = res;
  for (; i > 0 && arr[i].ms - arr[i - 1].ms <= AUDIT_MERGE_MS; i--) mag += arr[i - 1].magnitude;
  return { mag, ms: arr[i].ms };
};
// Excess vs OTL (Alt Scenario only): the audits of the excess series (Alt minus OTL, where
// OTL = the real timeline: real data, then the extension export). From ALT_START_MS: the
// Alt audits with their magnitude, the OTL audits negated (before it both are the same and
// cancel). Same shape as _rdAuditPdp/_rdAuditTs + prefix sums.
let _exAuditPdp = [], _exAuditTs = [], _exAuditPdpPfx = [], _exAuditTsPfx = [], EX_AUDITS_MAJOR = [], EX_AUDITS_SHOWN = [];
_onAltScen(() => {
  if (!ALT_SCEN) { _exAuditPdp = _exAuditTs = _exAuditPdpPfx = _exAuditTsPfx = EX_AUDITS_MAJOR = EX_AUDITS_SHOWN = []; return; }
  const otl = [..._arr('REAL_AUDITS').filter(a => a.ms < EXT_START_MS), ..._arr('EXT_AUDITS')
    .map(a => ({ ms: Math.ceil((a.ms + ALT_TZ_SHIFT_MS) / 1000) * 1000, channel: a.channel, type: 'audit', magnitude: a.delta }))
    .filter(a => a.ms >= EXT_START_MS)];
  EX_AUDITS_MAJOR = [
    ...REAL_AUDITS_MAJOR.filter(a => a.ms >= ALT_START_MS),
    ...otl.filter(a => a.type === 'audit' && a.ms >= ALT_START_MS).map(a => ({ ...a, magnitude: -a.magnitude, ...(a.minute_total != null ? { minute_total: -a.minute_total } : {}) })),
  ].sort((x, y) => x.ms - y.ms);
  EX_AUDITS_SHOWN = _groupAuditSeconds(EX_AUDITS_MAJOR);
  _exAuditPdp = EX_AUDITS_MAJOR.filter(a => a.channel === 'pdp');
  _exAuditTs  = EX_AUDITS_MAJOR.filter(a => a.channel === 'ts');
  _exAuditPdpPfx = _rdMkPfx(_exAuditPdp);
  _exAuditTsPfx  = _rdMkPfx(_exAuditTs);
});
const getExCumAudit = (t, ch) => ch === 'pdp' ? _cumAuditIn(_exAuditPdp, _exAuditPdpPfx, t) : _cumAuditIn(_exAuditTs, _exAuditTsPfx, t);

// rawArr: [[hourEndTs, channel, delta], ...]
// Returns: [[null, channel, delta, ts, displayTime], ...] sorted by ts.
// idx (slot 0) is unused downstream - kept for schema compatibility.
const _generateAuditPositions = (rawArr, seed) => {
  const HOUR = 60 * 60 * 1000;
  const SIGMA_MS = _AUDIT_SIGMA_MIN * 60 * 1000;
  const RHO = _AUDIT_RHO;
  // Sigma for cross-hour boundary placement: audits land ~2 min from the boundary on average
  const SIGMA_BOUNDARY_MS = 2 * 60 * 1000;
  const byHour = new Map();
  for (const [ts, ch, d, fixed] of rawArr) {
    if (!byHour.has(ts)) byHour.set(ts, []);
    byHour.get(ts).push({ ch, d, fixed: fixed != null ? fixed : null });
  }
  const sortedHours = [...byHour.keys()].sort((a, b) => a - b);
  const rng = _auditMulberry(seed);
  const out = [];

  // Pre-pass: find consecutive-hour cross-channel pairs (e.g. pdp at hour 14, ts at hour 15).
  // Both audits are placed near the shared boundary instead of each hour's midpoint.
  // Only fires when neither channel appears in the other's hour (no same-hour bivariate conflict).
  const crossHandled = new Set();
  const CROSS_CHANNEL_PAIRS = [['pdp','ts'],['ts','pdp']];

  // Pre-pass 0: manual fixed timestamps (audit_times.csv overrides). When an
  // audit carries an exact ms, emit it verbatim and mark its (hour:ch) slot so
  // the gaussian/boundary placement below skips it. Consumes no rng, so the
  // generated placement of the remaining audits stays deterministic.
  for (const tEnd of byHour.keys()) {
    for (const item of byHour.get(tEnd)) {
      if (item.fixed == null) continue;
      out.push([null, item.ch, item.d, item.fixed, _fmtAuditDisplayTime(item.fixed)]);
      crossHandled.add(`${tEnd}:${item.ch}`);
    }
  }

  for (let i = 0; i + 1 < sortedHours.length; i++) {
    const tA = sortedHours[i], tB = sortedHours[i + 1];
    if (tB - tA !== HOUR) continue;
    const itemsA = byHour.get(tA), itemsB = byHour.get(tB);
    const hasA = (ch) => itemsA.some(x => x.ch === ch);
    const hasB = (ch) => itemsB.some(x => x.ch === ch);

    for (const [chA, chB] of CROSS_CHANNEL_PAIRS) {
      if (!hasA(chA) || !hasB(chB)) continue;
      if (hasA(chB) || hasB(chA)) continue; // already paired within same hour
      const keyA = `${tA}:${chA}`, keyB = `${tB}:${chB}`;
      if (crossHandled.has(keyA) || crossHandled.has(keyB)) continue;

      // Boundary = tA (end of hour A = start of hour B)
      // A-side: place just before tA; B-side: place just after tA
      const [z1, z2] = _gaussPair(rng);
      const tPlaceA = Math.max(tA - HOUR + 60000, Math.min(tA - 1000,
                        Math.round(tA - Math.abs(z1) * SIGMA_BOUNDARY_MS)));
      const tPlaceB = Math.max(tA + 60000, Math.min(tB - 1000,
                        Math.round(tA + Math.abs(z2) * SIGMA_BOUNDARY_MS)));
      const itemA = itemsA.find(x => x.ch === chA);
      const itemB = itemsB.find(x => x.ch === chB);
      out.push([null, itemA.ch, itemA.d, tPlaceA, _fmtAuditDisplayTime(tPlaceA)]);
      out.push([null, itemB.ch, itemB.d, tPlaceB, _fmtAuditDisplayTime(tPlaceB)]);
      crossHandled.add(keyA);
      crossHandled.add(keyB);
      break;
    }
  }

  for (const tEnd of sortedHours) {
    const tStart = tEnd - HOUR;
    const center = tStart + 30 * 60 * 1000;
    const lo = tStart + 60 * 1000;       // 1-minute margin from slot start (≥ 14:01)
    const hi = tEnd - 1000;              // 1-second margin from slot end
    const clamp = (t) => Math.max(lo, Math.min(hi, Math.round(t)));
    const items = byHour.get(tEnd);
    const used = new Array(items.length).fill(false);
    items.forEach((x, i) => { if (crossHandled.has(`${tEnd}:${x.ch}`)) used[i] = true; });

    const idxOf = (chName) => items.findIndex((x, i) => !used[i] && x.ch === chName);
    const placeBivariate = (i1, i2) => {
      const [z1, z2] = _gaussPair(rng);
      const t1 = clamp(center + SIGMA_MS * z1);
      const t2 = clamp(center + SIGMA_MS * (RHO * z1 + Math.sqrt(1 - RHO * RHO) * z2));
      out.push([null, items[i1].ch, items[i1].d, t1, _fmtAuditDisplayTime(t1)]);
      out.push([null, items[i2].ch, items[i2].d, t2, _fmtAuditDisplayTime(t2)]);
      used[i1] = used[i2] = true;
    };
    const placeUnivariate = (i) => {
      const [z] = _gaussPair(rng);
      const t = clamp(center + SIGMA_MS * z);
      out.push([null, items[i].ch, items[i].d, t, _fmtAuditDisplayTime(t)]);
      used[i] = true;
    };

    const pdpI = idxOf('pdp'),  tsI   = idxOf('ts');
    if (pdpI >= 0 && tsI   >= 0) placeBivariate(pdpI, tsI);
    for (let i = 0; i < items.length; i++) if (!used[i]) placeUnivariate(i);
  }

  out.sort((a, b) => a[3] - b[3]);
  return out;
};


// =
// BASE64 IMAGE ASSETS - DO NOT VIEW OR EXPAND THIS REGION
// The next ~10 lines contain roughly 130 KB of base64 payload across
// 37 constants: pdpIcon, tsIcon, pdpBanner, 30 x tsBanner_DDMM, flareTvIcon,
// sbIcon, sbLogo, twitterIcon.
// To edit one: target it by name with str_replace.
// To navigate past: jump to the closing sentinel further below.
// =


// =
// END BASE64 IMAGE ASSETS
// =


// T-Series channel banner schedule. The real T-Series channel rotated its
// cover banner every few days during the race, so reproducing the stream
// faithfully means selecting the banner that was live at `clockTime`.
//
// Each entry's `startAt` is the UTC moment that banner becomes active.
// The array must stay sorted ascending by startAt. Most switchovers land
// at 00:00 UTC of the date on the filename, but some are hour-precision:
//
//   • Mar 31 banner stays live until Apr 1 13:00 UTC / 9am EDT (not midnight).
//
// Adding a new banner: import the constant in the base64 block above,
// then insert a new entry here in chronological position.
// Schedule entries are written as the UTC date; any entry at 00:00 UTC is moved to
// 12:00 AM US Eastern on that date (04:00 UTC in EDT, 05:00 UTC in EST).
// Entries with an explicit hour are left as written.
const _bannerEtMidnight = (t) => {
  if (new Date(t).getUTCHours() !== 0) return t;
  const probe = t + 5 * 3600000;
  const edt = (probe >= Date.UTC(2019, 2, 10, 7) && probe < Date.UTC(2019, 10, 3, 6)) || probe < Date.UTC(2018, 10, 4, 6);
  return t + (edt ? 4 : 5) * 3600000;
};
const _toEt = (list) => list.map(b => ({ ...b, startAt: _bannerEtMidnight(b.startAt) }));

const PDP_BANNERS = _toEt([
  { startAt: Date.UTC(2019, 2, 31, 0, 0), data: pdpBanner },           // start -> Jun 1
  { startAt: Date.UTC(2019, 5,  1, 4, 0), data: pdpBannerMilestone },  // Jun 1+
]);

const TS_BANNERS = _toEt([
  { startAt: Date.UTC(2018,  9, 17, 0, 0), data: tsBanner_1710 },  // Oct 17 2018
  { startAt: Date.UTC(2018,  9, 21, 0, 0), data: tsBanner_2110 },  // Oct 21 2018
  { startAt: Date.UTC(2018,  9, 27, 0, 0), data: tsBanner_2710 },  // Oct 27 2018
  { startAt: Date.UTC(2018, 10,  1, 0, 0), data: tsBanner_0111 },  // Nov 1 2018
  { startAt: Date.UTC(2018, 10,  4, 0, 0), data: tsBanner_0411 },  // Nov 4 2018
  { startAt: Date.UTC(2018, 10,  6, 0, 0), data: tsBanner_0611 },  // Nov 6 2018
  { startAt: Date.UTC(2018, 10, 13, 0, 0), data: tsBanner_1311 },  // Nov 13 2018
  { startAt: Date.UTC(2018, 10, 14, 0, 0), data: tsBanner_1411 },  // Nov 14 2018
  { startAt: Date.UTC(2018, 10, 17, 0, 0), data: tsBanner_1711 },  // Nov 17 2018
  { startAt: Date.UTC(2018, 10, 24, 0, 0), data: tsBanner_2411 },  // Nov 24 2018
  { startAt: Date.UTC(2018, 10, 25, 0, 0), data: tsBanner_2511 },  // Nov 25 2018
  { startAt: Date.UTC(2018, 10, 27, 0, 0), data: tsBanner_2711 },  // Nov 27 2018
  { startAt: Date.UTC(2018, 10, 28, 0, 0), data: tsBanner_2811 },  // Nov 28 2018
  { startAt: Date.UTC(2018, 11,  1, 0, 0), data: tsBanner_0112 },  // Dec 1 2018
  { startAt: Date.UTC(2018, 11,  4, 0, 0), data: tsBanner_0412 },  // Dec 4 2018
  { startAt: Date.UTC(2018, 11,  5, 0, 0), data: tsBanner_0512 },  // Dec 5 2018
  { startAt: Date.UTC(2018, 11,  7, 0, 0), data: tsBanner_0712 },  // Dec 7 2018
  { startAt: Date.UTC(2018, 11,  8, 0, 0), data: tsBanner_0812 },  // Dec 8 2018
  { startAt: Date.UTC(2018, 11, 11, 0, 0), data: tsBanner_1112 },  // Dec 11 2018
  { startAt: Date.UTC(2018, 11, 14, 0, 0), data: tsBanner_1412 },  // Dec 14 2018
  { startAt: Date.UTC(2018, 11, 15, 0, 0), data: tsBanner_1512 },  // Dec 15 2018
  { startAt: Date.UTC(2018, 11, 18, 0, 0), data: tsBanner_1812 },  // Dec 18 2018
  { startAt: Date.UTC(2018, 11, 19, 0, 0), data: tsBanner_1912 },  // Dec 19 2018
  { startAt: Date.UTC(2018, 11, 20, 0, 0), data: tsBanner_2012 },  // Dec 20 2018
  { startAt: Date.UTC(2018, 11, 21, 0, 0), data: tsBanner_2112 },  // Dec 21 2018
  { startAt: Date.UTC(2018, 11, 22, 0, 0), data: tsBanner_2212 },  // Dec 22 2018
  { startAt: Date.UTC(2018, 11, 27, 0, 0), data: tsBanner_2712 },  // Dec 27 2018
  { startAt: Date.UTC(2018, 11, 28, 0, 0), data: tsBanner_2812 },  // Dec 28 2018
  { startAt: Date.UTC(2018, 11, 30, 0, 0), data: tsBanner_3012 },  // Dec 30 2018
  { startAt: Date.UTC(2019,  0,  5, 0, 0), data: tsBanner_0501 },  // Jan 5 2019
  { startAt: Date.UTC(2019,  0,  9, 0, 0), data: tsBanner_0901 },  // Jan 9 2019
  { startAt: Date.UTC(2019,  0, 10, 0, 0), data: tsBanner_1001 },  // Jan 10 2019
  { startAt: Date.UTC(2019,  0, 11, 0, 0), data: tsBanner_1101 },  // Jan 11 2019
  { startAt: Date.UTC(2019,  0, 13, 0, 0), data: tsBanner_1301 },  // Jan 13 2019
  { startAt: Date.UTC(2019,  0, 18, 0, 0), data: tsBanner_1801 },  // Jan 18 2019
  { startAt: Date.UTC(2019,  0, 19, 0, 0), data: tsBanner_1901 },  // Jan 19 2019
  { startAt: Date.UTC(2019,  0, 23, 0, 0), data: tsBanner_2301 },  // Jan 23 2019
  { startAt: Date.UTC(2019,  0, 24, 0, 0), data: tsBanner_2401 },  // Jan 24 2019
  { startAt: Date.UTC(2019,  0, 26, 0, 0), data: tsBanner_2601 },  // Jan 26 2019
  { startAt: Date.UTC(2019,  0, 30, 0, 0), data: tsBanner_3001 },  // Jan 30 2019
  { startAt: Date.UTC(2019,  1,  1, 0, 0), data: tsBanner_0102 },  // Feb 1 2019
  { startAt: Date.UTC(2019,  1,  5, 0, 0), data: tsBanner_0502 },  // Feb 5 2019
  { startAt: Date.UTC(2019,  1,  8, 0, 0), data: tsBanner_0802 },  // Feb 8 2019
  { startAt: Date.UTC(2019,  1, 13, 0, 0), data: tsBanner_1302 },  // Feb 13 2019
  { startAt: Date.UTC(2019,  1, 14, 0, 0), data: tsBanner_1402 },  // Feb 14 2019
  { startAt: Date.UTC(2019,  1, 16, 0, 0), data: tsBanner_1602 },  // Feb 16 2019
  { startAt: Date.UTC(2019,  1, 19, 0, 0), data: tsBanner_1902 },  // Feb 19 2019
  { startAt: Date.UTC(2019,  1, 22, 0, 0), data: tsBanner_2202 },  // Feb 22 2019
  { startAt: Date.UTC(2019,  1, 23, 0, 0), data: tsBanner_2302 },  // Feb 23 2019
  { startAt: Date.UTC(2019,  2,  1, 0, 0), data: tsBanner_0103 },  // Mar 1 2019
  { startAt: Date.UTC(2019,  2,  7, 0, 0), data: tsBanner_0703 },  // Mar 7 2019
  { startAt: Date.UTC(2019,  2,  8, 0, 0), data: tsBanner_0803 },  // Mar 8 2019
  { startAt: Date.UTC(2019,  2, 14, 0, 0), data: tsBanner_1403 },  // Mar 14 2019
  { startAt: Date.UTC(2019,  2, 16, 0, 0), data: tsBanner_1603 },  // Mar 16 2019
  { startAt: Date.UTC(2019,  2, 19, 0, 0), data: tsBanner_1903 },  // Mar 19 2019
  { startAt: Date.UTC(2019,  2, 21, 0, 0), data: tsBanner_2103 },  // Mar 21 2019
  { startAt: Date.UTC(2019,  2, 26, 0, 0), data: tsBanner_2603 },  // Mar 26 2019
  { startAt: Date.UTC(2019,  2, 30, 0, 0), data: tsBanner_3003 },  // Mar 30 2019
  { startAt: Date.UTC(2019,  2, 31, 0, 0), data: tsBanner_3103 },  // Mar 31 -> Apr 1 13:00 UTC (9am EDT)
  { startAt: Date.UTC(2019, 3,  1, 13, 0), data: tsBanner_0104 },  // Apr 1  13:00 UTC ->
  { startAt: Date.UTC(2019, 3,  3, 0, 0), data: tsBanner_0304 },  // Apr 3
  { startAt: Date.UTC(2019, 3,  6, 0, 0), data: tsBanner_0604 },  // Apr 6
  { startAt: Date.UTC(2019, 3,  7, 0, 0), data: tsBanner_0704 },  // Apr 7
  { startAt: Date.UTC(2019, 3,  9, 0, 0), data: tsBanner_0904 },  // Apr 9
  { startAt: Date.UTC(2019, 3, 12, 0, 0), data: tsBanner_1204 },  // Apr 12
  { startAt: Date.UTC(2019, 3, 15, 0, 0), data: tsBanner_1504 },  // Apr 15
  { startAt: Date.UTC(2019, 3, 19, 0, 0), data: tsBanner_1904 },  // Apr 19
  { startAt: Date.UTC(2019, 3, 22, 0, 0), data: tsBanner_2204 },  // Apr 22
  { startAt: Date.UTC(2019, 3, 23, 0, 0), data: tsBanner_2304 },  // Apr 23
  { startAt: Date.UTC(2019, 3, 24, 0, 0), data: tsBanner_2404 },  // Apr 24
  { startAt: Date.UTC(2019, 3, 25, 0, 0), data: tsBanner_2504 },  // Apr 25
  { startAt: Date.UTC(2019, 3, 26, 0, 0), data: tsBanner_2604 },  // Apr 26
  { startAt: Date.UTC(2019, 3, 29, 0, 0), data: tsBanner_2904 },  // Apr 29
  { startAt: Date.UTC(2019, 4,  2, 4, 0), data: tsBanner_0205 },  // May 2
  { startAt: Date.UTC(2019, 4,  3, 4, 0), data: tsBanner_0305 },  // May 3
  { startAt: Date.UTC(2019, 4,  9, 4, 0), data: tsBanner_0905 },  // May 9
  { startAt: Date.UTC(2019, 4, 10, 4, 0), data: tsBanner_1005 },  // May 10
  { startAt: Date.UTC(2019, 4, 13, 4, 0), data: tsBanner_1305 },  // May 13
  { startAt: Date.UTC(2019, 4, 15, 4, 0), data: tsBanner_1505 },  // May 15
  { startAt: Date.UTC(2019, 4, 16, 4, 0), data: tsBanner_1605 },  // May 16
  { startAt: Date.UTC(2019, 4, 18, 4, 0), data: tsBanner_1805 },  // May 18
  { startAt: Date.UTC(2019, 4, 20, 4, 0), data: tsBanner_2005 },  // May 20
  { startAt: Date.UTC(2019, 4, 22, 4, 0), data: tsBanner_2205 },  // May 22
  { startAt: Date.UTC(2019, 4, 25, 4, 0), data: tsBanner_2505 },  // May 25
  { startAt: Date.UTC(2019, 5,  1, 4, 0), data: tsBanner_0106 },  // Jun 1
  { startAt: Date.UTC(2019, 5,  3, 4, 0), data: tsBanner_0306 },  // Jun 3
  { startAt: Date.UTC(2019, 5,  6, 4, 0), data: tsBanner_0606 },  // Jun 6
  { startAt: Date.UTC(2019, 5,  9, 4, 0), data: tsBanner_0906 },  // Jun 9
]);

const TS_BANNERS_RARE = TS_BANNERS.filter(b => new Set([
  Date.UTC(2019, 2, 31, 0, 0), Date.UTC(2019, 3,  1, 13, 0),
  Date.UTC(2019, 3,  7, 0, 0), Date.UTC(2019, 3, 15, 0, 0),
  Date.UTC(2019, 3, 19, 0, 0), Date.UTC(2019, 3, 24, 0, 0),
  Date.UTC(2019, 3, 29, 0, 0), Date.UTC(2019, 4,  3, 4, 0),
  Date.UTC(2019, 4, 10, 4, 0), Date.UTC(2019, 4, 15, 4, 0),
  Date.UTC(2019, 4, 20, 4, 0), Date.UTC(2019, 4, 25, 4, 0),
  Date.UTC(2019, 5,  1, 4, 0), Date.UTC(2019, 5,  6, 4, 0),
].map(_bannerEtMidnight)).has(b.startAt));

// Resolve the T-Series banner active at a given clockTime. Linear scan
// over a short sorted array - at 16 entries this is microseconds per
// call and needs no caching. Before the first banner's startAt we fall
// back to the earliest entry (the stream always has *some* banner).
const resolveTsBanner = (clockTime, banners = TS_BANNERS) => {
  const t = clockTime || 0;
  let chosen = banners[0].data;
  for (const b of banners) {
    if (b.startAt <= t) chosen = b.data;
    else break;
  }
  return chosen;
};


// - DATA UNPACKING -
// H rows store only [t, pt, tt]. Every derived field on a RAW entry
// (ph, th, pd, td, g, opt, ott) is filled in by the derived-fields
// post-pass further down the file, after the audit infrastructure is
// available. See that block for the exact formulas and a description
// of each field.
const unpack = (a) => ({ t:a[0], pt:a[1], tt:a[2] });
const RAW = H.map(unpack);
const HIST_START = 505;  // Mar 22 2AM
const PLAY_START = 743;  // Apr 1 0AM - inflection trigger-search start (semantic), NOT the seek limit
const SEEK_START = 0;    // playhead/slider can scrub back to the true start of the data

const _SS_KEY = 'scenario_state';
let _ssCache = null;
const _loadSS = () => {
  if (_ssCache !== null) return _ssCache;
  try { _ssCache = JSON.parse(localStorage.getItem(_SS_KEY) || '{}'); } catch { _ssCache = {}; }
  return _ssCache;
};
const _saveSS = (d) => {
  _ssCache = Object.assign(_ssCache || {}, d);
  try { localStorage.setItem(_SS_KEY, JSON.stringify(_ssCache)); } catch {}
};
// Loading the page resumes the last visit (view, settings, position, play state). At /live,
// or with no visit saved yet, it applies the startup preset instead: at Now and playing.
const KEEP_STATE_ON_LOAD = !_urlHas('live') && _loadSS().pos != null;

// Auto-reset of the historical sub-gap chart: when the playhead crosses
// April 29 6 PM (timestamp values in this file display as UTC but are
// actually EDT - the constant matches that convention), the SocialBlade
// chart reseeds its start to that boundary so it begins recording from
// then on. HIST_AUTO_RESET_IDX is the matching hourly RAW index, found
// once at module load so the per-render effect just compares.
// Sub Gap Window = 0: the historical chart starts at the latest of these instead of rolling.
// In UTC; the comments are the Eastern times (EDT +4, EST +5 from Nov 4 to Mar 10 2:00).
const SB_GAP_RESETS = [
  Date.UTC(2018, 9, 17, 4),    // Oct 17 00:00 (start of the data)
  Date.UTC(2018, 9, 24, 4),    // Oct 24 00:00
  Date.UTC(2018, 9, 29, 4),    // Oct 29 00:00
  Date.UTC(2018, 10, 2, 21),   // Nov 2 17:00
  Date.UTC(2018, 10, 6, 5),    // Nov 6 00:00
  Date.UTC(2018, 10, 9, 21),   // Nov 9 16:00
  Date.UTC(2018, 11, 9, 20),   // Dec 9 15:00
  Date.UTC(2018, 11, 16, 21),  // Dec 16 16:00
  Date.UTC(2019, 1, 19, 17),   // Feb 19 12:00
  Date.UTC(2019, 2, 10, 7),    // Mar 10 2:00 (the moment DST starts)
  Date.UTC(2019, 2, 11, 21),   // Mar 11 17:00
  Date.UTC(2019, 2, 22, 6),    // Mar 22 02:00
  Date.UTC(2019, 3, 29, 22),   // Apr 29 18:00
];
const HIST_AUTO_RESET_TS = Date.UTC(2019, 3, 29, 18, 0);
const HIST_AUTO_RESET_IDX = (() => {
  for (let i = 0; i < RAW.length; i++) {
    if (RAW[i].t >= HIST_AUTO_RESET_TS) return i;
  }
  return RAW.length - 1;
})();
// SB V2 layout activates at May 20 00:00 EDT with AltScen on, at Apr 29 18:00 EDT with real
// data + extension, and is always on in 100M. All May/June switch dates in this file are
// Eastern (EDT = UTC-4), matching Scenario.
let SB_V2_TS;
_onAltScen(() => { SB_V2_TS = DATA_100M ? -Infinity : ALT_SCEN ? Date.UTC(2019, 4, 20, 4, 0) : Date.UTC(2019, 3, 29, 22, 0); });
// The later SB V2 phases are computed from the data, not dated: the "TS Pass PDP"
// prediction starts at TS_SLOWDOWN_TS (showMidMode), and the Music/TS/PDP order flip
// happens at TS_LEAD_TS - the first full hour after T-Series overtakes (showTsOverMode).
const HIST_V2_RESET_IDX = (() => {
  for (let i = 0; i < RAW.length; i++) {
    if (RAW[i].t >= SB_V2_TS) return i;
  }
  return RAW.length - 1;
})();

// First hour at which T-Series has BOTH passed 100M subs AND moved into the
// lead (TS > PDP). "T-Series takes the lead" layout switches key off this
// computed hour instead of a hardcoded date, so editing the Scenario CSV moves
// them automatically. Infinity = TS never leads past 100M in the loaded data.
let TS_LEAD_TS = (() => {
  for (let i = 0; i < RAW.length; i++) {
    if (RAW[i].tt >= 100000000 && RAW[i].tt > RAW[i].pt) return RAW[i].t;
  }
  return Infinity;
})();

// First hour at which BOTH channels are past 100M AND PewDiePie's trailing
// 5-day growth is below T-Series' (PDP DECELERATING relative to TS - this is
// NOT the overtake, it is the earlier slowdown). Drives the SB V2 "TS Pass PDP"
// PREDICTION phase (showMidMode), shown before TS actually leads. 5-day lookback
// is time-based (handles any gaps in the hourly grid). Infinity = never.
let TS_SLOWDOWN_TS = (() => {
  const DAY5 = 5 * 86400000;
  for (let i = 0; i < RAW.length; i++) {
    if (RAW[i].pt < 100000000 || RAW[i].tt < 100000000) continue;
    const t0 = RAW[i].t - DAY5;
    let j = i;
    while (j > 0 && RAW[j].t > t0) j--;
    const pdp5d = RAW[i].pt - RAW[j].pt;
    const ts5d  = RAW[i].tt - RAW[j].tt;
    if (pdp5d < ts5d) return RAW[i].t;
  }
  return Infinity;
})();

// First hour each 100M milestone is reached, computed from the data (drives the
// Flare subtitle). Infinity if never reached.
let PDP_100M_TS = (() => {
  for (let i = 0; i < RAW.length; i++) if (RAW[i].pt >= 100000000) return RAW[i].t;
  return Infinity;
})();
let TS_100M_TS = (() => {
  for (let i = 0; i < RAW.length; i++) if (RAW[i].tt >= 100000000) return RAW[i].t;
  return Infinity;
})();
let BOTH_100M_TS = (() => {
  for (let i = 0; i < RAW.length; i++) if (RAW[i].pt >= 100000000 && RAW[i].tt >= 100000000) return RAW[i].t;
  return Infinity;
})();
// Leaving AltScen restores the RAW-based values (an Alt data load recomputes them).
const _SWITCH_TIMES_RAW = { TS_LEAD_TS, TS_SLOWDOWN_TS, PDP_100M_TS, TS_100M_TS, BOTH_100M_TS };
_onAltScen(() => {
  ({ TS_LEAD_TS, TS_SLOWDOWN_TS, PDP_100M_TS, TS_100M_TS, BOTH_100M_TS } = _SWITCH_TIMES_RAW);
});

// AltScen / 100M: RAW is empty in real mode, so recompute the switch times above with the
// same rules from on-the-hour samples of the per-second data, once it has loaded.
function _recomputeSwitchTimesFromBuf(buf) {
  const H = [];
  const t0 = Math.ceil(REAL_DATA_START_MS / 3600000) * 3600000;
  for (let t = t0; t <= REAL_DATA_END_MS; t += 3600000) {
    const i = (t - REAL_DATA_START_MS) / 1000;
    H.push({ t, pt: buf.at(i * 2), tt: buf.at(i * 2 + 1) });
  }
  const first = (pred) => { for (let i = 0; i < H.length; i++) if (pred(H[i], i)) return H[i].t; return Infinity; };
  TS_LEAD_TS = first(r => r.tt >= 100000000 && r.tt > r.pt);
  TS_SLOWDOWN_TS = first((r, i) => {
    if (r.pt < 100000000 || r.tt < 100000000 || i < 120) return false;
    const b = H[i - 120];   // 5 days back (hourly grid)
    return (r.pt - b.pt) < (r.tt - b.tt);
  });
  PDP_100M_TS = first(r => r.pt >= 100000000);
  TS_100M_TS = first(r => r.tt >= 100000000);
  BOTH_100M_TS = first(r => r.pt >= 100000000 && r.tt >= 100000000);
}

// - RAW AUDITS: PDP / TS -
// Extracted from PDP Audit / TS Audit columns of PVT_Scenario.xlsx.
// Each entry: [hourEndTs, channel, delta]. Within-hour timestamps are
// generated at module load by _generateAuditPositions (defined above);
// see that block for the generator design and pairing rules.
const RAW_AUDITS_PVT = window.__DATA.audits;

const AUDITS = _generateAuditPositions(RAW_AUDITS_PVT, _AUDIT_RNG_SEED ^ 0xa5a5);


const HOUR_MS = 3600000;
const DAY_MS = 24 * HOUR_MS;

// - REAL DATA MODE -
// Served file: app/dist/data/every_second_counts_pvt.pvd.gz - the packed (PVD1) form of
// the master every_second_counts_pvt_u32le.bin (local only; server.js re-packs it when
// it changes). Unpacked in the browser to interleaved [pdp, ts, pdp, ts, ...] per second.
// Start: 2018-10-17 00:00:00 EDT (= UTC+4h); end: 2019-05-01 00:00:00 EDT.
// Total pairs: 16,934,401 (indices 0..16,934,400 = 196 days inclusive).
const REAL_TL_START_MS = Date.UTC(2018, 9, 17, 4, 0, 0); // 2018-10-17 00:00:00 EDT (UTC-4)
let REAL_DATA_START_MS;   // start of the loaded timeline: REAL_TL_START_MS, or M100_START_MS in 100M mode
// The per-second buffer is the real binary up to EXT_START_MS, then the real-data
// extension (real-pdp-ts.bin) through EXT_END_MS. With AltScen on it is real data up to
// ALT_START_MS, then the Scenario export (scenario-pdp-ts.bin) through ALT_END_MS.
// Real ends at EXT_END_MS; an Alt timeline ends with its export (_altPairCount), at most ALT_END_MS.
const REAL_BIN_PAIR_COUNT = 16934401; // seconds in the real binary alone (indices 0..16934400, through May 1 00:00 EDT)
// An Alt timeline ends where its export ends (header start + (n-1) steps, from the data bundle), at most ALT_END_MS.
const _altPairCount = (ds) => {
  const end = ds?.end != null ? Math.min(ALT_END_MS, _etToUtc(ds.end)) : ALT_END_MS;
  return (end - REAL_TL_START_MS) / 1000 + 1;
};
const EXT_PAIR_COUNT = (EXT_END_MS - REAL_TL_START_MS) / 1000 + 1;
const M100_PAIR_COUNT = (M100_END_MS - M100_START_MS) / 1000 + 1;
let REAL_DATA_PAIR_COUNT, REAL_DATA_END_MS;
_onAltScen(() => {
  REAL_DATA_START_MS = DATA_100M ? M100_START_MS : REAL_TL_START_MS;
  REAL_DATA_PAIR_COUNT = DATA_100M ? M100_PAIR_COUNT : ALT_SCEN ? _altPairCount(ALT_DS) : EXT_PAIR_COUNT;
  REAL_DATA_END_MS = REAL_DATA_START_MS + (REAL_DATA_PAIR_COUNT - 1) * 1000;
});

// Patch editor helpers (module-level, no React deps)
// Accepts: raw ms number, "idx:NNNNN" binary index, "YYYY-MM-DD HH:MM:SS [UTC]", or ISO string.
function _parsePatchTime(s) {
  s = (s || '').trim().replace(/\s*UTC$/i, '');
  if (!s) return null;
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  if (/^idx:\d+/i.test(s)) return REAL_DATA_START_MS + parseInt(s.slice(4), 10) * 1000;
  const d = new Date(/^\d{4}-\d{2}-\d{2} /.test(s) ? s.replace(' ', 'T') + 'Z' : s);
  return isNaN(d) ? null : d.getTime();
}
function _mkPatchId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function _fmtPatchMs(ms) {
  return ms ? new Date(ms).toISOString().replace('T', ' ').replace('.000Z', ' UTC') : '?';
}

// PDP has been continuously ahead of TS since before the dataset.
// At dataset start he had been ahead for 1887d 23h 49m 0s, so the implied
// lead-start timestamp is this many ms before the start of the real timeline.
const PDP_LEAD_SINCE = REAL_TL_START_MS - (1887 * 86400 + 23 * 3600 + 49 * 60) * 1000;
let REAL_DATA_HOURS;
_onAltScen(() => {
  REAL_DATA_HOURS = Math.floor((REAL_DATA_END_MS - REAL_DATA_START_MS) / HOUR_MS);   // floor: an Alt export may end mid-hour // real: 4704 (196 days) - playhead range in hour units
});

let _realDataBuf = null;      // PairSeries once loaded
let _realDataLoading = false;

// Streams the binary so the loading screen can show real download progress.
async function _fetchWithProgress(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const hdrLen = Number(r.headers.get('content-length')) || 0;
  // A compressed response's Content-Length is the compressed size, so only trust it uncompressed.
  const exactLen = r.headers.get('content-encoding') ? 0 : hdrLen;
  const total = exactLen || REAL_DATA_PAIR_COUNT * 8;
  if (!r.body) { const ab = await r.arrayBuffer(); window._setDataProgress?.(ab.byteLength, ab.byteLength); return ab; }
  const reader = r.body.getReader();
  let out = exactLen ? new Uint8Array(exactLen) : null;
  const chunks = [];
  let got = 0, lastUi = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (out && got + value.length <= out.length) out.set(value, got);
    else { if (out) { chunks.push(out.subarray(0, got)); out = null; } chunks.push(value); }
    got += value.length;
    const now = performance.now();
    if (now - lastUi > 50) { lastUi = now; window._setDataProgress?.(got, total); }
  }
  window._setDataProgress?.(got, Math.max(got, total));
  if (out && got === out.length) return out.buffer;
  if (out) chunks.unshift(out.subarray(0, got));
  const all = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  return all.buffer;
}

// AltScen: real pairs up to the Scenario export's start, then the export's records
// (NPT1: 24-byte header [magic, startMs i64, stepMs i32, n i32, chCount i32], then
// int32 [pdp, ts] per second). The export's clock is US Eastern labelled as UTC, so its
// timestamps go through _etToUtc. Falls back to the real data on any mismatch.
// Per-second series files: packed PVD1 (.pvd.gz, see app/scripts/pack-bin.mjs) for
// the deployed data; plain u32le pairs (.bin) for the dev-only raw file.
// The downloaded bytes are not kept: a mode switch fetches them again through the browser's cache.
const _openPacked = async (file) => openPVD(await gunzipIfNeeded(await _fetchWithProgress('/data/' + file)));

// One packed file as a PairSeries.
function _pairSeriesOf(pk) {
  const out = new PairSeries(pk.n);
  for (let c = 0; c < 2; c++) {
    const next = pk.reader(c);
    for (let i = 0; i < pk.n; i++) out.set(i * 2 + c, next());
  }
  return out;
}

// Real pairs up to the export's start, then the export's records, through pairCount pairs
// (pairCount is passed in, not REAL_DATA_PAIR_COUNT: an Alt switch builds the buffer
// before flipping ALT_SCEN). Any pairs past the export's end hold its last value. If the
// export can't be loaded, the real data is padded the same way so indices stay valid.
async function _loadMergedExport(file, exportFile, pairCount) {
  const real = await _openPacked(file);
  let pk = null;
  try { pk = await _openPacked(exportFile); }
  catch { pk = null; }
  if (pk && (pk.stepMs !== 1000 || pk.nCh < 2)) pk = null;
  // Real timeline only (not the Scenario export): overlay the real-data patches.
  const patches = exportFile === EXT_FILE ? await _loadRealPatches() : [];
  const sw = pk ? Math.round((_etToUtc(pk.startMs) - REAL_TL_START_MS) / 1000) : real.n;   // first pair taken from the export
  const swEnd = pk ? sw + pk.n : sw;
  // Written straight into the compact series, so no full-size copy is ever built.
  const out = new PairSeries(pairCount);
  for (let c = 0; c < 2; c++) {
    const nextReal = real.reader(c), nextExp = pk?.reader(c);
    for (let i = sw; i < 0 && i < swEnd; i++) nextExp();   // export seconds before the timeline
    let v = 0;
    for (let i = 0; i < pairCount; i++) {
      if (i < sw) { if (i < real.n) v = nextReal(); }
      else if (i < swEnd) v = nextExp();
      let shown = v;
      for (const p of patches) if (i >= p.s0 && i < p.s0 + p.n) shown = p.data[(i - p.s0) * p.nCh + c];
      out.set(i * 2 + c, shown);
    }
  }
  return out;
}

// - REAL-DATA PATCHES -
// Separately stored pieces of real per-second data, spliced over the real timeline at load
// time so they survive a regenerated real-pdp-ts export. (Patches to the master real binary
// are applied when it is packed instead: REAL_SOURCE_PATCHES in scripts/pack-jobs.mjs.) Each file is a packed PVD1
// (.pvd.gz, see app/scripts/pack-bin.mjs) of [pdp, ts] per second on the real-pdp-ts clock
// (US Eastern labelled as UTC, shifted by ALT_TZ_SHIFT_MS); every second it covers replaces
// the loaded data. Applied in list order (a later file wins where they overlap). A file that
// fails to load is skipped. Audits are not touched: real-pdp-ts-audits.csv still lists them.
const REAL_PATCH_FILES = [
  'real-patch-2019-05-29.pvd.gz',   // May 29 2019 02:00:00 - 06:00:00 EDT, both channels
];
async function _loadRealPatches() {
  const out = [];
  for (const file of REAL_PATCH_FILES) {
    let pk;
    try { pk = unpackPVD(await gunzipIfNeeded(await _fetchWithProgress('/data/' + file)), Int32Array); }
    catch { continue; }
    if (pk.stepMs !== 1000 || pk.nCh < 2) continue;
    out.push({ ...pk, s0: Math.round((pk.startMs + ALT_TZ_SHIFT_MS - REAL_TL_START_MS) / 1000) });   // s0: first pair it covers
  }
  return out;
}

// Channel Ahead (and Flare's takeover counts): every lead change, computed from the
// loaded per-second data (real, or real + Alt Scenario) so "who is ahead and for how
// long" always matches the counters. A crossing is the first second TS > PDP (TS takes
// the lead) or PDP >= TS again (PDP retakes it). The list alternates starting with a
// TS takeover; if TS were already ahead at the first second, that second opens it.
let _gapCrossings = null;
function _computeGapCrossings(buf) {
  const out = [];
  let tsAhead = buf.at(1) > buf.at(0);
  if (tsAhead) out.push(DATA_100M ? M100_TS_LEAD_SINCE : REAL_DATA_START_MS);
  for (let i = 1; i < REAL_DATA_PAIR_COUNT; i++) {
    const a = buf.at(i * 2 + 1) > buf.at(i * 2);
    if (a !== tsAhead) { out.push(REAL_DATA_START_MS + i * 1000); tsAhead = a; }
  }
  return out;
}

// Whether T-Series was ahead for any second between t0 and t1.
function tsAheadBetween(t0, t1) {
  const c = _gapCrossings ?? [];
  for (let i = 0; i < c.length && c[i] <= t1; i += 2) {
    if (c[i + 1] == null || c[i + 1] > t0) return true;
  }
  return false;
}

// Lowest PDP - TS gap from the start of the data through time t, and the first second it was
// reached. Keeps every second that set a new low, so stepping back or reversing is a lookup
// and only seconds not seen before are scanned.
let _lowGap = null;
function lowestGapAt(t) {
  const buf = _realDataBuf;
  if (!buf) return null;
  const end = Math.min(REAL_DATA_PAIR_COUNT - 1, Math.floor((t - REAL_DATA_START_MS) / 1000));
  if (end < 0) return null;
  let c = _lowGap;
  if (!c || c.buf !== buf) c = _lowGap = { buf, end: -1, gap: Infinity, lows: [] };
  for (let i = c.end + 1; i <= end; i++) {
    const g = buf.at(i * 2) - buf.at(i * 2 + 1);
    if (g < c.gap) { c.gap = g; c.lows.push(i); }
  }
  if (end > c.end) c.end = end;
  let lo = 0, hi = c.lows.length - 1;   // last new low at or before end
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (c.lows[mid] <= end) lo = mid; else hi = mid - 1;
  }
  const idx = c.lows[lo];
  return { gap: buf.at(idx * 2) - buf.at(idx * 2 + 1), t: REAL_DATA_START_MS + idx * 1000 };
}

// Lowest Today shows only when more than this far under the gap at the start of the day.
const LOWEST_TODAY_JITTER = 100;

// Lowest PDP - TS gap between two times, and the first second it was reached.
function lowestGapBetween(t0, t1) {
  const buf = _realDataBuf;
  if (!buf) return null;
  const i0 = Math.max(0, Math.ceil((t0 - REAL_DATA_START_MS) / 1000));
  const i1 = Math.min(REAL_DATA_PAIR_COUNT - 1, Math.floor((t1 - REAL_DATA_START_MS) / 1000));
  let gap = Infinity, idx = -1;
  for (let i = i0; i <= i1; i++) {
    const g = buf.at(i * 2) - buf.at(i * 2 + 1);
    if (g < gap) { gap = g; idx = i; }
  }
  return idx < 0 ? null : { gap, t: REAL_DATA_START_MS + idx * 1000 };
}

// Flare votes under AltScen (from ALT_START_MS): Scenario's day-by-day schedule -
// computeDailyVoteIncrement from its Apr 1 anchor - rebuilt from the same inputs:
// PDP/TS totals at Scenario's day boundaries (00:00 EDT) from the per-second data,
// and the Alt FTV daily series. Day keys use Scenario's clock (so the per-day random
// draws match); entry times are shifted onto UTC for lookup.
let _altVoteSchedule = null;
function _computeAltVoteSchedule(buf) {
  const ftv = _arr('FTV_ALT');
  if (!ftv.length) return null;
  const at = (scenMs) => {
    const i = Math.round((scenMs + ALT_TZ_SHIFT_MS - REAL_DATA_START_MS) / 1000);
    return (i >= 0 && i < REAL_DATA_PAIR_COUNT) ? [buf.at(i * 2), buf.at(i * 2 + 1)] : null;
  };
  const anchorFtv = Math.round((VOTE_ANCHOR_T - ftv[0][0]) / VOTE_MS_PER_DAY);
  let pdp = VOTE_ANCHOR_PDP, ts = VOTE_ANCHOR_TS;
  const out = [{ t: VOTE_ANCHOR_T + ALT_TZ_SHIFT_MS, pdp, ts }];
  for (let day = 0; ; day++) {
    const dayStart = VOTE_ANCHOR_T + day * VOTE_MS_PER_DAY, dayEnd = dayStart + VOTE_MS_PER_DAY;
    const fa = anchorFtv + day, fb = fa + 1;
    const A = at(dayStart), B = at(dayEnd);
    if (!A || !B || fa < 0 || fb >= ftv.length) break;
    const inc = computeDailyVoteIncrement(dayStart, ftv[fb][1] - ftv[fa][1], B[0] - A[0], B[1] - A[1]);
    pdp += inc.pdp; ts += inc.ts;
    out.push({ t: dayEnd + ALT_TZ_SHIFT_MS, pdp, ts });
  }
  return out;
}

// Bumped by every (re)load, so a load still in flight when the file or Alt Scenario
// changes can't install its now-stale buffer.
let _realDataGen = 0;
let _realDataFile = null;     // file the installed _realDataBuf came from
let _realDataVersion = 0;     // bumped per installed buffer; the app's realDataReady holds it
async function _load100M() {
  const pk = await _openPacked(M100_FILE);
  if (pk.n !== M100_PAIR_COUNT) throw new Error('unexpected 100M data length');
  return _pairSeriesOf(pk);
}
const _fetchSeriesFor = (file, mode) => mode === '100m' ? _load100M()
  : mode === 'alt' ? _loadMergedExport(file, ALT_DS.file, _altPairCount(ALT_DS))
  : _loadMergedExport(file, EXT_FILE, EXT_PAIR_COUNT);
// Installs a loaded buffer (for the current DATA_MODE) with everything computed from it.
function _installRealData(buf, file) {
  _realDataBuf = buf;
  // Caches keyed by the previous buffer would keep it (and themselves) in memory.
  _lowGap = null;
  _expPyrCache.clear();
  _expPyrBuf = buf;
  for (const c of _exact100m) c.buf = null;
  _realDataFile = file;
  _realDataVersion++;
  _gapCrossings = _computeGapCrossings(buf);
  _altVoteSchedule = null;
  if (ALT_SCEN) _altVoteSchedule = _computeAltVoteSchedule(buf);
  if (ALT_SCEN || DATA_100M) _recomputeSwitchTimesFromBuf(buf);
}
function _loadRealData(onDone, file = 'every_second_counts_pvt.pvd.gz') {
  if (_realDataLoading) return;
  _realDataLoading = true;
  const gen = ++_realDataGen;
  _fetchSeriesFor(file, DATA_MODE)
    .then(buf => {
      if (gen !== _realDataGen) return;
      _installRealData(buf, file);
      _realDataLoading = false; if (onDone) onDone();
    })
    .catch(() => { if (gen !== _realDataGen) return; _realDataLoading = false; if (onDone) onDone(); });
}

function _reloadRealData(file, onDone) {
  _realDataBuf = null;
  _lowGap = null;
  _realDataLoading = false;
  _loadRealData(onDone, file);
}

// Returns {pdp, ts} at time t from binary, or null if buffer not loaded / out of range.
function realDataAt(t) {
  if (!_realDataBuf) return null;
  if (t < REAL_DATA_START_MS || t > REAL_DATA_END_MS) return null;
  const idx = Math.max(0, Math.min(REAL_DATA_PAIR_COUNT - 1, Math.floor((t - REAL_DATA_START_MS) / 1000)));
  return { pdp: _realDataBuf.at(idx * 2), ts: _realDataBuf.at(idx * 2 + 1) };
}

// realDataAt with a linear blend between neighbouring seconds (fractional values).
// Used by the rAF-paced 1m / Dynamic playback so counters and charts glide instead
// of stepping once per data-second.
function realDataAtLerp(t) {
  if (!_realDataBuf) return null;
  if (t < REAL_DATA_START_MS || t > REAL_DATA_END_MS) return null;
  const pos = Math.max(0, Math.min(REAL_DATA_PAIR_COUNT - 1, (t - REAL_DATA_START_MS) / 1000));
  const i = Math.floor(pos), j = Math.min(REAL_DATA_PAIR_COUNT - 1, i + 1), f = pos - i;
  return { pdp: lerp(_realDataBuf.at(i * 2), _realDataBuf.at(j * 2), f), ts: lerp(_realDataBuf.at(i * 2 + 1), _realDataBuf.at(j * 2 + 1), f) };
}

// 100M: {pdp, ts} before its data starts, for long lookbacks. Hourly real counts (labelled
// Eastern, EDT throughout) interpolated linearly, with the last hour running into the data.
function m100HistoryAt(t) {
  const H = _arr('M100_HIST');
  if (!H.length) return null;
  const q = t - ALT_TZ_SHIFT_MS;
  const i = Math.floor((q - H[0][0]) / HOUR_MS);
  if (i < 0 || i >= H.length) return null;
  const a = H[i], first = realDataAt(M100_START_MS);
  const b = H[i + 1] ?? (first && [a[0] + HOUR_MS, first.pdp, first.ts]);
  if (!b) return null;
  const f = (q - a[0]) / HOUR_MS;
  return { pdp: a[1] + (b[1] - a[1]) * f, ts: a[2] + (b[2] - a[2]) * f };
}

// - Excess vs OTL (Alt Scenario only) -
// Per second: the installed Alt buffer minus the OTL (the real timeline: the real binary,
// then the extension export - the buffer used with Alt Scenario off), stored only from the
// first second where they differ (_excessStart); every earlier second is 0. Built on demand
// (Show Excess / Charts Show Excess) for the installed Alt buffer (_excessForVersion).
let _excessBuf = null;        // PairSeries [pdp, ts] per second from _excessStart
let _excessStart = 0;         // pair index of _excessBuf's first entry
let _excessForVersion = 0;    // _realDataVersion the excess was built from
let _excessLoading = false;
const _excessValid = () => !!_excessBuf && ALT_SCEN && _excessForVersion === _realDataVersion;
function _loadExcess(onDone) {
  if (!ALT_SCEN || !_realDataBuf) { onDone?.(); return; }
  if (_excessValid()) { onDone?.(); return; }
  if (_excessLoading) return;
  _excessLoading = true;
  const ver = _realDataVersion, alt = _realDataBuf;
  _loadMergedExport(_realDataFile || 'every_second_counts_pvt.pvd.gz', EXT_FILE, _altPairCount(ALT_DS))
    .then(otl => {
      _excessLoading = false;
      if (ver !== _realDataVersion || !ALT_SCEN) { onDone?.(); return; }
      const n = Math.min(alt.length, otl.length) >> 1;
      let s = 0;
      while (s < n && alt.at(s * 2) === otl.at(s * 2) && alt.at(s * 2 + 1) === otl.at(s * 2 + 1)) s++;
      const ex = new PairSeries(n - s);
      for (let k = 0; k < ex.length; k++) ex.set(k, alt.at(s * 2 + k) - otl.at(s * 2 + k));
      _excessBuf = ex; _excessStart = s; _excessForVersion = ver;
      onDone?.();
    })
    .catch(() => { _excessLoading = false; onDone?.(); });
}
// Excess of channel c (0 = pdp, 1 = ts) at pair index i (caller checks _excessValid()).
const _exVal = (i, c) => {
  if (i < _excessStart) return 0;
  const k = (i - _excessStart) * 2 + c;
  return _excessBuf.at(k < _excessBuf.length ? k : _excessBuf.length - 2 + c);
};
// {pdp, ts} excess at time t (same indexing as realDataAt), or null if not built / out of range.
function excessAt(t) {
  if (!_excessValid()) return null;
  if (t < REAL_DATA_START_MS || t > REAL_DATA_END_MS) return null;
  const idx = Math.max(0, Math.min(REAL_DATA_PAIR_COUNT - 1, Math.floor((t - REAL_DATA_START_MS) / 1000)));
  return { pdp: _exVal(idx, 0), ts: _exVal(idx, 1) };
}

// Secondary buffer: always the raw (unsmoothed) compressed PVD1 binary, loaded on demand for delta chart & Est Fit.
let _rawAltBuf = null;
let _rawAltLoading = false;
let _rawAltCbs = [];
function _loadRawAlt(onDone) {
  if (_rawAltBuf) { onDone?.(); return; }
  if (onDone) _rawAltCbs.push(onDone);
  if (_rawAltLoading) return;
  _rawAltLoading = true;
  const flush = () => { _rawAltLoading = false; const cbs = _rawAltCbs; _rawAltCbs = []; cbs.forEach(fn => fn()); };
  fetch('/data/' + _RAW_FILE)
    .then(r => { if (!r.ok) throw 0; return r.arrayBuffer(); })
    .then(gunzipIfNeeded)
    .then(ab => { _rawAltBuf = _pairSeriesOf(openPVD(ab)); flush(); })
    .catch(flush);
}
function rawAltAt(t) {
  if (!_rawAltBuf || DATA_100M) return null;   // the raw file is on the real timeline
  if (t < REAL_DATA_START_MS || t > REAL_DATA_END_MS) return null;
  const idx = Math.max(0, Math.min(REAL_DATA_PAIR_COUNT - 1, Math.floor((t - REAL_DATA_START_MS) / 1000)));
  if (idx * 2 + 1 >= _rawAltBuf.length) return null;   // raw file covers the real binary only (not the extension)
  return { pdp: _rawAltBuf.at(idx * 2), ts: _rawAltBuf.at(idx * 2 + 1) };
}


// Plain linear interpolation of RAW pt/tt (no noise, no cubic).
const rawLinearAt = (t) => {
  const maxI = RAW.length - 1;
  if (maxI < 0) return null;
  if (t <= RAW[0].t) return [RAW[0].pt, RAW[0].tt];
  if (t >= RAW[maxI].t) return [RAW[maxI].pt, RAW[maxI].tt];
  let lo = 0, hi = maxI;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (RAW[mid].t <= t) lo = mid; else hi = mid;
  }
  const a = RAW[lo], b = RAW[hi];
  const f = (t - a.t) / (b.t - a.t);
  return [a.pt + (b.pt - a.pt) * f, a.tt + (b.tt - a.tt) * f];
};

// Daily-sample interpolation between consecutive [ts, value] points in
// `arr`. Raw timestamps are labeled at UTC midnight of each day, but the
// actual subscriber count was sampled at 23:00 UTC of that day. We
// subtract 23h from the query timestamp before lookup so "what was X
// at real-time T" resolves to the point labeled "day that is T - 23h".
// Returns a monotonic-Hermite rounded integer inside the range, the last
// value past the end, and null before the start or on an empty array.
// Optional third argument: a function `(ts) => value | null` for a
// custom noise sampler; on null the cubic baseline runs as fallback.
const dailyInterp = (arr, ts, noiseOpt = null) => {
  if (typeof noiseOpt === 'function') {
    const v = noiseOpt(ts);
    if (v != null) return Math.round(v);
  }

  ts -= 23 * HOUR_MS;
  const n = arr.length;
  if (n === 0) return null;
  if (ts < arr[0][0]) return null;
  if (ts >= arr[n - 1][0]) return arr[n - 1][1];

  // Binary search for the bracket [lo, lo+1] containing ts.
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (arr[mid][0] <= ts) lo = mid; else hi = mid;
  }
  const a = arr[lo], b = arr[lo + 1];

  // monotonic Hermite needs four anchors. At the array edges the missing
  // outer point degenerates to its inner neighbour, which makes the
  // cubic flatten to linear there - same end-condition the per-channel
  // organic pipeline uses (see getChannelOrganicAtCubic).
  const p0 = arr[lo - 1] ? arr[lo - 1][1] : a[1];
  const p1 = a[1];
  const p2 = b[1];
  const p3 = arr[lo + 2] ? arr[lo + 2][1] : b[1];

  const f = (ts - a[0]) / (b[0] - a[0]);
  return Math.round(monoHermite(p0, p1, p2, p3, f));
};

// - FORMATTING -
const clean = (n) => (n == null ? null : Object.is(n, -0) ? 0 : n);
const fmt = (n, mode = "auto") => {
  const v = clean(n);
  if (v == null) return "\u2014";
  switch (mode) {
    // Abbreviated counts are always cut off, never rounded up: 84,955,312 is 84.95M.
    case "subs": return (Math.trunc(v / 10000) / 100).toFixed(2) + "M";
    case "full": { const r = Math.round(v); return (r >= 0 ? "+" : "") + r.toLocaleString(); }
    case "signed": { const r = Math.round(v); return (r >= 0 ? "+" : "") + fmtAuto(r); }
    default: return fmtAuto(v);
  }
};
const fmtAuto = (v) => {
  const a = Math.abs(v);
  if (a >= 1e6) return (Math.trunc(v / 10000) / 100).toFixed(2) + "M";
  if (a >= 1e3) return (Math.trunc(v / 10) / 100).toFixed(2) + "K";
  return Math.round(v).toLocaleString();
};
const fmtDate = (ts) => new Date(ts).toLocaleDateString("en-US",{timeZone:"UTC",month:"short",day:"numeric"});
// Playback clock and date-jump box, in the selected display time zone.
const _p2c = (n) => String(n).padStart(2, "0");
const fmtDateTime = (ts) => {
  const d = new Date(ts + _getDisplayOffset(ts) * 3600000);
  const mon = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][d.getUTCMonth()];
  return `${mon} ${d.getUTCDate()} ${_p2c(d.getUTCHours())}:${_p2c(d.getUTCMinutes())}:${_p2c(d.getUTCSeconds())} ${_dispTzLabel(ts)}`;
};

const fmtDateTimeLocalET = (ts) => {
  const d = new Date(ts + _getDisplayOffset(ts) * 3600000);
  return `${d.getUTCFullYear()}-${_p2c(d.getUTCMonth() + 1)}-${_p2c(d.getUTCDate())}T${_p2c(d.getUTCHours())}:${_p2c(d.getUTCMinutes())}:${_p2c(d.getUTCSeconds())}`;
};
const parseDateTimeLocalET = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s||"");
  if (!m) return null;
  const base = Date.UTC(+m[1], +m[2]-1, +m[3], +m[4], +m[5], m[6]?+m[6]:0);
  const candidates = _dispTz === "IST" ? [5.5] : _dispTz === "GMT" ? [1, 0] : [-4, -5];
  for (const off of candidates) {
    const utc = base - off * 3600000;
    if (_getDisplayOffset(utc) === off) return utc;
  }
  return base - candidates[candidates.length - 1] * 3600000;
};
const fmtSBTime = (ts, offsetHours) => {
  const d = new Date(ts + offsetHours * 3600000);
  const h = d.getUTCHours(), min = d.getUTCMinutes(),
        m = String(min).padStart(2,"0"), s = String(d.getUTCSeconds()).padStart(2,"0");
  const day = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][d.getUTCDay()];
  if (h === 12 && min === 0) return `${day} 12:00:${s} Noon`;
  if (h === 0  && min === 0) return `${day} 12:00:${s} Midnight`;
  const ap = h >= 12 ? "pm" : "am", h12 = h % 12 || 12;
  return `${day} ${h12}:${m}:${s} ${ap}`;
};
const _nthSunday = (year, month0, n) => {
  const dow = new Date(Date.UTC(year, month0, 1)).getUTCDay();
  return 1 + ((7 - dow) % 7) + (n - 1) * 7;
};
const _lastSunday = (year, month0) => {
  const last = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
  return last - new Date(Date.UTC(year, month0, last)).getUTCDay();
};
const _getEasternOffset = (ts) => {
  const y = new Date(ts).getUTCFullYear();
  const dstOn  = Date.UTC(y, 2,  _nthSunday(y, 2,  2), 7, 0, 0);
  const dstOff = Date.UTC(y, 10, _nthSunday(y, 10, 1), 6, 0, 0);
  return (ts >= dstOn && ts < dstOff) ? -4 : -5;
};
const _getUKOffset = (ts) => {
  const y = new Date(ts).getUTCFullYear();
  const bstOn  = Date.UTC(y, 2, _lastSunday(y, 2), 1, 0, 0);
  const bstOff = Date.UTC(y, 9, _lastSunday(y, 9), 1, 0, 0);
  return (ts >= bstOn && ts < bstOff) ? 1 : 0;
};
// Display time zone for charts, ticks, tooltips, ETAs and the playback clock.
// Set from the playback-bar switcher each render; city clocks keep their own zones.
let _dispTz = "ET"; // "ET" | "GMT" (UK: GMT/BST) | "IST"
const _getDisplayOffset = (ts) => _dispTz === "IST" ? 5.5 : _dispTz === "GMT" ? _getUKOffset(ts) : _getEasternOffset(ts);
const _dispTzLabel = (ts) => _dispTz === "IST" ? "IST" : _dispTz === "GMT" ? (_getUKOffset(ts) === 1 ? "BST" : "GMT") : (_getEasternOffset(ts) === -4 ? "EDT" : "EST");

// - CHART HELPERS (ported from old dashboard) -
// All tick generators and formatters work in Eastern Time (ET), same as the Raleigh display.
// Strategy: shift ts into ET-local space (ts + etOff*ms), use UTC arithmetic there, then
// unshift back. etOff is recomputed each iteration so DST transitions mid-range are handled.
const getMidnights = (tMin, tMax) => {
  let etOff = _getDisplayOffset(tMin) * 3600000;
  const d = new Date(tMin + etOff);
  d.setUTCHours(0, 0, 0, 0);
  if (d.getTime() < tMin + etOff) d.setUTCDate(d.getUTCDate() + 1);
  const ticks = [];
  while (true) {
    const tEt = d.getTime();
    const realT = tEt - _getDisplayOffset(tEt - etOff) * 3600000;
    if (realT > tMax) break;
    ticks.push(realT);
    etOff = _getDisplayOffset(realT) * 3600000;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return ticks;
};

const get6HourTicks = (tMin, tMax) => {
  let etOff = _getDisplayOffset(tMin) * 3600000;
  const d = new Date(tMin + etOff);
  d.setUTCHours(Math.ceil(d.getUTCHours() / 6) * 6, 0, 0, 0);
  if (d.getTime() < tMin + etOff) d.setUTCHours(d.getUTCHours() + 6);
  const ticks = [];
  while (true) {
    const tEt = d.getTime();
    const realT = tEt - _getDisplayOffset(tEt - etOff) * 3600000;
    if (realT > tMax) break;
    ticks.push(realT);
    etOff = _getDisplayOffset(realT) * 3600000;
    d.setUTCHours(d.getUTCHours() + 6);
  }
  return ticks;
};

const get15MinTicks = (tMin, tMax) => {
  const d = new Date(tMin);
  const m = d.getUTCMinutes();
  d.setUTCMinutes(Math.ceil(m / 15) * 15, 0, 0);
  if (d.getTime() <= tMin) d.setUTCMinutes(d.getUTCMinutes() + 15);
  const ticks = [];
  while (d.getTime() <= tMax) { ticks.push(d.getTime()); d.setUTCMinutes(d.getUTCMinutes() + 15); }
  return ticks;
};

// Y-axis domain that snaps to round boundaries with headroom.
// E.g. data range -90k to +200k -> domain [-150k, +250k]


// Cubic Hermite interpolation, monotonicity-preserving (Fritsch-Carlson).
// Same signature as the prior Catmull-Rom implementation that this kernel
// replaced: p0/p1/p2/p3 are samples at unit-spaced knots (−1, 0, 1, 2),
// t ∈ [0,1] returns the interpolated value on the interval [p1, p2].
// Unlike standard Catmull-Rom, this CANNOT overshoot the bracketing values
// when the four-point pattern is monotonic - the interpolant stays within
// the natural bounds of the segment, which matters for any sequence
// representing a strictly-non-decreasing quantity (cumulative subscriber
// counts).
//
// Algorithm:
//   1. Compute the three secant slopes (dL, dM, dR) between successive
//      knots.
//   2. Estimate tangents m1, m2 at the bracketing knots as the mean of
//      adjacent secants (centred-difference). If a knot is a local
//      extremum (sign change between adjacent secants), force its
//      tangent to zero - Fritsch-Carlson initial monotonicity step.
//   3. Apply the Fritsch-Carlson sufficiency check: if α²+β² > 9 with
//      α=m1/dM, β=m2/dM, scale both tangents by τ = 3/√(α²+β²). This
//      bounds the cubic so it stays monotone on [p1, p2].
//   4. Evaluate the standard cubic Hermite basis.
const _monoTangents = (p0, p1, p2, p3) => {
  const dL = p1 - p0;
  const dM = p2 - p1;
  const dR = p3 - p2;
  if (dM === 0) return [0, 0, 0];
  let m1 = 0.5 * (dL + dM);
  let m2 = 0.5 * (dM + dR);
  if (dL * dM <= 0) m1 = 0;
  if (dM * dR <= 0) m2 = 0;
  const a = m1 / dM, b = m2 / dM;
  const ssq = a*a + b*b;
  if (ssq > 9) {
    const tau = 3 / Math.sqrt(ssq);
    m1 = tau * a * dM;
    m2 = tau * b * dM;
  }
  return [m1, m2, dM];
};

// Local (independent) Steffen tangent at a knot given its left- and right-delta.
// Purely local - no cross-segment coupling - so the tangent at knot k is
// identical whether it serves as m2 of segment [k-1,k] or m1 of segment [k,k+1].
// This guarantees C1 continuity at every knot boundary.
// Bounds: |m| <= 2*min(|dL|,|dR|,|p|/2) where p=(dL+dR)/2 - prevents overshoot.
// Build a Float64Array of per-knot tangents using Akima spline formula.
// Uses 4-slope neighbourhood; smoother derivative graph than Steffen near sharp jumps.
const _buildTangents = (arr, key, fcLimit = false) => {
  const n = arr.length;
  const m = new Float64Array(n);
  if (n < 2) return m;
  const ns = n - 1;
  // ext[2..ns+1] = s[0..ns-1]; two phantom slopes on each end via linear extrapolation
  const ext = new Float64Array(ns + 4);
  for (let i = 0; i < ns; i++) {
    const vi = arr[i][key], vr = arr[i + 1][key];
    ext[i + 2] = (vi != null && vr != null) ? vr - vi : 0;
  }
  ext[1] = 2*ext[2] - (ns > 1 ? ext[3] : ext[2]);
  ext[0] = 2*ext[1] - ext[2];
  ext[ns + 2] = 2*ext[ns + 1] - (ns > 1 ? ext[ns] : ext[ns + 1]);
  ext[ns + 3] = 2*ext[ns + 2] - ext[ns + 1];
  for (let k = 0; k < n; k++) {
    if (arr[k][key] == null) continue;
    const sm2 = ext[k], sm1 = ext[k + 1], s0 = ext[k + 2], sp1 = ext[k + 3];
    const w1 = Math.abs(sp1 - s0), w2 = Math.abs(sm1 - sm2);
    m[k] = (w1 + w2 < 1e-10) ? 0.5 * (sm1 + s0) : (w1 * sm1 + w2 * s0) / (w1 + w2);
  }
  // Per-knot Fritsch-Carlson limiting (cumulative series only). Akima can hand a
  // near-flat segment tangents the size of its STEEP neighbour's slope (when the
  // two slopes before a knot are equal, their variation w2=0 and the knot tangent
  // becomes entirely the incoming slope). The per-segment clamp in
  // _monotoneHermiteFromTangents then rescaled that tangent inside the flat
  // segment only, while the steep segment kept the raw value - a C1 break at the
  // shared anchor (visible seam) plus a surge-stall-surge shape inside the flat
  // hour. Limiting HERE, against BOTH adjacent secants, gives every segment the
  // SAME tangent at a shared knot: tangent 0 at local extrema / sign changes,
  // magnitude <= 3x the smaller adjacent secant otherwise. Normal knots (tangent
  // already within both secants) are untouched.
  if (fcLimit) {
    for (let k = 0; k < n; k++) {
      const sL = k > 0  ? ext[k + 1] : null;   // secant of [k-1, k]
      const sR = k < ns ? ext[k + 2] : null;   // secant of [k, k+1]
      if (sL != null && sR != null) {
        if (sL * sR <= 0) { m[k] = 0; continue; }
        if (m[k] * sL < 0) { m[k] = 0; continue; }
        // Cap at 2x (not the classic 3x): worst case both segment ends at 2x
        // gives a^2+b^2 = 8 < 9, so the per-segment circle clamp in
        // _monotoneHermiteFromTangents NEVER fires and C1 holds exactly.
        const cap = 2 * Math.min(Math.abs(sL), Math.abs(sR));
        if (Math.abs(m[k]) > cap) m[k] = (m[k] < 0 ? -1 : 1) * cap;
      } else {
        const s = sL != null ? sL : sR;
        if (s == null || s === 0 || m[k] * s < 0) { m[k] = 0; continue; }
        const cap = 2 * Math.abs(s);
        if (Math.abs(m[k]) > cap) m[k] = (m[k] < 0 ? -1 : 1) * cap;
      }
    }
  }
  return m;
};

// Cubic Hermite evaluator given endpoints and precomputed tangents.
const _hermite = (y0, y1, m0, m1, f) => {
  const f2 = f * f, f3 = f2 * f;
  return (2*f3 - 3*f2 + 1)*y0 + (f3 - 2*f2 + f)*m0 + (-2*f3 + 3*f2)*y1 + (f3 - f2)*m1;
};

// Akima supplies smooth per-knot tangents, but a steep-flat-steep pattern can
// give segment tangents many times larger than the segment chord. Project the
// pair into the Fritsch-Carlson monotone region only when needed: normalized
// tangents must be non-negative and alpha^2 + beta^2 <= 9. Segments already
// inside that region evaluate exactly as raw Akima.
const _monotoneHermiteFromTangents = (y0, y1, m0, m1, f) => {
  const d = y1 - y0;
  if (d === 0) return y0;
  let t0 = m0, t1 = m1;
  if (t0 * d < 0) t0 = 0;
  if (t1 * d < 0) t1 = 0;
  const a = t0 / d, b = t1 / d;
  const ssq = a*a + b*b;
  if (ssq > 9) {
    const tau = 3 / Math.sqrt(ssq);
    t0 *= tau;
    t1 *= tau;
  }
  return _hermite(y0, y1, t0, t1, f);
};

const lerp = (a, b, f) => a + (b - a) * f;
const monoHermite = (p0, p1, p2, p3, t) => {
  const [m1, m2, dM] = _monoTangents(p0, p1, p2, p3);
  if (dM === 0) return p1;
  const t2 = t*t, t3 = t2*t;
  const h00 =  2*t3 - 3*t2 + 1;
  const h10 =      t3 - 2*t2 + t;
  const h01 = -2*t3 + 3*t2;
  const h11 =      t3 -    t2;
  return h00*p1 + h10*m1 + h01*p2 + h11*m2;
};
const monoHermiteDeriv = (p0, p1, p2, p3, t) => {
  const [m1, m2, dM] = _monoTangents(p0, p1, p2, p3);
  if (dM === 0) return 0;
  const t2 = t*t;
  const h00d =  6*t2 - 6*t;
  const h10d =  3*t2 - 4*t + 1;
  const h01d = -6*t2 + 6*t;
  const h11d =  3*t2 - 2*t;
  return h00d*p1 + h10d*m1 + h01d*p2 + h11d*m2;
};

//  AUDIT INFRASTRUCTURE
// Precompute cumulative audit sums for O(log n) lookup at any timestamp.
// The getCumAudit dispatcher reads from CUM_AUDIT_BY_CH.
const AUDIT_SORTED_P = [];
const AUDIT_SORTED_T = [];
(() => {
  let cumP = 0, cumT = 0;
  const all = AUDITS.map(a => ({idx:a[0], ch:a[1], delta:a[2], ts:a[3]})).sort((a,b) => a.ts - b.ts);
  for (const a of all) {
    if (a.ch === "pdp") { cumP += a.delta; AUDIT_SORTED_P.push({ts:a.ts, cum:cumP, delta:a.delta}); }
    else { cumT += a.delta; AUDIT_SORTED_T.push({ts:a.ts, cum:cumT, delta:a.delta}); }
  }
})();

const CUM_AUDIT_BY_CH = {
  pdp:  AUDIT_SORTED_P,
  ts:   AUDIT_SORTED_T,
};

const getCumAudit = (t, ch) => {
  const arr = CUM_AUDIT_BY_CH[ch];
  if (!arr || !arr.length || t < arr[0].ts) return 0;
  let lo = 0, hi = arr.length - 1;
  while (lo < hi) { const mid = (lo+hi+1)>>1; if (arr[mid].ts <= t) lo = mid; else hi = mid-1; }
  return arr[lo].ts <= t ? arr[lo].cum : 0;
};

// Real-data daily SB/FTV: each labeled date's snapshot is at 23:00 ET.
// 23:00 EDT (UTC-4) = labeled midnight UTC + 27h.
// 23:00 EST (UTC-5) = labeled midnight UTC + 28h.
// Exact DST switch times (UTC):
//   Fall back  2018: Nov 4  02:00 AM EDT = 2018-11-04 06:00 UTC
//   Spring fwd 2019: Mar 10 02:00 AM EST = 2019-03-10 07:00 UTC
// Classification: compare the tentative 23:00 EDT snapshot time against the
// exact switch times. If it falls in [fall-back, spring-forward) -> EST.
const _DST_FALL_BACK_2018  = Date.UTC(2018, 10, 4, 6, 0, 0);
const _DST_SPRING_FWD_2019 = Date.UTC(2019,  2, 10, 7, 0, 0);
const _wrapDailyRealForNoise = (arr) => arr.map(a => {
  const tentative = a[0] + 27 * HOUR_MS; // tentative 23:00 EDT in UTC
  const isEST = tentative >= _DST_FALL_BACK_2018 && tentative < _DST_SPRING_FWD_2019;
  return { t: a[0] + (isEST ? 28 : 27) * HOUR_MS, v: a[1] };
});
let SBD_REAL_RAW, FTVD_REAL_RAW;   // built (with MUSIC_RAW / SLOWLY_RAW) in the _onAltScen block below

// - DERIVED-FIELDS POST-PASS -
// Every non-stored field on every channel's RAW row is computed here,
// once, at module load. Each definition is a pure function of (stored
// fields, audit history), so editing the source data and reloading
// produces a consistent view with no stale derived state to update by
// hand.
//
// PDP/TS dual channel (RAW). Stored: t, pt, tt. Derived:
//   ph[i]  = pt[i] - pt[i-1]              PDP hourly delta.
//   th[i]  = tt[i] - tt[i-1]              TS  hourly delta.
//   pd[i]  = pt[i] - pt[i-24]             PDP 24-hour delta (daily).
//   td[i]  = tt[i] - tt[i-24]             TS  24-hour delta.
//   g[i]   = pt[i] - tt[i]                PDP-vs-TS gap.
//   opt[i] = pt[i] - cumAudit(t[i],'pdp') Organic PDP (audits removed).
//   ott[i] = tt[i] - cumAudit(t[i],'ts')  Organic TS.
// Warm-up: ph/th/pd/td/g are null for i < 24, matching the source-data
// convention. Downstream (interpolate) handles null gracefully.
//
// SBD_REAL_RAW / FTVD_REAL_RAW daily-resolution channels. Stored:
// t, v (rows are 1 day apart). Derived:
//   vd[i]  = v[i] - v[i-1]               1-day delta (consecutive row).
//   vw[i]  = v[i] - v[i-7]               7-day delta.
//   opt[i] = v[i]                        No audits exist for these.
// Warm-up: vd null for i < 1, vw null for i < 7.

// PDP/TS dual channel.
for (let i = 0; i < RAW.length; i++) {
  const r = RAW[i];
  r.opt = r.pt - getCumAudit(r.t, 'pdp');
  r.ott = r.tt - getCumAudit(r.t, 'ts');
  if (i >= 24) {
    r.ph = r.pt - RAW[i-1].pt;
    r.th = r.tt - RAW[i-1].tt;
    r.pd = r.pt - RAW[i-24].pt;
    r.td = r.tt - RAW[i-24].tt;
    r.g  = r.pt - r.tt;
  } else {
    r.ph = null; r.th = null; r.pd = null; r.td = null; r.g = null;
  }
}

// Daily channels (rows 1 day apart).
const _deriveDailyChannel = (arr) => {
  for (let i = 0; i < arr.length; i++) {
    const r = arr[i];
    r.opt = r.v;                                   // audit-free.
    r.vd  = i >= 1 ? r.v - arr[i-1].v : null;      // 1-day delta.
    r.vw  = i >= 7 ? r.v - arr[i-7].v : null;      // 7-day delta.
  }
};
let MUSIC_RAW, SLOWLY_RAW;
_onAltScen(() => {
  SBD_REAL_RAW  = _wrapDailyRealForNoise(SBD_REAL);
  FTVD_REAL_RAW = _wrapDailyRealForNoise(FTVD_REAL);
  _deriveDailyChannel(SBD_REAL_RAW);
  _deriveDailyChannel(FTVD_REAL_RAW);

  // YT Music: daily, same 23:00 ET snapshot convention as SB/FTV - loaded in both modes.
  // Slowly Slowly views (AltScen only): hourly, on Scenario's clock (+ALT_TZ_SHIFT_MS onto UTC).
  MUSIC_RAW  = _wrapDailyRealForNoise(_arr('YT_MUSIC_D'));
  SLOWLY_RAW = ALT_SCEN ? _arr('SLOWLY_H').map(([t, v]) => ({ t: t + ALT_TZ_SHIFT_MS, v })) : [];
  _deriveDailyChannel(MUSIC_RAW);
  for (let i = 0; i < SLOWLY_RAW.length; i++) {
    const r = SLOWLY_RAW[i];
    r.opt = r.v;                                          // no audits
    r.vh  = i >= 1  ? r.v - SLOWLY_RAW[i - 1].v  : null;
    r.vd  = i >= 24 ? r.v - SLOWLY_RAW[i - 24].v : null;
  }
});

// Precomputed per-knot tangent arrays - one entry per RAW row per key.
// Built once here; consumed by interpolate(), getOrganicAt(), etc.
// Using _buildTangents (Akima formula) for C1 continuity with smoother derivatives:
// the tangent at any knot is identical regardless of which segment uses it.
const RAW_T = Object.fromEntries(
  // opt/ott (cumulative) get per-knot FC limiting; the rate/delta series keep raw Akima.
  ['opt','ott','ph','th','pd','td'].map(k => [k, _buildTangents(RAW, k, k === 'opt' || k === 'ott')])
);

// Per-channel tangent arrays for the 'opt' field used in getChannelOrganicAt.
const CHANNEL_OPT_T = {
  pdp:      RAW_T.opt,
  ts:       RAW_T.ott,
};

// Dispatcher: channel key -> its RAW array + the property holding
// organic counts. The daily channels (sb_real, ftv_real) participate in the
// same noise pipeline as the hourly ones (pdp, ts); the only differences are
// array length and bracket duration (24h vs 1h), both handled via b.t - a.t.
const CHANNEL_SOURCE = {
  pdp:      { raw: RAW,            field: "opt" },
  ts:       { raw: RAW,            field: "ott" },
};
// The daily / Alt-only channels' entries in both tables follow ALT_SCEN.
_onAltScen(() => {
  for (const [ch, raw] of [['sb_real', SBD_REAL_RAW], ['ftv_real', FTVD_REAL_RAW], ['music', MUSIC_RAW], ['slowly', SLOWLY_RAW]]) {
    CHANNEL_OPT_T[ch]  = _buildTangents(raw, 'opt', true);
    CHANNEL_SOURCE[ch] = { raw, field: "opt" };
  }
});


// Interpolated organic value for any channel at timestamp t. Monotonic Hermite
// between adjacent hourly samples, clamp at endpoints, 0 if missing.
const getChannelOrganicAt = (t, ch) => {
  const src = CHANNEL_SOURCE[ch];
  if (!src || !src.raw || !src.raw.length) return 0;
  const arr = src.raw, fld = src.field;
  const tangents = CHANNEL_OPT_T[ch];
  const maxI = arr.length - 1;
  if (t <= arr[0].t) return arr[0][fld];
  if (t >= arr[maxI].t) return arr[maxI][fld];
  let lo = 0, hi = maxI;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].t <= t) lo = mid; else hi = mid;
  }
  const frac = (t - arr[lo].t) / (arr[hi].t - arr[lo].t);
  return _monotoneHermiteFromTangents(arr[lo][fld], arr[hi][fld], tangents[lo], tangents[hi], frac);
};

// Cubic monotonic Hermite interpolation of a channel's hourly organic samples.
// Mirrors the cubic baseline used by pdp/ts via _baselineCumAt.
// End anchors fall back to linear (no neighbour for the cubic
// term). Returns null when the channel has no data, otherwise the
// interpolated organic value at t (audits are NOT added - caller adds them).
const getChannelOrganicAtCubic = (t, ch) => {
  const src = CHANNEL_SOURCE[ch];
  if (!src || !src.raw || !src.raw.length) return null;
  const arr = src.raw, fld = src.field;
  const tangents = CHANNEL_OPT_T[ch];
  const maxI = arr.length - 1;
  if (t <= arr[0].t)    return arr[0][fld];
  if (t >= arr[maxI].t) return arr[maxI][fld];
  let lo = 0, hi = maxI;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].t <= t) lo = mid; else hi = mid;
  }
  const frac = (t - arr[lo].t) / (arr[hi].t - arr[lo].t);
  return _monotoneHermiteFromTangents(arr[lo][fld], arr[hi][fld], tangents[lo], tangents[hi], frac);
};

const getOrganicAt = (ts) => {
  const maxI = RAW.length - 1;
  for (let i = 1; i <= maxI; i++) {
    if (RAW[i].t >= ts) {
      const lo = i - 1;
      const f = (ts - RAW[lo].t) / (RAW[i].t - RAW[lo].t);
      return {
        opt: _monotoneHermiteFromTangents(RAW[lo].opt, RAW[i].opt, RAW_T.opt[lo], RAW_T.opt[i], f),
        ott: _monotoneHermiteFromTangents(RAW[lo].ott, RAW[i].ott, RAW_T.ott[lo], RAW_T.ott[i], f),
      };
    }
  }
  if (RAW.length > 0) return { opt: RAW[maxI].opt, ott: RAW[maxI].ott };
  return { opt: 0, ott: 0 };
};

const ALL_AUDIT_TS = AUDITS.map(a => a[3]).sort((a,b) => a - b);
const AUDIT_BY_TS = {};
for (const a of AUDITS) {
  if (!AUDIT_BY_TS[a[3]]) AUDIT_BY_TS[a[3]] = [];
  AUDIT_BY_TS[a[3]].push({ch:a[1], delta:a[2]});
}

const injectAuditBreakpoints = (data) => {
  if (!data.length) return data;
  const tMin = data[0].t, tMax = data[data.length-1].t;
  const relevantAudits = ALL_AUDIT_TS.filter(ts => ts > tMin && ts < tMax);
  if (!relevantAudits.length) return data;

  const maxI = RAW.length - 1;
  const result = [...data];
  for (const ats of relevantAudits) {
    // Use interpolate() (monotonic Hermite) for organic values so breakpoints
    // sit on the same curve as the surrounding densify points.
    const posBefore = tsToPos(ats - 2000);
    const posAfter  = tsToPos(ats + 2000);
    const idxB = Math.min(Math.floor(posBefore), maxI - 1);
    const fB   = posBefore - idxB;
    const idxA = Math.min(Math.floor(posAfter), maxI - 1);
    const fA   = posAfter - idxA;
    const orgBefore = (fB > 0.001 && idxB < maxI) ? interpolate(idxB, fB) : RAW[idxB];
    const orgAfter  = (fA > 0.001 && idxA < maxI) ? interpolate(idxA, fA) : RAW[idxA];

    const cumPBefore = getCumAudit(ats - 1, "pdp");
    const cumTBefore = getCumAudit(ats - 1, "ts");
    const cumPAfter  = getCumAudit(ats, "pdp");
    const cumTAfter  = getCumAudit(ats, "ts");

    const ptBefore = Math.round((orgBefore.opt ?? 0) + cumPBefore);
    const ttBefore = Math.round((orgBefore.ott ?? 0) + cumTBefore);
    const ptAfter  = Math.round((orgAfter.opt ?? 0) + cumPAfter);
    const ttAfter  = Math.round((orgAfter.ott ?? 0) + cumTAfter);

    result.push({ t: ats - 2000, pt: ptBefore, tt: ttBefore, g: ptBefore - ttBefore });
    result.push({ t: ats + 2000, pt: ptAfter,  tt: ttAfter,  g: ptAfter  - ttAfter  });
  }
  result.sort((a,b) => a.t - b.t);
  return result;
};

// Real Data mode counterpart: inserts +-2s markers at each REAL_AUDITS timestamp
// within the data window. Values come from the binary so no Alt audit maths needed.
// excess: the Excess vs OTL series (its audits, values from excessAt).
const injectRdAuditBreakpoints = (data, excess = false) => {
  const audits = excess ? EX_AUDITS_MAJOR : REAL_AUDITS_MAJOR;
  if (!data.length || !audits.length) return data;
  const tMin = data[0].t, tMax = data[data.length - 1].t;
  const relevant = audits.filter(a => a.ms > tMin && a.ms < tMax);
  if (!relevant.length) return data;
  const result = [...data];
  for (const a of relevant) {
    for (const dt of [-2000, 2000]) {
      const t = a.ms + dt;
      const rd = excess ? excessAt(t) : realDataAt(t);
      if (rd) result.push({ t, pt: rd.pdp, tt: rd.ts, g: rd.pdp - rd.ts });
    }
  }
  result.sort((a, b) => a.t - b.t);
  return result;
};

// Convert timestamp to fractional RAW index position
// "Now": the current real-world instant moved onto the 2018-19 timeline
// (Oct-Dec -> 2018, Jan-Sep -> 2019). Data timestamps are true UTC, so the
// UTC fields are carried over as-is - no ET shift here. Lands 1s ahead of the clock.
const nowToPos = () => {
  const now = new Date(Date.now() + 1000);
  const target = Date.UTC(now.getUTCMonth() >= 9 ? 2018 : 2019, now.getUTCMonth(), now.getUTCDate(), now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds());
  return tsToPos(Math.max(REAL_DATA_START_MS, Math.min(REAL_DATA_END_MS, target)));
};

const tsToPos = (ts) => {
  if (!RAW.length) return (ts - REAL_DATA_START_MS) / HOUR_MS;
  if (ts <= RAW[0].t) return 0;
  const maxI = RAW.length - 1;
  if (ts >= RAW[maxI].t) return maxI;
  let lo = 0, hi = maxI;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (RAW[mid].t <= ts) lo = mid; else hi = mid;
  }
  return lo + (ts - RAW[lo].t) / (RAW[hi].t - RAW[lo].t);
};

// Generate counter-accurate chart data at per-minute resolution.
// Steps through index-space at 1/60 increments (= 1 data-minute),
// calling interpolate() at each step - same path as live counters.
const densify = (tStart, tEnd, stepFrac) => {
  const maxI = RAW.length - 1;
  const posStart = tsToPos(tStart);
  const posEnd = tsToPos(tEnd);
  const result = [];
  // Start one step before the visible range so there's a data point just
  // off-screen left. Recharts clips at the XAxis domain via allowDataOverflow,
  // so the line segment crossing the left boundary slides smoothly.
  // No extension on the right - curPoint is appended by callers, and a future
  // point would leak upcoming audit drops into the visible line.
  const loopStart = Math.max(0, posStart - stepFrac);
  for (let p = loopStart; p <= posEnd + 0.0001; p += stepFrac) {
    const clamped = Math.min(p, maxI);
    const idx = Math.min(Math.floor(clamped), maxI - 1);
    const f = clamped - idx;
    if (idx < 0) continue;
    const pt = (f > 0.001 && idx < maxI) ? interpolate(idx, f) : RAW[idx];
    if (pt && pt.pt != null) result.push(pt);
  }
  return result;
};

const interpolate = (idx, f) => {
  const maxI = RAW.length - 1;
  const ib = Math.min(idx + 1, maxI);
  const a = RAW[idx], b = RAW[ib];
  if (!a || !b) return a || b;
  const out = { t: Math.round(lerp(a.t, b.t, f)) };
  for (const k of ["opt","ott","ph","th","pd","td"]) {
    if (a[k] != null && b[k] != null)
      out[k] = (k === "opt" || k === "ott")
        ? Math.round(_monotoneHermiteFromTangents(a[k], b[k], RAW_T[k][idx], RAW_T[k][ib], f))
        : Math.round(_hermite(a[k], b[k], RAW_T[k][idx], RAW_T[k][ib], f));
    else out[k] = a[k];
  }
  out.pt = (out.opt ?? 0) + getCumAudit(out.t, "pdp");
  out.tt = (out.ott ?? 0) + getCumAudit(out.t, "ts");
  out.g = out.pt - out.tt;
  return out;
};

const getMomentaryRate = (pos, key) => {
  const maxI = RAW.length - 1;
  if (maxI < 0) return null;
  const idx = Math.floor(pos);
  const f = pos - idx;
  const dk = key === "pt" ? "ph" : "th";
  const i1 = Math.min(idx + 1, maxI);
  const i2 = Math.min(idx + 2, maxI);
  const d1 = RAW[i1][dk], d2 = RAW[i2][dk];
  if (d1 == null || d2 == null) return null;
  return Math.round(_hermite(d1, d2, RAW_T[dk][i1], RAW_T[dk][i2], f) / 60);
};

const getOrganicRate = (pos, key) => {
  // Derivative on organic series (smooth, no audits) - used for RT tick generation
  const orgKey = key === "pt" ? "opt" : key === "tt" ? "ott" : key;
  const maxI = RAW.length - 1;
  const idx = Math.max(0, Math.min(Math.floor(pos), maxI - 1));
  const f = pos - idx;
  const a = RAW[idx], b = RAW[idx+1];
  if (!a || !b || a[orgKey]==null || b[orgKey]==null) return null;
  const i0 = Math.max(0,idx-1), i3 = Math.min(maxI,idx+2);
  return Math.round(monoHermiteDeriv(RAW[i0][orgKey]??a[orgKey], a[orgKey], b[orgKey], RAW[i3][orgKey]??b[orgKey], f) / 60);
};

const getSplineHourly = (pos, key) => {
  if (pos < 1) return null;
  const maxI = RAW.length - 1;
  const tangents = RAW_T[key];
  if (!tangents) return null;
  const getVal = (p) => {
    const i = Math.max(0, Math.min(Math.floor(p), maxI - 1));
    const f = p - i;
    const a = RAW[i], b = RAW[i + 1];
    if (!a || !b || a[key] == null || b[key] == null) return null;
    return (key === "opt" || key === "ott")
      ? _monotoneHermiteFromTangents(a[key], b[key], tangents[i], tangents[i + 1], f)
      : _hermite(a[key], b[key], tangents[i], tangents[i + 1], f);
  };
  const now = getVal(pos), prev = getVal(pos - 1);
  return now != null && prev != null ? Math.round(now - prev) : null;
};


// Channel-agnostic subs/min lookback. Works for any channel registered
// in CHANNEL_SOURCE. Uses channelNoisyValueAt
// when periodSec is provided (RT modes), otherwise the smooth organic
// baseline via getChannelOrganicAt. In both branches getCumAudit is
// added so the rate reflects audited deltas. Returns null when either
// the current or lookback timestamp is outside the channel's data
// window.
const getChannelSubsPerMin = (t, ch, lookbackHours, periodSec, sampler) => {
  const src = CHANNEL_SOURCE[ch];
  if (!src || !src.raw || !src.raw.length) return null;
  const tMin = src.raw[0].t;
  const tMax = src.raw[src.raw.length - 1].t;
  const t1 = t;
  const t0 = t - lookbackHours * HOUR_MS;
  if (t0 < tMin || t1 > tMax) return null;
  let v1, v0;
  if (periodSec != null) {
    const chSampler = sampler || channelNoisyValueAt;
    v1 = chSampler(ch, periodSec, t1);
    v0 = chSampler(ch, periodSec, t0);
  } else {
    v1 = getChannelOrganicAt(t1, ch);
    v0 = getChannelOrganicAt(t0, ch);
  }
  if (v1 == null || v0 == null) return null;
  return ((v1 + getCumAudit(t1, ch)) - (v0 + getCumAudit(t0, ch))) / (lookbackHours * 60);
};

// - PLAYBACK -
const RT_MODES = ["rt"];
const isRTSpeedMode = (m) => RT_MODES.includes(m);
const ALL_MODES = [
  {key:"rt",label:"Realtime"},{key:"1m",label:"1 Min/s"},
];
// Continuous mult slider operates in log10-space. Range is symmetric
// around 1x: log10(0.001) = -3 on the left, log10(1000) = +3 on the
// right, with 1x sitting exactly at slider position 0 (the geometric
// center). Three decades on either side keeps the popular round
// values (0.25, 0.5, 1, 2, 4, 10, 100, 1000) reachable to within
// ~2% at step=0.01. Only the slider ends at 1000x: the typed field takes any higher speed,
// and the slider then rests at its right end.
const MULT_LOG_MIN = -3; // log10(0.001)
const MULT_LOG_MAX = 3;  // log10(1000)
const MULT_MIN = 0.001;
// Single source of truth for the RT cadence: the gap between value updates (the
// tick interval) AND the odometer roll duration must be identical, or the roll
// can't keep up with the ticks. periodSec is the update interval in sim-seconds at
// every speed, so the loop fires every periodSec/em real seconds (10ms floor).
// Pausable animation clock: performance.now() that freezes while RT playback is paused,
// so tick-driven animations (odometer rolls, chart tweens) stop mid-way and resume.
let _animPausedAt = null, _animOffset = 0;
const animNow = () => (_animPausedAt ?? performance.now()) - _animOffset;
const setAnimPaused = (paused) => {
  if (paused && _animPausedAt == null) _animPausedAt = performance.now();
  else if (!paused && _animPausedAt != null) { _animOffset += performance.now() - _animPausedAt; _animPausedAt = null; }
};
const rtRollDuration = (periodSec, em) => {
  const m = em > 0 ? em : 1;
  return Math.max(10, periodSec * 1000 / m);
};
// Odometer roll length: the tick period, capped at 2 sim-seconds (a 3s interval
// still rolls for 2s, then holds until the next tick).
const RT_ROLL_MAX_SEC = 2;
// No floor here: at high speeds the counters need the true length (see playOdoSnapshots).
const rtRollAnimDuration = (periodSec, em) => Math.min(periodSec, RT_ROLL_MAX_SEC) * 1000 / (em > 0 ? em : 1);
let _odoIntervalSec = 2;   // the counter update interval, for playOdoSnapshots

// Chart update tween: on each new chart time (RT tick) the x-axis eases over to the
// new time and the y-axis range eases to its new bounds (durMs, ease-out), then holds
// still. render(tShown, anim) gets the sliding axis time; anim.target is the new data
// time. Snaps on a seek (resetKey), a big jump, or when inactive.
const SMOOTH_MAX_JUMP_MS = 10 * 60000;
const CHART_TWEEN_MS = 500;
const _easeOutCubic = k => 1 - Math.pow(1 - k, 3);
const ChartTween = ({ target, active, durMs, resetKey, render }) => {
  const [, bump] = useState(0);
  const ref = useRef(null);
  if (!ref.current) ref.current = { target, tPrev: target, t0: 0, key: resetKey, mem: {} };
  const st = ref.current;
  if (target !== st.target || resetKey !== st.key) {
    const snap = !active || st.key !== resetKey || Math.abs(target - st.target) > SMOOTH_MAX_JUMP_MS;
    st.tPrev = st.target; st.target = target; st.key = resetKey;
    st.t0 = snap ? 0 : animNow();
    for (const m of Object.values(st.mem)) m.domFrom = snap ? null : m.domShown;
  }
  const k = (active && st.t0) ? _easeOutCubic(Math.min(1, (animNow() - st.t0) / durMs)) : 1;
  useEffect(() => {
    if (!(active && st.t0)) return;
    let id;
    const loop = () => { bump(x => x + 1); if (animNow() - st.t0 < durMs) id = requestAnimationFrame(loop); };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [target, active, resetKey, durMs]);
  const mem = id => st.mem[id] || (st.mem[id] = {});
  const anim = {
    target,
    dom: (id, dom) => { const m = mem(id); const f = m.domFrom; const out = (k < 1 && f) ? [f[0] + (dom[0] - f[0]) * k, f[1] + (dom[1] - f[1]) * k] : dom; m.domShown = out; return out; },
  };
  // The x-axis shift eases too: the chart time slides from the previous tick to the new one.
  const tShown = (active && st.t0) ? st.tPrev + (target - st.tPrev) * k : target;
  return render(tShown, anim);
};
// Gain/gap chart data runs this many real (recorded) samples past playback time,
// clipped off by the x-domain. A monotone segment's shape depends on the points on
// both sides of it, so the segment crossing the right edge already has its settled
// neighbours and new data never reshapes what is on screen - with the axis ending
// exactly at playback time.
const _ALT_FUTURE_STEPS = 4;
// Ticks of the target range that fall inside the (animating) shown range.

// Typed multiplier field. We can't bind the input directly to `value` because parseFloat strips
// trailing dots - typing "2" -> "2." -> "2.5" would lose the dot at the intermediate step. It
// keeps its own text, reports every valid parse, and syncs back from `value` only while the
// input isn't focused (so external changes - slider, Now button - propagate without
// trampling in-progress typing).
const _multStr = (v) => String(parseFloat(v.toFixed(2)));
const MultInput = ({ value, onChange, label }) => {
  const ref = useRef(null);
  const [text, setText] = useState(() => _multStr(value));
  useEffect(() => { if (document.activeElement !== ref.current) setText(_multStr(value)); }, [value]);
  return (
    <span className="pb-group" style={{gap:4}}><input ref={ref} type="text" inputMode="decimal" value={text}
      onChange={e=>{ const s=e.target.value; setText(s); const v=parseFloat(s); if(Number.isFinite(v)&&v>=MULT_MIN)onChange(v); }}
      onBlur={()=>setText(_multStr(value))}
      onKeyDown={e=>{ if(e.key==="Enter")e.target.blur(); }}
      aria-label={label} className="pb-input pb-num"/>x</span>
  );
};

// mult: the playback speed the UI shows. hiddenMult: multiplies the real speed on top of it, shown nowhere.
const initialPlayback = { playing:false, reverse:false, speedMode:"rt", mult:1, hiddenMult:1, dyn:false, desync:0, seekToken:0, minuteSnap:false };

function playbackReducer(state, action) {
  switch (action.type) {
    case "TOGGLE_PLAY": return { ...state, playing: !state.playing };
    case "PLAY": return { ...state, playing: true };
    case "STOP": return { ...state, playing: false };
    case "TOGGLE_REVERSE": return { ...state, reverse: !state.reverse };
    case "SET_MODE": return { ...state, speedMode: action.mode, dyn: action.mode === "1m" ? state.dyn : false };
    case "SET_DESYNC": return { ...state, desync: Math.max(0, Math.min(1, action.value)) };
    case "TOGGLE_MINUTE_SNAP": return { ...state, minuteSnap: !state.minuteSnap };
    case "BUMP_SEEK": return { ...state, seekToken: state.seekToken + 1 };
    case "SET_MULT": return { ...state, mult: Math.max(MULT_MIN, action.mult) };
    case "SET_HIDDEN_MULT": return { ...state, hiddenMult: Math.max(MULT_MIN, action.mult) };
    case "TOGGLE_DYN": return { ...state, dyn: !state.dyn };
    default: return state;
  }
}

// Tiered gap -> seconds-per-second ladder. Caller supplies |gap| from
// the active channel pair (PDP vs T-Series); see dynGapRef below.
const getDynSpeed = (absGap) => {
  if (absGap == null || !isFinite(absGap)) return 30;
  if (absGap < 30)      return 30;
  if (absGap < 300)     return 120;
  if (absGap < 3000)    return 500;
  if (absGap < 10000)   return 1000;
  if (absGap < 30000)   return 1400;
  if (absGap < 50000)   return 1500;
  if (absGap < 100000)  return 1700;
  if (absGap < 300000)  return 2000;
  if (absGap < 1000000) return 2500;
  return 3000;
};

// Snap a slowed ladder rate to a round number (1700/8 = 212.5 -> 200, 1500/8 -> 200).
const roundDynRate = (r) => {
  const step = r < 10 ? 1 : r < 50 ? 5 : r < 100 ? 10 : r < 500 ? 50 : 100;
  return Math.max(step, Math.round(r / step) * step);
};

// Exact second a channel first reached 100M in the loaded dataset (PDP_100M_TS /
// TS_100M_TS are the first on-the-hour sample >= 100M, so the crossing lies in the
// hour before it). Cached per buffer / switch-time value so dataset switches recompute it.
const _exact100m = [{ buf: null, hr: null, ms: Infinity }, { buf: null, hr: null, ms: Infinity }];
const get100mExactMs = (col) => {   // col: 0 = PDP, 1 = TS
  const hr = col === 0 ? PDP_100M_TS : TS_100M_TS;
  const c = _exact100m[col];
  if (c.buf === _realDataBuf && c.hr === hr) return c.ms;
  let ms = hr;
  if (_realDataBuf && isFinite(hr)) {
    const hi = Math.round((hr - REAL_DATA_START_MS) / 1000);
    for (let i = Math.max(0, hi - 3600); i <= hi; i++) {
      if (_realDataBuf.at(i * 2 + col) >= 100000000) { ms = REAL_DATA_START_MS + i * 1000; break; }
    }
  }
  _exact100m[col] = { buf: _realDataBuf, hr, ms };
  return ms;
};

// Exact seconds PewDiePie first reached each 10M multiple in the loaded data, other than 100M (which has
// its own slowdowns). Found as get100mExactMs does: the first hourly sample at or over it, then the
// seconds of the hour before. Cached per buffer.
const PDP_10M_SLOW_MS = 60_000;   // Dynamic runs at 0.1x this long before and after each
let _pdp10m = { buf: null, ms: [] };
const getPdp10mMs = () => {
  const buf = _realDataBuf;
  if (_pdp10m.buf === buf) return _pdp10m.ms;
  const ms = [];
  if (buf) {
    let next = (Math.floor(buf.at(0) / 1e7) + 1) * 1e7;
    for (let h = 3600; h < REAL_DATA_PAIR_COUNT; h += 3600) {
      if (buf.at(h * 2) < next) continue;
      let i = h - 3600;
      while (buf.at(i * 2) < next) i++;
      if (next !== 1e8) ms.push(REAL_DATA_START_MS + i * 1000);
      next += 1e7;
    }
  }
  _pdp10m = { buf, ms };
  return ms;
};

// Fixed Dynamic-mode rates (sim-sec/sec, before mult) right around each 100M moment;
// these replace the gap ladder + slowdowns. null when neither applies.
const getDyn100mOverride = (t) => {
  const p = get100mExactMs(0);
  if (isFinite(p) && Math.abs(t - p) <= 60_000) return 5;
  const s = get100mExactMs(1);
  if (isFinite(s) && Math.abs(t - s) <= 60_000) return 10;
  return null;
};

// Extra Dynamic-mode slowdowns layered on the gap ladder; the strongest active one wins.
const getDynSlowFactor = (pt, tt, t) => {
  let f = 1;
  if (ALT_SCEN && pt != null) {
    const d98 = Math.abs(pt - 98_000_000);
    if (d98 < 1000) f = Math.min(f, 1 / 4);
    else if (d98 < 2000) f = Math.min(f, 0.5);
  }
  if (ALT_SCEN) for (const [from, to, factor] of SCENARIO_INFO[ALT_DS.id]?.slow ?? []) {
    if (t >= from && t < to) f = Math.min(f, factor);
  }
  if (getPdp10mMs().some(m => Math.abs(t - m) <= PDP_10M_SLOW_MS)) f = Math.min(f, 0.1);
  if (tt != null && Math.abs(tt - 100_000_000) < 2000) f = Math.min(f, 0.5);
  const p100 = get100mExactMs(0);
  if (isFinite(p100)) {
    const dt = Math.abs(t - p100);
    if (dt <= 30 * 60_000) f = Math.min(f, 1 / 8);
    else if (dt <= 3600_000) f = Math.min(f, 1 / 4);
    else if (dt <= 12 * 3600_000) f = Math.min(f, 0.5);
  }
  return f;
};



const _MIN_MS = 60_000;

// Smooth cubic baseline at time t - used as the reference the inflections perturb.
// Accepts either legacy organic-field keys ("opt"/"ott", which read from the
// shared pdp/ts RAW via interpolate()) or direct channel keys ("pdp"/"ts").
// Channel keys route through CHANNEL_SOURCE for single-series channels.
const _baselineCumAt = (t, keyOrChannel) => {
  if (keyOrChannel === 'opt' || keyOrChannel === 'ott'
      || keyOrChannel === 'pdp' || keyOrChannel === 'ts') {
    const field = keyOrChannel === 'opt' || keyOrChannel === 'pdp' ? 'opt' : 'ott';
    const maxI = RAW.length - 1;
    if (maxI < 0) return 0;
    if (t <= RAW[0].t) return RAW[0][field];
    if (t >= RAW[maxI].t) return RAW[maxI][field];
    const pos = tsToPos(t);
    const idx = Math.max(0, Math.min(Math.floor(pos), maxI - 1));
    const f = pos - idx;
    const interp = interpolate(idx, f);
    return interp[field];
  }
  const src = CHANNEL_SOURCE[keyOrChannel];
  if (!src || !src.raw) return 0;
  return getChannelOrganicAt(t, keyOrChannel);
};

// Baseline rate (subs/min) via central numerical difference at 1-minute resolution.
const _baselineRateAt = (t, keyOrChannel) => {
  const v1 = _baselineCumAt(t + _MIN_MS / 2, keyOrChannel);
  const v0 = _baselineCumAt(t - _MIN_MS / 2, keyOrChannel);
  return v1 - v0;
};



// - PER-HOUR NOISE BRIDGE (for 1hr charts in RT mode) -
// Multinomial bridge: per-sample deltas sum exactly to the hour's organic Δ,
// so hourly snapshots are preserved bit-for-bit. Each sample's marginal is
// approximately Poisson(rate), giving natural per-second/minute roughness.
// Seeded PRNG -> fully deterministic, stable across re-renders and seeks.
const mulberry32 = (seed) => {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};


// - VOTE SCHEDULE -
// Strawpoll-style "Who do you support?" vote counts. Anchored to the
// Apr 1 2019 totals from the real poll (PDP 1,579,534 / TS 321,731)
// and advanced day-by-day from there: each UTC day adds roughly
// 60-70% of FlareTV's daily sub gain as new votes, split between the
// two channels using a ratio derived from each channel's own daily
// sub growth. Two mulberry32 draws per day (one for the 60-70%
// envelope, one for ±2pp split jitter) provide deterministic noise
// keyed on the UTC day number - same day always yields the same
// counts, stable across re-renders and seek/reverse.
//
// Split curve, piecewise in s = tsGrowth / (pdpGrowth + tsGrowth):
//   s ≤ 0.5:  tsShare = 0.14.s + 0.12.s²     (quadratic - PDP lead
//                                              produces disproportionately
//                                              higher vote share)
//   s >  0.5: tsShare = 0.30.s − 0.05         (linear)
// Anchors by design:
//   PDP 2x faster  (s=0.333) -> 94/6
//   equal growth   (s=0.500) -> 90/10
//   TS  2x faster  (s=0.667) -> 85/15
// Continuous at s=0.5 (both pieces = 0.10); derivative has a kink there
// - the sharper lower-half curvature is the whole point of the design.
// Edge s=0 -> 100/0 (TS only loses); edge s=1 -> 75/25 (TS only gains,
// but PDP still keeps three-quarters - the "fans vote harder" effect).
const VOTE_ANCHOR_T   = Date.UTC(2019, 3, 1);  // Apr 1 00:00 UTC
const VOTE_ANCHOR_PDP = 1579534;
const VOTE_ANCHOR_TS  = 321731;
const VOTE_MS_PER_DAY = 86_400_000;

const computeDailyVoteIncrement = (dayStartMs, ftvDailyGain, pdpGrowth, tsGrowth) => {
  const dayKey = Math.floor(dayStartMs / VOTE_MS_PER_DAY);
  const rng = mulberry32((dayKey * 0x9E3779B1) >>> 0);
  const r1 = rng();  // 60-70% envelope roll
  const r2 = rng();  // ±2pp split jitter
  const totalVotes = Math.max(0, ftvDailyGain) * (0.60 + 0.10 * r1);
  const denom = (pdpGrowth + tsGrowth) || 1;
  const s = tsGrowth / denom;
  const rawTsShare = s <= 0.5 ? 0.14 * s + 0.12 * s * s : 0.30 * s - 0.05;
  const tsShare = Math.max(0, Math.min(1, rawTsShare + (r2 - 0.5) * 0.04));
  return {
    pdp: Math.round(totalVotes * (1 - tsShare)),
    ts:  Math.round(totalVotes * tsShare),
  };
};

const VOTE_SCHEDULE = [];

// Resolve the vote counts active at `clockTime`.
// Prefers VOTE_LOG (src/flareVoteData.js) — returns the last logged entry
// at or before t. Falls back to the algorithmic VOTE_SCHEDULE/anchor for
// times before the first log entry or when the log is empty.
const resolveVoteCounts = (clockTime) => {
  const t = clockTime || 0;
  if (ALT_SCEN && _altVoteSchedule && _altVoteSchedule.length && t >= ALT_START_MS) {
    let lo = 0, hi = _altVoteSchedule.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (_altVoteSchedule[mid].t <= t) lo = mid;
      else hi = mid - 1;
    }
    const e = _altVoteSchedule[lo];
    const total = e.pdp + e.ts;
    const pdpPct = total > 0 ? Math.round((e.pdp / total) * 100) : 50;
    return { pdp: e.pdp, ts: e.ts, pdpPct, tsPct: 100 - pdpPct };
  }
  if (VOTE_LOG.length > 0 && t >= VOTE_LOG[0].ms) {
    let lo = 0, hi = VOTE_LOG.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (VOTE_LOG[mid].ms <= t) lo = mid;
      else hi = mid - 1;
    }
    const e = VOTE_LOG[lo];
    const total = e.pdp + e.ts;
    const pdpPct = total > 0 ? Math.round((e.pdp / total) * 100) : 50;
    return { pdp: e.pdp, ts: e.ts, pdpPct, tsPct: 100 - pdpPct };
  }
  if (!VOTE_SCHEDULE.length || t < VOTE_SCHEDULE[0].t) {
    const total = VOTE_ANCHOR_PDP + VOTE_ANCHOR_TS;
    const pdpPct = Math.round((VOTE_ANCHOR_PDP / total) * 100);
    return { pdp: VOTE_ANCHOR_PDP, ts: VOTE_ANCHOR_TS, pdpPct, tsPct: 100 - pdpPct };
  }
  let lo = 0, hi = VOTE_SCHEDULE.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (VOTE_SCHEDULE[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }
  const e = VOTE_SCHEDULE[lo];
  const total = e.pdp + e.ts;
  const pdpPct = total > 0 ? Math.round((e.pdp / total) * 100) : 50;
  return { pdp: e.pdp, ts: e.ts, pdpPct, tsPct: 100 - pdpPct };
};

// Conditional-binomial decomposition of a multinomial draw.
// O(N); uses normal approximation when n*p is large, exact loop otherwise.
const multinomialBridge = (total, weights, rng) => {
  const N = weights.length;
  const out = new Int32Array(N);
  if (total <= 0) return out;
  let remaining = total;
  let wRemaining = 0;
  for (let i = 0; i < N; i++) wRemaining += weights[i];
  if (wRemaining <= 0) { out[N-1] = total; return out; }
  for (let i = 0; i < N - 1; i++) {
    if (remaining === 0) break;
    const p = weights[i] / wRemaining;
    let k;
    const np = remaining * p;
    if (np > 20 && remaining * (1-p) > 20) {
      const std = Math.sqrt(np * (1-p));
      const g = Math.sqrt(-2*Math.log(rng()+1e-10))*Math.cos(2*Math.PI*rng());
      k = Math.max(0, Math.min(remaining, Math.round(np + std * g)));
    } else if (np < 1e-9) {
      k = 0;
    } else {
      // Exact: Poisson approximation when n is moderate
      const L = Math.exp(-np);
      let kk = 0, prod = 1;
      do { kk++; prod *= rng(); } while (prod > L && kk < remaining * 4);
      k = Math.min(remaining, kk - 1);
    }
    out[i] = k;
    remaining -= k;
    wRemaining -= weights[i];
  }
  out[N-1] = remaining;
  return out;
};

const _generateNoisyHourCore = ({ a, b, durMs, samples, v0, v1, delta,
                                   organicAt, organicWeightAt, rateAt, affecting, rng, diffuseN }) => {
  const periodSec = 1;
  const periodMs  = periodSec * 1000;
  const periodMin = periodSec / 60;

  // Floor for the activity rate the noise layers ride on: half the hour-average
  // organic rate. Each layer uses max(floor, |instant total rate|) so the noise
  // does not collapse when the instantaneous rate dips near 0, while still easing
  // off in naturally slow stretches and scaling up through boosts.
  const rateFloorPerSec = Math.abs(delta) / Math.max(1, samples) / 2;
  const rateFloorPerMin = rateFloorPerSec * 60;

  // - Layer 1: Organic shape rescaling -
  // Cubic-interpolated SIGNED per-sample increments, scaled to sum exactly to
  // baselineTargetSigned via cumulative integer rounding.
  const organicInc = new Float64Array(samples);
  let organicFlowTotal = 0;
  let pathMin = v0, pathMax = v0;
  {
    let prev = v0;
    const organicShapeAt = organicWeightAt || organicAt;
    for (let i = 0; i < samples; i++) {
      const f = (i + 1) / samples;
      const v = organicShapeAt(f);
      const inc = v - prev;
      organicInc[i] = inc;
      organicFlowTotal += inc;
      if (v < pathMin) pathMin = v;
      if (v > pathMax) pathMax = v;
      prev = v;
    }
  }
  const pathAmplitude = pathMax - pathMin;


  // - Layer 4: Diffuse gap-and-growth-modulated waves (positive only) -
  // Computed before organic scaling so organic compensates, preserving the anchor.
  const NUM_WINDOWS = 6;
  const controlPts = [{ pos: 0, amp: 0 }];
  for (let w = 0; w < NUM_WINDOWS; w++) {
    const wStart = w / NUM_WINDOWS;
    const wEnd   = (w + 1) / NUM_WINDOWS;
    const wMid   = (wStart + wEnd) / 2;
    const n = diffuseN(wMid);
    const localRate = Math.max(rateFloorPerMin, Math.abs(rateAt(a.t + wMid * durMs)));  // subs/min, floored at half the hour average
    const std    = n * Math.sqrt(localRate / 60 * periodSec) * 0.2;
    const numPts = Math.max(1, Math.round(1 + 4 * n));
    for (let p = 0; p < numPts; p++) {
      const f = wStart + (p + 0.5) / numPts * (wEnd - wStart);
      const g = Math.sqrt(-2 * Math.log(rng() + 1e-10)) * Math.cos(2 * Math.PI * rng());
      controlPts.push({ pos: f * samples, amp: Math.abs(g * std) });
    }
  }
  controlPts.push({ pos: samples, amp: 0 });
  controlPts.sort((p, q) => p.pos - q.pos);
  const noisyExtra = new Float64Array(samples);
  let cpIdx = 0;
  for (let i = 0; i < samples; i++) {
    while (cpIdx < controlPts.length - 2 && controlPts[cpIdx + 1].pos <= i) cpIdx++;
    const c0 = controlPts[cpIdx], c1 = controlPts[cpIdx + 1];
    const span = c1.pos - c0.pos;
    const t4 = span > 0 ? (i - c0.pos) / span : 0;
    const blend = 0.5 * (1 - Math.cos(t4 * Math.PI));
    noisyExtra[i] = c0.amp * (1 - blend) + c1.amp * blend;
  }
  let noisyExtraTotal = 0;
  for (let i = 0; i < samples; i++) noisyExtraTotal += noisyExtra[i];

  const baselineTargetSigned = delta - Math.round(noisyExtraTotal);
  const baselineTarget = Math.abs(baselineTargetSigned);

  // - Organic draws (cumulative-rounded scaling) -
  const organicDraws = new Int32Array(samples);
  if (Math.abs(organicFlowTotal) > 1e-9) {
    const scale = baselineTargetSigned / organicFlowTotal;
    const organicRatePerMin = baselineTarget / (samples * periodMin);
    // Below one expected arrival per minute, cumulative rounding creates a
    // visible deterministic staircase. Use the same weighted multinomial
    // bridge as the zero-flow path so arrivals are Poisson-like while still
    // following the organic envelope and summing exactly to the hour target.
    if (baselineTarget > 0 && organicRatePerMin < 1) {
      const weights = new Float64Array(samples);
      let weightTotal = 0;
      if (organicWeightAt) {
        const weightInc = new Float64Array(samples);
        let weightPrev = v0;
        let weightFlowTotal = 0;
        for (let i = 0; i < samples; i++) {
          const f = (i + 1) / samples;
          const v = organicWeightAt(f);
          const inc = v - weightPrev;
          weightInc[i] = inc;
          weightFlowTotal += inc;
          weightPrev = v;
        }
        const weightScale = Math.abs(weightFlowTotal) > 1e-9
          ? baselineTargetSigned / weightFlowTotal
          : scale;
        for (let i = 0; i < samples; i++) {
          const w = Math.max(0, Math.abs(weightInc[i] * weightScale));
          weights[i] = w;
          weightTotal += w;
        }
      } else {
        for (let i = 0; i < samples; i++) {
          const w = Math.max(0, Math.abs(organicInc[i] * scale));
          weights[i] = w;
          weightTotal += w;
        }
      }
      if (weightTotal > 1e-12) {
        const bridge = multinomialBridge(baselineTarget, weights, rng);
        const s = baselineTargetSigned < 0 ? -1 : 1;
        for (let i = 0; i < samples; i++) organicDraws[i] = bridge[i] * s;
      } else {
        const uniform = new Float64Array(samples).fill(1);
        const bridge = multinomialBridge(baselineTarget, uniform, rng);
        const s = baselineTargetSigned < 0 ? -1 : 1;
        for (let i = 0; i < samples; i++) organicDraws[i] = bridge[i] * s;
      }
    } else {
      let cumReal = 0, cumInt = 0;
      for (let i = 0; i < samples; i++) {
        cumReal += organicInc[i] * scale;
        const newCumInt = Math.round(cumReal);
        organicDraws[i] = newCumInt - cumInt;
        cumInt = newCumInt;
      }
    }
  } else if (baselineTargetSigned !== 0) {
    const uniform = new Float64Array(samples).fill(1);
    const bridge = multinomialBridge(Math.abs(baselineTargetSigned), uniform, rng);
    const s = baselineTargetSigned < 0 ? -1 : 1;
    for (let i = 0; i < samples; i++) organicDraws[i] = bridge[i] * s;
  }

  // - Layer 2: Skellam activity noise -
  // Per-second normal approximation to Skellam(lp, lm), with net rate R = the
  // total instantaneous rate (organic baseline + inflection) in subs/sec, so the
  // variance tracks live activity: boosts raise it, suppressions lower it.
  // For positive activity, lp = kR and lm = lp - R, so E[Skellam] = R and
  // Var = lp + lm = (2k - 1)R. The bridge keeps only the zero-mean
  // fluctuation and applies zero-sum correction below. When R -> 0, both
  // Poisson intensities vanish, so the variance vanishes with activity.
  const SKELLAM_K = 2.0;
  const skellamDraws = new Float64Array(samples);
  let skellamSum = 0;
  for (let i = 0; i < samples; i++) {
    const tSample = a.t + i * periodMs;
    const R = Math.max(rateFloorPerSec, Math.abs(rateAt(tSample) / 60));
    const lp = SKELLAM_K * R;
    const lm = Math.max(0, lp - R);
    const std = Math.sqrt(lp + lm);
    const g = Math.sqrt(-2 * Math.log(rng() + 1e-10)) * Math.cos(2 * Math.PI * rng());
    skellamDraws[i] = std * g;
    skellamSum += skellamDraws[i];
  }
  const skellamMean = skellamSum / samples;
  for (let i = 0; i < samples; i++) skellamDraws[i] -= skellamMean;

  const draws = new Int32Array(samples);
  for (let i = 0; i < samples; i++) {
    draws[i] = organicDraws[i];
  }

  // - Accumulate -
  const cum = new Float64Array(samples);
  let acc = v0;
  for (let i = 0; i < samples; i++) {
    acc += draws[i] + noisyExtra[i] + skellamDraws[i];
    cum[i] = acc;
  }

  return { t0: a.t, periodMs, cum };
};


// === CHANNEL-PARAMETRIC NOISE PIPELINE ===
// Reads from each channel's own RAW via CHANNEL_SOURCE, independent noise cache.
// No cross-channel coupling: diffuse-noise gap factor dropped,
// seed offsets ensure each channel has independent noise realizations.

const _CHAN_NOISE_CACHE = new Map();
const _CHAN_NOISE_CACHE_MAX = 2000;
const _chanNoiseCacheGet = (k) => _CHAN_NOISE_CACHE.get(k);
const _chanNoiseCacheSet = (k, v) => {
  if (_CHAN_NOISE_CACHE.size >= _CHAN_NOISE_CACHE_MAX) {
    const firstKey = _CHAN_NOISE_CACHE.keys().next().value;
    _CHAN_NOISE_CACHE.delete(firstKey);
  }
  _CHAN_NOISE_CACHE.set(k, v);
};

// Per-channel seed offsets so each channel has independent noise realizations
// even with identical parameters and timestamps. EVERY non-pdp/ts channel that
// runs through generateChannelNoisyHour MUST have an entry here: a missing
// offset falls back to 0, which makes that channel share the base seed with any
// other offset-less channel - so their per-second noise becomes correlated
// (identical rng draw sequence, only rescaled by each channel's delta). The
// distinct offsets decorrelate sb_real / ftv_real.
const _CHAN_SEED_OFFSET = {
  sb_real:  0x53420002,
  ftv_real: 0x46545602,
  music:    0x4D555301,   // same offsets as Scenario
  slowly:   0x534C4F01,
};

// - CHANNEL NOISE WRAPPER -
// Builds the cfg for standalone channels. diffuseN returns a constant 0.6,
// which produces a 0.12 amplitude after the 0.2 scaling factor.
const generateChannelNoisyHour = (ch, hourIdx, periodSec, inflOverride) => {
  periodSec = 1;
  const src = CHANNEL_SOURCE[ch];
  if (!src || !src.raw) return null;
  const RAW_C = src.raw;
  const maxI = RAW_C.length - 1;
  if (hourIdx < 0 || hourIdx >= maxI) return null;
  const a = RAW_C[hourIdx], b = RAW_C[hourIdx + 1];
  if (a.opt == null || b.opt == null) return null;
  const durMs = b.t - a.t;
  const samples = Math.max(1, Math.floor(durMs / 1000));
  const v0 = a.opt, v1 = b.opt;
  const delta = Math.round(v1 - v0);
  const seedBase = (hourIdx * 0x1F1F1F1F) ^ (periodSec * 0x9E3779B1);
  const seed = (seedBase ^ (_CHAN_SEED_OFFSET[ch] || 0)) >>> 0;
  const affecting = inflOverride !== undefined ? inflOverride : [];
  return _generateNoisyHourCore({
    a, b, durMs, samples, v0, v1, delta,
    organicAt: (f) => getChannelOrganicAt(a.t + f * durMs, ch),
    organicWeightAt: (f) => getChannelOrganicAt(a.t + f * durMs, ch),
    rateAt:    (t) => _baselineRateAt(t, ch),
    affecting, rng: mulberry32(seed),
    diffuseN:  () => 0.6,
  });
};

const getChannelNoisyHour = (ch, hourIdx, periodSec) => {
  periodSec = 1;  // noise pipeline is periodSec-invariant
  const key = `${ch}_${hourIdx}_${periodSec}`;
  let v = _chanNoiseCacheGet(key);
  if (v) return v;
  v = generateChannelNoisyHour(ch, hourIdx, periodSec);
  if (v) _chanNoiseCacheSet(key, v);
  return v;
};

// Pointwise sample of a channel's noisy bridge, with per-channel audit
// cumulative folded in.
const channelNoisyValueAt = (ch, periodSec, t) => {
  periodSec = 1;  // noise pipeline is periodSec-invariant
  const src = CHANNEL_SOURCE[ch];
  if (!src || !src.raw || !src.raw.length) return null;
  const RAW_C = src.raw;
  const maxI = RAW_C.length - 1;
  if (t <= RAW_C[0].t) return RAW_C[0].v + getCumAudit(t, ch);
  if (t >= RAW_C[maxI].t) return RAW_C[maxI].v + getCumAudit(t, ch);
  // Linear scan for hour index since these channels' RAW timestamps are
  // hourly and uniform; tsToPos is calibrated to the main RAW.
  let hourIdx = -1;
  for (let i = 0; i < maxI; i++) {
    if (t >= RAW_C[i].t && t < RAW_C[i + 1].t) { hourIdx = i; break; }
  }
  if (hourIdx < 0) return null;
  const hr = getChannelNoisyHour(ch, hourIdx, periodSec);
  if (!hr) return null;
  const offsetMs = t - hr.t0;
  const i = Math.min(hr.cum.length - 1, Math.max(0, Math.floor(offsetMs / hr.periodMs) - 1));
  return hr.cum[i] + getCumAudit(t, ch);
};

const channelNoisyValueAtInterp = (ch, periodSec, t) => {
  periodSec = 1;
  const src = CHANNEL_SOURCE[ch];
  if (!src || !src.raw || !src.raw.length) return null;
  const RAW_C = src.raw;
  const maxI = RAW_C.length - 1;
  if (t <= RAW_C[0].t) return RAW_C[0].v + getCumAudit(t, ch);
  if (t >= RAW_C[maxI].t) return RAW_C[maxI].v + getCumAudit(t, ch);
  let hourIdx = -1;
  for (let i = 0; i < maxI; i++) {
    if (t >= RAW_C[i].t && t < RAW_C[i + 1].t) { hourIdx = i; break; }
  }
  if (hourIdx < 0) return null;
  const hr = getChannelNoisyHour(ch, hourIdx, periodSec);
  if (!hr) return null;
  const rawPos = (t - hr.t0) / hr.periodMs - 1;
  const iLo = Math.max(0, Math.floor(rawPos));
  const iHi = Math.min(hr.cum.length - 1, iLo + 1);
  const frac = Math.max(0, rawPos - iLo);
  return hr.cum[iLo] + (hr.cum[iHi] - hr.cum[iLo]) * frac + getCumAudit(t, ch);
};

// Build chart points across [tMin, tMax] for a channel.
// outKey names the field on each emitted point (e.g. "v" or the channel name).
const buildChannelNoisyWindow = (ch, outKey, periodSec, tMin, tMax) => {
  const src = CHANNEL_SOURCE[ch];
  if (!src || !src.raw) return [];
  const RAW_C = src.raw;
  const maxI = RAW_C.length - 1;
  // Find hour bounds via linear search (uniform hourly grid).
  let hStart = 0, hEnd = maxI - 1;
  for (let i = 0; i < maxI; i++) {
    if (RAW_C[i].t <= tMin && tMin < RAW_C[i + 1].t) { hStart = i; break; }
  }
  for (let i = maxI - 1; i >= 0; i--) {
    if (RAW_C[i].t <= tMax) { hEnd = Math.min(maxI - 1, i); break; }
  }
  const out = [];
  for (let h = hStart; h <= hEnd; h++) {
    const hr = getChannelNoisyHour(ch, h, periodSec);
    if (!hr) continue;
    // One point per periodSec, aligned to the hour's last sample for cross-hour continuity.
    const step = Math.max(1, Math.round(periodSec));
    for (let i = (hr.cum.length - 1) % step; i < hr.cum.length; i += step) {
      const t = hr.t0 + (i + 1) * hr.periodMs;
      if (t < tMin || t >= tMax) continue;
      const v = hr.cum[i] + getCumAudit(t, ch);
      out.push({ t, [outKey]: v });
    }
  }
  const vEnd = channelNoisyValueAt(ch, periodSec, tMax);
  if (vEnd != null) out.push({ t: tMax, [outKey]: vEnd });
  return out;
};

// Aligned sampler at multiples of stepMs in [tMin, tMax].
const sampleChannelNoisyAligned = (ch, periodSec, tMin, tMax, stepMs) => {
  const src = CHANNEL_SOURCE[ch];
  if (!src || !src.raw) return [];
  const RAW_C = src.raw;
  const maxI = RAW_C.length - 1;
  let hStart = 0, hEnd = maxI - 1;
  for (let i = 0; i < maxI; i++) {
    if (RAW_C[i].t <= tMin && tMin < RAW_C[i + 1].t) { hStart = i; break; }
  }
  for (let i = maxI - 1; i >= 0; i--) {
    if (RAW_C[i].t <= tMax) { hEnd = Math.min(maxI - 1, i); break; }
  }
  const out = [];
  let t = Math.ceil(tMin / stepMs) * stepMs;
  for (let h = hStart; h <= hEnd && t <= tMax; h++) {
    const hr = getChannelNoisyHour(ch, h, periodSec);
    if (!hr) continue;
    if (t < hr.t0) t = Math.ceil(hr.t0 / stepMs) * stepMs; // advance past pre-data gap
    const hrEnd = hr.t0 + hr.cum.length * hr.periodMs;
    while (t <= tMax && t < hrEnd && t >= hr.t0) {
      const i = Math.min(hr.cum.length - 1, Math.max(0, Math.floor((t - hr.t0) / hr.periodMs)));
      out.push({ t, v: hr.cum[i] + getCumAudit(t, ch) });
      t += stepMs;
    }
  }
  return out;
};



const FULL_EXPORT_HEADER_BYTES = 24;
const FULL_EXPORT_STEP_MS = 1000;
const FULL_EXPORT_RECORD_BYTES = 8;
const FULL_EXPORT_CHUNK_HOURS = 4;

const fullExportRecordCount = (raw) => {
  const startTs = raw[0].t;
  const endTs = raw[raw.length - 1].t;
  return Math.round((endTs - startTs) / FULL_EXPORT_STEP_MS) + 1;
};

const fullExportYield = () => new Promise(resolve => {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => resolve());
  else setTimeout(resolve, 0);
});

const writeFullExportHeader = (view, magic, startTs, n, chCount) => {
  for (let i = 0; i < 4; i++) view.setUint8(i, magic.charCodeAt(i));
  view.setBigInt64(4, BigInt(startTs), true);
  view.setInt32(12, FULL_EXPORT_STEP_MS, true);
  view.setInt32(16, n, true);
  view.setInt32(20, chCount, true);
};

const writeFullExportDownload = (filename, buffer) => {
  const url = URL.createObjectURL(new Blob([buffer], { type: "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
};

// Generic N-channel exporter. `channels` = array of { start(t), hour(h), audit(t) }.
// Record width = channels.length * 4 bytes (int32 LE each), chCount in header.
const buildFullExportBuffer = async ({ magic, raw, channels, onProgress, rangeStart, rangeEnd }) => {
  // Clamp the requested [rangeStart, rangeEnd] interval to this file's data
  // range. Defaults to the full range when not given.
  const dataStart = raw[0].t;
  const dataEnd = raw[raw.length - 1].t;
  const startTs = Math.max(dataStart, rangeStart != null ? rangeStart : dataStart);
  const endTs = Math.min(dataEnd, rangeEnd != null ? rangeEnd : dataEnd);
  if (endTs <= startTs) throw new Error(`Full export ${magic}: empty interval`);
  const nCh = channels.length;
  const recordBytes = nCh * 4;
  const n = Math.round((endTs - startTs) / FULL_EXPORT_STEP_MS) + 1;
  const buffer = new ArrayBuffer(FULL_EXPORT_HEADER_BYTES + n * recordBytes);
  const view = new DataView(buffer);
  let byteOffset = FULL_EXPORT_HEADER_BYTES;
  let written = 0;

  writeFullExportHeader(view, magic, startTs, n, nCh);

  const writeRecord = (vals) => {
    for (let k = 0; k < nCh; k++) view.setInt32(byteOffset + k * 4, Math.round(vals[k]), true);
    byteOffset += recordBytes;
    written++;
  };

  writeRecord(channels.map(c => c.start(startTs)));
  if (onProgress) onProgress(written, n);

  for (let h = 0; h < raw.length - 1; h++) {
    if (raw[h + 1].t <= startTs) continue;   // hour entirely before the interval
    if (raw[h].t >= endTs) break;            // reached the interval end
    const hrs = channels.map(c => c.hour(h));
    if (hrs.some(hr => !hr)) throw new Error(`Missing full export hour ${magic}#${h}`);
    let len = Infinity;
    for (const hr of hrs) len = Math.min(len, hr.cum.length);
    for (let i = 0; i < len; i++) {
      const t = hrs[0].t0 + (i + 1) * hrs[0].periodMs;
      if (t <= startTs || t > endTs) continue;
      writeRecord(channels.map((c, k) => hrs[k].cum[i] + c.audit(t)));
    }
    if ((h + 1) % FULL_EXPORT_CHUNK_HOURS === 0) {
      if (onProgress) onProgress(written, n);
      await fullExportYield();
    }
  }

  if (written !== n) throw new Error(`Full export ${magic} wrote ${written} records, expected ${n}`);
  if (onProgress) onProgress(written, n);
  return buffer;
};



// - ANIMATION COMPONENTS -
const OdometerColumn = ({ digit, frac }) => {
  const next = (digit + 1) % 10;
  const slotH = 1.15; // em - taller than viewport adds visual gap between digits during roll
  return (
    <span style={{ display:"inline-block", height:"1em", overflow:"hidden", width:"1ch", textAlign:"center", lineHeight:1, verticalAlign:"top", marginRight:"0.0105em" }}>
      <span style={{ display:"block", transform:`translateY(${-frac*slotH}em)`, willChange:"transform" }}>
        <span style={{ display:"block", height:`${slotH}em`, lineHeight:1 }}>{digit}</span>
        <span style={{ display:"block", height:`${slotH}em`, lineHeight:1 }}>{next}</span>
      </span>
    </span>
  );
};

// CSS default 'ease' = cubic-bezier(0.25, 0.1, 0.25, 1.0).
// Newton-Raphson inverts the X parametric to find the curve parameter u, then evaluates Y.
function cssEase(t) {
  const x1 = 0.25, y1 = 0.1, x2 = 0.25, y2 = 1.0;
  let u = t;
  for (let i = 0; i < 8; i++) {
    const xu = 3*(1-u)*(1-u)*u*x1 + 3*(1-u)*u*u*x2 + u*u*u - t;
    const dx = 3*((1-u)*(1-u)*x1 + 2*u*(1-u)*(x2-x1) + u*u*(1-x2));
    if (Math.abs(dx) < 1e-6) break;
    u = Math.max(0, Math.min(1, u - xu/dx));
  }
  return 3*(1-u)*(1-u)*u*y1 + 3*(1-u)*u*u*y2 + u*u*u;
}

// 2-slot rAF ribbon - identical architecture to FlareOdoColumn/FlareCasinoCounter.
// rAF computes frac (0->1) each frame; DOM refs mutate slot text + translateY.
// No setState during animation = no React reconciliation. willChange:transform keeps
// the ribbon on a GPU compositor layer so translateY changes bypass layout+paint.
const ODO_MIN_ROLL_MS = 17;   // one frame at 60 fps

// High speeds: many counter intervals pass per frame, so a frame is what a timelapse camera would
// catch - one random instant of one interval's roll, ending at `to`. Calls show(start value, eased
// progress) every frame until the value stops changing, then rests on `to`. A digit is caught
// mid-turn exactly as often as it is really turning. ms: how long the from -> to change took;
// rollSec: roll length at 1x; rollMs: at the current speed. Returns a cancel function.
const playOdoSnapshots = ({ from, to, ms, rollSec, rollMs, ease }, show) => {
  const share = Math.min(1, rollSec / _odoIntervalSec);   // part of each interval spent rolling
  const start = animNow();
  let raf;
  const frame = () => {
    const age = animNow() - start;
    if (_animPausedAt != null || age > 1000) { show(to, 1); return; }
    const intervals = Math.max(1, Math.max(ms, age) * share / rollMs);        // passed since the last change
    const step = Math.floor((to - from) / intervals + Math.random());         // fractional: right on average
    const phase = Math.random() / share;                                      // past 1: resting between two rolls
    show(to - step, phase < 1 ? ease(phase) : 1);
    raf = requestAnimationFrame(frame);
  };
  frame();
  return () => cancelAnimationFrame(raf);
};
const drawOdoSnapshot = (root, start, to, e) => {
  const a = Math.abs(start), b = Math.abs(to);
  const els = root.querySelectorAll('.odo-digit');
  els.forEach((el, i) => {
    const div = Math.pow(10, els.length - 1 - i);
    const from = Math.floor(a / div), rolled = from + (Math.floor(b / div) - from) * e;
    const digit = Math.floor(rolled) % 10, frac = rolled - Math.floor(rolled);
    el.children[0].textContent = String(digit);
    el.children[1].textContent = String((digit + 1) % 10);
    el.style.transform = `translateY(${-frac * 1.15}em)`;
  });
};

const OdometerDigit = ({ fromDigit, totalSteps, duration, animKey }) => {
  const innerRef = useRef(null);
  const slot0Ref = useRef(null);
  const slot1Ref = useRef(null);

  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    // High speeds: a roll too short to play. Rest on the new digit; CasinoCounter draws snapshots.
    const roll = totalSteps !== 0 && duration >= ODO_MIN_ROLL_MS;
    const shown = roll ? fromDigit : ((fromDigit + totalSteps) % 10 + 10) % 10;
    if (slot0Ref.current) slot0Ref.current.textContent = String(shown);
    if (slot1Ref.current) slot1Ref.current.textContent = String((shown + 1) % 10);
    el.style.transform = 'translateY(0)';
    if (!roll) return;

    const start = animNow();
    let raf;
    const tick = () => {
      const t = Math.min(1, (animNow() - start) / duration);
      const e = cssEase(t);
      const rolled = totalSteps * e;
      const step = Math.floor(rolled);
      const frac = rolled - step;
      const digit = ((fromDigit + step) % 10 + 10) % 10;
      if (slot0Ref.current) slot0Ref.current.textContent = String(digit);
      if (slot1Ref.current) slot1Ref.current.textContent = String((digit + 1) % 10);
      el.style.transform = `translateY(${-frac * 1.15}em)`;
      if (t < 1) { raf = requestAnimationFrame(tick); return; }
      const final = ((fromDigit + totalSteps) % 10 + 10) % 10;
      if (slot0Ref.current) slot0Ref.current.textContent = String(final);
      if (slot1Ref.current) slot1Ref.current.textContent = String((final + 1) % 10);
      el.style.transform = 'translateY(0)';
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [animKey]);

  return (
    <span style={{ display:"inline-block", height:"1em", overflow:"hidden", width:"1ch", textAlign:"center", lineHeight:1, verticalAlign:"top", marginRight:"0.0105em" }}>
      <span ref={innerRef} className="odo-digit" style={{ display:"block", WebkitBackfaceVisibility:"hidden", backfaceVisibility:"hidden", willChange:"transform" }}>
        <span ref={slot0Ref} style={{ display:"block", height:"1.15em", lineHeight:1 }}>{fromDigit}</span>
        <span ref={slot1Ref} style={{ display:"block", height:"1.15em", lineHeight:1 }}>{(fromDigit + 1) % 10}</span>
      </span>
    </span>
  );
};

// Shared casino-counter layout. The root is an inline-block with line-height 1, so its
// top-aligned 1em digit boxes sit on the surrounding text's baseline whatever the host's
// line-height is (a plain inline root rode up in normal-line-height text).
const CASINO_ROOT_STYLE = { display:"inline-block", verticalAlign:"baseline", fontVariantNumeric:"tabular-nums", whiteSpace:"nowrap", lineHeight:1, letterSpacing:0 };
const CASINO_SIGN_STYLE = { display:"inline-block", height:"1em", lineHeight:1, verticalAlign:"top" };
const CASINO_SEP_STYLE = { display:"inline-block", verticalAlign:"top", lineHeight:1, marginRight:"0.0105em" };
const CASINO_DIGIT_STYLE = { display:"inline-block", height:"1em", width:"1ch", textAlign:"center", lineHeight:1, verticalAlign:"top", marginRight:"0.0105em" };

// Static (non-rolling) value in the exact casino-counter layout, so a counter looks the
// same whether or not it is animating. Same props as CasinoCounter's value/signed/decimals.
const CasinoStatic = ({ value, signed, decimals = 0, empty = "—" }) => {
  if (value == null) return <span>{empty}</span>;
  const num = Math.round(value);
  const prefix = signed ? (num >= 0 ? "+" : "-") : "";
  const abs = Math.abs(num);
  const formatted = decimals ? (abs / Math.pow(10, decimals)).toFixed(decimals) : abs.toLocaleString();
  return (
    <span className="casino" style={CASINO_ROOT_STYLE}>
      {prefix && <span style={CASINO_SIGN_STYLE}>{prefix}</span>}
      {formatted.split("").map((ch, i) => (ch === "," || ch === ".")
        ? <span key={"c"+i} style={CASINO_SEP_STYLE}>{ch}</span>
        : <span key={"d"+i} style={CASINO_DIGIT_STYLE}>{ch}</span>)}
    </span>
  );
};

// LAYOUT: Shared counter - see LAYOUTS.md
// decimals: value is an integer scaled by 10^decimals (1234 with decimals=2 shows "12.34").
const CasinoCounter =({ value, signed, duration = 3400, seekToken = 0, decimals = 0 }) => {
  const num = value == null ? null : Math.round(value);
  const prevRef = useRef(num || 0);
  const lastSeekRef = useRef(seekToken);
  const animKeyRef = useRef(0);
  const [display, setDisplay] = useState({ from: num || 0, to: num || 0, key: 0, ms: 0 });
  const rootRef = useRef(null), changedAtRef = useRef(animNow());

  useEffect(() => {
    if (num == null) return;
    const seekHappened = lastSeekRef.current !== seekToken;
    lastSeekRef.current = seekToken;
    const from = Math.round(prevRef.current), to = num;
    prevRef.current = to;
    if (from === to && !seekHappened) return;
    const now = animNow(), ms = now - changedAtRef.current;   // ms: how long this change took
    changedAtRef.current = now;
    setDisplay({ from: seekHappened ? to : from, to, key: ++animKeyRef.current, ms });
  }, [num, seekToken]);

  // High speeds: a new random instant every frame until the value stops changing.
  useLayoutEffect(() => {
    const root = rootRef.current, { from, to, ms } = display;
    if (!root || from === to || duration >= ODO_MIN_ROLL_MS) return;
    return playOdoSnapshots({ from, to, ms, rollSec: RT_ROLL_MAX_SEC, rollMs: duration, ease: cssEase },
      (start, e) => drawOdoSnapshot(root, start, to, e));
  }, [display.key]);

  if (num == null) return <span>{"-"}</span>;

  const { from, to, key } = display;
  const prefix = signed ? (to >= 0 ? "+" : "-") : "";
  const absFrom = Math.abs(from), absTo = Math.abs(to);
  const formatted = decimals ? (absTo / Math.pow(10, decimals)).toFixed(decimals) : Math.round(absTo).toLocaleString();
  const digitsOnly = formatted.replace(/[,.]/g, "");
  const numDigits = digitsOnly.length;
  let dIdx = 0;

  return (
    <span ref={rootRef} className="casino" style={CASINO_ROOT_STYLE}>
      {prefix && <span style={CASINO_SIGN_STYLE}>{prefix}</span>}
      {formatted.split("").map((ch, i) => {
        if (ch === ","|| ch === ".") return <span key={"c"+i} style={CASINO_SEP_STYLE}>{ch}</span>;
        const power = numDigits - 1 - dIdx; dIdx++;
        const div = Math.pow(10, power);
        const fromDigit = Math.floor(absFrom / div) % 10;
        const totalSteps = Math.floor(absTo / div) - Math.floor(absFrom / div);
        return (
          <OdometerDigit key={"p"+power} fromDigit={fromDigit} totalSteps={totalSteps} duration={duration} animKey={key} />
        );
      })}
    </span>
  );
};

// - FLARE BACKGROUND (LOW-POLY TRIANGULATED) -
// Stock-graphic "shattered glass" / faceted background used by the Flare
// theme. Pattern: jittered square grid -> each cell split into two triangles
// along a random diagonal -> each vertex gets a seeded random value; triangle
// shade = mean of its three vertex values. Vertex-averaging produces smooth
// clumping (adjacent triangles share vertices, so their shades correlate)
// without needing 2D noise.
//
// Palette is neutral gray with a faint cool tint, range 210-252 per channel,
// matching the reference screenshot. The base <rect> fill guarantees no gaps
// if any triangle's fill fails to render.
//
// preserveAspectRatio="xMidYMid slice" keeps the pattern's aspect ratio and
// uniformly scales/crops it to cover tall (charts-on) layouts.
// LAYOUT: Flare - see LAYOUTS.md

// Build the low-poly triangle geometry for a seed. Shared by the rendered
// component and the PNG exporter so an exported image matches the screen exactly.
function _flareGeometry(seed) {
  let s = seed >>> 0;
  const rng = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const W = 1200, H = 800;
  const COLS = 16, ROWS = 11;
  const cellW = W / COLS, cellH = H / ROWS;
  const NV = (COLS + 1) * (ROWS + 1);
  const vx = new Float64Array(NV);
  const vy = new Float64Array(NV);
  const vv = new Float64Array(NV);
  for (let r = 0; r <= ROWS; r++) {
    for (let c = 0; c <= COLS; c++) {
      const idx = r * (COLS + 1) + c;
      const isEdge = c === 0 || c === COLS || r === 0 || r === ROWS;
      const jx = isEdge ? 0 : (rng() - 0.5) * cellW * 0.7;
      const jy = isEdge ? 0 : (rng() - 0.5) * cellH * 0.7;
      vx[idx] = c * cellW + jx;
      vy[idx] = r * cellH + jy;
      vv[idx] = rng();
    }
  }
  const triangles = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const tl = r * (COLS + 1) + c;
      const tr = tl + 1;
      const bl = (r + 1) * (COLS + 1) + c;
      const br = bl + 1;
      if (rng() < 0.5) { triangles.push([tl, tr, bl], [tr, br, bl]); }
      else             { triangles.push([tl, tr, br], [tl, br, bl]); }
    }
  }
  return { triangles, vx, vy, vv, W, H };
}

// Flare palette. Dark mode: low-gray range (22..70 per channel) with the same
// cool tint direction; light mode: 210..252. Shared by render and exporter.
function _flarePalette(dark) {
  return {
    baseFill: dark ? "#1a1d23" : "#eef0f2",
    gBase: dark ? 22 : 210,
    gSpan: dark ? 48 : 42,
  };
}

// Serialize the Flare background to a standalone SVG string (no external refs,
// so it rasterizes without tainting a canvas).
function _flareSvgMarkup(seed, dark) {
  const { triangles, vx, vy, vv, W, H } = _flareGeometry(seed);
  const { baseFill, gBase, gSpan } = _flarePalette(dark);
  let polys = "";
  for (let i = 0; i < triangles.length; i++) {
    const [a, b, c] = triangles[i];
    const v = (vv[a] + vv[b] + vv[c]) / 3;
    const g = Math.round(gBase + v * gSpan);
    const r1 = g, g1 = Math.min(255, g + 1), b1 = Math.min(255, g + 3);
    polys += `<polygon points="${vx[a].toFixed(2)},${vy[a].toFixed(2)} ${vx[b].toFixed(2)},${vy[b].toFixed(2)} ${vx[c].toFixed(2)},${vy[c].toFixed(2)}" fill="rgb(${r1},${g1},${b1})"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><rect x="0" y="0" width="${W}" height="${H}" fill="${baseFill}"/>${polys}</svg>`;
}


const FlareBackground = React.memo(({ seed = 0x1337CAFE, dark = false }) => {
  const { triangles, vx, vy, vv, W, H } = useMemo(() => _flareGeometry(seed), [seed]);

  const { baseFill, gBase, gSpan } = _flarePalette(dark);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice"
         style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', zIndex: 0, pointerEvents: 'none' }}>
      <rect x={0} y={0} width={W} height={H} fill={baseFill} />
      {triangles.map((tri, i) => {
        const [a, b, c] = tri;
        const v = (vv[a] + vv[b] + vv[c]) / 3;
        const g = Math.round(gBase + v * gSpan);
        const r1 = g, g1 = Math.min(255, g + 1), b1 = Math.min(255, g + 3);
        return (
          <polygon key={i}
            points={`${vx[a].toFixed(2)},${vy[a].toFixed(2)} ${vx[b].toFixed(2)},${vy[b].toFixed(2)} ${vx[c].toFixed(2)},${vy[c].toFixed(2)}`}
            fill={`rgb(${r1},${g1},${b1})`} />
        );
      })}
    </svg>
  );
});

// - FLARE ODOMETER (CSS-transition-driven) -
// A different animation architecture from CasinoCounter's rAF+setState loop.
// Mirrors the approach used by HubSpot's Odometer.js: each digit column
// contains a ribbon of digits spanning the full roll [fromDigit -> toDigit],
// and the browser interpolates `transform: translateY` between two values
// via a CSS transition. The compositor handles the interpolation on the GPU.
//
// This avoids the two pathologies of the rAF approach:
//   • Asymptotic tail: a power-N ease-out computed per frame never reaches
//     exactly 1, so the last ~0.01 of progress crawls for hundreds of ms.
//     A CSS transition is duration-bounded - the browser commits to the
//     final style at the exact duration mark, no matter the curve shape.
//   • Sub-pixel snap on completion: the compositor-rounded transform at
//     animation end sits on the same pixel grid as the static (frac=0) rest
//     state, so there is no one-pixel jump when the animation releases.
//
// Rendering metrics (1ch width, 1.15em slot height, tabular-nums, 0.0105em
// right margin) are byte-identical to OdometerColumn so the counter lines
// up exactly with the plain-string fallback used outside RT modes.
//
// Interruption semantics: if a new value arrives while an animation is still
// in progress, the visible column re-keys and remounts at its new fromDigit
// (the previous target) heading to the new toDigit. For a steady ~1s update
// cadence this is a no-op because the animation finishes before the next
// value; for rapid (FRT) updates the ribbon restarts more often, but motion
// at that tempo is blurred visually anyway.
const FLARE_DURATION_MS = 500;
const FLARE_SLOT_H = 1.15;

// Fixed 2-slot digit column driven by a frac value [0,1).
// Identical approach to OdometerColumn but supports compact (block) layout.
// O(1) DOM nodes per digit regardless of how large the value jump is.
const FlareOdoColumn = ({ digit, frac, compact = false }) => {
  const next = (digit + 1) % 10;
  return (
    <span style={compact
      ? { display:"block", height:"1em", overflow:"hidden", lineHeight:1 }
      : { display:"inline-block", height:"1em", overflow:"hidden", width:"1ch", textAlign:"center", lineHeight:1, verticalAlign:"top", marginRight:"0.0105em" }
    }>
      <span style={{ display:"block", transform:`translateY(${-frac * FLARE_SLOT_H}em)`, willChange:"transform" }}>
        <span style={{ display:"block", height:`${FLARE_SLOT_H}em`, lineHeight:1 }}>{digit}</span>
        <span style={{ display:"block", height:`${FLARE_SLOT_H}em`, lineHeight:1 }}>{next}</span>
      </span>
    </span>
  );
};

// LAYOUT: Flare counter - see LAYOUTS.md
const FlareCasinoCounter = ({ value, signed, seekToken = 0, mult = 1, compact = false, scale = 1 }) => {
  const num = value == null ? null : Math.round(value);
  const dispRef = useRef(num || 0);
  const rafRef = useRef(null);
  const lastSeekRef = useRef(seekToken);
  const [state, setState] = useState({ val: num || 0, from: num || 0, to: num || 0 });
  const changedAtRef = useRef(animNow());
  const effectiveMult = mult > 0 ? mult : 1;
  const rollMs = FLARE_DURATION_MS / effectiveMult;

  useEffect(() => {
    if (num == null) return;
    const seekHappened = lastSeekRef.current !== seekToken;
    lastSeekRef.current = seekToken;
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (seekHappened) {
      dispRef.current = num;
      setState({ val: num, from: num, to: num });
      return;
    }
    const from = Math.round(dispRef.current), to = num;
    if (from === to) { setState({ val: to, from: to, to }); return; }
    dispRef.current = to;
    const startTime = animNow(), ms = startTime - changedAtRef.current;
    changedAtRef.current = startTime;
    if (rollMs < ODO_MIN_ROLL_MS) {
      return playOdoSnapshots({ from, to, ms, rollSec: FLARE_DURATION_MS / 1000, rollMs, ease: _easeOutCubic },
        (start, e) => setState({ val: start + (to - start) * e, from: start, to }));
    }
    const tick = () => {
      const t = Math.min(1, (animNow() - startTime) / rollMs);
      const e = 1 - Math.pow(1 - t, 3);
      const v = from + (to - from) * e;
      dispRef.current = v;
      if (t < 1) { setState({ val: v, from, to }); rafRef.current = requestAnimationFrame(tick); }
      else { dispRef.current = to; setState({ val: to, from: to, to }); }
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [num, seekToken, rollMs]);

  if (num == null) return <span>{"-"}</span>;

  const { from: animFrom, to: animTo, val: animVal } = state;
  const absFrom = Math.abs(animFrom);
  const absTo   = Math.abs(animTo);
  const totalDelta = Math.round(absTo - absFrom);
  const progress = totalDelta !== 0 ? Math.max(0, Math.min(1, (Math.abs(animVal) - absFrom) / totalDelta)) : 0;

  const prefix = signed ? (num >= 0 ? "+" : "-") : "";
  const formatted = Math.round(Math.abs(animTo)).toLocaleString();
  const digitsOnly = formatted.replace(/,/g, "");
  const numDigits = digitsOnly.length;

  const colFrac = (div) => {
    const fromDigit = Math.floor(absFrom / div) % 10;
    const steps = Math.floor(absTo / div) - Math.floor(absFrom / div);
    if (steps === 0) return { digit: fromDigit, frac: 0 };
    const rolled = fromDigit + steps * progress;
    return { digit: ((Math.floor(rolled) % 10) + 10) % 10, frac: rolled - Math.floor(rolled) };
  };

  if (compact) {
    const cols = [];
    if (prefix) cols.push("auto");
    formatted.split("").forEach(() => cols.push("auto"));
    let dIdx = 0;
    return (
      <span style={{
        display: "inline-grid",
        gridTemplateColumns: cols.join(" "),
        alignItems: "start",
        whiteSpace: "nowrap",
        fontVariantNumeric: "tabular-nums",
        lineHeight: 1,
        letterSpacing: 0,
        verticalAlign: "baseline",
        textAlign: "left",
      }}>
        {prefix && <span style={{ height:"1em", overflow:"hidden", lineHeight:1 }}>{prefix}</span>}
        {formatted.split("").map((ch, i) => {
          if (ch === ",") return <span key={"c"+i} style={{ height:"1em", overflow:"hidden", lineHeight:1 }}>,</span>;
          const power = numDigits - 1 - dIdx; dIdx++;
          const { digit, frac } = colFrac(Math.pow(10, power));
          return <FlareOdoColumn key={"p"+power} digit={digit} frac={frac} compact />;
        })}
      </span>
    );
  }

  let dIdx = 0;
  return (
    <span style={CASINO_ROOT_STYLE}>
      {prefix && <span style={CASINO_SIGN_STYLE}>{prefix}</span>}
      {formatted.split("").map((ch, i) => {
        if (ch === ",") return <span key={"c"+i} style={CASINO_SEP_STYLE}>,</span>;
        const power = numDigits - 1 - dIdx; dIdx++;
        const { digit, frac } = colFrac(Math.pow(10, power));
        return <FlareOdoColumn key={"p"+power} digit={digit} frac={frac} />;
      })}
    </span>
  );
};


// - FLARE NEWS TICKER -
// Horizontal scrolling marquee that sits in the 32px strip directly
// above the black bottom rule of the Flare view. The text source is
// day-dependent: `getFlareTickerMessage` receives the current stream
// clock (ms) and returns the string for that date. Rotation happens
// at scroll-pass boundaries - the DOM text is swapped only when the
// old message has fully scrolled off the left edge, so viewers never
// see a message change mid-scroll; instead, the *next* marquee pass
// simply carries the new content.
//
// Implementation notes:
//   • Scrolling uses a single CSS keyframe (translateX 0 -> -100%)
//     applied to an inline-block span whose `padding-left: 100%`
//     places its content flush against the right edge of the viewport
//     at the start of each pass. Duration is fixed, so the effective
//     pixel speed drifts slightly with message length; for messages
//     of comparable length this is imperceptible.
//   • `onAnimationIteration` fires at every 0%->100%->0% wraparound,
//     at which point we bump `passVersion`. The `useMemo` that reads
//     the current message depends on both `clockTime` and `passVersion`,
//     so the message is only recomputed at the iteration boundary
//     (React's DOM update lands between passes, matching the CSS
//     animation's restart).
//   • Keyframes are injected once into <head> on first mount; subsequent
//     mounts reuse the same named rule by id.
// Events that only appear once their date has passed. `startAt` is the
// timestamp (UTC ms) at which the text starts showing up in the ticker.
// "AFTER Apr 1" is interpreted as "from the start of Apr 2 onward" so
// the Apr 1 crossover is announced retrospectively once that day is
// behind us.
const getFlareTickerMessage = () =>
  'This stream is powered by FlareTV and Youtube Realtime by Akshat Mittal' +
  ' - Like other streams, rules do exist here. Send !rules in chat to read them!' +
  ' - BECOME A MEMBER TO GET ALL YOUR MESSAGES HIGHLIGHTED IN CHAT! CLICK THE JOIN BUTTON NEXT TO THE SUBSCRIBE BUTTON TO JOIN!';

// ─ FLARE NEWS FEED ─────────────────────────────────────────────────────────
// Data lives in src/flareNewsData.js — edit that file to add entries.

const _fmtNameList = arr =>
  arr.length === 1 ? arr[0] :
  arr.slice(0, -1).join(", ") + " and " + arr[arr.length - 1];

// News and promotions at clockTime, shared by the Flare and SocialBlade feeds. Pass
// predictions (flareExpectedPass) are Flare only.
const getNewsParts = (clockTime, expectedPass) => {
  const DEFAULT_WINDOW_MS = 336 * 3600000; // 2 weeks
  const TWO_DAYS = 2 * 86400000;

  const past = FLARE_NEWS_ENTRIES.filter(e => e.ms <= clockTime);
  const news = past.filter(e => {
    if (e.flareExpectedPass && !expectedPass) return false;
    const win = e.windowHours != null ? e.windowHours * 3600000 : DEFAULT_WINDOW_MS;
    return clockTime - e.ms <= win;
  });

  const showPromos = clockTime >= PROMO_DISPLAY_START_MS;
  const recentPromos = showPromos
    ? FLARE_PROMOTIONS.filter(e => e.ms <= clockTime && clockTime - e.ms <= TWO_DAYS)
    : [];
  const pdpBy = [...new Set(recentPromos.filter(e => e.channel === 'pdp').map(e => e.by))];
  const tsBy  = [...new Set(recentPromos.filter(e => e.channel === 'ts').map(e => e.by))];

  return [
    ...news.map(e => e.label ? e.label + " - " + e.text : e.text),
    ...(showPromos ? [
      ...(pdpBy.length > 0 ? ["PewDiePie was recently promoted by " + _fmtNameList(pdpBy)] : []),
      ...(tsBy.length > 0 ? ["T-Series was recently promoted by " + _fmtNameList(tsBy)] : []),
    ] : []),
  ];
};

const getFlareNewsMessage = (clockTime) => {
  const parts = [
    "This is a replica of FlareTV's PewDiePie vs T-Series Live Sub Count stream, using subscriber data taken from livestreams of the battle at the time, every second.",
    "This stream is powered by FlareTV and Youtube Realtime by Akshat Mittal",
    ...getNewsParts(clockTime, true),
  ];
  const msg = parts.join(" - ");
  return clockTime < Date.UTC(2019, 2, 12, 0, 0, 0) ? msg.toUpperCase() : msg;
};

// SocialBlade feed: the credits, which always show (long enough alone to fill the bar), then the news.
const getSBNewsMessage = (clockTime) => [
  "This is a recreation of SocialBlade's PewDiePie vs. T-Series livestream from 2018-2019, made possible by TRAINALYTICS, BoL123, and TylerXD. Please show them your support.",
  ...getNewsParts(clockTime, false),
].join(" - ");
// Strip below the three time zones, as wide as they are (ends at the SB logo).
const SB_TICKER = {
  box: { left:0, right:"auto", width:475, top:703, height:17, zIndex:10 },
  text: { fontFamily:"Arial, sans-serif", fontWeight:400, fontSize:13 },
  stretch: 1,
  speed: 18,   // px/s at 1x (Flare: 52)
};

// LAYOUT: Flare - see LAYOUTS.md
const FlareNewsTicker = React.memo(({ clockTime, textColor, robotoFont, mult = 1, playing = true, newsFeed = true, nudge = null, sb = null }) => {
  // Natural (unscaled) width of a single message copy. Measured once
  // after mount and again whenever the message string changes.
  const [textW, setTextW] = useState(0);
  const innerRef = useRef(null);
  const stripRef = useRef(null);
  const offRef = useRef(0);     // visual px scrolled, wrapped to one stretched copy
  const multRef = useRef(1);
  multRef.current = mult > 0 ? mult : 1;

  const message = sb ? getSBNewsMessage(clockTime) : newsFeed ? getFlareNewsMessage(clockTime) : getFlareTickerMessage();

  useLayoutEffect(() => {
    if (!innerRef.current) return;
    const w = innerRef.current.offsetWidth;
    if (w > 0 && w !== textW) setTextW(w);
  }, [message, textW]);

  // 12% horizontal glyph stretch - height unchanged.
  const STRETCH_X = sb ? sb.stretch : 1.12;
  // Scroll speed in visual px/s at 1x; scaled by the playback multiplier.
  const SPEED_PX_S = sb ? sb.speed : 52;
  // Copy #2 starts one stretched copy to the right, so wrapping the offset at
  // loopW lands it exactly where copy #1 was - seamless.
  const loopW = textW * STRETCH_X;

  // Position is integrated per frame (offset += speed * dt) rather than a CSS
  // animation, so changing the speed only changes the rate - no jump.
  const apply = () => {
    const el = stripRef.current;
    if (!el || loopW <= 0) return;
    offRef.current = ((offRef.current % loopW) + loopW) % loopW;
    el.style.transform = `translateX(${-offRef.current}px) scaleX(${STRETCH_X})`;
  };
  useLayoutEffect(apply);
  useEffect(() => {
    if (!playing || loopW <= 0) return;
    let raf, last = performance.now();
    const tick = (now) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      offRef.current += SPEED_PX_S * multRef.current * dt;
      apply();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, loopW]);

  // Arrow-key seeks jump 5 s of playback; move the text the distance it would scroll in that time.
  const nudgeSeen = useRef(nudge ? nudge.n : 0);
  useEffect(() => {
    if (!nudge || nudge.n === nudgeSeen.current) return;
    nudgeSeen.current = nudge.n;
    offRef.current += nudge.dir * 5 * SPEED_PX_S * multRef.current;
    apply();
  }, [nudge]);

  return (
    <div style={{
      position: "absolute",
      left: 0, right: 0,
      top: 554,           // centered in the 36-px gap (cards end y=552, rule at y=588)
      height: 32,
      overflow: "hidden",
      display: "flex",
      alignItems: "center",
      zIndex: 2,
      pointerEvents: "none",
      // Hide until we've measured, so the static unstretched text
      // never flashes before the animation starts.
      visibility: textW > 0 && message ? "visible" : "hidden",
      ...sb?.box,
    }}>
      <div
        ref={stripRef}
        style={{
          display: "inline-block",
          whiteSpace: "nowrap",
          willChange: "transform",
          transformOrigin: "left center",
          // transform is written imperatively by apply(); keep it out of this style object.
          fontFamily: "'Roboto Black'," + robotoFont,
          fontWeight: 900,      // Roboto Black
          fontSize: "13pt",
          color: textColor,
          lineHeight: 1,
          ...sb?.text,
        }}
      >
        <span ref={innerRef} style={{ display: "inline-block" }}>
          {message + "\u00A0-\u00A0"}
        </span>
        <span style={{ display: "inline-block" }} aria-hidden="true">
          {message + "\u00A0-\u00A0"}
        </span>
      </div>
    </div>
  );
});


// - FLARE VIEW -
// Standalone top-level view modeled after the FlareTV stream layout:
//   ┌-┐
//   │      PEWDIEPIE VS T-SERIES               │  title bar (white)
//   │         WHO WILL PREVAIL?                │
//   ├-┬-┤
//   │                     │                    │
//   │   PDP scorecard     │   TS scorecard     │  two white cards
//   │   (banner/profile/  │   (same)           │
//   │    votes/name/      │                    │
//   │    counter)         │                    │
//   │                     │                    │
//   ├-┴-┤
//   │  YYYY-MM-DD: ticker message ...            │  ticker (black)
//   ├-┬-┬-┤
//   │ Discord  │   Gap counter   │  FlareTV    │  footer (3 cols)
//   │ block    │   (already      │  subscribe  │
//   │          │    styled)      │  block      │
//   └-┴-┴-┘
// Canvas is 1280x720 like the live view and scales via the outer transform.
// Palette follows `dark` prop (defaults light). All counters use
// FlareCasinoCounter so the odometer animation matches the Flare aesthetic.
// LAYOUT: Flare entry point - see LAYOUTS.md
const FlareView = React.memo(({
  displayPt, displayTt, currentGap,
  pdpLeading, clockTime, seekToken, tickerNudge,
  displayFTV,
  displayMusic = null,
  displaySlowly = null,
  isRTMode = false,
  rtPeriodSec = 2,
  dark = false,
  extraInfo = false,
  subsPerMinTable = null,
  leadMs = null,
  mult = 1,
  playing = true,
  scale = 1,
  rareBannerUpd = false,
  newsFeed = true,
}) => {
  // Local copy of the dashboard's fmtLeadDuration - same shape, same
  // rounding, so the Flare "Time ahead:" readout reads identically to the
  // dashboard's CHANNEL AHEAD duration at the same instant.
  const fmtLeadDuration = (ms) => {
    if (ms == null || ms < 0) return "\u2014";
    const s = Math.floor(ms / 1000) % 60;
    const m = Math.floor(ms / 60000) % 60;
    const h = Math.floor(ms / 3600000) % 24;
    const d = Math.floor(ms / 86400000);
    if (d > 0) return `${d}d ${String(h).padStart(2,"0")}h ${String(m).padStart(2,"0")}m ${String(s).padStart(2,"0")}s`;
    if (h > 0) return `${String(h).padStart(2,"0")}h ${String(m).padStart(2,"0")}m ${String(s).padStart(2,"0")}s`;
    return `${String(m).padStart(2,"0")}m ${String(s).padStart(2,"0")}s`;
  };
  // Palette. Light mode matches the reference (white cards over a pale
  // #ECF2F8 mid-band, triangulated pattern on top/bottom bands). Dark mode
  // inverts only the band/card surfaces.
  const middleBg  = dark ? "#22252c" : "#ECF2F8";
  const cardBg    = dark ? "#2a2d35" : "#ffffff";
  const textColor = dark ? "#d8dce3" : "#4A5963";
  // Ticker text is intentionally a darker, more neutral grey than the channel
  // textColor - decouples the news crawl from the channel labels so it reads
  // as secondary chrome rather than sharing emphasis with the sub counts.
  const tickerColor = dark ? "#d0d0d0" : "#2a2d31";
  const titleColor = dark ? "#e8ecf0" : "#1a1d23";
  const dimColor  = dark ? "#8b9098" : "#6c757d";
  const barColor  = "#000000";
  const bannerBg  = dark ? "#0a0b0e" : "#000000";
  const cboColor  = dark ? "#ffffff" : "#000000";
  const borderColor = dark ? "#3a3e48" : "#D8E1E6";

  // FlareTV subscribe count. Reads displayFTV from the parent (real-data
  // channel pipeline). Falls back to a static placeholder if null.
  const flareTvCount = displayFTV != null ? displayFTV : 1_800_382;

  // Gated odometer: FlareCasinoCounter only in RT modes; otherwise render the
  // same per-character DOM it emits (same wrapper styles, same 1ch digit
  // columns with the same 0.0105em right margin, same inline-block commas)
  // minus the rolling animation. This keeps total width and digit alignment
  // byte-identical between RT and non-RT modes, so there's no horizontal
  // shift when the mode changes or playback pauses.
  // LAYOUT: Flare counter helper - see LAYOUTS.md
  const renderFlareCount = (value) => {
    if (!isRTMode) return <CasinoStatic value={value}/>;
    return <FlareCasinoCounter value={value} seekToken={seekToken} mult={mult}/>;
  };

  // Font stacks. Compose Black Oblique is a display font installed locally
  // in the reference setup; web fallbacks approximate the bold-italic heavy
  // sans-serif look.
  const cboFont    = "'Compose Black Obl','Compose Black Oblique','Twemoji Country Flags','Arial Black','Franklin Gothic Heavy','Impact',sans-serif";
  // Non-italic counterpart: same weight family but without the Oblique variant.
  // Used wherever the design calls for upright Compose Black (e.g. the Twitter
  // update-banner's second line). The 'Compose Black Obl' family is an
  // intrinsically-oblique font file, so `fontStyle: normal` cannot un-italicise
  // it - a separate family-name lookup is required.
  const cbFont     = "'Compose Black','Twemoji Country Flags','Arial Black','Franklin Gothic Heavy','Impact',sans-serif";
  const robotoFont = "'Roboto','Twemoji Country Flags','Helvetica Neue',Arial,sans-serif";

  // - One channel card. Card box is 611x394 at positions per spec:
  //    PDP: top-left (15,158);  TS: top-left (654,158). 3px rounded.
  // Internal positions (all relative to the card's top-left):
  //   Banner:        y 0-100, full card width, black
  //   Profile pic:   horizontally centered (124x124 circle, 40px down from top)
  //   Crown/cup:     20x20, center-y = 200, 32px from card's INNER edge
  //                  (right edge for PDP / left edge for TS)
  //   Channel name:  26pt, top y=200, centered
  //   Sub count:     80pt, top y=285, centered (light-weight Roboto)
  //   "Subscribers": 11.5px, top y=360, centered
  // LAYOUT: Flare card - see LAYOUTS.md
  const renderScoreCard = ({ icon, name, counter, leading, isRight, banner, votes, votePct, votePctRaw, rates, extraInfo: cardExtra, slowlyCount = null }) => (
    <div style={{
      position: "absolute",
      top: 158,
      left: isRight ? 654 : 15,
      width: 611, height: 394,
      background: cardBg,
      borderRadius: 3,
      boxShadow: "0 1px 3px rgba(0,0,0,0.08)",
      overflow: "hidden",
      zIndex: 2,
    }}>
      {/* Banner image - object-fit cover so the YouTube-wide art crops to
          fill the 611x100 area while keeping center focus. */}
      <img src={banner} alt="" style={{
        position: "absolute", top: 0, left: 0, width: 611, height: 100,
        objectFit: "cover",
        zIndex: 0,
      }}/>

      {/* SLOWLY SLOWLY live view-count overlay - only emitted when the
          parent passes a non-null slowlyCount (gated externally by the
          Apr 19 00:00 UTC release timestamp + the SLOWLY data window).
          162x100 bounding rect anchored to the top-left of the card,
          which sits flush with the top-left of the banner image. Both
          texts horizontally centered within the 162-wide rect via
          textAlign + full-width inner blocks; counter top:32, subtitle
          top:72 (per spec). Black text - readability over the (mostly
          dark) banner is the caller's concern; we just render to spec.
          pointerEvents:none so the overlay never intercepts clicks
          targeted at the underlying card chrome. */}
      {slowlyCount != null && (
        <div style={{
          position: "absolute",
          top: 0, left: 0,
          width: 162, height: 100,
          zIndex: 3,
          pointerEvents: "none",
        }}>
          <div style={{
            position: "absolute",
            top: 32, left: 0, width: "100%",
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            fontFamily: robotoFont,
            fontSize: "20pt",
            fontWeight: 500,
            color: "#000",
            lineHeight: 1,
          }}>
            {/* SocialBlade-pattern odometer (the module-scope <CasinoCounter>,
                NOT <FlareCasinoCounter>) - same animation architecture as the
                main SB sub-count cards. Duration tracks playback rate via
                rtRollDuration(rtPeriodSec, mult), so a 100x run animates 100x
                faster, mirroring renderCounter at line ~10014. Outside RT
                modes the value is static, so a plain comma-formatted string
                avoids spinning up the rAF loop for nothing. */}
            {isRTMode
              ? <CasinoCounter value={slowlyCount} duration={rtRollAnimDuration(rtPeriodSec, mult)} seekToken={seekToken}/>
              : <CasinoStatic value={slowlyCount}/>}
          </div>
          <div style={{
            position: "absolute",
            top: 72, left: 0, width: "100%",
            textAlign: "center",
            fontFamily: robotoFont,
            fontSize: "7.5pt",
            color: "#000",
            lineHeight: 1,
            transform: "scaleY(0.9)",
            transformOrigin: "top center",
          }}>
            SLOWLY SLOWLY live view count
          </div>
        </div>
      )}

      {/* Profile pic - 124x124 circle, horizontally centered in the 611px card
          (left = (611-124)/2 = 243.5 -> expressed as calc(50% - 62px) so the
          pic's own center lands on the card's center). 40px down overlaps banner. */}
      <img src={icon} alt={name} style={{
        position: "absolute",
        top: 40, left: "calc(50% - 62px)",
        width: 124, height: 124,
        borderRadius: "50%",
        objectFit: "cover",
        boxShadow: dark ? "0 4px 14px rgba(0,0,0,0.45)" : "0 4px 14px rgba(0,0,0,0.18)",
        zIndex: 2,
      }}/>

      {/* Leader icon - inline SVG trophy (Font Awesome 5 "fa-trophy" solid
          path data, CC BY 4.0). Inlined rather than loaded via @import of
          all.min.css because the webfont file (.woff2) can silently fail to
          fetch while the stylesheet's content rule still applies, producing
          the "F091" unglyphed fallback. SVG has none of that fragility:
          a single path, color via currentColor. 20x20 box, icon preserves
          its natural 576:512 aspect so height renders as ~18px. */}
      {leading && (
        <div style={{
          position: "absolute",
          top: 190,
          [isRight ? "left" : "right"]: 32,
          width: 20, height: 20,
          display: "flex", alignItems: "center", justifyContent: "center",
          color: "#FFC107",
          zIndex: 1,
        }}>
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 576 512" fill="currentColor" width="20" height="18" aria-hidden="true">
            <path d="M552 64H448V24c0-13.3-10.7-24-24-24H152c-13.3 0-24 10.7-24 24v40H24C10.7 64 0 74.7 0 88v56c0 35.7 22.5 68.2 56.2 80.8 33.9 12.6 68.9 20.3 104.7 24.1 33.9 48.3 74.4 74.7 107.1 80.6V384H192c-30.9 0-56 20.1-56 44v16c0 8.8 7.2 16 16 16h272c8.8 0 16-7.2 16-16v-16c0-23.9-25.1-44-56-44h-80v-69.2c32.7-6.3 73.2-32.3 107.1-80.6 35.8-3.8 70.8-11.5 104.7-24.1C553.5 212.2 576 179.7 576 144V88c0-13.3-10.7-24-24-24zM99.3 192.8C74.9 183.7 64 169.1 64 144v-16h64.2c1 32.6 5.8 61.2 12.8 86.2-15.1-4.2-29.4-9.1-41.7-13.7-.1 0 0 0 0 0zM512 144c0 25.1-10.9 39.7-35.3 48.9-12.4 4.6-26.6 9.5-41.7 13.6 7-25 11.8-53.6 12.8-86.2H512v16z"/>
          </svg>
        </div>
      )}

      {/* Channel name */}
      <div style={{
        position: "absolute",
        top: 183, left: 0, right: 0,
        textAlign: "center",
        fontFamily: robotoFont,
        fontSize: "26pt", fontWeight: 400,
        color: textColor,
        lineHeight: 1,
        zIndex: 1,
      }}>
        {name}
      </div>

      {/* Subscriber count (rolling odometer). Flex-center needed because
          FlareCasinoCounter renders a flex row of digit columns - text-align
          alone won't center it. */}
      <div style={{
        position: "absolute",
        top: 232, left: 0, right: 0,
        display: "flex", justifyContent: "center",
        fontFamily: robotoFont,
        fontSize: "80pt", fontWeight: 300,
        fontVariantNumeric: "tabular-nums",
        color: textColor,
        lineHeight: 1,
        letterSpacing: "-0.02em",
        zIndex: 1,
      }}>
        {renderFlareCount(counter)}
      </div>

      {/* "Subscribers" label */}
      <div style={{
        position: "absolute",
        top: 354, left: 0, right: 0,
        textAlign: "center",
        fontFamily: robotoFont,
        fontSize: "11.5px", fontWeight: 400,
        color: dimColor,
        lineHeight: 1,
        zIndex: 1,
      }}>
        Subscribers
      </div>

      {/* Vote bar - 98x1 black/white line with the vote count centered
          above and the percentage right-aligned below. Horizontal x is
          per-channel: PewDiePie card has the bar near its left edge
          (57); T-Series card has the bar near its right edge (457).
          Both text layers use scaleX(1.1) for the +10% horizontal
          stretch the spec calls for - center-anchored for the vote
          count (so it grows symmetrically about the bar's midpoint),
          right-anchored for the percentage (so its right edge stays
          12px inside the bar's right edge regardless of digit count).
          Hidden from May 18 00:00 UTC - see _isPostVoting. */}
      {!_isPostVoting && (
      <div style={{
        position: "absolute",
        top: 128, left: isRight ? 457 : 57,
        width: 98,
        textAlign: "center",
        fontFamily: robotoFont,
        fontSize: "8pt", fontWeight: 400,
        color: cboColor,
        lineHeight: 1,
        transform: "scaleX(1.06)",
        transformOrigin: "center center",
        zIndex: 2,
      }}>
        {(votes ?? 0).toLocaleString("en-US")} Votes
      </div>
      )}
      {!_isPostVoting && (
      <div style={{
        position: "absolute",
        top: 158, left: isRight ? 457 : 57,
        width: 98, height: 1,
        background: cboColor,
        zIndex: 2,
      }}/>
      )}
      {!_isPostVoting && (
      <div style={{
        position: "absolute",
        top: 169, left: isRight ? 457 : 57,
        width: 86, // 98 minus 12px of right padding, baked into the width
        textAlign: "right",
        fontFamily: robotoFont,
        fontSize: "12pt", fontWeight: 700,
        color: cboColor,
        lineHeight: 1,
        transform: "scaleX(1.06)",
        transformOrigin: "right center",
        zIndex: 2,
      }}>
        {cardExtra && typeof votePctRaw === "number" ? votePctRaw.toFixed(2) : (votePct ?? 0)}%
      </div>
      )}

      {/* Extra Info: 1 Minute / 1 Hour / 1 Day sub-gain readout placed on
          the card's INNER (center-facing) edge above the crown - right
          side for PDP, left side for TS. Rendered as "Label: +value"
          lines, Roboto 8pt on cboColor (black in light / white in dark),
          values bold. */}
      {cardExtra && rates && (
        <div style={{
          position: "absolute",
          top: 114,
          [isRight ? "left" : "right"]: isRight ? 20 : 0,
          width: 140,
          fontFamily: robotoFont,
          fontSize: "16px",
          fontWeight: 400,
          color: cboColor,
          lineHeight: 1,
          textAlign: "left",
          zIndex: 2,
        }}>
          {[["1 Minute", rates.min], ["1 Hour", rates.hour], ["1 Day", rates.day]].map(([label, v], idx) => (
            <div key={label} style={{
              fontVariantNumeric: "tabular-nums",
              marginTop: idx === 0 ? 0 : 4,
            }}>
              {label}: <span style={{ fontWeight: 700 }}>
                {v == null
                  ? "\u2014"
                  : isRTMode
                    ? <FlareCasinoCounter value={v} signed compact seekToken={seekToken} mult={mult} scale={scale}/>
                    : fmt(v, "full")}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Extra Info: "Time ahead: Nd Nh Nm Ns" readout for the channel
          currently in the lead. Positioned near the bottom-inner corner
          of the card - right side for PDP, left side for TS (mirrored),
          since for each card the "inner" edge is the one facing the
          center of the canvas. Shown only on the leading card; the
          trailing card keeps its slot empty. Duration string is produced
          by a local fmtLeadDuration clone of the dashboard's formatter
          (already applied to second-granular ms by the App). */}
      {cardExtra && leading && leadMs != null && (
        <div style={{
          position: "absolute",
          bottom: 18,
          [isRight ? "left" : "right"]: 20,
          fontFamily: robotoFont,
          fontSize: "8pt",
          fontWeight: 400,
          color: cboColor,
          lineHeight: 1,
          textAlign: "left",
          fontVariantNumeric: "tabular-nums",
          whiteSpace: "nowrap",
          zIndex: 2,
        }}>
          Time ahead: <span style={{ fontWeight: 700 }}>{fmtLeadDuration(leadMs)}</span>
        </div>
      )}

      {/* Border overlay - rendered LAST so it sits above the banner, profile
          pic, and text. Uses inset:0 + border-box so the 1px stroke traces
          the card's exact 611x394 outer edge without affecting layout. */}
      <div style={{
        position: "absolute",
        inset: 0,
        border: "1px solid " + borderColor,
        borderRadius: 3,
        boxSizing: "border-box",
        pointerEvents: "none",
        zIndex: 5,
      }}/>
    </div>
  );

  // Subtitle copy is date-dependent. Thresholds use UTC to match the rest
  // of the stream's timekeeping:
  //   • before May 14 2019  - "WHO WILL PREVAIL?"
  //   • May 14 through end of May 18 (exclusive of May 19 00:00 UTC)
  //                          - "RACE TO 100 MILLION"
  //   • May 19 00:00 UTC onward - "CONGRATULATIONS TO PEWDIEPIE AND T-SERIES ON 100M!"
  //   • May 20 00:00 UTC onward - "P/T DIFFERENCE:" (Music-era layout
  //                                takes over: title gains "VS MUSIC",
  //                                bottom sub-gap box becomes a Music
  //                                channel card, and a small floating
  //                                P/T gap pill appears at the top of
  //                                the cards row).
  const _subtitleT = clockTime || 0;
  // Music-era layout starts May 22 00:00 EDT with Alt Scenario on, Apr 29 18:00 EDT without.
  const _isMusicEra = !DATA_100M && _subtitleT >= (ALT_SCEN ? Date.UTC(2019, 4, 22, 4, 0) : Date.UTC(2019, 3, 29, 22, 0));
  // Vote infrastructure is retired at May 20 00:00 UTC - same threshold
  // used by the news-ticker strawpoll fragment. Three things turn off
  // together: the per-card "X Votes / Y%" mini-bar, and the rotating
  // bottom-left Poll banner ("LINK IN DESCRIPTION / VOTE WHO YOU SUPPORT").
  // The bottom-left rotation collapses from 3 slots (Twitter/Poll/Discord)
  // to 2 (Twitter/Discord) so there's no "dead" frame in the cycle.
  const _isPostVoting = _subtitleT >= Date.UTC(2019, 4, 20, 4, 0);
  const titleText = _isMusicEra ? "PEWDIEPIE VS T-SERIES VS MUSIC" : "PEWDIEPIE VS T-SERIES";
  const subtitleText =
    _isMusicEra ? "P/T DIFFERENCE:" :
    _subtitleT < Date.UTC(2019, 4, 14, 4, 0) ? "WHO WILL PREVAIL?" :
    _subtitleT < PDP_100M_TS ? "RACE TO 100 MILLION" :
    _subtitleT < BOTH_100M_TS ? "CONGRATULATIONS TO PEWDIEPIE ON 100M!" :
    "CONGRATULATIONS TO PEWDIEPIE AND T-SERIES ON 100M!";

  // Bottom-left call-to-action panel rotates through Twitter and Poll
  // (Discord reserved for a future slot). Each variant swaps in with an
  // opacity crossfade at a 15 s hold, 800 ms fade - the hold is long
  // enough to read and the fade short enough that the next banner lands
  // well before the next rotation. The cycle speeds up/slows down with
  // the playback multiplier and is suspended entirely while playback
  // is paused: the interval is only installed when `playing` is true,
  // and the cleanup on the playing->paused transition clears it. On
  // resume, the 15 s timer restarts from zero rather than continuing
  // from mid-hold - acceptable here since the rotation is ambient
  // chrome, not time-synced content.
  const [bannerIdx, setBannerIdx] = useState(0);
  const bannerCount = _isPostVoting ? 2 : 3; // Twitter, [Poll,] Discord
  useEffect(() => {
    if (!playing) return;
    const effMult = mult > 0 ? mult : 1;
    const id = setInterval(() => {
      setBannerIdx(i => (i + 1) % bannerCount);
    }, 15000 / effMult);
    return () => clearInterval(id);
  }, [mult, playing]);

  return (
    <div style={{
      width: 1280, height: 720,
      position: "relative", overflow: "hidden",
      fontFamily: robotoFont,
      color: textColor,
      margin: "0 auto",
    }}>
      {/* Triangulated pattern fills the whole canvas; the mid-band rectangle
          sits on top of it for y=146-588, leaving top/bottom strips showing
          the pattern. */}
      <FlareBackground dark={dark}/>

      {/* Mid-band (#ECF2F8) between the two horizontal rules */}
      <div style={{
        position: "absolute",
        top: 146, left: 0, right: 0, bottom: 132,
        background: middleBg,
        zIndex: 1,
      }}/>

      {/* Top rule: 3px at y=143 */}
      <div style={{
        position: "absolute",
        top: 143, left: 0, right: 0, height: 3,
        background: barColor, zIndex: 3,
      }}/>
      {/* Bottom rule: 2px at y=588 */}
      <div style={{
        position: "absolute",
        top: 588, left: 0, right: 0, height: 2,
        background: barColor, zIndex: 3,
      }}/>

      {/* Title - 46.5pt Compose Black Oblique, top of text at y=34.
          After May 20 (Music era, _isMusicEra) the title alone scales to
          90%, anchored at its own center (default transform-origin
          50%/50%). The subtitle is unaffected. */}
      <div style={{
        position: "absolute",
        top: 34, left: 0, right: 0,
        textAlign: "center",
        fontFamily: cboFont,
        fontWeight: 900,
        fontSize: "46.5pt",
        color: cboColor,
        lineHeight: 1,
        zIndex: 2,
        transform: _isMusicEra ? "scale(0.9)" : "none",
      }}>
        {titleText}
      </div>

      {/* Subtitle - 16.5pt CBO, top of text at y=98 */}
      <div style={{
        position: "absolute",
        top: 98, left: 0, right: 0,
        textAlign: "center",
        fontFamily: cboFont,
        fontWeight: 900,
        fontSize: "16.5pt",
        color: cboColor,
        lineHeight: 1,
        zIndex: 2,
      }}>
        {subtitleText}
      </div>

      {/* Channel cards */}
      {(() => {
        const v = resolveVoteCounts(clockTime);
        // Unrounded vote percentages for the Extra Info 2-decimal display.
        // resolveVoteCounts returns Math.round()ed pcts, which is fine for the
        // default view but destroys the sub-integer precision Extra Info needs.
        const totalV    = v.pdp + v.ts;
        const pdpPctRaw = totalV > 0 ? (v.pdp / totalV) * 100 : 50;
        const tsPctRaw  = totalV > 0 ? (v.ts  / totalV) * 100 : 50;
        // 1m/1h/1d sub-gain values sourced identically to the Dashboard
        // scoreboard (lines ~7468-7511): subsPerMinTable[0] is already
        // subs/min, [2] is subs/min over a 1-hour window (x60 -> subs/hr),
        // [4] is subs/min over a 1-day window (x1440 -> subs/day).
        const ratesFor = (side) => subsPerMinTable ? {
          min:  subsPerMinTable[side]?.[0] != null ? Math.round(subsPerMinTable[side][0])        : null,
          hour: subsPerMinTable[side]?.[2] != null ? Math.round(subsPerMinTable[side][2] * 60)   : null,
          day:  subsPerMinTable[side]?.[4] != null ? Math.round(subsPerMinTable[side][4] * 1440) : null,
        } : null;
        return (
          <>
            {renderScoreCard({
              icon: pdpIcon, name: "PewDiePie", counter: displayPt,
              leading: pdpLeading, isRight: false, banner: resolveTsBanner(clockTime, PDP_BANNERS),
              votes: v.pdp, votePct: v.pdpPct, votePctRaw: pdpPctRaw,
              rates: ratesFor("pdp"), extraInfo,
            })}
            {renderScoreCard({
              icon: tsIcon, name: "T-Series", counter: displayTt,
              leading: !pdpLeading, isRight: true, banner: resolveTsBanner(clockTime, rareBannerUpd ? TS_BANNERS_RARE : TS_BANNERS),
              votes: v.ts, votePct: v.tsPct, votePctRaw: tsPctRaw,
              rates: ratesFor("ts"), extraInfo,
              // Slowly Slowly live view count - on T-Series' card during Apr 19 (Eastern).
              slowlyCount: (clockTime >= Date.UTC(2019, 3, 19, 4, 0) && clockTime <= Date.UTC(2019, 3, 20, 3, 0)) ? displaySlowly : null,
            })}
          </>
        );
      })()}

      {/* P/T difference pill (May 20+) - 154x42 floating box centered
          horizontally at left = (1280−154)/2 = 563. Top:130 places it
          just below the subtitle (which ends at ~y=120) with its
          bottom edge dipping ~14px past the cards' top edge (y=158),
          matching the reference layout. zIndex:4 keeps it above the
          card chrome (zIndex:2). Roboto 20pt/500, FlareCasinoCounter
          via renderFlareCount so the digit-roll animation shares the
          rest of the Flare display's pipeline. */}
      {_isMusicEra && (
      <div style={{
        position: "absolute",
        top: 146, left: (1280 - 154) / 2,
        width: 154, height: 42,
        background: cardBg,
        borderRadius: 2,
        boxShadow: "0 2px 8px rgba(0,0,0,0.20)",
        display: "flex", alignItems: "center", justifyContent: "center",
        fontFamily: robotoFont,
        fontSize: "20pt", fontWeight: 500,
        color: titleColor,
        lineHeight: 1,
        zIndex: 4,
      }}>
        {renderFlareCount(Math.abs(currentGap || 0))}
      </div>
      )}

      {/* News ticker - 32px strip directly above the y=588 black rule.
          Occupies the empty gap below the channel cards (which end at
          y=552) and renders a day-dependent scrolling marquee whose
          content is re-read at every scroll-pass boundary. */}
      <FlareNewsTicker
        clockTime={clockTime}
        textColor={tickerColor}
        robotoFont={robotoFont}
        mult={mult}
        playing={playing}
        newsFeed={newsFeed}
        nudge={tickerNudge}
      />

      {/* Sub-gap box - 427x118 at (427,597), 4px rounded. Horizontally
          centered on the 1280-wide canvas ((1280−427)/2 = 426.5 ≈ 427).
          Pre-Music-era: dark "X subscribers apart" panel for PDP/TS.
          From May 20 onwards this slot is taken over by the Music card
          rendered just below. */}
      {!_isMusicEra && (
      <div style={{
        position: "absolute",
        top: 597, left: 427,
        width: 427, height: 118,
        background: "#3E3C3F",
        borderRadius: 4,
        boxShadow: "0 2px 6px rgba(0,0,0,0.18)",
        display: "flex", flexDirection: "column",
        alignItems: "center", justifyContent: "center",
        color: "#ffffff",
        gap: 2,
        zIndex: 2,
      }}>
        <div style={{
          fontFamily: robotoFont,
          fontSize: "14pt", fontWeight: 400,
          lineHeight: 1.1,
        }}>
          PewDiePie and T-Series are
        </div>
        <div style={{
          fontFamily: robotoFont,
          fontSize: "44pt", fontWeight: 300,
          fontVariantNumeric: "tabular-nums",
          lineHeight: 1,
          letterSpacing: "-0.01em",
          display: "flex", justifyContent: "center",
        }}>
          {renderFlareCount(Math.abs(currentGap || 0))}
        </div>
        <div style={{
          fontFamily: robotoFont,
          fontSize: "14pt", fontWeight: 400,
          lineHeight: 1.1,
        }}>
          subscribers apart
        </div>
      </div>
      )}


      {/* Music sub-count card - May 20+ replacement for the dark
          sub-gap box. Same 427x118 footprint at (427,597), 4px rounded,
          white background (cardBg follows light/dark mode), drop shadow.
          Profile picture: 95x95 circle anchored at (20,12) within the
          card. Right region (x=115..427, width=312) holds the channel
          name "Music" left-aligned near the top, and the live sub count
          below, center-aligned within that right region. Counter goes
          through renderFlareCount so it picks up the same FlareCasinoCounter
          rolling-odometer pipeline used by every other Flare sub count. */}
      {_isMusicEra && (
      <div style={{
        position: "absolute",
        top: 597, left: 427,
        width: 427, height: 118,
        background: cardBg,
        borderRadius: 4,
        boxShadow: "0 2px 6px rgba(0,0,0,0.18)",
        zIndex: 2,
        overflow: "hidden",
      }}>
        <img src={musicIcon} alt="Music" style={{
          position: "absolute",
          top: 16, left: 20,
          width: 95, height: 95,
          borderRadius: "50%",
          objectFit: "cover",
        }}/>
        <div style={{
          position: "absolute",
          top: 22, left: 126, right: 16,
          fontFamily: robotoFont,
          fontSize: "18pt", fontWeight: 400,
          color: textColor,
          lineHeight: 1,
        }}>
          Music
        </div>
        <div style={{
          position: "absolute",
          top: 50, left: 115, right: 0,
          display: "flex", justifyContent: "center",
          fontFamily: robotoFont,
          fontSize: "40pt", fontWeight: 300,
          fontVariantNumeric: "tabular-nums",
          color: textColor,
          lineHeight: 1,
          letterSpacing: "-0.02em",
        }}>
          {renderFlareCount(displayMusic)}
        </div>
      </div>
      )}
      {/* FlareTV block - pic at (930,604), 82x82. Outer is a column:
            Row 1: icon + [FlareTV label / subscriber count]
            Row 2: SUBSCRIBE - SEE THIS COUNT GO UP  (spans below the row) */}
      <div style={{
        position: "absolute",
        top: 604, left: 930,
        zIndex: 2,
        display: "flex", flexDirection: "column",
        gap: 6,
      }}>
        {/* Row 1 - icon beside FlareTV label + subscriber count */}
        <div style={{
          display: "flex", gap: 14,
          height: 82,
          alignItems: "stretch",
        }}>
          {/* FlareTV icon, 82x82, per spec */}
          <img src={flareTvIcon} alt="FlareTV" style={{
            width: 82, height: 82,
            objectFit: "cover",
            flexShrink: 0,
          }}/>

          {/* Text column - only two items now, centered vertically against the icon */}
          <div style={{
            display: "flex", flexDirection: "column",
            justifyContent: "center",
            gap: 6,
          }}>
            <div style={{
              fontFamily: robotoFont,
              fontWeight: 300, fontSize: "17pt",
              color: cboColor, lineHeight: 1,
            }}>
              FlareTV
            </div>
            <div style={{
              fontFamily: robotoFont,
              fontWeight: 700, fontSize: "27pt",
              fontVariantNumeric: "tabular-nums",
              color: cboColor, lineHeight: 1,
              display: "flex",
            }}>
              {renderFlareCount(flareTvCount)}
            </div>
          </div>
        </div>

        {/* Row 2 - SUBSCRIBE caption, below the icon+text row */}
        <div style={{
          fontFamily: cboFont,
          fontWeight: 900,
          fontSize: "13pt", letterSpacing: "0.01em",
          color: cboColor, lineHeight: 1,
        }}>
          SUBSCRIBE - SEE THIS COUNT GO UP
        </div>
      </div>

      {/* Bottom-left rotating call-to-action banner. Two variants share the
          same visual footprint: a 75x75 icon at (29, 618) and a 288x76 black
          text box at (112, 618). The active variant fades in while the other
          fades out, swapping every 15 s. Both wrappers are absolute/inset:0
          so the inner pieces remain anchored to the 1280x720 FlareView
          canvas at their original coordinates. */}

      {/* Twitter variant */}
      <div style={{
        position: "absolute", inset: 0,
        opacity: bannerIdx === 0 ? 1 : 0,
        transition: `opacity ${800 / mult}ms ease-in-out`,
        pointerEvents: "none",
        zIndex: 2,
      }}>
        <div
          style={{
            position: "absolute",
            top: 618, left: 29,
            width: 75, height: 75,
            background: "#1DA1F2",
            pointerEvents: "none",
          }}
        />
        <img
          src={twitterIcon}
          alt=""
          style={{
            position: "absolute",
            top: 625.5, left: 36.5,
            width: 60, height: 60,
            display: "block",
            pointerEvents: "none",
          }}
        />
        <div style={{
          position: "absolute",
          top: 618, left: 112,
          width: 288, height: 76,
          background: "#000",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "flex-start",
          boxSizing: "border-box",
          paddingLeft: 12,
          paddingRight: 12,
          color: "#fff",
          lineHeight: 1.15,
          gap: 6,
        }}>
          <div style={{
            // Montserrat Black Italic is assumed to be a locally-installed display
            // font (mirroring the Compose Black Obl pattern used elsewhere in
            // this view). Fallbacks cascade through bold-italic display stacks.
            fontFamily: "'Montserrat Black Italic','Montserrat Black','Arial Black','Franklin Gothic Heavy','Impact',sans-serif",
            fontSize: "12pt",
            fontStyle: "italic",
          }}>
            @OFFICIALFLARETV
          </div>
          <div style={{
            fontFamily: "'Montserrat Black','Arial Black','Franklin Gothic Heavy','Impact',sans-serif",
            fontSize: "11pt",
          }}>
            CHANNEL &amp; STREAM UPDATES
          </div>
        </div>
      </div>

      {/* Poll variant - white rounded-square icon with a bold black
          checkmark (inline SVG so no additional asset is needed), plus
          the "LINK IN DESCRIPTION / VOTE WHO YOU SUPPORT" text box in
          the same position/style as the Twitter text box.
          Removed entirely from May 18 00:00 UTC onwards (voting era ends). */}
      {!_isPostVoting && (
      <div style={{
        position: "absolute", inset: 0,
        opacity: bannerIdx === 1 ? 1 : 0,
        transition: `opacity ${800 / mult}ms ease-in-out`,
        pointerEvents: "none",
        zIndex: 2,
      }}>
        <svg
          width="75" height="75" viewBox="0 0 75 75"
          xmlns="http://www.w3.org/2000/svg"
          style={{
            position: "absolute",
            top: 618, left: 29,
            display: "block",
            pointerEvents: "none",
          }}
          aria-hidden="true"
        >
          <rect width="75" height="75" fill="#000000"/>
          <rect
            x="15" y="15" width="45" height="45"
            fill="#000000"
            stroke="#ffffff" strokeWidth="5"
          />
          <image
            href={pollCheckmarkIcon}
            x="20" y="20" width="35" height="35"
            preserveAspectRatio="xMidYMid meet"
          />
        </svg>
        <div style={{
          position: "absolute",
          top: 618, left: 112,
          width: 288, height: 76,
          background: "#000",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "flex-start",
          boxSizing: "border-box",
          paddingLeft: 12,
          paddingRight: 12,
          color: "#fff",
          lineHeight: 1.15,
          gap: 6,
        }}>
          <div style={{
            fontFamily: "'Montserrat Black Italic','Montserrat Black','Arial Black','Franklin Gothic Heavy','Impact',sans-serif",
            fontSize: "12pt",
            fontStyle: "italic",
          }}>
            LINK IN DESCRIPTION
          </div>
          <div style={{
            fontFamily: "'Montserrat Black','Arial Black','Franklin Gothic Heavy','Impact',sans-serif",
            fontSize: "11pt",
          }}>
            VOTE WHO YOU SUPPORT
          </div>
        </div>
      </div>
      )}

      {/* Discord variant - full-bleed 75x75 Discord icon with matching text box.
          Lives at idx 2 in the pre-voting (Twitter/Poll/Discord) rotation, idx 1
          in the post-voting (Twitter/Discord) rotation - Poll vacates slot 1. */}
      <div style={{
        position: "absolute", inset: 0,
        opacity: bannerIdx === (_isPostVoting ? 1 : 2) ? 1 : 0,
        transition: `opacity ${800 / mult}ms ease-in-out`,
        pointerEvents: "none",
        zIndex: 2,
      }}>
        <img
          src={discordIcon}
          alt=""
          style={{
            position: "absolute",
            top: 618, left: 29,
            width: 75, height: 75,
            display: "block",
            pointerEvents: "none",
          }}
        />
        <div style={{
          position: "absolute",
          top: 618, left: 112,
          width: 288, height: 76,
          background: "#000",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "flex-start",
          boxSizing: "border-box",
          paddingLeft: 12,
          paddingRight: 12,
          color: "#fff",
          lineHeight: 1.15,
          gap: 6,
        }}>
          <div style={{
            fontFamily: "'Montserrat Black Italic','Montserrat Black','Arial Black','Franklin Gothic Heavy','Impact',sans-serif",
            fontSize: "12pt",
            fontStyle: "italic",
          }}>
            LINK IN DESCRIPTION
          </div>
          <div style={{
            fontFamily: "'Montserrat Black','Arial Black','Franklin Gothic Heavy','Impact',sans-serif",
            fontSize: "11pt",
          }}>
            PDP VS T DISCORD SERVER
          </div>
        </div>
      </div>
    </div>
  );
});


// - SB LAYOUT COLORS -
const salmon = "#E08080";
const red = "#E62117";
const gapBlue = "#7EA8D4";
const lightGray = "#D0D0D0";
const medGray = "#BFBFBF";

// LAYOUT: SocialBlade - see LAYOUTS.md
const sbWatermark = (x, y, w, h, dark=true) => (
  <svg viewBox="0 0 24 18.581" style={{ position:"absolute", left:x, top:y, width:w, height:h, fill:dark?"#100503":"#d64e33", opacity:dark?1:0.1, pointerEvents:"none" }} preserveAspectRatio="none">
    <path d="M2.323 16.688H0v1.893h2.323v-1.893ZM5.935 13.591H3.613v4.99h2.322v-4.99ZM9.548 14.796H7.226v3.785h2.322v-3.785ZM13.161 13.935H10.84v4.646h2.322v-4.646ZM16.774 12.043h-2.322v6.538h2.322v-6.538ZM20.387 10.065h-2.323v8.516h2.323v-8.516ZM24 5.42h-2.323v13.16H24V5.42Z"/>
  </svg>
);
const ytIcon = <svg viewBox="0 0 576 512" style={{ width:22, height:19, verticalAlign:"middle", fill:"#aaa", display:"inline-block", position:"relative", top:-10 }}><path d="M549.655 124.083c-6.281-23.65-24.787-42.276-48.284-48.597C458.781 64 288 64 288 64S117.22 64 74.629 75.486c-23.497 6.322-42.003 24.947-48.284 48.597-11.412 42.867-11.412 132.305-11.412 132.305s0 89.438 11.412 132.305c6.281 23.65 24.787 41.5 48.284 47.821C117.22 448 288 448 288 448s170.78 0 213.371-11.486c23.497-6.321 42.003-24.171 48.284-47.821 11.412-42.867 11.412-132.305 11.412-132.305s0-89.438-11.412-132.305zm-317.51 213.508V175.185l142.739 81.205-142.739 81.201z"/></svg>;
const ytIconSmall = <svg viewBox="0 0 576 512" style={{ width:8, height:7, verticalAlign:"middle", fill:"#aaa", display:"inline-block", position:"relative", top:-4 }}><path d="M549.655 124.083c-6.281-23.65-24.787-42.276-48.284-48.597C458.781 64 288 64 288 64S117.22 64 74.629 75.486c-23.497 6.322-42.003 24.947-48.284 48.597-11.412 42.867-11.412 132.305-11.412 132.305s0 89.438 11.412 132.305c6.281 23.65 24.787 41.5 48.284 47.821C117.22 448 288 448 288 448s170.78 0 213.371-11.486c23.497-6.321 42.003-24.171 48.284-47.821 11.412-42.867 11.412-132.305 11.412-132.305s0-89.438-11.412-132.305zm-317.51 213.508V175.185l142.739 81.205-142.739 81.201z"/></svg>;

const cellStyle = (w, h, align="left", dark=true) => ({
  width:w, height:h, maxHeight:h, textAlign:align, padding:"0 3px", boxSizing:"border-box",
  lineHeight:`${h}px`, borderTop:"1px solid "+(dark?"#888":"#888"), borderLeft:"1px solid "+(dark?"#888":"#888"),
  borderBottom:"1px solid "+(dark?"#222":"#555"), borderRight:"1px solid "+(dark?"#222":"#555"),
  boxShadow:dark?"inset 1px 1px 0 #000, inset -1px -1px 0 #000, inset 2px 2px 0 #777, inset -2px -2px 0 #333":"inset 1px 1px 0 #fff, inset -1px -1px 0 #fff, inset 2px 2px 0 #bbb, inset -2px -2px 0 #888",
  background:dark?"#000":"#fff", overflow:"hidden", whiteSpace:"nowrap",
});
const auditCellStyle = (align="left", dark=true) => ({
  padding:"1px 2px", boxSizing:"border-box", borderTop:"1px solid "+(dark?"#888":"#888"), borderLeft:"1px solid "+(dark?"#888":"#888"),
  borderBottom:"1px solid "+(dark?"#222":"#555"), borderRight:"1px solid "+(dark?"#222":"#555"),
  boxShadow:dark?"inset 1px 1px 0 #000, inset -1px -1px 0 #000, inset 2px 2px 0 #777, inset -2px -2px 0 #333":"inset 1px 1px 0 #fff, inset -1px -1px 0 #fff, inset 2px 2px 0 #bbb, inset -2px -2px 0 #888",
  background:dark?"#000":"#fff", textAlign:align, whiteSpace:"nowrap",
});

// Smoothly interpolate a [lo, hi] domain toward a moving target over `duration` ms.
// When `enabled` is false, returns the target unchanged (no animation, no lag).
// Re-targets cleanly mid-flight: each new target restarts from the current
// interpolated value, no snap.
function useSmoothBounds(target, duration = 500, enabled = true) {
  const valid = Array.isArray(target) && target.length === 2 &&
                Number.isFinite(target[0]) && Number.isFinite(target[1]);
  const [smoothed, setSmoothed] = useState(valid ? [target[0], target[1]] : target);
  const fromRef = useRef(valid ? [target[0], target[1]] : null);
  const toRef = useRef(valid ? [target[0], target[1]] : null);
  const startRef = useRef(0);
  const rafRef = useRef(null);
  const curRef = useRef(valid ? [target[0], target[1]] : null);
  const tLo = valid ? target[0] : null;
  const tHi = valid ? target[1] : null;
  useEffect(() => {
    if (!valid) return;
    if (!enabled) {
      if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
      curRef.current = [tLo, tHi];
      // Keep React state in sync with the target while disabled. Without
      // this, when `enabled` later flips back to true (e.g. after a pause
      // or seek), the first render reads stale `smoothed` from before the
      // disable. Y-axis then displays the stale domain until either curRef
      // diverges from the target (retriggering animation) or data exceeds
      // the stale bounds. Functional updater + epsilon check lets React
      // bail out when the value already matches - no spurious re-render.
      setSmoothed(prev => (prev && Math.abs(prev[0] - tLo) < 1e-9 && Math.abs(prev[1] - tHi) < 1e-9) ? prev : [tLo, tHi]);
      return;
    }
    if (curRef.current && Math.abs(curRef.current[0] - tLo) < 1e-9 && Math.abs(curRef.current[1] - tHi) < 1e-9) {
      // No animation needed (target matches current), but `smoothed` may
      // still be stale from a prior disabled period. Sync it.
      setSmoothed(prev => (prev && Math.abs(prev[0] - tLo) < 1e-9 && Math.abs(prev[1] - tHi) < 1e-9) ? prev : [tLo, tHi]);
      return;
    }
    fromRef.current = curRef.current ? [curRef.current[0], curRef.current[1]] : [tLo, tHi];
    toRef.current = [tLo, tHi];
    startRef.current = animNow();
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    const tick = () => {
      const t = Math.min(1, (animNow() - startRef.current) / duration);
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const v0 = fromRef.current[0] + (toRef.current[0] - fromRef.current[0]) * e;
      const v1 = fromRef.current[1] + (toRef.current[1] - fromRef.current[1]) * e;
      curRef.current = [v0, v1];
      setSmoothed([v0, v1]);
      if (t < 1) rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => { if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; } };
  }, [tLo, tHi, duration, enabled, valid]);
  return (enabled && valid) ? smoothed : target;
}

// - DASHBOARD THEME & HELPERS -
const DC = {
  PDP:"#3b82f6", TS:"#ef4444", GAP_POS:"#22c55e", GAP_NEG:"#f97316",
  // Same values as the tokens in ui.css, for SVG / canvas.
  BG:"#0b0d12", CARD:"#12151c", BORDER:"#262c38", TEXT:"#e6e9ef", DIM:"#98a1b2",
};

// Snap a tight [lo, hi] domain outward to multiples of a 1/2/2.5/5 x 10^n step
// (~5 intervals). Unlike recharts' 'auto' domain this returns concrete numbers,
// so it can be run through useSmoothBounds for an eased step transition.
const roundDomain = (dom) => {
  if (!Array.isArray(dom)) return dom;
  let [lo, hi] = dom;
  if (!isFinite(lo) || !isFinite(hi)) return dom;
  if (lo === hi) { lo -= 1; hi += 1; }
  const rawStep = (hi - lo) / 5;
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  return [Math.floor(lo / step) * step, Math.ceil(hi / step) * step];
};


// LAYOUT: Dashboard card helper - see LAYOUTS.md
// rt (RT playback): roll the value with the dashboard's CasinoCounter (duration = roll ms).
const DashRateDisplay = React.memo(({label,value,color,rt,duration,seekToken}) => (
  <div className="dash-rate">
    <div>{label}</div>
    <div style={{color}}>
      {value==null ? "\u2014"
        : rt ? <CasinoCounter value={value} signed duration={duration} seekToken={seekToken}/>
        : <CasinoStatic value={value} signed/>}
    </div>
  </div>
));

// Transparent box with a line of one channel's total subs over the last 60 minutes.
// ch = 'pdp' | 'ts'; reads the installed per-second buffer every second, y-scaled to its own range.
// LAYOUT: Dashboard card helper - see LAYOUTS.md
const DASH_SPARK_MS = 60 * 60000, DASH_SPARK_STEP = 1000;
// stripAudits (Filter Audits): plot the audit-filtered total (minus getRdCumAudit).
// smooth (1m / Dynamic playback): window ends at curTime and samples blend between
// data-seconds, so the line slides every frame instead of stepping once per second.
const DashSpark = ({ch, curTime, color, height = 30, stripAudits = false, smooth = false}) => {
  const sec = Math.floor(curTime / 1000);
  // The (audit-stripped) whole-second values from the window's first second to one past its
  // end, read once per data-second. Every sample sits the same fraction into its second, so
  // smooth mode blends neighbours per frame without re-reading the data.
  const secs = useMemo(() => {
    const n = DASH_SPARK_MS / DASH_SPARK_STEP + 2, out = new Array(n), tA = sec * 1000 - DASH_SPARK_MS;
    for (let k = 0; k < n; k++) {
      const t = tA + k * DASH_SPARK_STEP, v = realDataAt(t)?.[ch];
      out[k] = v == null ? null : stripAudits ? v - getRdCumAudit(t, ch) : v;
    }
    return out;
  }, [sec, ch, stripAudits]);
  const d = useMemo(() => {
    // Smooth: blend the whole-second values (not the raw counts), so a sample inside an
    // audit's second doesn't pair a half-blended count with the full audit step.
    const f = smooth ? (curTime - sec * 1000) / 1000 : 0;
    const m = secs.length - 1, pts = new Array(m);
    let lo = Infinity, hi = -Infinity, nv = 0;
    for (let k = 0; k < m; k++) {
      const a = secs[k], b = secs[k + 1];
      const x = (a == null || f === 0 || b == null) ? a : lerp(a, b, f);
      pts[k] = x;
      if (x != null) { nv++; if (x < lo) lo = x; if (x > hi) hi = x; }
    }
    if (nv < 2) return null;
    const span = hi - lo || 1;
    let path = "";
    for (let i = 0; i < m; i++) {
      const x = pts[i];
      if (x == null) continue;
      path += (path ? "L" : "M") + (i / (m - 1) * 100).toFixed(2) + " " + (100 - (x - lo) / span * 100).toFixed(2);
    }
    return path;
  }, [secs, smooth ? curTime : sec, smooth]);
  return (
    <div style={{width:"100%",height,boxSizing:"border-box",padding:"3px 4px",background:"transparent"}}>
      {d && <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{display:"block",width:"100%",height:"100%",overflow:"visible",filter:"drop-shadow(1px 1px 2px rgba(0,0,0,0.5))"}}>
        <path d={d} fill="none" stroke={color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round"/>
      </svg>}
    </div>
  );
};

// Scoreboard background: the channel's total subs over the last 24h as a full-card area chart.
// `data` is the 24h total series from _altBuildTotalData (same adaptive buckets as the dashboard's
// 24h charts); the window [curTime - 24h, curTime] slides every frame, its left edge interpolated
// and its right edge the live count (`live`), like the total-subs chart.
const DASH_DEF_STYLE = "bg";   // Default scoreboard style: "bg" (this) or "spark" (60-min sparkline under the name)
const DashBgSpark = ({data, k, curTime, live, color}) => {
  const gid = "bgs" + React.useId().replace(/[^a-zA-Z0-9]/g, "");
  const paths = useMemo(() => {
    // Under 24h of data so far: the window starts at the data's start, not 24h back.
    const t0 = Math.max(curTime - DAY_MS, REAL_DATA_START_MS), w = curTime - t0, pts = [];
    if (!(w > 0)) return null;
    for (let i = 0; i < data.length; i++) {
      const d = data[i], v = d[k];
      if (v == null || d.t >= curTime) continue;
      if (d.t < t0) {
        const n = data[i + 1];
        if (n && n.t > t0 && n[k] != null) pts.push([t0, v + (n[k] - v) * (t0 - d.t) / (n.t - d.t)]);
        continue;
      }
      pts.push([d.t, v]);
    }
    if (live != null) pts.push([curTime, live]);
    if (pts.length < 2) return null;
    let lo = Infinity, hi = -Infinity;
    for (const [, v] of pts) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const span = hi - lo || 1;
    // Line spans 8%-92% of the height so the stroke never touches the edges.
    let line = "";
    for (const [t, v] of pts) line += (line ? "L" : "M") + ((t - t0) / w * 100).toFixed(3) + " " + (92 - (v - lo) / span * 84).toFixed(3);
    const x0 = ((pts[0][0] - t0) / w * 100).toFixed(3);
    return { line, area: line + `L100 100L${x0} 100Z` };
  }, [data, k, curTime, live]);
  if (!paths) return null;
  return (
    <svg className="dash-bg-spark" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.35"/>
          <stop offset="1" stopColor={color} stopOpacity="0"/>
        </linearGradient>
      </defs>
      <path d={paths.area} fill={`url(#${gid})`} stroke="none"/>
      <path d={paths.line} fill="none" stroke={color} strokeOpacity="0.8" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round"/>
    </svg>
  );
};

// Returns ReferenceDot elements for the last visible point on each line.
// Monotone cubic (Fritsch-Carlson) interpolation matching recharts type="monotone".
// Finds the 4 surrounding points and applies hermite cubic with monotone slope constraints.
const _monoInterp = (data, tCur, key) => {
  let i1 = -1;
  for (let i = 0; i < data.length - 1; i++) {
    if (data[i].t <= tCur && data[i+1].t >= tCur) { i1 = i; break; }
  }
  if (i1 < 0) return data[data.length-1]?.[key] ?? null;
  const p0 = data[Math.max(0, i1-1)], p1 = data[i1], p2 = data[i1+1], p3 = data[Math.min(data.length-1, i1+2)];
  const y0=p0[key], y1=p1[key], y2=p2[key], y3=p3[key];
  if (y0==null||y1==null||y2==null||y3==null) return y1;
  const h = p2.t - p1.t;
  if (h === 0) return y1;
  const d1 = (y2-y0)/(p2.t-p0.t), d2 = (y3-y1)/(p3.t-p1.t);
  const delta = (y2-y1)/h;
  // Fritsch-Carlson monotone constraints
  const m1 = delta===0||Math.sign(d1)!==Math.sign(delta) ? 0 : (Math.abs(d1)>3*Math.abs(delta)?3*delta:d1);
  const m2 = delta===0||Math.sign(d2)!==Math.sign(delta) ? 0 : (Math.abs(d2)>3*Math.abs(delta)?3*delta:d2);
  const f = (tCur - p1.t) / h;
  const f2=f*f, f3=f2*f;
  return (2*f3-3*f2+1)*y1 + (f3-2*f2+f)*h*m1 + (-2*f3+3*f2)*y2 + (f3-f2)*h*m2;
};

// - DASHBOARD AXES -
// One tick generator for every dashboard chart, drawn from the plot's real pixel size.
// X: the smallest standard time step that leaves each label room, on round times of the display
// time zone (a tick at midnight shows the date). Depends only on window length and plot width.
// Y: 1/2/5 x 10^n steps about 45px apart, labelled with just the decimals the step needs.
const DASH_T_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 172800, 345600, 604800, 1209600, 2419200];
const DASH_MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const _dashTimeLabel = (t, kind) => {   // kind: "s" HH:MM:SS | "m" HH:MM | "d" Mon D
  const d = new Date(t + _getDisplayOffset(t) * HOUR_MS), p = n => String(n).padStart(2, "0");
  return kind === "d" ? DASH_MON[d.getUTCMonth()] + " " + d.getUTCDate()
    : p(d.getUTCHours()) + ":" + p(d.getUTCMinutes()) + (kind === "s" ? ":" + p(d.getUTCSeconds()) : "");
};
const dashTimeTicks = (t0, t1, pw) => {
  const span = t1 - t0;
  if (!(span > 0) || !(pw > 0)) return { ticks: [], kind: "m" };
  const step = DASH_T_STEPS.find(s => s * 1000 / span * pw >= (s < 60 ? 70 : s < 86400 ? 50 : 46)) || DASH_T_STEPS[DASH_T_STEPS.length - 1];
  const S = step * 1000, kind = step < 60 ? "s" : step < 86400 ? "m" : "d", ticks = [];
  for (let k = Math.ceil((t0 - DAY_MS) / S); ; k++) {
    const local = k * S;   // round in local time; offsets can change inside the window (DST)
    let t = local - _getDisplayOffset(local) * HOUR_MS;
    t = local - _getDisplayOffset(t) * HOUR_MS;
    if (t > t1) break;
    if (t < t0) continue;
    const day = local % DAY_MS === 0;
    ticks.push({ t, day, label: _dashTimeLabel(t, day ? "d" : kind) });
  }
  return { ticks, kind };
};
// Y step per chart. A step in use is kept until its spacing clearly leaves the readable range,
// so a range hovering around a threshold can't make the axis flicker between two steps.
const _dashYSteps = new Map();
const dashValueTicks = (id, lo, hi, ph) => {
  const range = hi - lo;
  if (!(range > 0) || !(ph > 0)) return [];
  const gapPx = Math.max(18, Math.min(42, ph / 4));
  let step = _dashYSteps.get(id);
  const px = step ? step / range * ph : 0;
  if (!step || px < gapPx * 0.85 || px > gapPx * 2.9 || range / step < 2) {
    const raw = range * gapPx / ph, mag = Math.pow(10, Math.floor(Math.log10(raw))), n = raw / mag;
    const m = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
    // Never fewer than two intervals: drop to the next finer step if needed.
    const finer = m === 10 ? 5 : m === 5 ? 2 : m === 2 ? 1 : 0.5;
    step = Math.max(1, (range / (m * mag) < 2 ? finer : m) * mag);
    _dashYSteps.set(id, step);
  }
  // Same units as the end-dot labels (fmtAuto): plain below 1,000, K from 1,000, M from 1,000,000.
  const label = (v) => {
    const m = Math.abs(v), pow = m >= 1e6 ? 6 : m >= 1e3 ? 3 : 0;
    const dec = pow ? Math.max(0, pow - Math.floor(Math.log10(step) + 1e-9)) : 0;
    return Number((v / 10 ** pow).toFixed(dec)) + (pow === 6 ? "M" : pow === 3 ? "K" : "");
  };
  const out = [];
  for (let k = Math.ceil(lo / step); k * step <= hi; k++) out.push({ v: k * step, label: k === 0 ? "0" : label(k * step) });
  return out;
};
const DASH_TICK_FONT = { fontSize: 10, fontFamily: "Inter,Roboto,system-ui,sans-serif", fontVariantNumeric: "tabular-nums" };
// Windows of a day or less: just the exact start and end times, plus midnight where the day changes
// (its label is dropped when too close to an end; its gridline stays). Longer ones: round dates.
// Customized layers are stable components passed as elements (recharts clones them with the
// axis maps): an inline arrow would be a new component type each render and remount its DOM.
// Own props use names recharts doesn't spread over them (chart props + state, e.g. `id`).
// Dev-only estimated-data background highlight layer for Dashboard Recharts charts.
// Full-height vertical bands: blue = PDP only, red = TS only, purple = both channels estimated.
const dashEstBg = (enabled, t0, t1, chans, showMethod) => {
  if (!enabled || t0 == null || t1 == null || t1 <= t0) return null;
  return <Customized key="estbg" component={<DashEstLayer estT0={t0} estT1={t1} estChans={chans} estMethod={showMethod}/>}/>;
};
const DashEstLayer = ({ estT0: t0, estT1: t1, estChans: chans, estMethod: showMethod, xAxisMap, yAxisMap }) => {
  const xs = Object.values(xAxisMap)[0]?.scale, ys = Object.values(yAxisMap)[0]?.scale;
  if (!xs || !ys) return null;
  const [x0, x1] = xs.range(), [ya, yb] = ys.range();
  const yt = Math.min(ya, yb), y1 = Math.max(ya, yb), h = y1 - yt;
  if (![x0, x1, yt, y1].every(isFinite) || h <= 0) return null;
  const merged = estMergedBands(t0, t1, chans);
  if (!merged.length) return null;
  const bands = [];
  for (let i = 0; i < merged.length; i++) {
    const b = merged[i];
    const lx = Math.max(x0, xs(b.s)), rx = Math.min(x1, xs(b.e));
    const bw = rx - lx;
    if (bw < 0.75) continue;
    bands.push(
      <g key={`eb-${i}`}>
        <rect x={lx} y={yt} width={bw} height={h} fill={b.fill}/>
        <rect x={lx} y={yt} width={bw} height={2} fill={b.bar}/>
        {showMethod && bw >= Math.max(42, b.label.length * 5.8 + 8) && (
          <text x={lx + 3} y={yt + 11} fill={b.txt} fontSize={9} fontFamily="Inter,Roboto,system-ui,sans-serif" fontWeight={600}>{b.label}</text>
        )}
      </g>
    );
  }
  return bands.length ? <g style={{ pointerEvents: 'none' }}>{bands}</g> : null;
};

// Dev-only visual verification overlay: plots the actual reconstructed neighbor-average
// curve (4d-avg, 2d-avg, etc.) directly over Dashboard charts so the user can visually
// confirm that estimated spans match their parent days (and diverge outside the span).
const dashEstFit = (enabled, mode, t0, t1, chans, opts = {}) => {
  if (!enabled || t0 == null || t1 == null || t1 <= t0) return null;
  return <Customized key="estfit" component={<DashEstFitLayer fitMode={mode} fitT0={t0} fitT1={t1} fitChans={chans} fitOpts={opts}/>}/>;
};
const DashEstFitLayer = ({ fitMode: mode, fitT0: t0, fitT1: t1, fitChans: chans, fitOpts: opts, xAxisMap, yAxisMap }) => {
  const uid = React.useId();
  const xs = Object.values(xAxisMap)[0]?.scale, ys = Object.values(yAxisMap)[0]?.scale;
  if (!xs || !ys) return null;
  const [x0, x1] = xs.range(), [ya, yb] = ys.range();
  const yt = Math.min(ya, yb), y1 = Math.max(ya, yb), w = x1 - x0, h = y1 - yt;
  if (![x0, x1, yt, y1].every(isFinite) || w <= 0 || h <= 0) return null;
  const toPath = (pts) => {
    if (!pts || pts.length < 2) return '';
    let d = '';
    for (let i = 0; i < pts.length; i++) {
      const px = xs(pts[i][0]), py = ys(pts[i][1]);
      if (!isFinite(px) || !isFinite(py)) continue;
      d += (d ? 'L' : 'M') + px.toFixed(1) + ',' + py.toFixed(1);
    }
    return d;
  };
  const clipId = `ef-${uid.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const elems = [];
  const badges = [];
  chans.forEach((ch) => {
    const color = ch === 'pdp' ? '#fde047' : '#5eead4';
    const curves = mode === 'gain'
      ? computeEstFitGain(ch, t0, t1, opts.lbMs || 60000, opts.perMinDiv || 1, !!opts.stripAudits, { sampleTs: opts.sampleTs, maxPts: Math.max(200, Math.round(w)) })
      : computeEstFitSubs(ch, t0, t1);
    let best = null;
    curves.forEach((c, ci) => {
      const dIn = toPath(c.inPts), dPre = toPath(c.prePts), dPost = toPath(c.postPts);
      if (dPre) elems.push(<path key={`${ch}-pre-${ci}`} d={dPre} fill="none" stroke={color} strokeWidth={1.2} strokeDasharray="2 3" strokeOpacity={0.45}/>);
      if (dPost) elems.push(<path key={`${ch}-post-${ci}`} d={dPost} fill="none" stroke={color} strokeWidth={1.2} strokeDasharray="2 3" strokeOpacity={0.45}/>);
      if (dIn) elems.push(<path key={`${ch}-in-${ci}`} d={dIn} fill="none" stroke={color} strokeWidth={1.6} strokeDasharray="4 3" strokeOpacity={0.92}/>);
      // Draw subtle anchor boundary ticks when a span has multiple multiplier segments
      if (c.segs && c.segs.length > 1) {
        c.segs.forEach((sg, si) => {
          if (si > 0 && sg.sMs > t0 && sg.sMs < t1) {
            const ax = xs(sg.sMs);
            if (isFinite(ax)) elems.push(<line key={`${ch}-anc-${ci}-${si}`} x1={ax} x2={ax} y1={yt} y2={y1} stroke={color} strokeWidth={1} strokeDasharray="2 3" strokeOpacity={0.35}/>);
          }
        });
      }
      const visDur = Math.min(c.spanE, t1) - Math.max(c.spanS, t0);
      if (!best || visDur > best.visDur) best = { ...c, visDur };
    });
    if (best) {
      const mStr = best.kind === 'linear' && best.rate != null
        ? ` ${best.rate.toFixed(2)}/s`
        : (best.mult != null ? ` ${best.mult.toFixed(best.mult >= 2 ? 1 : 2)}x` : '');
      const tag = `${ch === 'pdp' ? 'PDP' : 'TS'} ${best.kind}${mStr}` + (best.r != null ? ` r=${best.r.toFixed(2)}` : '');
      badges.push({ ch, color, tag });
    }
  });
  if (!elems.length) return null;
  return (
    <g style={{ pointerEvents: 'none' }}>
      <defs><clipPath id={clipId}><rect x={x0} y={yt} width={w} height={h}/></clipPath></defs>
      <g clipPath={`url(#${clipId})`}>{elems}</g>
      {badges.map((b, bi) => (
        <g key={`b-${b.ch}`} transform={`translate(${x1 - 4}, ${yt + 11 + bi * 12})`}>
          <text textAnchor="end" fill={b.color} fontSize={9.5} fontWeight={600} fontFamily="Inter,Roboto,system-ui,sans-serif" style={{ textShadow: '0 1px 2px #000' }}>
            --- {b.tag}
          </text>
        </g>
      ))}
    </g>
  );
};

// markMillions: whole-million values get a white label (same size) and a clearer, solid gridline.
const dashAxes = (id, d, markMillions = false) => <Customized key="axes" component={<DashAxesLayer axId={id} axColors={d} markMillions={markMillions}/>}/>;
const DashAxesLayer = ({ axId: id, axColors: d, markMillions, xAxisMap, yAxisMap }) => {
    const xs = Object.values(xAxisMap)[0]?.scale, ys = Object.values(yAxisMap)[0]?.scale;
    if (!xs || !ys) return null;
    const [t0, t1] = xs.domain(), [x0, x1] = xs.range(), [lo, hi] = ys.domain(), [ya, yb] = ys.range();
    const yt = Math.min(ya, yb), y1 = Math.max(ya, yb);
    if (![t0, t1, x0, x1, lo, hi, yt, y1].every(isFinite)) return null;
    const span = t1 - t0, pins = span <= DAY_MS + 1000 && span > 0;
    const ticks = dashTimeTicks(t0, t1, x1 - x0).ticks.filter(k => !pins || k.day);
    const pinKind = span <= HOUR_MS + 1000 ? "s" : "m";
    const w = l => l.length * 5.9;
    const a = pins ? _dashTimeLabel(t0, pinKind) : "", b = pins ? _dashTimeLabel(t1, pinKind) : "";
    const snap = v => Math.round(v) + 0.5;
    return (
      <g style={{ pointerEvents: "none" }}>
        {/* Left line, matching the bottom axis line. */}
        <line x1={x0} x2={x0} y1={yt} y2={y1} stroke={d.BORDER}/>
        {dashValueTicks(id, lo, hi, y1 - yt).map(k => { const y = ys(k.v), major = markMillions && k.v !== 0 && Math.round(k.v) % 1e6 === 0; return (
          <g key={"y" + k.v}>
            <line x1={x0} x2={x1} y1={snap(y)} y2={snap(y)} stroke={major ? "#4d5870" : "#2c3244"} strokeDasharray={major ? undefined : "2 3"}/>
            <text x={x0 - 6} y={y + 3.5} textAnchor="end" fill={major ? "#ffffff" : d.DIM} style={DASH_TICK_FONT}>{k.label}</text>
          </g>); })}
        {ticks.map(k => {
          const x = xs(k.t), hw = w(k.label) / 2;
          const hide = pins && (x - hw < x0 + w(a) / 2 + 9 || x + hw > x1 - w(b) / 2 - 9);
          return (
            <g key={"x" + k.t}>
              <line x1={snap(x)} x2={snap(x)} y1={yt} y2={y1} stroke={k.day ? "#3a4157" : "#2c3244"} strokeDasharray="2 3"/>
              {!hide && <text x={x} y={y1 + 15} textAnchor="middle" fill={d.DIM} style={DASH_TICK_FONT}>{k.label}</text>}
            </g>);
        })}
        {pins && <text x={x0} y={y1 + 15} textAnchor="middle" fill={d.DIM} style={DASH_TICK_FONT}>{a}</text>}
        {pins && <text x={x1} y={y1 + 15} textAnchor="middle" fill={d.DIM} style={DASH_TICK_FONT}>{b}</text>}
      </g>
    );
};

const endDots = (data, tCur, specs) => {
  if (!data || !data.length) return null;
  // x anchor: clamp tCur to data range
  const xVal = Math.min(tCur, data[data.length-1].t);
  const pts = specs.map(({key, color, fmtMode, exact}) => {
    const val = _monoInterp(data, xVal, key);
    if (val == null) return null;
    // Dot sits on the line (val); the label can be overridden with the exact
    // current metric value (matching the live counters) when supplied.
    const labelVal = (exact != null && isFinite(exact)) ? exact : val;
    return {key, xVal, val, displayVal: Math.round(labelVal), color, fmtMode};
  }).filter(Boolean);
  if (!pts.length) return null;
  return <Customized key="enddots" component={<EndDotsLayer dotPts={pts}/>}/>;
};
const EndDotsLayer = ({ dotPts: pts, xAxisMap, yAxisMap }) => {
      const xScale = Object.values(xAxisMap)[0]?.scale;
      const yScale = Object.values(yAxisMap)[0]?.scale;
      if (!xScale || !yScale) return null;
      const placed = pts.map(p => ({ ...p, cx: xScale(p.xVal), cy: yScale(p.val) }))
        .filter(p => p.cx != null && p.cy != null && !isNaN(p.cx) && !isNaN(p.cy))
        .sort((a, b) => a.cy - b.cy);
      // Labels too close to read: spread them evenly around their dots (the dots stay on the
      // line), kept inside the plot area.
      const minGap = 15;
      placed.forEach((p, i) => { p.ly = i ? Math.max(p.cy, placed[i-1].ly + minGap) : p.cy; });
      if (placed.length) {
        const [yA, yB] = yScale.range(), yTop = Math.min(yA, yB), yBot = Math.max(yA, yB);
        let shift = placed.reduce((s, p) => s + p.ly - p.cy, 0) / placed.length;
        shift = Math.max(shift, placed[placed.length-1].ly - yBot);
        shift = Math.min(shift, placed[0].ly - yTop);
        for (const p of placed) p.ly -= shift;
      }
      return (
        <g style={{pointerEvents:'none'}}>
          {[...placed].sort((a,b) => a.val - b.val).map(({key, val, displayVal, color, fmtMode, cx, cy, ly}) => (
            <g key={key}>
              <circle cx={cx} cy={cy} r={4} fill={color} stroke="#ffffff" strokeWidth={1.5}/>
              <text x={cx+10} y={ly+4} fill={color} fontSize={11} fontFamily="Inter,Roboto,system-ui,sans-serif" fontWeight={600}>{fmt(displayVal,fmtMode)}</text>
            </g>
          ))}
        </g>
      );
};

// LAYOUT: Dashboard card - see LAYOUTS.md
const miniTogBtn = (active) => ({
  background: active ? "#1a2535" : "transparent",
  color: active ? "#7bc8f0" : "#444",
  border: "1px solid " + (active ? "#2a5878" : "#282828"),
  padding: "1px 5px",
  fontSize: 9,
  cursor: "pointer",
  fontFamily: "inherit",
  lineHeight: "1.5",
});
// LAYOUT: Dashboard card - see LAYOUTS.md
const DashChartCard = React.memo(({title,children,extra,onExpand}) => {
  const onClick = onExpand ? (e) => {
    if (e.target.closest("button, input, select")) return;
    onExpand(e.currentTarget.getBoundingClientRect());
  } : undefined;
  return (
  <div onClick={onClick} className="dash-card" data-expandable={onExpand ? "" : undefined} title={onExpand ? "Click to explore" : undefined}>
    <div className="dash-card-head">
      <h3 className="dash-card-title ui-ellipsis" title={title}>{title}</h3>
      {extra && <span className="dash-card-tools">{extra}</span>}
      {onExpand && <Btn variant="chip" icon="expand" label={"Explore " + title} title="Explore"
        onClick={(e) => onExpand(e.currentTarget.closest(".dash-card").getBoundingClientRect())}/>}
    </div>
    <div className="dash-card-body">{children}</div>
  </div>
  );
});
// A chart card's option: pass `on` for a toggle.
const DashChip = (props) => <Btn variant="chip" {...props}/>;

// - Chart Explorer overlay -
const EXPAND_MS = 320;
const EXPAND_EASE = "cubic-bezier(0.2, 0.9, 0.25, 1)";
// Covers everything below `top` (the playback bar stays sharp and usable). The panel starts
// transformed onto the clicked card's rect and animates out to fill the area.
const DashExpandOverlay = ({ rect, top, closing, onClose, onClosed, children }) => {
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    let r2;
    const r1 = requestAnimationFrame(() => { r2 = requestAnimationFrame(() => setEntered(true)); });
    return () => { cancelAnimationFrame(r1); cancelAnimationFrame(r2); };
  }, []);
  useEffect(() => {
    if (!closing) return;
    const id = setTimeout(onClosed, EXPAND_MS);
    return () => clearTimeout(id);
  }, [closing, onClosed]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  const open = entered && !closing;
  const vw = window.innerWidth, vh = window.innerHeight - top;
  const M = Math.round(Math.min(vw, vh) * 0.025);
  const tw = vw - 2 * M, th = vh - 2 * M;
  const collapsed = `translate(${rect.left - M}px, ${rect.top - top - M}px) scale(${rect.width / tw}, ${rect.height / th})`;
  return (
    <div
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{
        position: "fixed", top, left: 0, right: 0, bottom: 0, zIndex: 100000,
        background: open ? "rgba(6,8,14,0.45)" : "rgba(6,8,14,0)",
        backdropFilter: open ? "blur(10px)" : "blur(0px)",
        WebkitBackdropFilter: open ? "blur(10px)" : "blur(0px)",
        transition: `background ${EXPAND_MS}ms ${EXPAND_EASE}, backdrop-filter ${EXPAND_MS}ms ${EXPAND_EASE}`,
      }}>
      <div style={{
        position: "absolute", left: M, top: M, width: tw, height: th,
        transformOrigin: "0 0",
        transform: open ? "none" : collapsed,
        opacity: open ? 1 : 0,
        transition: `transform ${EXPAND_MS}ms ${EXPAND_EASE}, opacity ${Math.round(EXPAND_MS * 0.7)}ms ease`,
        display: "flex", boxShadow: "0 24px 70px rgba(0,0,0,0.6)",
      }}>
        {children}
      </div>
    </div>
  );
};

// Per-second readers by binary index. kind: 'subs' (pdp, ts) | 'gap' | 'gain' (pdp, ts over lbSec).
// perMin (gain only, mirrors the dashboard /min toggle): lookbacks over 1min are divided by
// their length in minutes; the 1min gain becomes "1min avg" = mean 1min gain over the trailing 60s.
const _expPerMinMode = (kind, lbSec, perMin) => (kind !== "gain" || !perMin) ? 0 : lbSec === 60 ? 2 : lbSec > 60 ? 1 : 0;
const expValueFns = (kind, lbSec, strip, perMin, excess = false) => {
  const fns = _expRawValueFns(kind, lbSec, strip, excess);
  const mode = _expPerMinMode(kind, lbSec, perMin);
  if (mode === 1) return fns.map(fn => (i) => { const v = fn(i); return v == null ? null : v / (lbSec / 60); });
  if (mode === 2) return fns.map(fn => (i) => {
    let sum = 0, n = 0;
    for (let k = 0; k < 60; k++) { const v = fn(i - k); if (v != null) { sum += v; n++; } }
    return n ? sum / n : null;
  });
  return fns;
};
// excess: read the Excess vs OTL series (Alt minus OTL) instead of the loaded data.
const _expSrc = (excess) => excess ? _exVal : (i, c) => _realDataBuf.at(i * 2 + c);
const _expRawValueFns = (kind, lbSec, strip, excess = false) => {
  const v2 = _expSrc(excess), cum = excess ? getExCumAudit : getRdCumAudit;
  if (kind === "subs") return [(i) => v2(i, 0), (i) => v2(i, 1)];
  if (kind === "gap") return [(i) => v2(i, 0) - v2(i, 1)];
  const mk = (off, ch) => (i) => {
    const j = i - lbSec;
    if (j < 0) return null;
    let v = v2(i, off) - v2(j, off);
    if (strip) { const t = REAL_DATA_START_MS + i * 1000; v -= cum(t, ch) - cum(t - lbSec * 1000, ch); }
    return v;
  };
  return [mk(0, "pdp"), mk(1, "ts")];
};

// Min/max pyramid over the whole dataset: level L stores one [min,max] per EXP_BASE*2^L seconds.
// Empty buckets have mn > mx.
const EXP_BASE = 16;
const _expPyrCache = new Map();
let _expPyrBuf = null;
const _expBuildBase = (kind, lbSec, strip, s, pmMode, excess = false) => {
  const v2 = _expSrc(excess), N = REAL_DATA_PAIR_COUNT;
  const nb = Math.ceil(N / EXP_BASE);
  // Counts are whole numbers; float only so /min (fractional) values survive.
  const Arr = pmMode ? Float32Array : Int32Array;
  const mn = new Arr(nb).fill(2147483647), mx = new Arr(nb).fill(-2147483648);
  const ring = pmMode === 2 ? new Float64Array(60) : null;   // trailing-60s window for "1min avg"
  let rSum = 0, rN = 0, rHead = 0;
  const audits = (kind === "gain" && strip) ? (excess ? (s === 0 ? _exAuditPdp : _exAuditTs) : (s === 0 ? _rdAuditPdp : _rdAuditTs)) : null;
  const pfx = excess ? (s === 0 ? _exAuditPdpPfx : _exAuditTsPfx) : (s === 0 ? _rdAuditPdpPfx : _rdAuditTsPfx);
  const lbMs = lbSec * 1000;
  let pNow = -1, pPast = -1;
  for (let i = 0; i < N; i++) {
    let v;
    if (kind === "subs") v = v2(i, s);
    else if (kind === "gap") v = v2(i, 0) - v2(i, 1);
    else {
      const j = i - lbSec;
      if (j < 0) continue;
      v = v2(i, s) - v2(j, s);
      if (audits) {
        const t = REAL_DATA_START_MS + i * 1000;
        while (pNow + 1 < audits.length && audits[pNow + 1].ms <= t) pNow++;
        while (pPast + 1 < audits.length && audits[pPast + 1].ms <= t - lbMs) pPast++;
        v -= (pNow >= 0 ? pfx[pNow] : 0) - (pPast >= 0 ? pfx[pPast] : 0);
      }
      if (pmMode === 1) v /= lbSec / 60;
      else if (ring) {
        if (rN === 60) rSum -= ring[rHead]; else rN++;
        ring[rHead] = v; rSum += v; rHead = (rHead + 1) % 60;
        v = rSum / rN;
      }
    }
    const k = (i / EXP_BASE) | 0;
    if (v < mn[k]) mn[k] = v;
    if (v > mx[k]) mx[k] = v;
  }
  return { mn, mx };
};
const _expPyramid = (kind, lbSec, strip, perMin, excess = false) => {
  if (_expPyrBuf !== _realDataBuf) { _expPyrCache.clear(); _expPyrBuf = _realDataBuf; }
  const pmMode = _expPerMinMode(kind, lbSec, perMin);
  // Excess keys carry the excess build, so a rebuilt excess never reuses a stale pyramid.
  const key = kind + "|" + lbSec + "|" + (strip ? 1 : 0) + "|" + pmMode + (excess ? "|ex" + _excessForVersion + ":" + _excessStart : "");
  const hit = _expPyrCache.get(key);
  if (hit) return hit;
  const series = [];
  for (let s = 0; s < (kind === "gap" ? 1 : 2); s++) {
    const levels = [_expBuildBase(kind, lbSec, strip, s, pmMode, excess)];
    while (levels[levels.length - 1].mn.length > 1) {
      const p = levels[levels.length - 1], m = Math.ceil(p.mn.length / 2);
      const mn = new p.mn.constructor(m), mx = new p.mn.constructor(m);
      for (let k = 0; k < m; k++) {
        const a = 2 * k, c = a + 1 < p.mn.length ? a + 1 : a;
        mn[k] = p.mn[a] < p.mn[c] ? p.mn[a] : p.mn[c];
        mx[k] = p.mx[a] > p.mx[c] ? p.mx[a] : p.mx[c];
      }
      levels.push({ mn, mx });
    }
    series.push(levels);
  }
  if (_expPyrCache.size >= 2) _expPyrCache.delete(_expPyrCache.keys().next().value);
  _expPyrCache.set(key, series);
  return series;
};

const EXP_MIN_SPAN = 30 * 1000;
let EXP_MAX_SPAN;
_onAltScen(() => { EXP_MAX_SPAN = REAL_DATA_END_MS - REAL_DATA_START_MS; });
const EXP_PAD = { l: 84, r: 20, t: 14, b: 30 };
const EXP_X_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 172800, 604800, 1209600, 2592000];
const EXP_PRESETS = [["10m", 600], ["1h", 3600], ["6h", 21600], ["1d", 86400], ["7d", 604800], ["30d", 2592000]];
const _MON3 = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const _p2 = (n) => String(n).padStart(2, "0");
const _expShift = (a, span) => {
  span = Math.min(Math.max(span, EXP_MIN_SPAN), EXP_MAX_SPAN);
  a = Math.max(REAL_DATA_START_MS, Math.min(REAL_DATA_END_MS - span, a));
  return [a, a + span];
};
const _expLocal = (t) => new Date(t + _getDisplayOffset(t) * 3600000);
const _expFmtTick = (t, stepSec) => {
  const d = _expLocal(t);
  const midnight = d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0;
  if (stepSec >= 86400 || midnight) return _MON3[d.getUTCMonth()] + " " + d.getUTCDate();
  const hm = _p2(d.getUTCHours()) + ":" + _p2(d.getUTCMinutes());
  return stepSec < 60 ? hm + ":" + _p2(d.getUTCSeconds()) : hm;
};
// "Apr 23, 2019 14:05 – 15:05 ET" (same day) or "Apr 16, 2019 14:05 – Apr 23, 2019 14:05 ET"; seconds under 1h.
const _expFmtRange = (t0, t1) => {
  const secs = t1 - t0 < 3600000;
  const day = (d) => _MON3[d.getUTCMonth()] + " " + d.getUTCDate() + ", " + d.getUTCFullYear();
  const time = (d) => _p2(d.getUTCHours()) + ":" + _p2(d.getUTCMinutes()) + (secs ? ":" + _p2(d.getUTCSeconds()) : "");
  const a = _expLocal(t0), b = _expLocal(t1);
  const sameDay = day(a) === day(b);
  return day(a) + " " + time(a) + " – " + (sameDay ? "" : day(b) + " ") + time(b) + " " + _dispTz;
};
const _expFmtY = (v, kind, step) => {
  if (kind === "subs" && step >= 10000) return (v / 1e6).toFixed(step >= 1e6 ? 0 : step >= 1e5 ? 1 : 2) + "M";
  return Math.round(v).toLocaleString();
};
const _expNiceStep = (range, target) => {
  const raw = range / Math.max(1, target);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  return Math.max(1, (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag);
};
const _expFmtSpan = (sec) => sec < 120 ? Math.round(sec) + "s" : sec < 7200 ? Math.round(sec / 60) + "m" : sec < 172800 ? (sec / 3600).toFixed(sec < 36000 ? 1 : 0) + "h" : (sec / 86400).toFixed(1) + "d";

// Audit hover labels ("14:03:22 Audit PDP: -1,234"), shared by the dashboard gain
// charts and the Explorer. An audit lands in the per-second data at the first whole
// second at/after its ms, so that is the second it is labelled (and matched) at.
const _auditSec = (a) => Math.ceil(a.ms / 1000) * 1000;
const _auditName = (ch) => ch === 'pdp' ? "PDP" : "T-S";
const _AUDIT_ROWS_MAX = 6;
const _auditRows = (list, d) => [
  ...list.slice(0, _AUDIT_ROWS_MAX).map((a, i) => {
    const dt = _expLocal(_auditSec(a));
    return (
      <div key={"aud" + i} style={{ color: a.channel === 'pdp' ? d.PDP : d.TS, fontWeight: 600, marginTop: i === 0 ? 4 : 0 }}>
        <span style={{ color: d.DIM, fontWeight: 400 }}>{_p2(dt.getUTCHours()) + ":" + _p2(dt.getUTCMinutes()) + ":" + _p2(dt.getUTCSeconds()) + " Audit "}</span>
        {_auditName(a.channel)}: {(a.magnitude >= 0 ? "+" : "") + Math.round(a.magnitude).toLocaleString()}
      </div>
    );
  }),
  ...(list.length > _AUDIT_ROWS_MAX ? [<div key="audMore" style={{ color: d.DIM }}>{"+" + (list.length - _AUDIT_ROWS_MAX) + " more audits"}</div>] : []),
];

// Interactive whole-dataset chart: wheel zooms around the cursor, drag pans, double-click resets.
const EXP_AUDIT_MARK_MAX_MS = 7 * 24 * 3600000;
const ChartExplorer = ({ spec, curTime, ready, onClose, onSeek, dc, dev, chan, charts, chartKey, onPickChart, estCharts = false, estMethod = false, estFit = false }) => {
  const d = dc || DC;
  const wrapRef = useRef(null), canvasRef = useRef(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState(() => _expShift(spec.t0, spec.t1 - spec.t0));
  // Pyramid is tagged with the spec it was built for: after a chart switch the old one
  // (possibly a different series count) is ignored until the new one is ready.
  const [pyrState, setPyr] = useState(null);
  const pyrKey = [spec.kind, spec.lbSec || 0, spec.strip, spec.perMin, !!spec.excess].join("|");
  const pyr = pyrState && pyrState.key === pyrKey ? pyrState.p : null;
  const [hover, setHover] = useState(null);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const lbSec = spec.lbSec || 0;
  // Series indices shown: gap has one; subs/gain honour the dashboard PDP/TS filter.
  const visIdx = spec.kind === "gap" ? [0] : chan === "pdp" ? [0] : chan === "ts" ? [1] : [0, 1];
  const allLines = spec.kind === "gap"
    ? [{ name: "Gap", color: "#e2e5eb" }]
    : [{ name: spec.kind === "subs" ? "PewDiePie" : "PDP", color: d.PDP }, { name: spec.kind === "subs" ? "T-Series" : "T-S", color: d.TS }];
  const lines = visIdx.map(i => allLines[i]);
  const visKey = visIdx.join(",");
  const fns = useMemo(() => {
    if (!ready) return null;
    const all = expValueFns(spec.kind, lbSec, spec.strip, spec.perMin, !!spec.excess);
    return visIdx.map(i => all[i]);
  }, [ready, spec.kind, lbSec, spec.strip, spec.perMin, spec.excess, visKey]);

  // First build waits for the open animation; later rebuilds (Filter Audits toggled) run at once.
  // pyr is cleared first so the old index is never drawn against the new values.
  const pyrBuiltRef = useRef(false);
  useEffect(() => {
    if (!ready) return;
    setPyr(null);
    const id = setTimeout(() => {
      setPyr({ key: pyrKey, p: _expPyramid(spec.kind, lbSec, spec.strip, spec.perMin, !!spec.excess) });
      pyrBuiltRef.current = true;
    }, pyrBuiltRef.current ? 30 : EXPAND_MS + 40);
    return () => clearTimeout(id);
  }, [ready, spec.kind, lbSec, spec.strip, spec.perMin, spec.excess]);
  useEffect(() => () => _expPyrCache.clear(), []);   // ~45 MB per chart: only kept while the Explorer is open

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);

  const pw = Math.max(1, size.w - EXP_PAD.l - EXP_PAD.r);
  const ph = Math.max(1, size.h - EXP_PAD.t - EXP_PAD.b);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const [t0, t1] = viewRef.current;
      const fx = Math.min(1, Math.max(0, (e.clientX - r.left - EXP_PAD.l) / pw));
      const ta = t0 + fx * (t1 - t0);
      const span = Math.min(Math.max((t1 - t0) * Math.exp(e.deltaY * 0.0015), EXP_MIN_SPAN), EXP_MAX_SPAN);
      setView(_expShift(ta - fx * span, span));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [pw]);

  useEffect(() => {
    const mv = (e) => {
      const dr = dragRef.current;
      if (!dr) return;
      const span = dr.v[1] - dr.v[0];
      setView(_expShift(dr.v[0] - (e.clientX - dr.x) / pw * span, span));
    };
    const up = () => { if (dragRef.current) { dragRef.current = null; setDragging(false); } };
    window.addEventListener("mousemove", mv);
    window.addEventListener("mouseup", up);
    return () => { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); };
  }, [pw]);

  // Visible geometry: every second when <= EXP_BASE s/px, otherwise per-pixel min/max from the pyramid.
  const geo = useMemo(() => {
    if (!fns || size.w === 0) return null;
    const [t0, t1] = view;
    const secPerPx = (t1 - t0) / 1000 / pw;
    let lo = Infinity, hi = -Infinity;
    if (secPerPx <= EXP_BASE) {
      const i0 = Math.max(0, Math.floor((t0 - REAL_DATA_START_MS) / 1000));
      const i1 = Math.min(REAL_DATA_PAIR_COUNT - 1, Math.ceil((t1 - REAL_DATA_START_MS) / 1000));
      const pts = fns.map((fn) => {
        const a = new Float64Array(Math.max(0, i1 - i0 + 1));
        for (let i = i0; i <= i1; i++) {
          const v = fn(i);
          if (v == null) { a[i - i0] = NaN; continue; }
          a[i - i0] = v;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        return a;
      });
      return { raw: true, i0, pts, lo, hi, secPerPx };
    }
    if (!pyr) return { loading: true, secPerPx };
    const L = Math.max(0, Math.min(pyr[0].length - 1, Math.floor(Math.log2(secPerPx / EXP_BASE))));
    const B = EXP_BASE * Math.pow(2, L);
    const cols = Math.ceil(pw);
    const base = (t0 - REAL_DATA_START_MS) / 1000;
    const out = visIdx.map(i => pyr[i]).map((levels) => {
      const { mn, mx } = levels[L];
      const cmn = new Float64Array(cols).fill(NaN), cmx = new Float64Array(cols).fill(NaN);
      for (let c = 0; c < cols; c++) {
        const ia = base + c * secPerPx;
        const ka = Math.max(0, Math.floor(ia / B));
        const kb = Math.min(mn.length - 1, Math.floor((ia + secPerPx - 1e-6) / B));
        let a = Infinity, z = -Infinity;
        for (let k = ka; k <= kb; k++) {
          if (mn[k] > mx[k]) continue;
          if (mn[k] < a) a = mn[k];
          if (mx[k] > z) z = mx[k];
        }
        if (a <= z) {
          cmn[c] = a; cmx[c] = z;
          if (a < lo) lo = a;
          if (z > hi) hi = z;
        }
      }
      return { cmn, cmx };
    });
    return { raw: false, cols, out, lo, hi, secPerPx };
  }, [view, pw, size.w, pyr, fns, visKey]);

  let ylo = 0, yhi = 1;
  if (geo && isFinite(geo.lo) && isFinite(geo.hi)) {
    const pad = (geo.hi - geo.lo) * 0.05 || 1;
    ylo = geo.lo - pad; yhi = geo.hi + pad;
  }
  const yStep = _expNiceStep(yhi - ylo, ph / 55);
  const hoverVals = (hover && fns) ? (() => {
    const i = Math.round((hover.t - REAL_DATA_START_MS) / 1000);
    if (i < 0 || i >= REAL_DATA_PAIR_COUNT) return null;
    return fns.map((fn) => fn(i));
  })() : null;
  // Audits: hovering within 4px of an audit (or on its second, zoomed in) labels it on
  // every chart; Filter Audits gain charts also draw a dotted line per audit.
  // Subs/gain honour the PDP/TS filter; the gap shows both channels.
  const auditChs = spec.kind === "gap" ? ["pdp", "ts"] : visIdx.map(i => i === 0 ? "pdp" : "ts");
  const auditAll = useMemo(() => (spec.excess ? EX_AUDITS_SHOWN : REAL_AUDITS_SHOWN).filter(a => auditChs.includes(a.channel)),
    [spec.excess, visKey, spec.kind]);
  const auditMarks = spec.kind === "gain" && spec.strip;
  const hoverAudits = (hover && hoverVals) ? (() => {
    const tol = 4 / pw * (view[1] - view[0]);
    return tol < 500 ? auditAll.filter(a => _auditSec(a) === hover.t) : auditAll.filter(a => Math.abs(_auditSec(a) - hover.rawT) <= tol);
  })() : [];

  useLayoutEffect(() => {
    const cv = canvasRef.current;
    if (!cv || size.w === 0) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(size.w * dpr);
    cv.height = Math.round(size.h * dpr);
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    const [t0, t1] = view;
    const span = t1 - t0;
    const X = (t) => EXP_PAD.l + (t - t0) / span * pw;
    const Y = (v) => EXP_PAD.t + (1 - (v - ylo) / (yhi - ylo)) * ph;
    ctx.font = "11px Inter, Roboto, system-ui, sans-serif";

    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.setLineDash([3, 3]);
    for (let v = Math.ceil(ylo / yStep) * yStep; v <= yhi; v += yStep) {
      const y = Math.round(Y(v)) + 0.5;
      ctx.strokeStyle = "#2e3348";
      ctx.beginPath(); ctx.moveTo(EXP_PAD.l, y); ctx.lineTo(EXP_PAD.l + pw, y); ctx.stroke();
      ctx.fillStyle = d.DIM;
      ctx.fillText(_expFmtY(v, spec.kind, yStep), EXP_PAD.l - 8, y);
    }
    ctx.setLineDash([]);
    if (spec.kind !== "subs" && ylo < 0 && yhi > 0) {
      const y = Math.round(Y(0)) + 0.5;
      ctx.strokeStyle = "#5a5f72";
      ctx.beginPath(); ctx.moveTo(EXP_PAD.l, y); ctx.lineTo(EXP_PAD.l + pw, y); ctx.stroke();
    }

    const stepSec = EXP_X_STEPS.find((s) => s * 1000 / span * pw >= 95) || EXP_X_STEPS[EXP_X_STEPS.length - 1];
    const S = stepSec * 1000;
    const offMs = _getDisplayOffset(t0) * 3600000;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (let t = Math.ceil((t0 + offMs) / S) * S - offMs; t <= t1; t += S) {
      const x = Math.round(X(t)) + 0.5;
      const lbl = _expFmtTick(t, stepSec);
      const isDay = stepSec < 86400 && /^[A-Z]/.test(lbl);
      ctx.strokeStyle = isDay ? "#3a3f55" : "#23273a";
      ctx.beginPath(); ctx.moveTo(x, EXP_PAD.t); ctx.lineTo(x, EXP_PAD.t + ph); ctx.stroke();
      ctx.fillStyle = isDay ? d.TEXT : d.DIM;
      ctx.fillText(lbl, x, EXP_PAD.t + ph + 8);
    }
    ctx.strokeStyle = d.BORDER;
    ctx.beginPath(); ctx.moveTo(EXP_PAD.l, EXP_PAD.t + ph + 0.5); ctx.lineTo(EXP_PAD.l + pw, EXP_PAD.t + ph + 0.5); ctx.stroke();

    ctx.save();
    ctx.beginPath(); ctx.rect(EXP_PAD.l, EXP_PAD.t, pw, ph); ctx.clip();
    if (estCharts) {
      const eChans = spec.kind === "gap" ? ["pdp", "ts"] : chan === "pdp" ? ["pdp"] : chan === "ts" ? ["ts"] : ["pdp", "ts"];
      const merged = estMergedBands(t0, t1, eChans);
      for (let i = 0; i < merged.length; i++) {
        const b = merged[i];
        const lx = Math.max(EXP_PAD.l, X(b.s)), rx = Math.min(EXP_PAD.l + pw, X(b.e));
        const bw = rx - lx;
        if (bw < 0.75) continue;
        ctx.fillStyle = b.fill; ctx.fillRect(lx, EXP_PAD.t, bw, ph);
        ctx.fillStyle = b.bar;  ctx.fillRect(lx, EXP_PAD.t, bw, 2);
        if (estMethod && bw >= Math.max(44, b.label.length * 6.4 + 10) && (!estFit || lx < EXP_PAD.l + pw - 155)) {
          ctx.fillStyle = b.txt;
          ctx.textAlign = "left";
          ctx.textBaseline = "top";
          ctx.font = "600 10px Inter, Roboto, system-ui, sans-serif";
          ctx.fillText(b.label, lx + 4, EXP_PAD.t + 4);
        }
      }
    }
    if (geo && !geo.loading) {
      ctx.globalCompositeOperation = "screen";
      ctx.lineJoin = "round";
      // Same stroke widths as the dashboard charts (gain 1.8, totals/gap 2).
      ctx.lineWidth = spec.kind === "gain" ? 1.8 : 2;
      lines.forEach((ln, si) => {
        ctx.strokeStyle = ln.color;
        ctx.beginPath();
        let pen = false;
        if (geo.raw) {
          const a = geo.pts[si];
          for (let k = 0; k < a.length; k++) {
            const v = a[k];
            if (v !== v) { pen = false; continue; }
            const x = X(REAL_DATA_START_MS + (geo.i0 + k) * 1000), y = Y(v);
            if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
          }
        } else {
          const { cmn, cmx } = geo.out[si];
          let last = 0;
          for (let c = 0; c < geo.cols; c++) {
            if (cmn[c] !== cmn[c]) { pen = false; continue; }
            const x = EXP_PAD.l + c + 0.5, yTop = Y(cmx[c]), yBot = Y(cmn[c]);
            if (!pen) { ctx.moveTo(x, yTop); ctx.lineTo(x, yBot); last = yBot; pen = true; continue; }
            if (Math.abs(last - yTop) <= Math.abs(last - yBot)) { ctx.lineTo(x, yTop); ctx.lineTo(x, yBot); last = yBot; }
            else { ctx.lineTo(x, yBot); ctx.lineTo(x, yTop); last = yTop; }
          }
        }
        ctx.stroke();
      });
      ctx.globalCompositeOperation = "source-over";
    }
    if (estFit && !spec.excess && (spec.kind === "gain" || spec.kind === "subs")) {
      const fChans = chan === "pdp" ? ["pdp"] : chan === "ts" ? ["ts"] : ["pdp", "ts"];
      const lbMsExp = Math.max(1000, (spec.lbSec || 60) * 1000);
      const perMinDivExp = (spec.kind === "gain" && spec.perMin && (spec.lbSec || 0) > 60) ? (spec.lbSec / 60) : 1;
      const drawPoly = (pts, color, width, dash, alpha) => {
        if (!pts || pts.length < 2) return;
        ctx.save();
        ctx.strokeStyle = color; ctx.lineWidth = width; ctx.globalAlpha = alpha;
        ctx.setLineDash(dash);
        ctx.beginPath();
        let pen = false;
        for (let k = 0; k < pts.length; k++) {
          const px = X(pts[k][0]), py = Y(pts[k][1]);
          if (!isFinite(px) || !isFinite(py)) { pen = false; continue; }
          if (pen) ctx.lineTo(px, py); else { ctx.moveTo(px, py); pen = true; }
        }
        ctx.stroke();
        ctx.restore();
      };
      let badgeRow = 0;
      fChans.forEach((ch) => {
        const color = ch === "pdp" ? "#fde047" : "#5eead4";
        const curves = spec.kind === "gain"
          ? computeEstFitGain(ch, t0, t1, lbMsExp, perMinDivExp, !!spec.strip, { exactEverySec: !!(geo && geo.raw), maxPts: Math.round(pw) })
          : computeEstFitSubs(ch, t0, t1, Math.round(pw));
        let best = null;
        curves.forEach((c) => {
          drawPoly(c.prePts, color, 1.3, [2, 4], 0.45);
          drawPoly(c.postPts, color, 1.3, [2, 4], 0.45);
          drawPoly(c.inPts, color, 1.8, [5, 4], 0.92);
          // Mark detected interior anchor boundaries + per-segment multiplier labels in ChartExplorer
          if (c.kind === "linear" && c.rate != null) {
            const isPdp = ch === "pdp";
            const yLbl = isPdp ? (EXP_PAD.t + 18) : (EXP_PAD.t + ph - 18);
            const lx = Math.max(EXP_PAD.l, X(c.spanS)), rx = Math.min(EXP_PAD.l + pw, X(c.spanE));
            const cxLbl = (lx + rx) / 2;
            if (rx - lx >= 44 && (!isPdp || cxLbl < EXP_PAD.l + pw - 165)) {
              ctx.save();
              ctx.font = "600 10px Inter, Roboto, system-ui, sans-serif";
              ctx.textAlign = "center";
              ctx.textBaseline = isPdp ? "top" : "bottom";
              ctx.fillStyle = color; ctx.globalAlpha = 0.88;
              ctx.fillText(`${c.rate.toFixed(2)}/s`, cxLbl, yLbl);
              ctx.restore();
            }
          } else if (c.segs && c.segs.length > 1) {
            const isPdp = ch === "pdp";
            const yLbl = isPdp ? (EXP_PAD.t + 18) : (EXP_PAD.t + ph - 18);
            const avgPx = (Math.min(EXP_PAD.l + pw, X(c.spanE)) - Math.max(EXP_PAD.l, X(c.spanS))) / c.segs.length;
            const lineAlpha = avgPx >= 28 ? 0.38 : 0.18;
            ctx.save();
            ctx.font = "600 10px Inter, Roboto, system-ui, sans-serif";
            ctx.textAlign = "center";
            ctx.textBaseline = isPdp ? "top" : "bottom";
            c.segs.forEach((sg, si) => {
              if (si > 0 && sg.sMs > t0 && sg.sMs < t1) {
                const ax = Math.round(X(sg.sMs)) + 0.5;
                ctx.strokeStyle = color; ctx.globalAlpha = lineAlpha; ctx.lineWidth = 1; ctx.setLineDash([2, 3]);
                ctx.beginPath(); ctx.moveTo(ax, EXP_PAD.t); ctx.lineTo(ax, EXP_PAD.t + ph); ctx.stroke();
              }
              const lx = Math.max(EXP_PAD.l, X(sg.sMs)), rx = Math.min(EXP_PAD.l + pw, X(sg.eMs));
              const cxLbl = (lx + rx) / 2;
              if (rx - lx >= 38 && (!isPdp || cxLbl < EXP_PAD.l + pw - 165)) {
                ctx.fillStyle = color; ctx.globalAlpha = 0.85;
                ctx.fillText(`${sg.a.toFixed(sg.a >= 2 ? 1 : 2)}x`, cxLbl, yLbl);
              }
            });
            ctx.restore();
          }
          const visDur = Math.min(c.spanE, t1) - Math.max(c.spanS, t0);
          if (!best || visDur > best.visDur) best = { ...c, visDur };
        });
        if (best) {
          const mStr = best.kind === "linear" && best.rate != null
            ? ` ${best.rate.toFixed(2)}/s`
            : (best.mult != null ? ` ${best.mult.toFixed(best.mult >= 2 ? 1 : 2)}x` : "");
          const lbl = `--- ${ch === "pdp" ? "PDP" : "TS"} ${best.kind}${mStr}` + (best.r != null ? ` r=${best.r.toFixed(2)}` : "");
          ctx.save();
          ctx.font = "600 11px Inter, Roboto, system-ui, sans-serif";
          ctx.textAlign = "right"; ctx.textBaseline = "top";
          ctx.fillStyle = color;
          ctx.fillText(lbl, EXP_PAD.l + pw - 8, EXP_PAD.t + 8 + badgeRow * 15);
          ctx.restore();
          badgeRow++;
        }
      });
    }
    // Dotted audit lines only while zoomed in to <= EXP_AUDIT_MARK_MAX_MS (7 days) of view.
    if (auditMarks && t1 - t0 <= EXP_AUDIT_MARK_MAX_MS) {
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 4]);
      ctx.globalAlpha = 0.45;
      for (const a of auditAll) {
        if (a.ms < t0 || a.ms > t1) continue;
        const x = Math.round(X(a.ms)) + 0.5;
        ctx.strokeStyle = a.channel === "pdp" ? d.PDP : d.TS;
        ctx.beginPath(); ctx.moveTo(x, EXP_PAD.t); ctx.lineTo(x, EXP_PAD.t + ph); ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.setLineDash([]);
    }
    if (curTime >= t0 && curTime <= t1) {
      const x = Math.round(X(curTime)) + 0.5;
      ctx.strokeStyle = "rgba(245,197,66,0.8)";
      ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.moveTo(x, EXP_PAD.t); ctx.lineTo(x, EXP_PAD.t + ph); ctx.stroke();
      ctx.setLineDash([]);
    }
    if (hover && hoverVals) {
      const x = X(hover.t);
      ctx.strokeStyle = "rgba(226,229,235,0.35)";
      ctx.beginPath(); ctx.moveTo(x, EXP_PAD.t); ctx.lineTo(x, EXP_PAD.t + ph); ctx.stroke();
      hoverVals.forEach((v, si) => {
        if (v == null) return;
        ctx.fillStyle = lines[si].color;
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(x, Y(v), 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      });
    }
    ctx.restore();
  });

  const onMove = (e) => {
    if (dragRef.current) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left - EXP_PAD.l;
    if (x < 0 || x > pw) { setHover(null); return; }
    const [t0, t1] = view;
    const rawT = t0 + x / pw * (t1 - t0);
    setHover({ t: Math.round(rawT / 1000) * 1000, rawT, x: x + EXP_PAD.l });
  };
  const zoomTo = (sec) => {
    const [t0, t1] = view;
    const c = (curTime >= t0 && curTime <= t1) ? curTime : (t0 + t1) / 2;
    setView(_expShift(c - sec * 500, sec * 1000));
  };
  const resetView = () => setView(_expShift(spec.t0, spec.t1 - spec.t0));
  const btn = (active) => ({ ...miniTogBtn(active), fontSize: 11, padding: "2px 8px" });

  let tip = null;
  if (hover && hoverVals) {
    const dt = _expLocal(hover.t);
    const label = _MON3[dt.getUTCMonth()] + " " + dt.getUTCDate() + ", " + dt.getUTCFullYear() + "  " +
      _p2(dt.getUTCHours()) + ":" + _p2(dt.getUTCMinutes()) + ":" + _p2(dt.getUTCSeconds()) + " " + _dispTzLabel(hover.t);
    const flip = hover.x > size.w - 240;
    tip = (
      <div style={{ position: "absolute", top: EXP_PAD.t + 8, left: flip ? undefined : hover.x + 14, right: flip ? size.w - hover.x + 14 : undefined, background: "#1e2130", border: "1px solid " + d.BORDER, padding: "8px 12px", fontSize: 12, pointerEvents: "none", whiteSpace: "nowrap" }}>
        <div style={{ color: d.DIM, marginBottom: 4 }}>{label}</div>
        {hoverVals.map((v, i) => (
          <div key={i} style={{ color: lines[i].color, fontWeight: 600 }}>
            {lines[i].name}: {v == null ? "—" : (spec.kind !== "subs" && v >= 0 ? "+" : "") + Math.round(v).toLocaleString()}
          </div>
        ))}
        {(estCharts || estFit) && (() => {
          const eChans = spec.kind === "gap" ? ["pdp", "ts"] : chan === "pdp" ? ["pdp"] : chan === "ts" ? ["ts"] : ["pdp", "ts"];
          const rows = eChans.map(ch => {
            const k = estMethodAt(hover.t, ch);
            return k ? <div key={"est-"+ch} style={{ color: "#f59e0b", fontSize: 11, marginTop: 2 }}>{(ch === "pdp" ? "PDP" : "T-S") + " " + fmtEstTag(k, estMethod)}</div> : null;
          }).filter(Boolean);
          return rows.length ? rows : null;
        })()}
        {_auditRows(hoverAudits, d)}
      </div>
    );
  }
  const spanSec = (view[1] - view[0]) / 1000;
  const resLabel = !geo ? "" : geo.secPerPx <= 1 ? "every second" : geo.secPerPx <= EXP_BASE ? "every second (" + _expFmtSpan(geo.secPerPx) + "/px)" : "min/max per px (" + _expFmtSpan(geo.secPerPx) + "/px)";

  return (
    <div style={{ background: d.CARD, border: "1px solid " + d.BORDER, flex: 1, minWidth: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "12px 16px 8px 16px", flexWrap: "wrap" }}>
        {charts && onPickChart
          ? <select value={chartKey} onChange={e => { onPickChart(e.target.value); e.target.blur(); }}
              style={{ background: d.CARD, color: d.TEXT, fontWeight: 700, fontSize: 17, fontFamily: "inherit", border: "1px solid " + d.BORDER, padding: "2px 6px", cursor: "pointer", outline: "none" }}>
              {charts.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          : <span style={{ color: d.TEXT, fontWeight: 700, fontSize: 17 }}>{spec.title}</span>}
        {lines.map((l) => (
          <span key={l.name} style={{ color: d.DIM, fontSize: 12 }}>
            <span style={{ display: "inline-block", width: 12, height: 3, background: l.color, marginRight: 6, verticalAlign: "middle" }}/>{l.name}
          </span>
        ))}
        <span style={{ color: d.TEXT, fontSize: 13, fontVariantNumeric: "tabular-nums" }}>{_expFmtRange(view[0], view[1])}</span>
        {dev && <span style={{ color: d.DIM, fontSize: 11 }}>{_expFmtSpan(spanSec) + " window · " + resLabel}</span>}
        <div style={{ flex: 1 }}/>
        {EXP_PRESETS.map(([lbl, sec]) => <button key={lbl} onClick={() => zoomTo(sec)} style={btn(Math.abs(spanSec - sec) < sec * 0.02)}>{lbl}</button>)}
        <button onClick={() => setView([REAL_DATA_START_MS, REAL_DATA_END_MS])} style={btn(spanSec * 1000 >= EXP_MAX_SPAN - 1000)}>All</button>
        <button onClick={resetView} style={btn(false)}>Reset</button>
        <button onClick={onClose} style={{ ...btn(false), color: "#aaa", marginLeft: 6 }} title="Close (Esc)">{"✕"}</button>
      </div>
      <div
        ref={wrapRef}
        onMouseDown={(e) => { if (e.button !== 0) return; dragRef.current = { x: e.clientX, v: view }; setDragging(true); setHover(null); }}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
        onDoubleClick={(e) => {
          // Seek playback to the double-clicked second.
          const r = e.currentTarget.getBoundingClientRect();
          const x = e.clientX - r.left - EXP_PAD.l;
          if (!onSeek || x < 0 || x > pw) return;
          const [t0, t1] = view;
          onSeek(Math.round((t0 + x / pw * (t1 - t0)) / 1000) * 1000);
        }}
        style={{ flex: 1, minHeight: 0, position: "relative", cursor: dragging ? "grabbing" : "crosshair", userSelect: "none" }}>
        <canvas ref={canvasRef} style={{ position: "absolute", left: 0, top: 0, width: size.w, height: size.h }}/>
        {tip}
        {(!ready || (geo && geo.loading)) && (
          <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", color: d.DIM, fontSize: 13, pointerEvents: "none" }}>
            {!ready ? "Waiting for data…" : "Building full-dataset index…"}
          </div>
        )}
        <div style={{ position: "absolute", right: EXP_PAD.r + 4, bottom: EXP_PAD.b + 6, color: "#555b70", fontSize: 10, pointerEvents: "none" }}>
          {"scroll to zoom · drag to pan · double-click to jump there"}
        </div>
      </div>
    </div>
  );
};

// LAYOUT: Dashboard chart helper - see LAYOUTS.md
const DashTooltip =({active,payload,label,fmtMode,dc,flare,flareDark,audits,auditTol}) => {
  if (!active||!payload?.length) return null;
  const d = dc || DC;
  const useLightBg = flare && !flareDark;
  const bg = useLightBg ? "#ffffff" : "#1e2130";
  const shadow = useLightBg ? "0 2px 8px rgba(0,0,0,0.08)" : "none";
  const dt = new Date(label + _getDisplayOffset(label) * 3600000);
  const datePart = dt.toLocaleDateString("en-US",{timeZone:"UTC",month:"short",day:"numeric"});
  const timePart = dt.toLocaleTimeString("en-US",{timeZone:"UTC",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false});
  return (
    <div style={{background:bg,border:"1px solid "+d.BORDER,borderRadius:flare?6:0,padding:"8px 12px",fontSize:12,boxShadow:shadow}}>
      <div style={{color:d.DIM,marginBottom:4}}>{datePart+" "+timePart}</div>
      {payload.map((p,i)=>(
        <div key={i} style={{color:p.color,fontWeight:600}}>{p.name}: {fmt(p.value,fmtMode)}</div>
      ))}
      {audits && _auditRows(audits.filter(a => Math.abs(a.ms - label) <= auditTol), d)}
    </div>
  );
};

// LAYOUT: Dashboard PDP/TS milestone - see LAYOUTS.md
const DashMilestone = ({pdpSubs,tsSubs,pdpDaily,tsDaily,curTime:ct,dc,flare,flareDark,duration=0,seekToken=0,defaultLayout=false,raceBox=false}) => {
  const pdpDisp = pdpSubs ?? null;
  const tsDisp  = tsSubs  ?? null;
  const d = dc || DC;
  // Colors: only "light Flare" uses the washed-out pastel palette. Dark Flare
  // shares the original dark-on-dark treatment with non-Flare mode since both
  // sit on dark backgrounds.
  const useLightColors = flare && !flareDark;
  const barBg = useLightColors ? "#eef2f6" : "#1e2130";
  const pdpGradStart = useLightColors ? "#cfe1ff" : "#1e3a5f";
  const tsGradStart = useLightColors ? "#ffd5d5" : "#5f1e1e";
  const barLabelColor = useLightColors ? "#212529" : "#fff";
  const barLabelShadow = useLightColors ? "none" : "0 1px 3px rgba(0,0,0,0.6)";

  // Flare-only compact sizing. Dark mode keeps the original calibration; Flare
  // shrinks every metric (outer padding, header, bar height, in-bar label size,
  // side padding, ETA row) by roughly 20-30 % so the milestone block occupies
  // less vertical real estate in the lighter layout.
  const u = n => `calc(${n} * var(--u, 0.69px))`;
  const pad       = flare ? "4px 0 5px"   : `${u(6)} 0 ${u(9)}`;
  const headerFs  = flare ? 8             : u(13);
  const headerMb  = flare ? 3             : u(5);
  const barH      = flare ? "12px"        : u(23);
  const barFs     = flare ? 9             : u(raceBox ? 17 : 15);
  const barSide   = flare ? 6             : u(11);
  const etaPad    = flare ? "3px 6px 0"   : `${u(5)} ${u(11)} 0`;
  const etaFs     = flare ? 8             : u(13);

  const nextMs=(v)=>Math.ceil(v/1e6)*1e6;
  const prevMs=(v)=>Math.floor(v/1e6)*1e6;
  const etaDate=(subs,daily)=>{
    if(subs==null||daily==null||daily<=0)return null;
    const rem=nextMs(subs)-subs;
    if(rem<=0)return null;
    return new Date(ct+(rem/daily)*86400000);
  };
  const fmtEta=(dt)=>{
    if(!dt)return"\u2014";
    const ts=dt.getTime();
    const etOff=_getDisplayOffset(ts);
    const d=new Date(ts+etOff*3600000);
    const mon=d.toLocaleDateString("en-US",{timeZone:"UTC",month:"short",day:"numeric"});
    const hr=d.getUTCHours();
    return mon+" "+(hr%12||12)+(hr<12?"am":"pm")+" "+_dispTzLabel(ts);
  };
  const renderBar=(label,val,color,gradStart,roundTop)=>{
    const next=val!=null?nextMs(val):null;
    const prev=val!=null?prevMs(val):null;
    const pct=val!=null&&next!==prev?((val-prev)/(next-prev))*100:0;
    const radius=roundTop?"8px 8px 0 0":"0 0 8px 8px";
    return (
      <div style={{background:barBg,borderRadius:radius,height:barH,overflow:"hidden",width:"100%",position:"relative"}}>
        <div style={{width:"100%",height:"100%",borderRadius:radius,background:`linear-gradient(90deg,${gradStart},${color})`,boxShadow:flare?`0 0 8px ${color}4d`:undefined,transformOrigin:"left",transform:`scaleX(${pct/100})`,transition:duration?`transform ${duration}ms linear`:undefined}}/>
        <div style={{position:"absolute",top:0,left:barSide,height:"100%",display:"flex",alignItems:"center",fontSize:barFs,fontWeight:700,color:barLabelColor,textShadow:barLabelShadow}}>
          {label} -> {next!=null?(next/1e6).toFixed(0)+"M":"\u2014"}
        </div>
        <div style={{position:"absolute",top:0,right:barSide,height:"100%",display:"flex",alignItems:"center",fontSize:barFs,fontWeight:600,color:barLabelColor,textShadow:barLabelShadow,fontVariantNumeric:"tabular-nums"}}>
          {(Math.floor(pct * 10) / 10).toFixed(1)}%
        </div>
      </div>
    );
  };
  const pdpEta=etaDate(pdpSubs,pdpDaily), tsEta=etaDate(tsSubs,tsDaily);
  const pdpNext=pdpSubs!=null?nextMs(pdpSubs):null, tsNext=tsSubs!=null?nextMs(tsSubs):null;

  if (defaultLayout) {
    const altBarH = 10;
    const rows = [
      {name:"PewDiePie", val:pdpDisp, color:d.PDP, gradStart:pdpGradStart, eta:pdpEta, next:pdpNext},
      {name:"T-Series",  val:tsDisp,  color:d.TS,  gradStart:tsGradStart,  eta:tsEta,  next:tsNext},
    ];
    return (
      <div style={{padding:"2px 0",flexShrink:0}}>
        <div style={{fontSize:9,color:d.TEXT,textAlign:"center",marginBottom:5}}>Progress to Next Milestone</div>
        {rows.map(({name,val,color,gradStart,eta,next},i)=>{
          const prev=val!=null?prevMs(val):null;
          const pct=val!=null&&next!==prev?((val-prev)/(next-prev))*100:0;
          return (
            <div key={name} style={{display:"flex",alignItems:"center",gap:8,marginBottom:i===0?5:0}}>
              <div style={{minWidth:120,fontSize:11,fontWeight:700,color:d.TEXT,whiteSpace:"nowrap",flexShrink:0}}>
                <span style={{color}}>{name}</span>{" to "}{next!=null?(next/1e6).toFixed(0)+"M":"-"}
              </div>
              <div style={{flex:1,height:altBarH,background:barBg,borderRadius:altBarH/2,overflow:"hidden",position:"relative",minWidth:0,outline:"1px solid rgba(255,255,255,0.4)"}}>
                <div style={{width:"100%",height:"100%",borderRadius:altBarH/2,background:`linear-gradient(90deg,${gradStart},${color})`,transformOrigin:"left",transform:`scaleX(${pct/100})`,transition:duration?`transform ${duration}ms linear`:undefined}}/>
                <div style={{position:"absolute",top:0,right:6,height:"100%",display:"flex",alignItems:"center",fontSize:9,fontWeight:600,color:barLabelColor,textShadow:barLabelShadow,fontVariantNumeric:"tabular-nums"}}>
                  {(Math.floor(pct*10)/10).toFixed(1)}%
                </div>
              </div>
              <div style={{minWidth:100,fontSize:10,color:d.TEXT,textAlign:"left",flexShrink:0,whiteSpace:"nowrap",fontVariantNumeric:"tabular-nums"}}>
                {fmtEta(eta)}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  // Alt V2: no heading, short names and larger text; the finish dates are under the bars as in Alt.
  if (raceBox) return (
    <div style={{whiteSpace:"nowrap"}}>
      {renderBar("PDP",pdpDisp,d.PDP,pdpGradStart,true)}
      {renderBar("T-S",tsDisp,d.TS,tsGradStart,false)}
      <div style={{display:"flex",justifyContent:"space-between",paddingTop:u(5),fontSize:u(15),fontVariantNumeric:"tabular-nums"}}>
        {[["PDP",d.PDP,pdpNext,pdpEta],["T-S",d.TS,tsNext,tsEta]].map(([name,color,next,eta])=>(
          <span key={name} style={{color}}>{name} to {next!=null?(next/1e6).toFixed(0)+"M":"\u2014"} by: <span style={{color:d.TEXT,fontWeight:600}}>{fmtEta(eta)}</span></span>
        ))}
      </div>
    </div>
  );

  return (
    <div style={{padding:pad,flexShrink:0,whiteSpace:"nowrap"}}>
      <div style={{fontSize:headerFs,color:d.TEXT,textAlign:"center",marginBottom:headerMb}}>Progress to Next Milestone</div>
      {renderBar("PDP",pdpDisp,d.PDP,pdpGradStart,true)}
      {renderBar("T-S",tsDisp,d.TS,tsGradStart,false)}
      <div style={{display:"flex",justifyContent:"space-between",gap:u(10),padding:etaPad,fontSize:etaFs,fontVariantNumeric:"tabular-nums"}}>
        <span style={{color:d.PDP}}>PewDiePie to {pdpNext!=null?(pdpNext/1e6).toFixed(0)+"M":"\u2014"} by: <span style={{color:d.TEXT,fontWeight:600}}>{fmtEta(pdpEta)}</span></span>
        <span style={{color:d.TS}}>T-Series to {tsNext!=null?(tsNext/1e6).toFixed(0)+"M":"\u2014"} by: <span style={{color:d.TEXT,fontWeight:600}}>{fmtEta(tsEta)}</span></span>
      </div>
    </div>
  );
};


const TIMEZONES = [
  {flag:"\ud83c\uddfa\ud83c\uddf8",getOffset:_getEasternOffset,label:"EST"},
  {flag:"\ud83c\uddec\ud83c\udde7",getOffset:_getUKOffset,label:"GMT"},
  {flag:"\ud83c\uddee\ud83c\uddf3",getOffset:()=>5.5,label:"IST"},
];
const fmtTZ = (ts,offsetHours) => {
  const d = new Date(ts+offsetHours*3600000);
  return d.toLocaleTimeString("en-US",{timeZone:"UTC",hour:"2-digit",minute:"2-digit",hour12:false})
    +" "+d.toLocaleDateString("en-US",{timeZone:"UTC",weekday:"short",month:"short",day:"numeric"});
};

// Rolling gain chart configs: [lookbackHours, chartSpanHours, label, stepMs]
// stepMs: negative = tick multiplier (resolved as |n| * rtPeriodSec * 2000);
//         positive = fixed ms; null = RAW hourly
const GAIN_CHARTS = [
  [1/60, 10/60, "1min Gain / 10min", -1],
  [10/60, 1,    "10min Gain / 1hr",  -5],
  [1,    24,    "1hr Gain / 24hr",   300000],
  [12,   7*24,  "12hr Gain", 1800000],
  [24,   14*24, "24hr Gain", null],
  [48,   30*24, "48hr Gain", null],
  [1/60, 1,     "1min Gain / 1hr",   -1],   // index 6: Default layout
  [1/3600, 1/60, "1s Gain / 1min",   -0.5], // index 7: per-second mode (1s gain, 1min span, ~1s step)
  [5/60, 1,     "5min Gain / 1hr",   -5],   // index 8: 5min lookback (toggle from ci=1)
  [5/3600, 1/60, "5s Gain / 1min",   -0.5], // index 9: per-second mode, 5s lookback (Default layout toggle)
  [10/3600, 1/60, "10s Gain / 1min", -0.5], // index 10: per-second mode, 10s lookback (Default layout toggle)
];

// Chart Explorer chart picker: every chart the Explorer can show.
const _expGainTitle = (lbSec) => (lbSec < 60 ? lbSec + "s" : lbSec < 3600 ? (lbSec / 60) + "min" : (lbSec / 3600) + "hr") + " Gain";
const EXP_CHARTS = [
  { kind: "subs", title: "Total Subscribers" },
  { kind: "gap", title: "Subscriber Gap" },
  ...[1, 5, 10, 60, 300, 600, 3600, 43200, 86400, 172800].map(lbSec => ({ kind: "gain", lbSec, title: _expGainTitle(lbSec) })),
];
const _expChartKey = (c) => c.kind === "gain" ? "gain" + c.lbSec : c.kind;


// - FOOBAR2000-STYLE SPECTRUM ANALYZER -
// 20 logarithmic frequency bars animated by a synthetic EDM
// excitation model. No real FFT - perceptually plausible stand-in
// driven by a rAF loop. The loop is only installed while `playing`
// is true, so pausing freezes the bars at their last state; on
// resume the internal song time continues from where it left off.
// `mult` scales both the beat rate and the envelope rates, so the
// animation speeds up/slows down with playback. Height is an
// integer pixel value in [1..SPEC_MAX_H]; the gradient is painted
// at a fixed SPEC_MAX_H background-size and anchored at the top so
// every bar shows white at its top and reveals more of the
// #1088FF endpoint only when it grows toward full height.
const SPEC_N_BARS = 20;
const SPEC_MAX_H = 19;
const SPEC_BPM = 128;

// 1D value noise + fBm. Used to shape slow section dynamics (loud
// vs quiet periods, bassy vs not), a persistent sub-bass rumble,
// and smooth per-bar jitter. Hash is deterministic - seeded only
// by coordinate - so noise is reproducible but not perceptibly
// periodic over the relevant timescale.
const _specHash = (n) => {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
};
const _specSmooth = (x) => x * x * (3 - 2 * x);
const _specValueNoise = (t) => {
  const i = Math.floor(t);
  const f = t - i;
  const a = _specHash(i);
  const b = _specHash(i + 1);
  return a + (b - a) * _specSmooth(f);
};
// fBm: 3 octaves. Output is in [0..1] after normalization.
const _specFbm = (t) => {
  const v = _specValueNoise(t) * 0.5
          + _specValueNoise(t * 2) * 0.25
          + _specValueNoise(t * 4) * 0.125;
  return v / 0.875;
};

// LAYOUT: SocialBlade chrome - see LAYOUTS.md
const SpectrumAnalyzer = React.memo(({ playing = true, mult = 1, live = false, analyserRef = null, freqDataRef = null }) => {
  const [heights, setHeights] = useState(() => new Array(SPEC_N_BARS).fill(0));
  const stateRef = useRef({
    t: 0,                                // internal song time (s)
    last: 0,                             // prior rAF timestamp (ms)
    beatPhase: 0,                        // accumulated beats since mount;
                                         // integrated from a time-varying
                                         // BPM so tempo can drift without
                                         // discontinuities at beat boundaries
    h: new Array(SPEC_N_BARS).fill(0),   // smoothed bar heights 0..1
  });
  const rafRef = useRef(null);

  useEffect(() => {
    if (!playing) return;
    const tick = (now) => {
      const s = stateRef.current;
      if (!s.last) s.last = now;
      // Clamp dt to avoid huge jumps after tab-switches / GC pauses.
      const dt = Math.min(0.1, (now - s.last) / 1000);
      s.last = now;
      const speed = mult > 0 ? mult : 1;
      s.t += dt * speed;

      const t = s.t;

      // - Time-varying BPM & beat-phase integration -
      // BPM drifts on a very slow fBm (~60 s period) through a range
      // covering common EDM tempos. A single accumulator `beatPhase`
      // integrates the instantaneous BPM each frame, so tempo can
      // change continuously without breaking beat-grid continuity -
      // the instant before and after a BPM shift, the visualizer is
      // still at the same position within its current beat.
      const bpm = 105 + 45 * _specFbm(t * 0.016 + 1783.5);   // 105..150
      const T  = 60 / bpm;                                   // beat period (s)
      const T8 = T / 2;                                      // 8th-note period
      s.beatPhase += dt * speed * bpm / 60;
      const beatFrac = s.beatPhase - Math.floor(s.beatPhase);          // [0,1)
      const halfFrac = s.beatPhase * 2 - Math.floor(s.beatPhase * 2);  // [0,1)
      const barBeats = s.beatPhase - Math.floor(s.beatPhase / 4) * 4;  // [0,4)

      // - Breakdown gate -
      // A very slow noise thresholded near its peak -> rare, clearly
      // delimited "intermission" sections where drums and bass drop
      // out, leaving only lead + pad + spectral noise. `breakdown`
      // is 0 in normal play, ramps to 1 during a breakdown. The
      // threshold and multiplier are tuned so breakdowns occupy
      // roughly 10-15% of total playtime, in runs of ~3-8 s.
      const breakdownRaw = _specFbm(t * 0.022 + 1279.3) - 0.72;
      const breakdown = breakdownRaw > 0 ? Math.min(1, breakdownRaw * 8) : 0;
      const drumGain = 1 - breakdown;

      // - Section-level noise modulators (slow, fBm-driven) -
      // These shape the "which part of the song are we in" feel:
      // overall energy, how bass-heavy the mix is right now, how
      // loud the mids/highs sit, and how heavy each kick hits.
      // Time scales of 0.05-0.11 Hz give ~10-20 s sections.
      const energy   = 0.55 + 0.55 * _specFbm(t * 0.08);          // 0.55..1.10
      const bassMix  = 0.55 + 0.80 * _specFbm(t * 0.06 + 101.3);  // 0.55..1.35
      const midMix   = 0.60 + 0.60 * _specFbm(t * 0.11 + 237.7);  // 0.60..1.20
      const highMix  = 0.60 + 0.65 * _specFbm(t * 0.13 + 419.1);  // 0.60..1.25
      const kickHeft = 0.65 + 0.55 * _specFbm(t * 0.09 + 553.9);  // 0.65..1.20

      // - Per-instrument envelopes (0..1-ish, can briefly exceed) -
      // All drum/bass components are gated by `drumGain` so a
      // breakdown fully mutes them. Lead and pad are left untouched
      // - in a real EDM breakdown those layers carry the section.
      // Kick: 4-on-the-floor, sharp exponential decay each beat.
      const kickSince = beatFrac * T;
      const kick = Math.exp(-kickSince * 14) * kickHeft * drumGain;
      // Hi-hat: every 8th note; velocity varies per hit via a hash
      // keyed to the 8th-note index. Hats fade partly (not fully)
      // during breakdowns - many tracks keep a sparse hat pattern.
      const hatIdx = Math.floor(s.beatPhase * 2);
      const hatSince = halfFrac * T8;
      const hatVel = 0.55 + 0.45 * _specHash(hatIdx * 1.7);
      const hihat = Math.exp(-hatSince * 28) * 0.75 * hatVel * (1 - breakdown * 0.6);
      // Snare: peaks on beats 2 and 4 within the 4-beat bar.
      const bp = barBeats * T;
      const snare = Math.max(
        Math.exp(-Math.abs(bp - T    ) * 18),
        Math.exp(-Math.abs(bp - 3 * T) * 18),
      ) * 0.85 * drumGain;
      // Bass: sustained, lightly modulated; ducks slightly on kicks.
      const bass = (0.55 + 0.25 * Math.sin((kickSince / T) * Math.PI * 2))
                 * (1 - kick * 0.25)
                 * drumGain;
      // Lead: mid-tempo melodic wobble. Unaffected by breakdowns.
      const lead = 0.45 + 0.18 * Math.sin(t * 2.3) + 0.14 * Math.sin(t * 3.7 + 0.6);
      // Pad: slow atmospheric background. Unaffected by breakdowns.
      const pad  = 0.30 + 0.12 * Math.sin(t * 0.35) + 0.08 * Math.sin(t * 0.71 + 1.1);

      // - Sub-bass rumble + irregular womps (lowest bars) -
      const rumble = (0.35 + 0.60 * _specFbm(t * 1.7 + 731.2)) * drumGain;
      const wompRaw = _specFbm(t * 0.45 + 889.0) - 0.55;
      const womp = (wompRaw > 0 ? wompRaw * 2.2 : 0) * drumGain;

      // - Per-bar gaussian weights over bar index 0..19 -
      // Widths are intentionally tight so each instrument concentrates
      // on a few bars rather than smearing across a wide neighborhood.
      const gauss = (i, c, w) => Math.exp(-((i - c) * (i - c)) / (2 * w * w));
      const duck = 1 - kick * 0.35;   // sidechain-style mid/high duck

      // - Per-bar independent noise fields (decorrelates neighbors) -
      // `barAct`: slow-varying multiplier, uncorrelated across bars
      // (31.7 units apart in noise space ≫ correlation length), so at
      // any instant some bars are emphasized and others suppressed
      // even when the underlying instrument excitation is identical.
      // `barSting`: thresholded fast noise -> sparse, sharp per-bar
      // peaks that land on individual bars only, mimicking the way
      // real synth harmonics cause isolated bars to spike above
      // their neighbors.
      const barAct = new Array(SPEC_N_BARS);
      const barSting = new Array(SPEC_N_BARS);
      for (let i = 0; i < SPEC_N_BARS; i++) {
        barAct[i] = 0.35 + 1.35 * _specFbm(t * 0.35 + i * 31.7);
        const sRaw = _specFbm(t * 1.6 + i * 53.1) - 0.58;
        barSting[i] = sRaw > 0 ? sRaw * sRaw * 5.0 : 0;
      }

      const targets = new Array(SPEC_N_BARS);
      for (let i = 0; i < SPEC_N_BARS; i++) {
        let v = 0;
        v += kick   * gauss(i,  1.2, 1.2) * 1.20;
        v += rumble * gauss(i,  0.5, 1.3) * 0.60 * bassMix;
        v += womp   * gauss(i,  1.8, 1.2) * 0.85 * bassMix;
        v += bass   * gauss(i,  4.0, 1.7) * 0.90 * bassMix;
        v += snare  * gauss(i,  7.5, 1.8) * 0.85 * duck * midMix;
        v += lead   * gauss(i, 11.0, 2.4) * 0.70 * duck * midMix;
        v += hihat  * gauss(i, 16.5, 2.0) * 0.85 * duck * highMix;
        v += pad    * gauss(i, 11.0, 5.0) * 0.30 * midMix;

        // Per-bar activity multiplier - primary decorrelation source.
        v *= barAct[i];
        // Section-wide loud/quiet envelope.
        v *= energy;
        // Sparse per-bar stingers, additive so they can punch above
        // the gaussian-weighted baseline.
        v += barSting[i] * 0.45;
        // Strong smooth jitter via value noise, phase-offset per bar.
        v += (_specValueNoise(t * 9.0 + i * 17.3) - 0.5) * 0.35;

        // Gentle roll-off at the spectral extremes.
        const edge = Math.min(i, SPEC_N_BARS - 1 - i);
        if (edge < 2) v *= 0.75 + 0.25 * (edge / 2);
        targets[i] = v;
      }

      // No spatial smoothing: neighbor averaging was the main reason
      // adjacent bars tracked each other. Real foobar2000 spectra show
      // large bar-to-bar jumps, which a 1-2-1 kernel actively prevents.

      // - Real-audio override -
      // When a real track is playing, replace the procedural targets with
      // the actual FFT magnitude spectrum from the Web Audio AnalyserNode.
      // 20 bars are mapped log-spaced across the low/mid bins (top third of
      // the spectrum is mostly empty for music, so it is dropped). The
      // procedural block above still ran, but its targets are discarded here;
      // the temporal smoothing below then applies to the FFT targets too.
      if (live && analyserRef && analyserRef.current && freqDataRef && freqDataRef.current) {
        const an = analyserRef.current, data = freqDataRef.current, bins = data.length;
        an.getByteFrequencyData(data);
        // foobar2000: octave (log) distribution over 20..20000 Hz. Map those Hz
        // edges to FFT bins via the real sample rate, then log-space the 20 bars.
        const sr = (an.context && an.context.sampleRate) || 44100;
        const nyq = sr / 2;
        const hzToBin = (hz) => Math.max(1, Math.min(bins - 1, Math.round(hz / nyq * bins)));
        const minBin = hzToBin(20), maxBin = Math.max(minBin + 1, hzToBin(20000));
        for (let i = 0; i < SPEC_N_BARS; i++) {
          const b0 = Math.floor(minBin * Math.pow(maxBin / minBin, i / SPEC_N_BARS));
          let b1 = Math.floor(minBin * Math.pow(maxBin / minBin, (i + 1) / SPEC_N_BARS));
          if (b1 <= b0) b1 = b0 + 1;
          let sum = 0, c = 0;
          for (let b = b0; b < b1 && b < bins; b++) { sum += data[b]; c++; }
          // getByteFrequencyData already maps dB linearly across [minDecibels,
          // maxDecibels] -> [0,255]. With gamma 1.0 (foobar default) the bar
          // height IS that normalized value; no extra curve.
          targets[i] = c ? (sum / c) / 255 : 0;
        }
      }

      // - Temporal smoothing: fast attack, slow decay -
      const attack = 1 - Math.exp(-dt * speed * 45);
      const decay  = 1 - Math.exp(-dt * speed * 9);
      for (let i = 0; i < SPEC_N_BARS; i++) {
        const target = Math.max(0, Math.min(1, targets[i]));
        const cur = s.h[i];
        const k = target > cur ? attack : decay;
        s.h[i] = cur + (target - cur) * k;
      }

      setHeights(s.h.slice());
      rafRef.current = requestAnimationFrame(tick);
    };
    stateRef.current.last = 0;
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      stateRef.current.last = 0;
    };
  }, [playing, mult, live]);

  return (
    <div style={{
      position: "absolute",
      left: 360, top: 701,
      width: 89, height: SPEC_MAX_H,
      display: "flex", alignItems: "flex-end", gap: 1,
    }}>
      {heights.map((v, i) => {
        const h = Math.max(1, Math.round(v * SPEC_MAX_H));
        return (
          <div key={i} style={{
            flex: 1,
            height: h,
            // Gradient is sized to the full bar-strip height and anchored
            // at the top, so shorter bars reveal only the upper (whiter)
            // portion of the gradient; a full-height bar ends in #1088FF.
            background: "linear-gradient(to bottom, #ffffff, #1088FF)",
            backgroundSize: `100% ${SPEC_MAX_H}px`,
            backgroundPosition: "top",
            backgroundRepeat: "no-repeat",
          }}/>
        );
      })}
    </div>
  );
});

// Module-level cache for gap crossings - keyed by "noise:periodSec".
// Survives view switches so re-entering dashboard is instant.
const _gapCrossingsCache = new Map();

// - DATA MODE SWITCH (no page reload) -
// Builds the other mode's per-second buffer while the current one keeps playing, then in
// one step flips DATA_MODE, rebuilds the mode-dependent module data (_onAltScen blocks),
// drops caches built from the old data and installs the new buffer. The running app
// then just re-renders on the new data (_onAltSwapped): nothing is remounted, so
// counters, charts, open panels and playback carry on. (100M has its own timeline, so
// entering or leaving it also moves the playhead - see _onAltSwapped in the app.)
const _SMOOTH_FILE = 'every_second_counts_pvt.pvd.gz';

// Dev mode is local-only: start.bat / npm run dev serve on localhost.
const DEV_MODE_ALLOWED = typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname);
let _onAltSwapped = null;
let _altSwitchTarget = null;  // mode being switched to, while its buffer is built
async function _setDataMode(mode) {
  if (_altSwitchTarget !== null) { _altSwitchTarget = mode; return; }   // the running switch picks up the latest target
  if (mode === DATA_MODE) return;
  _altSwitchTarget = mode;
  const file = _realDataFile ?? _SMOOTH_FILE;   // keeps Raw mode if it is on
  let target = mode, buf = null;
  for (;;) {
    try { buf = await _fetchSeriesFor(file, target); } catch { buf = null; }
    if (_altSwitchTarget === target) break;
    target = _altSwitchTarget;   // toggled again meanwhile
    if (target === DATA_MODE) { _altSwitchTarget = null; _onAltSwapped?.(); return; }
  }
  _altSwitchTarget = null;
  if (!buf) { window.history.replaceState(null, '', _modePath(DATA_MODE)); _onAltSwapped?.(); return; }   // load failed: stay put
  DATA_MODE = target;
  ALT_SCEN = target === 'alt';
  DATA_100M = target === '100m';
  for (const fn of _altScenBlocks) fn();
  _CHAN_NOISE_CACHE.clear();
  _gapCrossingsCache.clear();
  ++_realDataGen;               // a load still in flight is now stale
  _realDataLoading = false;
  _installRealData(buf, file);
  _onAltSwapped?.();
}
// Alt Scenario dataset switch: loads the chosen export (in Alt mode right away, otherwise on the next switch to
// Alt), then installs it the way a mode switch does. A failed load keeps the current dataset.
async function _setAltDataset(id) {
  const next = ALT_DATASETS.find(d => d.id === id);
  if (!next || next === ALT_DS) return;
  const prev = ALT_DS;
  ALT_DS = next;
  try { localStorage.setItem('pvt_alt_ds', id); } catch {}
  if (!ALT_SCEN) return;
  const file = _realDataFile ?? _SMOOTH_FILE;
  let buf = null;
  try { buf = await _fetchSeriesFor(file, 'alt'); } catch { buf = null; }
  if (ALT_DS !== next || !ALT_SCEN) return;   // picked again or left Alt meanwhile
  if (!buf) { ALT_DS = prev; _onAltSwapped?.(); return; }
  for (const fn of _altScenBlocks) fn();
  _CHAN_NOISE_CACHE.clear();
  _gapCrossingsCache.clear();
  ++_realDataGen;
  _realDataLoading = false;
  _installRealData(buf, file);
  _onAltSwapped?.();
}
const _modePath = (mode) => _urlFor(mode, _urlHas('live'));
// DATA dropdown value: 'real', '100m' or 'scen:<export id>'. Switches to it (push: also adds a history entry with
// its URL; browser back/forward pass false). Returns false when it is already shown.
const _pickDataMode = (value, push = true) => {
  const cur = _altSwitchTarget ?? DATA_MODE;
  if (value.startsWith('scen:')) {
    const d = ALT_DATASETS.find(x => x.id === value.slice(5));
    if (!d || (cur === 'alt' && d === ALT_DS)) return false;
    _setAltDataset(d.id);   // sets ALT_DS now; loads it here only when Alt is already on
    if (push) window.history.pushState(null, '', _modePath('alt'));
    if (cur !== 'alt') _setDataMode('alt');
    return true;
  }
  if (value === cur) return false;
  if (push) window.history.pushState(null, '', _modePath(value));
  _setDataMode(value);
  return true;
};
// The URL's dropdown value.
const _urlDataValue = () => { const m = _urlMode(); return m === 'alt' ? 'scen:' + (_urlDataset() || ALT_DS).id : m; };
// localStorage key of the saved playhead: the real and Alt modes share one timeline, 100M has its own.
const _posKey = () => DATA_100M ? 'pos100m' : 'pos';

// Predict Overtake: ms until T-Series catches PewDiePie at the given subs/min rates
// (rounded, as the table shows them). Null if no overtake is ahead at those rates, or
// if it is more than a year away - such a prediction is ignored.
const OVERTAKE_MAX_MS = 365 * DAY_MS;
const overtakeInMs = (gap, pdpRate, tsRate) => {
  if (gap == null || pdpRate == null || tsRate == null || gap <= 0) return null;
  const pr = Math.round(pdpRate), tr = Math.round(tsRate);
  if (tr <= pr) return null;
  const ms = (gap / (tr - pr)) * 60000;
  return ms <= OVERTAKE_MAX_MS ? ms : null;
};

// - SETTINGS PANEL -
// A native popover (top layer, Esc and click-outside close it). Where anchor positioning is
// missing it sits at the top right instead of under its button.
const CFG_CSS = `
.cfg-panel { position:fixed; inset:90px 14px auto auto; margin:0; box-sizing:border-box; width:min(370px, calc(100vw - 28px)); max-height:calc(100dvh - 110px); overflow-y:auto; overscroll-behavior:contain;
  padding:14px 16px; background:#12151d; color:#e6e9f0; border:1px solid #323a4c; border-radius:14px; box-shadow:0 12px 40px rgb(0 0 0 / .6);
  font-size:13px; line-height:1.35; white-space:normal; color-scheme:dark; accent-color:#5b9be0;
  opacity:0; translate:0 -6px; transition:opacity .15s, translate .15s, display .15s allow-discrete, overlay .15s allow-discrete; }
.cfg-panel:popover-open { opacity:1; translate:0 0; }
@starting-style { .cfg-panel:popover-open { opacity:0; translate:0 -6px; } }
@media (prefers-reduced-motion: reduce) { .cfg-panel { translate:none; transition-duration:.01s; } @starting-style { .cfg-panel:popover-open { translate:none; } } }
@supports (position-area: block-end span-inline-start) {
  .cfg-panel { inset:auto; margin-block:8px; max-height:min(84dvh, 760px); position-area:block-end span-inline-start; position-try-fallbacks:flip-block, flip-inline, flip-block flip-inline; }
}
.cfg-head { display:flex; justify-content:space-between; align-items:center; font-size:15px; font-weight:600; color:#fff; }
.cfg-close { background:none; border:0; color:#aab2c2; font:inherit; min-width:28px; min-height:28px; border-radius:6px; cursor:pointer; }
.cfg-close:hover { background:#1a2535; color:#fff; }
.cfg-group { border:0; margin:12px 0 0; padding:0; min-width:0; }
.cfg-group legend { padding:0 0 2px; font-size:11px; font-weight:600; letter-spacing:.06em; text-transform:uppercase; color:#8fa3bd; }
.cfg-row { display:flex; justify-content:space-between; align-items:center; gap:16px; padding:7px 0; border-top:1px solid #232936; }
label.cfg-row:has(.cfg-switch:enabled) { cursor:pointer; }
.cfg-row:has(:disabled) { opacity:.45; }
.cfg-row small { display:block; font-size:11.5px; color:#97a0b0; }
.cfg-ctl { display:flex; align-items:center; gap:6px; flex:none; }
.cfg-row input[type=number] { width:60px; background:#0a0c14; color:#d5d9e2; border:1px solid #39445a; border-radius:5px; padding:4px 6px; font:inherit; }
.cfg-row input[type=range] { width:100px; }
.cfg-row output { min-width:30px; text-align:right; font-variant-numeric:tabular-nums; }
.cfg-switch { appearance:none; position:relative; margin:0; width:36px; height:20px; border-radius:10px; background:#4b5366; cursor:inherit; transition:background .15s; }
.cfg-switch::before { content:""; position:absolute; inset:2px auto auto 2px; width:16px; height:16px; border-radius:50%; background:#fff; transition:translate .15s; }
.cfg-switch:checked { background:#3f83d6; }
.cfg-switch:checked::before { translate:16px 0; }
@media (forced-colors: active) { .cfg-switch { appearance:auto; } .cfg-switch::before { content:none; } }
.cfg-choice { display:inline-flex; border:1px solid #39445a; border-radius:6px; overflow:hidden; }
.cfg-choice label { position:relative; padding:4px 10px; cursor:pointer; color:#aab2c2; }
.cfg-choice label + label { border-left:1px solid #39445a; }
.cfg-choice label:has(:checked) { background:#1e3050; color:#9fcdff; font-weight:600; }
.cfg-choice input { position:absolute; inset:0; margin:0; opacity:0; pointer-events:none; }
.cfg-panel :focus-visible, .cfg-choice label:has(:focus-visible) { outline:2px solid #9fcdff; outline-offset:-1px; }
.cfg-panel .cfg-switch:focus-visible { outline-offset:2px; }
.cfg-details { margin:12px 0 0; border-top:1px solid #232936; }
.cfg-details > summary { list-style:none; display:flex; align-items:center; gap:6px; padding:10px 0 4px; cursor:pointer; font-size:11px; font-weight:600; letter-spacing:.06em; text-transform:uppercase; color:#8fa3bd; user-select:none; }
.cfg-details > summary::-webkit-details-marker { display:none; }
.cfg-details > summary:hover { color:#d5e1f2; }
.cfg-details > summary::before { content:""; inline-size:10px; block-size:10px; flex-shrink:0; background-color:currentColor; mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Cpath d='M2 3.25L5 6.5L8 3.25' fill='none' stroke='%23000' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") no-repeat center / contain; rotate:-90deg; }
.cfg-details[open] > summary::before { rotate:0deg; }
.cfg-details-badge { margin-left:auto; font-size:11px; font-weight:600; letter-spacing:0; text-transform:none; color:#7b8599; }
.cfg-details-badge[data-on] { color:#9fcdff; }
.cfg-details::details-content { interpolate-size:allow-keywords; overflow:clip; contain:layout; }
.cfg-details:not([open])::details-content { block-size:0; }
@media (prefers-reduced-motion: no-preference) {
  .cfg-details > summary::before { transition:rotate .18s ease; }
  .cfg-details::details-content { transition:block-size .2s ease, content-visibility .2s ease allow-discrete; }
}
`;
// - PLAYBACK BAR -
// Plain groups, not role="toolbar": Space and the arrow keys are the player's shortcuts here.
const BAR_CSS = `
.pb { box-sizing:border-box; padding:8px 14px; background:#0e1118; border-bottom:1px solid #262c3a; color:#e6e9f0; color-scheme:dark;
  font-family:'Inter','Roboto',system-ui,-apple-system,'Segoe UI',sans-serif; font-size:13px; line-height:1.2; font-variant-numeric:tabular-nums; }
.pb-collapsed { padding:0; }
.pb-row { display:flex; align-items:center; flex-wrap:wrap; gap:8px 12px; white-space:nowrap; }
.pb-row + .pb-row { margin-top:8px; }
.pb-group { display:flex; align-items:center; gap:6px; }
.pb-field { display:flex; align-items:center; gap:8px; color:#9aa3b5; font-size:12px; }
.pb-end { display:flex; align-items:center; flex-wrap:wrap; gap:8px; margin-left:auto; }
.pb-sep { width:0; height:20px; border-left:1px solid #2b3242; }
.pb-btn, .pb-select, .pb-input { box-sizing:border-box; min-height:32px; border:1px solid #2b3242; border-radius:8px; background:#171b25; color:#c9d0dc; font:inherit; }
.pb-btn { display:inline-flex; align-items:center; justify-content:center; gap:7px; min-width:32px; padding:0 12px; cursor:pointer; }
.pb-btn[aria-pressed="true"] { background:#1f3358; border-color:#5b8fd8; color:#cfe2ff; font-weight:600; }
.pb-icon { padding:0; width:34px; }
.pb-ghost { background:none; border-color:transparent; color:#9aa3b5; }
.pb-play { width:40px; border-radius:999px; background:#e6e9f0; border-color:#e6e9f0; color:#0e1118; }
.pb-live::before { content:""; width:8px; height:8px; border-radius:50%; background:#6b7486; }
.pb-live[aria-pressed="true"] { background:#3a181c; border-color:#d9535d; color:#ffc9cc; }
.pb-live[aria-pressed="true"]::before { background:#ff5460; }
.pb-btn[data-mode="alt"] { background:#2a1c3a; border-color:#8a63b8; color:#dcbdfa; font-weight:600; }
.pb-btn[data-mode="100m"] { background:#2f2510; border-color:#a5843a; color:#f0cb7a; font-weight:600; }
.pb-btn[aria-busy="true"] { opacity:.6; }
.pb-select { padding:0 8px; cursor:pointer; }
.pb-input { padding:0 8px; }
.pb-num { width:54px; text-align:right; }
.pb-clock { min-width:168px; font-size:14px; font-weight:600; color:#fff; }
.pb-seg { display:inline-flex; gap:2px; padding:2px; background:#171b25; border:1px solid #2b3242; border-radius:9px; }
.pb-seg button { min-height:26px; padding:0 11px; border:0; border-radius:6px; background:none; color:#9aa3b5; font:inherit; cursor:pointer; }
.pb-seg button[aria-pressed="true"] { background:#32405c; color:#fff; font-weight:600; box-shadow:inset 0 0 0 1px #6b86b8; }
.pb-fps { width:48px; text-align:right; font-size:11px; color:#858ea1; }
.pb-keys { font-size:12px; color:#9aa3b5; }
.pb-keys kbd { display:inline-block; padding:1px 6px; margin-right:5px; border:1px solid #3a4458; border-radius:5px; background:#171b25; color:#c9d0dc; font:inherit; font-size:11px; }
.pb-keys span + span { margin-left:14px; }
.pb-seek { flex:1 1 260px; min-width:min(260px, 100%); }
.pb-steps { position:relative; display:flex; width:100px; }
.pb-steps i { position:absolute; top:50%; width:2px; height:4px; translate:-1px -50%; background:#0e1118; pointer-events:none; }
.pb-toggle { display:block; width:100%; height:18px; padding:0; border:0; background:none; color:#9aa3b5; line-height:0; cursor:pointer; }

/* --p: 0..1 progress, set by React with the value. */
.pb-range { --thumb:14px; --track:4px; --fill:#6ea8fe; --stop:calc(var(--p, 0) * (100% - var(--thumb)) + var(--thumb) / 2);
  appearance:none; box-sizing:border-box; width:100%; height:28px; margin:0; padding:0; border:0; border-radius:6px; background:transparent; cursor:pointer; }
.pb-range::-webkit-slider-runnable-track { height:var(--track); border-radius:99px; background:linear-gradient(to right, var(--fill) var(--stop), #626b80 var(--stop)); }
.pb-range::-webkit-slider-thumb { -webkit-appearance:none; appearance:none; width:var(--thumb); height:var(--thumb); margin-top:calc((var(--track) - var(--thumb)) / 2); border:0; border-radius:50%; background:#fff; }
.pb-range::-moz-range-track { height:var(--track); border-radius:99px; background:#626b80; }
.pb-range::-moz-range-progress { height:var(--track); border-radius:99px; background:var(--fill); }
.pb-range::-moz-range-thumb { width:var(--thumb); height:var(--thumb); border:0; border-radius:50%; background:#fff; }
.pb-seek .pb-range { --track:6px; --thumb:16px; display:block; }
@media (forced-colors: active) { .pb-range { appearance:auto; } .pb-btn[aria-pressed="true"], .pb-seg button[aria-pressed="true"] { border:2px solid Highlight; } }
:is(.pb-btn, .pb-select, .pb-input, .pb-range, .pb-toggle, .pb-seg button):focus-visible { outline:2px solid #8fbcff; outline-offset:2px; }
@media (hover: hover) {
  .pb-btn:hover { border-color:#4a566d; color:#fff; }
  .pb-play:hover { background:#fff; border-color:#fff; color:#0e1118; }
  .pb-ghost:hover { background:#1c212d; border-color:transparent; }
  .pb-seg button:hover, .pb-toggle:hover { color:#fff; }
}
@media (prefers-reduced-motion: no-preference) {
  .pb-btn, .pb-seg button { transition:background-color .12s, border-color .12s, color .12s; }
  .pb-live[aria-pressed="true"]::before { animation:pb-pulse 2s ease-in-out infinite; }
}
@keyframes pb-pulse { 50% { opacity:.35; } }
.pb-speed { gap:14px; flex-wrap:wrap; }
.pb-speed .pb-field > .pb-range { width:100px; }
@media (max-width: 1679px) { .pb-keys { display:none; } }
/* Tighter speed controls, so both rows still fit at 1280px. */
@media (max-width: 1400px) { .pb-speed { gap:10px; } .pb-speed .pb-steps, .pb-speed .pb-field > .pb-range { width:70px; } .pb-speed .pb-num { width:44px; } }
@media (max-width: 760px) { .pb-seek { order:1; flex-basis:100%; } .pb-end { margin-left:0; } }
@media (pointer: coarse) { .pb-btn, .pb-select, .pb-input { min-height:40px; } .pb-seg button { min-height:34px; } .pb-range { height:40px; } }
`;
const CfgGroup = ({ title, children }) => <fieldset className="cfg-group"><legend>{title}</legend>{children}</fieldset>;
const CfgRow = ({ label, hint, children }) => (
  <label className="cfg-row"><span>{label}{hint && <small>{hint}</small>}</span><span className="cfg-ctl">{children}</span></label>
);
const CfgSwitch = ({ label, hint, on, set, disabled = false }) => (
  <CfgRow label={label} hint={hint}><input type="checkbox" role="switch" className="cfg-switch" checked={on} disabled={disabled} onChange={() => set(v => !v)}/></CfgRow>
);
const CfgChoice = ({ label, value, set, options }) => (
  <div className="cfg-row" role="radiogroup" aria-label={label}><span>{label}</span><span className="cfg-choice">
    {options.map(([v, text]) => <label key={v}><input type="radio" name={"cfg-" + label} checked={value === v} onChange={() => set(v)}/>{text}</label>)}
  </span></div>
);

// Live-mode scheduled video in the SocialBlade center box (over the SB sub count).
// Scheduled videos in the SocialBlade center box, in Live or Dev mode. Each mounts hidden
// SB_LIVE_VIDEO_PRELOAD_MS before its ts (data time; Live maps the real clock to Oct-Dec 2018 /
// Jan-Sep 2019), plays muted to buffer, then at ts rewinds to the matching offset, unmutes and
// shows. Joining late starts at the matching offset. Hides when the video ends; cap is a safety bound.
const SB_LIVE_VIDEOS = [
  { id: 'IpEQtpnGp_I', ts: Date.UTC(2018, 11, 2, 20, 55, 27), capMs: 50 * 60 * 1000 },        // Dec 2 15:55:27 EST, Markiplier
  { id: 'eBlc9FN_2WY', ts: Date.UTC(2018, 11, 11, 20, 30, 52), capMs: (12 + 3) * 60 * 1000 },  // Dec 11 15:30:52 EST, 12m, TGFbro
  { id: 'PbavOFZn1uY', ts: Date.UTC(2019, 1, 3, 16, 48, 57), capMs: (38 + 3) * 60 * 1000 },    // Feb 3 11:48:57 EST, 38m
  { id: '71FLPvjHVj0', ts: Date.UTC(2019, 1, 3, 17, 7, 27), capMs: (84 + 3) * 60 * 1000 },    // Feb 3 12:07:27 EST, 1h 24m, replaces the one above
  { id: 'piZPFIhbMn8', ts: Date.UTC(2019, 1, 10, 16, 1, 29), capMs: (11 + 3) * 60 * 1000 },    // Feb 10 11:01:29 EST, 11m
  { id: 'RPctoi-Rt34', ts: Date.UTC(2019, 1, 10, 16, 40, 7), capMs: (3 + 3) * 60 * 1000 },     // Feb 10 11:40:07 EST, 3m
  { id: 'qNaC084uBak', ts: Date.UTC(2019, 1, 10, 16, 55, 8), capMs: (95 + 3) * 60 * 1000 },    // Feb 10 11:55:08 EST, 1h 35m
  { id: 'VJ5WN1ClqSA', ts: Date.UTC(2019, 1, 13, 16, 31, 58), capMs: (97 + 3) * 60 * 1000 },   // Feb 13 11:31:58 EST (2:24 in = 11:34:22), 1h 37m
  { id: 'pl8cagt9gK0', ts: Date.UTC(2019, 1, 17, 17, 10, 46), capMs: (114 + 3) * 60 * 1000 },  // Feb 17 12:10:46 EST, 1h 54m
  { id: 'sL3EcNr7CNc', ts: Date.UTC(2019, 1, 22, 17, 46, 23), capMs: (62 + 3) * 60 * 1000 },   // Feb 22 12:46:23 EST, 1h 02m
  { id: '_3gkW578EP4', ts: Date.UTC(2019, 2, 9, 16, 17, 22), capMs: (9 + 3) * 60 * 1000 },     // Mar 9 11:17:22 EST, 8m 40s
];
const SB_LIVE_VIDEO_PRELOAD_MS = 30 * 1000;

// Labelled events on the Dashboard charts: a faint yellow dotted line at ts (exact second),
// full opacity with its label while the chart is hovered. Add { ts, label } rows here.
const CHART_EVENTS = [
  { ts: Date.UTC(2018, 11, 2, 20, 55, 27),  label: "Markiplier: Won't Shut Up Until You Sub" },
  { ts: Date.UTC(2018, 11, 11, 20, 30, 52), label: 'TGFbro: Petrol Until You Sub' },
  { ts: Date.UTC(2019, 1, 3, 16, 48, 57),   label: 'DramaAlert: Emergency Broadcast stream' },
  { ts: Date.UTC(2019, 1, 3, 17, 7, 27),    label: 'PewDiePie: Fortnite stream' },
  { ts: Date.UTC(2019, 1, 10, 16, 1, 29),   label: 'PewDiePie: Roblox stream #1' },
  { ts: Date.UTC(2019, 1, 10, 16, 40, 7),   label: 'PewDiePie: Roblox stream #2' },
  { ts: Date.UTC(2019, 1, 10, 16, 55, 8),   label: 'PewDiePie: Roblox stream #3' },
  { ts: Date.UTC(2019, 1, 13, 16, 31, 58),  label: 'jacksepticeye: SUBSCRIBE TO PEWDIEPIE' },
  { ts: Date.UTC(2019, 1, 17, 17, 10, 46),  label: 'PewDiePie: Minecraft Christian Servers stream' },
  { ts: Date.UTC(2019, 1, 22, 17, 46, 23),  label: 'PewDiePie: Coolmath Games stream' },
  { ts: Date.UTC(2019, 2, 9, 16, 17, 22),   label: "MaximilianMus' betrayal" },
];
const CHART_EVENT_COLOR = '#f5c542';
// Event marker: faint dotted line (full on chart hover) with a wide invisible hit strip;
// hovering the strip shows the label horizontally at the top, on whichever side has room.
const _chartEventShape = (label, flip) => ({ x1, y1, y2, clipPath }) => (
  <g className="dash-evt">
    <line x1={x1} x2={x1} y1={y1} y2={y2} clipPath={clipPath} className="dash-evt-line"
      stroke={CHART_EVENT_COLOR} strokeWidth={1} strokeDasharray="2 3"/>
    <line x1={x1} x2={x1} y1={y1} y2={y2} clipPath={clipPath} className="dash-evt-hit" stroke="transparent" strokeWidth={12}/>
    <text x={flip ? x1 - 6 : x1 + 6} y={Math.min(y1, y2) + 12} textAnchor={flip ? "end" : "start"}
      className="dash-evt-label" fill={CHART_EVENT_COLOR} fontSize={11} fontWeight={600}
      fontFamily="Inter,Roboto,system-ui,sans-serif">{label}</text>
  </g>
);
// ReferenceLines for the events inside [t0, t1]; place inside a recharts chart. Labels past
// the middle of the window sit left of the line so they stay inside the chart.
const chartEventLines = (t0, t1) => CHART_EVENTS.filter(e => e.ts >= t0 && e.ts <= t1).map(e => (
  <ReferenceLine key={"evt" + e.ts} x={e.ts} ifOverflow="hidden"
    shape={_chartEventShape(e.label, (e.ts - t0) / Math.max(1, t1 - t0) > 0.5)}/>
));
// ?vzoom=N overrides the zoom (a cloud/OBS-style browser without a GPU may choke on a huge player);
// ?vdebug (or Dev mode) shows the player's state/errors in the box.
const _sbVidQ = new URLSearchParams(location.search);
const SB_LIVE_VIDEO_ZOOM = Math.max(1, Number(_sbVidQ.get('vzoom')) || 40);
const SB_LIVE_VIDEO_DEBUG = _sbVidQ.has('vdebug');
// ?vtest (or ?vtest=<YouTube id>) plays a test video 15s after the page loads, in any mode,
// with the debug readout on - for checking a browser (e.g. Upstream) without waiting for a schedule.
const SB_LIVE_VIDEO_TEST = _sbVidQ.has('vtest') ? (_sbVidQ.get('vtest') || 'IpEQtpnGp_I') : null;
const SB_LIVE_VIDEO_REVEAL_MS = 0;
const SbLiveVideo = ({ video, t, left, top, width, height, debug }) => {
  const VTS = video.ts;
  const [ended, setEnded] = useState(false);
  const [shown, setShown] = useState(false);
  const ref = useRef(null), tRef = useRef(t), readyRef = useRef(false), startedRef = useRef(false);
  const heardRef = useRef(false), durRef = useRef(0), playingAtRef = useRef(0);
  const ctRef = useRef(null), seekAtRef = useRef(0);
  const endedRef = useRef(false), mutedFallbackRef = useRef(false), lastStRef = useRef(null);
  const mountedEarlyRef = useRef(t < VTS);
  // Debug readout. Before the player talks, it says how far loading got and for how long:
  // 'YouTube page not loaded' = the iframe never loaded (network/blocked); 'page loaded, player
  // silent' = YouTube served a page but no working player (bot check, blocked, too slow).
  const [dbg, setDbg] = useState(null);
  const loadPhaseRef = useRef({ phase: 'YouTube page not loaded', at: Date.now() });
  const [, dbgTick] = useState(0);
  useEffect(() => {
    if (!debug) return;
    const id = setInterval(() => dbgTick(x => x + 1), 1000);
    return () => clearInterval(id);
  }, [debug]);
  tRef.current = t;
  const post = (o) => ref.current?.contentWindow?.postMessage(JSON.stringify(o), '*');
  const cmd = (func, args = []) => post({ event: 'command', func, args });
  // Captions follow the viewer's YouTube prefs; cc_load_policy=0 alone isn't reliable, so unload the module too.
  const noCaptions = () => { cmd('unloadModule', ['captions']); cmd('unloadModule', ['cc']); };
  // Chrome pauses a video that is unmuted without a click on the page first (e.g. right after a
  // refresh). Then: keep playing muted, and turn the sound on at the first click/key anywhere.
  const muteFallback = () => {
    if (mutedFallbackRef.current || endedRef.current) return;
    mutedFallbackRef.current = true;
    cmd('mute'); cmd('playVideo');
    const onGesture = () => {
      window.removeEventListener('pointerdown', onGesture, true); window.removeEventListener('keydown', onGesture, true);
      mutedFallbackRef.current = false;
      cmd('unMute'); cmd('setVolume', [100]); cmd('playVideo');
    };
    window.addEventListener('pointerdown', onGesture, true); window.addEventListener('keydown', onGesture, true);
  };
  // After unmuting, check it is still playing; if not, sound was blocked.
  const checkSound = () => setTimeout(() => { if (lastStRef.current !== 1) muteFallback(); }, 1500);
  const go = () => {
    if (startedRef.current) return;
    startedRef.current = true;
    const off = (tRef.current - VTS) / 1000;
    // Already playing (muted) since the preload: only seek and unmute. A play/pause call here
    // makes YouTube flash its pause/play icon in the middle of the video.
    cmd('seekTo', [Math.max(0, off), true]); cmd('unMute'); cmd('setVolume', [100]); noCaptions();
    // Never got going during the preload (autoplay blocked / slow browser): ask it to play now.
    if (!readyRef.current) cmd('playVideo');
    else checkSound();
    seekAtRef.current = Date.now(); ctRef.current = null; // the preload's position is stale now
    // YouTube flashes its pause/play icon in the middle as playback (re)starts, and an iframe
    // can't be styled from here: keep the box hidden until it has faded (sound starts on time).
    setTimeout(() => setShown(true), SB_LIVE_VIDEO_REVEAL_MS);
  };
  useEffect(() => {
    const onMsg = (e) => {
      if (e.source !== ref.current?.contentWindow) return;
      let d; try { d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch { return; }
      const st = d?.info?.playerState ?? (d?.event === 'onStateChange' ? d.info : undefined);
      heardRef.current = true;
      if (st != null) lastStRef.current = st;
      if (debug) {
        const ST = { '-1':'not started', 0:'ended', 1:'playing', 2:'paused', 3:'buffering', 5:'cued' };
        const ER = { 2:'bad video id', 5:'player error', 100:'video removed/private', 101:'embedding disabled', 150:'embedding disabled' };
        if (d?.event === 'onError') setDbg('error: ' + (ER[d.info] ?? d.info));
        else if (st != null) setDbg((ST[st] ?? 'state ' + st) + (d?.info?.muted != null ? (d.info.muted ? ', muted' : ', sound on') : ''));
      }
      if (d?.info?.duration > 0) durRef.current = d.info.duration;
      // Ended, or within the last 0.3s (hides before YouTube's end screen flashes up).
      const ct = d?.info?.currentTime, dur = durRef.current;
      if (ct != null) ctRef.current = { v: ct, at: Date.now() };
      if (startedRef.current && (st === 0 || (dur > 0 && ct != null && ct >= dur - 0.3))) { endedRef.current = true; setEnded(true); }
      if (st === 1 || st === 3) noCaptions();
      // Paused or cued for any reason (tab/background throttling, ad, glitch): resume it.
      if ((st === 2 || st === 5) && !endedRef.current) {
        if (startedRef.current && !navigator.userActivation?.hasBeenActive) muteFallback();
        else cmd('playVideo');
      }
      // First muted playback = buffered and ready: keep it playing hidden (no pause, which
      // would flash the icon later on resume) and seek back to the right spot at the start time.
      if (st === 1 && !readyRef.current) {
        readyRef.current = true; playingAtRef.current = Date.now();
        if (startedRef.current) {
          // Started before the player was ready, so those commands were lost: resend them.
          cmd('seekTo', [Math.max(0, (tRef.current - VTS) / 1000), true]);
          if (!mutedFallbackRef.current) { cmd('unMute'); cmd('setVolume', [100]); checkSound(); }
          seekAtRef.current = Date.now(); ctRef.current = null;
        } else if (tRef.current >= VTS) go();
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);
  useEffect(() => {
    // At the start time: go once the muted preload is playing. If it was mounted before the
    // start (on-time case) go anyway, even if the preload never got going. Joining late (page
    // refresh mid-video) waits for the player, so the seek isn't sent before it can take it.
    if (t >= VTS && (readyRef.current || mountedEarlyRef.current)) go();
    // Fallback if the player's events stop: hide once data time passes the video's length.
    if (startedRef.current && durRef.current > 0 && t >= VTS + durRef.current * 1000) setEnded(true);
    // Follow timeline seeks: if the video drifts >2s from where data time says it should be, seek it.
    const c = ctRef.current, now = Date.now();
    if (startedRef.current && c && now - seekAtRef.current > 3000) {
      const want = (t - VTS) / 1000, est = c.v + (now - c.at) / 1000;
      if (Math.abs(want - est) > 2) { seekAtRef.current = now; ctRef.current = null; cmd('seekTo', [Math.max(0, want), true]); }
    }
  }, [t]);
  // The player only reports state after the 'listening' handshake, which it can miss if sent
  // before it's ready: repeat it until it answers (as YouTube's own iframe API does).
  const onLoad = () => {
    loadPhaseRef.current = { phase: 'page loaded, player silent', at: Date.now() };
    noCaptions();
    const id = setInterval(() => { if (heardRef.current || !ref.current) clearInterval(id); else post({ event: 'listening', id: 1 }); }, 250);
    post({ event: 'listening', id: 1 });
  };
  if (ended) return debug ? <div style={{ position:"absolute", left, top, font:"bold 9px monospace", color:"#0f0", background:"rgba(0,0,0,.8)", padding:"0 3px", zIndex:9 }}>video ended (or hidden as ended)</div> : null;
  // YouTube's title/control overlays are fixed-size pixels, so in a box this small they cover
  // the video. Render the player SB_LIVE_VIDEO_ZOOM times larger and scale it down so they
  // shrink with it. The full 16:9 frame is shown (no crop), centred on the box: above the gap
  // charts and SB card, below the zIndex-10 tables; pointer-events off keeps hover from
  // bringing the overlays back.
  const Z = SB_LIVE_VIDEO_ZOOM, vw = width, vh = width * 9 / 16;
  return (
    <div style={{ position:"absolute", left, top:top + (height - vh) / 2, width:vw, height:vh, zIndex:9, background:"#000", overflow:"hidden", pointerEvents:"none", opacity:(shown || debug) ? 1 : 0 }}>
      <iframe ref={ref} onLoad={onLoad} title="Live video"
        src={`https://www.youtube.com/embed/${video.id}?autoplay=1&mute=1&controls=0&disablekb=1&fs=0&cc_load_policy=0&iv_load_policy=3&rel=0&modestbranding=1&playsinline=1&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`}
        allow="autoplay; encrypted-media" frameBorder="0"
        style={{ position:"absolute", left:0, top:0, width:vw * Z, height:vh * Z, transform:`scale(${1 / Z})`, transformOrigin:"0 0", border:0 }}/>
      {debug && <div style={{ position:"absolute", left:2, top:2, font:"bold 9px monospace", color:"#0f0", background:"rgba(0,0,0,.8)", padding:"0 3px" }}>{dbg ?? `${loadPhaseRef.current.phase} ${Math.round((Date.now() - loadPhaseRef.current.at) / 1000)}s`}</div>}
    </div>
  );
};

// - MAIN COMPONENT -
export default function SocialBladeLive() {
  const appMode = 'real'; // alt-scenario mode removed
  // 0 until the per-second data has loaded, then the installed buffer's version - so
  // memos keyed on it also rebuild when an Alt Scenario switch swaps the data.
  const [realDataReady, setRealDataReady] = useState(0);
  const [rawMode, setRawMode] = useState(false);
  const [dashRawDelta, setDashRawDelta] = useState(false);
  const [dashGain5min, setDashGain5min] = useState(false);
  const [dashGainPerMin, setDashGainPerMin] = useState(false);
  const [tickerNudge, setTickerNudge] = useState({ n: 0, dir: 0 });
  const [explorer, setExplorer] = useState(null); // { kind, lbSec, title, t0, t1, strip, rect, closing }
  const [rawAltReady, setRawAltReady] = useState(false);
  const maxIdx = RAW.length - 1;
  const rdMaxIdx = REAL_DATA_HOURS; // 4704 hours - real data playhead ceiling
  const effectiveMaxIdx = appMode === 'real' ? rdMaxIdx : maxIdx;
  const [pb, dispatch] = useReducer(playbackReducer, initialPlayback);
  const { playing, reverse, speedMode, mult: shownMult, hiddenMult, dyn, desync, seekToken, minuteSnap } = pb;
  // Dev mode (Shift+H) exists only when the app is served locally - never on the online site,
  // even if a saved 'pvt_devmode' flag is left over from before this check.
  const [devMode, setDevMode] = useState(() => { if (!DEV_MODE_ALLOWED) return false; try { return localStorage.getItem('pvt_devmode') === '1'; } catch { return false; } });
  const [devEst, setDevEst] = useState(() => { try { return localStorage.getItem('pvt_dev_est') === '1'; } catch { return false; } });
  const [devEstMethod, setDevEstMethod] = useState(() => { try { return localStorage.getItem('pvt_dev_est_method') === '1'; } catch { return false; } });
  const [devEstCharts, setDevEstCharts] = useState(() => { try { return localStorage.getItem('pvt_dev_est_charts') === '1'; } catch { return false; } });
  const [devEstFit, setDevEstFit] = useState(() => { try { return localStorage.getItem('pvt_dev_est_fit') === '1'; } catch { return false; } });
  const toggleDevEst = () => setDevEst(v => { const n = !v; try { localStorage.setItem('pvt_dev_est', n ? '1' : '0'); } catch {} return n; });
  const toggleDevEstMethod = () => setDevEstMethod(v => { const n = !v; try { localStorage.setItem('pvt_dev_est_method', n ? '1' : '0'); } catch {} return n; });
  const toggleDevEstCharts = () => setDevEstCharts(v => { const n = !v; try { localStorage.setItem('pvt_dev_est_charts', n ? '1' : '0'); } catch {} return n; });
  const toggleDevEstFit = () => setDevEstFit(v => { const n = !v; try { localStorage.setItem('pvt_dev_est_fit', n ? '1' : '0'); } catch {} return n; });
  // The real multiplier: drives playback and animations. Speed readouts use shownMult.
  // hiddenMult applies only in dev mode, where its field is shown.
  const mult = devMode ? shownMult * hiddenMult : shownMult;
  const _ssRef = useRef(null);
  if (_ssRef.current === null) _ssRef.current = _loadSS();
  const _ss = _ssRef.current;
  const [dispTz, setDispTz] = useState(() => _ss.dispTz ?? "ET");
  _dispTz = dispTz; // module-level formatters read this during render
  useEffect(() => { _saveSS({ dispTz }); }, [dispTz]);
  // When the Dynamic toggle is on, it overrides whatever base mode is
  // selected in the dropdown - playback advances via getDynSpeed and
  // none of the RT-tick / 1m / 1h paths fire. isRTMode and isDyn read
  // through this override so downstream effect blocks, gating
  // conditions, and display logic all see the effective mode.
  const isDyn = dyn;
  const isRTMode = isRTSpeedMode(speedMode);
  // Set during render so children's animation effects already see the frozen/resumed clock.
  setAnimPaused(isRTMode && !playing);

  // Position -> |gap| function for Dynamic mode. Reads the PDP-vs-TS gap.
  // Stashed in a ref so the rAF loop and the keyboard arrow handler can
  // read the current rule without re-init on view changes.
  const dynGapRef = useRef(() => null);

  // Compute "Now" position: map current real-world clock to 2019 timeline
  const initNowPos = useMemo(() => nowToPos(), []);

  // STARTUP: resumes the saved position, or lands on Now at /live (see KEEP_STATE_ON_LOAD).
  const _keptPos = KEEP_STATE_ON_LOAD ? Math.max(0, Math.min(REAL_DATA_HOURS, _ss[_posKey()] ?? 0)) : null;
  const [pos, setPos] = useState(_keptPos ?? initNowPos);
  const [menuOpen, setMenuOpen] = useState(() => _urlHas('live') ? (_ss.menuOpen != null ? _ss.menuOpen : true) : true);
  const [barHidden, setBarHidden] = useState(() => _urlHas('live')); // Outside /live, always show the playback bar on load/refresh
  // While the bar is hidden, mousing near the top edge shows a "Press H" hint.
  const [barHintVisible, setBarHintVisible] = useState(false);
  useEffect(() => {
    if (!barHidden) { setBarHintVisible(false); return; }
    const onMove = (e) => setBarHintVisible(e.clientY < 80);
    const onLeave = () => setBarHintVisible(false);
    window.addEventListener("mousemove", onMove);
    document.documentElement.addEventListener("mouseleave", onLeave);
    return () => {
      window.removeEventListener("mousemove", onMove);
      document.documentElement.removeEventListener("mouseleave", onLeave);
    };
  }, [barHidden]);
  // Live playback-bar height: it wraps / changes with zoom and per-view controls, so track it.
  const [ctrlBarH, setCtrlBarH] = useState(0);
  const ctrlBarRoRef = useRef(null);
  const ctrlBarRef = useCallback((el) => {
    ctrlBarRoRef.current?.disconnect();
    ctrlBarRoRef.current = null;
    if (!el) { setCtrlBarH(0); return; }
    // flushSync so the layout below the bar is corrected before the next paint.
    const ro = new ResizeObserver(() => flushSync(() => setCtrlBarH(el.offsetHeight)));
    ro.observe(el);
    ctrlBarRoRef.current = ro;
    setCtrlBarH(el.offsetHeight);
  }, []);
  // SocialBlade "realistic bounds": snap the 1hr-growth / 1hr-gap / 1day-gap chart
  // Y-domains to round nice-number ticks containing the range (like the hist gap
  // charts) instead of the tight min/max - so the axis only steps at round
  // thresholds rather than drifting every frame.
  const [view, setView] = useState(() => KEEP_STATE_ON_LOAD ? (_ss.view ?? "socialblade") : "socialblade"); // STARTUP: always SocialBlade
  // Desync and Snap are off in the Dashboard view; the stored values stay as set
  // (and still apply in the other views).
  const desyncEff = view === "dashboard" ? 0 : desync;
  const [liveUrl, setLiveUrl] = useState(() => _urlHas('live'));
  const _vTestRef = useRef(null);   // ?vtest video, scheduled once the data has loaded
  // Lowest flag: Live has its own value, on each time Live is entered; leaving Live returns to the saved one.
  const [sbNewsFeed, setSbNewsFeed] = useState(() => _ss.sbNewsFeed ?? true);
  useEffect(() => { _saveSS({ sbNewsFeed }); }, [sbNewsFeed]);
  const [sbPassStats, setSbPassStats] = useState(() => _ss.sbPassStats ?? true);
  useEffect(() => { _saveSS({ sbPassStats }); }, [sbPassStats]);
  const [sbLowest, setSbLowest] = useState(() => _ss.sbLowest ?? false);
  const [sbLowestLive, setSbLowestLive] = useState(true);
  const showLowest = liveUrl ? sbLowestLive : sbLowest;
  useEffect(() => { if (liveUrl) setSbLowestLive(true); }, [liveUrl]);
  useEffect(() => { _saveSS({ sbLowest }); }, [sbLowest]);
  const minuteSnapEff = view === "dashboard" ? false : minuteSnap;
  const [dashWin, setDashWin] = useState(() => _ss.dashWin ?? 7);
  const [sbGapWin, setSbGapWin] = useState(() => KEEP_STATE_ON_LOAD ? (_ss.sbGapWin ?? 14) : 14); // STARTUP: always 14d
  // Text while editing the Sub Gap Window box: a lone "-" isn't a number yet, and a controlled
  // value would wipe it on the next render.
  const [sbGapDraft, setSbGapDraft] = useState(null);
  const [dashChanFilter, setDashChanFilter] = useState('both'); // 'both'|'pdp'|'ts'
  const dashShowCharts = true;
  // Per-second mode (standard dashboard): swaps the 1min-gain chart for a 1s-gain
  // over the last minute, and the 1hr-gap chart for a 1min gap.
  const [dashPerSecond, setDashPerSecond] = useState(() => _ss.dashPerSecond ?? false);
  // CHART_EVENTS markers (streams, events) on the Dashboard charts.
  const [dashEvents, setDashEvents] = useState(() => _ss.dashEvents ?? true);
  // Default layout's short gain chart lookback multiplier: 1 | 5 | 10. Shared by the
  // 1min chart (minutes) and the /sec chart (seconds), so 10m <-> 10s etc. stay linked.
  const [dashDefGainLb, setDashDefGainLb] = useState(() => _ss.dashDefGainLb ?? 1);
  // Dashboard chart layout, named as in the Layout menu: 0 = Default, 1 = Default+, 2 = Alt.
  // Code names follow the menu: Default/Default+ -> renderDefaultDashboard, dashDefaultChannel,
  // .dash-def-* classes (dashDefaultLayout = layouts 0 and 1; dashDefaultPlus adds the extra
  // ci0/ci1 columns of layout 1). Alt -> renderAltDashboard, dashAltChannel, .dash-left /
  // .dash-gap classes. (`_alt*` helpers and `ALT_*` elsewhere are the Alt Scenario data mode,
  // not this layout.) Migrates the legacy boolean _ss.dashAltLayout on first load.
  const [dashLayout, setDashLayout] = useState(() => _ss.dashLayout != null ? _ss.dashLayout : (_ss.dashAltLayout ? 1 : 0));
  const [alt2MedCi, setAlt2MedCi] = useState(4);       // 3: 12h, 4: 24h, 5: 48h
  const dashDefaultLayout = dashLayout < 2;
  const dashDefaultPlus = dashLayout === 1;
  const defDenseCharts = false; // Default layout's dense charts removed
  // Dashboard "Filter Audits": for the short gain charts (1min/10min/1hr) strip
  // audit jumps out of the growth (organic-only delta) and mark each audit with
  // a faint dotted vertical line in the channel's colour.
  const [filterAudits, setFilterAudits] = useState(() => _ss.filterAudits ?? false);
  // In Real Data mode, audit stripping uses getRdCumAudit (from REAL_AUDITS).
  // In Alt Scenario mode it uses getCumAudit. Same toggle drives both.
  const effectiveFilterAudits = filterAudits;
  // Excess vs OTL (Alt Scenario only; the buttons show only with Alt Scenario on):
  // Show Excess adds the "Excess Subs vs OTL" readout; Charts Show Excess plots every
  // dashboard chart (and the Explorer) as Alt minus OTL. excessReady = the installed
  // buffer version the excess was built for (0 = not built).
  const [showExcess, setShowExcess] = useState(() => _ss.showExcess ?? false);
  const [chartsExcess, setChartsExcess] = useState(() => _ss.chartsExcess ?? false);
  const [excessReady, setExcessReady] = useState(0);
  const excessOn = ALT_SCEN && excessReady > 0 && excessReady === _realDataVersion && _excessValid();
  const exPanelOn = ALT_SCEN && showExcess;
  const exChartsOn = excessOn && chartsExcess;
  // Audit offsets matching the charted series (Filter Audits).
  const chartCumAudit = exChartsOn ? getExCumAudit : getRdCumAudit;
  // Flare view is a standalone top-level mode (peer to SocialBlade and Dashboard).
  // Per-view toggles: light vs. dark palette, and an Extra Info overlay that
  // (a) renders vote percentages at 2-decimal precision and (b) shows the
  // Dashboard's 1-MIN / 1-HOUR / 1-DAY sub-gain stack above the crown on each
  // channel card. Extra Info is only meaningful when the Flare view is active.
  const [flareDark, setFlareDark] = useState(() => _ss.flareDark ?? false);
  const [flareNewsFeed, setFlareNewsFeed] = useState(() => _ss.flareNewsFeed ?? true);
  const [sbDark, setSbDark] = useState(() => KEEP_STATE_ON_LOAD ? (_ss.sbDark ?? true) : true); // STARTUP: always dark
  const [sbOvertake, setSbOvertake] = useState(() => KEEP_STATE_ON_LOAD ? (_ss.sbOvertake ?? true) : true); // STARTUP: always on
  // SB region background colors. Charts/center always black per design. Cards use SB site palette in light mode.
  const SB_CARD_BG   = sbDark ? "#000" : "#e6e9ec";  // SB site page bg (#e6e9ec) for sub-counter cards
  const SB_CHART_BG  = SB_CARD_BG;                      // 60-min chart plot area
  const SB_AXIS_BG   = sbDark ? "#000" : "#e8eef8";     // x-axis strip - slightly darker than plot area
  const SB_CENTER_BG = "#000";                         // central column (battle + gap charts) - always black
  const SB_BOTTOM_BG = sbDark ? "#000" : "#fff";      // bottom half: pure white in light mode
  const [flareExtraInfo, setFlareExtraInfo] = useState(() => _ss.flareExtraInfo ?? false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorPinned, setInspectorPinned] = useState(false);
  const [inspectorPinnedTime, setInspectorPinnedTime] = useState(null);
  const [inspectorCount, setInspectorCount] = useState(60);
  const [patchEditorOpen, setPatchEditorOpen] = useState(false);
  const [patches, setPatches] = useState(() => {
    const d = window.__DATA.MANUAL_PATCHES;
    if (d && Array.isArray(d.audit_invalidations)) return { invalidated_ids: [], invalidated_audits: [], ...d };
    return { audit_invalidations: [], smooth_windows: [], invalidated_ids: [] };
  });
  const [patchTab, setPatchTab] = useState('freezes');
  const [patchForm, setPatchForm] = useState({ at:'', ac:'pdp', an:'', ss:'', se:'', sc:'both', sn:'' });
  const [patchSaveStatus, setPatchSaveStatus] = useState(null);
  const [smoothReport, setSmoothReport] = useState(null);
  const [smoothReportLoading, setSmoothReportLoading] = useState(false);
  const [patchFilter, setPatchFilter] = useState({ ch:'all', status:'all' });
  const [patchPage, setPatchPage] = useState(0);
  const [patchWindow, setPatchWindow] = useState(600000);
  const [runStatus, setRunStatus] = useState({ da: null, sb: null });
  const [editingSwId, setEditingSwId] = useState(null);
  const [editSwForm, setEditSwForm] = useState({ ss:'', se:'', sc:'both', sn:'' });
  const [rareBannerUpd, setRareBannerUpd] = useState(false);
  // Export Full Data removed.
  const [clockEditing, setClockEditing] = useState(false);   // top-bar time: click to type/seek
  const [artist, setArtist] = useState("");
  const [song, setSong] = useState("");
  const [histStartIdx, setHistStartIdx] = useState(() => _ss.histStartIdx ?? HIST_START);
  const [rtInterval, setRtInterval] = useState(() => KEEP_STATE_ON_LOAD ? (_ss.rtInterval ?? 2) : 2); // STARTUP: always 2s. RT update interval in seconds (1-5)
  const posRef = useRef(_keptPos ?? initNowPos);
  const effectiveMultRef = useRef(mult);

  // STARTUP: a load at /live (or the first visit) is forced to the same preset
  // regardless of saved state - SocialBlade, dark, Predict Overtake, 14d Sub Gap, Realtime at 1x,
  // 2s counter interval, 0.69 desync (0 at /live), Snap on (off at /live), at Now and playing. The view /
  // toggle / interval / position parts are set in their useState inits above.
  const didInit = useRef(false);
  useEffect(() => {
    if (didInit.current) return;
    didInit.current = true;
    if (KEEP_STATE_ON_LOAD) {
      // Resuming the last visit: restore the saved playback settings.
      dispatch({type:"SET_MODE", mode: _ss.speedMode ?? "rt"});
      dispatch({type:"SET_MULT", mult: _ss.mult ?? 1});
      dispatch({type:"SET_HIDDEN_MULT", mult: _ss.hiddenMult ?? 1});
      // Dynamic only exists on top of 1m (SET_MODE clears it otherwise).
      if (_ss.dyn && _ss.speedMode === "1m") dispatch({type:"TOGGLE_DYN"});
      dispatch({type:"SET_DESYNC", value: _ss.desync ?? 0.69});
      if ((_ss.minuteSnap ?? true) !== initialPlayback.minuteSnap) dispatch({type:"TOGGLE_MINUTE_SNAP"});
      if (_ss.reverse) dispatch({type:"TOGGLE_REVERSE"});
      return;
    }
    dispatch({type:"SET_MODE", mode:"rt"});
    dispatch({type:"SET_MULT", mult:1});
    dispatch({type:"SET_DESYNC", value: _urlHas('live') ? 0 : 0.69});
    if (!_urlHas('live') && !initialPlayback.minuteSnap) dispatch({type:"TOGGLE_MINUTE_SNAP"});
  }, []);

  // STARTUP goto: once loading has finished, jump to Now and start playing - so the
  // seconds spent loading don't leave playback behind the real-world clock.
  const didStartGoto = useRef(false);
  const resumePlayingRef = useRef(_ss.playing);   // read at mount: the save effect overwrites _ss.playing before the data loads
  useEffect(() => {
    if (!realDataReady) return;
    window._dismissLoading?.();
    if (didStartGoto.current) return;
    didStartGoto.current = true;
    // Resuming the last visit: stay where the user was; play only if it was playing.
    if (KEEP_STATE_ON_LOAD) { if (resumePlayingRef.current) dispatch({type:"PLAY"}); return; }
    requestAnimationFrame(() => {
      const p = nowToPos();
      posRef.current = p; setPos(p);
      clearRT();
      dispatch({type:"BUMP_SEEK"});
      dispatch({type:"PLAY"});
    });
  }, [realDataReady]);

  // Persist settings to localStorage
  useEffect(() => {
    _saveSS({ speedMode, mult: shownMult, hiddenMult, dyn, desync, minuteSnap, playing, reverse, rtInterval });
  }, [speedMode, shownMult, hiddenMult, dyn, desync, minuteSnap, playing, reverse, rtInterval]);
  useEffect(() => {
    _saveSS({ view, dashWin, sbGapWin, dashShowCharts, dashPerSecond, dashEvents, dashDefGainLb, dashLayout, filterAudits, showExcess, chartsExcess, flareDark, flareNewsFeed, flareExtraInfo, sbDark, sbOvertake, barHidden, histStartIdx, menuOpen });
  }, [view, dashWin, sbGapWin, dashShowCharts, dashPerSecond, dashEvents, dashDefGainLb, dashLayout, filterAudits, showExcess, chartsExcess, flareDark, flareExtraInfo, sbDark, sbOvertake, barHidden, histStartIdx, menuOpen]);
  useEffect(() => {
    const id = setInterval(() => { _saveSS({ [_posKey()]: posRef.current }); }, 3000);
    return () => clearInterval(id);
  }, []);
  const rafRef = useRef(null);

  // RT noise state
  const prevDevP = useRef(0), prevDevT = useRef(0), prevDevSB = useRef(0), prevDevFTV = useRef(0);
  const prevSpeedMode = useRef(speedMode);
  const gapThrottleRef = useRef({ time: 0, value: null }); // throttle gap updates when minSnap
  useEffect(() => {
    if (prevSpeedMode.current !== speedMode) {
      prevDevP.current=0; prevDevT.current=0; prevDevSB.current=0; prevDevFTV.current=0;
      prevSpeedMode.current = speedMode;
    }
  }, [speedMode]);

  // Auto-adjust desync + minute-snap on SocialBlade ↔ Flare switches.
  // Rationale: SocialBlade's counter cadence benefits from minute-snap
  // + a 0.70 desync (matches the reference stream's display rhythm),
  // but those settings feel wrong under the Flare layout, which wants
  // a direct counter read with no snap or desync offset. On every
  // transition between the two views we detect the "canonical
  // SocialBlade preset" vs "canonical Flare preset" and flip to the
  // other; we only act when RT mode is active and the *current*
  // values match the expected source preset (and, going to SocialBlade,
  // not in Live, whose desync defaults to 0), so a user who has
  // overridden either setting manually is left alone.
  const prevView = useRef(view);
  useEffect(() => {
    const prev = prevView.current;
    const curr = view;
    prevView.current = curr;
    if (prev === curr) return;
    if (!isRTMode) return;
    if (prev === "socialblade" && curr === "flare"
        && desync === 0.7 && (minuteSnap || liveUrl)) {
      dispatch({ type: "SET_DESYNC", value: 0 });
      if (minuteSnap) dispatch({ type: "TOGGLE_MINUTE_SNAP" });
    } else if (prev === "flare" && curr === "socialblade"
        && desync === 0 && !minuteSnap && !liveUrl) {
      dispatch({ type: "SET_DESYNC", value: 0.7 });
      dispatch({ type: "TOGGLE_MINUTE_SNAP" });
    }
  }, [view, isRTMode, desync, minuteSnap]);

  // Load smooth_report.json (~2 million windows) when the patch editor opens, as one
  // channel-tagged, time-sorted list per tab; freed again when the editor closes.
  useEffect(() => {
    if (!patchEditorOpen) {
      // Emptied, not just dropped: React keeps the previous render's state reachable.
      if (smoothReport !== null) { smoothReport.freezes.length = smoothReport.jitter.length = 0; setSmoothReport(null); }
      return;
    }
    if (smoothReport !== null || smoothReportLoading) return;
    const merge = (d, key) => {
      const out = [];
      for (const channel of ['pdp', 'ts']) for (const w of d[channel]?.[key] || []) { w.channel = channel; out.push(w); }
      return out.sort((a, b) => a.start_ms - b.start_ms);
    };
    setSmoothReportLoading(true);
    fetch('/data/smooth_report.json')
      .then(r => r.ok ? r.json() : null)
      .then(d => { setSmoothReport(d && { freezes: merge(d, 'freeze_windows'), jitter: merge(d, 'jitter_bursts') }); setSmoothReportLoading(false); })
      .catch(() => setSmoothReportLoading(false));
  }, [patchEditorOpen, smoothReport, smoothReportLoading]);


  // Load the real-data binary once on mount; trigger re-render when done.
  useEffect(() => {
    const file = rawMode
      ? _RAW_FILE   // compressed PVD1 raw (unsmoothed) counts
      : _SMOOTH_FILE;
    setRealDataReady(0);
    _reloadRealData(file, () => {
      setRealDataReady(_realDataBuf ? _realDataVersion : 0);
      if (!_realDataBuf) window._dismissLoading?.(); // don't hang on the loading screen if the fetch failed
    });
  }, [rawMode]);

  // Data mode switch: the data was swapped in place (see _setDataMode) - re-render on it,
  // keeping everything else. Only the playhead moves: to the other timeline's saved position
  // when entering or leaving 100M, otherwise only if the new timeline ends before it.
  // Browser back/forward between /, the scenario URLs and /100m switches too.
  const posKeyRef = useRef(_posKey());
  const [altSwitching, setAltSwitching] = useState(false);   // the other mode's data is being built
  const [altDsId, setAltDsId] = useState(ALT_DS.id);          // Alt Scenario dataset shown in the picker
  useEffect(() => {
    _onAltSwapped = () => {
      setRealDataReady(_realDataBuf ? _realDataVersion : 0);
      if (posKeyRef.current !== _posKey()) {
        _saveSS({ [posKeyRef.current]: posRef.current });
        posKeyRef.current = _posKey();
        const p = _loadSS()[posKeyRef.current] ?? (DATA_100M ? 0 : nowToPos());
        posRef.current = p; setPos(p);
        clearRT();
        dispatch({type:"BUMP_SEEK"});
      } else if (posRef.current > REAL_DATA_HOURS) {
        posRef.current = REAL_DATA_HOURS; setPos(REAL_DATA_HOURS);
        dispatch({type:"BUMP_SEEK"});
      }
      setAltSwitching(false);
      setAltDsId(ALT_DS.id);
    };
    const onPop = () => { setLiveUrl(_urlHas('live')); if (_pickDataMode(_urlDataValue(), false)) setAltSwitching(true); };
    window.addEventListener('popstate', onPop);
    return () => { _onAltSwapped = null; window.removeEventListener('popstate', onPop); };
  }, []);

  // Build the Excess vs OTL buffer on demand (Alt Scenario on and either Excess toggle on).
  useEffect(() => {
    if (!ALT_SCEN || !(showExcess || chartsExcess)) { _excessBuf = null; setExcessReady(0); return; }   // not shown: free it
    if (!realDataReady) return;
    _loadExcess(() => setExcessReady(_excessValid() ? _excessForVersion : 0));
  }, [showExcess, chartsExcess, realDataReady]);

  // Load raw alt buffer on demand for delta chart / Neighbor fit overlay (100M is already raw).
  useEffect(() => {
    if (DATA_100M || view !== 'dashboard' || (!dashRawDelta && !(devEstFit && !rawMode))) {   // drawn on the Dashboard only
      _rawAltBuf = null; _estFitCacheBuf = null; _estFitModelCache.clear();   // not needed now: free it
      setRawAltReady(false);
      return;
    }
    if (!realDataReady) return;   // after the main data, so the two loads don't peak together
    _loadRawAlt(() => setRawAltReady(!!_rawAltBuf));
  }, [view, dashRawDelta, devEstFit, rawMode, realDataReady]);


  const [rtDisplay, setRtDisplay] = useState({ pt:null, tt:null, sb:null, ftv:null, gap:null });
  const clearRT = useCallback(() => {
    setRtDisplay({ pt:null, tt:null, sb:null, ftv:null, gap:null });
  }, []);
  // Live mode (/live) lasts only while following Now: any seek, pause, reverse or speed
  // change leaves it. It arms once playing at 1x realtime, so the jump into Live doesn't
  // count; leaving replaces the history entry so Back can't land on a /live it just left.
  const liveArmedRef = useRef(false), liveSeekRef = useRef(seekToken);
  useEffect(() => {
    if (!liveUrl) { liveArmedRef.current = false; return; }
    const following = playing && !reverse && speedMode === "rt" && mult === 1;
    if (!liveArmedRef.current) {
      if (following) { liveArmedRef.current = true; liveSeekRef.current = seekToken; }
      return;
    }
    if (following && seekToken === liveSeekRef.current) return;
    window.history.replaceState(null, '', _urlFor(_urlMode(), false));
    setLiveUrl(false);
  }, [liveUrl, playing, reverse, speedMode, mult, seekToken]);
  const goNow = () => {
    liveArmedRef.current = false;
    const p = nowToPos();
    posRef.current = p; setPos(p);
    clearRT();
    dispatch({type:"BUMP_SEEK"});
    dispatch({type:"SET_MODE", mode:"rt"});
    // Desync and Snap are off in Live by default.
    dispatch({type:"SET_DESYNC", value:0});
    if (minuteSnap) dispatch({type:"TOGGLE_MINUTE_SNAP"});
    dispatch({type:"SET_MULT", mult:1});
    dispatch({type:"SET_HIDDEN_MULT", mult:1});
    dispatch({type:"PLAY"});
  };
  // Gap text update throttle for RT modes (every 5 data-seconds)
  

  // - Derived values -
  const intIdx = Math.max(SEEK_START, Math.min(Math.floor(pos), effectiveMaxIdx));
  const frac = pos - Math.floor(pos);
  // In Real Data mode clamp to RAW bounds so chart/audit code never gets undefined.
  const safeRawIdx = Math.min(intIdx, maxIdx);
  const curPoint = appMode === 'real'
    ? RAW[safeRawIdx]
    : ((frac > 0.001 && intIdx < maxIdx) ? interpolate(intIdx, frac) : RAW[intIdx]);
  useEffect(() => { if (intIdx < histStartIdx) setHistStartIdx(HIST_START); }, [intIdx, histStartIdx]);
  const curTime = (() => {
    if (appMode === 'real') return REAL_DATA_START_MS + pos * HOUR_MS;
    if (!RAW[intIdx]) return RAW[0].t;
    if (intIdx >= maxIdx) return RAW[maxIdx].t;
    return RAW[intIdx].t + frac * (RAW[intIdx+1].t - RAW[intIdx].t);
  })();
  // Auto-reset trigger: when the playhead crosses HIST_AUTO_RESET_TS
  // (Apr 29 6 PM), advance histStartIdx forward to that boundary's index
  // so the SocialBlade historical sub-gap chart begins recording from
  // then on. The histStartIdx < boundary check makes the effect
  // idempotent (won't re-trigger on subsequent renders past the
  // boundary) and ensures a manual Reset Chart click made AFTER the
  // boundary is preserved (if the user resets to a later point, that
  // index is greater than HIST_AUTO_RESET_IDX, so we don't override).
  // If the user seeks back before the boundary, the fallback effect
  // above sends histStartIdx back to HIST_START; on the next forward
  // play through the boundary, this effect re-fires.
  useEffect(() => {
    if (curTime >= HIST_AUTO_RESET_TS && histStartIdx < HIST_AUTO_RESET_IDX) {
      setHistStartIdx(HIST_AUTO_RESET_IDX);
    }
  }, [curTime, histStartIdx]);
  useEffect(() => {
    if (curTime >= SB_V2_TS && histStartIdx < HIST_V2_RESET_IDX) {
      setHistStartIdx(HIST_V2_RESET_IDX);
    }
  }, [curTime, histStartIdx]);
  const curSB  = useMemo(() => Math.round(getChannelOrganicAt(curTime, 'sb_real')  ?? 0), [curTime, realDataReady]);
  const curFTV = useMemo(() => Math.round(getChannelOrganicAt(curTime, 'ftv_real') ?? 0), [curTime, realDataReady]);

  // 1-second clock for timezone display.
  const [, setClockBump] = useState(0);
  const tzWallRef = useRef({ wallMs: Date.now(), simMs: 0 });
  const tzPrevSimRef = useRef(0);
  if (curTime !== tzPrevSimRef.current) {
    tzPrevSimRef.current = curTime;
    tzWallRef.current = { wallMs: Date.now(), simMs: curTime };
  }
  useEffect(() => {
    if (!isRTMode) return;
    const id = setInterval(() => setClockBump(n => n + 1), 1000);
    return () => clearInterval(id);
  }, [isRTMode]);
  const tzDisplayMs = isRTMode
    ? tzWallRef.current.simMs + Math.min(Date.now() - tzWallRef.current.wallMs, 4000)
    : curTime;

  // - Chart data (ported from old dashboard) -
  const makeWindow = useCallback((windowHours, filterKey) => {
    const end = Math.min(intIdx + 2, maxIdx);
    const wStart = Math.max(0, intIdx - windowHours - 2);
    let slice = RAW.slice(wStart, end + 1);
    if (filterKey) slice = slice.filter(d => d[filterKey] != null);
    return slice;
  }, [intIdx, maxIdx]);

  const MINUTE = 1/60;  // 1 minute in index-space (1 index = 1 hour)

  // In Real Data mode floor at REAL_DATA_START_MS; otherwise floor at RAW[0].t.
  const _dataFloor = appMode === 'real' ? REAL_DATA_START_MS : RAW[0].t;
  const tMin48h = Math.max(_dataFloor, curTime - 2 * DAY_MS);

  // - Compact chart data (60-min totals, 1-hr gap) -
  // In RT modes with desync > 0, each channel's chart advances independently at
  // that channel's own update moment. ptT/ttT come from the staggered RT tick.
  // gapTime always trails by one full RT tick (rtDisplay.gapT = previous ptT)
  // so every gap chart shows a settled, post-desync value.
  // Outside RT modes, both fall back to curTime (synchronous).
  const pdpTime = (isRTMode && rtDisplay.ptT != null) ? rtDisplay.ptT : curTime;
  const tsTime  = (isRTMode && rtDisplay.ttT != null) ? rtDisplay.ttT : curTime;
  const gapTime = (isRTMode && rtDisplay.gapT != null) ? rtDisplay.gapT : curTime;
  const tMinPdp1h  = Math.max(_dataFloor, pdpTime - HOUR_MS);
  const tMinTs1h   = Math.max(_dataFloor, tsTime  - HOUR_MS);
  const tMinGap1h  = Math.max(_dataFloor, gapTime - HOUR_MS);
  const tMinGap1d  = Math.max(_dataFloor, gapTime - DAY_MS);
  const tMin1h = tMinGap1h;

  // RT and 1m modes show noise on top of the cubic curve, anchored exactly to
  // hourly snapshots via the multinomial bridge. Other modes use cubic densify.
  const useNoise = isRTMode || speedMode === "1m" || isDyn;
  const rtPeriodSec = rtInterval;

  // rAF-paced playback (1m / Dynamic) blends between data-seconds; RT ticks keep exact values.
  const rdLerp = speedMode === "1m" && !isRTMode;
  const rdAt = rdLerp ? realDataAtLerp : realDataAt;

  // SocialBlade chart data is only built while that view is showing (the other views never
  // read it); switching back rebuilds it in full on the first render.
  const _sbOn = view === "socialblade";
  const showSBv2 = curTime >= SB_V2_TS;
  // YT Music series feed only the SB V2 blocks: built only while those are on screen.
  const _musicOn = _sbOn && showSBv2;

  // SB 1hr series (as in SCENARIO): one exact sample per counter update interval on a fixed
  // grid, so every point but the live end stays put from frame to frame, plus the live end
  // point. The grid starts one step before the window so the left edge has no gap.
  const _sb1hStep = Math.max(1, Math.round(rtPeriodSec)) * 1000;
  const _sb1hSeries = (tMin, tEnd, key, val) => {
    const pts = [];
    for (let t = Math.floor(tMin / _sb1hStep) * _sb1hStep; t < tEnd; t += _sb1hStep) {
      const rd = realDataAt(t); if (rd) pts.push({ t, [key]: val(rd) });
    }
    const rdEnd = rdAt(tEnd); if (rdEnd) pts.push({ t: tEnd, [key]: val(rdEnd) });
    return pts;
  };

  const pdp1hData = useMemo(() => _sbOn ? _sb1hSeries(tMinPdp1h, pdpTime, "pt", rd => rd.pdp) : [],
    [_sbOn, tMinPdp1h, pdpTime, _sb1hStep, realDataReady, rdLerp]);

  const ts1hData = useMemo(() => _sbOn ? _sb1hSeries(tMinTs1h, tsTime, "tt", rd => rd.ts) : [],
    [_sbOn, tMinTs1h, tsTime, _sb1hStep, realDataReady, rdLerp]);

  // YT Music 1hr series for the SB V2 Music block (AltScen only).
  const tMinMusic1h = Math.max(MUSIC_RAW.length ? MUSIC_RAW[0].t : 0, curTime - HOUR_MS);
  const music1hData = useMemo(() => {
    if (!_musicOn || !MUSIC_RAW.length) return [];
    if (curTime < MUSIC_RAW[0].t || curTime > MUSIC_RAW[MUSIC_RAW.length - 1].t) return [];
    if (useNoise) return buildChannelNoisyWindow('music', 'mt', rtPeriodSec, tMinMusic1h, curTime);
    const pts = [];
    for (let t = tMinMusic1h; t <= curTime; t += 60000) {
      const v = getChannelOrganicAt(t, 'music');
      if (v != null) pts.push({ t, mt: v });
    }
    return pts;
  }, [_musicOn, tMinMusic1h, curTime, useNoise, rtPeriodSec, realDataReady]);

  const gap1hData = useMemo(() => _sbOn ? _sb1hSeries(tMinGap1h, gapTime, "g", rd => rd.pdp - rd.ts) : [],
    [_sbOn, tMinGap1h, gapTime, _sb1hStep, realDataReady, rdLerp]);

  // Power-of-2 step in ms, sampled by the data actually in the window
  // (down to its 1s resolution), at any speed. Stable across small span
  // changes - only "shifts" at log2 boundaries (e.g. when the span
  // doubles), at which point the bucket changes and the chart
  // re-quantizes once. Within a bucket every chart sample sits at the
  // same absolute timestamp render after render, so the line shape
  // doesn't morph; the right edge just advances.
  const _gap1dSpan = Math.max(0, gapTime - tMinGap1d);
  const _gap1dRawStep = Math.max(1000, _gap1dSpan / 1500);
  const _gap1dStep = Math.pow(2, Math.ceil(Math.log2(Math.max(1, _gap1dRawStep))));
  const _gap1dPeriodSec = Math.max(rtPeriodSec, Math.round(_gap1dStep / 1000));
  const _gap1dQuantum = Math.max(rtPeriodSec * 1000, _gap1dStep / 8);
  const _gap1dKey = Math.floor(gapTime / _gap1dQuantum);

  const gap1dData = useMemo(() => {
    if (!_sbOn) return [];
    const tEnd = _gap1dKey * _gap1dQuantum;
    const pts = [];
    const tFirst = Math.ceil(tMinGap1d / _gap1dStep) * _gap1dStep;
    for (let t = tFirst; t <= tEnd; t += _gap1dStep) {
      const rd = realDataAt(t); if (rd) pts.push({ t, g: rd.pdp - rd.ts });
    }
    return pts;
  }, [_sbOn, tMinGap1d, _gap1dKey, _gap1dQuantum, _gap1dStep, realDataReady]);

  // In Real Data mode the hist chart shows a rolling sbGapWin-day window ending at
  // curTime, or with sbGapWin = 0 runs from the latest fixed reset point (SB_GAP_RESETS).
  // In Alt mode tStart is fixed at the user-chosen reset point.
  const _histTStart = appMode === 'real'
    ? Math.max(REAL_DATA_START_MS, sbGapWin <= 0
        ? SB_GAP_RESETS.reduce((last, t) => t <= gapTime ? t : last, SB_GAP_RESETS[0])
        : gapTime - sbGapWin * DAY_MS)
    : RAW[histStartIdx].t;
  const _histSpan = Math.max(0, gapTime - _histTStart);
  // Sample by the data actually in the window (down to its 1s resolution), at any speed.
  const _histRawStep = Math.max(1000, _histSpan / 4000);
  const _histStep = Math.pow(2, Math.ceil(Math.log2(Math.max(1, _histRawStep))));
  const _histPeriodSec = Math.max(rtPeriodSec, Math.round(_histStep / 1000));
  const _histQuantum = Math.max(rtPeriodSec * 1000, _histStep / 8);
  const _histKey = Math.floor(gapTime / _histQuantum);

  const histGapData = useMemo(() => {
    if (!_sbOn) return [];
    const tStart = _histTStart;
    const tEnd = _histKey * _histQuantum;
    const pts = [];
    const tFirst = Math.ceil(tStart / _histStep) * _histStep;
    for (let t = tFirst; t < tEnd; t += _histStep) {
      const rd = realDataAt(t); if (rd) pts.push({ t, g: rd.pdp - rd.ts });
    }
    const rdEnd = realDataAt(tEnd);
    if (rdEnd) pts.push({ t: tEnd, g: rdEnd.pdp - rdEnd.ts });
    return pts;
  }, [_sbOn, _histTStart, _histKey, _histQuantum, _histStep, realDataReady]);

  const getRange = (data, keys, tMin, tMax, extra) => {
    let lo = Infinity, hi = -Infinity;
    for (const d of data) {
      if (d.t < tMin || d.t > tMax) continue;
      for (const k of keys) { if (d[k] != null) { lo = Math.min(lo, d[k]); hi = Math.max(hi, d[k]); } }
    }
    if (extra) { for (const k of keys) { if (extra[k] != null) { lo = Math.min(lo, extra[k]); hi = Math.max(hi, extra[k]); } } }
    if (!isFinite(lo)) return [0, 1];
    const pad = (hi - lo) * 0.04 || 1;
    return [lo - pad, hi + pad];
  };

  const tMinHist = _histTStart;

  const gainCharts = (() => {
    const w = dashWin * 24;
    return GAIN_CHARTS.map((g, i) => {
      if (i === 3) return [g[0], w / 2, g[2], g[3]];
      if (i === 4) return [g[0], w,     g[2], g[3]];
      if (i === 5) return [g[0], w * 2, g[2], g[3]];
      return g;
    });
  })();

  // Current-point reference from binary buffer for Y-axis domain clamping.
  const _rdCurRef = (() => {
    const rd = rdAt(gapTime);
    return rd ? { pt: rd.pdp, tt: rd.ts, g: rd.pdp - rd.ts } : null;
  })();
  const _domExtraCP = _rdCurRef ?? curPoint;

  const domGap1d  = useMemo(() => getRange(gap1dData,  ["g"], tMinGap1d, gapTime, _domExtraCP), [gap1dData,  tMinGap1d, gapTime, _domExtraCP]);

  // Compact mode domains/ticks
  // Domain-extra reference: the current display value at each channel's display
  // time, so the y-axis stays pinned to what is actually on screen right now.
  // Reads from binary buffer; falls back to curPoint when binary has no entry.
  const _rdPdp = rdAt(pdpTime), _rdTs = rdAt(tsTime), _rdGap = rdAt(gapTime);
  const _domExtraPdp = _rdPdp ? { t: pdpTime, pt: _rdPdp.pdp } : (curPoint ?? null);
  const _domExtraTs  = _rdTs  ? { t: tsTime,  tt: _rdTs.ts   } : (curPoint ?? null);
  const _domExtraGap = _rdGap ? { t: gapTime, g: _rdGap.pdp - _rdGap.ts } : (curPoint ?? null);
  const domPdp1h    = useMemo(() => getRange(pdp1hData,   ["pt"], 0, Infinity, _domExtraPdp),  [pdp1hData, _domExtraPdp]);
  const domTs1h     = useMemo(() => getRange(ts1hData,    ["tt"], 0, Infinity, _domExtraTs),   [ts1hData,  _domExtraTs]);
  const domGap1h = useMemo(() => getRange(gap1hData, ["g"], tMinGap1h, gapTime, _domExtraGap), [gap1hData, tMinGap1h, gapTime, _domExtraGap]);
  const domMusic1h = useMemo(() => getRange(music1hData, ["mt"], 0, Infinity, null), [music1hData]);

  // SB V2 Music/PDP and Music/TS gaps (AltScen only). Music reads its noisy bridge in
  // noise modes; PDP/TS come from the per-second data (audits included). The 1hr charts
  // sample a fixed absolute grid; 1 day and history reuse the gap charts' windows (the
  // history one is the same rolling sbGapWin window as the other historical charts).
  const _musicGapSample = (t, ch) => {
    const music = useNoise
      ? (channelNoisyValueAt('music', 1, t) ?? getChannelOrganicAt(t, 'music'))
      : getChannelOrganicAt(t, 'music');
    const rd = realDataAt(t);
    if (music == null || !rd) return null;
    return music - (ch === 'pdp' ? rd.pdp : rd.ts);
  };
  const _musicGapRange = (ch, t0, tEnd, step, gridded) => {
    if (!_musicOn || !MUSIC_RAW.length) return [];
    const pts = [];
    for (let t = gridded ? Math.ceil(t0 / step) * step : t0; t < tEnd; t += step) {
      const g = _musicGapSample(t, ch);
      if (g != null) pts.push({ t, g });
    }
    const gEnd = _musicGapSample(tEnd, ch);
    if (gEnd != null) pts.push({ t: tEnd, g: gEnd });
    return pts;
  };
  const _musicVsTs = !ALT_SCEN || curTime >= TS_LEAD_TS;   // matches showTsOverMode
  const _musicNeedTs  = _musicOn && (DATA_100M || _musicVsTs);
  const _musicNeedPdp = _musicOn && !DATA_100M && !_musicVsTs;
  const _musicStep1h = (useNoise ? Math.max(1, Math.round(rtPeriodSec)) : 60) * 1000;
  const musicPdpGap1hData = useMemo(() => _musicNeedPdp ? _musicGapRange('pdp', tMinGap1h, gapTime, _musicStep1h, true) : [],
    [_musicNeedPdp, tMinGap1h, gapTime, useNoise, rtPeriodSec, realDataReady]);
  const musicTsGap1hData = useMemo(() => _musicNeedTs ? _musicGapRange('ts', tMinGap1h, gapTime, _musicStep1h, true) : [],
    [_musicNeedTs, tMinGap1h, gapTime, useNoise, rtPeriodSec, realDataReady]);
  const musicPdpGap1dData = useMemo(() => _musicNeedPdp ? _musicGapRange('pdp', tMinGap1d, _gap1dKey * _gap1dQuantum, _gap1dStep, true) : [],
    [_musicNeedPdp, tMinGap1d, _gap1dKey, _gap1dQuantum, _gap1dStep, useNoise, realDataReady]);
  const musicTsGap1dData = useMemo(() => _musicNeedTs ? _musicGapRange('ts', tMinGap1d, _gap1dKey * _gap1dQuantum, _gap1dStep, true) : [],
    [_musicNeedTs, tMinGap1d, _gap1dKey, _gap1dQuantum, _gap1dStep, useNoise, realDataReady]);
  const musicPdpHistGapData = useMemo(() => _musicNeedPdp ? _musicGapRange('pdp', _histTStart, _histKey * _histQuantum, _histStep, false) : [],
    [_musicNeedPdp, _histTStart, _histKey, _histQuantum, _histStep, useNoise, realDataReady]);
  const musicTsHistGapData = useMemo(() => _musicNeedTs ? _musicGapRange('ts', _histTStart, _histKey * _histQuantum, _histStep, false) : [],
    [_musicNeedTs, _histTStart, _histKey, _histQuantum, _histStep, useNoise, realDataReady]);
  const ticksGap1h = useMemo(() => get15MinTicks(tMinGap1h, gapTime), [tMinGap1h, gapTime]);

  // effectiveMult: mult scaled by dyn speed. Declared as `let` so it can be
  // refined below once dynGapRef.current is wired to live display values.
  // Here we seed it with the baked RAW gap (good enough for smoothDur/smoothEnabled).
  const rawGapForEm = isDyn ? Math.abs(RAW[Math.max(0, Math.min(Math.floor(pos), maxIdx))]?.g ?? 0) : 0;
  const _modeBaseSec = speedMode === "1m" ? 60 : 1;
  let effectiveMult = isDyn ? mult * getDynSpeed(rawGapForEm) / _modeBaseSec : mult;
  effectiveMultRef.current = effectiveMult;

  // Smoothed Y-domains: bounds glide to new values over ~500ms in RT modes only.
  // In non-RT modes (1m, 1h, 1d, etc.) smoothing is disabled - bounds snap.
  // The `enabled` flag also gates on `playing` so paused playback bypasses the
  // rAF easing loop and returns the target domain instantly. Without this,
  // the rAF loop would keep advancing for ~500ms after pause and the bounds
  // would visibly drift after the user has stopped playback.
  // At higher mult the playhead advances faster than the 500ms ease can
  // track, so the chart axes lag visibly behind the data. Divide the
  // animation duration by mult so the ease completes in proportionally
  // less wall-clock time. Clamped at mult=1 on the low end so slow
  // playback doesn't get a slower-than-default smoother (it's already
  // smooth enough when the data barely moves).
  // At very high speed multipliers, the data advances so fast that even the
  // mult-divided smoothing duration produces visible axis lag and wasted
  // compute (rAF loop animating bounds that change every frame). Past 100x,
  // bypass smoothing entirely - domain snaps directly to target.
  const smoothDur = 500 / Math.max(1, effectiveMult);
  // The SocialBlade bounds snap on the first render after switching back to that view, so
  // they don't ease in from the empty-data domain they held while it was hidden.
  const _sbWasOn = useRef(_sbOn);
  const _sbSettled = _sbOn && _sbWasOn.current;
  _sbWasOn.current = _sbOn;
  const smoothEnabled = isRTMode && playing && effectiveMult <= 100;
  const sbSmoothEnabled = smoothEnabled && _sbSettled;
  const _musicWasOn = useRef(_musicOn);
  const musicSmoothEnabled = sbSmoothEnabled && _musicOn && _musicWasOn.current;
  _musicWasOn.current = _musicOn;
  // 1hr total charts: when Real Bounds is on, the round domain is computed HERE
  // (roundDomain) and eased by useSmoothBounds - handing recharts 'auto' instead
  // would re-pick the bounds instantly, so threshold crossings snapped the whole
  // chart with no transition (the gap sparklines' eased look was missing).
  const _sDomPdp1h   = useSmoothBounds(roundDomain(domPdp1h),   smoothDur, sbSmoothEnabled);
  const _sDomTs1h    = useSmoothBounds(roundDomain(domTs1h),    smoothDur, sbSmoothEnabled);
  const sDomMusic1h  = useSmoothBounds(roundDomain(domMusic1h), smoothDur, musicSmoothEnabled);
  const _sDomGap1h   = useSmoothBounds(roundDomain(domGap1h),   smoothDur, sbSmoothEnabled);
  const _sDomGap1d   = useSmoothBounds(roundDomain(domGap1d),   smoothDur, sbSmoothEnabled);
  // SB V2 Music gap sparklines (Music/PDP, or Music/TS once TS leads): same rounded,
  // eased bounds as the PDP/TS gap charts.
  const domMusicGap1h = useMemo(() => getRange(_musicVsTs ? musicTsGap1hData : musicPdpGap1hData, ["g"], tMinGap1h, gapTime, null),
    [_musicVsTs, musicTsGap1hData, musicPdpGap1hData, tMinGap1h, gapTime]);
  const domMusicGap1d = useMemo(() => getRange(_musicVsTs ? musicTsGap1dData : musicPdpGap1dData, ["g"], tMinGap1d, gapTime, null),
    [_musicVsTs, musicTsGap1dData, musicPdpGap1dData, tMinGap1d, gapTime]);
  const sDomMusicGap1h = useSmoothBounds(roundDomain(domMusicGap1h), smoothDur, musicSmoothEnabled);
  const sDomMusicGap1d = useSmoothBounds(roundDomain(domMusicGap1d), smoothDur, musicSmoothEnabled);
  // SB 60min total charts: plain x domains (the useSmoothBounds x-easing is not used).
  const sXPdp1h   = [tMinPdp1h, pdpTime];
  const sXTs1h    = [tMinTs1h, tsTime];
  const sXMusic1h = [tMinMusic1h, curTime];
  const sDomPdp1h   = _sDomPdp1h;
  const sDomTs1h    = _sDomTs1h;
  const sDomGap1h   = _sDomGap1h;
  const sDomGap1d   = _sDomGap1d;
  // SB V2 bottom gap: PDP - TS with AltScen on; TS - PDP otherwise (TS leads there).
  // Same series as the PDP/TS gap charts, negated; domains mirror accordingly.
  const _v2GapFlip = !ALT_SCEN;
  const _negG = (arr) => arr.map(d => (d.g == null ? d : { ...d, g: -d.g }));
  const _negDom = (dom) => (Array.isArray(dom) && typeof dom[0] === 'number' && typeof dom[1] === 'number') ? [-dom[1], -dom[0]] : dom;
  const v2Gap1hData   = useMemo(() => _v2GapFlip ? _negG(gap1hData)   : gap1hData,   [_v2GapFlip, gap1hData]);
  const v2Gap1dData   = useMemo(() => _v2GapFlip ? _negG(gap1dData)   : gap1dData,   [_v2GapFlip, gap1dData]);
  const v2HistGapData = useMemo(() => _v2GapFlip ? _negG(histGapData) : histGapData, [_v2GapFlip, histGapData]);
  const v2DomGap1h = _v2GapFlip ? _negDom(sDomGap1h) : sDomGap1h;
  const v2DomGap1d = _v2GapFlip ? _negDom(sDomGap1d) : sDomGap1d;
  // SB V2 top gap in 100M: TS - Music (T-Series is on top there), the Music/TS series negated.
  const m100TopGap1hData = useMemo(() => DATA_100M ? _negG(musicTsGap1hData) : [], [musicTsGap1hData]);
  const m100TopGap1dData = useMemo(() => DATA_100M ? _negG(musicTsGap1dData) : [], [musicTsGap1dData]);
  const m100TopHistData  = useMemo(() => DATA_100M ? _negG(musicTsHistGapData) : [], [musicTsHistGapData]);

  // Rates
  const pdpPerMin = useMemo(() => getMomentaryRate(pos, "pt"), [pos]);
  const tsPerMin = useMemo(() => getMomentaryRate(pos, "tt"), [pos]);

  // Subs/min table - SINGLE time reference for the whole table (subs/min, the
  // milestone predictions, AND the audit display) so they all flip together:
  //   - Min Snap on: refresh once per minute, at the (minute + desync*60s) mark.
  //     desync 0 -> :00, 0.7 -> :42.000, 0.69 -> :41.400.
  //   - RT, no snap: refresh at the desync MIDPOINT (rtDisplay.midT, the same
  //     slot the Sub Gap / SB counter use), not per-channel.
  //   - otherwise: curTime.
  const tableTime = minuteSnapEff
    ? (() => { const off = desyncEff * 60000; return Math.floor((curTime - off) / 60000) * 60000 + off; })()
    : (isRTMode && rtDisplay.midT != null ? rtDisplay.midT : curTime);
  const tablePos = tsToPos(tableTime);
  const tableIntIdx = Math.max(SEEK_START, Math.min(Math.floor(tablePos), maxIdx));
  const tableFrac = tablePos - tableIntIdx;
  const tablePoint = (tableFrac > 0.001 && tableIntIdx < maxIdx) ? interpolate(tableIntIdx, tableFrac) : RAW[tableIntIdx];
  const _rdTableNow = rdAt(tableTime);
  const tableDisplayPt = _rdTableNow ? Math.round(_rdTableNow.pdp) : (tablePoint?.pt != null ? Math.round(tablePoint.pt) : null);
  const tableDisplayTt = _rdTableNow ? Math.round(_rdTableNow.ts)  : (tablePoint?.tt != null ? Math.round(tablePoint.tt) : null);

  // Quantize curTime to 10s buckets - rates don't change meaningfully
  // between ticks, and in rAF modes curTime fires at 60fps otherwise.
  const _curTime10s = Math.floor(curTime / 10000);
  const _use1mInterp = speedMode === "1m" && !minuteSnapEff;
  const subsPerMinTable = useMemo(() => {
    const lookbacks = [1/60, 5/60, 1, 12, 24, 48, 72, 120, 168, 336, 720];
    // Binary lookup: returns null when lookback window starts before REAL_DATA_START_MS
    // (100M reads its hourly history there).
    const rdRate = (key, lb) => {
      const t1 = tableTime;
      const t0 = t1 - lb * HOUR_MS;
      const v1 = rdAt(t1);
      const v0 = rdAt(t0) ?? (DATA_100M ? m100HistoryAt(t0) : null);
      if (!v1 || !v0) return null;
      return ((key === 'pdp' ? v1.pdp : v1.ts) - (key === 'pdp' ? v0.pdp : v0.ts)) / (lb * 60);
    };
    // YT Music (AltScen): from its noisy daily bridge; null outside its data range.
    const musicAt = (t) => {
      if (!MUSIC_RAW.length || t < MUSIC_RAW[0].t || t > MUSIC_RAW[MUSIC_RAW.length - 1].t) return null;
      return channelNoisyValueAt('music', 1, t) ?? getChannelOrganicAt(t, 'music');
    };
    const musicRate = (lb) => {
      const v1 = musicAt(tableTime), v0 = musicAt(tableTime - lb * HOUR_MS);
      return (v1 == null || v0 == null) ? null : (v1 - v0) / (lb * 60);
    };
    return {
      pdp:   lookbacks.map(lb => rdRate('pdp', lb)),
      ts:    lookbacks.map(lb => rdRate('ts',  lb)),
      music: MUSIC_RAW.length ? lookbacks.map(musicRate) : null,
    };
  }, [tableTime, realDataReady, rdLerp]);

  // - Audit Display (precomputed) -
  // AUDITS[i] = [dataIndex, channel, change, timestamp, displayTimeStr]
  // Just find the most recent audit for each channel before current position.
  const fmtAuditChange = (v) => {
    if (v == null) return "";
    const abs = Math.abs(v);
    const s = abs >= 1000 ? (Math.trunc(abs / 100) / 10).toFixed(1)+"k" : abs.toString();
    return (v >= 0 ? "+" : "-") + s;
  };

  const auditDisplay = useMemo(() => {
    if (appMode === 'real') {
      let pdp = null, ts = null;
      for (let i = REAL_AUDITS_SHOWN.length - 1; i >= 0; i--) {
        const a = REAL_AUDITS_SHOWN[i];
        if (a.ms > tableTime) continue;
        if (a.channel === 'pdp' && !pdp) pdp = { time: _fmtAuditDisplayTime(a.ms), change: a.minute_total };
        if (a.channel === 'ts'  && !ts)  ts  = { time: _fmtAuditDisplayTime(a.ms), change: a.minute_total };
        if (pdp && ts) break;
      }
      return { pdp, ts };
    }
    let pdp = null, ts = null;
    for (let i = AUDITS.length - 1; i >= 0; i--) {
      const [, ch, change, auditTs, time] = AUDITS[i];
      if (auditTs > tableTime) continue;
      if (ch === "pdp" && !pdp) pdp = { time, change };
      if (ch === "ts" && !ts) ts = { time, change };
      if (pdp && ts) break;
    }
    return { pdp, ts };
  }, [tableTime, appMode, dispTz, realDataReady]);

  const musicArrowSeekRef = useRef(true);
  const skipMusicSyncRef = useRef(false);
  const gapLabelRef = useRef(null);
  const [gapLabelScale, setGapLabelScale] = useState(1);

  // - Keyboard -
  useEffect(() => { console.log('%c[Keybinds] H = show/hide playback toolbar | Space = play/pause | Arrow keys = seek', 'color:#4a8fc0'); }, []);
  useEffect(() => {
    const handler = (e) => {
      if (e.target.closest?.("[popover]")) return;   // Settings panel: native keys (Space toggles, Esc closes)
      if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") {
        if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); e.target.blur(); }
        return;
      }
      if (e.code === "Space") { e.preventDefault(); if (!musicArrowSeekRef.current) skipMusicSyncRef.current = true; dispatch({type:"TOGGLE_PLAY"}); return; }
      if (e.shiftKey && e.key === "H") { if (!DEV_MODE_ALLOWED) return; setDevMode(v => { const n=!v; try{localStorage.setItem('pvt_devmode',n?'1':'0');}catch{} return n; }); return; }
      if (e.key === "h" || e.key === "H") { setBarHidden(v => !v); return; }
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const dir = e.key === "ArrowRight" ? 1 : -1;
      let delta;
      if (isDyn) delta = dir * getDynSpeed(dynGapRef.current(posRef.current)) * 5 / 3600;
      else if (isRTSpeedMode(speedMode)) delta = dir * 5 / 3600;
      else if (speedMode === "1m") delta = dir * 5 / 60;
      else delta = 0;
      delta *= mult;
      const next = Math.max(SEEK_START, Math.min(effectiveMaxIdx, posRef.current + delta));
      posRef.current = next; setPos(next); clearRT(); dispatch({type:"BUMP_SEEK"});
      setTickerNudge(v => ({ n: v.n + 1, dir }));
      if (musicArrowSeekRef.current) musicSeekRef.current?.(dir);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [maxIdx, effectiveMaxIdx, speedMode, isDyn, mult]);

  // - Main playback loop (rAF-paced; handles 1m, 1h, and Dynamic) -
  // RT modes (frt/rt/crt) are handled by their own setInterval /
  // dedicated rAF effects below. When isDyn is on, this effect takes
  // over even if the dropdown mode is RT - the dyn toggle is the
  // override.
  useEffect(() => {
    if (!playing) return;
    if (isRTSpeedMode(speedMode)) return;
    let last = performance.now();
    // Dynamic: ease the rate toward the target in log space (~0.5s to settle)
    // so ladder / slowdown changes don't jump.
    let smMult = effectiveMultRef.current;
    const step = (now) => {
      const dt = now - last; last = now;
      let inc;
      if (speedMode === "1m") inc = dt/60000;
      else inc = 0;
      const target = effectiveMultRef.current;
      // The 10M slow windows are short enough to be crossed in a few frames at full rate: never step
      // over one, and take its rate at once inside it instead of easing.
      const at = posRef.current;
      const slow = isDyn ? getPdp10mMs().map(m => [tsToPos(m - PDP_10M_SLOW_MS), tsToPos(m + PDP_10M_SLOW_MS)]) : [];
      if (isDyn && smMult > 0 && target > 0 && !slow.some(([a, b]) => at >= a && at <= b)) {
        smMult = Math.exp(lerp(Math.log(smMult), Math.log(target), 1 - Math.exp(-dt / 120)));
      } else smMult = target;
      inc *= smMult;
      let next = at + (reverse ? -inc : inc);
      // Entering a window: stop one second inside its edge for this frame.
      const ahead = slow.find(([a, b]) => reverse ? at > b && next < b : at < a && next > a);
      if (ahead) next = reverse ? ahead[1] - 1 / 3600 : ahead[0] + 1 / 3600;
      if (!reverse && next >= effectiveMaxIdx) { posRef.current=effectiveMaxIdx; setPos(effectiveMaxIdx); dispatch({type:"STOP"}); return; }
      if (reverse && next < SEEK_START) { posRef.current=SEEK_START; setPos(SEEK_START); dispatch({type:"STOP"}); return; }
      posRef.current = next; setPos(next);
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [playing, speedMode, isDyn, reverse, mult, effectiveMaxIdx]);

  // - RT mode interval -
  // Pausing mid-tick is continuous: the playhead moves to the exact pause moment and the
  // tick phase + pending staggered updates are carried over, so resuming picks up where
  // it left off instead of re-seeding / restarting the tick.
  const rtCarryRef = useRef(null);
  useEffect(() => {
    if (!isRTSpeedMode(speedMode)) { rtCarryRef.current = null; return; }
    if (!playing) return;
    // One tick per rtInterval sim-seconds at any speed; each tick advances by real
    // elapsed time x mult, so the overall sim-rate stays equal to mult.
    const getTickMs = () => rtRollDuration(rtInterval, effectiveMultRef.current);
    const gauss = () => Math.sqrt(-2*Math.log(Math.random()+1e-10))*Math.cos(2*Math.PI*Math.random());

    // Resume only if nothing moved the playhead (seek / Now / mode switch) while paused.
    const carry = rtCarryRef.current;
    rtCarryRef.current = null;
    const resume = carry && carry.pos === posRef.current && carry.reverse === reverse && rtDisplay.pt != null;

    // Seed display at effect setup from binary.
    if (!resume) {
      const rdSeed = realDataAt(curTime);
      if (rdSeed) {
        setRtDisplay({ pt: rdSeed.pdp, tt: rdSeed.ts, sb: null, ftv: null,
          gap: rdSeed.pdp - rdSeed.ts,
          ptT: curTime, ttT: curTime, sbT: curTime, ftvT: curTime, midT: curTime });
      }
    }

    const pending = [];
    const schedule = (fn, delay) => {
      const p = { fn, due: performance.now() + delay, done: false };
      p.id = setTimeout(() => { p.done = true; fn(); }, delay);
      pending.push(p);
    };
    let tickId, ended = false, expectedPos = posRef.current;
    let lastTick = performance.now();
    const tick = () => {
      const actualMs = getTickMs();
      // Advance by REAL elapsed wall-clock time, not a fixed per-tick amount, so
      // dropped frames / setTimeout jank can't make RT drift slower than 1x - a
      // late tick advances proportionally more and stays on the realtime clock.
      const now = performance.now();
      let realMs = now - lastTick; lastTick = now;
      if (realMs < 0) realMs = 0;
      const advanceSec = realMs / 1000 * effectiveMultRef.current;
      const advance = (reverse?-1:1)*advanceSec/3600;
      const next = posRef.current + advance;
      if (!reverse && next>=effectiveMaxIdx) { ended = true; posRef.current=effectiveMaxIdx; setPos(effectiveMaxIdx); dispatch({type:"STOP"}); return; }
      if (reverse && next<SEEK_START) { ended = true; posRef.current=SEEK_START; setPos(SEEK_START); dispatch({type:"STOP"}); return; }
      posRef.current = next; setPos(next); expectedPos = next;
      for (let i = pending.length - 1; i >= 0; i--) if (pending[i].done) pending.splice(i, 1);

      const tNow = REAL_DATA_START_MS + next * HOUR_MS;
      const sbNow  = channelNoisyValueAt('sb_real',  1, tNow) ?? dailyInterp(SBD_REAL, tNow);
      const ftvNow = channelNoisyValueAt('ftv_real', 1, tNow) ?? dailyInterp(FTVD_REAL, tNow);

      // PT/TT values: binary lookup.
      const _rdTick = realDataAt(tNow);
      const ptVal = _rdTick ? _rdTick.pdp : 0;
      const ttVal = _rdTick ? _rdTick.ts  : 0;

      const sbVal = sbNow;
      const ftvVal = ftvNow;
      const gapVal = ptVal - ttVal;
      // YT Music (AltScen only): noisy daily bridge, committed with SB at the midpoint slot.
      const musicVal = (MUSIC_RAW.length && tNow >= MUSIC_RAW[0].t && tNow <= MUSIC_RAW[MUSIC_RAW.length - 1].t)
        ? (() => { const v = channelNoisyValueAt('music', 1, tNow); return v != null ? Math.round(v) : null; })()
        : null;

      // Desync: PT updates immediately, TT lags by desync*actualMs (0..1 = 0..full period).
      // Gap fires at the midpoint (same slot as SB) using 1s-resolution noise.
      const delayTT = desyncEff * actualMs;
      const delaySB = delayTT / 2;
      const delayFTV = delayTT / 2;
      if (delayTT <= 0) {
        setRtDisplay(prev => ({ pt:ptVal, tt:ttVal, sb:sbVal, ftv:ftvVal, music:musicVal, gap:gapVal, ptT:tNow, ttT:tNow, sbT:tNow, ftvT:tNow, gapT: prev.ptT ?? tNow, midT:tNow }));
      } else {
        setRtDisplay(prev => ({ ...prev, pt:ptVal, ptT:tNow, gapT: prev.ptT ?? tNow }));
        // Midpoint slot (same as gap/SB counter): the whole subs/min + prediction
        // + audit table commits here, so its columns update together, not staggered.
        schedule(() => setRtDisplay(prev => ({ ...prev, sb:sbVal, sbT:tNow, music:musicVal, gap:gapVal, midT:tNow })), delaySB);
        schedule(() => setRtDisplay(prev => ({ ...prev, ftv:ftvVal, ftvT:tNow })), delayFTV);
        schedule(() => setRtDisplay(prev => ({ ...prev, tt:ttVal, ttT:tNow })), delayTT);
      }

      tickId = setTimeout(tick, actualMs);
    };
    if (resume) {
      carry.pending.forEach(p => schedule(p.fn, p.remaining));
      tickId = setTimeout(tick, Math.max(0, getTickMs() - carry.elapsedMs));
    } else {
      tickId = setTimeout(tick, getTickMs());
    }
    return () => {
      clearTimeout(tickId);
      pending.forEach(p => clearTimeout(p.id));
      // Seeked / ran off the end: nothing to carry.
      if (ended || posRef.current !== expectedPos) return;
      const now = performance.now();
      const elapsedMs = Math.max(0, now - lastTick);
      const p = Math.max(SEEK_START, Math.min(effectiveMaxIdx,
        posRef.current + (reverse ? -1 : 1) * elapsedMs / 1000 * effectiveMultRef.current / 3600));
      posRef.current = p; setPos(p);
      rtCarryRef.current = { pos: p, reverse, elapsedMs,
        pending: pending.filter(q => !q.done).map(q => ({ fn: q.fn, remaining: Math.max(0, q.due - now) })) };
    };
  }, [speedMode, playing, reverse, mult, effectiveMaxIdx, desyncEff, isDyn, appMode, rtInterval]);

  // - Clock ticker: advances every wall-clock second by 1 data-second x mult -
  // Non-RT (or paused) the clock is curTime itself, derived in render: keeping it in state cost
  // a second render and an interval re-subscribe on every rAF frame.
  const _rtClockOn = isRTSpeedMode(speedMode) && playing;
  const [rtClock, setRtClock] = useState(curTime);
  const rtClockLive = useRef(false);   // rtClock has been synced since RT playback started
  const clockPrev = useRef({ t: curTime, seek: seekToken });
  useEffect(() => {
    const prev = clockPrev.current;
    clockPrev.current = { t: curTime, seek: seekToken };
    if (!_rtClockOn) { rtClockLive.current = false; return; }
    // RT: tick every wall-clock second. A pan moves the clock by the pan itself, keeping the
    // seconds already counted since the last counter tick.
    if (rtClockLive.current && seekToken !== prev.seek) setRtClock(c => c + (curTime - prev.t));
    else setRtClock(curTime);
    rtClockLive.current = true;
    const iv = setInterval(() => {
      setRtClock(prev => prev + (reverse ? -1000 : 1000) * effectiveMultRef.current);
    }, 1000);
    return () => clearInterval(iv);
  }, [_rtClockOn, reverse, mult, curTime, seekToken]);
  const clockTime = (_rtClockOn && rtClockLive.current) ? rtClock : curTime;

  // - Display values -
  // RT modes get values from the rtDisplay state (set by the RT tick).
  // All non-RT paths read from the binary data buffer.
  const _rdNow = rdAt(curTime);
  const displayPt = (isRTMode && rtDisplay.pt!=null) ? rtDisplay.pt
    : _rdNow ? Math.round(_rdNow.pdp)
    : (curPoint?.pt!=null ? Math.round(curPoint.pt) : null);
  const displayTt = (isRTMode && rtDisplay.tt!=null) ? rtDisplay.tt
    : _rdNow ? Math.round(_rdNow.ts)
    : (curPoint?.tt!=null ? Math.round(curPoint.tt) : null);
  // Raw (unrounded) for milestone bar - float updates every frame so the
  // progress pct animates continuously rather than stepping at integer boundaries.
  const mileDisplayPt = (isRTMode && rtDisplay.pt!=null) ? rtDisplay.pt
    : _rdNow ? _rdNow.pdp : curPoint?.pt ?? null;
  const mileDisplayTt = (isRTMode && rtDisplay.tt!=null) ? rtDisplay.tt
    : _rdNow ? _rdNow.ts  : curPoint?.tt ?? null;
  // displaySB / displayFTV dispatch:
  //   - RT modes (rt/frt/crt) read from rtDisplay, populated by the RT
  //     setInterval which now reads noisy values via dailyInterp(arr, t,
  //     periodSec). Fall back to curSB on the very first frame before
  //     rtDisplay is set.
  //   - 1m mode is NRT-style for animation (advances via the rAF tick)
  //     but useNoise is true for it, so the counter must show the same
  //     multinomial-bridge + Skellam noise the chart shows. Read directly
  //     from the noise pipeline at curTime via dailyInterp's periodSec
  //     dispatch - this skips the rAF-tick poissonDraw accumulator (which
  //     was a smooth-rate model anyway) and reuses the exact same noise
  //     functions PDP/TS use.
  //   - All other modes (normal speed, paused, etc.) use the smooth
  //     cubic baseline curSB / curFTV.
  // displaySB / displayFTV are defined just below, after _channelDisplayAt,
  // so their stale/seek fallback can reuse the same noisy-bridge sampler the
  // other channels use (otherwise seeking flashes the smooth cubic for one
  // frame before the next RT tick repopulates rtDisplay with the noisy value).

  const _channelDisplayAt = (ch) => {
    const src = CHANNEL_SOURCE[ch];
    if (!src || !src.raw || !src.raw.length) return null;
    const t = curTime;
    if (t < src.raw[0].t || t > src.raw[src.raw.length - 1].t) return null;
    if (useNoise) {
      const v = (speedMode === "1m" ? channelNoisyValueAtInterp : channelNoisyValueAt)(ch, rtPeriodSec, t);
      return v != null ? Math.round(v) : null;
    }
    const v = getChannelOrganicAt(t, ch);
    return v != null ? Math.round(v + getCumAudit(t, ch)) : null;
  };
  // SB / FTV: when the RT-tick value is missing (seek / first frame / pause
  // after seek), fall back to the noisy bridge via _channelDisplayAt.
  // curSB/curFTV remain the out-of-window fallback.
  const displaySB  = (isRTMode && rtDisplay.sb  != null) ? rtDisplay.sb
    : (_channelDisplayAt('sb_real')  ?? curSB);
  const displayFTV = (isRTMode && rtDisplay.ftv != null) ? rtDisplay.ftv
    : (_channelDisplayAt('ftv_real') ?? curFTV);
  // AltScen-only channels; null outside their data range (and always null with AltScen off).
  const displayMusic  = (isRTMode && rtDisplay.music != null) ? rtDisplay.music : _channelDisplayAt('music');
  const displaySlowly = _channelDisplayAt('slowly');

  // Dynamic-mode gap source - the SAME gap the user actually sees on
  // screen. Reading from the displayed values (which include the noisy
  // bridge / Skellam overlay when useNoise is on) means the speed
  // ladder switches tiers at the moment the visible gap crosses a
  // threshold, not when the underlying cubic baseline does.
  // The position argument is preserved for signature compatibility but
  // ignored - the displayed values already correspond to the current
  // playhead time.
  dynGapRef.current = (_p) => {
    if (displayPt == null || displayTt == null) return null;
    return Math.min(
      Math.abs(displayPt - displayTt),
      Math.abs(displayPt - 100_000_000),
      Math.abs(displayTt - 100_000_000)
    );
  };
  const modeBaseSec = speedMode === "1m" ? 60 : 1;
  const dynSlow = isDyn ? getDynSlowFactor(displayPt, displayTt, curTime) : 1;
  const dyn100m = isDyn ? getDyn100mOverride(curTime) : null;
  const dynRate = isDyn ? (dyn100m ?? roundDynRate(getDynSpeed(dynGapRef.current(pos) ?? 0) * dynSlow)) : null;
  effectiveMult = isDyn ? mult * dynRate / modeBaseSec : mult;
  effectiveMultRef.current = effectiveMult;
  const currentGap = (isRTMode && rtDisplay.gap != null)
    ? rtDisplay.gap
    : (displayPt != null && displayTt != null ? displayPt - displayTt : null);

  // Predict Overtake only takes effect while an overtake is still ahead: the
  // gap must be > 0 and at least one of the 1-30 day avg columns must predict
  // T-Series passing PewDiePie within a year. It is also hidden while T-Series
  // has been ahead at any point in the last 24 hours. Re-evaluated only when the table
  // updates (tableTime), not on every counter tick.
  const sbOvertakeActive = useMemo(() => {
    if (!sbOvertake) return false;
    if (tsAheadBetween(tableTime - DAY_MS, tableTime)) return false;
    const gap = tableDisplayPt != null && tableDisplayTt != null ? tableDisplayPt - tableDisplayTt : currentGap;
    return [4,5,6,7,8,9,10].some(ri => overtakeInMs(gap, subsPerMinTable.pdp[ri], subsPerMinTable.ts[ri]) != null);
  }, [sbOvertake, realDataReady, tableTime, subsPerMinTable]);

  // effectiveSpeed: absolute sim-sec/real-sec shown next to the Dynamic button.
  // Multiplied by modeBaseSec so 1min/s and 1hr/s modes display the true combined rate.
  const effectiveSpeed = isDyn ? dynRate * shownMult : null;
  // Sim-seconds per real second in every mode, for the Default dashboard's Playback Speed.
  // Like every speed readout, it leaves hiddenMult out.
  const simSpeed = effectiveSpeed ?? shownMult * modeBaseSec;
  const simSpeedDigits = { maximumFractionDigits: simSpeed < 10 ? 3 : simSpeed < 100 ? 1 : 0 };
  const simSpeedLabel = simSpeed.toLocaleString("en-US", simSpeedDigits) + "s/s";
  const dur = rtRollAnimDuration(rtInterval, effectiveMult);
  _odoIntervalSec = rtInterval;

  // LAYOUT: SocialBlade counter helper - see LAYOUTS.md
  const renderCounter = (value) => {
    if (isRTMode) return <CasinoCounter value={value} duration={dur} seekToken={seekToken}/>;
    return <CasinoStatic value={value}/>;
  };

  // Unified SocialBlade channel card. Renders the sub-count + profile pic +
  // channel name + SB watermark + subtitle as a single self-contained unit.
  //
  // IMPORTANT: this is a plain helper function, NOT a React component. If
  // it were declared as `const SbChannelCard = (...) => (...)` and used as
  // <SbChannelCard .../>, React would treat each parent render as a fresh
  // component type (since the function reference is recreated every render
  // of the closure scope), unmount and remount the entire subtree, and the
  // <CasinoCounter> inside it would lose its animation state every tick,
  // turning the rolling odometer into static text. Calling it as a regular
  // function and returning JSX avoids that entirely.
  //
  // Layout: outer wrapper at (left, top) with size (width, height). Inside
  // sits ONE scaled subtree at (0, 0) carrying the watermark plus the icon,
  // name, counter, and subtitle. The `scale` prop scales the whole inner
  // subtree as a coherent unit, including the watermark. All offset props
  // (bgWatermark, iconPos, namePos, counterPos, subtitlePos) are in the
  // inner subtree's UN-scaled coordinate space, so the two main channels
  // can pass their original hand-tuned offsets verbatim.
  //
  // - bgWatermark: optional; SB background watermark, pass null to omit.
  // - subtitlePos: optional; pass null to omit the subtitle line entirely
  //   (used by the compact Social Blade channel card which has no subtitle).
  // LAYOUT: SocialBlade card ONLY - see LAYOUTS.md
  const sbChannelCard = ({
    left, top, width, height, scale = 1,
    bgWatermark,
    bgWatermarkBelow = false, // render the watermark at z-index 0 so it sits
                              //   below the page charts (only safe when the
                              //   card has no solidBackground).
    bgClipW = null,           // optional visual-px width of the watermark clip
                              //   box (default = full card). Smaller value keeps
                              //   the watermark from bleeding into neighbours on
                              //   the card's right edge.
    bgExtendLeft = 0,         // visual-px amount to extend the clip box leftward past
                              //   the card's left edge, exposing watermark content
                              //   with negative x offsets.
    iconSrc,
    iconPos,
    nameText, nameIcon,
    namePos,
    counterValue,
    counterPos,
    subtitlePos,
    contentScale = 1,         // scale applied to the name+pfp+counter group only
    solidBackground = false,  // solid fill of the wrapper. Sits behind the watermark.
    dark = sbDark,            // false = light mode (white bg, dark counter text)
    bottomCutoff = 0,         // canvas pixels to clip from the wrapper's bottom edge.
                              //   Affects the solid background, the SB watermark, and the
                              //   subtitle (anything inside the scaled subtree). Foreground
                              //   elements (icon, name, counter) are not affected unless
                              //   they happen to fall in the clipped region.
    zIndex,                   // optional CSS z-index applied to the outer wrapper. Used
                              //   to position cards relative to charts/text/tables that
                              //   render later in the JSX but should appear visually
                              //   below or above the card.
    key,
  }) => {
    // Visual dimensions = unscaled width/height multiplied by scale. The
    // outer wrapper is sized to these visual dimensions so a card with
    // width:561, scale:0.5 occupies a 280.5x122 box. The wrapper matches
    // the visible card dimensions so its hit box and background stay aligned.
    const visualWidth  = width  * scale;
    const visualHeight = height * scale;
    // bottomCutoff is in canvas (visual) px, applied to the visual height.
    const effectiveHeight = Math.max(0, visualHeight - bottomCutoff);
    // Layout structure (chosen so bottomCutoff cleanly clips the watermark
    // and subtitle without ever clipping the centered counter text, which
    // can overflow the wrapper horizontally on small cards like SB):
    //
    //   outer wrapper (visual size, no clipping)
    //     +-- solid black fill (visual width x effectiveHeight)    [optional]
    //     +-- bg-clip subtree (overflow:hidden, height:effectiveHeight)
    //     |     +-- scaled inner: watermark + subtitle
    //     +-- foreground subtree (unclipped, full visual height)
    //           +-- scaled inner: icon, name, counter
    //
    // Splitting bg from foreground means bottomCutoff and the solid fill
    // affect only background visuals; overflow of the foreground counter
    // (which uses width:100% with text-align center and may exceed the
    // wrapper width) stays visible regardless of cutoff settings.
    return (
    <div key={key} style={{ position:"absolute", left, top, width:visualWidth, height:effectiveHeight, ...(zIndex != null ? {zIndex} : {}) }}>
      {solidBackground && (
        <div style={{ position:"absolute", left:0, top:0, width:visualWidth, height:effectiveHeight, background:SB_CARD_BG }}/>
      )}
      <div style={{ position:"absolute", left:-bgExtendLeft, top:0, width:(bgClipW != null ? bgClipW + bgExtendLeft : visualWidth + bgExtendLeft), height:effectiveHeight, overflow:"hidden", ...(bgWatermarkBelow ? {zIndex:0} : {}) }}>
        <div style={{ position:"absolute", left:0, top:0, width, height, transform:`scale(${scale})`, transformOrigin:"top left" }}>
          {bgWatermark && sbWatermark(bgWatermark.x, bgWatermark.y, bgWatermark.w, bgWatermark.h, dark)}
          {subtitlePos && (
            <div style={{ position:"absolute", left:subtitlePos.x, top:subtitlePos.y, fontFamily:"Roboto, sans-serif", fontSize:16 }}><span style={{color:dark?"#643F34":"#d64e33"}}>YouTube Live Subscriber Count</span><span style={{color:dark?"#686867":"#787373"}}> - Powered by SocialBlade.com</span></div>
          )}
        </div>
      </div>
      <div style={{ position:"absolute", left:0, top:0, width, height, transform:`scale(${scale})`, transformOrigin:"top left", ...(bgWatermarkBelow ? {zIndex:2} : {}) }}>
        {/* Header (profile picture + channel name) is centered horizontally
            as a single group within the card width. iconPos.x / namePos.x
            define the preserved horizontal gap; iconPos.y / namePos.y define
            the preserved vertical offsets. */}
        <div style={{ position:"absolute", left:0, top:iconPos.y, width:"100%", transform:`scale(${contentScale})`, transformOrigin:"top center" }}>
          <div style={{ position:"absolute", left:counterPos.x, top:0, width:"100%", display:"flex", justifyContent:"center", alignItems:"flex-start", gap: Math.max(0, namePos.x - iconPos.x - 50) }}>
            <div style={{ width:50, height:50, flexShrink:0 }}>
              <img src={iconSrc} style={{ width:50, height:50, border:`1px solid ${dark?red:"#e62117"}`, display:"block", boxSizing:"border-box" }}/>
              <div style={{ width:50, height:16, background:dark?red:"#e62117", display:"flex", alignItems:"center", justifyContent:"center", fontSize:14, fontWeight:700, color:"#fff" }}>+</div>
            </div>
            <div style={{ marginTop: namePos.y - iconPos.y, fontFamily:"Roboto, sans-serif", fontWeight:700, fontSize:32, color:dark?salmon:"#e62117", whiteSpace:"nowrap" }}>{nameText} {dark?nameIcon:React.cloneElement(nameIcon,{style:{...nameIcon.props.style,fill:"#555"}})}</div>
          </div>
          <div style={{ position:"absolute", left:counterPos.x, top:counterPos.y - iconPos.y, width:"100%", fontFamily:"Roboto, sans-serif", fontWeight:700, fontSize:95, color:dark?"#D6D6D6":"#232323", letterSpacing:1, lineHeight:1, textAlign:"center" }}>{renderCounter(counterValue)}</div>
        </div>
      </div>
    </div>
    );
  };

  const showMidMode = curTime >= TS_SLOWDOWN_TS;
  // Non-alt: V2 is always in the Music / T-Series / PewDiePie order (TS already leads).
  const showTsOverMode = !ALT_SCEN || curTime >= TS_LEAD_TS;
  const v2ForcedPreTrigger = false;   // no V1/V2 layout override in this app

  // Gap text label
  const gapLabel = (() => {
    const g = currentGap;
    if (g == null) return "Sub Gap: \u2014";
    if (g >= 0) return `Sub Gap: PewDiePie: +${Math.abs(g).toLocaleString()}`;
    return `Sub Gap: T-Series: +${Math.abs(g).toLocaleString()}`;
  })();

  const viewName = view === "dashboard" ? "Dashboard" : view === "flare" ? "Flare" : "SocialBlade";
  const desyncRow = isRTMode && <CfgRow label="Counters Desync Shift" hint="Offsets the T-Series counter updates from PewDiePie">
    <input type="range" min={0} max={1} step={0.01} value={desync} onChange={e=>dispatch({type:"SET_DESYNC",value:parseFloat(e.target.value)})}/>
    <output>{desync.toFixed(2)}</output>
  </CfgRow>;

  // Lowest flag: lowest gap so far, on the Sub Gap text's clock, in the selected display time
  // zone, and the lowest of the current day unless that is the same moment or it
  // isn't under the gap at the start of the day (by more than per-second jitter).
  const lowestGapLines = (() => {
    if (!showLowest || view !== "socialblade" || showSBv2 || !realDataReady) return [];
    const now = (isRTMode && rtDisplay.midT != null) ? rtDisplay.midT : curTime;
    const line = (name, low, withDay) => {
      if (now - low.t <= 60000) return `${name}: Happening now`;
      const d = new Date(low.t + _getDisplayOffset(low.t) * HOUR_MS);
      const day = d.getUTCDate(), h = d.getUTCHours();
      const suf = day >= 11 && day <= 13 ? "th" : (["th","st","nd","rd"][day % 10] ?? "th");
      const date = withDay ? `${d.toLocaleDateString("en-US", { timeZone:"UTC", month:"long" })} ${day}${suf}, ` : "";
      const p = (v) => String(v).padStart(2, "0");
      return `${name}: ${low.gap.toLocaleString()} (${date}${h % 12 || 12}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}${h < 12 ? "am" : "pm"} ${_dispTzLabel(low.t)})`;
    };
    const low = lowestGapAt(now);
    if (!low) return [];
    const lines = [line("Lowest", low, true)];
    const midnight = Math.floor((now + _getDisplayOffset(now) * HOUR_MS) / DAY_MS) * DAY_MS;   // local, as if UTC
    const dayStart = midnight - _getDisplayOffset(midnight - _getDisplayOffset(now) * HOUR_MS) * HOUR_MS;
    const today = lowestGapBetween(dayStart, now);
    const atStart = lowestGapBetween(dayStart, dayStart);
    if (today && atStart && today.t !== low.t && atStart.gap - today.gap > LOWEST_TODAY_JITTER) lines.push(line("Lowest Today", today, false));
    return lines;
  })();

  // Re-measure when the label grows, when the SB view mounts the span, and after web fonts load.
  const [fontsReady, setFontsReady] = useState(false);
  useEffect(() => { document.fonts?.ready.then(() => setFontsReady(true)); }, []);
  useLayoutEffect(() => {
    const el = gapLabelRef.current;
    if (!el) return;
    const maxW = 455;
    const w = el.offsetWidth;
    const scale = w > maxW ? maxW / w : 1;
    setGapLabelScale(prev => Math.abs(prev - scale) < 0.001 ? prev : scale);
  }, [gapLabel.length, view, sbDark, fontsReady]);

  // Milestone predictions
  const nextMs = (v) => v!=null ? Math.ceil(v/1e6)*1e6 : null;
  const etaDate = (subs, daily) => {
    if (subs==null || daily==null || daily<=0) return null;
    const remaining = nextMs(subs) - subs;
    if (remaining <= 0) return null;
    return new Date(tableTime + (remaining/daily)*86400000);
  };
  // Next round milestone (80M, 90M, 100M, ...)
  const nextRoundMs = (v) => v!=null ? (Math.floor(v/1e7)+1)*1e7 : null;
  const etaRound = (subs, daily) => {
    if (subs==null || daily==null || daily<=0) return null;
    return new Date(tableTime + ((nextRoundMs(subs)-subs)/daily)*86400000);
  };
  const fmtEta = (d) => {
    if (!d) return "\u2014";
    const ts = d.getTime();
    const etOff = _getDisplayOffset(ts);
    const et = new Date(ts + etOff * 3600000);
    const mon = et.toLocaleDateString("en-US",{timeZone:"UTC",month:"short",day:"numeric"});
    const hr = et.getUTCHours();
    return mon+" "+(hr%12||12)+(hr<12?"am":"pm")+" "+_dispTzLabel(ts);
  };
  // When Min Snap is on, milestone predictions use the INTEGER-rounded 1-day
  // avg subs/min (the value actually displayed in the table's 24h cell -
  // lookbacks index 4 = 24 hours), converted to subs/day for the ETA
  // functions. Otherwise they use the raw per-day field from the data.
  // In Real Data mode always use the binary-derived 24h rate (no tablePoint.pd).
  const predRatePdp = (appMode === 'real' || minuteSnapEff)
    ? (typeof subsPerMinTable.pdp[4] === 'number' ? Math.round(subsPerMinTable.pdp[4]) * 1440 : null)
    : tablePoint?.pd;
  const predRateTs = (appMode === 'real' || minuteSnapEff)
    ? (typeof subsPerMinTable.ts[4] === 'number'  ? Math.round(subsPerMinTable.ts[4])  * 1440 : null)
    : tablePoint?.td;
  const pdpNextMs = nextMs(tableDisplayPt);
  const tsNextMs = nextMs(tableDisplayTt);
  const pdpMsEta = etaDate(tableDisplayPt, predRatePdp);
  const tsMsEta = etaDate(tableDisplayTt, predRateTs);
  // Blank when the next 1M milestone is the round one (the row below already shows it).
  const roundMsText = (name, subs, daily) => {
    const ms = nextRoundMs(subs);
    return ms==null || ms===nextMs(subs) ? "" : `${name} to ${ms/1e6}M by: ${fmtEta(etaRound(subs, daily))}`;
  };

  // In Real Data mode, null with a lookback that starts before binary coverage = TBD.
  const fmtSpm = (v, lbH) => {
    if (v == null) {
      if (appMode === 'real' && lbH != null && tableTime - lbH * HOUR_MS < REAL_DATA_START_MS)
        return 'TBD';
      return "\u2014";
    }
    return Math.round(v).toLocaleString();
  };

  // Scale
  const [scale, setScale] = useState(1);
  const containerRef = useRef(null);

  // Music player removed.
  const musicEnabled = false;
  const musicArrowSeek = false;
  musicArrowSeekRef.current = musicArrowSeek;
  const musicPlaylist = [];
  const musicIdx = 0;
  const musicPlaying = false;
  const musicLibrary = null;
  const audioRef = useRef(null);
  // Music player logic removed.
  const musicHandleEndRef = useRef(null);
  musicHandleEndRef.current = () => {};
  const fpsDisplayRef = useRef(null);
  const musicFileOf = (song) => { const s = String(song); const ci = s.indexOf('::'); return ci >= 0 ? s.slice(ci + 2) : s; };
  const musicPickRandom = () => {};
  const musicSeekRef = useRef(null);
  musicSeekRef.current = () => {};
  const hasVisitedFlareRef = useRef(false);
  const musicLiveTrack = false;
  const musicMeta = { artist: "", title: "" };
  const analyserRef = useRef(null);
  const freqDataRef = useRef(null);
  useEffect(() => {
    const handleResize = () => {
      const barH = barHidden ? 0 : ctrlBarH;
      const sw = window.innerWidth / 1280;
      const sh = (window.innerHeight - barH) / 720;
      setScale(Math.min(sw, sh));
    };
    handleResize();
    setTimeout(handleResize, 0);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [menuOpen, barHidden, ctrlBarH]);


  // - Dashboard data -
  // Dashboard scoreboard scale when charts are off
  const dashScoreRef = useRef(null);
  const dashMileRef = useRef(null);
  const [dashScoreScale, setDashScoreScale] = useState(1);
  const [dashTargetH, setDashTargetH] = useState(0);
  const eDC = DC;
  useEffect(() => {
    let frames = [];
    let raf;
    const tick = (now) => {
      frames.push(now);
      if (frames.length > 60) frames.shift();
      if (frames.length >= 2 && fpsDisplayRef.current) {
        const fps = (frames.length - 1) / ((frames[frames.length - 1] - frames[0]) / 1000);
        fpsDisplayRef.current.textContent = Math.round(fps) + ' fps';
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  const dashFont = "'Inter','Roboto',system-ui,-apple-system,'Segoe UI',sans-serif";

  // flareHides/FLARE_HIDDEN removed with Flare decoupling; stub left so
  // `!flareHides(key) && X` sites keep rendering X until their guards are
  // cleaned up. Flare-specific hiding now belongs inside FlareView.
  const flareHides = () => false;
  useEffect(() => {
    if (view !== "dashboard") { setDashScoreScale(1); setDashTargetH(0); return; }
    const measure = () => {
      const el = dashScoreRef.current;
      if (!el) return;
      // Measure natural dimensions by temporarily forcing zoom=1 and width=max-content
      // inline - all within the same JS tick so the browser never paints the
      // intermediate scale=1 state.
      const prevZoom = el.style.zoom;
      const prevWidth = el.style.width;
      el.style.zoom = '1';
      el.style.width = 'max-content';
      const natW = el.offsetWidth;  // forces reflow, but no paint until JS yields
      const natH = el.offsetHeight;
      el.style.zoom = prevZoom;
      el.style.width = prevWidth;
      if (natW < 10 || natH < 10) return;
      const barH = barHidden ? 0 : ctrlBarH;
      const availH = window.innerHeight - barH - 20;
      const availW = window.innerWidth - 64;
      const zByW = availW / natW;

      if (dashShowCharts) {
        setDashScoreScale(1);
        setDashTargetH(0);
      } else {
        const zByH = availH / natH;
        const z = Math.min(zByW, zByH);
        const targetH = availH / z;
        setDashScoreScale(z);
        setDashTargetH(targetH);
      }
    };
    requestAnimationFrame(measure);
    const onResize = () => requestAnimationFrame(measure);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [view, dashShowCharts, menuOpen, barHidden, ctrlBarH]);

  const pdpLeading =displayPt != null && displayTt != null && displayPt >= displayTt;

  const fmtLeadDuration = (ms) => {
    if (ms == null || ms < 0) return "\u2014";
    const s = Math.floor(ms / 1000) % 60;
    const m = Math.floor(ms / 60000) % 60;
    const h = Math.floor(ms / 3600000) % 24;
    const d = Math.floor(ms / 86400000);
    if (d > 0) return `${d}d ${String(h).padStart(2,"0")}h ${String(m).padStart(2,"0")}m ${String(s).padStart(2,"0")}s`;
    if (h > 0) return `${String(h).padStart(2,"0")}h ${String(m).padStart(2,"0")}m ${String(s).padStart(2,"0")}s`;
    return `${String(m).padStart(2,"0")}m ${String(s).padStart(2,"0")}s`;
  };

  // Flare leadership-crossings: built lazily in an effect (off the render
  // path, so the scan can never block a paint) and only when the Flare
  // view with Extra Info is actually being shown. Results are stored in
  // state; the per-frame binary search reads whatever's currently in
  // state. If the Flare view isn't the active view, or Extra Info is off,
  // we leave the crossings array empty and pay nothing. Effect re-runs
  // only when (flareNeeded, useNoise, rtPeriodSec) changes - never during
  // normal playback, only on view/toggle/speed-mode changes.
  //
  // Two-tier scan keeps the build cost down even when it does run. Most
  // hours have the two channels millions of subs apart; no per-sample
  // noise spike can flip the sign there, so we skip the per-sample walk
  // and just push the organic endpoint. Only hours where the organic
  // gap either changes sign across the boundary or sits within
  // NOISE_MARGIN of zero get the full noise scan.
  // Precomputed PDP↔TS gap-sign-flip timestamps. Built once per
  // (view, useNoise, rtPeriodSec) tuple in a useEffect, then queried via
  // O(log N) binary search from the render path. The precomputed timestamps
  // stay stable across seeks and distinguish "the gap just flipped" from
  // "we just rendered".
  //
  // Used by:
  //   - Flare view's "Time ahead:" readout
  //   - Dashboard's CHANNEL AHEAD duration
  //
  // If neither view needs it, we leave the array empty and pay nothing.
  // Effect re-runs only when (crossingsNeeded, useNoise, rtPeriodSec)
  // change - never during normal playback, only on view/toggle/speed.
  //
  // Two-tier scan keeps the build cost down even when it does run. Most
  // hours have the two channels millions of subs apart; no per-sample
  // noise spike can flip the sign there, so we skip the per-sample walk
  // and just push the organic endpoint. Only hours where the organic
  // gap either changes sign across the boundary or sits within
  // NOISE_MARGIN of zero get the full noise scan.
  const crossingsNeeded = (view === "flare" && flareExtraInfo) || view === "dashboard" || (view === "socialblade" && sbPassStats);
  const [gapCrossings, setGapCrossings] = useState([]);
  useEffect(() => {
    if (!crossingsNeeded) return; // keep last result - avoids clearing on flare view switch
    setGapCrossings(_gapCrossings ?? []);
  }, [crossingsNeeded, realDataReady]);

  const tsTotalSecsAhead = useMemo(() => {
    if (clockTime == null || gapCrossings.length === 0) return 0;
    // gapCrossings alternates: [0]=PDP->TS, [1]=TS->PDP, [2]=PDP->TS, ...
    // TS is ahead during even-indexed intervals: [c[0],c[1]], [c[2],c[3]], ...
    let total = 0;
    for (let i = 0; i < gapCrossings.length; i += 2) {
      const start = gapCrossings[i];
      if (start >= clockTime) break;
      const end = gapCrossings[i + 1];
      const effectiveEnd = (end != null && end < clockTime) ? end : clockTime;
      total += (effectiveEnd - start) / 1000;
      if (end == null || end >= clockTime) break;
    }
    return total;
  }, [clockTime, gapCrossings]);

  const tsTakeoverCount = useMemo(() => {
    if (clockTime == null || gapCrossings.length === 0) return 0;
    let count = 0;
    for (let i = 0; i < gapCrossings.length; i += 2) {
      if (gapCrossings[i] <= clockTime) count++;
      else break;
    }
    return count;
  }, [clockTime, gapCrossings]);

  // Legit takeovers: TS leads that lasted >= 10 seconds. The very first lead counts however short, as
  // one with the next that counts: so at least 1 once T-Series has been ahead. Their number, and the
  // last second T-Series was ahead at all (now, while it is; null if it never was).
  const [tsTakeoverCountLegit, tsLastAheadMs] = useMemo(() => {
    let count = 0, last = null;
    if (clockTime == null) return [count, last];
    for (let i = 0; i < gapCrossings.length; i += 2) {
      const start = gapCrossings[i];
      if (start > clockTime) break;
      const back = gapCrossings[i + 1];   // first second PewDiePie is ahead again
      const end = back != null ? Math.min(back, clockTime) : clockTime;
      if (end - start >= 10000) count++;
      last = back != null && back <= clockTime ? back - 1000 : clockTime;
    }
    return [last != null ? Math.max(1, count) : 0, last];
  }, [clockTime, gapCrossings]);

  // Pass stats (SocialBlade, above the Lowest text); empty until T-Series has passed.
  const sbPassStatsLines = (() => {
    if (!sbPassStats || view !== "socialblade" || showSBv2 || tsTakeoverCountLegit < 1) return [];
    const t = Math.floor(tsTotalSecsAhead);
    const d = Math.floor(t / 86400), h = Math.floor(t % 86400 / 3600), m = Math.floor(t % 3600 / 60), sec = t % 60;
    const dur = d > 0 ? `${d}d ${h}h ${m}m ${sec}s` : h > 0 ? `${h}h ${m}m ${sec}s` : `${m}m ${sec}s`;
    return [`Number of Overtakes: ${tsTakeoverCountLegit}`, `Total Time T-Series Ahead: ${dur}`];
  })();

  // CHANNEL AHEAD duration: binary search the same precomputed crossings
  // array the Flare view uses. O(log N) per render, no scanning, no ref
  // state, and matches Flare exactly at any given clockTime.
  //
  // While gapCrossings is still building (first frame after view switch /
  // noise-mode flip), fall back to a coarse RAW-only scan so the readout
  // doesn't show "-" during the brief async gap.
  const dashLeadMs = (() => {
    if (currentGap == null) return null;
    if (gapCrossings.length > 0) {
      let lo = 0, hi = gapCrossings.length - 1, best = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (gapCrossings[mid] <= clockTime) { best = mid; lo = mid + 1; }
        else { hi = mid - 1; }
      }
      const crossT = best >= 0 ? gapCrossings[best] : PDP_LEAD_SINCE;
      return Math.floor((clockTime - crossT) / 1000) * 1000;
    }
    // Fallback: crossings not computed yet (the per-second data is still loading).
    if (appMode === 'real') return null;
    if (!RAW.length) return null;
    const curSign = currentGap >= 0;
    let since = PDP_LEAD_SINCE;
    for (let i = Math.min(intIdx, maxIdx); i >= 1; i--) {
      const prevS = RAW[i-1].pt - RAW[i-1].tt >= 0;
      if (prevS !== curSign) {
        const g0 = RAW[i-1].pt - RAW[i-1].tt;
        const g1 = RAW[i].pt - RAW[i].tt;
        const frac = g0 / (g0 - g1);
        since = RAW[i-1].t + frac * (RAW[i].t - RAW[i-1].t);
        break;
      }
    }
    return Math.floor((clockTime - since) / 1000) * 1000;
  })();

  // Shared builders for gain-tier chart data. Algorithm lives once; callers
  // supply channel-specific samplers and key names.

  // Tick tier (ci 0,1): sub-minute step, re-samples every 10 sim-seconds.
  function _buildGainTick(ci, { tMinCh, tMaxCh, curTime, rtPeriodSec, useNoise, sampleA, sampleB, nrtBoth, keyA, keyB, stripAudits, sampleAOrg, sampleBOrg, nrtBothOrg }) {
    const [lb, span, , rawStep] = gainCharts[ci];
    const lbMs = Math.round(lb * HOUR_MS);
    // Audit filter applies to every gain chart: use the organic samplers so audit
    // jumps drop out of the growth delta (gap stays audit-inclusive below).
    const strip = stripAudits;
    const sA = strip && sampleAOrg ? sampleAOrg : sampleA;
    const sB = strip && sampleBOrg ? sampleBOrg : sampleB;
    const nb = strip && nrtBothOrg ? nrtBothOrg : nrtBoth;
    const stepMs = Math.abs(rawStep) * rtPeriodSec * 2000;
    const qTime = Math.floor(curTime / 10000) * 10000;
    const tEnd = tMaxCh != null ? Math.min(qTime, tMaxCh) : qTime;
    const tStart = Math.max(tMinCh, tEnd - span * HOUR_MS);
    const shift = Math.round(lbMs / stepMs);
    const extStart = tStart - stepMs * 8 - lbMs;   // hidden points before the left edge
    const extEnd = tEnd + 10000 + stepMs * 2;
    if (useNoise) {
      const nowA = sA(extStart, extEnd, stepMs);
      const nowB = sB(extStart, extEnd, stepMs);
      // gap stays audit-inclusive even when the gain is audit-stripped.
      const gapA = strip ? sampleA(extStart, extEnd, stepMs) : nowA;
      const gapB = strip ? sampleB(extStart, extEnd, stepMs) : nowB;
      const data = [], n = Math.min(nowA.length, nowB.length, gapA.length, gapB.length);
      for (let i = shift; i < n; i++)
        data.push({ t: nowA[i].t, [keyA]: Math.round(nowA[i].v - nowA[i-shift].v), [keyB]: Math.round(nowB[i].v - nowB[i-shift].v), gap: Math.round(gapA[i].v - gapB[i].v) });
      return data;
    }
    const alignedStart = Math.ceil(extStart / stepMs) * stepMs;
    const pts = [];
    for (let t = alignedStart; t <= extEnd; t += stepMs) { const b = nb(t); const bg = strip ? nrtBoth(t) : b; pts.push({ t, vA: b?.vA ?? null, vB: b?.vB ?? null, gA: bg?.vA ?? null, gB: bg?.vB ?? null }); }
    const data = [];
    for (let i = shift; i < pts.length; i++) {
      const s = pts[i], sp = pts[i-shift];
      if (s.vA != null && sp.vA != null)
        data.push({ t: s.t, [keyA]: Math.round(s.vA - sp.vA), [keyB]: Math.round(s.vB - sp.vB), gap: Math.round(s.gA - s.gB) });
    }
    return data;
  }

  // Minute tier (ci 2,3): 5-30min step, pre-computed to end of current hour.
  function _buildGainMinute(ci, { hourEnd, tMinCh, rtPeriodSec, useNoise, sampleA, sampleB, nrtBoth, keyA, keyB, stripAudits, sampleAOrg, sampleBOrg, nrtBothOrg }) {
    const [lb, span, , stepMs] = gainCharts[ci];
    const lbMs = Math.round(lb * HOUR_MS);
    const strip = stripAudits;   // 1hr (ci 2) and 12hr (ci 3) tiers
    const sA = strip && sampleAOrg ? sampleAOrg : sampleA;
    const sB = strip && sampleBOrg ? sampleBOrg : sampleB;
    const nb = strip && nrtBothOrg ? nrtBothOrg : nrtBoth;
    const tEnd = hourEnd;
    const tStart = Math.max(tMinCh, tEnd - span * HOUR_MS - HOUR_MS);
    const shift = Math.round(lbMs / stepMs);
    const extStart = tStart - stepMs - lbMs;
    const extEnd = tEnd + stepMs;
    if (useNoise) {
      const nowA = sA(extStart, extEnd, stepMs);
      const nowB = sB(extStart, extEnd, stepMs);
      // gap stays audit-inclusive even when the gain is audit-stripped.
      const gapA = strip ? sampleA(extStart, extEnd, stepMs) : nowA;
      const gapB = strip ? sampleB(extStart, extEnd, stepMs) : nowB;
      const data = [], n = Math.min(nowA.length, nowB.length, gapA.length, gapB.length);
      for (let i = shift; i < n; i++)
        data.push({ t: nowA[i].t, [keyA]: Math.round(nowA[i].v - nowA[i-shift].v), [keyB]: Math.round(nowB[i].v - nowB[i-shift].v), gap: Math.round(gapA[i].v - gapB[i].v) });
      return data;
    }
    const alignedStart = Math.ceil(extStart / stepMs) * stepMs;
    const pts = [];
    for (let t = alignedStart; t <= extEnd; t += stepMs) { const b = nb(t); const bg = strip ? nrtBoth(t) : b; pts.push({ t, vA: b?.vA ?? null, vB: b?.vB ?? null, gA: bg?.vA ?? null, gB: bg?.vB ?? null }); }
    const data = [];
    for (let i = shift; i < pts.length; i++) {
      const s = pts[i], sp = pts[i-shift];
      if (s.vA != null && sp.vA != null)
        data.push({ t: s.t, [keyA]: Math.round(s.vA - sp.vA), [keyB]: Math.round(s.vB - sp.vB), gap: Math.round(s.gA - s.gB) });
    }
    return data;
  }

  // Hourly tier (ci 4,5): walk pre-built hourlyPoints, compute gains via pastAt.
  // Callers build hourlyPoints (including any right-edge pin) and supply pastAt.
  function _buildGainHourly(ci, { tMinCh, hourlyPoints, pastAt, keyA, keyB, stripAudits, auditChans }) {
    const [lb] = gainCharts[ci];
    const lbMs = Math.round(lb * HOUR_MS);
    const strip = stripAudits && auditChans;   // 24hr (ci 4) + 48hr (ci 5) tiers
    const data = [];
    for (const { t, vA, vB } of hourlyPoints) {
      if (t - lbMs < tMinCh) continue;
      const past = pastAt(t - lbMs);
      if (!past) continue;
      let gA = vA - past.vA, gB = vB - past.vB;
      if (strip) {
        // strip the GAIN only; gap stays audit-inclusive below.
        gA -= getCumAudit(t, auditChans[0]) - getCumAudit(t - lbMs, auditChans[0]);
        gB -= getCumAudit(t, auditChans[1]) - getCumAudit(t - lbMs, auditChans[1]);
      }
      data.push({ t, [keyA]: Math.round(gA), [keyB]: Math.round(gB), gap: Math.round(vA - vB) });
    }
    return data;
  }

  // - Dashboard chart data -
  // Include 1 extra RAW point beyond each edge so the monotonic Hermite curve extends
  // smoothly past the domain boundary.
  const interpAt = useCallback((t) => {
    const p = tsToPos(t);
    if (p < 0 || p > maxIdx) return null;
    const idx = Math.max(0, Math.min(Math.floor(p), maxIdx - 1));
    const f = p - idx;
    return (f > 0.001 && idx < maxIdx) ? interpolate(idx, f) : RAW[idx];
  }, [maxIdx]);

  const dashTotalData = useMemo(() => {
    if (view !== "dashboard" || !dashShowCharts) return [];
    const endIdx = Math.min(intIdx + 1, maxIdx);
    const startIdx = Math.max(0, intIdx - dashWin * 24 - 2);
    const data = [];
    for (let i = startIdx; i <= endIdx; i++) {
      const e = RAW[i];
      data.push({ t: e.t, pt: e.pt, tt: e.tt, g: e.pt - e.tt });
    }
    return data;
  }, [view, dashShowCharts, intIdx, dashWin]);

  // Charts 0,1 (tick-level): update every 10 sim-seconds. Real mode uses rdDashGainData instead.
  const dashGainTick = useMemo(() => {
    if (appMode === 'real' || !RAW.length || view !== "dashboard" || !dashShowCharts) return [[], [], [], [], [], [], []];
    const cfg = {
      tMinCh: RAW[0].t, tMaxCh: null, curTime, rtPeriodSec, useNoise,
      sampleA: null, sampleB: null,
      nrtBoth: (t) => { const r = interpAt(t); return r ? { vA: r.pt, vB: r.tt } : null; },
      keyA: "gp", keyB: "gt",
      stripAudits: effectiveFilterAudits,
      sampleAOrg: null, sampleBOrg: null,
      nrtBothOrg: (t) => { const r = interpAt(t); return r ? { vA: r.opt, vB: r.ott } : null; },
    };
    return [0, 1, 6, 7, 8, 9, 10].map(ci => _buildGainTick(ci, cfg));
  }, [view, dashShowCharts, Math.floor(curTime / 10000), useNoise, rtPeriodSec, interpAt, effectiveFilterAudits]);

  // Charts 2,3 (5min/30min): pre-computed to end of current hour. Real mode uses rdDashGainData instead.
  const dashGainMinute = useMemo(() => {
    if (appMode === 'real' || !RAW.length || view !== "dashboard" || !dashShowCharts) return [[], []];
    const hourEnd = RAW[Math.min(intIdx + 1, maxIdx)]?.t ?? REAL_DATA_END_MS;
    const cfg = {
      tMinCh: RAW[0].t, hourEnd, rtPeriodSec, useNoise,
      sampleA: null, sampleB: null,
      nrtBoth: (t) => { const r = interpAt(t); return r ? { vA: r.pt, vB: r.tt } : null; },
      keyA: "gp", keyB: "gt",
      stripAudits: effectiveFilterAudits,
      sampleAOrg: null, sampleBOrg: null,
      nrtBothOrg: (t) => { const r = interpAt(t); return r ? { vA: r.opt, vB: r.ott } : null; },
    };
    return [2, 3].map(ci => _buildGainMinute(ci, cfg));
  }, [view, dashShowCharts, intIdx, useNoise, rtPeriodSec, interpAt, dashWin, effectiveFilterAudits]);

  // Charts 4,5 (hourly RAW): update only when intIdx changes.
  const dashGainHourly = useMemo(() => {
    if (!RAW.length || view !== "dashboard" || !dashShowCharts) return [[], []];
    const pastAt = (t) => { const r = interpAt(t); return r ? { vA: r.pt, vB: r.tt } : null; };
    return [4, 5].map(ci => {
      const [, span] = gainCharts[ci];
      const endIdx = Math.min(intIdx + 1, maxIdx); // +1: line extends past curTime, clipped by X domain
      const startIdx = Math.max(0, intIdx - Math.round(span) - 1);
      const hourlyPoints = [];
      for (let i = startIdx; i <= endIdx; i++) hourlyPoints.push({ t: RAW[i].t, vA: RAW[i].pt, vB: RAW[i].tt });
      return _buildGainHourly(ci, { tMinCh: RAW[0].t, hourlyPoints, pastAt, keyA: "gp", keyB: "gt", stripAudits: effectiveFilterAudits, auditChans: ['pdp','ts'] });
    });
  }, [view, dashShowCharts, intIdx, interpAt, dashWin, effectiveFilterAudits]);

  // Combine into single array indexed by chart number
  const dashGainData = useMemo(() => [
    dashGainTick[0], dashGainTick[1],
    dashGainMinute[0], dashGainMinute[1],
    dashGainHourly[0], dashGainHourly[1],
    dashGainTick[2],
    dashGainTick[3],   // index 7: per-second (1s gain / 1min)
    dashGainTick[4],   // index 8: 5min gain / 1hr
    dashGainTick[5],   // index 9: 5s gain / 1min
    dashGainTick[6],   // index 10: 10s gain / 1min
  ], [dashGainTick, dashGainMinute, dashGainHourly]);

  const _altBucketFor = (spanMs) => {
    const tMin = Math.max(appMode === 'real' ? REAL_DATA_START_MS : RAW[0].t, curTime - spanMs);
    const span = Math.max(0, curTime - tMin);
    // Floor at the noise sampling period (NOT 60s in 1m mode). The span/1500 target
    // already scales the bucket per window (1h ~2.4s, 24h ~58s, dashWin-day ~7min),
    // so a 1-minute floor would wrongly coarsen the short 1h charts to ~1 point/min.
    // Long windows are unaffected (their span/1500 already exceeds this floor).
    const modeFloor = rtPeriodSec * 1000;
    const rawStep = Math.max(modeFloor, span / 1500);
    const step = Math.pow(2, Math.ceil(Math.log2(Math.max(1, rawStep))));
    const periodSec = Math.max(rtPeriodSec, Math.round(step / 1000));
    const quantum = Math.max(modeFloor, step / 8);
    const key = Math.floor(curTime / quantum);
    return { tMin, span, modeFloor, rawStep, step, periodSec, quantum, key };
  };

  const _altGap1hBucket = _altBucketFor(HOUR_MS);
  const _altGap24hBucket = _altBucketFor(DAY_MS);
  const _altDashBucket = _altBucketFor(dashWin * DAY_MS);
  const _altGain1hBucket = _altBucketFor(gainCharts[6][1] * HOUR_MS);
  const _altGain24hBucket = _altBucketFor(gainCharts[2][1] * HOUR_MS);
  const _altGainDashBucket = _altBucketFor(gainCharts[4][1] * HOUR_MS);
  // Default+ extra columns: ci0 (1min gain / 10min gap) and ci1 (10min gain / 1hr gap).
  const _altGap10mBucket  = _altBucketFor(gainCharts[0][1] * HOUR_MS);   // 10min window
  const _altGain10mBucket = _altBucketFor(gainCharts[0][1] * HOUR_MS);   // 10min window (ci0)
  const _altPerSecBucket  = _altBucketFor(gainCharts[7][1] * HOUR_MS);   // 1min window (ci7, per-second step)
  // ci1's window is 1hr - it reuses _altGain1hBucket (gain) and denseGap1hData (gap).
  // ci3 (12h gain / 7d) and ci5 (48h gain / 30d) buckets for standard layout in Real Data mode.
  const _altGain12hBucket = _altBucketFor(gainCharts[3][1] * HOUR_MS);
  const _altGain48hBucket = _altBucketFor(gainCharts[5][1] * HOUR_MS);

  const _altPdpTsAt = (t) => {
    const rd = exChartsOn ? excessAt(t) : rdAt(t);
    return rd ? { pt: rd.pdp, tt: rd.ts } : null;
  };
  // Cumulative audit at t, read the way _altPdpTsAt reads the data: blended between
  // data-seconds when the data is (rdLerp), so a sample between two seconds strips exactly
  // the share of an audit's jump that the data shows there.
  const _altCumAuditAt = (t, ch) => {
    if (!rdLerp || exChartsOn) return chartCumAudit(t, ch);
    const s = REAL_DATA_START_MS + Math.floor((t - REAL_DATA_START_MS) / 1000) * 1000, f = (t - s) / 1000;
    const a = chartCumAudit(s, ch);
    return f > 0 ? a + (chartCumAudit(s + 1000, ch) - a) * f : a;
  };

  const _altNormalizeGap = (pts) => pts.map(d => d.gap == null && d.g != null ? { ...d, gap: d.g } : d);

  const _altBuildGapData = (bucket) => {
    // End at the quantized bucket boundary so the data rebuilds only ~once per
    // quantum, not every frame. quantum scales with the window (1h~2s, 24h~8s,
    // dashWin~65s), so the right edge lags curTime by a sub-pixel amount while the
    // per-frame x-domain easing keeps the window gliding smoothly.
    const tEnd = bucket.key * bucket.quantum;
    const pts = [];
    const tFirst = Math.floor(bucket.tMin / bucket.step) * bucket.step - 8 * bucket.step;   // hidden points before the left edge
    for (let t = tFirst; t < tEnd; t += bucket.step) {
      const v = _altPdpTsAt(t);
      if (v) pts.push({ t, pt: v.pt, tt: v.tt, g: v.pt - v.tt, gap: v.pt - v.tt });
    }
    // Hidden points past the right edge (real recorded samples, see _ALT_FUTURE_STEPS).
    for (let k = 0, t = Math.floor(tEnd / bucket.step) * bucket.step + bucket.step; k < _ALT_FUTURE_STEPS; k++, t += bucket.step) {
      const v = _altPdpTsAt(t);
      if (v) pts.push({ t, pt: v.pt, tt: v.tt, g: v.pt - v.tt, gap: v.pt - v.tt });
    }
    // End of the data: no future samples, so end on the exact last value instead.
    const vEnd = _altPdpTsAt(tEnd);
    if (vEnd && (!pts.length || pts[pts.length - 1].t < tEnd)) pts.push({ t: tEnd, pt: vEnd.pt, tt: vEnd.tt, g: vEnd.pt - vEnd.tt, gap: vEnd.pt - vEnd.tt });
    return _altNormalizeGap(injectRdAuditBreakpoints(pts, exChartsOn));
  };

  const _altBuildTotalData = (bucket) => {
    const tEnd = bucket.key * bucket.quantum;
    const pts = [];
    const tFirst = Math.floor(bucket.tMin / bucket.step) * bucket.step - 8 * bucket.step;   // hidden points before the left edge
    for (let t = tFirst; t < tEnd; t += bucket.step) {
      const v = _altPdpTsAt(t);
      if (v) pts.push({ t, pt: v.pt, tt: v.tt, g: v.pt - v.tt });
    }
    const vEnd = _altPdpTsAt(tEnd);
    if (vEnd) pts.push({ t: tEnd, pt: vEnd.pt, tt: vEnd.tt, g: vEnd.pt - vEnd.tt });
    return injectRdAuditBreakpoints(pts, exChartsOn);
  };

  const _altBuildGainData = (bucket, ci) => {
    const [lb] = gainCharts[ci];
    const lbMs = Math.round(lb * HOUR_MS);
    const tEnd = bucket.key * bucket.quantum;
    // Filter Audits: strip the audit jump out of the GAIN (gp/gt) only.
    // pt/tt/g/gap stay audit-inclusive. getRdCumAudit folds in audit delta.
    const strip = effectiveFilterAudits;
    const pointAt = (t) => {
      const now = _altPdpTsAt(t);
      const past = _altPdpTsAt(t - lbMs);
      if (!now) return null;
      // Before the lookback has data: no gain yet, but the gap charts still read this point.
      if (!past) return { t, gp: null, gt: null, pt: now.pt, tt: now.tt, g: now.pt - now.tt, gap: now.pt - now.tt };
      let gp = now.pt - past.pt, gt = now.tt - past.tt;
      if (strip) {
        gp -= _altCumAuditAt(t, "pdp") - _altCumAuditAt(t - lbMs, "pdp");
        gt -= _altCumAuditAt(t, "ts")  - _altCumAuditAt(t - lbMs, "ts");
      }
      return {
        t,
        gp: Math.round(gp),
        gt: Math.round(gt),
        pt: now.pt,
        tt: now.tt,
        g: now.pt - now.tt,
        gap: now.pt - now.tt,
      };
    };
    const pts = [];
    // 1min charts: one extra minute before the window (off-screen, clipped by the x-domain),
    // so "1min avg" has its full trailing 60s at the left edge.
    const lead = lbMs === 60000 ? 60000 : 0;
    const tFirst = Math.floor((bucket.tMin - lead) / bucket.step) * bucket.step - 8 * bucket.step;   // hidden points before the left edge
    for (let t = tFirst; t < tEnd; t += bucket.step) {
      const p = pointAt(t);
      if (p) pts.push(p);
    }
    // First second with a full lookback, so the gain line starts exactly at its left bound.
    const tReady = REAL_DATA_START_MS + lbMs;
    if (tReady >= tFirst && tReady < tEnd) {
      const at = pts.findIndex(p => p.t >= tReady), p = pointAt(tReady);
      if (p && at >= 0 && pts[at].t !== tReady) pts.splice(at, 0, p);
    }
    // Hidden points past the right edge (real recorded samples, see _ALT_FUTURE_STEPS).
    for (let k = 0, t = Math.floor(tEnd / bucket.step) * bucket.step + bucket.step; k < _ALT_FUTURE_STEPS; k++, t += bucket.step) {
      const p = pointAt(t);
      if (p) pts.push(p);
    }
    // End of the data: no future samples, so end on the exact last value instead.
    const endPoint = pointAt(tEnd);
    if (endPoint && (!pts.length || pts[pts.length - 1].t < tEnd)) pts.push(endPoint);
    return injectRdAuditBreakpoints(pts, exChartsOn)
      .map(d => d.gp != null && d.gt != null ? d : pointAt(d.t))
      .filter(Boolean);
  };

  const denseGap1hData = useMemo(() => {
    if (view !== "dashboard" || !dashShowCharts || !dashDefaultLayout || !defDenseCharts) return [];
    return _altBuildGapData(_altGap1hBucket, MINUTE);
  }, [view, dashShowCharts, dashDefaultLayout, defDenseCharts, _altGap1hBucket.key, _altGap1hBucket.quantum, _altGap1hBucket.step, _altGap1hBucket.periodSec, useNoise, rtPeriodSec, speedMode, interpAt, realDataReady, exChartsOn]);

  const denseGap24hData = useMemo(() => {
    if (view !== "dashboard" || !dashShowCharts || !dashDefaultLayout || !defDenseCharts) return [];
    return _altBuildGapData(_altGap24hBucket, 5 * MINUTE);
  }, [view, dashShowCharts, dashDefaultLayout, defDenseCharts, _altGap24hBucket.key, _altGap24hBucket.quantum, _altGap24hBucket.step, _altGap24hBucket.periodSec, useNoise, rtPeriodSec, speedMode, interpAt, realDataReady, exChartsOn]);

  const denseTotalData = useMemo(() => {
    if (view !== "dashboard" || !dashShowCharts || !dashDefaultLayout || !defDenseCharts) return [];
    return _altBuildTotalData(_altDashBucket, 15 * MINUTE);
  }, [view, dashShowCharts, dashDefaultLayout, defDenseCharts, dashWin, _altDashBucket.key, _altDashBucket.quantum, _altDashBucket.step, _altDashBucket.periodSec, useNoise, rtPeriodSec, speedMode, interpAt, realDataReady, exChartsOn]);

  const denseGain1hData = useMemo(() => {
    if (view !== "dashboard" || !dashShowCharts || !dashDefaultLayout || !defDenseCharts) return [];
    return _altBuildGainData(_altGain1hBucket, 6, MINUTE);
  }, [view, dashShowCharts, dashDefaultLayout, defDenseCharts, _altGain1hBucket.key, _altGain1hBucket.quantum, _altGain1hBucket.step, _altGain1hBucket.periodSec, useNoise, rtPeriodSec, speedMode, interpAt, effectiveFilterAudits, realDataReady, exChartsOn]);

  const denseGain24hData = useMemo(() => {
    if (view !== "dashboard" || !dashShowCharts || !dashDefaultLayout || !defDenseCharts) return [];
    return _altBuildGainData(_altGain24hBucket, 2, 5 * MINUTE);
  }, [view, dashShowCharts, dashDefaultLayout, defDenseCharts, _altGain24hBucket.key, _altGain24hBucket.quantum, _altGain24hBucket.step, _altGain24hBucket.periodSec, useNoise, rtPeriodSec, speedMode, interpAt, effectiveFilterAudits, realDataReady, exChartsOn]);

  const denseGainDashData = useMemo(() => {
    if (view !== "dashboard" || !dashShowCharts || !dashDefaultLayout || !defDenseCharts) return [];
    return _altBuildGainData(_altGainDashBucket, 4, 15 * MINUTE);
  }, [view, dashShowCharts, dashDefaultLayout, defDenseCharts, dashWin, _altGainDashBucket.key, _altGainDashBucket.quantum, _altGainDashBucket.step, _altGainDashBucket.periodSec, useNoise, rtPeriodSec, speedMode, interpAt, effectiveFilterAudits, realDataReady, exChartsOn]);

  // Default+ only: ci0 (1min gain / 10min window) and ci1 (10min gain / 1hr window).
  const denseGain10mData = useMemo(() => {
    if (view !== "dashboard" || !dashShowCharts || !dashDefaultPlus || !defDenseCharts) return [];
    return _altBuildGainData(_altGain10mBucket, 0, MINUTE);
  }, [view, dashShowCharts, dashDefaultPlus, defDenseCharts, _altGain10mBucket.key, _altGain10mBucket.quantum, _altGain10mBucket.step, _altGain10mBucket.periodSec, useNoise, rtPeriodSec, speedMode, interpAt, effectiveFilterAudits, realDataReady, exChartsOn]);

  const denseGain1hLb10Data = useMemo(() => {
    if (view !== "dashboard" || !dashShowCharts || !dashDefaultPlus || !defDenseCharts) return [];
    return _altBuildGainData(_altGain1hBucket, 1, MINUTE);
  }, [view, dashShowCharts, dashDefaultPlus, defDenseCharts, _altGain1hBucket.key, _altGain1hBucket.quantum, _altGain1hBucket.step, _altGain1hBucket.periodSec, useNoise, rtPeriodSec, speedMode, interpAt, effectiveFilterAudits, realDataReady, exChartsOn]);

  const denseGap10mData = useMemo(() => {
    if (view !== "dashboard" || !dashShowCharts || !dashDefaultPlus || !defDenseCharts) return [];
    return _altBuildGapData(_altGap10mBucket, MINUTE);
  }, [view, dashShowCharts, dashDefaultPlus, defDenseCharts, _altGap10mBucket.key, _altGap10mBucket.quantum, _altGap10mBucket.step, _altGap10mBucket.periodSec, useNoise, rtPeriodSec, speedMode, interpAt, realDataReady, exChartsOn]);

  // Per-second (ci7): 1s gain + 1min gap over the last minute, for Default and Default+.
  const denseGain1sData = useMemo(() => {
    if (view !== "dashboard" || !dashShowCharts || !dashDefaultLayout || !defDenseCharts || !dashPerSecond) return [];
    return _altBuildGainData(_altPerSecBucket, 7, MINUTE);
  }, [view, dashShowCharts, dashDefaultLayout, defDenseCharts, dashPerSecond, _altPerSecBucket.key, _altPerSecBucket.quantum, _altPerSecBucket.step, _altPerSecBucket.periodSec, useNoise, rtPeriodSec, speedMode, interpAt, effectiveFilterAudits, realDataReady, exChartsOn]);

  const denseGap1mData = useMemo(() => {
    if (view !== "dashboard" || !dashShowCharts || !dashDefaultLayout || !defDenseCharts || !dashPerSecond) return [];
    return _altBuildGapData(_altPerSecBucket, MINUTE);
  }, [view, dashShowCharts, dashDefaultLayout, defDenseCharts, dashPerSecond, _altPerSecBucket.key, _altPerSecBucket.quantum, _altPerSecBucket.step, _altPerSecBucket.periodSec, useNoise, rtPeriodSec, speedMode, interpAt, realDataReady, exChartsOn]);

  const denseGainData = useMemo(() => {
    const data = [[], [], [], [], [], [], [], [], []];
    data[0] = denseGain10mData;
    data[1] = denseGain1hLb10Data;
    data[2] = denseGain24hData;
    data[4] = denseGainDashData;
    data[6] = denseGain1hData;
    data[7] = denseGain1sData;
    return data;
  }, [denseGain1hData, denseGain24hData, denseGainDashData, denseGain10mData, denseGain1hLb10Data, denseGain1sData]);

  const denseGapData = useMemo(() => {
    const data = [[], [], [], [], [], [], [], []];
    data[0] = denseGap10mData;
    data[1] = denseGap1hData;   // ci1 window = 1hr
    data[2] = denseGap24hData;
    data[6] = denseGap1hData;
    data[7] = denseGap1mData;
    return data;
  }, [denseGap1hData, denseGap24hData, denseGap10mData, denseGap1mData]);

  // Real Data mode dashboard gain charts: adaptive bucket-based builders (same
  // mechanism as Alt Scenario), reading from the binary via _altPdpTsAt.
  // The bucket system stabilises tEnd at a quantized past timestamp so the
  // x-domain window slides smoothly without rebuilding data every frame.
  // One memo per series, each keyed on its own bucket only: the per-second bucket moves every
  // sim-second and would otherwise rebuild the 12h/24h/48h series along with it.
  const _rdGainOn = view === 'dashboard' && dashShowCharts;
  const _useRdGain = (bucket, ci, on = true) => useMemo(
    () => (_rdGainOn && on) ? _altBuildGainData(bucket, ci) : [],
    [_rdGainOn, on, bucket.key, bucket.quantum, bucket.step, effectiveFilterAudits, realDataReady, exChartsOn]);
  const _rdGain0  = _useRdGain(_altGain10mBucket, 0);
  const _rdGain1  = _useRdGain(_altGain1hBucket, 1);
  const _rdGain2  = _useRdGain(_altGain24hBucket, 2);
  const _rdGain3  = _useRdGain(_altGain12hBucket, 3);
  const _rdGain4  = _useRdGain(_altGainDashBucket, 4);
  const _rdGain5  = _useRdGain(_altGain48hBucket, 5);
  const _rdGain6  = _useRdGain(_altGain1hBucket, 6);
  const _rdGain7  = _useRdGain(_altPerSecBucket, 7, dashPerSecond);
  const _rdGain8  = _useRdGain(_altGain1hBucket, 8);                   // index 8: 5min gain (same 1hr span as ci=1)
  const _rdGain9  = _useRdGain(_altPerSecBucket, 9, dashPerSecond);    // index 9: 5s gain / 1min
  const _rdGain10 = _useRdGain(_altPerSecBucket, 10, dashPerSecond);   // index 10: 10s gain / 1min
  const rdDashGainData = useMemo(
    () => [_rdGain0, _rdGain1, _rdGain2, _rdGain3, _rdGain4, _rdGain5, _rdGain6, _rdGain7, _rdGain8, _rdGain9, _rdGain10],
    [_rdGain0, _rdGain1, _rdGain2, _rdGain3, _rdGain4, _rdGain5, _rdGain6, _rdGain7, _rdGain8, _rdGain9, _rdGain10]);

  const rdDashTotalData = useMemo(() => {
    if (view !== 'dashboard' || !dashShowCharts) return [];
    return _altBuildTotalData(_altDashBucket);
  }, [view, dashShowCharts, dashWin,
    _altDashBucket.key, _altDashBucket.quantum, _altDashBucket.step, realDataReady, exChartsOn]);

  // Default scoreboard background (DASH_DEF_STYLE "bg"): 24h totals, rebuilt once per bucket quantum.
  const dashBgTotalData = useMemo(() => {
    if (view !== 'dashboard' || !dashDefaultLayout || DASH_DEF_STYLE !== "bg") return [];
    const pts = _altBuildTotalData(_altGap24hBucket);
    // Filter Audits: strip the cumulative audit out of the totals, like the old sparkline.
    return effectiveFilterAudits
      ? pts.map(d => ({ ...d, pt: d.pt == null ? null : d.pt - _altCumAuditAt(d.t, "pdp"), tt: d.tt == null ? null : d.tt - _altCumAuditAt(d.t, "ts") }))
      : pts;
  }, [view, dashDefaultLayout, _altGap24hBucket.key, _altGap24hBucket.quantum, _altGap24hBucket.step, realDataReady, exChartsOn, effectiveFilterAudits]);

  // Raw-minus-smooth delta chart data: 1h window, 10s step, both channels.
  // Only meaningful when smooth binary is loaded (rawMode=false) and raw alt buffer is ready.
  const rdRawDeltaData = useMemo(() => {
    if (view !== 'dashboard' || !dashShowCharts || !dashRawDelta || rawMode || !_realDataBuf || !_rawAltBuf) return [];
    const tEnd = curTime;
    const tStart = Math.max(tEnd - HOUR_MS, REAL_DATA_START_MS);
    const out = [];
    for (let t = tStart; t <= tEnd; t += 1000) {
      const idx = Math.max(0, Math.min(REAL_DATA_PAIR_COUNT - 1, Math.floor((t - REAL_DATA_START_MS) / 1000)));
      if (idx*2+1 >= _rawAltBuf.length) break;   // raw file ends where the extension starts
      out.push({ t, pdp: _rawAltBuf.at(idx*2) - _realDataBuf.at(idx*2), ts: _rawAltBuf.at(idx*2+1) - _realDataBuf.at(idx*2+1) });
    }
    return out;
  }, [view, dashShowCharts, dashRawDelta, rawMode, realDataReady, rawAltReady, curTime]);


  const dashGetRange = (data, keys, tCur, tMin) => {
    let lo = Infinity, hi = -Infinity;
    for (const d of data) {
      if (tCur != null && d.t > tCur) continue;
      if (tMin != null && d.t < tMin) continue;
      for (const k of keys) { if (d[k]!=null){lo=Math.min(lo,d[k]);hi=Math.max(hi,d[k]);} }
    }
    // Include the interpolated values at BOTH window edges - they fall between
    // data points, so the drawn curve's true extremes inside the window include
    // the partial segments crossing the boundaries, not just whole points.
    if (data && data.length) {
      for (const k of keys) {
        if (tCur != null) {
          const v = _monoInterp(data, tCur, k);
          if (v != null && isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
        }
        if (tMin != null && tMin > -Infinity) {
          const v = _monoInterp(data, tMin, k);
          if (v != null && isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
        }
      }
    }
    if (!isFinite(lo)) return [0, 1];
    const pad = (hi - lo) * 0.04 || 1;
    return [lo - pad, hi + pad];
  };

  // LAYOUT: Dashboard counter helper - see LAYOUTS.md
  const dashRenderGap = (value) => {
    if (isRTMode) return <CasinoCounter value={value} signed duration={dur} seekToken={seekToken}/>;
    return <CasinoStatic value={value} signed/>;
  };
  // Sub Gap style: absolute value, no sign - the caller colors it by the leading channel.
  const dashRenderSubGap = (value) => (isRTMode
    ? <CasinoCounter key={realDataReady} value={value != null ? Math.abs(value) : null} duration={dur} seekToken={seekToken}/>
    : <CasinoStatic value={value != null ? Math.abs(value) : null} empty="-"/>);
  // Flare variant: absolute value, no sign. Uses the snappier FlareCasinoCounter,
  // whose duration is a fixed constant - deliberately independent of the current
  // playback mode (Fast RT / Slow RT / mult), so the Flare counter always feels
  // the same regardless of simulation tempo.
  // LAYOUT: Dashboard/Flare-style gap helper - see LAYOUTS.md
  const dashRenderGapAbs = (value) => {
    const abs = value != null ? Math.abs(value) : null;
    if (isRTMode) return <FlareCasinoCounter value={abs} seekToken={seekToken}/>;
    return <CasinoStatic value={abs}/>;
  };

  // Dashboard-scoped counter renderer - always the standard CasinoCounter.
  // (FlareCasinoCounter stays reserved for FlareView.)
  // LAYOUT: Dashboard counter helper - see LAYOUTS.md
  const dashRenderCounter = (value) => {
    if (!isRTMode) return <CasinoStatic value={value}/>;
    return <CasinoCounter key={realDataReady} value={value} duration={dur} seekToken={seekToken}/>;
  };


  // - Shared dashboard chart renderers -
  // cfg fields (gain/gap charts):
  //   gainData   - array[ci] of chart data
  //   dataStart  - earliest timestamp for the dataset
  //   lineA      - { key, color, name }  (PDP)
  //   lineB      - { key, color, name }  (T-S)
  //   gainLabels - string[6] indexed by ci
  //   skGain     - smooth-key prefix for gain x-domain
  //   skDGain    - smooth-key prefix for gain y-domain
  //   skGap      - smooth-key prefix for gap  x-domain
  //   skDGap     - smooth-key prefix for gap  y-domain
  //   gapName    - gap line name string
  //
  // cfg fields (total charts, in addition to the above):
  //   totalData   - dashTotalData
  //   totalLineA  - { key, color, name }
  //   totalLineB  - { key, color, name }
  //   totalGapKey - key for the gap series in totalData
  //   totalGapName- gap series name string
  //   totalTitle  - card title for total-subs chart
  //   gapTitle    - card title for gap chart
  //   skTot       - smooth key for total x-domain
  //   skDTot      - smooth key for total y-domain
  //   skXGapTot   - smooth key for gap   x-domain
  //   skDGapTot   - smooth key for gap   y-domain

  // - Chart Explorer: opened by clicking a dashboard chart; playback keeps running -
  const openExplorer = (spec) => (rect) => {
    setExplorer({ ...spec, t0: Math.max(spec.t0, REAL_DATA_START_MS), rect, closing: false });
  };
  const openGainExplorer = (lbSec, t0) => openExplorer({ kind: "gain", lbSec, title: _expGainTitle(lbSec), t0, t1: curTime });
  // Shown title: Excess prefix, and "avg" for per-minute gain charts.
  const expDispTitle = (c) => (exChartsOn ? "Excess " : "") + (c.kind === "gain" && dashGainPerMin && c.lbSec >= 60 ? c.title.replace("Gain", "avg") : c.title);
  // Picker list; a lookback not in EXP_CHARTS (e.g. a toggled multiple) is added so it stays selectable.
  const expCharts = (() => {
    const list = explorer && !EXP_CHARTS.some(c => _expChartKey(c) === _expChartKey(explorer))
      ? [...EXP_CHARTS, { kind: explorer.kind, lbSec: explorer.lbSec, title: explorer.title }].sort((a, b) => (a.kind === "gain") - (b.kind === "gain") || (a.lbSec || 0) - (b.lbSec || 0))
      : EXP_CHARTS;
    return list.map(c => ({ ...c, key: _expChartKey(c), label: expDispTitle(c) }));
  })();
  // Switching keeps the Explorer mounted, so the current zoom/pan window carries over.
  const pickExplorerChart = (key) => {
    const c = expCharts.find(o => o.key === key);
    if (c) setExplorer(e => e && { ...e, kind: c.kind, lbSec: c.lbSec, title: c.title });
  };
  const closeExplorer = useCallback(() => setExplorer(e => (e && !e.closing) ? { ...e, closing: true } : e), []);
  const finishExplorer = useCallback(() => setExplorer(null), []);
  useEffect(() => {
    if (view !== "dashboard") setExplorer(null);
  }, [view]);
  const renderExplorerOverlay = (barH) => explorer && createPortal(
    <DashExpandOverlay rect={explorer.rect} top={barH} closing={explorer.closing} onClose={closeExplorer} onClosed={finishExplorer}>
      <ChartExplorer spec={{ ...explorer, strip: explorer.kind === "gain" && effectiveFilterAudits,
        perMin: explorer.kind === "gain" && dashGainPerMin,
        // Charts Show Excess: the Explorer plots the Excess vs OTL series too.
        excess: exChartsOn,
        title: expDispTitle(explorer) }} curTime={curTime}
        charts={expCharts} chartKey={_expChartKey(explorer)} onPickChart={pickExplorerChart} ready={exChartsOn ? excessReady : realDataReady} onClose={closeExplorer}
        onSeek={(ts) => { const p = tsToPos(Math.max(REAL_DATA_START_MS, Math.min(REAL_DATA_END_MS, ts))); setPos(p); posRef.current = p; dispatch({type:"STOP"}); clearRT(); dispatch({type:"BUMP_SEEK"}); }}
        dc={eDC} dev={devMode} chan={dashChanFilter} estCharts={devEstCharts} estMethod={devEstMethod} estFit={devEstFit} estRawReady={rawMode || rawAltReady || DATA_100M}/>
    </DashExpandOverlay>,
    document.body);

  // Audit hover labels for a dashboard chart's tooltip, always on (independent of
  // Filter Audits). A point labels the audits within ~0.5% of the window or half a
  // sample step of it, so the tooltip's nearest point always reaches each audit.
  // Gap charts show both channels; the others honour the PDP/TS filter.
  const dashAuditTip = (data, tMin, gap = false) => {
    if (appMode !== 'real' || !data || !data.length) return {};
    const step = data.length > 1 ? (data[data.length - 1].t - data[0].t) / (data.length - 1) : 0;
    const auditTol = Math.max((curTime - tMin) / 200, step / 2 + 500);
    const audits = (exChartsOn ? EX_AUDITS_SHOWN : REAL_AUDITS_SHOWN).filter(a =>
      a.ms >= tMin - auditTol && a.ms <= curTime && (gap || dashChanFilter === 'both' || !dashChanFilter || a.channel === dashChanFilter));
    return { audits, auditTol };
  };

  // LAYOUT: Dashboard chart card renderer - see LAYOUTS.md
  // Dashboard charts render directly (ChartTween is not used: per-frame re-renders
  // cost too much). The static anim keeps the renderers' interface.
  const _tweenChart = (render) => render(curTime, { target: curTime, dom: (id, dom) => dom });
  const renderDashGainChart = (ci, h, cfg, extraControls = null) => _tweenChart((t, anim) => _renderDashGainChartAt(ci, h, cfg, t, anim, extraControls));
  const renderDashGapChart = (ci, gapLabel, h, cfg, extraControls = null) => _tweenChart((t, anim) => _renderDashGapChartAt(ci, gapLabel, h, cfg, t, anim, extraControls));
  const renderDashTotalCharts = (cfg, h=260, wrapStyle=null, which=null) => _tweenChart((t, anim) => _renderDashTotalChartsAt(cfg, h, wrapStyle, which, t, anim));
  const _renderDashGainChartAt = (ci, h, cfg, curTime, anim, extraControls = null) => {
    const tNew = anim.target;   // newest data time; curTime = sliding axis time
    // 5min toggle: swap ci=1 (10min lookback) to ci=8 (5min lookback) when enabled
    // and data for ci=8 is available (non-empty) in this cfg.
    const has5mData = (cfg.gainData[8]?.length ?? 0) > 0;
    // Default layout: the 1min gain chart (ci=6, 1hr window) can switch its lookback to
    // 5min (ci=8) or 10min (ci=1); the /sec chart (ci=7, 1min window) to 5s (ci=9) or
    // 10s (ci=10). Each pair shares its chart's window.
    const lbToggle = (ci === 6 || ci === 7) && dashLayout === 0;
    const lbSec = ci === 7;
    const lbMult = dashDefGainLb;
    const setLbMult = setDashDefGainLb;
    const lbAltCi = !lbToggle ? null
      : lbMult === 5 ? (lbSec ? 9 : 8)
      : lbMult === 10 ? (lbSec ? 10 : 1) : null;
    const effectiveCi = (lbAltCi != null && (cfg.gainData[lbAltCi]?.length ?? 0) > 0) ? lbAltCi
      : (ci === 1 && dashGain5min && has5mData) ? 8 : ci;
    const [lb, span] = gainCharts[effectiveCi];
    const lbMs = Math.round(lb * HOUR_MS);
    const lbMins = lb * 60;
    const gd_all = cfg.gainData[effectiveCi] ?? [];
    // Short live charts keep the future samples (see _ALT_FUTURE_STEPS); the rest end at
    // playback time and get a live end point instead.
    const useFut = isRTMode && span <= 1 && gd_all.length > 0 && gd_all[gd_all.length - 1].t > tNew;
    const gd_raw = useFut ? gd_all : gd_all.filter(d => d.t <= tNew);
    // Per-min mode: divide gp/gt by the lookback length in minutes for subs/min display.
    // The 1min charts instead become "1min avg": each point is the mean of the 1min
    // gain over the trailing 60s (time-windowed, so it holds for any sample step).
    const avg1m = dashGainPerMin && lbMins === 1;
    const gd = (dashGainPerMin && lbMins > 1)
      ? gd_raw.map(d => ({...d, gp: d.gp != null ? d.gp / lbMins : null, gt: d.gt != null ? d.gt / lbMins : null}))
      : avg1m ? (() => {
          const out = new Array(gd_raw.length);
          let j = 0, sP = 0, nP = 0, sT = 0, nT = 0;
          for (let i = 0; i < gd_raw.length; i++) {
            const d = gd_raw[i];
            if (d.gp != null) { sP += d.gp; nP++; }
            if (d.gt != null) { sT += d.gt; nT++; }
            while (gd_raw[j].t <= d.t - 60000) {
              const o = gd_raw[j++];
              if (o.gp != null) { sP -= o.gp; nP--; }
              if (o.gt != null) { sT -= o.gt; nT--; }
            }
            out[i] = {...d, gp: d.gp != null && nP ? sP / nP : null, gt: d.gt != null && nT ? sT / nT : null};
          }
          return out;
        })()
      : gd_raw;
    // Exact current gain over the lookback, computed at the live display period so
    // the end-dot labels match the actual current value, not the chart's sample.
    // Filter Audits. auditChans (the {ch,color} pairs) is present on every gain
    // chart when the filter is on; the live end-dot delta is audit-stripped too so
    // the dot matches the audit-free line. The dotted MARKER lines, however, are
    // only drawn on the short charts (lb <= 1h) - longer windows would be cluttered.
    const auditChans = cfg.auditMarks || null;
    const _aA = auditChans && auditChans[0] && auditChans[0].ch, _aB = auditChans && auditChans[1] && auditChans[1].ch;
    const _cumFn = appMode === 'real' ? chartCumAudit : getCumAudit;
    // Audit-stripped gain over the lookback ending at t.
    const _gainAtRaw = (t) => {
      const g1 = cfg.valAt(t), g0 = cfg.valAt(t - lbMs);
      if (!g1 || !g0) return null;
      let a = g1.a - g0.a, b = g1.b - g0.b;
      if (_aA) a -= _cumFn(t, _aA) - _cumFn(t - lbMs, _aA);
      if (_aB) b -= _cumFn(t, _aB) - _cumFn(t - lbMs, _aB);
      return { a, b };
    };
    // Smooth playback: subtract audits at whole seconds, then blend - blending first
    // pairs a half-blended count with the full audit step and leaves a notch.
    const _gainAt = !rdLerp ? _gainAtRaw : (t) => {
      const t0 = Math.floor(t / 1000) * 1000, g0 = _gainAtRaw(t0);
      if (!g0 || t === t0) return g0;
      const g1 = _gainAtRaw(t0 + 1000);
      if (!g1) return g0;
      const f = (t - t0) / 1000;
      return { a: lerp(g0.a, g1.a, f), b: lerp(g0.b, g1.b, f) };
    };
    const _gNowStripped = cfg.valAt ? _gainAt(tNew) : null;
    let _exGainA = _gNowStripped ? Math.round(_gNowStripped.a) : null;
    let _exGainB = _gNowStripped ? Math.round(_gNowStripped.b) : null;
    if (dashGainPerMin && lbMins > 1) {
      _exGainA = _exGainA != null ? _exGainA / lbMins : null;
      _exGainB = _exGainB != null ? _exGainB / lbMins : null;
    }
    // 1min avg: exact end-dot = mean of the per-second 1min gains over the last 60s.
    if (avg1m && cfg.valAt) {
      let sA = 0, sB = 0, n = 0;
      for (let k = 0; k < 60; k++) {
        const g = _gainAt(tNew - k * 1000);
        if (!g) continue;
        sA += g.a; sB += g.b; n++;
      }
      if (n) { _exGainA = sA / n; _exGainB = sB / n; }
    }
    // Left bound: the first second this chart has a value for (the lookback, plus the
    // 60s average in 1min avg mode), or the normal window once that has filled.
    const histMs = lbMs + (avg1m ? 60000 : 0);
    const tAx = curTime;
    // End-dot value: what the line shows at the dot (not the exact live value) when the
    // line runs on through future samples, and always on the per-second charts.
    const lineLabel = useFut || span < 1/30;
    const tWin = tAx - span * HOUR_MS;
    const tMin = Math.min(tAx, Math.max(tWin, cfg.dataStart + histMs));
    // No future samples: run the line up to the live value, so the end dot doesn't
    // step per quantized bucket edge.
    const gdLive = (!useFut && _exGainA != null && _exGainB != null)
      ? [...gd.filter(d => d.t < tNew), { t: tNew, [cfg.lineA.key]: _exGainA, [cfg.lineB.key]: _exGainB }]
      : gd;
    const insufficient = !!realDataReady && gdLive.filter(d => d.t >= tMin && d.t <= tNew && (d[cfg.lineA.key] != null || d[cfg.lineB.key] != null)).length < 2;
    const auditLines = (auditChans && lb <= 1)
      ? (appMode === 'real'
          ? (exChartsOn ? EX_AUDITS_SHOWN : REAL_AUDITS_SHOWN).filter(a => a.ms >= tMin && a.ms <= tAx && auditChans.some(m => m.ch === a.channel))
          : AUDITS.filter(a => a[3] >= tMin && a[3] <= tAx && auditChans.some(m => m.ch === a[1])))
      : [];
    const xDom = [tMin, tAx];
    const _chanKeys = dashChanFilter==='pdp'?[cfg.lineA.key]:dashChanFilter==='ts'?[cfg.lineB.key]:[cfg.lineA.key,cfg.lineB.key];
    const domT = dashGetRange(gdLive, _chanKeys, tAx, tMin);
    const dom = anim.dom('g', domT);
    const cardControls = (
      <React.Fragment>
        {extraControls}
        {ci === 1 && has5mData && (
          <React.Fragment>
            <DashChip on={!dashGain5min} onClick={() => setDashGain5min(false)}>10m</DashChip>
            <DashChip on={dashGain5min} onClick={() => setDashGain5min(true)}>5m</DashChip>
          </React.Fragment>
        )}
        {lbToggle && [1, 5, 10].map(m => (
          <DashChip key={m} on={lbMult === m} onClick={() => setLbMult(m)}>{m}{lbSec ? "s" : "m"}</DashChip>
        ))}
        {(ci === 0 || ci === 6 || ci === 7) && (
          <DashChip on={dashPerSecond} onClick={() => setDashPerSecond(v => !v)} title="1s gain over the last minute">/sec</DashChip>
        )}
      </React.Fragment>
    );
    return (
      <DashChartCard title={(cfg.viewPrefix || "") + ((dashGainPerMin && lbMins >= 1) ? cfg.gainLabels[effectiveCi].replace("Gain", "avg") : cfg.gainLabels[effectiveCi])} extra={cardControls} onExpand={insufficient ? undefined : openGainExplorer(Math.round(lb * 3600), tMin)}>
        {insufficient ? (
          <div style={{height:h,display:"flex",alignItems:"center",justifyContent:"center",color:eDC.DIM,fontSize:13,fontFamily:"Inter,Roboto,system-ui,sans-serif"}}>Insufficient history</div>
        ) : (
        <ResponsiveContainer width="100%" height={h}>
          <LineChart data={gdLive} margin={{top:4,right:70,bottom:0,left:0}}>
            {dashEstBg(devEstCharts, tMin, tAx, dashChanFilter==='pdp'?['pdp']:dashChanFilter==='ts'?['ts']:['pdp','ts'], devEstMethod)}
            {dashAxes(`gain${dashLayout}:${effectiveCi}:${dashGainPerMin}`, eDC)}
            <XAxis dataKey="t" type="number" domain={xDom} allowDataOverflow height={22} tick={false} axisLine={{stroke:eDC.BORDER}} tickLine={false}/>
            {dashEvents && chartEventLines(tMin, tAx)}
            {auditLines.map((a,i)=>{ const ch=appMode==='real'?a.channel:a[1]; const ts=appMode==='real'?a.ms:a[3]; const m=auditChans.find(mm=>mm.ch===ch); return <ReferenceLine key={"aud"+i} x={ts} stroke={m.color} strokeWidth={1} strokeDasharray="2 4" strokeOpacity={0.45} ifOverflow="hidden"/>; })}
            <YAxis tick={false} axisLine={false} tickLine={false} width={56} domain={dom} allowDataOverflow/>
            {!isRTMode && <Tooltip content={<DashTooltip dc={eDC} {...dashAuditTip(gdLive, tMin)}/>}/>}
            <ReferenceLine y={0} stroke="#5a5f72" strokeWidth={1}/>
            {dashChanFilter!=='ts'  && <Line type="monotone" dataKey={cfg.lineA.key} stroke={cfg.lineA.color} strokeWidth={1.8} dot={false} name={cfg.lineA.name} isAnimationActive={false} style={{mixBlendMode:"screen"}}/>}
            {dashChanFilter!=='pdp' && <Line type="monotone" dataKey={cfg.lineB.key} stroke={cfg.lineB.color} strokeWidth={1.8} dot={false} name={cfg.lineB.name} isAnimationActive={false} style={{mixBlendMode:"screen"}}/>}
            {dashEstFit(devEstFit && !exChartsOn, 'gain', tMin, tAx, dashChanFilter==='pdp'?['pdp']:dashChanFilter==='ts'?['ts']:['pdp','ts'], { lbMs, perMinDiv: (dashGainPerMin && lbMins > 1) ? lbMins : 1, stripAudits: !!auditChans, sampleTs: gdLive.map(p => p.t) })}
            {endDots(gdLive, tAx, [...(dashChanFilter!=='ts'?[{key:cfg.lineA.key,color:cfg.lineA.color,exact:lineLabel?null:_exGainA}]:[]),...(dashChanFilter!=='pdp'?[{key:cfg.lineB.key,color:cfg.lineB.color,exact:lineLabel?null:_exGainB}]:[])])}
          </LineChart>
        </ResponsiveContainer>
        )}
      </DashChartCard>
    );
  };

  // LAYOUT: Dashboard chart card renderer - see LAYOUTS.md
  const _renderDashGapChartAt = (ci, gapLabel, h, cfg, curTime, anim, extraControls = null) => {
    const tNew = anim.target;   // newest data time; curTime = sliding axis time
    const [lb, span] = gainCharts[ci];
    const lbMs = Math.round(lb * HOUR_MS);
    let gd = cfg.gainData[ci];
    // Short live charts keep the future samples (see _ALT_FUTURE_STEPS); the rest end at
    // playback time and get a live end point instead.
    const useFut = isRTMode && span <= 1 && gd.length > 0 && gd[gd.length - 1].t > tNew;
    if (!useFut) gd = gd.filter(d => d.t <= tNew);
    const tAx = curTime;
    const tMin = Math.max(tAx - span * HOUR_MS, cfg.dataStart);
    // Window still at the very start of the data: pin the line to the first second and
    // the live value, so it draws from second 1 rather than the first sample.
    if (tMin === cfg.dataStart && cfg.valAt) {
      const v0 = cfg.valAt(tMin), v1 = cfg.valAt(tNew);
      gd = [
        ...(v0 ? [{ t: tMin, gap: v0.a - v0.b }] : []),
        ...gd.filter(d => d.t > tMin && d.t < tNew),
        ...(v1 && tNew > tMin ? [{ t: tNew, gap: v1.a - v1.b }] : []),
      ];
    } else if (!useFut && cfg.valAt) {
      // No future samples: live end point so the line + end dot reach the axis edge every frame.
      const v1 = cfg.valAt(tNew);
      if (v1) gd = [...gd.filter(d => d.t < tNew), { t: tNew, gap: v1.a - v1.b }];
    }
    const xDom = [tMin, tAx];
    const domT = dashGetRange(gd, ["gap"], tAx, tMin);
    const dom = anim.dom('gap', domT);
    return (
      <DashChartCard title={(cfg.viewPrefix || "") + gapLabel} extra={extraControls} dc={eDC} onExpand={openExplorer({ kind: "gap", title: "Subscriber Gap", t0: tMin, t1: curTime })}>
        <ResponsiveContainer width="100%" height={h}>
          <LineChart data={gd} margin={{top:4,right:70,bottom:0,left:0}}>
            {dashEstBg(devEstCharts, tMin, tAx, ['pdp','ts'], devEstMethod)}
            {dashAxes(`gap${dashLayout}:${ci}`, eDC)}
            <XAxis dataKey="t" type="number" domain={xDom} allowDataOverflow height={22} tick={false} axisLine={{stroke:eDC.BORDER}} tickLine={false}/>
            {dashEvents && chartEventLines(tMin, tAx)}
            <YAxis tick={false} axisLine={false} tickLine={false} width={56} domain={dom} allowDataOverflow/>
            {!isRTMode && <Tooltip content={<DashTooltip dc={eDC} {...dashAuditTip(gd, tMin, true)}/>}/>}
            <ReferenceLine y={0} stroke="#5a5f72" strokeWidth={1.5}/>
            <Line type="monotone" dataKey="gap" stroke={"#e2e5eb"} strokeWidth={2} dot={false} name={cfg.gapName} isAnimationActive={false}/>
            {endDots(gd, tAx, [{key:'gap',color:'#e2e5eb',exact:useFut ? null : cfg.exactGap}])}
          </LineChart>
        </ResponsiveContainer>
      </DashChartCard>
    );
  };

  // LAYOUT: Raw-vs-smooth delta chart (dev mode, last slot of the Alt dashboard's bottom row)
  const renderDashRawDeltaChart = () => {
    const pdpColor = '#4f8ef7', tsColor = '#f74f74';
    if (rawMode) return (
      <DashChartCard title="Raw - Smooth" dc={eDC}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"center",height:"100%",color:eDC.DIM,fontSize:11}}>N/A in Raw mode</div>
      </DashChartCard>
    );
    if (!rawAltReady || !realDataReady) return (
      <DashChartCard title="Raw - Smooth" dc={eDC}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"center",height:"100%",color:eDC.DIM,fontSize:11}}>Loading...</div>
      </DashChartCard>
    );
    const data = rdRawDeltaData;
    const last = data.length ? data[data.length - 1] : null;
    const curPdp = last?.pdp ?? null;
    const curTs  = last?.ts  ?? null;
    const title = 'Raw - Smooth' +
      (curPdp != null ? '   PDP ' + (curPdp >= 0 ? '+' : '') + curPdp.toLocaleString() : '') +
      (curTs  != null ? '   TS '  + (curTs  >= 0 ? '+' : '') + curTs.toLocaleString()  : '');
    const tMin = data.length ? data[0].t : curTime - HOUR_MS;
    const allVals = data.flatMap(d => [d.pdp, d.ts]);
    const lo = allVals.length ? Math.min(...allVals) : -50;
    const hi = allVals.length ? Math.max(...allVals) : 50;
    const pad = Math.max((hi - lo) * 0.08, 5);
    const dom = [lo - pad, hi + pad];
    return (
      <DashChartCard title={title} dc={eDC}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{top:4,right:70,bottom:0,left:0}}>
            {dashEstBg(devEstCharts, tMin, curTime, ['pdp','ts'], devEstMethod)}
            {dashAxes("delta", eDC)}
            <XAxis dataKey="t" type="number" domain={[tMin, curTime]} allowDataOverflow height={22} tick={false} axisLine={{stroke:eDC.BORDER}} tickLine={false}/>
            <YAxis tick={false} axisLine={false} tickLine={false} width={56} domain={dom} allowDataOverflow/>
            <ReferenceLine y={0} stroke="#5a5f72" strokeWidth={1}/>
            <Line type="monotone" dataKey="pdp" stroke={pdpColor} strokeWidth={1.5} dot={false} isAnimationActive={false} style={{mixBlendMode:"screen"}}/>
            <Line type="monotone" dataKey="ts"  stroke={tsColor}  strokeWidth={1.5} dot={false} isAnimationActive={false} style={{mixBlendMode:"screen"}}/>
            {endDots(data, curTime, [{key:'pdp',color:pdpColor,exact:curPdp},{key:'ts',color:tsColor,exact:curTs}])}
          </LineChart>
        </ResponsiveContainer>
      </DashChartCard>
    );
  };

  const savePatchesToServer = (p) => {
    setPatchSaveStatus('saving');
    fetch('/api/manual-patches', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(p) })
      .then(r => { if (!r.ok) throw new Error(); setPatchSaveStatus('saved'); setTimeout(()=>setPatchSaveStatus(null),2000); })
      .catch(() => { setPatchSaveStatus('error'); setTimeout(()=>setPatchSaveStatus(null),3000); });
  };

  // Clock time of a timestamp in the display zone, hh:mm:ss.
  const _dashClock = (ms) => { const d = new Date(ms + _getDisplayOffset(ms) * 3600000); return [d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()].map(v => String(v).padStart(2, "0")).join(":"); };
  const _dashRate = (v) => v == null ? "--" : isRTMode ? <CasinoCounter value={v} signed duration={dur} seekToken={seekToken}/> : <CasinoStatic value={v} signed/>;
  // The channel's latest audit in the last 24h (getRdLastAudit), its start time under it; "--" if none.
  const dashAuditValue = (a) => a == null ? <span style={{color:eDC.DIM}}>--</span>
    : <span className="dash-audit" style={{color:a.mag>=0?"#4ade80":"#f87171"}}><CasinoStatic value={Math.round(a.mag)} signed/><small>({_dashClock(a.ms)})</small></span>;

  // LAYOUT: Dashboard channel cards (Default / Alt) - see LAYOUTS.md
  // The channel's 60-minute sparkline sits under its name (unless `noSpark`).
  const dashChanHead = (chan, leading, extra = null, noSpark = false, underName = null) => (
    <div className="dash-chan-head">
      <img src={chan.icon} alt=""/>
      <div className="dash-chan-id">
        <div className="dash-chan-title">
          <span className="dash-chan-name" style={{color:chan.color}}>{chan.name}</span>
          <span className="dash-chan-crown" role="img" aria-label="Ahead" style={{visibility:leading?"visible":"hidden"}}>👑</span>
        </div>
        {!noSpark && <div className="dash-chan-spark"><DashSpark key={realDataReady} ch={chan.ch} curTime={curTime} smooth={rdLerp} stripAudits={effectiveFilterAudits} color={chan.color} height="var(--spark-h)"/></div>}
        {underName}
      </div>
      {extra}
    </div>
  );
  const dashAltChannel = (chan, leading, subsLabel, showRates) => (
    <div className="dash-chan" style={{"--chan":chan.color}}>
      {dashChanHead(chan, leading)}
      <div className="sub-count dash-count">{dashRenderCounter(chan.display)}</div>
      <div className="dash-chan-subs">{subsLabel}{chan.estTag && <span className="dash-est-tag">{chan.estTag}</span>}</div>
      {showRates && <div className="dash-rates">
        {[0,1,2].map(i=><DashRateDisplay key={i} label={chan.rateLabels[i]} value={chan.rates[i]} color={chan.color} rt={isRTMode} duration={dur} seekToken={seekToken}/>)}
        <div className="dash-rate dash-rate-audit"><div>Audit</div><div>{dashAuditValue(chan.lastAudit)}</div></div>
      </div>}
    </div>
  );
  // Default scoreboard style (DASH_DEF_STYLE). "bg": 24h total-subs area chart across the card, name
  // centred on the avatar. "spark": the previous look, a 60-min sparkline under the name (CSS: .dash-def-spark).
  const _bgLiveRaw = DASH_DEF_STYLE === "bg" ? _altPdpTsAt(curTime) : null;
  const _bgLive = _bgLiveRaw && effectiveFilterAudits
    ? { pt: _bgLiveRaw.pt - _altCumAuditAt(curTime, "pdp"), tt: _bgLiveRaw.tt - _altCumAuditAt(curTime, "ts") }
    : _bgLiveRaw;
  const dashDefaultChannel = (chan, leading, subsLabel, showRates) => (
    <div className={"dash-chan dash-def-chan dash-def-" + DASH_DEF_STYLE} style={{"--chan":chan.color}}>
      {DASH_DEF_STYLE === "bg" && <DashBgSpark data={dashBgTotalData} k={chan.ch === "pdp" ? "pt" : "tt"} curTime={curTime}
        live={_bgLive ? (chan.ch === "pdp" ? _bgLive.pt : _bgLive.tt) : null} color={chan.color}/>}
      {dashChanHead(chan, leading, showRates && <div className="dash-def-rates">
        {[0,1,2].map(i=>(
          <React.Fragment key={i}>
            <span>{chan.rateLabels[i]}</span>
            <span style={{color:chan.rates[i]!=null?(chan.rates[i]>=0?"#4ade80":"#f87171"):eDC.DIM}}>{_dashRate(chan.rates[i])}</span>
          </React.Fragment>
        ))}
        <div className="dash-def-audit"><span>Audit:</span> {dashAuditValue(chan.lastAudit)}</div>
      </div>, DASH_DEF_STYLE === "bg")}
      <div className={"sub-count dash-count" + (Math.round(chan.display) >= 1e8 ? " dash-count-9" : "")}>{dashRenderCounter(chan.display)}</div>
      <div className="dash-chan-subs">{subsLabel}{chan.estTag && <span className="dash-est-tag">{chan.estTag}</span>}</div>
    </div>
  );
  const dashGapColor = (gap, leadingIsA) => gap != null ? (leadingIsA ? "rgba(160,200,255,1)" : "rgba(255,160,160,1)") : eDC.DIM;

  // Total time T-Series has been ahead, for the Default ahead panel and the Alt foot.
  const tsAheadSecs = (() => {
    const s = Math.floor(tsTotalSecsAhead), d = Math.floor(s/86400), h = Math.floor((s%86400)/3600), m = Math.floor((s%3600)/60), sec = s%60;
    return d>0?`${d}d ${h}h ${m}m ${sec}s`:h>0?`${h}h ${m}m ${sec}s`:`${m}m ${sec}s`;
  })();

  // Side-by-side dashboard layout (menu: Alt).
  // LAYOUT: Dashboard Alt entry point - see LAYOUTS.md
  const renderAltDashboard = ({
    barH, chanA, chanB, gap, leadingIsA,
    diffLabel, aheadLabel, aheadName, leadDuration,
    subsLabel, showRates,
    chartCfg, pairedLabels,
    milestoneEl, timezonesEl,
  }) => (
    <div className="ui dash dash-layout-alt" style={{height:`calc(100vh - ${barH}px)`}}>
      {/* LEFT PANEL */}
      <div className="dash-left">
        <div className="dash-left-fit">
          {dashAltChannel(chanA, leadingIsA, subsLabel, showRates)}
          {/* Gap block */}
          <div className="dash-gap">
            <div>
              <div className="dash-gap-label">{diffLabel}</div>
              <div className="dash-gap-value" style={{color:dashGapColor(gap, leadingIsA)}}>{dashRenderSubGap(gap)}</div>
            </div>
            <div className="dash-gap-lead">
              <div className="l">{aheadLabel}</div>
              <div className="n" style={{color:leadingIsA?chanA.color:chanB.color}}>{aheadName}</div>
              <div className="l">{leadDuration}</div>
            </div>
          </div>
          {dashAltChannel(chanB, !leadingIsA, subsLabel, showRates)}
          {milestoneEl}
          <div className="dash-foot">
            {timezonesEl}
            {/* Takeovers at the top right, the excess readout (when on) at the bottom right. */}
            <div className="dash-foot-side">
              <div className="dash-takeovers">
                <div className="l">Number of Takeovers</div>
                <div><b style={{color:eDC.TS}}>{tsTakeoverCountLegit}</b> <span className="l">({tsTakeoverCount})</span></div>
                <div className="l">Total Time T-Series Ahead</div>
                <b style={{color:eDC.TS}}>{tsAheadSecs}</b>
              </div>
              {exPanelOn && renderExcessReadout()}
            </div>
          </div>
        </div>
      </div>
      {/* RIGHT PANEL */}
      <div className="dash-right">
        {(() => {
          // Per-second mode (only where the index-7 data exists, i.e. the PDP/TS
          // dashboard): row 0 gain becomes 1s/1min.
          const psOn = dashPerSecond && chartCfg.gainData[7] != null;
          const rows = [
            { gainCi: psOn ? 7 : 0, gapCi: 0, gapLabel: pairedLabels[0] },
            { gainCi: 1,            gapCi: 1, gapLabel: pairedLabels[1] },
            { gainCi: 2,            gapCi: 2, gapLabel: pairedLabels[2] },
          ];
          return rows.map((r, ri) => (
            <div key={ri} className="dash-row">
              {renderDashGainChart(r.gainCi,"100%",chartCfg)}
              {renderDashGapChart(r.gapCi,r.gapLabel,"100%",chartCfg)}
            </div>
          ));
        })()}
        <div className="dash-row" style={{"--cols":3}}>
          {[3,4].map(ci=><React.Fragment key={ci}>{renderDashGainChart(ci,"100%",chartCfg)}</React.Fragment>)}
          {dashRawDelta ? renderDashRawDeltaChart() : renderDashGainChart(5,"100%",chartCfg)}
        </div>
        {renderDashTotalCharts(chartCfg,"100%")}
      </div>
    </div>
  );

  // LAYOUT: Dashboard Default / Default+ entry point - see LAYOUTS.md
  const renderDefaultDashboard = ({
    barH, chanA, chanB, gap, leadingIsA,
    diffLabel, aheadLabel, aheadName, leadDuration,
    subsLabel, showRates,
    chartCfg, pairedLabels,
    milestoneEl, timezonesEl,
  }) => {
    const useDense = chartCfg.denseData && defDenseCharts;
    // Gain titles without their chart window: "1min Gain", not "1min Gain / 1hr".
    const gainLabels = chartCfg.gainLabels.map(l => l.split(" / ")[0]);
    const defChartCfg = useDense ? {
      ...chartCfg,
      gainLabels,
      gainData: chartCfg.denseData.gainData,
      totalData: chartCfg.denseData.totalData,
      skGain: "xgalt",
      skDGain: "dgalt",
      skTot: "xtotalt",
      skDTot: "dtotalt",
      skXGapTot: "xgaptotalt",
      skDGapTot: "dgaptotalt",
    } : { ...chartCfg, gainLabels };
    const defGapChartCfg = useDense ? {
      ...defChartCfg,
      gainData: chartCfg.denseData.gapData,
      skGap: "xgapalt",
      skDGap: "dgapalt",
    } : chartCfg;
    // Per-second mode swaps the finest gain+gap pair (ci0 in Default+, ci6 in Default) for
    // the 1s-gain / 1min-gap pair (ci7), where that data exists.
    const psDef = dashPerSecond && defChartCfg.gainData[7] != null && defGapChartCfg.gainData[7] != null;
    return (
    <div className="ui dash dash-layout-default" style={{height:`calc(100vh - ${barH}px)`}}>

      {/* Rows 1+2 - sized from the screen (ui.css, --u) */}
      <div className="dash-def-top">
        <div className="dash-def-fit">
          {/* Row 1: PDP | TS | Timezones */}
          <div className="dash-def-channels">
            {dashDefaultChannel(chanA, leadingIsA, subsLabel, showRates)}
            {dashDefaultChannel(chanB, !leadingIsA, subsLabel, showRates)}
            <div className="dash-panel dash-def-tz">
              {timezonesEl}
              <div className="dash-def-speed">
                <div>Playback Speed</div>
                <b>{simSpeedLabel}</b>
              </div>
            </div>
          </div>
          {/* Row 2: Sub Gap (25%) | Milestone (50%) | Ahead (25%) */}
          <div className="dash-def-mid">
            <div className="dash-panel dash-def-gap">
              <div>Sub Gap</div>
              <b style={{color:dashGapColor(gap, leadingIsA)}}>{dashRenderSubGap(gap)}</b>
            </div>
            <div className="dash-panel dash-def-mile">
              {milestoneEl}
            </div>
            <div className="dash-panel dash-def-ahead">
              <div>
                <div className="l">{aheadLabel}</div>
                <b style={{color:leadingIsA?chanA.color:chanB.color}}>{aheadName}</b>
                <div className="l dash-lead-dur" style={{"--len": String(leadDuration).length}}>{leadDuration}</div>
              </div>
              <div>
                {exPanelOn ? renderExcessReadout() : <>
                  <div className="l">Number of Takeovers</div>
                  <div><b style={{color:eDC.TS}}>{tsTakeoverCountLegit}</b> <span className="l">({tsTakeoverCount})</span></div>
                  <div className="l">Total Time T-Series Ahead</div>
                  <b style={{color:eDC.TS}}>{tsAheadSecs}</b>
                </>}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Chart grid: 4 (Default) or 5 (Default+) cols x 2 rows - 47% of the height */}
      {dashDefaultPlus ? (
      <div className="dash-def-grid" style={{"--cols":5}}>
        <div style={{gridColumn:1,gridRow:1}}>{renderDashGapChart(0,"10min Sub Gap","100%",defGapChartCfg)}</div>
        <div style={{gridColumn:2,gridRow:1}}>{renderDashGapChart(1,"1hr Sub Gap","100%",defGapChartCfg)}</div>
        <div style={{gridColumn:3,gridRow:1}}>{renderDashGapChart(2,"24hr Sub Gap","100%",defGapChartCfg)}</div>
        <div style={{gridColumn:4,gridRow:1}}>{renderDashTotalCharts(defChartCfg,"100%",null,'gap')}</div>
        <div style={{gridColumn:1,gridRow:2}}>{renderDashGainChart(psDef?7:0,"100%",defChartCfg)}</div>
        <div style={{gridColumn:2,gridRow:2}}>{renderDashGainChart(1,"100%",defChartCfg)}</div>
        <div style={{gridColumn:3,gridRow:2}}>{renderDashGainChart(2,"100%",defChartCfg)}</div>
        <div style={{gridColumn:4,gridRow:2}}>{renderDashGainChart(4,"100%",defChartCfg)}</div>
        <div style={{gridColumn:5,gridRow:"1 / 3"}}>{renderDashTotalCharts(defChartCfg,"100%",null,'subs')}</div>
      </div>
      ) : (
      <div className="dash-def-grid" style={{"--cols":4}}>
        <div style={{gridColumn:1,gridRow:1}}>{renderDashGapChart(6,"1hr Sub Gap","100%",defGapChartCfg)}</div>
        <div style={{gridColumn:2,gridRow:1}}>{renderDashGapChart(2,"24hr Sub Gap","100%",defGapChartCfg)}</div>
        <div style={{gridColumn:3,gridRow:1}}>{renderDashTotalCharts(defChartCfg,"100%",null,'gap')}</div>
        <div style={{gridColumn:1,gridRow:2}}>{renderDashGainChart(psDef?7:6,"100%",defChartCfg)}</div>
        <div style={{gridColumn:2,gridRow:2}}>{renderDashGainChart(2,"100%",defChartCfg)}</div>
        <div style={{gridColumn:3,gridRow:2}}>{renderDashGainChart(4,"100%",defChartCfg)}</div>
        <div style={{gridColumn:4,gridRow:"1 / 3"}}>{renderDashTotalCharts(defChartCfg,"100%",null,'subs')}</div>
      </div>
      )}
    </div>
    );
  };

  // Show Excess: "Excess Subs vs OTL" readout (ported from SCENARIO). Excess = the Alt
  // Scenario count minus the OTL (real timeline) count at the same second; Diff = each
  // channel's share of the combined excess while both are positive. Sized by its layout (ui.css).
  // Each channel's excess updates at that channel's own tick, like its counter.
  const renderExcessReadout = () => {
    const exP = excessOn ? excessAt(pdpTime) : null, exT = excessOn ? excessAt(tsTime) : null;
    const pdpEx = exP ? exP.pdp : null, tsEx = exT ? exT.ts : null;
    const pct = (v) => isRTMode
      ? <><CasinoCounter value={Math.round(v / tot * 10000)} decimals={2} duration={dur} seekToken={seekToken}/>%</>
      : <><CasinoStatic value={Math.round(v / tot * 10000)} decimals={2}/>%</>;
    const val = (v) => v != null && v !== 0
      ? (isRTMode ? <CasinoCounter value={v} signed duration={dur} seekToken={seekToken}/> : <CasinoStatic value={v} signed/>)
      : "--";
    const both = pdpEx > 0 && tsEx > 0, tot = both ? pdpEx + tsEx : 0;
    return (
      <div className="dash-excess">
        <div className="l">Excess Subs vs Reality</div>
        <div><span style={{color:eDC.PDP}}>PewDiePie: </span><b>{val(pdpEx)}</b></div>
        <div><span style={{color:eDC.TS}}>T-Series: </span><b>{val(tsEx)}</b></div>
        <div><span className="dash-excess-diff">Diff: </span>{both
          ? <><b style={{color:"rgba(160,200,255,1)"}}>{pct(pdpEx)}</b> <b style={{color:"rgba(255,160,160,1)"}}>{pct(tsEx)}</b></>
          : <b style={{color:eDC.DIM}}>--</b>}</div>
      </div>
    );
  };
  // Dashboard layout V2 (menu: Alt V2): PDP card | T-Series card | race box on top, then the tall
  // Total Subscribers chart beside a 3 x 2 grid with the gain charts above the gap charts.
  // "Feb 5 20:40:29 IST" for a TIMEZONES entry, with the daylight saving label when it applies.
  // full: "Tue, Feb 5, 2019 10:10:29 EST".
  const _fmtAlt2Clock = (ms, zone, full) => {
    const off = zone.getOffset(ms), d = new Date(ms + off * 3600000);
    const label = zone.label === "EST" && off === -4 ? "EDT" : zone.label === "GMT" && off === 1 ? "BST" : zone.label;
    const date = d.toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", ...(full && { weekday: "short", year: "numeric" }) });
    const t = [d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()].map(v => String(v).padStart(2, "0")).join(":");
    return `${date} ${t} ${label}`;
  };
  // "+176", "+11.9K", "-1.3M": signed, at most one decimal (cut off, not rounded, like the charts).
  const _fmtAlt2Gain = (v) => {
    if (v == null) return "--";
    const a = Math.abs(Math.round(v)), cut = (unit) => (Math.trunc(a / (unit / 10)) / 10).toFixed(1);
    return (v < 0 ? "-" : "+") + (a >= 1e6 ? cut(1e6) + "M" : a >= 1e3 ? cut(1e3) + "K" : a);
  };
  const dashAltV2Channel = (chan, leading, subsLabel, showRates, clock) => (
    <div className="dash-alt2-box dash-alt2-chan" style={{"--chan":chan.color}}>
      <div className="dash-alt2-fit">
        {dashChanHead(chan, leading, null, true, clock && <div className="dash-alt2-clock">{clock}</div>)}
        <div className={"sub-count dash-count" + (Math.round(chan.display) >= 1e8 ? " dash-count-9" : "")}>{dashRenderCounter(chan.display)}</div>
        <div className="dash-chan-subs">{subsLabel}{chan.estTag && <span className="dash-est-tag">{chan.estTag}</span>}</div>
        {showRates && <>
          <div className="dash-alt2-pills">
            {["1m","1h","1d"].map((label,i)=><span key={label}><b>{_fmtAlt2Gain(chan.rates[i])}</b><span>/ {label}</span></span>)}
          </div>
          <div className="dash-alt2-audit">Audit: {dashAuditValue(chan.lastAudit)}</div>
        </>}
      </div>
    </div>
  );
  const renderAltV2Dashboard = ({
    barH, chanA, chanB, gap, leadingIsA,
    aheadLabel, aheadName, leadDuration,
    subsLabel, showRates,
    chartCfg, milestoneEl,
  }) => {
    const tzMs = tzDisplayMs || curPoint?.t || curTime;
    const showTz = !flareHides("timezones") && tzMs;
    // Race box: Eastern. Channel cards: each channel's own zone (PewDiePie UK, T-Series India).
    const [etClock, ukClock, inClock] = TIMEZONES.map((z, i) => !showTz ? null : i === 0 ? _fmtAlt2Clock(tzMs, z, true)
      : <>{_fmtAlt2Clock(tzMs, z)} <span className="dash-flag">{z.flag}</span></>);

    const psOn = dashPerSecond && chartCfg.gainData[7] != null;
    const medWinChips = (
      <React.Fragment>
        <DashChip on={alt2MedCi === 3} onClick={() => setAlt2MedCi(3)}>12h</DashChip>
        <DashChip on={alt2MedCi === 4} onClick={() => setAlt2MedCi(4)}>24h</DashChip>
        <DashChip on={alt2MedCi === 5} onClick={() => setAlt2MedCi(5)}>48h</DashChip>
      </React.Fragment>
    );

    return (
      <div className="ui dash dash-layout-alt2" style={{height:`calc(100vh - ${barH}px)`}}>
        <div className="dash-alt2-bg"><FlareBackground dark/></div>
        <div className="dash-alt2-top">
          {dashAltV2Channel(chanA, leadingIsA, subsLabel, showRates, ukClock)}
          {dashAltV2Channel(chanB, !leadingIsA, subsLabel, showRates, inClock)}
          <div className="dash-alt2-box dash-alt2-race">
            <div className="dash-alt2-fit">
              <div className="dash-alt2-date">
                <div className="dash-alt2-title">{_raceTitle()}</div>
                <div className="dash-alt2-when"><span>{etClock}</span><span><span className="dash-alt2-dim">Speed:</span> {simSpeed.toLocaleString("en-US", { ...simSpeedDigits, useGrouping: false })} s/s</span></div>
              </div>
              <div className="dash-alt2-row">
                <div>
                  <div className="l">Sub Gap</div>
                  <div className={"dash-alt2-gap" + (Math.abs(gap) >= 1e6 ? " dash-alt2-gap-7" : "")} style={{color:dashGapColor(gap, leadingIsA)}}>{dashRenderSubGap(gap)}</div>
                </div>
                <div>
                  <div className="l">{aheadLabel}</div>
                  <div className="dash-alt2-ahead" style={{color:leadingIsA?chanA.color:chanB.color}}>{aheadName}</div>
                  <div className="dash-alt2-lead">{leadDuration}</div>
                </div>
              </div>
              {exPanelOn ? renderExcessReadout() : (
                <div className="dash-alt2-takeovers">
                  <span>Number of Takeovers:</span>
                  <b style={{color:eDC.TS}}>{tsTakeoverCountLegit}</b>
                  {/* The last second T-Series was ahead. */}
                  {tsLastAheadMs != null && <small>{_fmtAlt2Clock(tsLastAheadMs, TIMEZONES[0])}</small>}
                </div>
              )}
              {milestoneEl}
            </div>
          </div>
        </div>

        {/* Total Subscribers spans both rows; the rest fill in order, gains then gaps. */}
        <div className="dash-alt2-grid">
          {renderDashTotalCharts(chartCfg, "100%", null, 'subs')}
          {renderDashGainChart(psOn ? 7 : 6, "100%", chartCfg)}
          {renderDashGainChart(2, "100%", chartCfg)}
          {dashRawDelta ? renderDashRawDeltaChart() : renderDashGainChart(alt2MedCi, "100%", chartCfg, medWinChips)}
          {renderDashGapChart(6, "1hr Sub Gap", "100%", chartCfg)}
          {renderDashGapChart(2, "24hr Sub Gap", "100%", chartCfg)}
          {renderDashTotalCharts(chartCfg, "100%", null, 'gap')}
        </div>
      </div>
    );
  };

  // LAYOUT: Dashboard Default/Alt dispatcher - see LAYOUTS.md
  const renderDualDashboard = (props) =>
    props.layout === 3 ? renderAltV2Dashboard(props)
    : props.defaultLayout ? renderDefaultDashboard(props)
    : renderAltDashboard(props);


  // LAYOUT: Dashboard chart card renderer - see LAYOUTS.md
  const _renderDashTotalChartsAt = (cfg, h, wrapStyle, which, curTime, anim) => {
    const totTMin = Math.max(curTime - dashWin * DAY_MS, cfg.dataStart);
    const _totKeys = dashChanFilter==='pdp'?[cfg.totalLineA.key]:dashChanFilter==='ts'?[cfg.totalLineB.key]:[cfg.totalLineA.key,cfg.totalLineB.key];
    let totalData = cfg.totalData;
    // Smooth (1m / Dynamic) playback: live end point at curTime (see gain/gap charts).
    if (rdLerp && cfg.valAt && totalData?.length && totalData[totalData.length - 1].t < curTime) {
      const v1 = cfg.valAt(curTime);
      if (v1) totalData = [...totalData, { t: curTime, [cfg.totalLineA.key]: v1.a, [cfg.totalLineB.key]: v1.b, [cfg.totalGapKey]: v1.a - v1.b }];
    }
    const totDomT = dashGetRange(totalData, _totKeys, curTime, totTMin);
    const totDom = anim.dom('tot', totDomT);
    const gapDomT = dashGetRange(totalData, [cfg.totalGapKey], curTime, totTMin);
    const gapDom = anim.dom('totGap', gapDomT);

    const totXDom = [totTMin, curTime];
    const gapXDom = [totTMin, curTime];
    const subsCard = (
      <DashChartCard title={cfg.totalTitle} dc={eDC} onExpand={openExplorer({ kind: "subs", title: "Total Subscribers", t0: totTMin, t1: curTime })}>
        <ResponsiveContainer width="100%" height={h}>
          <LineChart data={totalData} margin={{top:4,right:70,bottom:0,left:0}}>
            {dashEstBg(devEstCharts, totTMin, curTime, dashChanFilter==='pdp'?['pdp']:dashChanFilter==='ts'?['ts']:['pdp','ts'], devEstMethod)}
            {dashAxes("total", eDC, dashLayout === 3)}
            <XAxis dataKey="t" type="number" domain={totXDom} allowDataOverflow height={22} tick={false} axisLine={{stroke:eDC.BORDER}} tickLine={false}/>
            {dashEvents && chartEventLines(totTMin, curTime)}
            <YAxis tick={false} axisLine={false} tickLine={false} width={56} domain={totDom} allowDataOverflow/>
            {!isRTMode && <Tooltip content={<DashTooltip fmtMode={cfg.totalFmt||"subs"} dc={eDC} {...dashAuditTip(cfg.totalData, totTMin)}/>}/>}
            {dashChanFilter!=='ts'  && <Line type="monotone" dataKey={cfg.totalLineA.key} stroke={cfg.totalLineA.color} strokeWidth={2} dot={false} name={cfg.totalLineA.name} isAnimationActive={false} style={{mixBlendMode:"screen"}}/>}
            {dashChanFilter!=='pdp' && <Line type="monotone" dataKey={cfg.totalLineB.key} stroke={cfg.totalLineB.color} strokeWidth={2} dot={false} name={cfg.totalLineB.name} isAnimationActive={false} style={{mixBlendMode:"screen"}}/>}
            {dashEstFit(devEstFit && !exChartsOn, 'subs', totTMin, curTime, dashChanFilter==='pdp'?['pdp']:dashChanFilter==='ts'?['ts']:['pdp','ts'])}
            {endDots(totalData, curTime, [...(dashChanFilter!=='ts'?[{key:cfg.totalLineA.key,color:cfg.totalLineA.color,fmtMode:cfg.totalFmt||'subs',exact:cfg.exactA}]:[]),...(dashChanFilter!=='pdp'?[{key:cfg.totalLineB.key,color:cfg.totalLineB.color,fmtMode:cfg.totalFmt||'subs',exact:cfg.exactB}]:[])])}
          </LineChart>
        </ResponsiveContainer>
      </DashChartCard>
    );
    const gapCard = (
      <DashChartCard title={cfg.gapTitle} dc={eDC} onExpand={openExplorer({ kind: "gap", title: "Subscriber Gap", t0: totTMin, t1: curTime })}>
        <ResponsiveContainer width="100%" height={h}>
          <LineChart data={totalData} margin={{top:4,right:70,bottom:0,left:0}}>
            {dashEstBg(devEstCharts, totTMin, curTime, ['pdp','ts'], devEstMethod)}
            {dashAxes("totalGap", eDC)}
            <XAxis dataKey="t" type="number" domain={gapXDom} allowDataOverflow height={22} tick={false} axisLine={{stroke:eDC.BORDER}} tickLine={false}/>
            {dashEvents && chartEventLines(totTMin, curTime)}
            <YAxis tick={false} axisLine={false} tickLine={false} width={56} domain={gapDom} allowDataOverflow/>
            {!isRTMode && <Tooltip content={<DashTooltip dc={eDC} {...dashAuditTip(cfg.totalData, totTMin, true)}/>}/>}
            <ReferenceLine y={0} stroke="#5a5f72" strokeWidth={1.5}/>
            <Line type="monotone" dataKey={cfg.totalGapKey} stroke={"#e2e5eb"} strokeWidth={2} dot={false} name={cfg.totalGapName} isAnimationActive={false}/>
            {endDots(totalData, curTime, [{key:cfg.totalGapKey,color:'#e2e5eb',exact:cfg.exactGap}])}
          </LineChart>
        </ResponsiveContainer>
      </DashChartCard>
    );
    if (which === 'subs') return subsCard;
    if (which === 'gap')  return gapCard;
    return (
      <div className="dash-row" style={wrapStyle || undefined}>
        {subsCard}{gapCard}
      </div>
    );
  };

  const _sbShrinkF   = ((displayPt ?? 0) >= 99945613 || (displayTt ?? 0) >= 99945613) ? 0.92 : 1;
  const _pdpCardScale = 1.0   * _sbShrinkF;
  const _pdpCardLeft  = 272       - 544 * _pdpCardScale / 2;
  const _pdpCardTop   = 123       - 246 * _pdpCardScale / 2;
  const _tsCardScale  = 1.035 * _sbShrinkF;
  const _tsCardLeft   = 1009.3175 - 561 * _tsCardScale / 2;
  const _tsCardTop    = 126.27    - 244 * _tsCardScale / 2;
  // Center column edges fixed at the unshrunk card edges, so the near-100M
  // shrink only scales the cards and never widens the column over the charts.
  const _sbColL       = 272       + 544 / 2;
  const _sbColR       = 1009.3175 - 561 * 1.035 / 2;

  const pdpEstTag = devEst ? fmtEstTag(estMethodAt(curTime, 'pdp'), devEstMethod) : null;
  const tsEstTag  = devEst ? fmtEstTag(estMethodAt(curTime, 'ts'),  devEstMethod) : null;

  return (
    <div style={{ background:"#000", minHeight:"100vh", overflow:"hidden", fontFamily:"'Inter','Roboto',system-ui,-apple-system,'Segoe UI',sans-serif" }}>
      {/* Roboto is bundled (index.html, dist/data). No blanket !important rules -
          FlareView sets font-family and font-weight explicitly per element so mixed
          weights and non-Roboto display fonts (Compose Black Oblique, etc.) render
          correctly. Inter is loaded for the Dashboard chrome (charts, controls,
          labels), falling back to Roboto; FlareView overrides explicitly so it
          stays Roboto/CBO. */}
      <style>{CFG_CSS}</style>
      <style>{BAR_CSS}</style>
      {barHidden && <div style={{ position:"fixed", top:16, left:"50%", transform:`translate(-50%, ${barHintVisible ? 0 : -12}px)`, opacity:barHintVisible ? 1 : 0, transition:"opacity 0.2s, transform 0.2s", pointerEvents:"none", zIndex:10000, background:"rgba(14,16,24,0.95)", color:"#fff", border:"1px solid #2d4060", borderRadius:8, padding:"12px 24px", fontSize:20, fontWeight:600, boxShadow:"0 6px 24px rgba(0,0,0,0.6)", whiteSpace:"nowrap" }}>
        Press <span style={{ display:"inline-block", background:"#1a2535", color:"#7cb9f7", border:"1px solid #2d4060", borderRadius:4, padding:"0 8px", margin:"0 2px" }}>H</span> to show playback bar
      </div>}
      {/* - Control Bar - */}
      {!barHidden && <div data-controlbar ref={ctrlBarRef} role="region" aria-label="Playback bar" className={menuOpen ? "pb" : "pb pb-collapsed"}>
        {menuOpen && <>
        {/* Row 1: transport, seek, clock */}
        <div className="pb-row">
          <div className="pb-group" role="group" aria-label="Playback">
            <button type="button" className="pb-btn pb-icon pb-play" aria-label={playing?"Pause":"Play"} title={(playing?"Pause":"Play")+" (Space)"} onClick={()=>dispatch({type:"TOGGLE_PLAY"})}>
              <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true"><path d={playing?"M3 1.5h3v11H3zM8 1.5h3v11H8z":"M3 1v12l9.5-6z"}/></svg>
            </button>
            <button type="button" className="pb-btn pb-icon" aria-label="Reverse playback" title="Reverse playback" aria-pressed={!!reverse} onClick={()=>dispatch({type:"TOGGLE_REVERSE"})}>
              <svg width="12" height="12" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true"><path d="M11 1v12L1.5 7z"/></svg>
            </button>
            {/* Live: jumps to Now and goes to /live. Already there and playing at Now, it leaves /live instead. */}
            <button type="button" className="pb-btn pb-live" aria-pressed={!!liveUrl} onClick={()=>{
                const atNow = playing && Math.abs(posRef.current - nowToPos()) * 3600 <= 5;
                if (liveUrl && atNow) { window.history.pushState(null, '', _urlFor(_urlMode(), false)); setLiveUrl(false); return; }
                if (!liveUrl) { window.history.pushState(null, '', _urlFor(_urlMode(), true)); setLiveUrl(true); }
                goNow();
                setBarHidden(true);
              }}
                title="Jump to real-world clock time mapped to 2019, switch to RT, play, and stay at /live (page loads land on Now). Click again while live to leave /live (page loads resume where you left off)">Live</button>
          </div>
          <div className="pb-seek">
            <input type="range" className="pb-range" aria-label="Seek" aria-valuetext={fmtDateTime(curTime)} min={SEEK_START} max={effectiveMaxIdx} step="any" value={pos} style={{"--p":Math.max(0,Math.min(1,(pos-SEEK_START)/((effectiveMaxIdx-SEEK_START)||1)))}} onChange={e=>{const v=+e.target.value;setPos(v);posRef.current=v;dispatch({type:"STOP"});clearRT();dispatch({type:"BUMP_SEEK"});if(musicArrowSeek)musicPickRandom(false);}} onMouseUp={e=>e.target.blur()} onTouchEnd={e=>e.target.blur()}/>
          </div>
          <div className="pb-group">
            {clockEditing
              ? <input type="datetime-local" step={1} autoFocus defaultValue={fmtDateTimeLocalET(curTime)} min={fmtDateTimeLocalET(REAL_DATA_START_MS)} max={fmtDateTimeLocalET(REAL_DATA_END_MS)}
                    onKeyDown={e=>{ if(e.key==="Enter")e.target.blur(); }}
                    onBlur={e=>{ const ts=parseDateTimeLocalET(e.target.value); if(ts!=null){const cl=Math.max(REAL_DATA_START_MS,Math.min(REAL_DATA_END_MS,ts));const p=tsToPos(cl);setPos(p);posRef.current=p;dispatch({type:"STOP"});clearRT();dispatch({type:"BUMP_SEEK"});} setClockEditing(false); }}
                  aria-label="Jump to date and time" className="pb-input"/>
              : <button type="button" className="pb-btn pb-clock" onClick={()=>setClockEditing(true)} title="Click to jump to date/time">{fmtDateTime(curTime)}</button>}
            <div className="pb-seg" role="group" aria-label="Display time zone" title="Time zone for the clock, charts, tooltips and estimates">
              {["ET","GMT","IST"].map(z=><button type="button" key={z} aria-pressed={dispTz===z} onClick={()=>setDispTz(z)}>{z}</button>)}
            </div>
            <button type="button" className="pb-btn pb-icon pb-ghost" aria-label="Collapse playback bar" aria-expanded="true" title="Collapse playback bar" onClick={()=>setMenuOpen(false)}>
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 8l4-4 4 4"/></svg>
            </button>
          </div>
        </div>

        {/* Row 2: speed on the left; view, data and settings on the right */}
        <div className="pb-row">
          <div className="pb-group pb-speed" role="group" aria-label="Speed">
            <select className="pb-select" aria-label="Speed mode" value={speedMode} onChange={e=>{dispatch({type:"SET_MODE",mode:e.target.value});e.target.blur();}}>
              {ALL_MODES.map(m=><option key={m.key} value={m.key}>{m.label}</option>)}
            </select>
            {isRTMode && <label className="pb-field" title="Counter Update Interval">Counter interval
              <span className="pb-steps">
                <input type="range" className="pb-range" aria-label="Counter update interval" aria-valuetext={rtInterval+" seconds"} min={1} max={5} step={1} value={rtInterval} style={{"--p":(rtInterval-1)/4,"--fill":"#f0888c"}} onChange={e=>setRtInterval(Number(e.target.value))} onMouseUp={e=>e.target.blur()}/>
                {/* Step dividers: one per option, inset by half the thumb; skipped under the thumb */}
                {[0,1,2,3,4].filter(i => i !== rtInterval - 1).map(i => <i key={i} style={{left:`calc(7px + ${i/4} * (100% - 14px))`}}/>)}
              </span>
              <span style={{minWidth:18,color:"#e6e9f0"}}>{rtInterval}s</span>
            </label>}
            {/* Mult slider in log10-space: -1..2 = 0.1x..100x; 0 = 1x centered */}
            <div className="pb-field"><span>Playback speed</span>
              <input type="range" className="pb-range" aria-label="Playback speed" aria-valuetext={parseFloat(shownMult.toFixed(2))+"x"} min={MULT_LOG_MIN} max={MULT_LOG_MAX} step={0.01} value={Math.log10(shownMult)} style={{"--fill":"#6fcf8a","--p":Math.min(1,(Math.log10(shownMult)-MULT_LOG_MIN)/(MULT_LOG_MAX-MULT_LOG_MIN))}} onChange={e=>dispatch({type:"SET_MULT",mult:Math.pow(10,parseFloat(e.target.value))})} onMouseUp={e=>e.target.blur()}/>
              <MultInput label="Playback speed multiplier" value={shownMult} onChange={v=>dispatch({type:"SET_MULT",mult:v})}/>
            </div>
            {devMode && <div className="pb-field" title="Multiplies the real speed without changing the displayed speed"><span>Hidden</span>
              <MultInput label="Hidden speed multiplier" value={hiddenMult} onChange={v=>dispatch({type:"SET_HIDDEN_MULT",mult:v})}/>
            </div>}
            {/* Dynamic: getDynSpeed drives rAF-paced playhead at gap-dependent rate */}
            {speedMode==="1m" && <button type="button" className="pb-btn" aria-pressed={!!dyn} onClick={()=>dispatch({type:"TOGGLE_DYN"})} title="Dynamic speed: gap-dependent rate">Dynamic<span style={{minWidth:38,textAlign:"right",fontWeight:400}}>{isDyn?(effectiveSpeed!=null?Math.round(effectiveSpeed):0)+'s/s':''}</span></button>}
          </div>

          <div className="pb-keys"><span><kbd>Space</kbd>play/pause</span><span><kbd>H</kbd>hide/show bar</span></div>

          <div className="pb-end">
            <span ref={fpsDisplayRef} className="pb-fps">-- fps</span>
            <div className="pb-seg" role="group" aria-label="View">
              {[{id:"socialblade",label:"SocialBlade"},{id:"flare",label:"Flare"},{id:"dashboard",label:"Dashboard"}].map(opt=>
                <button type="button" key={opt.id} aria-pressed={view===opt.id} onClick={()=>setView(opt.id)}>{opt.label}</button>)}
            </div>
            {/* DATA: Real Data, one entry per scenario (each at its own URL), and 100M; swaps the data in place */}
            <select className="pb-btn" data-mode={DATA_100M?"100m":ALT_SCEN?"alt":undefined} aria-label="Data" aria-busy={!!altSwitching} disabled={!!altSwitching}
              value={DATA_100M ? "100m" : ALT_SCEN ? "scen:" + altDsId : "real"} onChange={(e) => { if (_pickDataMode(e.target.value)) setAltSwitching(true); }}
              title={DATA_100M ? "100M: just Aug 18 00:00 - Aug 30 00:00 EDT, separate from the other data" : ALT_SCEN ? `Alternate '${_scenName(ALT_DS)}' scenario, from ${_altStartText()}` : "Real data"}>
              <option value="real">Real Data</option>
              {ALT_DATASETS.filter((d, i) => ALT_DATASETS.findIndex(x => _scenSlug(x) === _scenSlug(d)) === i).map(d => <option key={d.id} value={"scen:" + d.id}>{_scenName(d)}</option>)}
              <option value="100m">100M</option>
            </select>
            {/* SETTINGS: everything specific to the current view, in a popover */}
            <button type="button" className="pb-btn" popovertarget="cfg-panel" title={viewName + " settings"}>
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M1 4h6M11 4h2M1 10h2M7 10h6"/><circle cx="9" cy="4" r="1.8"/><circle cx="5" cy="10" r="1.8"/></svg>
              Settings
            </button>
            <div id="cfg-panel" className="cfg-panel" popover="auto" role="group" aria-label={viewName + " settings"}>
              <div className="cfg-head">
                <span>{viewName} settings</span>
                <button type="button" className="cfg-close" popovertarget="cfg-panel" popovertargetaction="hide" aria-label="Close settings">✕</button>
              </div>
              {view==="socialblade" && <>
                <CfgGroup title="Display">
                  <CfgSwitch label="Dark mode" on={sbDark} set={setSbDark}/>
                  <CfgSwitch label="Predict Overtake" hint="When T-Series is estimated to pass" on={sbOvertake} set={setSbOvertake}/>
                  {!showSBv2 && <CfgSwitch label="Lowest sub gap" hint="Lowest so far and when. On by default in Live" on={showLowest} set={liveUrl ? setSbLowestLive : setSbLowest}/>}
                  {!showSBv2 && <CfgSwitch label="Pass stats" hint="Once T-Series has passed: overtakes (10s or more) and total time ahead" on={sbPassStats} set={setSbPassStats}/>}
                  <CfgRow label="Sub Gap Window" hint="Days. 0 = fixed reset points">
                    <input type="number" min={0} step={1} value={sbGapDraft ?? sbGapWin}
                      onChange={e=>{ setSbGapDraft(e.target.value); const v=Math.round(Number(e.target.value)); if (e.target.value!==""&&v>=0) setSbGapWin(v); }}
                      onBlur={()=>setSbGapDraft(null)}/>
                  </CfgRow>
                </CfgGroup>
                {!showSBv2 && <CfgGroup title="News bar">
                  <CfgSwitch label="News Feed" hint="Scrolling news and promotions" on={sbNewsFeed} set={setSbNewsFeed}/>
                </CfgGroup>}
                <CfgGroup title="Updates">
                  <CfgSwitch label="Snap" hint="Tables update once a minute instead of with the counters" on={minuteSnap} set={()=>dispatch({type:"TOGGLE_MINUTE_SNAP"})}/>
                  {desyncRow}
                </CfgGroup>
              </>}
              {view==="flare" && <CfgGroup title="Display">
                <CfgSwitch label="Dark mode" on={flareDark} set={setFlareDark}/>
                <CfgSwitch label="News Feed" hint="Scrolling news and promotions" on={flareNewsFeed} set={setFlareNewsFeed}/>
                {desyncRow}
              </CfgGroup>}
              {view==="dashboard" && <>
                <CfgGroup title="Layout">
                  <CfgChoice label="Layout" value={dashLayout} set={setDashLayout} options={[[0,"Default"],[1,"Default+"],[2,"Alt"],[3,"Alt V2"]]}/>
                  <CfgChoice label="Channels" value={dashChanFilter} set={setDashChanFilter} options={[["both","Both"],["pdp","PDP"],["ts","TS"]]}/>
                </CfgGroup>
                <CfgGroup title="Charts">
                  <CfgSwitch label="Gains per minute" hint="Gain charts as average subs per minute" on={dashGainPerMin} set={setDashGainPerMin}/>
                  <CfgSwitch label="Filter Audits" hint="Strip audits from charts and mark when they happened" on={filterAudits} set={setFilterAudits}/>
                  <CfgSwitch label="Events" hint="Dotted markers for streams and events" on={dashEvents} set={setDashEvents}/>
                  <CfgRow label="Long Window" hint="Days, for Sub Gap, Total Subs and 24h Gain. 12h Gain uses half, 48h Gain twice">
                    <input type="number" min={1} step={1} value={dashWin}
                      onChange={e=>{ const v=Math.round(Number(e.target.value)); if (v>=1) setDashWin(v); }}/>
                  </CfgRow>
                </CfgGroup>
                <details className="cfg-details">
                  <summary>
                    Estimations
                    {(() => {
                      const n = (devEst ? 1 : 0) + (devEstCharts ? 1 : 0) + (devEstMethod ? 1 : 0) + (devEstFit ? 1 : 0);
                      return <span className="cfg-details-badge" data-on={n > 0 ? "" : undefined}>{n > 0 ? `${n} on` : "Off"}</span>;
                    })()}
                  </summary>
                  <CfgSwitch label="Show classification" hint="Shows if the current subscriber count is estimated" on={devEst} set={toggleDevEst}/>
                  <CfgSwitch label="Chart highlights" hint="Highlights estimated portions of charts (blue: PDP, red: T-S, purple: both)" on={devEstCharts} set={toggleDevEstCharts}/>
                  <CfgSwitch label="Method labels" hint="Labels the method used to estimate the data (e.g. 4d-avg, 2d-avg, chain, linear)" on={devEstMethod} set={toggleDevEstMethod}/>
                  <CfgSwitch label="Neighbor fit overlay" hint="Plots the reconstructed neighbor-day curve, anchor multipliers, or raw linear rate on charts" on={devEstFit} set={toggleDevEstFit}/>
                </details>
                {ALT_SCEN && <CfgGroup title="Alt Scenario">
                  <CfgSwitch label="Show Excess" hint="Alt count minus the real count at the same second" on={showExcess} set={setShowExcess}/>
                  <CfgSwitch label="Charts Show Excess" hint={chartsExcess && !exChartsOn ? "Building…" : "Every chart and the Explorer show the excess"} on={chartsExcess} set={setChartsExcess}/>
                </CfgGroup>}
              </>}
            </div>
            {/* DEV (dev mode only, toggle with Shift+H) */}
            {devMode && <div className="pb-group" role="group" aria-label="Dev" style={{flexWrap:"wrap"}}>
              <span className="pb-sep" aria-hidden="true"/>
              <button type="button" className="pb-btn" aria-pressed={!!inspectorOpen} onClick={()=>{ setInspectorOpen(v=>!v); if(!inspectorPinned) setInspectorPinnedTime(curTime); }}>Data</button>
              <button type="button" className="pb-btn" onClick={()=>setRawMode(v=>!v)} title={rawMode?"Switch to smoothed data":"Switch to raw unfiltered data"} style={rawMode?{background:"#351a1c",borderColor:"#a34a50",color:"#ffb3b3"}:undefined}>{rawMode?"Raw":"Smooth"}</button>
              <button type="button" className="pb-btn" aria-pressed={!!patchEditorOpen} onClick={()=>setPatchEditorOpen(v=>!v)} title="Edit manual data patches (audit marks and smooth windows)">Patches{(patches.audit_invalidations.length+patches.smooth_windows.length)>0?" ("+(patches.audit_invalidations.length+patches.smooth_windows.length)+")":""}</button>
              {view==="dashboard" && <button type="button" className="pb-btn" aria-pressed={!!dashRawDelta} onClick={()=>setDashRawDelta(v=>!v)} title="Replace last chart slot with Raw-minus-Smooth delta for both channels (last 1h)">Delta</button>}
              <div className="pb-seg" role="group" aria-label="Window size">
                <button type="button" aria-pressed={scale===1} onClick={()=>{ setScale(1); window.resizeTo(1280,720+(window.outerHeight-window.innerHeight)); }} title="Resize to 1280x720 viewport">720p</button>
                <button type="button" aria-pressed={scale===1.5} onClick={()=>{ setScale(1.5); window.resizeTo(1920,1080+(window.outerHeight-window.innerHeight)); }} title="Render Flare at 1920x1080">1080p</button>
              </div>
            </div>}
          </div>
        </div>
        </>}
        {false && <div style={{display:"flex",alignItems:"center",gap:5,padding:"3px 8px",borderTop:"1px solid #1a1d28",flexWrap:"nowrap",overflow:"hidden"}}>
          <select value={musicLib} onChange={e=>{const l=e.target.value;setMusicLib(l);setMusicPlaylist(musicGetPl(l,musicShuffle));}} style={{background:"#1a1d28",color:"#ccc",border:"1px solid #2a2d38",borderRadius:4,padding:"2px 4px",fontSize:11,fontFamily:"inherit",cursor:"pointer",flexShrink:0}}>
            {[{id:'monstercat',label:'Monstercat'},{id:'congratulations',label:'Congratulations'},{id:'lasagna',label:'Lasagna'},{id:'adaptive',label:'Adaptive'},{id:'custom',label:'Custom'}].map(l=><option key={l.id} value={l.id}>{l.label}</option>)}
            {Object.keys(musicPlaylists).map(n=><option key={'pl:'+n} value={'pl:'+n}>{'PL: '+n}</option>)}
          </select>
          <button onClick={()=>musicDoPlay(musicPlaylist,(musicIdx-1+musicPlaylist.length)%musicPlaylist.length,musicLib)} style={{background:"transparent",color:"#666",border:"1px solid #333",borderRadius:4,padding:"2px 6px",fontSize:11,cursor:"pointer",flexShrink:0,fontFamily:"inherit"}}>Prev</button>
          <button onClick={()=>{if(!audioRef.current)return;if(musicPlaying){audioRef.current.pause();setMusicPlaying(false);}else if(audioRef.current.src){audioRef.current.play().then(()=>setMusicPlaying(true)).catch(()=>{});}else if(musicPlaylist.length){musicDoPlay(musicPlaylist,musicIdx,musicLib);}}} style={{background:"transparent",color:"#ccc",border:"1px solid #444",borderRadius:4,padding:"2px 8px",fontSize:11,cursor:"pointer",flexShrink:0,fontFamily:"inherit"}}>{musicPlaying?'Pause':'Play'}</button>
          <button onClick={()=>musicDoPlay(musicPlaylist,(musicIdx+1)%musicPlaylist.length,musicLib)} style={{background:"transparent",color:"#666",border:"1px solid #333",borderRadius:4,padding:"2px 6px",fontSize:11,cursor:"pointer",flexShrink:0,fontFamily:"inherit"}}>Next</button>
          <span style={{flex:1,fontSize:11,color:"#aaa",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",minWidth:0}}>{musicFileOf(musicPlaylist[musicIdx]||'\u2014').replace(/\.[^.]+$/,'')}</span>
          <span style={{fontSize:10,color:"#555",fontVariantNumeric:"tabular-nums",whiteSpace:"nowrap",flexShrink:0}}>{fmtMusicTime(musicTime)}/{fmtMusicTime(musicDuration)}</span>
          <input type="range" min={0} max={musicDuration||1} step={0.5} value={musicTime} onChange={e=>{if(audioRef.current)audioRef.current.currentTime=+e.target.value;setMusicTime(+e.target.value);}} style={{flex:1,minWidth:120,accentColor:"#6b7280",cursor:"pointer"}}/>
          <button onClick={()=>{const sh=!musicShuffle;setMusicShuffle(sh);setMusicPlaylist(musicGetPl(musicLib,sh));}} style={{background:musicShuffle?"#2a2d38":"transparent",color:musicShuffle?"#ccc":"#666",border:"1px solid "+(musicShuffle?"#3b3f4f":"#333"),borderRadius:4,padding:"2px 5px",fontSize:11,cursor:"pointer",fontFamily:"inherit",flexShrink:0}}>Shuf</button>
          <button onClick={()=>setMusicLoop(v=>!v)} title="Repeat current track" style={{background:musicLoop?"#2a2d38":"transparent",color:musicLoop?"#ccc":"#666",border:"1px solid "+(musicLoop?"#3b3f4f":"#333"),borderRadius:4,padding:"2px 5px",fontSize:11,cursor:"pointer",fontFamily:"inherit",flexShrink:0}}>Loop</button>
          <button onClick={()=>setMusicAutoplay(v=>!v)} style={{background:musicAutoplay?"#2a2d38":"transparent",color:musicAutoplay?"#ccc":"#666",border:"1px solid "+(musicAutoplay?"#3b3f4f":"#333"),borderRadius:4,padding:"2px 5px",fontSize:11,cursor:"pointer",fontFamily:"inherit",flexShrink:0}}>Auto</button>
          <button onClick={()=>setPlEditorOpen(v=>!v)} title="Playlist editor" style={{background:plEditorOpen?"#2a2d38":"transparent",color:plEditorOpen?"#ccc":"#666",border:"1px solid "+(plEditorOpen?"#3b3f4f":"#333"),borderRadius:4,padding:"2px 5px",fontSize:11,cursor:"pointer",fontFamily:"inherit",flexShrink:0}}>PL</button>
          <button onClick={()=>setMusicArrowSeek(v=>!v)} title="Arrow keys seek music" style={{background:musicArrowSeek?"#2a2d38":"transparent",color:musicArrowSeek?"#ccc":"#666",border:"1px solid "+(musicArrowSeek?"#3b3f4f":"#333"),borderRadius:4,padding:"2px 5px",fontSize:11,cursor:"pointer",fontFamily:"inherit",flexShrink:0}}>⟵⟶</button>
        </div>}
        {false && (() => {
          const plBtn = {background:"transparent",color:"#888",border:"1px solid #333",borderRadius:3,padding:"0px 5px",fontSize:10,cursor:"pointer",fontFamily:"inherit",flexShrink:0,lineHeight:"16px"};
          const entries = musicPlaylists[plSelected] || [];
          const browseSongs = (musicLibrary && musicLibrary[plBrowseLib]) || [];
          const plCreate = () => { const n = plNewName.trim(); if (!n || musicPlaylists[n]) return; setMusicPlaylists(p=>({ ...p, [n]: [] })); setPlSelected(n); setPlNewName(''); };
          const plDelete = () => {
            if (!plSelected) return;
            setMusicPlaylists(p=>{ const q={...p}; delete q[plSelected]; return q; });
            if (musicLib === 'pl:'+plSelected) { setMusicLib('monstercat'); setMusicPlaylist(musicGetPl('monstercat', musicShuffle)); }
            setPlSelected('');
          };
          const plAdd = (song) => { if (!plSelected) return; setMusicPlaylists(p=>({ ...p, [plSelected]: [...(p[plSelected]||[]), plBrowseLib+'::'+song] })); };
          const plRemove = (i) => setMusicPlaylists(p=>{ const a=[...(p[plSelected]||[])]; a.splice(i,1); return { ...p, [plSelected]: a }; });
          const plMove = (i,dir) => setMusicPlaylists(p=>{ const a=[...(p[plSelected]||[])]; const j=i+dir; if (j<0||j>=a.length) return p; [a[i],a[j]]=[a[j],a[i]]; return { ...p, [plSelected]: a }; });
          return (
          <div style={{borderTop:"1px solid #1a1d28",padding:"4px 8px",fontSize:11,color:"#aaa"}}>
            <div style={{display:"flex",alignItems:"center",gap:5,marginBottom:4}}>
              <span style={{color:"#666",fontSize:10}}>Playlist:</span>
              <select value={plSelected} onChange={e=>setPlSelected(e.target.value)} style={{background:"#1a1d28",color:"#ccc",border:"1px solid #2a2d38",borderRadius:4,padding:"1px 4px",fontSize:11,fontFamily:"inherit",cursor:"pointer"}}>
                <option value="">-- select --</option>
                {Object.keys(musicPlaylists).map(n=><option key={n} value={n}>{n}</option>)}
              </select>
              <button onClick={plDelete} disabled={!plSelected} style={{...plBtn,color:plSelected?"#f87171":"#444"}}>Delete</button>
              <input value={plNewName} onChange={e=>setPlNewName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')plCreate();}} placeholder="new playlist name" style={{background:"#1a1d28",color:"#ccc",border:"1px solid #2a2d38",borderRadius:4,padding:"1px 5px",fontSize:11,fontFamily:"inherit",outline:"none",width:140}}/>
              <button onClick={plCreate} style={plBtn}>Create</button>
              {plSelected && <span style={{color:"#555",fontSize:10}}>{entries.length} tracks</span>}
            </div>
            <div style={{display:"flex",gap:10,maxHeight:170}}>
              <div style={{flex:1,minWidth:0,display:"flex",flexDirection:"column"}}>
                <div style={{display:"flex",alignItems:"center",gap:5,marginBottom:2}}>
                  <span style={{color:"#666",fontSize:10}}>Browse:</span>
                  <select value={plBrowseLib} onChange={e=>setPlBrowseLib(e.target.value)} style={{background:"#1a1d28",color:"#ccc",border:"1px solid #2a2d38",borderRadius:4,padding:"1px 4px",fontSize:10,fontFamily:"inherit",cursor:"pointer"}}>
                    {Object.keys(MUSIC_FOLDERS).map(k=><option key={k} value={k}>{MUSIC_FOLDERS[k]}</option>)}
                  </select>
                </div>
                <div style={{overflowY:"auto",border:"1px solid #1a1d28",borderRadius:4}}>
                  {browseSongs.map(s=>(
                    <div key={s} style={{display:"flex",alignItems:"center",gap:4,padding:"1px 4px"}}>
                      <button onClick={()=>plAdd(s)} disabled={!plSelected} title={plSelected?"Add to "+plSelected:"Select a playlist first"} style={{...plBtn,color:plSelected?"#4ade80":"#444"}}>+</button>
                      <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",minWidth:0}}>{s.replace(/\.[^.]+$/,'')}</span>
                    </div>
                  ))}
                  {!browseSongs.length && <div style={{padding:"2px 6px",color:"#555"}}>no files</div>}
                </div>
              </div>
              <div style={{flex:1,minWidth:0,display:"flex",flexDirection:"column"}}>
                <div style={{color:"#666",fontSize:10,marginBottom:2}}>{plSelected?("Tracks in \""+plSelected+"\""):"select or create a playlist"}</div>
                <div style={{overflowY:"auto",border:"1px solid #1a1d28",borderRadius:4}}>
                  {entries.map((s,i)=>(
                    <div key={i} style={{display:"flex",alignItems:"center",gap:4,padding:"1px 4px"}}>
                      <button onClick={()=>plMove(i,-1)} style={plBtn}>^</button>
                      <button onClick={()=>plMove(i,1)} style={plBtn}>v</button>
                      <button onClick={()=>plRemove(i)} style={{...plBtn,color:"#f87171"}}>x</button>
                      <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",minWidth:0}}>{musicFileOf(s).replace(/\.[^.]+$/,'')}</span>
                      <span style={{color:"#555",fontSize:9,flexShrink:0,marginLeft:"auto"}}>{(s.indexOf('::')>=0?s.slice(0,s.indexOf('::')):musicLib)}</span>
                    </div>
                  ))}
                  {plSelected && !entries.length && <div style={{padding:"2px 6px",color:"#555"}}>empty - add tracks from the left</div>}
                </div>
              </div>
            </div>
          </div>
          );
        })()}
        {!menuOpen && <button type="button" className="pb-toggle" aria-label="Expand playback bar" aria-expanded="false" title="Expand playback bar" onClick={()=>setMenuOpen(true)}>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 4l4 4 4-4"/></svg>
        </button>}
      </div>}

      {/* LAYOUT: SocialBlade entry point - see LAYOUTS.md */}
      {view === "socialblade" && <>
      {/* LAYOUT: SocialBlade v1 entry point - see LAYOUTS.md */}
      {!showSBv2 && <>
      {/* - SocialBlade Layout (1280x720 fixed) - */}
      <div ref={containerRef} style={{ width:1280, height:720, background:sbDark?"#000":"#e6e9ec", position:"relative", overflow:"hidden", fontFamily:"Roboto, Arial, sans-serif", color:sbDark?"#fff":"#000", margin:"0 auto", zoom:scale, border:"none" }}>


        {/* Channel cards. Each PDP/TS card is a single self-contained unit
            (watermark + icon + name + counter + subtitle) rendered by
            sbChannelCard() above. Offsets and sizes for the two main
            channels are passed verbatim from the hand-tuned
            absolute-positioned layout. The TS card uses scale=1.035,
            including the watermark. */}
        {sbChannelCard({
          key: "pdp",
          left: _pdpCardLeft, top: _pdpCardTop, width: 544, height: 246, scale: _pdpCardScale,
          solidBackground: true,
          bgWatermark: {x: 18, y: -119, w: 511, h: 357},
          iconSrc: pdpIcon,
          iconPos: {x: 144, y: 12},
          namePos: {x: 216, y: 27},
          nameText: "PewDiePie",
          nameIcon: ytIcon,
          counterPos: {x: -3, y: 103},
          counterValue: displayPt,
          subtitlePos: {x: 53, y: 215},
        })}
        {sbChannelCard({
          key: "ts",
          left: _tsCardLeft, top: _tsCardTop, width: 561, height: 244, scale: _tsCardScale,
          solidBackground: true,
          bgWatermark: {x: 18, y: -117, w: 527, h: 350},
          iconSrc: tsIcon,
          iconPos: {x: 161, y: 0},
          namePos: {x: 232, y: 13},
          nameText: "T-Series",
          nameIcon: React.cloneElement(ytIcon, {style:{...ytIcon.props.style, width:22.8, height:19.7, left:1}}),
          counterPos: {x: -13, y: 90},
          counterValue: displayTt,
          subtitlePos: {x: 51, y: 202},
        })}

        {/* = PDP Sub Chart = */}
        <div style={{ position:"absolute", left:0, top:252, width:541, height:231, overflow:"hidden", background:`linear-gradient(to bottom, ${SB_CHART_BG} calc(100% - 80px), ${SB_AXIS_BG} calc(100% - 80px))` }}>
          <ResponsiveContainer width="100%" height="100%">
            <SbHighchart data={pdp1hData} yKey="pt" color={salmon} lineWidth={3} margin={[5,10,50,10]}
              xMin={sXPdp1h[0]} xMax={sXPdp1h[1]} yMin={sDomPdp1h[0]-(sDomPdp1h[1]-sDomPdp1h[0])*0.22} yMax={sDomPdp1h[1]}
              xLabels={{fontSize:12, color:sbDark?"#999":"#555", line:sbDark?"#555":"#aaa", tick:sbDark?"#666":"#aaa", tickLength:6}}/>
          </ResponsiveContainer>
        </div>

        {/* = TS Sub Chart = */}
        <div style={{ position:"absolute", left:_sbColR, top:252, width:561, height:231, overflow:"hidden", background:`linear-gradient(to bottom, ${SB_CHART_BG} calc(100% - 80px), ${SB_AXIS_BG} calc(100% - 80px))` }}>
          <ResponsiveContainer width="100%" height="100%">
            <SbHighchart data={ts1hData} yKey="tt" color={salmon} lineWidth={3} margin={[5,10,50,10]}
              xMin={sXTs1h[0]} xMax={sXTs1h[1]} yMin={sDomTs1h[0]-(sDomTs1h[1]-sDomTs1h[0])*0.22} yMax={sDomTs1h[1]}
              xLabels={{fontSize:12, color:sbDark?"#999":"#555", line:sbDark?"#555":"#aaa", tick:sbDark?"#666":"#aaa", tickLength:6}}/>
          </ResponsiveContainer>
        </div>

        {/* Center column backdrop - bounds computed from card edges so it doesn't clip into PDP/TS */}
        {(()=>{ const cl=_sbColL, cw=_sbColR-cl; return (<>
          <div style={{ position:"absolute", left:cl, top:0, width:cw, height:480, background:SB_CENTER_BG, pointerEvents:"none" }}/>
          {!sbDark && <div style={{ position:"absolute", left:cl, top:381, width:cw, height:78, background:SB_CARD_BG, pointerEvents:"none" }}/>}
          {/* Race to 100M / Battle For #1 Most Subscribed - rendered after backdrop so it's on top */}
          {(()=>{const isBattle=curTime<Date.UTC(2019,2,21,10,0,0);return(<div style={{position:"absolute",left:cl+(cw-75)/2,top:15,width:75,height:133,display:"flex",alignItems:"center",justifyContent:"center",textAlign:"center",fontFamily:"Arial, sans-serif",fontSize:isBattle?22:31,color:"#fff",lineHeight:1.15}}>{isBattle?<>Battle<br/>For<br/>#1<br/>Most<br/>Subscribed</>:<>Race<br/>to<br/>100M<br/>Subs</>}</div>);})()}
        </>); })()}

        {/* = Upper Sub Gap = */}
        <div style={{ position:"absolute", left:546, top:155, width:172, height:106 }}>
          <ResponsiveContainer width="100%" height={90}>
            <SbHighchart data={gap1dData} color="#daeeff" lineWidth={1.3} margin={[2,2,2,2]}
              xMin={tMinGap1d} xMax={gapTime} yMin={sDomGap1d[0]} yMax={sDomGap1d[1]}/>
          </ResponsiveContainer>
          <div style={{ textAlign:"center", fontFamily:"Arial, sans-serif", fontSize:12, color:"#fff", marginTop:-5, position:"relative", left:3 }}>1 Day Sub Gap</div>
        </div>

        {/* = Lower Sub Gap = */}
        <div style={{ position:"absolute", left:546, top:262, width:172, height:106 }}>
          <ResponsiveContainer width="100%" height={90}>
            <SbHighchart data={gap1hData} color="#daeeff" lineWidth={1.3} margin={[2,2,2,2]}
              xMin={tMinGap1h} xMax={gapTime} yMin={sDomGap1h[0]} yMax={sDomGap1h[1]}/>
          </ResponsiveContainer>
          <div style={{ textAlign:"center", fontFamily:"Arial, sans-serif", fontSize:13, color:"#fff", marginTop:-2, position:"relative", left:6 }}>1hr Sub Gap</div>
        </div>

        {/* SB Sub Count - same component as the main cards, downscaled to 0.375.
            Downscale factor derived from the SB block's pre-unification
            dimensions: 19/50 icon, 12/32 name, 36/95 counter all sit at
            ~0.375. Wrapper dimensions in unscaled coords are 130/0.375 ~= 347
            and 60/0.375 = 160 so visualSize = unscaledSize * 0.375 matches
            the previous 130x60 footprint. Offsets are likewise in unscaled
            coords. No bgWatermark and no subtitle (subtitlePos omitted).
            ytIcon at scale 0.375 renders ~8x7, matching ytIconSmall. */}
        {sbChannelCard({
          key: "sb",
          left: 580, top: 379, width: 451, height: 208, scale: 0.375, contentScale: 1,
          iconSrc: sbIcon,
          iconPos: {x: 2.67, y: 8},
          namePos: {x: 64, y: 21.33},
          nameText: "Social Blade",
          nameIcon: ytIcon,
          counterPos: {x: -84, y: 98.67},
          counterValue: displaySB,
          bgWatermark: {x: 80, y: -53, w: 386, h: 266},
          bgWatermarkBelow: true,
          bgExtendLeft: 580 - _sbColL,
          bgClipW: _sbColR - 580,
        })}
        {/* Started videos: only the latest plays (a newer one replaces an older one at its ts).
            Videos still before their ts are preloading hidden, alongside whatever is playing. */}
        {(() => { if (SB_LIVE_VIDEO_TEST && realDataReady && !_vTestRef.current) _vTestRef.current = { id: SB_LIVE_VIDEO_TEST, ts: curTime + 15000, capMs: 3 * 3600000 }; })()}
        {(liveUrl || devMode || SB_LIVE_VIDEO_TEST) && (SB_LIVE_VIDEO_TEST ? (_vTestRef.current ? [_vTestRef.current] : []) : SB_LIVE_VIDEOS).filter((v, i, a) => curTime >= v.ts - SB_LIVE_VIDEO_PRELOAD_MS && curTime < v.ts + v.capMs
            && !a.some(w => w.ts > v.ts && w.ts <= curTime && curTime < w.ts + w.capMs)).map(v =>
          <SbLiveVideo key={v.id} video={v} debug={devMode || SB_LIVE_VIDEO_DEBUG || !!SB_LIVE_VIDEO_TEST} t={curTime} left={_sbColL} top={377} width={_sbColR - _sbColL} height={80}/>)}
        {/* Debug: why a video is or isn't in the box - the app's own clock, Live flag and nearest video. */}
        {(devMode || SB_LIVE_VIDEO_DEBUG || SB_LIVE_VIDEO_TEST) && (() => {
          const et = (ms) => new Date(ms).toLocaleString('en-US', { timeZone:'America/New_York', month:'short', day:'numeric', year:'numeric', hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false });
          const cur = SB_LIVE_VIDEOS.find(v => curTime >= v.ts - SB_LIVE_VIDEO_PRELOAD_MS && curTime < v.ts + v.capMs);
          const next = SB_LIVE_VIDEOS.find(v => v.ts - SB_LIVE_VIDEO_PRELOAD_MS > curTime);
          const slot = cur ? `in slot ${cur.id} (${Math.round((curTime - cur.ts) / 1000)}s)` : next ? `next ${next.id} at ${et(next.ts)}` : 'no more videos';
          return <div style={{ position:"absolute", left:_sbColL, top:377 + 80 + 12, font:"bold 9px monospace", color:"#0f0", background:"rgba(0,0,0,.8)", padding:"0 3px", zIndex:11, whiteSpace:"nowrap", pointerEvents:"none" }}>
            app time {et(curTime)} ET · live {liveUrl ? 'on' : 'OFF'} · dev {devMode ? 'on' : 'off'} · {slot}
          </div>;
        })()}

        {/* = Sub Gap Text = */}
        <div style={{ position:"absolute", left:812, top:456, fontFamily:"Times New Roman, serif", color:"#fff", zIndex:11, whiteSpace:"nowrap", overflow:"visible" }}>
          <span ref={gapLabelRef} style={{ background:SB_BOTTOM_BG, color:sbDark?"#fff":"#000", lineHeight:1, fontSize:36, display:"inline-block", transformOrigin:"left center", transform:`scaleX(${gapLabelScale})` }}>{gapLabel}</span>
        </div>

        {/* = Pass stats, Lowest and Today: one block growing upward from above the T-Series chart's axis = */}
        <div style={{ position:"absolute", right:18, bottom:287, fontFamily:"Arial, sans-serif", fontSize:13.5, lineHeight:"17px", color:"#e00000", textAlign:"right", whiteSpace:"nowrap", zIndex:11, pointerEvents:"none" }}>
          {[...sbPassStatsLines, ...lowestGapLines].map(l => <div key={l.split(":")[0]}>{l}</div>)}
        </div>

        {/* = Historical Gap Chart = */}
        <div style={{ position:"absolute", left:698, top:501, width:572, height:241, overflow:"hidden", zIndex:10 }}>
          <ResponsiveContainer width="100%" height="100%">
            <SbHighchart data={histGapData} color={gapBlue} lineWidth={2} margin={[5,15,50,120]}
              xMin={tMinHist} xMax={gapTime} yNice ySoft={_domExtraCP?.g ?? null}
              hcPlotW={507}
              xLabels={{fontSize:11, color:sbDark?lightGray:"#777", tick:sbDark?"#D0D0D0":"#ddd", tickLength:7, tickPixelInterval:100}}
              yLabels={{fontSize:11, color:sbDark?lightGray:"#777", grid:sbDark?"#D0D0D0":"#ddd", tickPixelInterval:58}}/>
          </ResponsiveContainer>
        </div>

        {/* Bottom half background: tables + historical gap chart */}
        <div style={{ position:"absolute", left:0, top:456, width:1280, height:264, background:SB_BOTTOM_BG, pointerEvents:"none" }}/>

        {/* = Subs/Min Table (with milestone prediction rows) = */}
        <div style={{ position:"absolute", left:0, top:456, width:747, height:131, zIndex:10 }}>
          <table style={{ borderCollapse:"collapse", fontFamily:"Times New Roman, serif", fontSize:15, color:sbDark?"#fff":"#000", tableLayout:"auto" }}>
            <thead><tr>
              {["Avg Subs/Min","1 min avg","5 min avg","1 hr avg","12 hr avg","1 day avg","2 day avg","3 day avg","5 day avg","7 day avg","14 day avg","30 day avg"].map((h,i)=>
                <th key={i} style={{...cellStyle(undefined,37,"center",sbDark),fontWeight:"bold",whiteSpace:"normal",lineHeight:1.2,verticalAlign:"middle",fontSize:15}}>{h}</th>
              )}
            </tr></thead>
            <tbody>
              {(() => { const lbs=[1/60,5/60,1,12,24,48,72,120,168,336,720]; return (<>
              <tr>{["PewDiePie",...subsPerMinTable.pdp.map((v,i)=>fmtSpm(v,lbs[i]))].map((v,i)=><td key={i} style={cellStyle(undefined,21,"left",sbDark)}>{v}</td>)}</tr>
              <tr>{["T-Series",...subsPerMinTable.ts.map((v,i)=>fmtSpm(v,lbs[i]))].map((v,i)=><td key={i} style={cellStyle(undefined,21,"left",sbDark)}>{v}</td>)}</tr>
              </>); })()}
              {sbOvertakeActive ? (() => {
                const fmtOT = (ri) => {
                  const otGap = tableDisplayPt != null && tableDisplayTt != null ? tableDisplayPt - tableDisplayTt : currentGap;
                  if (otGap != null && otGap <= 0) return "Passed";
                  const inMs = overtakeInMs(otGap, subsPerMinTable.pdp[ri], subsPerMinTable.ts[ri]);
                  if (inMs == null) return "";
                  const otMs = tableTime + inMs;
                  const off = _getDisplayOffset(otMs);
                  const d = new Date(otMs + off * 3600000);
                  const mon = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()];
                  const h = d.getUTCHours(), h12 = h % 12 || 12, ap = h < 12 ? 'am' : 'pm';
                  return `${mon} ${String(d.getUTCDate()).padStart(2,'0')} ${h12}${ap}`;
                };
                // Subs both channels have at the predicted crossover ("87.1 M", "90 M"); blank if none predicted.
                const fmtXSubs = (ri) => {
                  const pt = tableDisplayPt, otGap = pt != null && tableDisplayTt != null ? pt - tableDisplayTt : null;
                  const inMs = overtakeInMs(otGap, subsPerMinTable.pdp[ri], subsPerMinTable.ts[ri]);
                  if (inMs == null) return "";
                  const m = Math.round((pt + Math.round(subsPerMinTable.pdp[ri]) * (inMs / 60000)) / 1e5) / 10;
                  return (Number.isInteger(m) ? m.toFixed(0) : m.toFixed(1)) + " M";
                };
                const wrapCell = (cs) => ({ ...cs, whiteSpace:"normal", lineHeight:"1.3", verticalAlign:"middle" });
                return (<>
                  <tr>
                    <td colSpan={5} style={wrapCell({...cellStyle(undefined,42,"left",sbDark), fontWeight:"bold", fontSize:15})}>T-Series Passes PewDiePie Estimate (Time Zone {dispTz})</td>
                    {[4,5,6,7,8,9,10].map(ri => (
                      <td key={ri} style={wrapCell({...cellStyle(undefined,42,"left",sbDark), fontWeight:"bold", fontSize:15})}>{fmtOT(ri)}</td>
                    ))}
                  </tr>
                  <tr>
                    <td colSpan={5} style={{...cellStyle(undefined,21,"left",sbDark), fontWeight:"bold", fontSize:15, whiteSpace:"normal"}}>Est Subs at Crossover</td>
                    {[4,5,6,7,8,9,10].map(ri => (
                      <td key={ri} style={{...cellStyle(undefined,21,"left",sbDark), fontSize:15, whiteSpace:"normal"}}>{fmtXSubs(ri)}</td>
                    ))}
                  </tr>
                </>);
              })() : (
              <tr>
                <td colSpan={6} style={{...cellStyle(undefined,21,"left",sbDark),fontSize:15}}>{roundMsText("PewDiePie", tableDisplayPt, predRatePdp)}</td>
                <td colSpan={6} style={{...cellStyle(undefined,21,"left",sbDark),fontSize:15}}>{roundMsText("T-Series", tableDisplayTt, predRateTs)}</td>
              </tr>
              )}
              <tr>
                <td colSpan={6} style={{...cellStyle(undefined,21,"left",sbDark),fontSize:15}}>PewDiePie to {pdpNextMs!=null?(pdpNextMs/1e6).toFixed(0)+"M":"\u2014"} by: {fmtEta(pdpMsEta)}</td>
                <td colSpan={6} style={{...cellStyle(undefined,21,"left",sbDark),fontSize:15}}>T-Series to {tsNextMs!=null?(tsNextMs/1e6).toFixed(0)+"M":"\u2014"} by: {fmtEta(tsMsEta)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* = Audit Table = */}
        <div style={{ position:"absolute", left:sbOvertakeActive?523:479, top:sbOvertakeActive?620:593, width:232, height:58, zIndex:10, transform:sbOvertakeActive?"scale(0.66)":"none", transformOrigin:"top left" }}>
          <table style={{ borderCollapse:"collapse", fontFamily:"Times New Roman, serif", fontSize:13, color:sbDark?"#fff":"#000", lineHeight:"17px" }}>
            <thead><tr>
              <th style={{...auditCellStyle("center",sbDark),fontWeight:"bold"}}>Name</th>
              <th style={{...auditCellStyle("center",sbDark),fontWeight:"bold"}}>Audit Time ({dispTz === "ET" ? "USA ET" : dispTz})</th>
              <th style={{...auditCellStyle("center",sbDark),fontWeight:"bold"}}>Change</th>
            </tr></thead>
            <tbody>
              <tr><td style={auditCellStyle("left",sbDark)}>PewDiePie</td><td style={auditCellStyle("left",sbDark)}>{auditDisplay.pdp?.time||""}</td><td style={auditCellStyle("left",sbDark)}>{fmtAuditChange(auditDisplay.pdp?.change)}</td></tr>
              <tr><td style={auditCellStyle("left",sbDark)}>T-Series</td><td style={auditCellStyle("left",sbDark)}>{auditDisplay.ts?.time||""}</td><td style={auditCellStyle("left",sbDark)}>{fmtAuditChange(auditDisplay.ts?.change)}</td></tr>
            </tbody>
          </table>
        </div>

        {/* = Time Zones = */}
        {(() => {
          const zones = [
            { title: "Social Blade HQ", flagCode: "us", city: "Raleigh",   getOffset: _getEasternOffset },
            { title: "PewDiePie HQ",    flagCode: "gb", city: "Brighton",  getOffset: _getUKOffset },
            { title: "T-Series HQ",     flagCode: "in", city: "New Delhi", getOffset: () => 5.5 },
          ];
          const containerLeft = 0, containerTop = sbOvertakeActive ? 626 : 610, containerWidth = 475;
          const frameWidth = 150, frameHeight = 80;
          const gap = (containerWidth - frameWidth * zones.length) / (zones.length - 1);
          return (
            <div style={{ position:"absolute", left:containerLeft, top:containerTop, width:containerWidth, height:frameHeight, zIndex:10 }}>
              {zones.map((z, i) => (
                <div key={z.title}
                  style={{
                    position:"absolute",
                    left: i * (frameWidth + gap),
                    top: 0,
                    width: frameWidth,
                    height: frameHeight,
                    display:"flex",
                    flexDirection:"column",
                    justifyContent:"space-between",
                    alignItems:"flex-start",
                    padding:"6px 8px 8px",
                    boxSizing:"border-box",
                    whiteSpace:"nowrap",
                  }}>
                  <div style={{ fontFamily:"Arial, sans-serif", fontSize:14, fontStyle:"italic", color:sbDark?medGray:"#555", lineHeight:1 }}>
                    {z.title}
                  </div>
                  <div style={{ fontFamily:"Arial, sans-serif", fontSize:16, fontWeight:700, color:sbDark?medGray:"#555", lineHeight:1, display:"flex", alignItems:"center", gap:6 }}>
                    <img src={`https://c.tadst.com/gfx/n/fl/32/${z.flagCode}.png`} style={{ height:16, display:"inline-block", boxShadow:"0 0 1px rgba(0,0,0,0.4)" }}/>
                    <span>{z.city}</span>
                  </div>
                  <div style={{ fontFamily:"Arial, sans-serif", fontSize:14, color:sbDark?medGray:"#555", lineHeight:1 }}>
                    {fmtSBTime(clockTime, z.getOffset(clockTime))}
                  </div>
                </div>
              ))}
            </div>
          );
        })()}

        {/* = News Feed = */}
        {sbNewsFeed && <FlareNewsTicker clockTime={clockTime} textColor={sbDark?"#1aff8c":"#00893f"} robotoFont="" mult={mult} playing={playing} nudge={tickerNudge} sb={SB_TICKER}/>}

        {/* SB Header Logo */}
        <img src={sbLogo} style={{ position:"absolute", left:480, top:658, width:240, height:62.2 }} alt=""/>

      </div>
      </>}

      {/* ----- SocialBlade V2 Layout (active after May 20 19:30 EDT) ----- */}
      {/* LAYOUT: SocialBlade v2 entry point - see LAYOUTS.md */}
      {showSBv2 && (() => {
        // SB V2 is dark-only: the Light/Dark toggle does nothing in this layout.
        const sbDark = true;
        // V2 CONFIG - all layout constants here; nothing hardcoded below
        const V2 = {
          badgeW: 195, badgeH: 45, badgeRadius: 5, badgeColor: "#d3602d",
          pfpDiam: 40,       // circle diameter = 40px
          pfpOffX: 30,       // PFP center X offset from badge left edge
          subFontSize: 88,   // 66pt converted to CSS px
          subFontW: 700,     // match old sbChannelCard weight
          subOffY: 4,        // px gap: badge bottom to sub counter top
          subAreaH: 80,      // approx rendered height of sub counter
          chartOffX: 244, chartOffY: -12,  // mini chart TL relative to badge TL
          chartW: 188, chartH: 60,
          sepX: 942,
          orange: "#c24928",
          gray: "#373737",
          blocks: DATA_100M ? [
            { label:"T-SERIES",  labelPx:20, badgeLeft:53, badgeTop:41,  pfpSrc:tsIcon,    value:displayTt,    data1h:ts1hData,   dataKey:"tt", domY:sDomTs1h,    xDom:sXTs1h },
            { label:"MUSIC",     labelPx:20, badgeLeft:53, badgeTop:262, pfpSrc:musicIcon, value:displayMusic, data1h:music1hData, dataKey:"mt", domY:sDomMusic1h, xDom:sXMusic1h },
            { label:"PEWDIEPIE", labelPx:19, badgeLeft:53, badgeTop:490, pfpSrc:pdpIcon,   value:displayPt,    data1h:pdp1hData,  dataKey:"pt", domY:sDomPdp1h,   xDom:sXPdp1h },
          ] : showTsOverMode ? [
            { label:"MUSIC",     labelPx:20, badgeLeft:53, badgeTop:41, pfpSrc:musicIcon, value:displayMusic, data1h:music1hData, dataKey:"mt", domY:sDomMusic1h, xDom:sXMusic1h },
            { label:"T-SERIES",  labelPx:20, badgeLeft:53, badgeTop:262, pfpSrc:tsIcon,    value:displayTt,    data1h:ts1hData,   dataKey:"tt", domY:sDomTs1h,    xDom:sXTs1h },
            { label:"PEWDIEPIE", labelPx:19, badgeLeft:53, badgeTop:490, pfpSrc:pdpIcon,   value:displayPt,    data1h:pdp1hData,  dataKey:"pt", domY:sDomPdp1h,   xDom:sXPdp1h },
          ] : [
            { label:"MUSIC",     labelPx:20, badgeLeft:53, badgeTop:41,  pfpSrc:musicIcon, value:displayMusic, data1h:music1hData, dataKey:"mt", domY:sDomMusic1h, xDom:sXMusic1h },
            { label:"PEWDIEPIE", labelPx:19, badgeLeft:53, badgeTop:262, pfpSrc:pdpIcon,   value:displayPt,    data1h:pdp1hData,  dataKey:"pt", domY:sDomPdp1h,   xDom:sXPdp1h },
            { label:"T-SERIES",  labelPx:20, badgeLeft:53, badgeTop:490, pfpSrc:tsIcon,    value:displayTt,    data1h:ts1hData,   dataKey:"tt", domY:sDomTs1h,    xDom:sXTs1h },
          ],
          tblLeft: 943, tblTop: 185,
          tblHdrH: 38, tblRowH: 24,
          tblRows: ["1 min avg","5 min avg","1 hr avg","12 hr avg","1 day avg","2 day avg","3 day avg","5 day avg","7 day avg","14 day avg","30 day avg"],
        };
        // One half of the middle column (x 547 - 942): 1hr and 1 Day sparklines, gap title, history chart.
        // Everything ends on the same right edge (922) and stays inside [top, top + height].
        const gapPanel = ({ top, height, data1h, dom1h, data1d, dom1d, histData, ySoft, title }) => {
          const spark = (left, label, data, xMin, dom) => (<>
            <div style={{ position:"absolute", left, top:top+14, width:175, textAlign:"center", fontWeight:400, fontSize:15, lineHeight:"18px", color:"#fff" }}>{label}</div>
            <div style={{ position:"absolute", left, top:top+37, width:175, height:66 }}>
              <SbHighchart width={175} height={66} data={data} color="#daeeff" lineWidth={1.3} margin={[1,1,1,1]}
                xMin={xMin} xMax={gapTime} yMin={dom[0]} yMax={dom[1]}/>
            </div>
          </>);
          return (<>
            {spark(555, "1hr Sub Gap", data1h, tMinGap1h, dom1h)}
            {spark(747, "1 Day Sub Gap", data1d, tMinGap1d, dom1d)}
            <div style={{ position:"absolute", left:547, top:top+109, width:395, textAlign:"center", whiteSpace:"nowrap", fontWeight:500, fontSize:20, lineHeight:"25px", color:"#fff" }}>{title}</div>
            <div style={{ position:"absolute", left:535, top:top+138, width:407, height:height-141 }}>
              <SbHighchart width={407} height={height-141} data={histData} color={gapBlue} lineWidth={2} margin={[8,20,22,62]}
                xMin={tMinHist} xMax={gapTime} yNice ySoft={ySoft}
                hcPlotW={507}
                xLabels={{fontSize:10.5, color:lightGray, tick:"#D0D0D0", tickLength:7, tickPixelInterval:100, nowrap:true}}
                yLabels={{fontSize:11, color:lightGray, grid:"#D0D0D0", tickPixelInterval:72}}/>
            </div>
          </>);
        };
        // LAYOUT: SocialBlade v2 render body - see LAYOUTS.md
        return (
        <div ref={containerRef} style={{ width:1280, height:720, background:sbDark?"#000":"#fff", position:"relative", overflow:"hidden", fontFamily:"Roboto, Arial, sans-serif", color:sbDark?"#fff":"#000", margin:"0 auto", zoom:scale, border:"none" }}>

          {/* Center column dark backdrop (light mode only) - keeps gap charts dark */}
          {!sbDark && <div style={{ position:"absolute", left:473, top:0, width:469, height:720, background:"#000", pointerEvents:"none" }}/>}

          {/* === LEFT COLUMN: Channel Blocks === */}
          {V2.blocks.map((blk) => {
            const pfpCX   = blk.badgeLeft + V2.pfpOffX;
            const pfpCY   = blk.badgeTop  + V2.badgeH / 2;
            const pfpR    = V2.pfpDiam / 2;
            const subTop  = blk.badgeTop + V2.badgeH + V2.subOffY;
            return (
              <React.Fragment key={blk.label}>
                {/* SB watermark - clip box: text width (473) + 20px padding each side, 10px above, 20px below */}
                <div style={{ position:"absolute", left:blk.badgeLeft - 40, top:subTop, width:513, height:118, overflow:"hidden", zIndex:0, pointerEvents:"none" }}>
                  {sbWatermark(20, -195, 473, 330, sbDark)}
                </div>
                {/* Badge rectangle */}
                <div style={{ position:"absolute", left:blk.badgeLeft, top:blk.badgeTop, width:V2.badgeW, height:V2.badgeH, borderRadius:V2.badgeRadius, background:V2.badgeColor, zIndex:2 }}>
                  {/* Channel name - right of PFP */}
                  <div style={{ position:"absolute", left:54, top:0, right:4, bottom:0, display:"flex", alignItems:"center", fontFamily:"Roboto, sans-serif", fontWeight:900, fontSize:blk.labelPx, color:"#fff", letterSpacing:0.5, textShadow:"0 1px 3px rgba(0,0,0,0.5)" }}>
                    {blk.label}
                  </div>
                </div>
                {/* PFP circle (overlaps badge vertically) */}
                <div style={{ position:"absolute", left:pfpCX - pfpR, top:pfpCY - pfpR, width:V2.pfpDiam, height:V2.pfpDiam, borderRadius:"50%", overflow:"hidden", boxShadow:"0 2px 8px rgba(0,0,0,0.7)", zIndex:3 }}>
                  <img src={blk.pfpSrc} style={{ width:"100%", height:"100%", objectFit:"cover", display:"block" }} alt=""/>
                </div>
                {/* Sub counter */}
                <div style={{ position:"absolute", left:blk.badgeLeft - 40, top:subTop + 10, width:V2.badgeW, fontFamily:"Roboto, sans-serif", fontWeight:V2.subFontW, fontSize:V2.subFontSize, color:sbDark?"#fff":"#111", textAlign:"center", lineHeight:1, letterSpacing:-1, zIndex:2 }}>
                  {blk.value != null ? renderCounter(blk.value) : <span style={{opacity:0.3}}>-</span>}
                </div>
                {/* 60m mini chart - per-channel total subs */}
                {blk.data1h != null && (
                  <div style={{ position:"absolute", left:blk.badgeLeft + V2.chartOffX, top:blk.badgeTop + V2.chartOffY, width:V2.chartW, height:V2.chartH, zIndex:2 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <SbHighchart data={blk.data1h} yKey={blk.dataKey} color={salmon} lineWidth={1} margin={[1,1,1,1]}
                        xMin={blk.xDom[0]} xMax={blk.xDom[1]} yMin={blk.domY[0]} yMax={blk.domY[1]}/>
                    </ResponsiveContainer>
                  </div>
                )}
              </React.Fragment>
            );
          })}

          {/* === MIDDLE COLUMN TOP: Music/PDP gap (until TS overtakes) or Music/TS gap (after) === */}
          {(() => {
            const top1hData   = DATA_100M ? m100TopGap1hData : showTsOverMode ? musicTsGap1hData   : musicPdpGap1hData;
            const top1dData   = DATA_100M ? m100TopGap1dData : showTsOverMode ? musicTsGap1dData   : musicPdpGap1dData;
            const topHistData = DATA_100M ? m100TopHistData  : showTsOverMode ? musicTsHistGapData  : musicPdpHistGapData;
            const _musicCurGap = showTsOverMode
              ? (displayMusic != null && displayTt != null ? displayMusic - displayTt : null)
              : (displayMusic != null && displayPt != null ? displayMusic - displayPt : null);
            const topCurGap   = DATA_100M && _musicCurGap != null ? -_musicCurGap : _musicCurGap;
            const topLabel    = DATA_100M ? "TS/Music Sub Gap" : showTsOverMode ? "Music/TS Sub Gap" : "Music/PDP Sub Gap";
            const topVsLabel  = DATA_100M ? "T-Series" : "Music";
            const dom1h = DATA_100M ? _negDom(sDomMusicGap1h) : sDomMusicGap1h;   // rounded + eased, like the PDP/TS gap charts
            const dom1d = DATA_100M ? _negDom(sDomMusicGap1d) : sDomMusicGap1d;
            return (<>
              {gapPanel({ top:0, height:367, data1h:top1hData, dom1h, data1d:top1dData, dom1d, histData:topHistData, ySoft:topCurGap,
                title:<>{topLabel}: {topVsLabel}: {topCurGap != null ? (topCurGap >= 0 ? "+" : "−") + Math.abs(topCurGap).toLocaleString() : "-"}</> })}
            </>);
          })()}

          {/* === ORANGE SEPARATOR LINES === */}
          <div style={{ position:"absolute", left:547, top:367, width:V2.sepX - 547, height:1, background:V2.orange }}/>
          <div style={{ position:"absolute", left:V2.sepX, top:0, width:1, height:720, background:V2.orange }}/>

          {/* === MIDDLE COLUMN BOTTOM: PDP/TS gap (TS/PDP = TS - PDP when AltScen is off) === */}
          {gapPanel({ top:368, height:352, data1h:v2Gap1hData, dom1h:v2DomGap1h, data1d:v2Gap1dData, dom1d:v2DomGap1d, histData:v2HistGapData,
            ySoft:_domExtraCP?.g != null ? (_v2GapFlip ? -_domExtraCP.g : _domExtraCP.g) : null,
            title:_v2GapFlip
              ? <>TS/PDP Sub Gap: T-Series: {currentGap != null ? (currentGap <= 0 ? "+" : "−") + Math.abs(currentGap).toLocaleString() : "-"}</>
              : <>PDP/TS Sub Gap: {gapLabel.replace(/^Sub Gap: /,"")}</> })}

          {/* === RIGHT COLUMN === */}
          {/* SB Header Logo */}
          <div style={{ position:"absolute", left:944, top:0, width:336, height:185, display:"flex", alignItems:"center", justifyContent:"center", overflow:"hidden" }}>
            <img src={sbLogoV2} style={{ width:"100%", height:"100%", objectFit:"contain" }} alt=""/>
          </div>
          {/* Stats table */}
          {(() => {
            const tblW = 337;
            const tblStyle = { borderCollapse:"separate", borderSpacing:0, tableLayout:"fixed", width:tblW, fontFamily:"Roboto, sans-serif", color:sbDark?"#fff":"#000" };
            const bw = `${scale}px`;
            const cellS = (ri, ci) => ({ textAlign:"left", padding:"0 3px", fontSize:12, background: sbDark ? (ri % 2 === 0 ? "#000" : V2.gray) : (ri % 2 === 0 ? "#fff" : "#f0f0f0"), height:V2.tblRowH, lineHeight:V2.tblRowH+"px", overflow:"hidden", whiteSpace:"nowrap", borderTop: ri === 0 ? `${bw} solid #161616` : "none", borderLeft: ci === 0 ? `${bw} solid #161616` : "none", borderRight:`${bw} solid #161616`, borderBottom:`${bw} solid #161616` });
            const fmtPredDate = (ts) => {
              const d = new Date(ts);
              const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
              const h = d.getUTCHours(), h12 = h % 12 || 12, ampm = h < 12 ? 'am' : 'pm';
              return `${months[d.getUTCMonth()]} ${d.getUTCDate()} ${h12}${ampm}`;
            };
            const predEta = (ri) => {
              if (ri < 4) return "";
              let chaserRate, targetRate, gap;
              if (showTsOverMode) {
                // TS Pass Music
                chaserRate = subsPerMinTable.ts[ri];
                targetRate = subsPerMinTable.music?.[ri];
                gap = displayMusic != null && displayTt != null ? displayMusic - displayTt : null;
              } else if (showMidMode || v2ForcedPreTrigger) {
                // TS Pass PDP
                chaserRate = subsPerMinTable.ts[ri];
                targetRate = subsPerMinTable.pdp[ri];
                gap = currentGap;
              } else {
                // PDP Pass Music
                chaserRate = subsPerMinTable.pdp[ri];
                targetRate = subsPerMinTable.music?.[ri];
                gap = displayMusic != null && displayPt != null ? displayMusic - displayPt : null;
              }
              if (chaserRate == null || targetRate == null || gap == null) return "";
              if (minuteSnapEff) { chaserRate = Math.round(chaserRate); targetRate = Math.round(targetRate); }
              if (chaserRate <= targetRate || gap <= 0) return "";
              return fmtPredDate(curTime + (gap / (chaserRate - targetRate)) * 60000);
            };
            const passLabel = showTsOverMode ? "TS Pass Music" : (showMidMode || v2ForcedPreTrigger) ? "TS Pass PDP" : "PDP Pass Music";
            const headers = DATA_100M ? ["Subs/min","PewDiePie","T-Series","Music"] : ["Subs/min","PewDiePie","T-Series","Music", passLabel];
            const charPx = 7, charPad = 10;
            const maxRowLen = Math.max(...V2.tblRows.map(r => r.length));
            const rawW = headers.map((h,i) => (i === 0 ? Math.max(h.length, maxRowLen) : h.length) * charPx + charPad);
            const rawTotal = rawW.reduce((a,b) => a+b, 0);
            const colW = rawW.map(w => Math.round(w / rawTotal * tblW));
            colW[colW.length-1] += tblW - colW.reduce((a,b) => a+b, 0);
            return (
            <div style={{ position:"absolute", left:V2.tblLeft, top:V2.tblTop, width:tblW }}>
              <table style={tblStyle}>
                <colgroup>{colW.map((w,i) => <col key={i} style={{width:w}}/>)}</colgroup>
                <thead>
                  <tr style={{ height:V2.tblHdrH, background:V2.orange }}>
                    {headers.map((h,i) => (
                      <th key={i} style={{ fontWeight:500, textAlign:"left", fontSize:12, padding:"0 2px", verticalAlign:"middle", fontFamily:"Roboto, sans-serif" }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {V2.tblRows.map((label, ri) => (
                    <tr key={ri}>
                      <td style={cellS(ri, 0)}>{label}</td>
                      <td style={cellS(ri, 1)}>{subsPerMinTable.pdp[ri] != null ? fmtSpm(subsPerMinTable.pdp[ri]) : "-"}</td>
                      <td style={cellS(ri, 2)}>{subsPerMinTable.ts[ri]  != null ? fmtSpm(subsPerMinTable.ts[ri])  : "-"}</td>
                      <td style={cellS(ri, 3)}>{subsPerMinTable.music?.[ri] != null ? fmtSpm(subsPerMinTable.music[ri]) : "-"}</td>
                      {!DATA_100M && <td style={cellS(ri, 4)}>{predEta(ri)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            );
          })()}
          {/* Milestone predictions */}
          <div style={{ position:"absolute", left:1010, top:518, fontFamily:"Roboto, sans-serif", fontWeight:500, fontSize:13, color:sbDark?"#fff":"#111" }}>
            PewDiePie to {pdpNextMs != null ? (pdpNextMs/1e6).toFixed(0)+"M" : "-"} by: {fmtEta(pdpMsEta)}
          </div>
          <div style={{ position:"absolute", left:1010, top:535, fontFamily:"Roboto, sans-serif", fontWeight:500, fontSize:13, color:sbDark?"#fff":"#111" }}>
            T-Series to {tsNextMs != null ? (tsNextMs/1e6).toFixed(0)+"M" : "-"} by: {fmtEta(tsMsEta)}
          </div>
          {/* SB bottom counter - same sbChannelCard structure as v1, repositioned */}
          {sbChannelCard({
            key: "sb-v2",
            dark: true,   // V2 is dark-only (the helper otherwise follows the Light/Dark toggle)
            left: 1010, top: 573, width: 451, height: 208, scale: 0.7, contentScale: 1,
            iconSrc: sbIcon,
            iconPos: {x: 2.67, y: 8},
            namePos: {x: 64, y: 21.33},
            nameText: "Social Blade",
            nameIcon: ytIcon,
            counterPos: {x: -84, y: 98.67},
            counterValue: displaySB,
            bgWatermark: {x: -30, y: -72, w: 429, h: 295},
          bgWatermarkBelow: true,
          bgClipW: 128,
          })}

        </div>
        );
      })()}

      </>}

      {/* - Flare View - */}
      {/* LAYOUT: Flare entry point - see LAYOUTS.md */}
      {view === "flare" && (() => {
        // Per-frame Flare lead-time lookup: binary search the precomputed
        // crossings array for the last timestamp ≤ clockTime. O(log N),
        // no rescanning, no cached ref. `gapCrossings` is built lazily
        // by the useEffect above when this view (or the dashboard) is
        // visible.
        let flareLeadMs = null;
        if (displayPt != null && displayTt != null && gapCrossings.length > 0) {
          let lo = 0, hi = gapCrossings.length - 1, best = -1;
          while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (gapCrossings[mid] <= clockTime) { best = mid; lo = mid + 1; }
            else { hi = mid - 1; }
          }
          const crossT = best >= 0 ? gapCrossings[best] : REAL_DATA_START_MS;
          flareLeadMs = Math.floor((clockTime - crossT) / 1000) * 1000;
        }
        // LAYOUT: Flare render body - see LAYOUTS.md
        return (
        <div style={{
          width: 1280, height: 720,
          // Using `zoom` rather than `transform: scale()` so the browser
          // re-rasterises text at the final visual size. transform:scale
          // renders text at the internal 1280x720 coordinate space and then
          // stretches the resulting raster, which splits every glyph's
          // real-pixel position by the scale factor and produces the
          // inconsistent inter-digit gaps at non-1:1 zoom. zoom instead
          // rescales the coordinate system itself - internal px becomes
          // zoomxpx at the device, and text shaping/hinting runs at the
          // final size, so spacing stays coherent at any scale. The 1280x720
          // layout coords remain intact (absolute positioning inside
          // FlareView is unaffected); only the outer coordinate space is
          // zoomed.
          zoom: scale,
          margin: "0 auto",
          border: "none",
        }}>
          <FlareView
            displayPt={displayPt}
            displayTt={displayTt}
            currentGap={currentGap}
            pdpLeading={pdpLeading}
            clockTime={clockTime}
            seekToken={seekToken}
            displayFTV={displayFTV}
            displayMusic={displayMusic}
            displaySlowly={displaySlowly}
            isRTMode={isRTMode}
            rtPeriodSec={rtPeriodSec}
            dark={flareDark}
            newsFeed={flareNewsFeed}
            tickerNudge={tickerNudge}
            extraInfo={flareExtraInfo}
            subsPerMinTable={subsPerMinTable}
            leadMs={flareLeadMs}
            mult={effectiveMult}
            playing={pb.playing}
            scale={scale}
            rareBannerUpd={rareBannerUpd}
          />
        </div>
        );
      })()}

      {/* - Dashboard View - */}
      {/* LAYOUT: Dashboard entry point - see LAYOUTS.md */}
      {view === "dashboard" && (() => {
        const barH = barHidden ? 0 : ctrlBarH;
        const normalMilestoneEl = <DashMilestone pdpSubs={mileDisplayPt} tsSubs={mileDisplayTt} pdpDaily={predRatePdp} tsDaily={predRateTs} curTime={curTime} dc={eDC} duration={isRTMode?dur:0} seekToken={seekToken} defaultLayout={false} raceBox={dashLayout === 3}/>;
        const dashMilestoneEl = normalMilestoneEl;
        if (dashShowCharts) {
          // Charts Show Excess: live end-dot values from the excess series at curTime.
          const _exNow = exChartsOn ? excessAt(curTime) : null;
          const _xp = exChartsOn ? "Excess " : "";
          const dashEl = renderDualDashboard({
            barH,
            chanA:{ ch:"pdp", icon:pdpIcon, name:"PewDiePie", color:eDC.PDP, display:displayPt, estTag:pdpEstTag,
              rateLabels:["1 Min","1 Hour","1 Day"],
              rates:[subsPerMinTable.pdp[0]!=null?Math.round(subsPerMinTable.pdp[0]):null, subsPerMinTable.pdp[2]!=null?Math.round(subsPerMinTable.pdp[2]*60):null, subsPerMinTable.pdp[4]!=null?Math.round(subsPerMinTable.pdp[4]*1440):null],
              lastAudit:getRdLastAudit(tableTime, 'pdp', DAY_MS) },
            chanB:{ ch:"ts", icon:tsIcon, name:"T-Series", color:eDC.TS, display:displayTt, estTag:tsEstTag,
              rateLabels:["1 Min","1 Hour","1 Day"],
              rates:[subsPerMinTable.ts[0]!=null?Math.round(subsPerMinTable.ts[0]):null, subsPerMinTable.ts[2]!=null?Math.round(subsPerMinTable.ts[2]*60):null, subsPerMinTable.ts[4]!=null?Math.round(subsPerMinTable.ts[4]*1440):null],
              lastAudit:getRdLastAudit(tableTime, 'ts', DAY_MS) },
            gap:currentGap, leadingIsA:pdpLeading,
            diffLabel:"Subscriber Difference", aheadLabel:"Channel Ahead",
            aheadName:pdpLeading?"PewDiePie":"T-Series", leadDuration:fmtLeadDuration(dashLeadMs),
            subsLabel:"Subscribers", showRates:!flareHides("rateDisplays"),
            chartCfg:{ gainData:appMode==='real'?rdDashGainData:dashGainData, dataStart:appMode==='real'?REAL_DATA_START_MS:RAW[0].t,
              lineA:{key:'gp',color:eDC.PDP,name:'PDP'}, lineB:{key:'gt',color:eDC.TS,name:'T-S'},
              auditMarks: effectiveFilterAudits ? [{ch:'pdp',color:eDC.PDP},{ch:'ts',color:eDC.TS}] : null,
              gainLabels:GAIN_CHARTS.map(g=>g[2]),
              skGain:'xg',skDGain:'dg',skGap:'xgap',skDGap:'dgap',gapName:'Gap',
              totalData:appMode==='real'?rdDashTotalData:dashTotalData,
              totalLineA:{key:'pt',color:eDC.PDP,name:'PewDiePie'}, totalLineB:{key:'tt',color:eDC.TS,name:'T-Series'},
              totalGapKey:'g',totalGapName:'Gap',
              totalTitle:_xp+'Total Subscribers',gapTitle:_xp+'Subscriber Gap',
              viewPrefix:_xp, totalFmt:exChartsOn?'auto':'subs',
              skTot:'xtot',skDTot:'dtot',skXGapTot:'xgaptot',skDGapTot:'dgaptot',
              exactA:_exNow?_exNow.pdp:displayPt, exactB:_exNow?_exNow.ts:displayTt, exactGap:_exNow?_exNow.pdp-_exNow.ts:currentGap,
              valAt:(t)=>{ const v=_altPdpTsAt(t, rtPeriodSec, useNoise); return v ? {a:v.pt, b:v.tt} : null; },
              denseData:{ gainData:denseGainData, gapData:denseGapData, totalData:denseTotalData } },
            pairedLabels:dashDefaultLayout?["1hr Gap","24hr Gap"]:["10min Gap","1hr Gap","24hr Gap"],
            defaultLayout:dashDefaultLayout,
            layout:dashLayout,
            milestoneEl:dashMilestoneEl,
            timezonesEl:!flareHides("timezones")&&(curPoint?.t||tzDisplayMs)?(<div className="dash-clocks">
              {TIMEZONES.map(z=>{const off=z.getOffset(tzDisplayMs);const label=z.label==="EST"?(off===-4?"EDT":"EST"):z.label==="GMT"?(off===1?"BST":"GMT"):z.label;const d=new Date(tzDisplayMs+off*3600000);const dateStr=d.toLocaleDateString("en-US",{timeZone:"UTC",weekday:"short",month:"long",day:"numeric",year:"numeric"});const timeStr=String(d.getUTCHours()).padStart(2,"0")+":"+String(d.getUTCMinutes()).padStart(2,"0")+":"+String(d.getUTCSeconds()).padStart(2,"0");return(<div key={z.label}><div>{dateStr}</div><div><b>{timeStr}{" "}{label}</b>{" "}<span className="dash-flag">{z.flag}</span></div></div>);})}
            </div>):null,
          });
          return <>{dashEl}{renderExplorerOverlay(barH)}</>;
        }
        // LAYOUT: Dashboard no-charts fallback entry point - see LAYOUTS.md
        return (
        <div style={{ background:eDC.BG, color:eDC.TEXT, fontFamily:dashFont, width:"100%", height:"calc(100vh - "+barH+"px)", display:"flex", flexDirection:"column", overflow:"hidden" }}>
          <div style={{ flex:1, display:"flex", flexDirection:"column", minHeight:0, overflow:"hidden", padding:"0 32px" }}>
            <div ref={dashScoreRef} style={{
              zoom: dashScoreScale,
              ...(!dashShowCharts && dashTargetH > 0 ? {
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-around",
                minHeight: dashTargetH + "px",
              } : {}),
            }}>
            {(() => { const nc = !dashShowCharts;
            const maxSubVal = Math.max(displayPt ?? 0, displayTt ?? 0);
            const subDigits = maxSubVal > 0 ? Math.floor(Math.log10(maxSubVal)) + 1 : 8;
            const counterFontSize = 62;
            return (<>
            {nc && !flareHides("channelAhead") && <div style={{ textAlign:"center", padding:"8px 0" }}>
              <div style={{ fontSize:9, color:eDC.DIM, marginBottom:2 }}>Channel Ahead</div>
              <div style={{ fontSize:16, fontWeight:700, color:pdpLeading?eDC.PDP:eDC.TS, marginBottom:1 }}>{pdpLeading?"PewDiePie":"T-Series"}</div>
              <div style={{ fontSize:11, color:eDC.TEXT, fontVariantNumeric:"tabular-nums" }}>{fmtLeadDuration(dashLeadMs)}</div>
            </div>}

            <div style={{ display:"flex", alignItems:"flex-start", justifyContent:"center", padding:"10px 8px 8px", gap:0, flexShrink:0, maxWidth:1100, margin:"0 auto", width:"100%" }}>
              {/* PDP */}
              <div style={{ flex:1, display:"flex", flexDirection:"column", alignItems:"center" }}>
                <img src={pdpIcon} alt="PDP" style={{ width:100, height:100, borderRadius:"50%", border:"4px solid "+eDC.PDP, objectFit:"cover", boxShadow:"0 2px 8px rgba(0,0,0,0.7)" }}/>
                <div style={{ position:"relative", marginTop:2 }}>
                  {pdpLeading && <span style={{ position:"absolute", left:"100%", top:"50%", transform:"translateY(-50%)", marginLeft:6, fontSize:28 }}>👑</span>}
                  <div style={{ fontSize:34, fontWeight:700, color:eDC.PDP, lineHeight:1.1 }}>PewDiePie</div>
                </div>
                <div style={{ width:"80%", maxWidth:300, margin:"4px 0" }}><DashSpark ch="pdp" curTime={curTime} smooth={rdLerp} stripAudits={effectiveFilterAudits} color={eDC.PDP}/></div>
                <div className="sub-count" style={{ fontSize:counterFontSize, fontWeight:800, fontVariantNumeric:"tabular-nums", color:eDC.TEXT, letterSpacing:0, lineHeight:1, marginTop:0 }}>
                  {dashRenderCounter(displayPt)}
                </div>
                <div style={{ fontSize:16, color:eDC.DIM, marginTop:0 }}>Subscribers{pdpEstTag && <span className="dash-est-tag">{pdpEstTag}</span>}</div>
                {!flareHides("rateDisplays") && <div style={{ display:"flex", gap:0, marginTop:6 }}>
                  <DashRateDisplay label="1 Min" value={subsPerMinTable.pdp[0]!=null?Math.round(subsPerMinTable.pdp[0]):null} color={eDC.PDP} dc={eDC} rt={isRTMode} duration={dur} seekToken={seekToken}/>
                  <DashRateDisplay label="1 Hour" value={subsPerMinTable.pdp[2]!=null?Math.round(subsPerMinTable.pdp[2]*60):null} color={eDC.PDP} dc={eDC} rt={isRTMode} duration={dur} seekToken={seekToken}/>
                  <DashRateDisplay label="1 Day" value={subsPerMinTable.pdp[4]!=null?Math.round(subsPerMinTable.pdp[4]*1440):null} color={eDC.PDP} dc={eDC} rt={isRTMode} duration={dur} seekToken={seekToken}/>
                </div>}
              </div>
              <div style={{ textAlign:"center", padding:"0 32px", minWidth:280, alignSelf:"center" }}>
                <div style={{ fontSize:19, color:eDC.TEXT, fontWeight:700, marginBottom:18, whiteSpace:"nowrap" }}>Subscriber Difference</div>
                <div style={{ fontSize:44, fontWeight:800, fontVariantNumeric:"tabular-nums", lineHeight:1, color:currentGap!=null?(currentGap>=0?eDC.GAP_POS:eDC.GAP_NEG):eDC.DIM }}>
                  {dashRenderGap(currentGap)}
                </div>
              </div>
              {/* TS */}
              <div style={{ flex:1, display:"flex", flexDirection:"column", alignItems:"center" }}>
                <img src={tsIcon} alt="TS" style={{ width:100, height:100, borderRadius:"50%", border:"4px solid "+eDC.TS, objectFit:"cover", boxShadow:"0 2px 8px rgba(0,0,0,0.7)" }}/>
                <div style={{ position:"relative", marginTop:2 }}>
                  <div style={{ fontSize:34, fontWeight:700, color:eDC.TS, lineHeight:1.1 }}>T-Series</div>
                  {!pdpLeading && <span style={{ position:"absolute", right:"100%", top:"50%", transform:"translateY(-50%)", marginRight:6, fontSize:28 }}>👑</span>}
                </div>
                <div style={{ width:"80%", maxWidth:300, margin:"4px 0" }}><DashSpark ch="ts" curTime={curTime} smooth={rdLerp} stripAudits={effectiveFilterAudits} color={eDC.TS}/></div>
                <div className="sub-count" style={{ fontSize:counterFontSize, fontWeight:800, fontVariantNumeric:"tabular-nums", color:eDC.TEXT, letterSpacing:0, lineHeight:1, marginTop:0 }}>
                  {dashRenderCounter(displayTt)}
                </div>
                <div style={{ fontSize:16, color:eDC.DIM, marginTop:0 }}>Subscribers{tsEstTag && <span className="dash-est-tag">{tsEstTag}</span>}</div>
                {!flareHides("rateDisplays") && <div style={{ display:"flex", gap:0, marginTop:6 }}>
                  <DashRateDisplay label="1 Min" value={subsPerMinTable.ts[0]!=null?Math.round(subsPerMinTable.ts[0]):null} color={eDC.TS} dc={eDC} rt={isRTMode} duration={dur} seekToken={seekToken}/>
                  <DashRateDisplay label="1 Hour" value={subsPerMinTable.ts[2]!=null?Math.round(subsPerMinTable.ts[2]*60):null} color={eDC.TS} dc={eDC} rt={isRTMode} duration={dur} seekToken={seekToken}/>
                  <DashRateDisplay label="1 Day" value={subsPerMinTable.ts[4]!=null?Math.round(subsPerMinTable.ts[4]*1440):null} color={eDC.TS} dc={eDC} rt={isRTMode} duration={dur} seekToken={seekToken}/>
                </div>}
              </div>
            </div>

            {nc && !flareHides("timezones") && <div style={{ textAlign:"center" }}>
              <div style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:2, fontSize:10, color:eDC.DIM, fontVariantNumeric:"tabular-nums" }}>
                {curPoint?.t && TIMEZONES.map(z => (
                  <div key={z.label}>
                    <span style={{ fontSize:12 }}>{z.flag}</span>{" "}
                    <span style={{ color:eDC.TEXT, fontWeight:600 }}>{z.label}</span>{" "}
                    {fmtTZ(curPoint.t, z.getOffset(curPoint.t))}
                  </div>
                ))}
              </div>
            </div>}
            </>); })()}

            {<div ref={dashMileRef}>
            <DashMilestone pdpSubs={mileDisplayPt} tsSubs={mileDisplayTt} pdpDaily={predRatePdp} tsDaily={predRateTs} curTime={curTime} dc={eDC} duration={isRTMode ? dur : 0} seekToken={seekToken}/>
            </div>}
            </div>{/* end scaling wrapper */}

          </div>
        </div>
        );
      })()}

      {/* Data Inspector */}
      {inspectorOpen && _realDataBuf && (() => {
        const cTime = inspectorPinned && inspectorPinnedTime != null ? inspectorPinnedTime : (curTime ?? REAL_DATA_START_MS);
        const halfN = Math.floor(inspectorCount / 2);
        const startIdx = Math.max(1, Math.round((cTime - halfN * 1000 - REAL_DATA_START_MS) / 1000));
        const rows = [];
        for (let i = startIdx; i < startIdx + inspectorCount && i < REAL_DATA_PAIR_COUNT; i++) {
          const pdp = _realDataBuf.at(i * 2), ts = _realDataBuf.at(i * 2 + 1);
          const dPdp = pdp - _realDataBuf.at((i-1)*2), dTs = ts - _realDataBuf.at((i-1)*2+1);
          rows.push({ i, t: REAL_DATA_START_MS + i * 1000, pdp, ts, dPdp, dTs });
        }
        const absDs = rows.flatMap(r=>[Math.abs(r.dPdp),Math.abs(r.dTs)]).sort((a,b)=>a-b);
        const med = absDs[Math.floor(absDs.length/2)] || 1;
        const jThr = Math.max(med * 5, 5);
        const bS = { background:"#111318", color:"#9bbfdf", border:"1px solid #2a2d3a", borderRadius:3, padding:"1px 7px", fontSize:10, cursor:"pointer", fontFamily:"inherit" };
        const thS = { padding:"3px 8px", textAlign:"right", color:"#555", fontWeight:400, whiteSpace:"nowrap" };
        const tdS = { padding:"2px 8px", textAlign:"right", whiteSpace:"nowrap" };
        const copyTable = () => {
          const hdr = "idx\ttime\tpdp\tpdp_d\tts\tts_d";
          const lines = rows.map(r=>`${r.i}\t${new Date(r.t).toISOString().slice(11,19)}\t${r.pdp}\t${r.dPdp>=0?"+":""}${r.dPdp}\t${r.ts}\t${r.dTs>=0?"+":""}${r.dTs}`);
          navigator.clipboard.writeText([hdr,...lines].join('\n'));
        };
        return <div style={{position:"fixed",right:16,bottom:16,width:580,maxHeight:"58vh",background:"#0a0c14",border:"1px solid #2a2d3a",borderRadius:6,display:"flex",flexDirection:"column",zIndex:9999,fontFamily:"monospace",fontSize:11,boxShadow:"0 4px 24px #000a"}}>
          <div style={{display:"flex",alignItems:"center",gap:6,padding:"5px 10px",borderBottom:"1px solid #1e2030",flexShrink:0}}>
            <span style={{color:"#7cb9f7",fontWeight:600,flex:1,fontSize:12}}>Data Inspector</span>
            <button onClick={()=>{ setInspectorPinned(p=>{ if(!p) setInspectorPinnedTime(curTime); return !p; }); }} style={{...bS, background:inspectorPinned?"#1e3050":"transparent", color:inspectorPinned?"#7cb9f7":"#666", border:"1px solid "+(inspectorPinned?"#2d4060":"#2a2d3a")}}>{inspectorPinned?"Pinned":"Follow"}</button>
            <span style={{color:"#555",fontSize:10}}>rows:</span>
            <input type="number" value={inspectorCount} min={10} max={300} onChange={e=>setInspectorCount(Math.max(10,Math.min(300,+e.target.value||60)))} style={{width:46,background:"#111",color:"#ccc",border:"1px solid #2a2d3a",borderRadius:3,padding:"1px 4px",fontSize:11,fontFamily:"monospace",textAlign:"right"}}/>
            <button onClick={copyTable} style={bS}>Copy</button>
            <button onClick={()=>setInspectorOpen(false)} style={{...bS,color:"#e05",border:"1px solid #3a1520"}}>X</button>
          </div>
          <div style={{padding:"4px 10px",borderBottom:"1px solid #111318",flexShrink:0,color:"#555",fontSize:10}}>
            center: {new Date(cTime).toISOString().replace('T',' ').slice(0,19)} UTC
            {" | "} jitter threshold: >{jThr.toFixed(0)} (5x median {med.toFixed(0)})
          </div>
          <div style={{overflowY:"auto",flex:1}}>
            <table style={{width:"100%",borderCollapse:"collapse"}}>
              <thead><tr style={{background:"#0d0f18",position:"sticky",top:0}}>
                <th style={{...thS,textAlign:"left",paddingLeft:10}}>idx</th>
                <th style={{...thS,textAlign:"left"}}>time</th>
                <th style={thS}>pdp</th>
                <th style={thS}>pdp d</th>
                <th style={thS}>ts</th>
                <th style={thS}>ts d</th>
              </tr></thead>
              <tbody>
                {rows.map(r=>{
                  const pJ=Math.abs(r.dPdp)>jThr, tJ=Math.abs(r.dTs)>jThr;
                  return <tr key={r.i} style={{background:(pJ||tJ)?"#1a0a08":"transparent",borderBottom:"1px solid #0d0f18"}}>
                    <td style={{...tdS,textAlign:"left",paddingLeft:10,color:"#444"}}>{r.i}</td>
                    <td style={{...tdS,textAlign:"left",color:"#666"}}>{new Date(r.t).toISOString().slice(11,19)}</td>
                    <td style={{...tdS,color:"#bbb"}}>{r.pdp.toLocaleString()}</td>
                    <td style={{...tdS,color:pJ?(r.dPdp>0?"#4f4":"#f44"):(r.dPdp>0?"#4a6044":"#604040"),fontWeight:pJ?700:400}}>{r.dPdp>=0?"+":""}{r.dPdp}</td>
                    <td style={{...tdS,color:"#bbb"}}>{r.ts.toLocaleString()}</td>
                    <td style={{...tdS,color:tJ?(r.dTs>0?"#4f4":"#f44"):(r.dTs>0?"#4a6044":"#604040"),fontWeight:tJ?700:400}}>{r.dTs>=0?"+":""}{r.dTs}</td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
        </div>;
      })()}

      {patchEditorOpen && (() => {
        const bS     = { background:"#111318", color:"#9bbfdf", border:"1px solid #2a2d3a", borderRadius:3, padding:"1px 7px", fontSize:10, cursor:"pointer", fontFamily:"inherit" };
        const inputS = { background:"#0d0f18", color:"#ccc", border:"1px solid #2a2d3a", borderRadius:3, padding:"2px 6px", fontSize:11, fontFamily:"monospace", width:"100%", boxSizing:"border-box" };
        const selS   = { background:"#0d0f18", color:"#ccc", border:"1px solid #2a2d3a", borderRadius:3, padding:"2px 5px", fontSize:11, fontFamily:"monospace", cursor:"pointer" };
        const lblS   = { fontSize:9, color:"#555", fontWeight:700, letterSpacing:"0.05em", textTransform:"uppercase", whiteSpace:"nowrap" };

        const allFreezes = smoothReport?.freezes ?? null;
        const allJitter = smoothReport?.jitter ?? null;

        const invertSet = new Set(patches.invalidated_ids || []);

        const toggleInvalidate = (id) => {
          setPatches(p => {
            const ids = p.invalidated_ids || [];
            return { ...p, invalidated_ids: ids.includes(id) ? ids.filter(x=>x!==id) : [...ids, id] };
          });
        };

        const PAGE_SIZE = 100;
        const applyFilter = (items) => {
          if (!items) return null;
          let f = items;
          if (patchFilter.ch !== 'all')            f = f.filter(e => e.channel === patchFilter.ch);
          if (patchFilter.status === 'applied')     f = f.filter(e => e.is_manual || !invertSet.has(e.id));
          if (patchFilter.status === 'invalidated') f = f.filter(e => !e.is_manual && invertSet.has(e.id));
          if (patchWindow > 0)                      f = f.filter(e => Math.abs(e.start_ms - curTime) <= patchWindow);
          return f;
        };

        const freezeFiltered = applyFilter(allFreezes);
        const jitterFiltered = applyFilter(allJitter);
        const activeList = patchTab === 'freezes' ? freezeFiltered : patchTab === 'jitter' ? jitterFiltered : null;
        const totalPages  = 0;
        const pageItems   = activeList || [];

        const canAddAudit  = _parsePatchTime(patchForm.at) !== null;
        const canAddSmooth = _parsePatchTime(patchForm.ss) !== null && _parsePatchTime(patchForm.se) !== null;

        const addAudit = () => {
          const ms = _parsePatchTime(patchForm.at);
          if (!ms) return;
          setPatches(p => ({ ...p, audit_invalidations: [...p.audit_invalidations, { id:_mkPatchId(), ms, channel:patchForm.ac, note:patchForm.an }] }));
          setPatchForm(f => ({ ...f, at:'', an:'' }));
        };
        const addSmooth = () => {
          const start_ms = _parsePatchTime(patchForm.ss), end_ms = _parsePatchTime(patchForm.se);
          if (!start_ms || !end_ms) return;
          setPatches(p => ({ ...p, smooth_windows: [...p.smooth_windows, { id:_mkPatchId(), start_ms, end_ms, channels:patchForm.sc, note:patchForm.sn }] }));
          setPatchForm(f => ({ ...f, ss:'', se:'', sn:'' }));
        };
        const delAudit  = id => setPatches(p => ({ ...p, audit_invalidations: p.audit_invalidations.filter(x=>x.id!==id) }));
        const delSmooth = id => setPatches(p => ({ ...p, smooth_windows: p.smooth_windows.filter(x=>x.id!==id) }));

        const renderEntry = (e) => {
          const skipped = !e.is_manual && invertSet.has(e.id);
          const dur = e.end_ms && e.start_ms ? Math.round((e.end_ms - e.start_ms) / 1000) + 's' : '';
          return (
            <div key={e.id} style={{background:"#0d0f18",border:"1px solid "+(skipped?"#2a1520":"#1a2030"),borderRadius:4,padding:"5px 8px",display:"flex",alignItems:"center",gap:6}}>
              <div style={{flex:1,minWidth:0}}>
                <div style={{display:"flex",gap:5,alignItems:"center",marginBottom:1}}>
                  <span style={{fontSize:9,color:e.channel==='pdp'?"#5af":"#f75",fontWeight:700}}>{e.channel}</span>
                  {e.is_manual && <span style={{fontSize:8,color:"#7fdf9b",border:"1px solid #2d6040",borderRadius:2,padding:"0 3px"}}>manual</span>}
                  <span style={{fontSize:8,color:skipped?"#844":"#484",marginLeft:"auto"}}>{skipped?"SKIP":"APPLY"}</span>
                </div>
                <div style={{display:"flex",gap:12}}>
                  <span style={{color:"#999",fontSize:10,fontVariantNumeric:"tabular-nums"}}>{_fmtPatchMs(e.start_ms)}</span>
                  {dur && <span style={{color:"#555",fontSize:10}}>{dur}</span>}
                </div>
                {e.organic_rate != null && <div style={{fontSize:9,color:"#3a3a4a"}}>organic {e.organic_rate > 0 ? '+' : ''}{e.organic_rate.toFixed(2)}/s  freeze {e.freeze_dur}s</div>}
              </div>
              {e.is_manual
                ? <button onClick={()=>delSmooth(e.id)} style={{...bS,color:"#e05",border:"1px solid #3a1520",fontSize:9,flexShrink:0}}>Del</button>
                : <button onClick={()=>toggleInvalidate(e.id)}
                    style={{...bS,color:skipped?"#7fdf9b":"#e05",borderColor:skipped?"#2d6040":"#3a1520",fontSize:9,flexShrink:0}}>
                    {skipped?'Restore':'Invalidate'}
                  </button>
              }
            </div>
          );
        };

        // Audits tab data
        const invAuditKeys = new Set((patches.invalidated_audits || []).map(a => `${a.ms}:${a.channel}`));
        const toggleInvalidateAudit = (ms, channel) => {
          const key = `${ms}:${channel}`;
          setPatches(p => {
            const arr = p.invalidated_audits || [];
            return { ...p, invalidated_audits: invAuditKeys.has(key) ? arr.filter(a => !(a.ms===ms&&a.channel===channel)) : [...arr, { ms, channel }] };
          });
        };
        const nearbyAudits = REAL_AUDITS.filter(a => Math.abs(a.ms - curTime) <= patchWindow);

        const TABS = [
          ['freezes', 'Freeze Fixes',  allFreezes ? allFreezes.length : '?'],
          ['jitter',  'Jitter Fixes',  allJitter  ? allJitter.length  : '?'],
          ['audits',  'Audits', nearbyAudits.length || ''],
          ['manual',  'Manual', patches.smooth_windows.length + patches.audit_invalidations.length || ''],
        ];

        return (
          <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.6)",zIndex:10000,display:"flex",alignItems:"center",justifyContent:"center"}}
            onClick={e=>{if(e.target===e.currentTarget)setPatchEditorOpen(false);}}>
            <div style={{background:"#0a0c14",border:"1px solid #2a2d3a",borderRadius:8,width:"min(740px,93vw)",maxHeight:"82vh",display:"flex",flexDirection:"column",boxShadow:"0 8px 32px #000d",fontFamily:"monospace",fontSize:11}}>
              {/* Header */}
              <div style={{display:"flex",alignItems:"center",padding:"8px 12px",borderBottom:"1px solid #1a1d28",flexShrink:0}}>
                <span style={{color:"#7fdf9b",fontWeight:700,fontSize:12,flex:1,letterSpacing:"0.06em"}}>SMOOTH PATCH EDITOR</span>
                <span style={{fontSize:9,color:"#444",marginRight:10}}>{invertSet.size} invalidated</span>
                <button onClick={()=>{setSmoothReport(null);setSmoothReportLoading(false);}} style={{...bS,fontSize:9,marginRight:6}}>Reload Report</button>
                <button onClick={()=>setPatchEditorOpen(false)} style={{...bS,color:"#e05",border:"1px solid #3a1520",padding:"1px 9px"}}>X</button>
              </div>
              {/* Tabs */}
              <div style={{display:"flex",borderBottom:"1px solid #1a1d28",flexShrink:0}}>
                {TABS.map(([id,label,cnt])=>(
                  <button key={id} onClick={()=>{setPatchTab(id);setPatchPage(0);}}
                    style={{flex:1,background:patchTab===id?"#0f1420":"transparent",color:patchTab===id?"#7fdf9b":"#555",border:"none",borderBottom:patchTab===id?"2px solid #7fdf9b":"2px solid transparent",padding:"6px 0",fontSize:10,cursor:"pointer",fontFamily:"inherit",fontWeight:patchTab===id?700:400}}>
                    {label}{cnt!==''?' ('+cnt+')':''}
                  </button>
                ))}
              </div>
              {/* Filter bar */}
              {(patchTab==='freezes'||patchTab==='jitter') && (
                <div style={{display:"flex",gap:6,padding:"5px 12px",borderBottom:"1px solid #111820",flexShrink:0,alignItems:"center",flexWrap:"wrap"}}>
                  <span style={{fontSize:9,color:"#444"}}>window:</span>
                  {[[60000,'1m'],[600000,'10m'],[1800000,'30m'],[3600000,'1h']].map(([ms,label])=>(
                    <button key={label} onClick={()=>{setPatchWindow(ms);setPatchPage(0);}}
                      style={{...bS,background:patchWindow===ms?"#1a2535":"transparent",color:patchWindow===ms?"#9bbfdf":"#555",fontSize:9,padding:"0 6px"}}>{label}</button>
                  ))}
                  <span style={{fontSize:9,color:"#2a3040",marginLeft:2}}>around current time</span>
                  <span style={{fontSize:9,color:"#444",marginLeft:6}}>ch:</span>
                  {['all','pdp','ts'].map(v=>(
                    <button key={v} onClick={()=>{setPatchFilter(f=>({...f,ch:v}));setPatchPage(0);}}
                      style={{...bS,background:patchFilter.ch===v?"#1a2535":"transparent",color:patchFilter.ch===v?"#9bbfdf":"#555",fontSize:9,padding:"0 6px"}}>{v}</button>
                  ))}
                  <span style={{fontSize:9,color:"#444",marginLeft:4}}>status:</span>
                  {['all','applied','invalidated'].map(v=>(
                    <button key={v} onClick={()=>{setPatchFilter(f=>({...f,status:v}));setPatchPage(0);}}
                      style={{...bS,background:patchFilter.status===v?"#1a2535":"transparent",color:patchFilter.status===v?"#9bbfdf":"#555",fontSize:9,padding:"0 6px"}}>{v}</button>
                  ))}
                  {activeList && <span style={{fontSize:9,color:"#2a2d3a",marginLeft:"auto"}}>{activeList.length}{patchWindow>0?' near':''}</span>}
                </div>
              )}
              {/* Body */}
              <div style={{flex:1,overflowY:"auto",padding:"8px 12px",display:"flex",flexDirection:"column",gap:4}}>
                {(patchTab==='freezes'||patchTab==='jitter') && <>
                  {smoothReportLoading && <div style={{color:"#555",fontSize:10,textAlign:"center",padding:20}}>Loading smooth_report.json...</div>}
                  {!smoothReportLoading && smoothReport===null && <div style={{color:"#444",fontSize:10,textAlign:"center",padding:20}}>smooth_report.json not found -- run smooth-binary.js first, then click Reload Report.</div>}
                  {activeList && activeList.length===0 && <div style={{color:"#333",fontSize:10,textAlign:"center",padding:12}}>no entries match filter</div>}
                  {pageItems.map(e => renderEntry(e))}
                </>}

                {patchTab==='audits' && <>
                  {nearbyAudits.length===0 && <div style={{color:"#333",fontSize:10,textAlign:"center",padding:20}}>no audits in current window</div>}
                  {nearbyAudits.map(a => {
                    const key = `${a.ms}:${a.channel}`;
                    const inv = invAuditKeys.has(key);
                    return (
                      <div key={key} style={{background:"#0d0f18",border:"1px solid "+(inv?"#2a1520":"#1a2030"),borderRadius:4,padding:"5px 8px",display:"flex",alignItems:"center",gap:6}}>
                        <div style={{flex:1,minWidth:0}}>
                          <div style={{display:"flex",gap:5,alignItems:"center",marginBottom:1}}>
                            <span style={{fontSize:9,color:a.channel==='pdp'?"#5af":"#f75",fontWeight:700}}>{a.channel}</span>
                            <span style={{fontSize:9,color:a.type==='audit'?"#f90":"#555"}}>{a.type}</span>
                            <span style={{fontSize:9,color:inv?"#844":"#484",marginLeft:"auto"}}>{inv?"SKIP":"KEEP"}</span>
                          </div>
                          <div style={{color:"#999",fontSize:10,fontVariantNumeric:"tabular-nums"}}>{_fmtPatchMs(a.ms)}</div>
                          <div style={{fontSize:9,color:"#3a3a4a"}}>magnitude {a.magnitude > 0 ? '+' : ''}{a.magnitude}  min_total {(a.minute_total ?? a.magnitude) > 0 ? '+' : ''}{a.minute_total ?? a.magnitude}</div>
                        </div>
                        <button onClick={()=>toggleInvalidateAudit(a.ms, a.channel)}
                          style={{...bS,color:inv?"#7fdf9b":"#e05",borderColor:inv?"#2d6040":"#3a1520",fontSize:9,flexShrink:0}}>
                          {inv?'Restore':'Invalidate'}
                        </button>
                      </div>
                    );
                  })}
                </>}

                {patchTab==='manual' && <>
                  {/* Add smooth window */}
                  <div style={{background:"#0d0f18",border:"1px solid #1e2535",borderRadius:5,padding:"8px 10px"}}>
                    <div style={{fontSize:9,color:"#7fdf9b",fontWeight:700,letterSpacing:"0.06em",marginBottom:7}}>ADD SMOOTH WINDOW (force Skellam-fill a range)</div>
                    <div style={{display:"grid",gridTemplateColumns:"50px 1fr",gap:"5px 8px",alignItems:"center"}}>
                      <span style={lblS}>Start</span>
                      <input value={patchForm.ss} onChange={e=>setPatchForm(f=>({...f,ss:e.target.value}))}
                        placeholder="2019-01-03 01:38:46  or  idx:6644325"
                        style={{...inputS,borderColor:patchForm.ss&&!_parsePatchTime(patchForm.ss)?"#803030":"#2a2d3a"}}/>
                      <span style={lblS}>End</span>
                      <input value={patchForm.se} onChange={e=>setPatchForm(f=>({...f,se:e.target.value}))}
                        placeholder="2019-01-03 01:41:30  or  idx:6644490"
                        style={{...inputS,borderColor:patchForm.se&&!_parsePatchTime(patchForm.se)?"#803030":"#2a2d3a"}}/>
                      <span style={lblS}>Channels</span>
                      <select value={patchForm.sc} onChange={e=>setPatchForm(f=>({...f,sc:e.target.value}))} style={selS}>
                        <option value="both">both</option><option value="pdp">pdp only</option><option value="ts">ts only</option>
                      </select>
                      <span style={lblS}>Note</span>
                      <input value={patchForm.sn} onChange={e=>setPatchForm(f=>({...f,sn:e.target.value}))} placeholder="optional" style={inputS}/>
                    </div>
                    <button onClick={addSmooth} disabled={!canAddSmooth} style={{...bS,marginTop:7,color:canAddSmooth?"#7fdf9b":"#333",borderColor:canAddSmooth?"#2d6040":"#1e1e1e",cursor:canAddSmooth?"pointer":"default"}}>+ Add</button>
                  </div>
                  {patches.smooth_windows.length===0
                    ? <div style={{color:"#333",fontSize:10,textAlign:"center",padding:"6px 0"}}>no manual smooth windows</div>
                    : patches.smooth_windows.map(e => {
                        const isEditing = editingSwId === e.id;
                        const startEdit = () => {
                          setEditSwForm({
                            ss: new Date(e.start_ms).toISOString().replace('T',' ').replace('.000Z',''),
                            se: new Date(e.end_ms).toISOString().replace('T',' ').replace('.000Z',''),
                            sc: e.channels, sn: e.note || ''
                          });
                          setEditingSwId(e.id);
                        };
                        const saveEdit = () => {
                          const start_ms = _parsePatchTime(editSwForm.ss), end_ms = _parsePatchTime(editSwForm.se);
                          if (!start_ms || !end_ms) return;
                          setPatches(p => ({ ...p, smooth_windows: p.smooth_windows.map(w => w.id===e.id ? { ...w, start_ms, end_ms, channels:editSwForm.sc, note:editSwForm.sn } : w) }));
                          setEditingSwId(null);
                        };
                        const canSave = _parsePatchTime(editSwForm.ss) && _parsePatchTime(editSwForm.se);
                        if (isEditing) return (
                          <div key={e.id} style={{background:"#0d1018",border:"1px solid #2d4060",borderRadius:4,padding:"7px 8px"}}>
                            <div style={{display:"grid",gridTemplateColumns:"50px 1fr",gap:"4px 8px",alignItems:"center",marginBottom:6}}>
                              <span style={lblS}>Start</span>
                              <input value={editSwForm.ss} onChange={ev=>setEditSwForm(f=>({...f,ss:ev.target.value}))}
                                style={{...inputS,borderColor:editSwForm.ss&&!_parsePatchTime(editSwForm.ss)?"#803030":"#2a2d3a"}}/>
                              <span style={lblS}>End</span>
                              <input value={editSwForm.se} onChange={ev=>setEditSwForm(f=>({...f,se:ev.target.value}))}
                                style={{...inputS,borderColor:editSwForm.se&&!_parsePatchTime(editSwForm.se)?"#803030":"#2a2d3a"}}/>
                              <span style={lblS}>Channels</span>
                              <select value={editSwForm.sc} onChange={ev=>setEditSwForm(f=>({...f,sc:ev.target.value}))} style={selS}>
                                <option value="both">both</option><option value="pdp">pdp only</option><option value="ts">ts only</option>
                              </select>
                              <span style={lblS}>Note</span>
                              <input value={editSwForm.sn} onChange={ev=>setEditSwForm(f=>({...f,sn:ev.target.value}))} placeholder="optional" style={inputS}/>
                            </div>
                            <div style={{display:"flex",gap:6}}>
                              <button onClick={saveEdit} disabled={!canSave} style={{...bS,color:canSave?"#7fdf9b":"#333",borderColor:canSave?"#2d6040":"#1e1e1e",fontSize:9}}>Save</button>
                              <button onClick={()=>setEditingSwId(null)} style={{...bS,fontSize:9}}>Cancel</button>
                              <button onClick={()=>{delSmooth(e.id);setEditingSwId(null);}} style={{...bS,color:"#e05",border:"1px solid #3a1520",fontSize:9,marginLeft:"auto"}}>Del</button>
                            </div>
                          </div>
                        );
                        return (
                          <div key={e.id} style={{background:"#0d0f18",border:"1px solid #1e2535",borderRadius:4,padding:"5px 8px",display:"flex",alignItems:"center",gap:6}}>
                            <div style={{flex:1,minWidth:0,cursor:"pointer"}} onClick={startEdit}>
                              <div style={{display:"flex",gap:6,marginBottom:1}}><span style={{fontSize:9,color:"#7fdf9b",fontWeight:700}}>{e.channels}</span></div>
                              <div style={{color:"#999",fontSize:10,fontVariantNumeric:"tabular-nums"}}>{_fmtPatchMs(e.start_ms)}</div>
                              <div style={{color:"#999",fontSize:10,fontVariantNumeric:"tabular-nums"}}>{_fmtPatchMs(e.end_ms)}</div>
                              {e.note&&<div style={{color:"#444",fontSize:9}}>{e.note}</div>}
                            </div>
                            <button onClick={startEdit} style={{...bS,fontSize:9,flexShrink:0}}>Edit</button>
                            <button onClick={()=>delSmooth(e.id)} style={{...bS,color:"#e05",border:"1px solid #3a1520",fontSize:9,flexShrink:0}}>Del</button>
                          </div>
                        );
                      })
                  }
                  <div style={{height:1,background:"#181a28",margin:"4px 0",flexShrink:0}}/>
                  {/* Add audit mark */}
                  <div style={{background:"#0d0f18",border:"1px solid #1e2535",borderRadius:5,padding:"8px 10px"}}>
                    <div style={{fontSize:9,color:"#9bbfdf",fontWeight:700,letterSpacing:"0.06em",marginBottom:7}}>ADD AUDIT MARK (protect from smoothing; force-classify in detect-audits)</div>
                    <div style={{display:"grid",gridTemplateColumns:"50px 1fr",gap:"5px 8px",alignItems:"center"}}>
                      <span style={lblS}>Time</span>
                      <input value={patchForm.at} onChange={e=>setPatchForm(f=>({...f,at:e.target.value}))}
                        placeholder="2019-01-03 01:38:49  or  idx:6644329"
                        style={{...inputS,borderColor:patchForm.at&&!canAddAudit?"#803030":"#2a2d3a"}}/>
                      <span style={lblS}>Channel</span>
                      <select value={patchForm.ac} onChange={e=>setPatchForm(f=>({...f,ac:e.target.value}))} style={selS}>
                        <option value="pdp">pdp</option><option value="ts">ts</option>
                      </select>
                      <span style={lblS}>Note</span>
                      <input value={patchForm.an} onChange={e=>setPatchForm(f=>({...f,an:e.target.value}))} placeholder="optional" style={inputS}/>
                    </div>
                    <button onClick={addAudit} disabled={!canAddAudit} style={{...bS,marginTop:7,color:canAddAudit?"#9bbfdf":"#333",borderColor:canAddAudit?"#2d4060":"#1e1e1e",cursor:canAddAudit?"pointer":"default"}}>+ Add</button>
                  </div>
                  {patches.audit_invalidations.length===0
                    ? <div style={{color:"#333",fontSize:10,textAlign:"center",padding:"6px 0"}}>no audit marks</div>
                    : patches.audit_invalidations.map(e=>(
                        <div key={e.id} style={{background:"#0d0f18",border:"1px solid #1e2535",borderRadius:4,padding:"5px 8px",display:"flex",alignItems:"center",gap:6}}>
                          <div style={{flex:1,minWidth:0}}>
                            <span style={{fontSize:9,color:"#9bbfdf",fontWeight:700}}>{e.channel}</span>
                            <div style={{color:"#999",fontSize:10,fontVariantNumeric:"tabular-nums",marginTop:1}}>{_fmtPatchMs(e.ms)}</div>
                            {e.note&&<div style={{color:"#444",fontSize:9}}>{e.note}</div>}
                          </div>
                          <button onClick={()=>delAudit(e.id)} style={{...bS,color:"#e05",border:"1px solid #3a1520",fontSize:9,flexShrink:0}}>Del</button>
                        </div>
                      ))
                  }
                </>}
              </div>
              {/* Footer */}
              <div style={{display:"flex",alignItems:"center",gap:6,padding:"8px 12px",borderTop:"1px solid #1a1d28",flexShrink:0,flexWrap:"wrap"}}>
                <button onClick={()=>savePatchesToServer(patches)}
                  style={{...bS,color:patchSaveStatus==='error'?"#f66":patchSaveStatus==='saved'?"#7fdf9b":"#9bbfdf",borderColor:patchSaveStatus==='error'?"#603030":patchSaveStatus==='saved'?"#2d6040":"#2a2d3a",padding:"2px 12px",fontSize:11}}>
                  {patchSaveStatus==='saving'?'Saving...':patchSaveStatus==='saved'?'Saved!':patchSaveStatus==='error'?'Error!':'Save'}
                </button>
                {[['da','detect-audits'],['sb','smooth-binary']].map(([key,script])=>{
                  const st = runStatus[key];
                  return (
                    <button key={key} disabled={!!st&&st!=='ok'&&st!=='error'} onClick={()=>{
                      setRunStatus(r=>({...r,[key]:'running'}));
                      fetch('/api/run/'+script,{method:'POST'})
                        .then(r=>r.json())
                        .then(d=>{
                          setRunStatus(r=>({...r,[key]:d.ok?'ok':'error'}));
                          if(d.ok && script==='smooth-binary'){setSmoothReport(null);setSmoothReportLoading(false);}
                          setTimeout(()=>setRunStatus(r=>({...r,[key]:null})),3000);
                        })
                        .catch(()=>{setRunStatus(r=>({...r,[key]:'error'}));setTimeout(()=>setRunStatus(r=>({...r,[key]:null})),3000);});
                    }} style={{...bS,
                      color:st==='error'?"#f66":st==='ok'?"#7fdf9b":st==='running'?"#fa0":"#9bbfdf",
                      borderColor:st==='error'?"#603030":st==='ok'?"#2d6040":st==='running'?"#604000":"#2a2d3a",
                      padding:"2px 10px",fontSize:10,cursor:st==='running'?"default":"pointer"}}>
                      {st==='running'?'Running...':st==='ok'?'Done!':st==='error'?'Error!':'Run '+script}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
