/** Compile-time polyline resampling. Viewer morphs with linear interpolation. */

export const SAMPLE_COUNT = 24;

function finitePoint(point) {
  return Array.isArray(point) && point.length >= 2
    && Number.isFinite(point[0]) && Number.isFinite(point[1]);
}

/**
 * Resample a polyline to `count` arc-length-spaced [x, y] points.
 * Degenerate (zero-length or empty) routes repeat the first finite point.
 */
export function resamplePolyline(points, count = SAMPLE_COUNT) {
  const samples = Math.max(2, Math.floor(Number(count)) || SAMPLE_COUNT);
  const clean = (Array.isArray(points) ? points : []).filter(finitePoint)
    .map((point) => [point[0], point[1]]);
  if (!clean.length) {
    return Array.from({ length: samples }, () => [0, 0]);
  }
  if (clean.length === 1) {
    return Array.from({ length: samples }, () => [clean[0][0], clean[0][1]]);
  }
  const lengths = [];
  let total = 0;
  for (let index = 1; index < clean.length; index += 1) {
    const dx = clean[index][0] - clean[index - 1][0];
    const dy = clean[index][1] - clean[index - 1][1];
    const length = Math.hypot(dx, dy);
    lengths.push(length);
    total += length;
  }
  if (!(total > 0)) {
    return Array.from({ length: samples }, () => [clean[0][0], clean[0][1]]);
  }
  const out = [];
  for (let sample = 0; sample < samples; sample += 1) {
    const at = (sample / (samples - 1)) * total;
    let walked = 0;
    let chosen = clean[clean.length - 1];
    for (let index = 0; index < lengths.length; index += 1) {
      const next = walked + lengths[index];
      if (at <= next || index === lengths.length - 1) {
        const span = lengths[index];
        const t = span > 0 ? Math.min(1, Math.max(0, (at - walked) / span)) : 0;
        const a = clean[index];
        const b = clean[index + 1];
        chosen = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        break;
      }
      walked = next;
    }
    out.push(chosen);
  }
  return out;
}

export function polylinePath(points) {
  const clean = (Array.isArray(points) ? points : []).filter(finitePoint);
  if (!clean.length) return '';
  let path = `M ${clean[0][0]} ${clean[0][1]}`;
  for (let index = 1; index < clean.length; index += 1) {
    path += ` L ${clean[index][0]} ${clean[index][1]}`;
  }
  return path;
}

export function concatPolylines(parts) {
  const merged = [];
  for (const part of parts || []) {
    const clean = (Array.isArray(part) ? part : []).filter(finitePoint);
    if (!clean.length) continue;
    if (merged.length) {
      const last = merged[merged.length - 1];
      const first = clean[0];
      if (Math.hypot(last[0] - first[0], last[1] - first[1]) < 0.01) {
        merged.push(...clean.slice(1));
        continue;
      }
    }
    merged.push(...clean);
  }
  return merged;
}
