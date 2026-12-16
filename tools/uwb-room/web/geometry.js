// Coordinates, radii and residuals use metres. solve() weights observations equally.
(function (root) {
  'use strict';
  const hypot = Math.hypot;
  const loss = rows => rows.reduce((s, row) => s + row[0] * row[0], 0);

  // Solve the small damped normal equations (2 or 5 unknowns) with pivoting.
  function step(rows, n, damping) {
    const m = Array.from({length: n}, () => Array(n + 1).fill(0));
    for (const row of rows) {
      for (let i = 0; i < n; ++i) {
        const ji = row[i + 1];
        m[i][n] -= ji * row[0];
        for (let j = 0; j < n; ++j) m[i][j] += ji * row[j + 1];
      }
    }
    for (let i = 0; i < n; ++i) m[i][i] += damping;
    for (let i = 0; i < n; ++i) {
      let pivot = i;
      for (let k = i + 1; k < n; ++k)
        if (Math.abs(m[k][i]) > Math.abs(m[pivot][i])) pivot = k;
      [m[i], m[pivot]] = [m[pivot], m[i]];
      if (!(Math.abs(m[i][i]) > 1e-15)) return null;
      for (let k = i + 1; k < n; ++k) {
        const factor = m[k][i] / m[i][i];
        for (let j = i + 1; j <= n; ++j) m[k][j] -= factor * m[i][j];
      }
    }
    const delta = Array(n);
    for (let i = n - 1; i >= 0; --i) {
      let value = m[i][n];
      for (let j = i + 1; j < n; ++j) value -= m[i][j] * delta[j];
      delta[i] = value / m[i][i];
    }
    return delta;
  }

  // Levenberg-Marquardt with multiple starts. Rows contain [residual, ...gradient].
  function fit(evaluate, seeds) {
    let best = null;
    for (let p of seeds) {
      let rows = evaluate(p), cost = loss(rows), damping = 1e-4;
      if (!Number.isFinite(cost)) continue;
      for (let i = 0; i < 60 && cost > 1e-26; ++i) {
        const delta = step(rows, p.length, damping);
        if (!delta || hypot(...delta) < 1e-12 * (1 + hypot(...p))) break;
        const next = p.map((x, j) => x + delta[j]);
        const nextRows = evaluate(next), nextCost = loss(nextRows);
        if (nextCost < cost) {
          p = next;
          rows = nextRows;
          cost = nextCost;
          damping = Math.max(1e-14, damping * 0.25);
        } else {
          damping *= 8;
          if (damping > 1e10) break;
        }
      }
      if (!best || cost < best.cost) best = {p, rows, cost};
      if (cost < 1e-26) break;
    }
    return best;
  }

  function gram(vectors) {
    let xx = 0, yy = 0, xy = 0;
    for (const [x, y] of vectors) {
      xx += x * x;
      yy += y * y;
      xy += x * y;
    }
    const trace = xx + yy, det = xx * yy - xy * xy;
    return {xx, yy, xy, trace, det};
  }

  function solve(rows) {
    if (!Array.isArray(rows) || rows.length < 3) return null;
    let cx = 0, cy = 0;
    for (const row of rows) {
      if (!row || ![row.x, row.y, row.r].every(Number.isFinite) || row.r < 0) return null;
      cx += row.x / rows.length;
      cy += row.y / rows.length;
    }
    const scale = rows.reduce((s, a) => Math.max(s, hypot(a.x - cx, a.y - cy)), 0);
    if (!Number.isFinite(scale) || scale <= 0) return null;
    const a = rows.map(o => [(o.x - cx) / scale, (o.y - cy) / scale, o.r / scale]);
    const {xx, yy, xy, det, trace} = gram(a);
    if (!(det > 1e-8 * trace * trace)) return null;

    // Centring eliminates the common squared tag norm in the linear seed.
    let bx = 0, by = 0, meanNorm2 = 0;
    for (const [x, y, r] of a) {
      const b = (x*x + y*y - (r - a[0][2]) * (r + a[0][2])) / 2;
      bx += b * x;
      by += b * y;
      meanNorm2 += (r*r - x*x - y*y) / a.length;
    }
    const x0 = (yy * bx - xy * by) / det;
    const y0 = (xx * by - xy * bx) / det;
    // Try both sides of the long axis in case noise produces a mirror minimum.
    const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
    const u = Math.cos(angle), v = Math.sin(angle), along = x0 * u + y0 * v;
    const height = Math.sqrt(Math.max(0, meanNorm2 - along * along));
    const seeds = [[x0, y0], [0, 0],
      [along*u - height*v, along*v + height*u],
      [along*u + height*v, along*v - height*u]];
    const best = fit(([px, py]) => a.map(([x, y, r]) => {
      const dx = px - x, dy = py - y, d = hypot(dx, dy);
      // Exactly at an anchor the range gradient is undefined. Omit its
      // directional information rather than invent a bearing.
      return d > 1e-12 ? [d - r, dx / d, dy / d] : [d - r, 0, 0];
    }), seeds);
    if (!best) return null;
    const g = gram(best.rows.map(([, x, y]) => [x, y]));
    if (!(g.det > 1e-12 * g.trace * g.trace)) return null;
    const x = cx + best.p[0] * scale, y = cy + best.p[1] * scale;
    const residuals = best.rows.map(row => row[0] * scale);
    const rms = Math.sqrt(best.cost / rows.length) * scale;
    const gdop = Math.sqrt(g.trace / g.det);
    return [x, y, rms, gdop, ...residuals].every(Number.isFinite)
      ? {x, y, rms, residuals, gdop} : null;
  }

  // Fit a single coherent set of ranges. No state carries over between frames.
  function solveRanges(rows, trust, mode) {
    if (!Array.isArray(rows) || rows.length < 4) return null;
    if (trust !== undefined && (!Array.isArray(trust) || trust.length !== rows.length)) return null;
    const points = [], ids = new Set();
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

  function layoutFromSides(sides) {
    if (!sides || typeof sides !== 'object') return null;
    const ids = [21, 22, 23, 24];
    const get = (i, j) => sides[Math.min(i, j) + '-' + Math.max(i, j)];
    let scale = 0, pair = [];
    for (const i of ids) for (const j of ids) {
      if (i >= j) continue;
      const length = get(i, j);
      if (!Number.isFinite(length) || length <= 0) return null;
      if (length > scale) { scale = length; pair = [i, j]; }
    }
    // Use the longest baseline to construct well-scaled initial triangles.
    // Only the origin and rotation are fixed. Fit all six measured lengths.
    const order = pair.concat(ids.filter(i => !pair.includes(i)));
    const distance = (i, j) => get(order[i], order[j]) / scale;
    function triangle(i) {
      const a = distance(0, i), b = distance(1, i);
      const x = (1 + a*a - b*b) / 2;
      const y = Math.sqrt(Math.max(1e-12, a*a - x*x));
      return [x, y];
    }
    const [u, v] = triangle(2), [w, z] = triangle(3);
    const seeds = [[1, u, v, w, z], [1, u, v, w, -z]];
    const coords = p => [[0, 0], [p[0], 0], [p[1], p[2]], [p[3], p[4]]];
    const best = fit(p => {
      const points = coords(p), rows = [];
      for (let i = 0; i < 4; ++i) for (let j = i + 1; j < 4; ++j) {
        const dx = points[j][0] - points[i][0], dy = points[j][1] - points[i][1];
        const d = hypot(dx, dy), a = dx / (d || 1), b = dy / (d || 1);
        const row = [d - distance(i, j), 0, 0, 0, 0, 0];
        // Component 1 represents only x of point 1. Point 0 is fixed.
        if (i > 0) row[i === 1 ? 1 : 2*i - 2] = -a;
        if (i > 1) row[2*i - 1] = -b;
        row[j === 1 ? 1 : 2*j - 2] = a;
        if (j > 1) row[2*j - 1] = b;
        rows.push(row);
      }
      return rows;
    }, seeds);
    if (!best) return null;
    const pts = coords(best.p);
    const [origin, ref, third, fourth] = ids.map(i => pts[order.indexOf(i)]);
    const rel = [origin, ref, third, fourth].map(([x, y]) => [x - origin[0], y - origin[1]]);
    const g = gram(rel);
    if (!(g.det > 1e-8 * g.trace * g.trace)) return null;
    const [dx, dy] = rel[1], len = hypot(dx, dy);
    if (len < 1e-9) return null;
    const cross = ([x, y]) => (dx*y - dy*x) / len;
    const sign = (Math.abs(cross(rel[2])) > 1e-9 ? cross(rel[2]) : cross(rel[3])) < 0 ? -1 : 1;
    const points = {21: {x: 0, y: 0}, 22: {x: len * scale, y: 0}};
    for (const k of [2, 3]) {
      const [x, y] = rel[k];
      points[ids[k]] = {x: (x*dx + y*dy) * scale / len, y: sign * cross(rel[k]) * scale};
    }
    const rms = Math.sqrt(best.cost / 6) * scale;
    const maxError = Math.max(...best.rows.map(row => Math.abs(row[0]))) * scale;
    if (![rms, maxError].every(Number.isFinite) ||
        !ids.every(id => Number.isFinite(points[id].x) && Number.isFinite(points[id].y))) return null;
    return {points, rms, maxError};
  }

  root.Geo = Object.freeze({solve, solveRanges, layoutFromSides});
})(typeof window !== 'undefined' ? window : globalThis);
