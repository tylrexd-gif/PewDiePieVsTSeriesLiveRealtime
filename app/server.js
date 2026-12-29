// Local HTTP server - serves the app + reads CSVs on every /data/bundle.js request.
// Run: node server.js  (from app/ folder)
import http from 'http';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { exec } from 'child_process';
import { packIfStale } from './scripts/pack-bin.mjs';
import { PACK_JOBS } from './scripts/pack-jobs.mjs';
import { freePort } from './scripts/free-port.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, 'dist');
const PATCHES_PATH = path.join(ROOT, 'data', 'manual_patches.json');

// --data flag: serve only the data/API routes on port 8081 for use with `vite dev`.
// Without the flag: full static server + Chrome launch on port 8180 (production mode). Scenario Live starts at
// 8080; browser settings are stored per port, so separate ports keep each app's settings with both open.
const DATA_ONLY = process.argv.includes('--data');
const PORT = process.env.PORT ? parseInt(process.env.PORT) : DATA_ONLY ? 8081 : 8180;

// The app loads the packed (.pvd.gz) per-second files; the .bin files are the local
// masters. Re-pack any master that is newer than its packed copy (e.g. a fresh
// Scenario export dropped in as scenario-<dataset>-pdp-ts.bin), so the app never sees stale data.
for (const [bin, packed, startMs, patches = []] of PACK_JOBS) {
  try {
    const r = packIfStale(path.join(ROOT, 'data', bin), path.join(ROOT, 'data', packed), startMs, patches);
    if (r) console.log(`Packed ${bin} -> ${packed}: ${(r.inBytes / 1e6).toFixed(1)} MB -> ${(r.outBytes / 1e6).toFixed(1)} MB`);
  } catch (e) { console.error(`Could not pack ${bin}: ${e.message}`); }
}


const MIME = {
  '.html': 'text/html', '.js': 'application/javascript',
  '.css': 'text/css',   '.jpg': 'image/jpeg',
  '.png': 'image/png',  '.csv': 'text/csv',
  '.ttf': 'font/ttf',   '.woff2': 'font/woff2',
  '.bin': 'application/octet-stream',
};

// ── parsers ───────────────────────────────────────────────────────────────────
function parseNum(s) {
  if (s == null || s.trim() === '') return null;
  return parseFloat(s.replace(/[",\s+]/g, '').replace(/,/g, ''));
}

function parseDate(s) {
  // "MM/DD/YYYY HH:00", "M/D/YYYY H:00:" or "YYYY-MM-DD"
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


// Simple datetime,value CSVs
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


function read(file) { return fs.readFileSync(path.join(ROOT, 'data', file), 'utf8'); }

// real_data_audits.tsv columns: ms, datetime, channel, type, magnitude, raw_growth, baseline, z_score
// cols: ms, datetime, channel, type, magnitude, minute_total, baseline, organic_n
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
  try { files = fs.readdirSync(path.join(ROOT, 'data')); } catch (e) { return []; }
  const out = [];
  for (const f of files) {
    const m = f === 'scenario-pdp-ts.pvd.gz' ? [f, ''] : f.match(/^scenario-(.+)-pdp-ts\.pvd\.gz$/);
    if (!m) continue;
    const id = m[1], audits = id ? `scenario-${id}-pdp-ts-audits.csv` : 'scenario-pdp-ts-audits.csv';
    let a = [];
    try { a = parseAltAudits(read(audits)); } catch (e) { a = []; }
    out.push({ id, file: f, audits: a, ...pvdRange(path.join(ROOT, 'data', f)) });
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
    EXT_RANGE: pvdRange(path.join(ROOT, 'data', 'real-pdp-ts.pvd.gz')),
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
    MANUAL_PATCHES: (() => {
      try { return JSON.parse(fs.readFileSync(PATCHES_PATH, 'utf8')); }
      catch (e) { return { invalidated_audits: [], invalidated_ids: [], audit_invalidations: [], smooth_windows: [] }; }
    })(),
    ESTIMATED_SPANS: (() => {
      try { return JSON.parse(read('estimated_spans.json')); }
      catch (e) { return { pdp: [], ts: [] }; }
    })(),
  };
  return `window.__DATA = ${JSON.stringify(data)};`;
}

// ── Heartbeat watchdog ────────────────────────────────────────────────────────
let lastPing = null;
let watchdog = null;
function startWatchdog() {
  if (watchdog) return;
  watchdog = setInterval(() => {
    if (Date.now() - lastPing > 120000) {
      console.log('Browser closed — shutting down.');
      process.exit(0);
    }
  }, 5000);
}

// ── HTTP server ───────────────────────────────────────────────────────────────
const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];

  if (url === '/ping') {
    lastPing = Date.now();
    startWatchdog();
    res.writeHead(200);
    res.end('ok');
    return;
  }

  if (url.startsWith('/api/run/')) {
    const script = url.slice(9); // 'detect-audits' or 'smooth-binary'
    const allowed = new Set(['detect-audits', 'smooth-binary']);
    if (!allowed.has(script)) { res.writeHead(400); res.end('unknown script'); return; }
    const scriptPath = path.join(__dirname, '..', 'helper', script + '.js');
    exec(`node "${scriptPath}"`, { cwd: path.join(__dirname, '..'), maxBuffer: 10 * 1024 * 1024, timeout: 300000 }, (err, stdout, stderr) => {
      const out = (stdout + (stderr ? '\n' + stderr : '')).trim();
      res.writeHead(err ? 500 : 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: !err, out }));
    });
    return;
  }

  if (url === '/api/manual-patches') {
    if (req.method === 'POST') {
      let body = '';
      req.on('data', d => { body += d; });
      req.on('end', () => {
        try {
          JSON.parse(body);
          fs.writeFileSync(PATCHES_PATH, body, 'utf8');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end('{"ok":true}');
        } catch (e) {
          res.writeHead(400);
          res.end('Bad JSON: ' + e.message);
        }
      });
    } else {
      try {
        const data = fs.existsSync(PATCHES_PATH)
          ? fs.readFileSync(PATCHES_PATH, 'utf8')
          : '{"invalidated_audits":[],"invalidated_ids":[],"audit_invalidations":[],"smooth_windows":[]}';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(data);
      } catch (e) {
        res.writeHead(500); res.end('error');
      }
    }
    return;
  }

  if (url === '/data/bundle.js') {
    try {
      const bundle = buildDataBundle();
      res.writeHead(200, { 'Content-Type': 'application/javascript' });
      res.end(bundle);
    } catch (e) {
      console.error('CSV parse error:', e.message);
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('CSV read error: ' + e.message);
    }
    return;
  }

  if (DATA_ONLY) {
    if (url.startsWith('/data/')) {
      const filePath = path.join(ROOT, 'data', decodeURIComponent(url.slice(6)));
      fs.readFile(filePath, (err, data) => {
        if (err) { res.writeHead(404); res.end('Not found'); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream', 'Content-Length': data.length });
        res.end(data);
      });
    } else {
      res.writeHead(404); res.end('Not found');
    }
    return;
  }

  // Mode paths (/live, /100m, a scenario's /<slug> such as /aleksander, in any combination) serve the same app;
  // /<mode>/<file> maps to /<file>. A mode segment is any plain lowercase name other than the data and asset folders.
  const pageUrl = url.replace(/^(\/(?!(?:data|assets|api)(?:\/|$))[a-z0-9-]+)+(?=\/|$)/, '') || '/';
  const filePath = path.join(ROOT, decodeURIComponent(pageUrl === '/' ? 'index.html' : pageUrl));
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream', 'Content-Length': data.length });
    res.end(data);
  });
});

// Starts on the first free port from PORT up, so another app's window is never opened by mistake.
const listenFrom = async (from) => {
  const port = await freePort(from);
  if (port !== from) console.warn(`Port ${from} in use, using ${port}.`);
  _tryPort = port;
  server.listen(port);
};
let _tryPort = PORT;
// The port was taken between the check and the listen.
server.on('error', e => {
  if (e.code === 'EADDRINUSE') listenFrom(_tryPort + 1);
  else throw e;
});
listenFrom(PORT);

server.on('listening', () => {
  const actualPort = server.address().port;
  if (DATA_ONLY) {
    console.log(`\nData server running at http://localhost:${actualPort}`);
    console.log('Now run `npm run dev` in another terminal.\n');
    return;
  }
  const url = `http://localhost:${actualPort}`;
  console.log(`\nPVT Live running at ${url}`);
  console.log('Views: SocialBlade | Flare | Dashboard — switch via VIEW buttons in control bar');
  console.log('Play/Pause: spacebar or play button | Reverse: back arrow button');
  console.log('Speed: dropdown (Realtime or 1 Min/s) + multiplier slider');
  console.log('Seek: arrow keys or click the timeline scrubber\n');
  exec(`start "" chrome --app=${url} --user-data-dir=%TEMP%\\ScenarioChrome --no-first-run --disable-sync --disable-extensions`);
});

// Die automatically if run non-interactively (e.g. from Claude's test harness)
if (!DATA_ONLY && !process.stdin.isTTY) {
  setTimeout(() => process.exit(0), 3000);
}
