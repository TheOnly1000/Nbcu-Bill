import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseCSV, buildMedia, buildEvents, computeOverlap,
  computeAll, buildCSV, fmtHMS
} from '../src/engine.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const args = process.argv.slice(2);
const mediaPath = args[0] || path.resolve(root, '..', 'media.csv');
const eventsPath = args[1] || path.resolve(root, '..', 'Past Events.csv');
const month = args[2] ? +args[2] : 8;
const year = args[3] ? +args[3] : new Date().getFullYear();

console.log(`media:   ${mediaPath}`);
console.log(`events:  ${eventsPath}`);
console.log(`period:  month=${month} year=${year}\n`);

const media = buildMedia(parseCSV(fs.readFileSync(mediaPath, 'utf8')));
console.log(`media parsed: ${media.map.size} assets, ${media.duplicates} duplicate ID(s) skipped`);
for (const [id, it] of media.map) console.log(`   ${id.padEnd(38)} ${it.durationRaw}`);

const evParsed = buildEvents(parseCSV(fs.readFileSync(eventsPath, 'utf8')));
const ok = evParsed.events.filter(e => e.status === 'ok').length;
console.log(`\nevents parsed: ${ok} ok / ${evParsed.events.length - ok} incomplete / ${evParsed.skipped} hard-skipped`);

const ov = computeOverlap(media, evParsed.events);
console.log(`\nOVERLAP: ${ov.exactCount} exact ID match(es), ${ov.baseCount} parent-base match(es)`);
if (ov.exactList.length) console.log('  exact:', ov.exactList.join(', '));
if (ov.baseBases.length) console.log('  bases:', ov.baseBases.join(', '));

const { results, stats, totals } = computeAll(evParsed.events, media, year, month, 29.97);
console.log(`\n${month}/${year}: inRange=${stats.inRange} billed=${stats.billed} matched=${stats.matched} scheduleOnly=${stats.unmatched} skipped=${stats.incomplete}`);
for (const r of results.slice(0, 12)) {
  const seg = r.segs && r.segs.length > 1 ? ` (Σ${r.segs.length})` : '';
  console.log(`  ${r.dateISO}  ${(r.assetId || '-').padEnd(16)} asset=${(r.assetSec != null ? fmtHMS(r.assetSec) : 'N/A').padEnd(9)} sched=${fmtHMS(r.schedSec)} taken=${fmtHMS(r.takenSec)} ${r.source}${seg}`);
}
if (results.length > 12) console.log(`  … +${results.length - 12} more rows`);

console.log(`\nTOTALS  asset=${fmtHMS(totals.asset)}  scheduled=${fmtHMS(totals.scheduled)}  TAKEN=${fmtHMS(totals.taken)}`);

const out = path.join(root, `billing-preview-${year}-${String(month).padStart(2, '0')}.csv`);
fs.writeFileSync(out, '\uFEFF' + buildCSV(results, totals, String(month), year));
console.log(`\nCSV written: ${out}`);
