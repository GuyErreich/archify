/** Pull node, frame, and edge geometry from a rendered diagram SVG. */

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function parseAttributes(tag) {
  const attrs = {};
  for (const match of String(tag).matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)="([^"]*)"/g)) {
    attrs[match[1]] = match[2];
  }
  return attrs;
}

function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export function findBalancedTag(source, attrName, attrValue, tag = 'g') {
  const start = new RegExp(`<${tag}\\b[^>]*\\b${escapeRegex(attrName)}="${escapeRegex(attrValue)}"[^>]*>`).exec(source);
  if (!start) return null;
  if (start[0].endsWith('/>')) {
    return { start: start.index, end: start.index + start[0].length, open: start[0], svg: start[0] };
  }
  const tokens = new RegExp(`<${tag}\\b|</${tag}>`, 'g');
  tokens.lastIndex = start.index;
  let depth = 0;
  for (let match = tokens.exec(source); match; match = tokens.exec(source)) {
    depth += match[0].startsWith('</') ? -1 : 1;
    if (depth === 0) {
      const end = match.index + match[0].length;
      return {
        start: start.index,
        end,
        open: start[0],
        svg: source.slice(start.index, end),
      };
    }
  }
  return null;
}

export function extractDiagramSvg(html) {
  const container = html.search(/<div\b[^>]*\bclass="diagram-container"/);
  const searchFrom = container >= 0 ? container : 0;
  const start = html.slice(searchFrom).search(/<svg\b/);
  if (start < 0) throw new Error('Rendered artifact is missing a diagram SVG.');
  const offset = searchFrom + start;
  const tokens = /<svg\b|<\/svg>/g;
  tokens.lastIndex = offset;
  let depth = 0;
  for (let match = tokens.exec(html); match; match = tokens.exec(html)) {
    depth += match[0] === '</svg>' ? -1 : 1;
    if (depth === 0) {
      return html.slice(offset, match.index + match[0].length);
    }
  }
  throw new Error('Rendered artifact SVG is not well-formed.');
}

export function parseViewBox(svg) {
  const match = svg.match(/\bviewBox="([^"]+)"/);
  if (!match) return [0, 0, 1000, 680];
  const parts = match[1].trim().split(/[\s,]+/).map(Number);
  if (parts.length === 4 && parts.every(Number.isFinite)) return parts;
  if (parts.length === 2 && parts.every(Number.isFinite)) return [0, 0, parts[0], parts[1]];
  return [0, 0, 1000, 680];
}

function boxFromRect(attrs) {
  const x = Number(attrs.x);
  const y = Number(attrs.y);
  const width = Number(attrs.width);
  const height = Number(attrs.height);
  if (![x, y, width, height].every(Number.isFinite)) return null;
  return { x, y, width, height, cx: x + width / 2, cy: y + height / 2 };
}

export function extractNodes(svg) {
  const nodes = new Map();
  const pattern = /<g\b([^>]*\bdata-node-id="[^"]*"[^>]*)>/g;
  for (const match of svg.matchAll(pattern)) {
    const attrs = parseAttributes(match[1]);
    const id = decodeEntities(attrs['data-node-id'] || '');
    if (!id || nodes.has(id)) continue;
    const group = findBalancedTag(svg, 'data-node-id', attrs['data-node-id']);
    if (!group) continue;
    const rectTag = group.svg.match(/<rect\b[^>]*>/);
    const box = rectTag ? boxFromRect(parseAttributes(rectTag[0])) : null;
    nodes.set(id, {
      id,
      label: decodeEntities(attrs['data-node-label'] || id),
      kind: decodeEntities(attrs['data-node-kind'] || ''),
      svg: group.svg,
      open: group.open,
      start: group.start,
      end: group.end,
      ...(box || { x: 0, y: 0, width: 0, height: 0, cx: 0, cy: 0 }),
    });
  }
  return nodes;
}

export function extractFrames(svg) {
  const frames = new Map();
  const pattern = /<(rect|g)\b([^>]*\bdata-composition-frame-id="[^"]*"[^>]*)>/g;
  for (const match of svg.matchAll(pattern)) {
    const tag = match[1].toLowerCase();
    const attrs = parseAttributes(match[2]);
    const rawId = decodeEntities(attrs['data-composition-frame-id'] || '');
    const label = decodeEntities(attrs['data-composition-frame-label'] || rawId);
    const kind = decodeEntities(attrs['data-composition-frame-kind'] || '');
    const key = label || rawId;
    if (!key) continue;
    const block = tag === 'rect'
      ? { start: match.index, end: match.index + match[0].length, open: match[0], svg: match[0] }
      : findBalancedTag(svg, 'data-composition-frame-id', attrs['data-composition-frame-id'], 'g');
    if (!block) continue;
    const rectTag = tag === 'rect' ? match[0] : (block.svg.match(/<rect\b[^>]*>/) || [null])[0];
    const box = rectTag ? boxFromRect(parseAttributes(rectTag)) : null;
    const current = frames.get(key) || {
      id: rawId || key,
      key,
      label,
      kind,
      parts: [],
      ...(box || { x: 0, y: 0, width: 0, height: 0, cx: 0, cy: 0 }),
    };
    if (box && (!current.width || tag === 'rect')) {
      Object.assign(current, box);
    }
    current.parts.push(block);
    frames.set(key, current);
  }
  return frames;
}

export function extractEdges(svg) {
  const edges = [];
  const seen = new Set();
  const pattern = /<path\b([^>]*\bdata-composition-points="[^"]*"[^>]*)>/g;
  for (const match of svg.matchAll(pattern)) {
    const attrs = parseAttributes(match[1]);
    const from = decodeEntities(attrs['data-edge-from'] || attrs['data-composition-edge-from'] || '');
    const to = decodeEntities(attrs['data-edge-to'] || attrs['data-composition-edge-to'] || '');
    if (!from || !to) continue;
    const explicitId = decodeEntities(attrs['data-edge-id'] || attrs['data-composition-edge-id'] || '');
    const key = explicitId || decodeEntities(attrs['data-edge-key'] || '') || `${from}~${to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const points = String(attrs['data-composition-points'] || '')
      .split(';')
      .filter(Boolean)
      .map((pair) => pair.split(',').map(Number))
      .filter((point) => point.length === 2 && point.every(Number.isFinite));
    const label = attrs['data-edge-label'] !== undefined
      ? decodeEntities(attrs['data-edge-label'])
      : undefined;
    let labelPos;
    const labelGroup = findBalancedTag(svg, 'data-edge-from', from, 'g');
    if (labelGroup && labelGroup.svg.includes('<text')) {
      const text = labelGroup.svg.match(/<text\b([^>]*)>/);
      if (text) {
        const textAttrs = parseAttributes(text[1]);
        const x = Number(textAttrs.x);
        const y = Number(textAttrs.y);
        if (Number.isFinite(x) && Number.isFinite(y)) labelPos = [x, y];
      }
    }
    edges.push({
      id: explicitId || key,
      key,
      from,
      to,
      label,
      points,
      labelPos,
      svg: match[0],
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return edges;
}

export function unionViewBox(boxes) {
  let minX = 0;
  let minY = 0;
  let maxX = 0;
  let maxY = 0;
  let used = false;
  for (const box of boxes) {
    const [x, y, w, h] = box;
    if (![x, y, w, h].every(Number.isFinite) || !(w > 0) || !(h > 0)) continue;
    if (!used) {
      minX = x;
      minY = y;
      maxX = x + w;
      maxY = y + h;
      used = true;
      continue;
    }
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  }
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  return [minX, minY, width, height];
}
