import { resamplePolyline, SAMPLE_COUNT } from './resample.mjs';
import { parseViewBox } from './svg-extract.mjs';

const escapeAttr = (value) => String(value)
  .replace(/&/g, '&amp;')
  .replace(/"/g, '&quot;')
  .replace(/</g, '&lt;');

function withAttrs(openTag, attrs) {
  let tag = openTag;
  for (const [name, value] of Object.entries(attrs)) {
    const encoded = escapeAttr(value);
    const existing = new RegExp(`\\s${name}="[^"]*"`);
    if (existing.test(tag)) tag = tag.replace(existing, ` ${name}="${encoded}"`);
    else tag = tag.replace(/\s*(\/?)>$/, ` ${name}="${encoded}"$1>`);
  }
  return tag;
}

function withBlockAttrs(block, attrs) {
  const open = block.open || block.svg;
  const nextOpen = withAttrs(open, attrs);
  if (!block.open || block.svg === block.open) return nextOpen;
  return nextOpen + block.svg.slice(block.open.length);
}

function applyPatches(source, patches) {
  const ordered = [...patches].sort((left, right) => right.start - left.start);
  let next = source;
  for (const patch of ordered) {
    next = next.slice(0, patch.start) + patch.replacement + next.slice(patch.end);
  }
  return next;
}

function boxPayload(entry) {
  return {
    x: entry.x,
    y: entry.y,
    width: entry.width,
    height: entry.height,
    cx: entry.cx,
    cy: entry.cy,
    ...(entry.label ? { label: entry.label } : {}),
    ...(entry.kind ? { kind: entry.kind } : {}),
  };
}

function finitePair(value) {
  return Array.isArray(value)
    && value.length === 2
    && Number.isFinite(value[0])
    && Number.isFinite(value[1]);
}

function edgePayload(edge) {
  const payload = {
    from: edge.from,
    to: edge.to,
    points: resamplePolyline(edge.points, SAMPLE_COUNT),
    label: edge.label == null ? '' : String(edge.label),
  };
  if (finitePair(edge.labelPos)) payload.labelPos = [edge.labelPos[0], edge.labelPos[1]];
  return payload;
}

function statesAttr(ids) {
  return [...ids].join(' ');
}

/**
 * Build one union SVG plus the compiled states payload for ArchifyDirector.
 */
export function emitUnion({ defaultState, mode, viewBox, compiledStates, transitions }) {
  const base = compiledStates.find((state) => state.id === defaultState) || compiledStates[0];
  const nodeOwners = new Map();
  const frameOwners = new Map();
  const edgeOwners = new Map();
  const labelOwners = new Map();

  for (const state of compiledStates) {
    for (const [id] of state.nodes) {
      const owners = nodeOwners.get(id) || new Set();
      owners.add(state.id);
      nodeOwners.set(id, owners);
    }
    for (const [key] of state.frames) {
      const owners = frameOwners.get(key) || new Set();
      owners.add(state.id);
      frameOwners.set(key, owners);
    }
    for (const edge of state.edges) {
      const owners = edgeOwners.get(edge.key) || new Set();
      owners.add(state.id);
      edgeOwners.set(edge.key, owners);
      if (!edge.labelBlock && !(edge.label && String(edge.label).length)) continue;
      const labelOwner = labelOwners.get(edge.key) || new Set();
      labelOwner.add(state.id);
      labelOwners.set(edge.key, labelOwner);
    }
  }

  const patches = [];
  for (const [id, node] of base.nodes) {
    patches.push({
      start: node.start,
      end: node.start + node.open.length,
      replacement: withAttrs(node.open, {
        'data-director-el': 'node',
        'data-director-states': statesAttr(nodeOwners.get(id)),
      }),
    });
  }
  for (const [key, frame] of base.frames) {
    for (const part of frame.parts) {
      patches.push({
        start: part.start,
        end: part.start + part.open.length,
        replacement: withAttrs(part.open, {
          'data-director-el': 'frame',
          'data-director-frame': key,
          'data-director-states': statesAttr(frameOwners.get(key)),
        }),
      });
    }
  }
  for (const edge of base.edges) {
    patches.push({
      start: edge.start,
      end: edge.end,
      replacement: withAttrs(edge.svg, {
        'data-director-el': 'edge',
        'data-director-key': edge.key,
        'data-director-states': statesAttr(edgeOwners.get(edge.key)),
      }),
    });
    if (edge.labelBlock) {
      patches.push({
        start: edge.labelBlock.start,
        end: edge.labelBlock.start + edge.labelBlock.open.length,
        replacement: withAttrs(edge.labelBlock.open, {
          'data-director-el': 'edge-label',
          'data-director-key': edge.key,
          'data-director-states': statesAttr(labelOwners.get(edge.key) || edgeOwners.get(edge.key)),
        }),
      });
    }
  }

  let svg = applyPatches(base.svg, patches);

  const extras = [];
  const seenNodes = new Set(base.nodes.keys());
  const seenFrames = new Set(base.frames.keys());
  const seenEdges = new Set(base.edges.map((edge) => edge.key));
  const seenLabels = new Set(base.edges.filter((edge) => edge.labelBlock).map((edge) => edge.key));
  for (const state of compiledStates) {
    if (state.id === base.id) continue;
    for (const [id, node] of state.nodes) {
      if (seenNodes.has(id)) continue;
      seenNodes.add(id);
      extras.push(withBlockAttrs(node, {
        'data-director-el': 'node',
        'data-director-states': statesAttr(nodeOwners.get(id)),
      }));
    }
    for (const [key, frame] of state.frames) {
      if (seenFrames.has(key)) continue;
      seenFrames.add(key);
      for (const part of frame.parts) {
        extras.push(withBlockAttrs(part, {
          'data-director-el': 'frame',
          'data-director-frame': key,
          'data-director-states': statesAttr(frameOwners.get(key)),
        }));
      }
    }
    for (const edge of state.edges) {
      if (!seenEdges.has(edge.key)) {
        seenEdges.add(edge.key);
        extras.push(withBlockAttrs(edge, {
          'data-director-el': 'edge',
          'data-director-key': edge.key,
          'data-director-states': statesAttr(edgeOwners.get(edge.key)),
        }));
      }
      if (!edge.labelBlock || seenLabels.has(edge.key)) continue;
      seenLabels.add(edge.key);
      extras.push(withBlockAttrs(edge.labelBlock, {
        'data-director-el': 'edge-label',
        'data-director-key': edge.key,
        'data-director-states': statesAttr(labelOwners.get(edge.key) || edgeOwners.get(edge.key)),
      }));
    }
  }

  if (extras.length) {
    svg = svg.replace(/<\/svg>\s*$/, `${extras.join('\n')}\n      </svg>`);
  }

  const [x, y, w, h] = viewBox;
  svg = svg.replace(/\bviewBox="[^"]*"/, `viewBox="${x} ${y} ${w} ${h}"`);

  const payloadStates = compiledStates.map((state) => ({
    id: state.id,
    label: state.label,
    ...(state.summary ? { summary: state.summary } : {}),
    ...(state.tradeoffs ? { tradeoffs: state.tradeoffs } : {}),
    ...(state.metrics ? { metrics: state.metrics } : {}),
    ...(state.transition ? { transition: state.transition } : {}),
    nodes: Object.fromEntries([...state.nodes].map(([id, node]) => [id, boxPayload(node)])),
    frames: Object.fromEntries([...state.frames].map(([key, frame]) => [key, boxPayload(frame)])),
    edges: Object.fromEntries(state.edges.map((edge) => [edge.key, edgePayload(edge)])),
  }));

  const payloadTransitions = {};
  for (const [key, transition] of Object.entries(transitions)) {
    payloadTransitions[key] = {
      preset: transition.preset,
      nodes: transition.nodes,
      frames: transition.frames,
      edges: transition.edges,
    };
  }

  return {
    svg,
    payload: {
      version: 1,
      mode,
      defaultState: base.id,
      viewBox,
      states: payloadStates,
      transitions: payloadTransitions,
    },
    sampleCount: SAMPLE_COUNT,
  };
}

export function directorBootCss(stateIds, defaultState) {
  const hide = (selector) => `${selector}{visibility:hidden;pointer-events:none}`;
  const unready = 'html:not([data-director-ready="true"])';
  const rules = [
    hide(`${unready}:not([data-director-state]) [data-director-states]:not([data-director-states~="${defaultState}"])`),
  ];
  for (const id of stateIds) {
    rules.push(hide(`${unready}[data-director-state="${id}"] [data-director-states]:not([data-director-states~="${id}"])`));
    if (id === defaultState) continue;
    rules.push(`${unready}[data-director-state="${id}"] .diagram-container{visibility:hidden}`);
  }
  const notKnown = stateIds.map((id) => `:not([data-director-state="${id}"])`).join('');
  rules.push(hide(`${unready}[data-director-state]${notKnown} [data-director-states]:not([data-director-states~="${defaultState}"])`));
  return rules.join('');
}

export { parseViewBox };
