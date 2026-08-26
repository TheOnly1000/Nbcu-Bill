'use strict';
const $ = id => document.getElementById(id);
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];

const escapeHtml = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));

let mediaData = null, eventsData = null, lastRun = null, lastExtras = [];
let skipFlag = false, lineId = 0, toastTimer = null, speedMode = 'normal';
let uplBusy = false;
const logBuf = [];
const RING_C = 2 * Math.PI * 26;

function fmtBytes(n) {
  if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
  if (n >= 1024) return (n / 1024).toFixed(0) + ' KB';
  return n + ' B';
}

function showOverlay(name, total) {
  $('uplName').textContent = name;
  $('uplSize').textContent = fmtBytes(total);
  $('uplStage').textContent = 'Reading file…';
  $('uplPct').textContent = '0%';
  $('uplRingFg').style.strokeDashoffset = RING_C;
  $('uplBar').style.width = '0%';
  $('uplOverlay').hidden = false;
  uplBusy = true;
}

function setProgress(frac, stage) {
  const p = Math.max(0, Math.min(1, frac));
  $('uplRingFg').style.strokeDashoffset = RING_C * (1 - p);
  $('uplPct').textContent = Math.round(p * 100) + '%';
  $('uplBar').style.width = (p * 100).toFixed(1) + '%';
  if (stage) $('uplStage').textContent = stage;
}

function hideOverlay() {
  uplBusy = false;
  $('uplOverlay').hidden = true;
}

(function initTheme() {
  const saved = localStorage.getItem('nbcbilling-theme');
  if (saved) document.documentElement.dataset.theme = saved;
  setThemeIcon();
  $('themeBtn').addEventListener('click', () => {
    const el = document.documentElement;
    el.dataset.theme = el.dataset.theme === 'light' ? 'dark' : 'light';
    localStorage.setItem('nbcbilling-theme', el.dataset.theme);
    setThemeIcon();
  });
})();

function setThemeIcon() {
  const light = document.documentElement.dataset.theme === 'light';
  $('thIcon').innerHTML = light
    ? '<path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/>'
    : '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4m11.4-11.4 1.4-1.4"/>';
}

(function initSelectors() {
  const m = $('selMonth');
  MONTHS.forEach((name, i) => { const o = document.createElement('option'); o.value = i + 1; o.textContent = name.slice(0, 3); m.appendChild(o); });
  m.value = new Date().getMonth() + 1;
  const y = $('selYear');
  const nowY = new Date().getFullYear();
  for (let yy = nowY - 8; yy <= nowY + 2; yy++) {
    const o = document.createElement('option'); o.value = yy; o.textContent = yy; y.appendChild(o);
  }
  y.value = nowY;
})();

document.querySelectorAll('.speed button').forEach(b => {
  b.addEventListener('click', () => {
    document.querySelectorAll('.speed button').forEach(x => x.classList.remove('on'));
    b.classList.add('on');
    speedMode = b.dataset.s;
  });
});

function toast(msg) {
  let t = document.querySelector('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.style.display = 'none'; }, 4200);
}

function wireDrop(zoneId, inputId, subId, kind) {
  const zone = $(zoneId), input = $(inputId);
  const open = () => input.click();
  zone.addEventListener('click', open);
  zone.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  ['dragenter', 'dragover'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.remove('over'); }));
  zone.addEventListener('drop', e => { const f = e.dataTransfer.files && e.dataTransfer.files[0]; if (f) handleFile(kind, f, zoneId, subId); });
  input.addEventListener('change', () => {
    if (input.files[0]) handleFile(kind, input.files[0], zoneId, subId);
    input.value = '';
  });
}
wireDrop('dzMedia', 'fileMedia', 'dzMediaSub', 'media');
wireDrop('dzEvents', 'fileEvents', 'dzEventsSub', 'events');

function handleFile(kind, file, zoneId, subId) {
  if (uplBusy) { toast('Still processing the previous file…'); return; }
  if (!/\.csv$/i.test(file.name)) { toast('Not a CSV file — ' + file.name); return; }
  showOverlay(file.name, file.size);
  const reader = new FileReader();
  reader.onerror = () => { hideOverlay(); toast('Could not read ' + file.name); };
  reader.onprogress = e => {
    if (e.lengthComputable) setProgress((e.loaded / e.total) * 0.9);
  };
  reader.onload = () => {
    setProgress(0.94, 'Parsing rows…');
    setTimeout(() => {
      try {
        const rows = parseCSV(String(reader.result));
        if (!rows.length) throw new Error('File is empty.');
        if (kind === 'media') {
          mediaData = buildMediaMap(rows);
          $(zoneId).classList.add('loaded');
          $(subId).textContent = mediaData.map.size.toLocaleString() + ' assets';
        } else {
          const parsed = buildEvents(rows);
          if (!parsed.events.length && !rows.slice(1).some(r => /rec\.?\s*date/i.test(String(r[0])))) {
            throw new Error('No REC. DATE rows found in this file.');
          }
          eventsData = parsed;
          const okN = parsed.events.filter(e => e.status === 'ok').length;
          $(zoneId).classList.add('loaded');
          $(subId).textContent = okN.toLocaleString() + ' events';
        }
        setProgress(1, 'Done');
        resetReport();
        refreshAll(false);
      } catch (err) {
        toast(err.message || 'Failed to parse file');
      } finally {
        setTimeout(hideOverlay, 260);
      }
    }, 40);
  };
  reader.readAsText(file);
}

function currentCfg() {
  return { month: +$('selMonth').value, year: +$('selYear').value, fps: parseFloat($('selFps').value) };
}

['selMonth', 'selYear', 'selFps'].forEach(id => $(id).addEventListener('change', () => {
  if (lastRun) {
    const c = currentCfg();
    if (c.fps !== lastRun.fps || c.month !== lastRun.month || c.year !== lastRun.year) $('staleNote').classList.add('on');
  }
}));

function refreshAll(markStale) {
  const ready = !!(mediaData && eventsData);
  $('srcPill').textContent = (ready ? 2 : (mediaData || eventsData ? 1 : 0)) + ' / 2';
  $('btnCalc').disabled = !ready;
  if (ready) {
    renderCoverage(computeOverlap(mediaData, eventsData.events));
  } else {
    $('covBox').hidden = true;
  }
  if (markStale && lastRun) {
    const c = currentCfg();
    if (c.fps !== lastRun.fps || c.month !== lastRun.month || c.year !== lastRun.year) $('staleNote').classList.add('on');
  }
}

function renderCoverage(ov) {
  $('covBox').hidden = false;
  const line = $('diagLine');
  const chips = $('diagChips');
  chips.innerHTML = '';
  let msg;
  if (ov.exactCount === 0 && ov.baseCount === 0) {
    msg = '<b>' + ov.mediaAssets.toLocaleString() + '</b> assets vs <b>' + ov.eventIds + '</b> event IDs · <span class="no-text">zero overlap</span>';
    line.innerHTML = msg;
    line.className = 'diag-line';
    return;
  }
  msg = '<b>' + ov.mediaAssets.toLocaleString() + '</b> assets vs <b>' + ov.eventIds + '</b> event IDs · ' +
    '<span class="ok-text"><b>' + ov.exactCount + '</b> exact</span> · <span class="ok-text"><b>' + ov.baseCount +
    '</b> SEG sums</span> · <span class="no-text"><b>' + ov.uncovered + '</b> uncovered</span>';
  line.innerHTML = msg;
  line.className = 'diag-line';
  ov.exactList.forEach(id => {
    const s = document.createElement('span'); s.className = 'dchip exact'; s.textContent = id; chips.appendChild(s);
  });
  ov.baseList.forEach(b => {
    const s = document.createElement('span'); s.className = 'dchip segsum'; s.textContent = b + ' · SEG'; chips.appendChild(s);
  });
}

function pushLog(cls, text) {
  logBuf.push({ id: ++lineId, cls, text });
  if (logBuf.length > 400) logBuf.splice(0, logBuf.length - 400);
}

function flushLog(withCursor) {
  const box = $('log');
  box.innerHTML = logBuf.map(l =>
    '<div class="ln ' + l.cls + '"><span class="tm">' + stamp() + '</span>  ' + escapeHtml(l.text) + '</div>'
  ).join('') + (withCursor ? '<span class="cursor"></span>' : '');
  box.scrollTop = box.scrollHeight;
}

function stamp() {
  const d = new Date();
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
}

$('btnSkip').addEventListener('click', () => { skipFlag = true; });

function drawCounters(billed, matched, noS3, badT) {
  $('chips').innerHTML =
    '<span class="kchip acc">billed <b>' + billed + '</b></span>' +
    '<span class="kchip ok">s3 <b>' + matched + '</b></span>' +
    '<span class="kchip bad">no-s3 <b>' + noS3 + '</b></span>' +
    '<span class="kchip warn">bad-times <b>' + badT + '</b></span>';
}

function rowHTML(r, i) {
  if (r.source === 'skipped') {
    return '<tr class="rrow skipped" style="animation-delay:' + Math.min(i * 10, 300) + 'ms">' +
      '<td class="datecell">' + r.dateISO + '</td>' +
      '<td class="aid">' + escapeHtml(r.assetId) + '</td>' +
      '<td class="ttl">' + escapeHtml(r.title || '\u2014') + '</td>' +
      '<td class="mono">—</td>' +
      '<td class="mono">' + (r.schedSec != null ? fmtHMS(r.schedSec) : '—') + '</td>' +
      '<td class="mono">—</td>' +
      '<td><span class="status skipped">SKIPPED</span></td>' +
      '<td class="det">' + escapeHtml(r.matchDetail) + '</td></tr>';
  }
  const srcCls = r.source === 'asset' ? 'asset' : r.source === 'tie' ? 'tie' : 'scheduled';
  return '<tr class="rrow" data-i="' + i + '" style="animation-delay:' + Math.min(i * 8, 250) + 'ms">' +
    '<td class="datecell"><span class="chev">\u25B8</span> ' + r.dateISO + '</td>' +
    '<td class="aid">' + escapeHtml(r.assetId) + '</td>' +
    '<td class="ttl" title="' + escapeHtml(r.title) + '">' + escapeHtml(r.title || '\u2014') + '</td>' +
    '<td class="mono">' + fmtHMS(r.assetSec) +
    (r.segs.length > 1 ? ' <span class="segtag" title="' + escapeHtml(r.segs.map(s => s.label + ' ' + fmtHMS(s.sec)).join(' \u00b7 ')) + '">SEG-' + r.segs.length + '</span>' : '') + '</td>' +
    '<td class="mono">' + fmtHMS(r.schedSec) + '</td>' +
    '<td class="mono taken">' + fmtHMS(r.takenSec) + '</td>' +
    '<td><span class="status ' + srcCls + '">' + (r.source === 'tie' ? 'EQ' : r.source.toUpperCase()) + '</span></td>' +
    '<td class="det">' + escapeHtml(shortDetail(r.matchDetail)) + '</td></tr>';
}

function expandContent(r) {
  if (!r.segs.length) return '';
  const items = r.segs.map(s =>
    '<span class="segitem"><b>' + escapeHtml(s.id) + '</b> → ' + (s.sec != null ? fmtHMS(s.sec) : 'unreadable') +
    (s.title ? ' · ' + escapeHtml(s.title) : '') + '</span>').join('');
  return '<div class="xtitle">' + escapeHtml(r.matchDetail) + '</div><div class="seglist">' + items + '</div>';
}

function shortDetail(d) {
  if (d === 'EXACT') return d;
  const m = d.match(/^SEG-(\d+)/);
  return m ? 'SEG-' + m[1] : d;
}

let liveBilled = 0, liveMatched = 0;

function appendReportRow(r, i) {
  const tbody = $('tbody');
  const voidRow = tbody.querySelector('tr.void');
  if (voidRow) voidRow.remove();
  const totalRow = tbody.querySelector('tr.total');
  const frag = document.createElement('tbody');
  frag.innerHTML = rowHTML(r, i) + (r.segs.length ? '<tr class="xrow"><td colspan="8"><div class="xinner">' + expandContent(r) + '</div></td></tr>' : '');
  while (frag.firstChild) tbody.insertBefore(frag.firstChild, totalRow);
  if (!(r.source === 'skipped')) liveBilled++;
  if (!(r.source === 'skipped') && !(r.source === 'tie')) liveMatched++;
  const wrap = $('tblWrap');
  wrap.scrollTop = wrap.scrollHeight;
}

function setLiveMeta(billed, noS3) {
  $('rmBilled').textContent = billed;
  $('rmSkipped').textContent = noS3;
}

function animateValue(el, target, fmt, dur) {
  const t0 = performance.now();
  function tick(now) {
    const p = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - p, 4);
    el.textContent = fmt(target * e);
    if (p < 1) requestAnimationFrame(tick);
    else el.textContent = fmt(target);
  }
  requestAnimationFrame(tick);
}

function resetKpis() {
  ['kBilled', 'kAbove', 'kAt', 'kNoS3', 'kBadT', 'kAsset'].forEach(id => { $(id).textContent = '—'; });
}

function resetReport() {
  lastRun = null;
  lastExtras = [];
  $('runMeta').hidden = true;
  $('btnCsv').disabled = true;
  $('btnCopy').disabled = true;
  $('btnExtra').hidden = true;
  $('kpiPill').textContent = 'no run yet';
  $('kpiPill').classList.remove('live');
  $('tbody').innerHTML = '<tr class="void"><td colspan="8">Run a reconciliation to populate the report.</td></tr>';
  $('repPeriod').textContent = '';
  resetKpis();
}

$('btnCalc').addEventListener('click', async () => {
  if (!(mediaData && eventsData)) return;
  const cfg = currentCfg();
  const { results, stats, totals, usedIds } = computeAll(eventsData.events, mediaData, cfg.year, cfg.month, cfg.fps);
  lastExtras = computeExtras(mediaData, usedIds);

  skipFlag = false;
  logBuf.length = 0;
  liveBilled = 0; liveMatched = 0;
  flushLog(true);
  $('pbar').style.width = '0%';
  $('pbar').classList.add('active');
  $('liveDot').hidden = false;
  $('btnSkip').hidden = false;
  $('liveLabel').textContent = 'RECONCILING…';
  $('runMeta').hidden = false;
  $('repPeriod').textContent = MONTHS[cfg.month - 1] + ' ' + cfg.year;
  drawCounters(0, 0, stats.noS3, stats.incomplete);
  resetKpis();
  $('panelFeed').scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  const N = results.length;
  let per;
  if (speedMode === 'turbo') per = N ? Math.max(2, Math.min(80, 6500 / (N * 6 + 24))) : 0;
  else if (speedMode === 'slow') per = 260;
  else per = 140;

  for (let i = 0; i < N; i++) {
    if (skipFlag) break;
    const r = results[i];

    if (r.source === 'skipped') {
      pushLog('y', '\u203A ' + r.assetId + ' \u00b7 checking S3\u2026');
      pushLog('r', '\u2717 not found in S3 (cancelled or deleted?) \u2014 skipped');
      flushLog(true);
      await sleep(per);
      appendReportRow(r, i);
      drawCounters(liveBilled, liveMatched, stats.noS3, stats.incomplete);
      continue;
    }

    pushLog('i', '\u203A ' + r.assetId + ' \u00b7 reading asset duration\u2026');
    const segNote = r.segs.length > 1
      ? '  (SEG-' + r.segs.length + ': ' + r.segs.map(s => s.label).join('+') + ')'
      : '  (' + r.durationRaw + ')';
    pushLog('g', '\u2713 asset \u2192 ' + fmtHMS(r.assetSec) + segNote);
    flushLog(true);
    await sleep(per);

    pushLog('i', '\u203A scheduled window\u2026');
    pushLog('g', '\u2713 schedule \u2192 ' + fmtHMS(r.schedSec));
    flushLog(true);
    await sleep(per);

    pushLog('k', '\u2605 taken \u2192 ' + fmtHMS(r.takenSec) + '  [' + (r.source === 'tie' ? 'EQUAL' : r.source.toUpperCase()) + ']');
    flushLog(true);
    await sleep(per);

    appendReportRow(r, i);
    $('kBilled').textContent = liveBilled;
    $('kNoS3').textContent = stats.noS3;
    drawCounters(liveBilled, liveMatched, stats.noS3, stats.incomplete);
    setLiveMeta(liveBilled, stats.noS3);
    $('pbar').style.width = ((i + 1) / N * 100).toFixed(1) + '%';

    pushLog('f', '\u21bb next\u2026');
    flushLog(true);
    await sleep(per * 0.55);
  }

  if (!skipFlag) {
    if (stats.noS3) pushLog('r', '\u2717 ' + stats.noS3 + ' skipped \u00b7 not in S3');
    if (stats.incomplete) pushLog('r', '\u2717 ' + stats.incomplete + ' skipped \u00b7 unreadable schedule times');
    pushLog('k', '\u221A done \u2014 ' + results.length + ' lines processed');
  } else {
    for (let j = skipIndex(results); j < N; j++) {
      appendReportRow(results[j], j);
      if (results[j].source !== 'skipped') liveBilled++;
    }
    $('pbar').style.width = '100%';
  }
  finalizeResults(results, stats, totals, cfg, skipFlag);
});

function skipIndex(results) {
  const seen = document.querySelectorAll('#tbody tr.rrow').length;
  return Math.min(seen, results.length);
}

function finalizeResults(results, stats, totals, cfg, wasSkipped) {
  flushLog(false);
  $('pbar').classList.remove('active');
  $('liveDot').hidden = true;
  $('btnSkip').hidden = true;

  const above = results.filter(r => r.source === 'asset').length;
  const at = results.filter(r => r.source === 'scheduled' || r.source === 'tie').length;
  $('kBilled').textContent = stats.billed;
  $('kAbove').textContent = above;
  $('kAt').textContent = at;
  $('kNoS3').textContent = stats.noS3;
  $('kBadT').textContent = stats.incomplete;
  $('kAsset').textContent = fmtHMS(totals.taken);
  $('kpiPill').textContent = stats.billed + ' billed · ' + (stats.noS3 + stats.incomplete) + ' skipped';
  $('kpiPill').classList.add('live');

  const exBtn = $('btnExtra');
  exBtn.hidden = lastExtras.length === 0;
  exBtn.textContent = 'Extra S3 · ' + lastExtras.length.toLocaleString();

  if (!wasSkipped) animateValue($('rmTotal'), totals.taken, fmtHMS, 1100);
  else $('rmTotal').textContent = fmtHMS(totals.taken);
  setLiveMeta(stats.billed, stats.noS3 + stats.incomplete);

  const tbody = $('tbody');
  const totalRow = tbody.querySelector('tr.total');
  if (!totalRow) {
    tbody.insertAdjacentHTML('beforeend',
      '<tr class="total"><td colspan="3">TOTAL</td>' +
      '<td class="mono">' + fmtHMS(totals.asset) + '</td>' +
      '<td class="mono">' + fmtHMS(totals.scheduled) + '</td>' +
      '<td class="mono">' + fmtHMS(totals.taken) + '</td><td colspan="2"></td></tr>');
  } else {
    totalRow.innerHTML = '<td colspan="3">TOTAL</td>' +
      '<td class="mono">' + fmtHMS(totals.asset) + '</td>' +
      '<td class="mono">' + fmtHMS(totals.scheduled) + '</td>' +
      '<td class="mono">' + fmtHMS(totals.taken) + '</td><td colspan="2"></td>';
  }

  lastRun = cfg;
  $('btnCsv').disabled = false;
  $('btnCopy').disabled = false;
  $('staleNote').classList.remove('on');
  $('tblWrap').scrollTop = 0;
}

$('tbody').addEventListener('click', e => {
  const row = e.target.closest('tr.rrow');
  if (!row || row.classList.contains('skipped')) return;
  const xr = row.nextElementSibling;
  if (xr && xr.classList.contains('xrow')) {
    xr.classList.toggle('show');
    row.classList.toggle('open');
  }
});

function buildCurrentCSV() {
  if (!lastRun) return null;
  const { results, totals } = computeAll(eventsData.events, mediaData, lastRun.year, lastRun.month, lastRun.fps);
  return buildCSV(results, totals, MONTHS[lastRun.month - 1], lastRun.year);
}

$('btnCsv').addEventListener('click', () => {
  const csv = buildCurrentCSV();
  if (!csv) return;
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'billing-taken-durations-' + lastRun.year + '-' + String(lastRun.month).padStart(2, '0') + '.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Report downloaded');
});

$('btnCopy').addEventListener('click', async () => {
  const csv = buildCurrentCSV();
  if (!csv) return;
  try {
    await navigator.clipboard.writeText(csv);
    toast('Report copied to clipboard');
  } catch (err) {
    const ta = document.createElement('textarea');
    ta.value = csv;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      toast('Report copied to clipboard');
    } catch (e2) {
      toast('Copy failed — use CSV download');
    }
    ta.remove();
  }
});

$('btnCopy').addEventListener('click', async () => {
  const csv = buildCurrentCSV();
  if (!csv) return;
  try {
    await navigator.clipboard.writeText(csv);
    toast('Report copied to clipboard');
  } catch (err) {
    const ta = document.createElement('textarea');
    ta.value = csv;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      toast('Report copied to clipboard');
    } catch (e2) {
      toast('Copy failed — use CSV download');
    }
    ta.remove();
  }
});

function renderExtras() {
  const fps = lastRun ? lastRun.fps : parseFloat($('selFps').value);
  $('extraCount').textContent = lastExtras.length.toLocaleString();
  let html = '';
  for (const it of lastExtras) {
    const sec = parseDurationFlexible(it.durationRaw, fps);
    html += '<tr><td class="aid">' + escapeHtml(it.id) + '</td>' +
      '<td class="ttl" title="' + escapeHtml(it.title) + '">' + escapeHtml(it.title || '\u2014') + '</td>' +
      '<td class="mono">' + (sec != null ? fmtHMS(sec) : '—') + '</td></tr>';
  }
  $('extraBody').innerHTML = html || '<tr class="void"><td colspan="3">Nothing — every S3 asset is scheduled.</td></tr>';
}

$('btnExtra').addEventListener('click', () => {
  renderExtras();
  $('extraModal').hidden = false;
});
$('btnExtraClose').addEventListener('click', () => { $('extraModal').hidden = true; });
$('extraModal').addEventListener('click', e => {
  if (e.target === $('extraModal')) $('extraModal').hidden = true;
});

$('btnExtraCopy').addEventListener('click', async () => {
  const fps = lastRun ? lastRun.fps : parseFloat($('selFps').value);
  const esc2 = v => /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  const lines = ['Asset ID,Name,Duration'];
  for (const it of lastExtras) {
    const sec = parseDurationFlexible(it.durationRaw, fps);
    lines.push([it.id, it.title || '', sec != null ? fmtHMS(sec) : ''].map(esc2).join(','));
  }
  const csv = lines.join('\r\n');
  try {
    await navigator.clipboard.writeText(csv);
    toast(lastExtras.length.toLocaleString() + ' extra assets copied');
  } catch (err) {
    toast('Copy failed');
  }
});
