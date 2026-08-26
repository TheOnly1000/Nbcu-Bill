export function normalizeId(v) {
  return String(v == null ? '' : v)
    .replace(/[\u00A0\u200B\uFEFF]/g, ' ')
    .replace(/\s+/g, '')
    .trim()
    .toUpperCase();
}

export function parseCSV(text) {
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

export function parseClock(v) {
  if (v == null) return null;
  const s = String(v).toLowerCase().replace(/[^0-9:apm]/g, '');
  let ampm = null;
  if (s.includes('p')) ampm = 'pm';
  else if (s.includes('a')) ampm = 'am';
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

export function isTimeLike(v) { return parseClock(v) != null; }

export function parseTimecode(v, fps) {
  if (v == null) return null;
  const m = String(v).trim().match(/^(\d{1,3}):(\d{2}):(\d{2})(?::(\d{1,3}))?$/);
  if (!m) return null;
  const frames = m[4] != null ? (+m[4]) / fps : 0;
  return (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) + frames;
}

export function parseDurationFlexible(v, fps) {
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

export function fmtHMS(sec) {
  if (sec == null || !isFinite(sec)) return '--:--:--';
  const t = Math.round(sec);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const p = n => String(n).padStart(2, '0');
  return `${p(h)}:${p(m)}:${p(s)}`;
}

export function parseMD(v) {
  const m = String(v == null ? '' : v).match(/^\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*$/);
  if (!m) return null;
  const month = +m[1], day = +m[2];
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { month, day };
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

export function assetBase(id) {
  const s = normalizeId(id);
  return s.replace(/[A-Z]\d{0,2}$/, '') || s;
}

export function recoverEvent(cells) {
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
      if (v && !v.startsWith('TEST_')) { assetId = v; break; }
    }
  }
  return {
    status: assetId && startRaw && endRaw ? 'ok' : 'incomplete',
    recDate, series, title,
    assetId, startRaw, endRaw
  };
}

export function buildEvents(rows) {
  const events = [];
  let skipped = 0;
  for (let i = 1; i < rows.length; i++) {
    const ev = recoverEvent(rows[i]);
    if (!ev || ['bad-row', 'bad-date', 'no-times'].includes(ev.status)) { skipped++; continue; }
    events.push(ev);
  }
  return { events, skipped };
}

export function buildMedia(rows) {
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

function resolveMedia(media, assetId) {
  const exact = media.map.get(assetId);
  if (exact) return { type: 'exact', items: [exact] };
  const segs = media.bases.get(assetBase(assetId));
  if (segs && segs.length && !(segs.length === 1 && segs[0].id === assetId)) {
    return { type: 'segments', items: segs };
  }
  return null;
}

export function computeOverlap(media, events) {
  const eventIds = new Set(events.map(e => e.assetId).filter(Boolean));
  const exactHits = [];
  const baseHits = new Set();
  const mediaBases = new Set(media.bases.keys());
  for (const id of eventIds) {
    if (media.map.has(id)) exactHits.push(id);
    else if (mediaBases.has(assetBase(id))) baseHits.add(assetBase(id));
  }
  return {
    mediaAssets: media.map.size,
    eventIds: eventIds.size,
    exactCount: exactHits.length,
    exactList: exactHits.slice(0, 25),
    baseBases: [...baseHits].slice(0, 25),
    baseCount: baseHits.size
  };
}

export function computeAll(events, media, year, month, fps) {
  const results = [];
  const stats = { scanned: events.length, inRange: 0, matched: 0, unmatched: 0, incomplete: 0, billed: 0 };
  const totals = { asset: 0, scheduled: 0, taken: 0 };
  const mm = String(month).padStart(2, '0');
  for (const ev of events) {
    if (ev.recDate.month !== month) continue;
    stats.inRange++;
    const dd = String(ev.recDate.day).padStart(2, '0');
    const dateISO = `${year}-${mm}-${dd}`;
    const sched = scheduledSeconds(ev.startRaw, ev.endRaw);
    if (sched == null) { stats.incomplete++; continue; }
    const med = ev.assetId ? resolveMedia(media, ev.assetId) : null;
    let assetSec = null;
    let segs = null;
    let matchDetail = '';
    if (med) {
      segs = med.items.map(it => {
        let sec = parseDurationFlexible(it.durationRaw, fps);
        const label = it.id.slice(ev.assetId.length) || it.id;
        return { id: it.id, label, sec, title: it.title };
      });
      const valid = segs.filter(s => s.sec != null);
      if (valid.length) {
        assetSec = valid.reduce((a, s) => a + s.sec, 0);
        matchDetail = med.type === 'exact'
          ? 'EXACT'
          : `SUM OF ${valid.length} SEGMENTS (${valid.map(s => s.label).join('+')})`;
      } else {
        segs = null;
        matchDetail = 'UNREADABLE DURATION';
      }
    } else {
      matchDetail = 'NOT IN MEDIA';
    }
    let taken, source;
    if (assetSec == null) {
      taken = sched; source = 'scheduled';
      stats.unmatched++;
    } else if (assetSec > sched) {
      taken = assetSec; source = 'asset';
      stats.matched++;
    } else if (sched > assetSec) {
      taken = sched; source = 'scheduled';
      stats.matched++;
    } else {
      taken = sched; source = 'tie';
      stats.matched++;
    }
    stats.billed++;
    totals.asset += assetSec || 0;
    totals.scheduled += sched;
    totals.taken += taken;
    results.push({
      dateISO,
      assetId: ev.assetId,
      title: (med && med.items[0].title) || ev.title || ev.series || '',
      durationRaw: med ? med.items[0].durationRaw : '',
      segs,
      matchDetail,
      assetSec, schedSec: sched, takenSec: taken, source
    });
  }
  results.sort((a, b) => a.dateISO < b.dateISO ? -1 : a.dateISO > b.dateISO ? 1 : (a.assetId < b.assetId ? -1 : 1));
  return { results, stats, totals };
}

export function buildCSV(results, totals, monthName, year) {
  const esc = v => {
    v = String(v == null ? '' : v);
    return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  };
  const lines = [];
  lines.push(['Date', 'Asset ID', 'Asset Name', 'Asset Duration (S3)', 'Scheduled Duration', 'Taken Duration', 'Taken From', 'S3 Match Detail'].map(esc).join(','));
  for (const r of results) {
    lines.push([
      r.dateISO,
      r.assetId || '',
      r.title,
      r.assetSec != null ? fmtHMS(r.assetSec) : 'N/A',
      fmtHMS(r.schedSec),
      fmtHMS(r.takenSec),
      r.source === 'tie' ? 'EQUAL' : r.source.toUpperCase(),
      r.matchDetail
    ].map(esc).join(','));
  }
  lines.push([`TOTAL (${monthName} ${year})`, '', '', fmtHMS(totals.asset), fmtHMS(totals.scheduled), fmtHMS(totals.taken), '', ''].map(esc).join(','));
  return lines.join('\r\n') + '\r\n';
}
