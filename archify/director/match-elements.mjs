import { concatPolylines, resamplePolyline } from './resample.mjs';

const POSITION_EPS = 0.5;
const SLOT_EPS = 8;

export const TRANSITION_PRESETS = Object.freeze([
  'standard',
  'insert-between',
  'swap-in-place',
  'expand-fanout',
  'collapse-merge',
  'instant',
]);

const PRESET_SET = new Set(TRANSITION_PRESETS);

export function isTransitionPreset(value) {
  return PRESET_SET.has(value);
}

function movedBox(a, b) {
  if (!a || !b) return false;
  return Math.abs(a.x - b.x) > POSITION_EPS
    || Math.abs(a.y - b.y) > POSITION_EPS
    || Math.abs(a.width - b.width) > POSITION_EPS
    || Math.abs(a.height - b.height) > POSITION_EPS;
}

function modifiedBox(a, b) {
  if (!a || !b) return false;
  return (a.label || '') !== (b.label || '') || (a.kind || '') !== (b.kind || '');
}

function classifyBox(from, to) {
  if (!from && to) return 'added';
  if (from && !to) return 'removed';
  if (modifiedBox(from, to)) return 'modified';
  if (movedBox(from, to)) return 'moved';
  return 'unchanged';
}

function edgeTuple(edge) {
  return `${edge.from}\u001f${edge.to}\u001f${edge.label ?? ''}`;
}

function indexEdges(edges) {
  const byId = new Map();
  const byTuple = new Map();
  for (const edge of edges) {
    if (edge.id) byId.set(String(edge.id), edge);
    byTuple.set(edgeTuple(edge), edge);
  }
  return { byId, byTuple, list: edges };
}

/**
 * Detect Client→API becoming Client→LB plus LB→API when a node is inserted.
 */
function rewireTarget(fromEdge, toEdges, addedNodeIds) {
  if (!addedNodeIds.size) return null;
  const outgoing = toEdges.filter((edge) => edge.from === fromEdge.from);
  const incoming = toEdges.filter((edge) => edge.to === fromEdge.to);
  for (const first of outgoing) {
    if (!addedNodeIds.has(first.to)) continue;
    const second = incoming.find((edge) => edge.from === first.to);
    if (second) return { first, second, via: first.to };
  }
  return null;
}

/**
 * Detect Client→LB plus LB→API collapsing back to Client→API when a node is removed.
 */
function collapseSource(fromEdge, fromEdges, toEdges, removedNodeIds) {
  if (!removedNodeIds.size || !removedNodeIds.has(fromEdge.to)) return null;
  const second = fromEdges.find((edge) => edge.from === fromEdge.to);
  if (!second) return null;
  const collapsed = toEdges.find((edge) => edge.from === fromEdge.from && edge.to === second.to);
  if (!collapsed) return null;
  return { target: collapsed, via: fromEdge.to, companion: second };
}

export function matchPair(fromState, toState) {
  const nodes = {};
  const nodeIds = new Set([...fromState.nodes.keys(), ...toState.nodes.keys()]);
  for (const id of nodeIds) {
    nodes[id] = classifyBox(fromState.nodes.get(id), toState.nodes.get(id));
  }
  const addedNodes = new Set(Object.entries(nodes).filter(([, status]) => status === 'added').map(([id]) => id));
  const removedNodes = new Set(Object.entries(nodes).filter(([, status]) => status === 'removed').map(([id]) => id));

  const frames = {};
  const frameKeys = new Set([...fromState.frames.keys(), ...toState.frames.keys()]);
  for (const key of frameKeys) {
    frames[key] = classifyBox(fromState.frames.get(key), toState.frames.get(key));
  }

  const fromIndex = indexEdges(fromState.edges);
  const toIndex = indexEdges(toState.edges);
  const usedTo = new Set();
  const edges = {};
  const pairs = [];

  function claim(fromEdge, toEdge, status) {
    edges[fromEdge.key] = status;
    usedTo.add(toEdge.key);
    pairs.push({ from: fromEdge, to: toEdge, status });
  }

  for (const fromEdge of fromIndex.list) {
    const byId = fromEdge.id ? toIndex.byId.get(String(fromEdge.id)) : null;
    if (byId && !usedTo.has(byId.key)) {
      const status = fromEdge.from === byId.from && fromEdge.to === byId.to ? 'unchanged' : 'rewired';
      claim(fromEdge, byId, status === 'unchanged' && fromEdge.label !== byId.label ? 'modified' : status);
      continue;
    }
    const byTuple = toIndex.byTuple.get(edgeTuple(fromEdge));
    if (byTuple && !usedTo.has(byTuple.key)) {
      claim(fromEdge, byTuple, 'unchanged');
      continue;
    }
    const availableTo = toIndex.list.filter((edge) => !usedTo.has(edge.key));
    const rewired = rewireTarget(fromEdge, availableTo, addedNodes);
    if (rewired) {
      const morphPoints = resamplePolyline(concatPolylines([rewired.first.points, rewired.second.points]));
      edges[fromEdge.key] = 'rewired';
      usedTo.add(rewired.first.key);
      pairs.push({
        from: fromEdge,
        to: { ...rewired.first, points: morphPoints, morphVia: rewired.via },
        status: 'rewired',
      });
      continue;
    }
    const collapsed = collapseSource(fromEdge, fromIndex.list, availableTo, removedNodes);
    if (collapsed && !usedTo.has(collapsed.target.key)) {
      edges[fromEdge.key] = 'rewired';
      usedTo.add(collapsed.target.key);
      pairs.push({ from: fromEdge, to: collapsed.target, status: 'rewired' });
      continue;
    }
    edges[fromEdge.key] = 'removed';
    pairs.push({ from: fromEdge, to: null, status: 'removed' });
  }

  for (const toEdge of toIndex.list) {
    if (usedTo.has(toEdge.key)) continue;
    edges[toEdge.key] = 'added';
    pairs.push({ from: null, to: toEdge, status: 'added' });
  }

  return { nodes, frames, edges, pairs };
}

function listed(nodes, status) {
  return Object.entries(nodes).filter(([, value]) => value === status).map(([id]) => id);
}

function hasEdge(state, from, to) {
  return state.edges.some((edge) => edge.from === from && edge.to === to);
}

function isInsertBetween(fromState, toState, match) {
  const added = listed(match.nodes, 'added');
  if (!added.length) return false;
  const addedSet = new Set(added);
  for (const edge of fromState.edges) {
    for (const via of addedSet) {
      if (hasEdge(toState, edge.from, via) && hasEdge(toState, via, edge.to)) return true;
    }
  }
  return false;
}

function boxesShareSlot(fromBox, toBox) {
  if (!fromBox || !toBox) return false;
  const overlap = fromBox.x < toBox.x + toBox.width
    && fromBox.x + fromBox.width > toBox.x
    && fromBox.y < toBox.y + toBox.height
    && fromBox.y + fromBox.height > toBox.y;
  if (overlap) return true;
  const dx = (fromBox.cx ?? fromBox.x + fromBox.width / 2) - (toBox.cx ?? toBox.x + toBox.width / 2);
  const dy = (fromBox.cy ?? fromBox.y + fromBox.height / 2) - (toBox.cy ?? toBox.y + toBox.height / 2);
  return Math.hypot(dx, dy) <= SLOT_EPS;
}

function isSwapInPlace(fromState, toState, match) {
  const added = listed(match.nodes, 'added');
  const removed = listed(match.nodes, 'removed');
  if (!added.length || !removed.length) return false;
  for (const addedId of added) {
    const next = toState.nodes.get(addedId);
    for (const removedId of removed) {
      if (boxesShareSlot(fromState.nodes.get(removedId), next)) return true;
    }
  }
  return false;
}

function grouped(edges, pickKey, pickValue, allow) {
  const groups = new Map();
  for (const edge of edges) {
    const value = pickValue(edge);
    if (!allow.has(value)) continue;
    const key = pickKey(edge);
    const list = groups.get(key) || [];
    list.push(value);
    groups.set(key, list);
  }
  return [...groups.values()].some((ids) => new Set(ids).size >= 2);
}

function isExpandFanout(toState, match) {
  const added = listed(match.nodes, 'added');
  const removed = listed(match.nodes, 'removed');
  if (added.length - removed.length < 2) return false;
  return grouped(toState.edges, (edge) => edge.from, (edge) => edge.to, new Set(added));
}

function isCollapseMerge(fromState, match) {
  const added = listed(match.nodes, 'added');
  const removed = listed(match.nodes, 'removed');
  if (removed.length - added.length < 2) return false;
  const removedSet = new Set(removed);
  return grouped(fromState.edges, (edge) => edge.from, (edge) => edge.to, removedSet)
    || grouped(fromState.edges, (edge) => edge.to, (edge) => edge.from, removedSet);
}

export function inferTransitionPreset(fromState, toState, match) {
  if (isInsertBetween(fromState, toState, match)) return 'insert-between';
  if (isSwapInPlace(fromState, toState, match)) return 'swap-in-place';
  if (isExpandFanout(toState, match)) return 'expand-fanout';
  if (isCollapseMerge(fromState, match)) return 'collapse-merge';
  return 'standard';
}

export function resolveTransitionPreset(fromState, toState, match, authored = {}) {
  const key = `${fromState.id}>${toState.id}`;
  return authored.pairs?.get(key)
    || authored.states?.get(toState.id)
    || authored.states?.get(fromState.id)
    || inferTransitionPreset(fromState, toState, match);
}

export function buildTransitions(states, authored) {
  const transitions = {};
  for (let index = 0; index < states.length; index += 1) {
    for (let other = 0; other < states.length; other += 1) {
      if (index === other) continue;
      const fromState = states[index];
      const toState = states[other];
      const match = matchPair(fromState, toState);
      const key = `${fromState.id}>${toState.id}`;
      transitions[key] = {
        ...match,
        preset: resolveTransitionPreset(fromState, toState, match, authored),
      };
    }
  }
  return transitions;
}
