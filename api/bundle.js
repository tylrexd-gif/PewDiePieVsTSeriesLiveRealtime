const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const DATA_DIR = path.join(process.cwd(), 'app', 'dist', 'data');

function read(file) {
  return fs.readFileSync(path.join(DATA_DIR, file), 'utf8');
}

function parseNum(s) {
  if (s == null || s.trim() === '') return null;
  return parseFloat(s.replace(/[",\s+]/g, '').replace(/,/g, ''));
}

function parseDate(s) {
  const clean = s.trim().replace(/:$/, '');
  const [datePart, timePart] = clean.split(' ');
  const hr = timePart ? parseInt(timePart) : 0;
  if (datePart.includes('-')) {
    const [yr, mo, dy] = datePart.split('-').map(Number);
    return Date.UTC(yr, mo - 1, dy, hr, 0, 0);
  }
  const [mo, dy, yr] = datePart.split('/').map(Number);
  return Date.UTC(yr, mo - 1, dy, hr, 0, 0);
}

function parseSimpleSheet(text) {
  return text.trim().split('\n').slice(1).map(line => {
    const cols = [];
    let cur = '', inQ = false;
    for (const ch of line) {
      if (ch === '"') { inQ = !inQ; }
      else if (ch === ',' && !inQ) { cols.push(cur); cur = ''; }
      else cur += ch;
    }
    cols.push(cur);
    return [parseDate(cols[0]), parseNum(cols[1]) ?? 0];
  });
}

function parseRealDataAudits(text) {
  return text.trim().split('\n').slice(1).filter(Boolean).map(line => {
    const cols = line.split('\t');
    return { ms: +cols[0], channel: cols[2], type: cols[3], magnitude: +cols[4], minute_total: +cols[5] };
  });
}

// Scenario export audits CSV: timestamp_ms,datetime_utc,channel,delta (Scenario clock).
function parseAltAudits(text) {
  return text.trim().split('\n').slice(1).filter(Boolean).map(line => {
    const cols = line.split(',');
    return { ms: +cols[0], channel: cols[2], delta: +cols[3] };
  });
}

// PVT Real Data Hourly.csv -> [ms, pdp, ts]: history for the 100M mode's long lookbacks.
// Only its 30 days before Aug 18 are ever read.
function parseM100History(text) {
  return text.trim().split('\n').slice(1).map(line => {
    const m = line.match(/^([^,]+),"?([\d,]+)"?,"?([\d,]+)"?/);
    return m && [parseDate(m[1]), parseNum(m[2]), parseNum(m[3])];
  }).filter(r => r && r[0] >= Date.UTC(2019, 6, 18));
}

// First and last sample time of a packed PVD1 file (header startMs + (n-1) * stepMs: US Eastern labelled as UTC),
// from the first gzip block only; nulls if unreadable.
function pvdRange(file) {
  try {
    const fd = fs.openSync(file, 'r'), head = Buffer.alloc(65536);
    const got = fs.readSync(fd, head, 0, head.length, 0);
    fs.closeSync(fd);
    const raw = zlib.gunzipSync(head.subarray(0, got), { finishFlush: zlib.constants.Z_SYNC_FLUSH });
    if (raw.length < 20 || raw.toString('latin1', 0, 4) !== 'PVD1') return { start: null, end: null };
    const start = Number(raw.readBigInt64LE(4));
    return { start, end: start + (raw.readInt32LE(16) - 1) * raw.readInt32LE(12) };
  } catch (e) { return { start: null, end: null }; }
}

function altDatasets() {
  let files = [];
  try { files = fs.readdirSync(DATA_DIR); } catch (e) { return []; }
  const out = [];
  for (const f of files) {
    const m = f === 'scenario-pdp-ts.pvd.gz' ? [f, ''] : f.match(/^scenario-(.+)-pdp-ts\.pvd\.gz$/);
    if (!m) continue;
    const id = m[1], audits = id ? `scenario-${id}-pdp-ts-audits.csv` : 'scenario-pdp-ts-audits.csv';
    let a = [];
    try { a = parseAltAudits(read(audits)); } catch (e) { a = []; }
    out.push({ id, file: f, audits: a, ...pvdRange(path.join(DATA_DIR, f)) });
  }
  return out.sort((x, y) => (x.id === '') - (y.id === '') || x.id.localeCompare(y.id));
}

function buildDataBundle() {
  const data = {
    H: [],
    audits: [],
    REAL_AUDITS: (() => {
      try { return parseRealDataAudits(read('real_data_audits.tsv')); }
      catch (e) { return []; }
    })(),
    SBD_REAL: (() => {
      try { return parseSimpleSheet(read('SB Daily Real.csv')); }
      catch (e) { return []; }
    })(),
    FTVD_REAL: (() => {
      try { return parseSimpleSheet(read('FTV Daily Real.csv')); }
      catch (e) { return []; }
    })(),
    // Real-data extension audits (May 1 - Jun 30), same CSV format as the Scenario export's.
    EXT_AUDITS: (() => {
      try { return parseAltAudits(read('real-pdp-ts-audits.csv')); }
      catch (e) { return []; }
    })(),
    // Real-data extension's sample range: the real timeline ends where this file ends.
    EXT_RANGE: pvdRange(path.join(DATA_DIR, 'real-pdp-ts.pvd.gz')),
    // Alt Scenario datasets (used only when the AltScen flag is on): [{ id, file, audits }] per packed Scenario
    // export, scenario-<id>-pdp-ts.pvd.gz with scenario-<id>-pdp-ts-audits.csv; id '' is the unnamed older export.
    ALT_DATASETS: altDatasets(),
    SB_ALT: (() => {
      try { return parseSimpleSheet(read('SB_Alt.csv')); }
      catch (e) { return []; }
    })(),
    FTV_ALT: (() => {
      try { return parseSimpleSheet(read('FTV_Alt.csv')); }
      catch (e) { return []; }
    })(),
    M100_HIST: (() => {
      try { return parseM100History(read('PVT Real Data Hourly.csv')); }
      catch (e) { return []; }
    })(),
    M100_AUDITS: (() => {
      try { return parseRealDataAudits(read('m100_audits.tsv')); }
      catch (e) { return []; }
    })(),
    YT_MUSIC_D: (() => {
      try { return parseSimpleSheet(read('YT_MUSIC_D.csv')); }
      catch (e) { return []; }
    })(),
    SLOWLY_H: (() => {
      try { return parseSimpleSheet(read('SLOWLY_H.csv')); }
      catch (e) { return []; }
    })(),
    MANUAL_PATCHES: { invalidated_audits: [], invalidated_ids: [], audit_invalidations: [], smooth_windows: [] },
    ESTIMATED_SPANS: (() => {
      try { return JSON.parse(read('estimated_spans.json')); }
      catch (e) { return { pdp: [], ts: [] }; }
    })(),
  };
  return `window.__DATA = ${JSON.stringify(data)};`;
}

module.exports = function handler(req, res) {
  try {
    const bundle = buildDataBundle();
    res.setHeader('Content-Type', 'application/javascript');
    res.status(200).send(bundle);
  } catch (e) {
    res.status(500).send('Error: ' + e.message);
  }
};
