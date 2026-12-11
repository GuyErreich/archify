import { concatPolylines, resamplePolyline } from './resample.mjs';

const POSITION_EPS = 0.5;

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

export function buildTransitions(states) {
  const transitions = {};
  for (let index = 0; index < states.length; index += 1) {
    for (let other = 0; other < states.length; other += 1) {
      if (index === other) continue;
      const key = `${states[index].id}>${states[other].id}`;
      transitions[key] = matchPair(states[index], states[other]);
    }
  }
  return transitions;
}
