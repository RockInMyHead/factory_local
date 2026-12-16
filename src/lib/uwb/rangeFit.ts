// Same weighted range fit as the local C3 monitor. Coordinates and ranges in metres.
type Circle = { id: number; x: number; y: number; r: number; m?: number };
export function solveRanges(rows: readonly Circle[], trust?: readonly number[], mode?: 'inspect') {
  if (!Array.isArray(rows) || rows.length < 4) return null;
  if (trust !== undefined && (!Array.isArray(trust) || trust.length !== rows.length)) return null;
  const points: { x:number; y:number; b:number; w:number; sigma:number }[] = [], ids = new Set<number>();
  let sw = 0, sx = 0, sy = 0, sb = 0;
  for (const row of rows) {
    if (!row || ![row.x, row.y, row.r].every(Number.isFinite) || row.r < 0) return null;
    const m = row.m === undefined ? row.r : row.m;
    if (!Number.isFinite(m) || m < 0 || m + 1e-9 < row.r) return null;
    if (row.id != null) {
      if (ids.has(row.id)) return null;
      ids.add(row.id);
    }
    // Local coordinates and a difference of squares avoid large map offsets.
    const x = row.x - rows[0].x, y = row.y - rows[0].y;
    if (points.some(p => p.x === x && p.y === y)) return null;
    const b = (x*x + y*y - (row.r - rows[0].r)*(row.r + rows[0].r)) / 2;
    // Half the squared range has error proportional to the slant range m,
    // even when a known height was subtracted to obtain the planar radius r.
    const factor = trust === undefined ? 1 : trust[points.length];
    if (!Number.isFinite(factor) || factor <= 0 || factor > 1) return null;
    const sigma = Math.max(0.35, m), w = factor / (sigma*sigma);
    points.push({x, y, b, w, sigma});
    sw += w;
    sx += w*x;
    sy += w*y;
    sb += w*b;
  }

  // Weighted centring removes the unknown common intercept, including a
  // possible common height squared. Three anchors leave no consistency check.
  let xx = 0, xy = 0, yy = 0, xb = 0, yb = 0;
  for (const p of points) {
    p.x -= sx/sw;
    p.y -= sy/sw;
    p.b -= sb/sw;
    xx += p.w*p.x*p.x;
    xy += p.w*p.x*p.y;
    yy += p.w*p.y*p.y;
    xb += p.w*p.x*p.b;
    yb += p.w*p.y*p.b;
  }
  const det = xx*yy - xy*xy;
  if (!(det > 1e-8 * (xx + yy)**2)) return null;
  const px = (yy*xb - xy*yb) / det, py = (xx*yb - xy*xb) / det;
  const x = rows[0].x + px, y = rows[0].y + py;
  if (![x, y].every(Number.isFinite)) return null;
  let error = 0, squared = 0, gx = 0, gy = 0, gxy = 0;
  const residuals = [], closure = [];
  for (let i = 0; i < rows.length; i++) {
    const p = points[i];
    const component = (p.x*px + p.y*py - p.b) / p.sigma;
    closure.push(component);
    error += component**2;
    // Keep projected circle errors visible even if the free intercept
    // absorbs the same large bias on every anchor.
    const dx = x - rows[i].x, dy = y - rows[i].y, d = Math.hypot(dx, dy);
    const residual = d - rows[i].r;
    residuals.push(residual);
    squared += residual*residual;
    if (d > 1e-12) {
      gx += (dx/d)**2;
      gy += (dy/d)**2;
      gxy += (dx/d)*(dy/d);
    }
  }
  const consistency = Math.sqrt(error / (rows.length - 3));
  const rms = Math.sqrt(squared / rows.length);
  // Inspection exposes the signed residuals to the temporal check only.
  if (!(rms <= .50 && Number.isFinite(consistency))) return null;
  if (mode !== 'inspect' && consistency > .20) return null;
  const gdet = gx*gy - gxy*gxy;
  if (!(gdet > 1e-12 * (gx + gy)**2)) return null;
  const gdop = Math.sqrt((gx + gy) / gdet);
  const result = {x, y, rms, residuals, gdop, consistency};
  return mode === 'inspect' ? {...result, closure, provisional:consistency > .20} : result;
}
