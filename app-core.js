'use strict';

function normalizeId(v) {
  return String(v == null ? '' : v)
    .replace(/[\u00A0\u200B\uFEFF]/g, ' ')
    .replace(/\s+/g, '')
    .trim()
    .toUpperCase();
}

function parseCSV(text) {
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else if (ch !== '\r') field += ch;
    }
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => !(r.length === 1 && String(r[0]).trim() === ''));
}

function parseClock(v) {
  if (v == null) return null;
  const s = String(v).toLowerCase().replace(/[^0-9:apm]/g, '');
  let ampm = null;
  if (s.indexOf('p') !== -1) ampm = 'pm';
  else if (s.indexOf('a') !== -1) ampm = 'am';
  const m = s.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  let h = +m[1];
  const mi = +m[2];
  const sec = m[3] ? +m[3] : 0;
  if (ampm === 'pm' && h !== 12) h += 12;
  if (ampm === 'am' && h === 12) h = 0;
  if (h > 23 || mi > 59 || sec > 59) return null;
  return h * 3600 + mi * 60 + sec;
}

function isTimeLike(v) { return parseClock(v) != null; }

function parseTimecode(v, fps) {
  if (v == null) return null;
  const m = String(v).trim().match(/^(\d{1,3}):(\d{2}):(\d{2})(?::(\d{1,3}))?$/);
  if (!m) return null;
  const frames = m[4] != null ? (+m[4]) / fps : 0;
  return (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) + frames;
}

function parseDurationFlexible(v, fps) {
  if (v == null || String(v).trim() === '') return null;
  const s = String(v).trim();
  const tc = parseTimecode(s, fps);
  if (tc != null) return tc;
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(s)) return parseClock(s);
  if (/^\d+(\.\d+)?$/.test(s)) return parseFloat(s);
  const iso = s.toUpperCase().match(/^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/);
  if (iso && (iso[1] || iso[2] || iso[3])) {
    return (+(iso[1] || 0)) * 3600 + (+(iso[2] || 0)) * 60 + (+(iso[3] || 0));
  }
  const hm = s.match(/^(\d+)\s*(?:h|hr|hrs|hours?)\s*(\d+)?/i);
  if (hm) return (+hm[1]) * 3600 + (hm[2] ? (+hm[2]) * 60 : 0);
  return null;
}

function fmtHMS(sec) {
  if (sec == null || !isFinite(sec)) return '--:--:--';
  const t = Math.round(sec);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const p = n => String(n).padStart(2, '0');
  return p(h) + ':' + p(m) + ':' + p(s);
}

function naturalCompare(a, b) {
  const ra = String(a).match(/(\d+|\D+)/g) || [];
  const rb = String(b).match(/(\d+|\D+)/g) || [];
  for (let i = 0; i < Math.max(ra.length, rb.length); i++) {
    const x = ra[i], y = rb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny) {
      const d = (+x) - (+y);
      if (d !== 0) return d;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

function parseMD(v) {
  const m = String(v == null ? '' : v).match(/^\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*$/);
  if (!m) return null;
  const month = +m[1], day = +m[2];
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { month, day };
}

function assetBase(id) {
  const s = normalizeId(id);
  return s.replace(/[A-Z]\d{0,2}$/, '') || s;
}

const JUNK_ID_RE = /^(PCR|AMG|TIF|EEG|UPATH|TEAMS|NA)/;

function classifyToken(v) {
  const s = normalizeId(v);
  if (!/^[A-Z][A-Z0-9]{7,}$/.test(s)) return null;
  if (JUNK_ID_RE.test(s)) return null;
  if (/^(SH|EP|SE)\d/.test(s)) return null;
  if (!/\d/.test(s)) return null;
  return s;
}

function recoverEvent(cells) {
  if (!cells || cells.length < 8) return { status: 'bad-row', recDate: null };
  const recDate = parseMD(cells[0]);
  if (!recDate) return { status: 'bad-date', recDate: null };
  const series = String(cells[2] == null ? '' : cells[2]).trim();
  const title = String(cells[3] == null ? '' : cells[3]).trim();
  let si = -1;
  const lim = Math.min(cells.length - 1, 22);
  for (let i = 4; i < lim; i++) {
    if (isTimeLike(cells[i]) && isTimeLike(cells[i + 1])) { si = i; break; }
  }
  if (si === -1) return { status: 'no-times', recDate, series, title };
  const startRaw = String(cells[si]).trim();
  const endRaw = String(cells[si + 1]).trim();
  let assetId = null;
  const winEnd = Math.min(cells.length, si + 9);
  for (let j = si + 2; j < winEnd; j++) {
    const v = normalizeId(cells[j]);
    if (/^TDA/.test(v) && classifyToken(v)) { assetId = v; break; }
  }
  if (!assetId) {
    for (let j = si + 2; j < winEnd; j++) {
      const v = classifyToken(cells[j]);
      if (v && v.indexOf('TEST_') !== 0) { assetId = v; break; }
    }
  }
  return {
    status: assetId && startRaw && endRaw ? 'ok' : 'incomplete',
    recDate, series, title,
    assetId, startRaw, endRaw
  };
}

function buildEvents(rows) {
  const events = [];
  let skipped = 0;
  for (let i = 1; i < rows.length; i++) {
    const ev = recoverEvent(rows[i]);
    if (!ev || ev.status === 'bad-row' || ev.status === 'bad-date' || ev.status === 'no-times') { skipped++; continue; }
    events.push(ev);
  }
  return { events, skipped };
}

function buildMediaMap(rows) {
  if (!rows || !rows.length) throw new Error('media.csv is empty');
  const hdr = rows[0].map(h => normalizeId(h).toLowerCase());
  const iAsset = hdr.indexOf('assetid');
  const iTitle = hdr.indexOf('title');
  const iDur = hdr.indexOf('duration');
  if (iAsset === -1 || iDur === -1) {
    throw new Error('media.csv must contain "Asset ID" and "Duration" columns. Found: ' + hdr.join(', '));
  }
  const map = new Map();
  let duplicates = 0;
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const id = normalizeId(r[iAsset]);
    if (!id) continue;
    if (map.has(id)) { duplicates++; continue; }
    map.set(id, {
      id,
      base: assetBase(id),
      title: iTitle >= 0 ? String(r[iTitle] == null ? '' : r[iTitle]).trim() : '',
      durationRaw: String(r[iDur] == null ? '' : r[iDur]).trim()
    });
  }
  const bases = new Map();
  for (const item of map.values()) {
    if (!bases.has(item.base)) bases.set(item.base, []);
    bases.get(item.base).push(item);
  }
  for (const list of bases.values()) {
    list.sort((a, b) => naturalCompare(a.id, b.id));
  }
  return { map, bases, duplicates };
}

function scheduledSeconds(startRaw, endRaw) {
  const a = parseClock(startRaw);
  const b = parseClock(endRaw);
  if (a == null || b == null) return null;
  let d = b - a;
  if (d <= 0) d += 86400;
  return d;
}

function resolveMedia(mediaResult, assetId) {
  const exact = mediaResult.map.get(assetId);
  if (exact) return { type: 'exact', items: [exact] };
  const segs = mediaResult.bases.get(assetBase(assetId));
  if (segs && segs.length && !(segs.length === 1 && segs[0].id === assetId)) {
    return { type: 'segments', items: segs };
  }
  return null;
}

function computeOverlap(mediaResult, events) {
  const eventIds = new Set(events.map(e => e.assetId).filter(Boolean));
  const exactHits = [];
  const baseHits = new Set();
  for (const id of eventIds) {
    if (mediaResult.map.has(id)) exactHits.push(id);
    else if (mediaResult.bases.has(assetBase(id))) baseHits.add(assetBase(id));
  }
  exactHits.sort(naturalCompare);
  const baseArr = Array.from(baseHits).sort(naturalCompare);
  return {
    mediaAssets: mediaResult.map.size,
    eventIds: eventIds.size,
    exactCount: exactHits.length,
    exactList: exactHits.slice(0, 40),
    baseCount: baseHits.length,
    baseList: baseArr.slice(0, 40),
    uncovered: Math.max(0, eventIds.size - new Set(exactHits.concat(baseArr.map(b => b))).size)
  };
}

function computeAll(events, mediaResult, year, month, fps) {
  const results = [];
  const stats = { scanned: events.length, inRange: 0, matched: 0, noS3: 0, incomplete: 0, billed: 0 };
  const totals = { asset: 0, scheduled: 0, taken: 0 };
  const usedIds = new Set();
  const mm = String(month).padStart(2, '0');
  for (const ev of events) {
    if (ev.recDate.month !== month) continue;
    stats.inRange++;
    const dd = String(ev.recDate.day).padStart(2, '0');
    const dateISO = year + '-' + mm + '-' + dd;
    const baseRow = { dateISO, assetId: ev.assetId, title: ev.title || ev.series || '', durationRaw: '', segs: [], assetSec: null, takenSec: null };
    const sched = scheduledSeconds(ev.startRaw, ev.endRaw);
    if (sched == null) {
      stats.incomplete++;
      results.push({ ...baseRow, schedSec: null, matchDetail: 'BAD SCHEDULE TIMES', source: 'skipped' });
      continue;
    }
    const med = ev.assetId ? resolveMedia(mediaResult, ev.assetId) : null;
    if (!med) {
      stats.noS3++;
      results.push({ ...baseRow, schedSec: sched, matchDetail: 'NOT FOUND IN S3', source: 'skipped' });
      continue;
    }
    usedIds.add(med.items[0].id);
    let segs = med.items.map(it => {
      const sec = parseDurationFlexible(it.durationRaw, fps);
      const label = it.id.slice(ev.assetId.length) || it.id;
      return { id: it.id, label, sec, title: it.title };
    });
    segs.sort((a, b) => naturalCompare(a.label, b.label));
    const valid = segs.filter(s => s.sec != null);
    let assetSec = null;
    let matchDetail = '';
    if (valid.length) {
      valid.forEach(s => usedIds.add(s.id));
      assetSec = valid.reduce((a, s) => a + s.sec, 0);
      if (med.type === 'exact') matchDetail = 'EXACT';
      else if (valid.length === 1) matchDetail = 'SINGLE SEGMENT (' + valid[0].label + ')';
      else matchDetail = 'SEG-' + valid.length + ' (' + valid.map(s => s.label).join('+') + ')';
    } else {
      stats.noS3++;
      results.push({ dateISO, assetId: ev.assetId, title: ev.title || ev.series || '', durationRaw: '', segs: [], matchDetail: 'UNREADABLE DURATION', assetSec: null, schedSec: sched, takenSec: null, source: 'skipped' });
      continue;
    }
    let taken, source;
    if (assetSec > sched) { taken = assetSec; source = 'asset'; }
    else if (sched > assetSec) { taken = sched; source = 'scheduled'; }
    else { taken = sched; source = 'tie'; }
    stats.matched++;
    stats.billed++;
    totals.asset += assetSec;
    totals.scheduled += sched;
    totals.taken += taken;
    results.push({
      dateISO,
      assetId: ev.assetId,
      title: med.items[0].title || ev.title || ev.series || '',
      durationRaw: med.items[0].durationRaw,
      segs,
      matchDetail,
      assetSec, schedSec: sched, takenSec: taken, source
    });
  }
  results.sort((a, b) => a.dateISO < b.dateISO ? -1 : a.dateISO > b.dateISO ? 1 : (a.assetId < b.assetId ? -1 : 1));
  return { results, stats, totals, usedIds };
}

function computeExtras(mediaResult, usedIds) {
  const extras = [];
  for (const item of mediaResult.map.values()) {
    if (!usedIds.has(item.id)) extras.push(item);
  }
  extras.sort((a, b) => naturalCompare(a.id, b.id));
  return extras;
}

function buildCSV(results, totals, monthName, year) {
  const esc = v => {
    v = String(v == null ? '' : v);
    return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  };
  const lines = [];
  lines.push(['Date', 'Asset ID', 'Asset Name', 'Asset Duration (S3)', 'Scheduled Duration', 'Taken Duration', 'Taken From', 'S3 Match Detail'].map(esc).join(','));
  for (const r of results) {
    const skipped = r.source === 'skipped';
    lines.push([
      r.dateISO,
      r.assetId || '',
      r.title,
      r.assetSec != null ? fmtHMS(r.assetSec) : '—',
      r.schedSec != null ? fmtHMS(r.schedSec) : '—',
      skipped ? 'SKIPPED' : fmtHMS(r.takenSec),
      skipped ? 'SKIPPED' : (r.source === 'tie' ? 'EQUAL' : r.source.toUpperCase()),
      r.matchDetail
    ].map(esc).join(','));
  }
  lines.push(['TOTAL (' + monthName + ' ' + year + ')', '', '', fmtHMS(totals.asset), fmtHMS(totals.scheduled), fmtHMS(totals.taken), '', ''].map(esc).join(','));
  return lines.join('\r\n') + '\r\n';
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    normalizeId, parseCSV, parseClock, isTimeLike, parseTimecode, parseDurationFlexible,
    fmtHMS, naturalCompare, parseMD, assetBase, recoverEvent, buildEvents, buildMediaMap,
    scheduledSeconds, computeOverlap, computeAll, computeExtras, buildCSV
  };
}
