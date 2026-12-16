// One update per measurement cycle, independent of browser render frequency.
// The host supplies append-only rows. Replay seeks and layout changes rebuild
// the same prefix; no sample beyond the requested time enters the estimator.
export const MAX_AGE = 1500;
const MAX_SKEW = 155;
const ids = [21, 22, 23, 24];

export function createSweeps(updateMotion, geo) {
  let context, last, lastClock, stream, prior, rejected, batch, oldest, newest;
  const seen = new Map();
  let geometry;
  function clear() {
    prior = null;
    geometry = {};
    rejected = false;
    batch = [];
    seen.clear();
  }
  function circles(field, points, heights) {
    return batch.map(s => {
      const m = s[field], h = heights[s.id];
      const row = {id:s.id, ...points[s.id], dz:h, m, r:Math.sqrt(m*m - h*h), raw_m:s.raw};
      // USB, Wi-Fi and replay already supply dBm and unscaled quality.
      // Preserve missing metrics as missing, never reuse another sweep's data.
      if (Number.isFinite(s.rx) && s.rx >= -200 && s.rx < 0) row.rx = s.rx;
      if (Number.isFinite(s.fp) && s.fp >= -200 && s.fp < 0) row.fp = s.fp;
      if (Number.isFinite(s.q) && s.q > 0 && s.q <= 10000) row.q = s.q;
      return row;
    }).sort((a,b) => a.id-b.id);
  }
  function push(s, source, points, heights) {
    if (!ids.includes(s.id) || !Number.isFinite(s.t)) return;
    const channel = [source, s.link, s.boot, s.tag].join('/');
    if (channel !== stream) {
      clear();
      stream = channel;
    }
    const before = seen.get(s.id);
    if (before && (s.t <= before.t || (s.sweepId != null && s.sweepId === before.sweepId) ||
        (Number.isInteger(s.tagSeq) &&
        Number.isInteger(before.tagSeq) && ((s.tagSeq - before.tagSeq) | 0) <= 0))) return;
    if (batch.length && s.t < newest - MAX_SKEW) return;
    // Wi-Fi rows from one signed reply share a local ID. USB may supply a
    // firmware cycle ID (including zero). Legacy captures have neither.
    if (!batch.length || batch[0].sweepId !== s.sweepId || batch.some(row => row.id === s.id) ||
        Math.max(newest,s.t) - Math.min(oldest,s.t) > MAX_SKEW) {
      batch = [];
      oldest = newest = s.t;
    }
    seen.set(s.id, s);
    oldest = Math.min(oldest, s.t);
    newest = Math.max(newest, s.t);
    batch.push(s);
    if (batch.length !== 4 || (prior && oldest <= prior.at)) return;
    if (prior && oldest - prior.at >= MAX_AGE) {
      // Allow only link statistics across a short gap. updateMotion applies
      // its own radio expiry. An expired position must never be shown again.
      const {at, stream, layout, radio} = prior;
      prior = radio ? {at, stream, layout, radio} : null;
    }
    const rows = circles('d', points, heights);
    const fix = rows.every(r => r.m > 0 && Number.isFinite(r.r))
      ? updateMotion(rows, oldest, stream, prior, geo.solveRanges, geometry) : null;
    // Hide an invalid complete sweep, but keep the last valid history with
    // its original timestamp, just like the warehouse and recorder.
    rejected = !fix;
    if (fix) prior = fix;
  }
  return function read(data, now, source, points, heights, raw = false) {
    const key = JSON.stringify([source, points, heights]);
    let start = last ? data.lastIndexOf(last) + 1 : 0;
    if (!start || now < lastClock || context !== key) {
      clear();
      context = key;
      last = null;
      start = 0;
    }
    lastClock = now;
    for (let i=start; i<data.length; ++i) {
      const row = data[i];
      if (row.t > now) break;
      push(row, source, points, heights);
      last = row;
    }
    const fresh = batch.length > 0 && now - oldest < MAX_AGE;
    const rows = fresh ? circles(raw ? 'raw' : 'd', points, heights) : [];
    const coherent = rows.length === 4;
    const fix = raw ? (rows.length >= 3 ? geo.solve(rows) : null)
      : (!rejected && prior && now - prior.at < MAX_AGE ? prior : null);
    return {rows, coherent, fix, holding:!!fix && !raw && !coherent};
  };
}
