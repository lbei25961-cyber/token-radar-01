// Local gate self-check for the token-radar-01 entry: implements the seven gate rows of the kit's
// RULES.txt against an output directory, plus a few extra hygiene checks. Dev tooling only; the
// program/v1 scorer on the server is the real gate.
//
//   node check-gate.mjs <output-dir> <snapshot.json>

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildDossier } from './vendor/makefun-board.ts';

const out = process.argv[2];
const snapFile = process.argv[3];
if (!out || !snapFile) {
  console.error('usage: node check-gate.mjs <output-dir> <snapshot.json>');
  process.exit(2);
}
const snapshot = JSON.parse(readFileSync(snapFile, 'utf8'));
const results = [];
function row(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  ${detail}`);
}
const PLAIN_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function walk(dir, base = dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) {
      if (name.startsWith('.')) acc.push({ path, dotDir: true });
      walk(path, base, acc);
    } else acc.push({ path, name, size: st.size, isFile: st.isFile() });
  }
  return acc;
}

// ---- 1. dashboard_files
{
  const dir = join(out, 'dashboard');
  const files = existsSync(dir) ? walk(dir) : [];
  const problems = [];
  if (!existsSync(join(dir, 'index.html'))) problems.push('no index.html');
  if (!files.some((f) => f.name && f.name.endsWith('.css'))) problems.push('no .css file');
  if (!files.some((f) => f.name && f.name.endsWith('.js'))) problems.push('no .js file');
  if (files.length > 400) problems.push(`${files.length} files over the 400 cap`);
  const total = files.reduce((s, f) => s + (f.size || 0), 0);
  if (total > 4_194_304) problems.push(`${total} bytes over the 4 MiB cap`);
  for (const f of files) {
    if (f.dotDir) problems.push(`dot directory at ${f.path}`);
    if (f.name && !PLAIN_NAME.test(f.name)) problems.push(`bad file name ${f.name}`);
  }
  for (const f of files) {
    if (!f.name) continue;
    const text = readFileSync(f.path, 'utf8');
    if (f.name.endsWith('.css') && /https?:\/\//.test(text)) problems.push(`${f.name}: a CSS file names a network address`);
    if (f.name.endsWith('.html') && /=\s*["'][^"']*https?:\/\//.test(text)) problems.push(`${f.name}: an HTML attribute names a network address`);
    if (f.name.endsWith('.js') && /(?:import\s*\(|from\s+|require\s*\(|import\s+)["']https?:\/\//.test(text)) problems.push(`${f.name}: a JS import names a network address`);
  }
  row('dashboard_files', problems.length === 0, problems.length ? problems[0] : `${files.length} files, ${total} bytes, index.html + css + js present, no network address in any attribute, CSS file or JS import`);
}

// ---- 2/3/4/5. board rows
const boardPath = join(out, 'board.json');
const boardBytes = statSync(boardPath).size;
const board = JSON.parse(readFileSync(boardPath, 'utf8'));
const rows = Array.isArray(board) ? board : board.rows;
const slugSet = new Set(snapshot.protocols.map((p) => p.slug));
{
  const problems = [];
  if (!Array.isArray(rows)) problems.push('rows is not an array');
  else {
    if (rows.length < 100 || rows.length > 4000) problems.push(`${rows.length} rows outside 100..4000`);
    if (boardBytes > 8 * 1024 * 1024) problems.push(`board.json is ${boardBytes} bytes, over 8 MiB`);
    for (const r of rows) {
      if (!slugSet.has(r.slug)) { problems.push(`invented slug ${r.slug}`); break; }
      if (typeof r.name !== 'string' || r.name.length === 0) { problems.push(`${r.slug}: empty name`); break; }
      if (!Number.isInteger(r.rank) || r.rank <= 0) { problems.push(`${r.slug}: bad rank`); break; }
      if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) { problems.push(`${r.slug}: bad implied value`); break; }
      if (!Array.isArray(r.farm_steps)) { problems.push(`${r.slug}: farm_steps not an array`); break; }
    }
  }
  row('board_file', problems.length === 0, problems.length ? problems[0] : `${rows.length} rows, ${boardBytes} bytes, every slug one of the snapshot's ${slugSet.size} protocols`);
}
{
  const byRank = [...rows].sort((a, b) => a.rank - b.rank);
  let detail = 'ranks are exactly 1..N and implied value never rises as rank ascends';
  let pass = byRank.every((r, i) => r.rank === i + 1);
  if (!pass) detail = 'ranks are not exactly 1..N once each';
  if (pass) {
    for (let i = 1; i < byRank.length; i++) {
      if (byRank[i].implied_value_usd > byRank[i - 1].implied_value_usd) { pass = false; detail = `rank ${byRank[i].rank} outvalues rank ${byRank[i - 1].rank}`; break; }
    }
  }
  if (pass && byRank.length >= 2 && byRank[0].implied_value_usd === byRank[byRank.length - 1].implied_value_usd) { pass = false; detail = 'all rows share one implied value'; }
  row('sorted_by_value', pass, detail);
}
{
  const have = new Set(rows.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !have.has(s));
  row('coverage', missing.length === 0, missing.length ? `missing ${missing.length}: ${missing.slice(0, 5).join(', ')}` : `all ${snapshot.watchlist.length} watchlist slugs are on the board`);
}
{
  let detail = 'every row holds 3..12 steps of 20..600 trimmed characters';
  let pass = true;
  let minLen = Infinity, maxLen = 0, minSteps = Infinity, maxSteps = 0;
  for (const r of rows) {
    minSteps = Math.min(minSteps, r.farm_steps.length);
    maxSteps = Math.max(maxSteps, r.farm_steps.length);
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) { pass = false; detail = `${r.slug} has ${r.farm_steps.length} steps`; break; }
    for (const s of r.farm_steps) {
      const t = typeof s === 'string' ? s.trim().length : -1;
      minLen = Math.min(minLen, t); maxLen = Math.max(maxLen, t);
      if (t < 20 || t > 600) { pass = false; detail = `${r.slug} has a step of ${t} characters`; break; }
    }
    if (!pass) break;
  }
  row('farm_steps', pass, pass ? `${detail} (steps per row ${minSteps}..${maxSteps}, step length ${minLen}..${maxLen})` : detail);
}

// ---- 6. screenshots
function imageSize(path) {
  const b = readFileSync(path);
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50) {
    return { kind: 'PNG', width: b.readUInt32BE(16), height: b.readUInt32BE(20), whole: b.length >= 12 && b.readUInt32BE(b.length - 8) === 0x49454e44 };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let at = 2;
    while (at + 9 < b.length) {
      if (b[at] !== 0xff) break;
      const marker = b[at + 1];
      const len = b.readUInt16BE(at + 2);
      if (marker === 0xc0 || marker === 0xc2) return { kind: 'JPEG', width: b.readUInt16BE(at + 7), height: b.readUInt16BE(at + 5), whole: b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9 };
      at += 2 + len;
    }
  }
  return null;
}
{
  const dir = join(out, 'screenshots');
  const names = existsSync(dir) ? readdirSync(dir).filter((n) => !n.startsWith('.')) : [];
  const problems = [];
  if (names.length < 3 || names.length > 4) problems.push(`${names.length} screenshots, outside 3..4`);
  const dims = [];
  for (const n of names) {
    if (!PLAIN_NAME.test(n)) problems.push(`${n}: bad name`);
    const size = statSync(join(dir, n)).size;
    if (size > 524_288) problems.push(`${n}: ${size} bytes over 512 KiB`);
    const img = imageSize(join(dir, n));
    if (!img) problems.push(`${n}: not a whole PNG or JPEG`);
    else {
      dims.push(`${n} ${img.width}x${img.height} ${size}B`);
      const long = Math.max(img.width, img.height), short = Math.min(img.width, img.height);
      if (long > 1440) problems.push(`${n}: long side ${long} over 1440`);
      if (short < 800) problems.push(`${n}: short side ${short} under 800`);
    }
  }
  row('screenshots', problems.length === 0, problems.length ? problems[0] : dims.join('; '));
}

// ---- 7. dossier_matches
{
  const written = readFileSync(join(out, 'dossier.json'));
  const rebuiltPlain = Buffer.from(buildDossier(out, { text_max_bytes: 65_536 }));
  const rebuiltCapped = Buffer.from(buildDossier(out, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));
  const samePlain = written.equals(rebuiltPlain);
  const sameCapped = written.equals(rebuiltCapped);
  const pass = (samePlain || sameCapped) && written.length <= 1_572_864;
  row('dossier_matches', pass, `dossier.json is ${written.length} bytes (cap 1.5 MiB); rebuild with text cap only: ${samePlain ? 'byte-identical' : 'DIFFERS'}; rebuild with gate caps: ${sameCapped ? 'byte-identical' : 'DIFFERS'}`);
}

// ---- extras
{
  const dir = join(out, 'dashboard');
  const files = walk(dir);
  const total = files.reduce((s, f) => s + (f.size || 0), 0);
  row('extra_dashboard_source_size', total <= 65_536, `dashboard source totals ${total} bytes against the dossier text cap of 65,536`);
}
{
  const src = readFileSync(new URL('./main.ts', import.meta.url), 'utf8') + readFileSync(new URL('./lib/model.ts', import.meta.url), 'utf8');
  const imports = [...src.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
  const bad = imports.filter((i) => !i.startsWith('node:') && !i.startsWith('./') && !i.startsWith('../'));
  row('extra_stdlib_only', bad.length === 0, `imports: ${[...new Set(imports)].join(', ')}`);
  row('extra_no_clock_no_random', !/Date\.now|Math\.random/.test(src), 'no Date.now or Math.random in main.ts or lib/model.ts');
}

const failed = results.filter((r) => !r.pass);
console.log(failed.length === 0 ? `\nALL ${results.length} CHECKS PASS` : `\n${failed.length} CHECK(S) FAILED`);
process.exit(failed.length === 0 ? 0 : 1);
