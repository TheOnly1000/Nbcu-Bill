import React, { useEffect, useRef, useState } from 'react';
import {
  parseCSV, buildEvents, buildMedia, computeAll, computeOverlap,
  fmtHMS, buildCSV
} from './engine.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
let lineId = 0;

export default function App() {
  const [mediaInfo, setMediaInfo] = useState(null);
  const [eventsInfo, setEventsInfo] = useState(null);
  const [cfg, setCfg] = useState(() => {
    const now = new Date();
    return { month: now.getMonth() + 1, year: now.getFullYear(), fps: 29.97 };
  });
  const [stale, setStale] = useState(false);
  const [phase, setPhase] = useState('idle');
  const [progress, setProgress] = useState(0);
  const [counters, setCounters] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  const mediaRef = useRef(null);
  const eventsRef = useRef(null);
  const logRef = useRef([]);
  const skipRef = useRef(false);
  const [, bump] = React.useReducer(x => x + 1, 0);
  const logBoxRef = useRef(null);

  useEffect(() => {
    if (logBoxRef.current) logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
  });

  function showToast(msg) {
    setToast(msg);
    setTimeout(() => setToast(''), 5200);
  }

  function handleFile(kind, file) {
    setError('');
    if (!/\.csv$/i.test(file.name)) { showToast(`Please upload a .csv file (got "${file.name}")`); return; }
    const reader = new FileReader();
    reader.onerror = () => showToast(`Could not read "${file.name}"`);
    reader.onload = () => {
      try {
        const rows = parseCSV(String(reader.result));
        if (!rows.length) throw new Error('File appears to be empty.');
        if (kind === 'media') {
          const parsed = buildMedia(rows);
          mediaRef.current = parsed;
          setMediaInfo({ name: file.name, assets: parsed.map.size, duplicates: parsed.duplicates });
        } else {
          const parsed = buildEvents(rows);
          if (!parsed.events.length && !rows.slice(1).some(r => /rec\.?\s*date/i.test(String(r[0])))) {
            throw new Error('No "REC. DATE"-style event rows found — is this the Past Events export?');
          }
          const okN = parsed.events.filter(e => e.status === 'ok').length;
          eventsRef.current = parsed;
          setEventsInfo({ name: file.name, events: okN, unusable: parsed.skipped + parsed.events.length - okN });
        }
        setResult(null);
        setStale(false);
      } catch (err) {
        showToast(err.message || 'Failed to parse file');
      }
    };
    reader.readAsText(file);
  }

  const ready = !!(mediaRef.current && eventsRef.current);
  const overlap = ready ? computeOverlap(mediaRef.current, eventsRef.current.events) : null;

  function changeCfg(patch) {
    setCfg(c => ({ ...c, ...patch }));
    if (result) setStale(true);
  }

  function pushLog(cls, text) {
    logRef.current.push({ id: ++lineId, cls, text });
    if (logRef.current.length > 320) logRef.current.splice(0, logRef.current.length - 320);
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function calculate() {
    if (!ready) return;
    const { results, stats, totals } = computeAll(eventsRef.current.events, mediaRef.current, cfg.year, cfg.month, cfg.fps);
    skipRef.current = false;
    logRef.current = [];
    setPhase('processing');
    setProgress(0);
    setResult(null);
    let c = { billed: 0, matched: 0, schedOnly: 0 };
    setCounters({ ...c, skipped: stats.incomplete });

    const N = results.length;
    const per = N ? Math.min(80, 6500 / (N * 6 + 24)) : 0;
    let pending = 0;

    for (let i = 0; i < N; i++) {
      if (skipRef.current) break;
      const r = results[i];
      pushLog('i', `\u203A Loaded asset ${r.assetId} \u2014 calculating asset duration\u2026`);
      if (++pending >= 2 || per >= 6) { bump(); pending = 0; }
      if (r.assetSec != null) {
        const note = r.segs && r.segs.length > 1
          ? `  (\u03A3 ${r.segs.length} segments: ${r.segs.map(s => s.label).join('+')})`
          : `  (${r.durationRaw} @ ${cfg.fps} fps)`;
        pushLog('g', `\u2713 Asset duration found \u2192 ${fmtHMS(r.assetSec)}${note}`);
      } else {
        pushLog('y', '\u2022 No media match \u2014 asset duration unavailable, will bill scheduled');
      }
      if (++pending >= 2 || per >= 6) { bump(); pending = 0; }
      pushLog('i', '\u203A Finding scheduled duration\u2026');
      pushLog('g', `\u2713 Scheduled duration found \u2192 ${fmtHMS(r.schedSec)}`);
      if (++pending >= 2 || per >= 6) { bump(); pending = 0; }
      pushLog('k', `\u2605 Taken duration \u2192 ${fmtHMS(r.takenSec)}   [source: ${r.source === 'tie' ? 'EQUAL' : r.source.toUpperCase()}]`);
      c.billed++;
      if (r.assetSec == null) c.schedOnly++; else c.matched++;
      setCounters({ ...c, skipped: stats.incomplete });
      pushLog('f', '\u21bb Taking next ID\u2026');
      setProgress(((i + 1) / N) * 100);
      bump(); pending = 0;
      if (per >= 6) await sleep(per); else await sleep(0);
    }
    if (!skipRef.current && stats.incomplete) {
      pushLog('r', `\u2717 ${stats.incomplete} event(s) skipped \u2014 missing/unreadable schedule times`);
    }
    pushLog('k', `\u221A Reconciliation complete \u2014 ${results.length} billing line(s) ready.`);
    bump();
    await sleep(skipRef.current ? 60 : 380);
    setResult({ results, stats, totals });
    setPhase('done');
  }

  function downloadCSV() {
    if (!result || !result.results.length) return;
    const csv = buildCSV(result.results, result.totals, MONTHS[cfg.month - 1], cfg.year);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `billing-taken-durations-${cfg.year}-${String(cfg.month).padStart(2, '0')}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  const monthsPresent = eventsRef.current
    ? [...new Set(eventsRef.current.events.map(e => e.recDate.month))].sort((a, b) => a - b)
    : [];

  return (
    <div className="wrap">
      <header>
        <div className="logo">
          <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 1v22M17 5.5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></svg>
        </div>
        <div>
          <h1>NBCU Billing · <span>Duration Reconciler</span></h1>
          <div className="sub">Media asset durations vs. past event schedules — the larger value wins, per broadcast day.</div>
        </div>
      </header>

      <section className="card d1">
        <div className="step-tag">Step 1 · Upload source files</div>
        <div className="grid2">
          <Dropzone title="media.csv" hint={<>Asset master — needs <b>Asset ID</b>, <b>Title</b>, <b>Duration</b>. Sub-segments (<code>…A/B/C</code>) are summed into their parent ID.</>}
            info={mediaInfo} onFile={f => handleFile('media', f)} accent="#7c5cff"
            icon={<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" />} />
          <Dropzone title="Past Events.csv" hint={<>Broadcast log — <b>REC. DATE</b>, <b>START/END</b> times, <b>ASSET ID</b>. Shifted rows are auto-recovered.</>}
            info={eventsInfo} onFile={f => handleFile('events', f)} accent="#22d3ee"
            icon={<><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>} />
        </div>
      </section>

      {overlap && (
        <section className="card d2 diag">
          <div className="step-tag">Coverage check · why durations match or not</div>
          <p className="diag-line">
            Your media file has <b>{overlap.mediaAssets}</b> assets. Past Events references <b>{overlap.eventIds}</b> distinct asset IDs.
            {overlap.exactCount === 0 && overlap.baseCount === 0 && (
              <span className="warn-text"> No overlap at all — every line will bill at scheduled duration until you upload a media export covering those episodes.</span>
            )}
          </p>
          {(overlap.exactList.length > 0 || overlap.baseBases.length > 0) && (
            <div className="diag-chips">
              {overlap.exactList.map(id => <span key={'e' + id} className="dchip exact">{id}</span>)}
              {overlap.baseBases.map(b => <span key={'b' + b} className="dchip segsum">{b} (Σ segments)</span>)}
            </div>
          )}
        </section>
      )}

      <section className={`card ${overlap ? 'd3' : 'd2'}`}>
        <div className="step-tag">Step 2 · Billing period</div>
        <div className="cfg-row">
          <div className="field">
            <label htmlFor="m">Month</label>
            <select id="m" value={cfg.month} onChange={e => changeCfg({ month: +e.target.value })}>
              {MONTHS.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="y">Year</label>
            <select id="y" value={cfg.year} onChange={e => changeCfg({ year: +e.target.value })}>
              {Array.from({ length: 11 }, (_, k) => new Date().getFullYear() + 2 - k).map(y =>
                <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="fps">Timecode FPS</label>
            <select id="fps" value={cfg.fps} onChange={e => changeCfg({ fps: parseFloat(e.target.value) })}>
              {[29.97, 30, 25, 24, 23.976].map(f => <option key={f} value={f}>{f}{f === 29.97 ? ' (NTSC)' : f === 25 ? ' (PAL)' : ''}</option>)}
            </select>
          </div>
          <button className="btn" disabled={!ready || phase === 'processing'} onClick={calculate}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="#fff"><polygon points="5 3 19 12 5 21 5 3" /></svg>
            Calculate Durations
          </button>
          {stale && <span className="stale on">&#9888; settings changed — run again</span>}
          <span className="cfg-note">{ready
            ? `Ready — ${overlap.mediaAssets} assets × ${eventsRef.current.events.length} events`
            : 'Waiting for both files…'}</span>
        </div>
        {eventsInfo && (
          <p className="months-hint">Data available for: {monthsPresent.map(m => MONTHS[m - 1]).join(', ')}</p>
        )}
      </section>

      {phase !== 'idle' && (
        <section className="card proc on">
          <div className="step-tag">Processing · live feed</div>
          {counters && (
            <div className="chips">
              <span className="chip acc">lines billed <b>{counters.billed}</b></span>
              <span className="chip ok">S3 match <b>{counters.matched}</b></span>
              <span className="chip warn">schedule-only <b>{counters.schedOnly}</b></span>
              <span className="chip bad">skipped <b>{counters.skipped}</b></span>
            </div>
          )}
          <div className="pbar-wrap"><div className="pbar" style={{ width: `${progress}%` }} /></div>
          <div className="log" ref={logBoxRef}>
            {logRef.current.map(l => <div key={l.id} className={`ln ${l.cls}`}>{l.text}</div>)}
            {phase === 'processing' && <span className="cursor" />}
          </div>
          <div className="proc-foot">
            <span className="live-dot"><i />{phase === 'processing' ? 'RECONCILING…' : 'DONE'}</span>
            {phase === 'processing' && (
              <button className="btn ghost" onClick={() => { skipRef.current = true; }}>Skip animation &#187;</button>
            )}
          </div>
        </section>
      )}

      {result && result.results.length === 0 && (
        <section className="card res on">
          <div className="empty">
            No billable events found for <b>{MONTHS[cfg.month - 1]} {cfg.year}</b>.<br />
            Data available for: <b>{monthsPresent.map(m => MONTHS[m - 1]).join(', ')}</b>.
          </div>
        </section>
      )}

      {result && result.results.length > 0 && (
        <ResultsPanel result={result} cfg={cfg} onDownload={downloadCSV} />
      )}

      <footer>
        Taken Duration = max(<code>Asset Duration (S3)</code>, <code>Scheduled Duration = END − START</code>) per event line · a parent asset ID
        (e.g. <code>TDAEPA000195</code>) resolves to the <b>sum of its segment cuts</b> (<code>…A</code>, <code>…B</code>, <code>…C</code>) unless the ID matches exactly ·
        events crossing midnight roll over 24 h · dates carry no year in the log, so the selected year is applied · unmatched assets bill at scheduled duration.
      </footer>

      {toast && <div className="toast">{toast}</div>}
      {error && <div className="toast">{error}</div>}
    </div>
  );
}

function Dropzone({ title, hint, info, onFile, accent, icon }) {
  const [over, setOver] = useState(false);
  const inputRef = useRef(null);
  const open = () => inputRef.current.click();
  return (
    <>
      <div
        className={`drop${over ? ' over' : ''}${info ? ' loaded' : ''}`}
        tabIndex={0} role="button" aria-label={`Upload ${title}`}
        onClick={open}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } }}
        onDragEnter={e => { e.preventDefault(); setOver(true); }}
        onDragOver={e => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={e => {
          e.preventDefault(); setOver(false);
          const f = e.dataTransfer.files && e.dataTransfer.files[0];
          if (f) onFile(f);
        }}
      >
        <div className="ic">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{icon}</svg>
        </div>
        <div className="t">{title}</div>
        <div className="hint">{hint}</div>
        {info && (
          <span className="badge-file show">
            <span className="dot" />
            <em>{info.name}</em>
          </span>
        )}
        {info && (
          <span className="badge-extra">
            {'assets' in info
              ? `${info.assets} assets · ${info.duplicates} duplicate ID(s) skipped`
              : `${info.events} events parsed · ${info.unusable} unusable row(s)`}
          </span>
        )}
      </div>
      <input ref={inputRef} type="file" accept=".csv,text/csv" hidden
        onChange={e => { if (e.target.files[0]) onFile(e.target.files[0]); e.target.value = ''; }} />
    </>
  );
}

function ResultsPanel({ result, cfg, onDownload }) {
  const { results, stats, totals } = result;
  const totalRef = useRef(null);
  useEffect(() => {
    const el = totalRef.current;
    if (!el) return;
    const t0 = performance.now();
    let raf;
    const tick = now => {
      const p = Math.min(1, (now - t0) / 1100);
      const e = 1 - Math.pow(1 - p, 3);
      el.textContent = fmtHMS(totals.taken * e);
      if (p < 1) raf = requestAnimationFrame(tick);
      else el.textContent = fmtHMS(totals.taken);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [totals.taken]);

  return (
    <section className="card res on">
      <div className="step-tag">Results · taken durations (larger of the two)</div>
      <div className="sum-grid">
        <div className="sum big">
          <div className="k">Total Taken Duration</div>
          <div className="v" ref={totalRef}>00:00:00</div>
        </div>
        <div className="sum"><div className="k">Billing lines</div><div className="v">{stats.billed}</div></div>
        <div className="sum"><div className="k">S3-matched</div><div className="v">{stats.matched}</div></div>
        <div className="sum"><div className="k">Schedule-only</div><div className="v">{stats.unmatched}</div></div>
        <div className="sum"><div className="k">Skipped (bad schedule)</div><div className="v">{stats.incomplete}</div></div>
      </div>
      <div className="tbl-wrap">
        <table>
          <thead>
            <tr>
              <th>Date</th><th>Asset ID</th><th>Asset Name</th>
              <th className="num">Asset Duration (S3)</th><th className="num">Scheduled Duration</th>
              <th className="num">Taken Duration</th><th>Taken From</th><th>S3 Match Detail</th>
            </tr>
          </thead>
          <tbody>
            {results.map((r, i) => {
              const srcCls = r.source === 'asset' ? 'asset' : r.source === 'tie' ? 'tie' : 'scheduled';
              return (
                <tr key={r.dateISO + r.assetId + i} style={{ animationDelay: `${Math.min(i * 18, 800)}ms` }}>
                  <td className="datecell">{r.dateISO}</td>
                  <td className="aid">{r.assetId}</td>
                  <td className="ttl" title={r.title}>{r.title || '\u2014'}</td>
                  <td className="mono">
                    {r.assetSec != null ? fmtHMS(r.assetSec) : 'N/A'}
                    {r.segs && r.segs.length > 1 && (
                      <span className="seg" title={r.segs.map(s => `${s.label} ${fmtHMS(s.sec)}`).join(' \u00b7 ')}>
                        {'\u03A3' + r.segs.length}
                      </span>
                    )}
                  </td>
                  <td className="mono">{fmtHMS(r.schedSec)}</td>
                  <td className="mono taken">{fmtHMS(r.takenSec)}</td>
                  <td><span className={`src ${srcCls}`}>{r.source === 'tie' ? 'EQUAL' : r.source.toUpperCase()}</span></td>
                  <td className="detail">{r.matchDetail}</td>
                </tr>
              );
            })}
            <tr className="total">
              <td>TOTAL</td><td colSpan={2}>{MONTHS[cfg.month - 1]} {cfg.year}</td>
              <td className="mono">{fmtHMS(totals.asset)}</td>
              <td className="mono">{fmtHMS(totals.scheduled)}</td>
              <td className="mono">{fmtHMS(totals.taken)}</td>
              <td colSpan={2} />
            </tr>
          </tbody>
        </table>
      </div>
      <div className="res-foot">
        <button className="btn" onClick={onDownload}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" /></svg>
          Download CSV
        </button>
        <span className="cfg-note">{results.length} lines · exported as HH:MM:SS</span>
      </div>
    </section>
  );
}
