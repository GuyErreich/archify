import { NODE_COLLECTIONS } from '../renderers/shared/node-collections.mjs';
import { validateSchema } from '../renderers/shared/validator.mjs';
import { failChoreography, fromStoryBriefToChoreography } from './choreography-plan.mjs';

export const STORY_LAYOUTS = ['stepper', 'popover', 'rail'];
const LAYOUTS = new Set(STORY_LAYOUTS);
const RELATIONSHIP_COLLECTIONS = {
  architecture: 'connections',
  workflow: 'edges',
  sequence: 'messages',
  dataflow: 'flows',
  lifecycle: 'transitions',
  erd: 'relationships',
  class: 'relationships',
};
const EXPLANATION_LIMIT = 1200;
const ID_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
const FULL_SHA = /^[a-fA-F0-9]{40}$/;

const unique = (values) => [...new Set(values.filter(Boolean))];

function clip(value, limit) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (text.length <= limit) return text;
  return `${text.slice(0, limit).trimEnd()}`;
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function fail(code, message, extra = {}) {
  failChoreography(code, extra.stage || 'manifest', message, extra);
}

function authoredLayout(input) {
  const obj = asObject(input);
  if (!obj) return undefined;
  if (obj.layout !== undefined) return obj.layout;
  const brief = asObject(obj.brief);
  if (brief && brief.layout !== undefined) return brief.layout;
  return undefined;
}

function resolveLayout(input, options = {}) {
  const raw = options.layout ?? authoredLayout(input) ?? 'stepper';
  if (!LAYOUTS.has(raw)) {
    fail('story/invalid-layout', `Unknown layout "${raw}". Expected one of: ${STORY_LAYOUTS.join(', ')}.`, {
      stage: 'arguments',
      subject: { option: 'layout', value: raw },
      supportedFixes: [`pass layout as ${STORY_LAYOUTS.join('|')}`],
    });
  }
  return raw;
}

function isBrief(value) {
  return Boolean(asObject(value) && value.version === 2 && Array.isArray(value.scenes));
}

function readJsonScript(html, id) {
  if (typeof html !== 'string' || !html) return null;
  const pattern = new RegExp(`<script\\b[^>]*\\bid=["']${id}["'][^>]*>([\\s\\S]*?)</script>`, 'i');
  const match = html.match(pattern);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

function nodesOf(diagram) {
  if (!asObject(diagram)) return [];
  const collection = NODE_COLLECTIONS[diagram.diagram_type];
  return collection && Array.isArray(diagram[collection]) ? diagram[collection] : [];
}

function edgesOf(diagram) {
  if (!asObject(diagram)) return [];
  const type = diagram.diagram_type;
  const collection = RELATIONSHIP_COLLECTIONS[type];
  if (collection && Array.isArray(diagram[collection])) return diagram[collection];
  if (type === 'tree' && Array.isArray(diagram.nodes)) {
    return diagram.nodes.filter((node) => node?.parent).map((node) => ({
      id: `${node.parent}~${node.id}`,
      from: node.parent,
      to: node.id,
      label: '',
    }));
  }
  return [];
}

function laneContext(diagram, node) {
  if (!node?.lane || !Array.isArray(diagram?.lanes)) return '';
  const lane = diagram.lanes.find((entry) => entry.id === node.lane);
  return lane?.label || node.lane;
}

function boundaryContext(diagram, nodeId) {
  if (!Array.isArray(diagram?.boundaries)) return '';
  const match = diagram.boundaries.find((boundary) => Array.isArray(boundary.wraps) && boundary.wraps.includes(nodeId));
  return match?.label || '';
}

function nodeLabel(node, fallbackId) {
  return clip(node?.label || fallbackId, 160) || fallbackId;
}

function normalizeSource(source, revision) {
  if (!source || typeof source !== 'object' || !source.path) return null;
  const entry = { path: String(source.path) };
  if (Number.isInteger(source.line) && source.line >= 1) entry.line = source.line;
  const endLine = source.end_line ?? source.endLine;
  if (Number.isInteger(endLine) && endLine >= 1) entry.end_line = endLine;
  if (typeof source.label === 'string' && source.label.trim()) entry.label = clip(source.label, 48);
  const sha = source.revision && FULL_SHA.test(source.revision) ? source.revision : revision;
  if (sha && FULL_SHA.test(sha)) entry.revision = String(sha).toLowerCase();
  return entry;
}

function notesCardSummary(cards, node) {
  if (!Array.isArray(cards) || !node) return '';
  const label = node.label || node.id;
  const named = cards.find((card) => card?.title === label || card?.title === node.id);
  const notes = cards.find((card) => typeof card?.title === 'string' && /^notes$/i.test(card.title));
  const card = named || notes;
  if (!card || !Array.isArray(card.items) || !card.items.length) return '';
  return clip(card.items.filter(Boolean).join(' '), 1200);
}

function payloadSummary(payload) {
  if (!payload || typeof payload !== 'object') return '';
  return typeof payload.summary === 'string' ? clip(payload.summary, 240) : '';
}

function relatedPayloadSummary(edges, nodeId) {
  const related = edges.filter((edge) => edge.from === nodeId || edge.to === nodeId);
  for (const edge of related) {
    const summary = payloadSummary(edge.payload);
    if (summary) return summary;
  }
  return '';
}

function drilldownsOf(node) {
  if (Array.isArray(node?.drilldowns) && node.drilldowns.length) return node.drilldowns;
  if (typeof node?.href === 'string' && node.href) {
    return [{ href: node.href, label: node.label || node.id }];
  }
  return undefined;
}

function focusNodes(focus) {
  if (!focus) return [];
  if (Array.isArray(focus)) return focus.filter((id) => typeof id === 'string');
  if (Array.isArray(focus.nodes)) return focus.nodes.filter((id) => typeof id === 'string');
  return [];
}

function focusArea(focus, hasDetail) {
  if (focus && !Array.isArray(focus) && (focus.area === 'center' || focus.area === 'left')) return focus.area;
  return hasDetail ? 'left' : 'center';
}

function normalizeTrace(trace) {
  if (!trace) return undefined;
  const edges = Array.isArray(trace) ? trace : trace.edges;
  if (!Array.isArray(edges) || !edges.length) return undefined;
  const resolved = { edges: edges.map(String) };
  if (!Array.isArray(trace) && trace.id) resolved.id = trace.id;
  if (!Array.isArray(trace) && (trace.action === 'trace' || trace.action === 'parallel')) resolved.action = trace.action;
  if (!Array.isArray(trace) && Number.isFinite(trace.travel)) resolved.travel = trace.travel;
  return resolved;
}

function stepId(step, index) {
  if (typeof step?.id === 'string' && ID_PATTERN.test(step.id)) return step.id;
  return `step${index + 1}`;
}

function defaultViewId(spec, options) {
  if (typeof spec?.steps?.[0]?.view === 'string') return spec.steps[0].view;
  if (Array.isArray(spec?.views) && spec.views[0]?.id) return spec.views[0].id;
  if (options.viewId) return options.viewId;
  return 'main';
}

function collectCallouts(spec, viewId, nodeIds) {
  const view = (spec.views || []).find((entry) => entry.id === viewId);
  const merged = { ...(spec.callouts || {}), ...(view?.callouts || {}) };
  const selected = {};
  for (const id of nodeIds) {
    if (merged[id]) selected[id] = merged[id];
  }
  return Object.keys(selected).length ? selected : undefined;
}

function compileSteps(spec, { storyNotesFromBrief = new Map() } = {}) {
  if (!Array.isArray(spec?.steps) || !spec.steps.length) {
    fail('story/empty-steps', 'An interactive story needs at least one step.', {
      supportedFixes: ['add one or more steps with title and body'],
    });
  }
  const fallbackView = defaultViewId(spec, {});
  const seen = new Set();
  return spec.steps.map((step, index) => {
    const id = stepId(step, index);
    if (seen.has(id)) {
      fail('story/duplicate-step-id', `Duplicate step id "${id}".`, {
        subject: { step: id },
        supportedFixes: ['give every step a unique id'],
      });
    }
    seen.add(id);
    const view = step.view || fallbackView;
    const title = clip(step.title, 120);
    const body = clip(step.body, 240);
    if (!title || !body) {
      fail('story/invalid-step', `Step "${id}" needs a title and body.`, {
        subject: { step: id },
        supportedFixes: ['set non-empty title and body on the step'],
      });
    }
    const detail = step.detail ? { ...step.detail } : undefined;
    const focusIds = focusNodes(step.focus);
    const highlight = unique(step.highlight || focusIds);
    const trace = normalizeTrace(step.trace);
    const visible = unique(step.visible || [
      ...highlight,
      ...focusIds,
      ...(detail?.nodes || []),
    ]);
    const inspect = step.inspect
      || (step.preset === 'inspect' ? { preset: 'inspect', ...(focusIds.length ? { nodes: focusIds } : {}) } : undefined);
    const callouts = step.callouts || collectCallouts(spec, view, highlight);
    const resolved = {
      id,
      view,
      title,
      body,
      ...(step.caption || spec.caption ? { caption: clip(step.caption || spec.caption, 600) } : {}),
      ...(visible.length ? { visible } : {}),
      ...(focusIds.length ? { focus: { nodes: focusIds, area: focusArea(step.focus, Boolean(detail)) } } : {}),
      ...(highlight.length ? { highlight } : {}),
      ...(trace ? { trace } : {}),
      ...(callouts ? { callouts } : {}),
      ...(detail ? { detail } : {}),
      ...(inspect ? { inspect } : {}),
    };
    const notes = asObject(step.storyNotes) || storyNotesFromBrief.get(id) || asObject(step.notes);
    if (notes) resolved._storyNotes = notes;
    return resolved;
  });
}

function briefStoryNotes(brief, steps) {
  const notesByStep = new Map();
  if (!isBrief(brief)) return notesByStep;
  const points = [];
  for (const scene of brief.scenes || []) {
    for (const point of scene.points || []) points.push(point);
  }
  const pointSteps = steps.slice(1, 1 + points.length);
  for (const [index, point] of points.entries()) {
    const step = pointSteps[index];
    if (!step || !point?.anchor) continue;
    const text = clip(point.storyNote || point.text || point.meaning, 2000);
    if (!text) continue;
    notesByStep.set(step.id, { ...(notesByStep.get(step.id) || {}), [point.anchor]: text });
  }
  return notesByStep;
}

function collectStoryNotes(steps, input) {
  const byElement = new Map();
  const authored = asObject(input?.elements);
  if (authored) {
    for (const [elementId, info] of Object.entries(authored)) {
      const notes = asObject(info?.storyNotes);
      if (!notes) continue;
      const current = byElement.get(elementId) || {};
      for (const [stepId, text] of Object.entries(notes)) {
        const clipped = clip(text, 2000);
        if (clipped) current[stepId] = clipped;
      }
      if (Object.keys(current).length) byElement.set(elementId, current);
    }
  }
  for (const step of steps) {
    const notes = asObject(step._storyNotes);
    delete step._storyNotes;
    if (!notes) continue;
    for (const [elementId, text] of Object.entries(notes)) {
      const clipped = clip(text, 2000);
      if (!clipped) continue;
      const current = byElement.get(elementId) || {};
      current[step.id] = clipped;
      byElement.set(elementId, current);
    }
  }
  return byElement;
}

function factsAsDiagram(facts, viewId, diagramType, html) {
  if (!facts || !Array.isArray(facts.nodes)) return null;
  const explanations = readJsonScript(html, 'archify-explanations-data') || {};
  const payloads = readJsonScript(html, 'archify-payloads-data') || {};
  const evidence = readJsonScript(html, 'archify-source-evidence-data');
  return {
    viewId,
    diagram_type: diagramType || 'architecture',
    meta: {
      title: facts.title,
      ...(facts.repository?.revision ? { repository: { revision: facts.repository.revision, url: facts.repository.url || '' } } : {}),
    },
    nodes: facts.nodes.map((node) => ({
      ...node,
      type: node.kind || node.type,
      explanation: node.explanation || explanations[node.id],
      sources: node.sources?.length ? node.sources : (evidence?.nodes?.[node.id] || []),
    })),
    edges: (facts.edges || []).map((edge) => ({
      ...edge,
      payload: edge.payload || payloads[edge.id],
    })),
    cards: facts.cards || [],
    _fromFacts: true,
  };
}

function indexFromDiagram(diagram, viewId) {
  const type = diagram.diagram_type;
  const nodeList = diagram._fromFacts ? diagram.nodes : nodesOf(diagram);
  const edgeList = diagram._fromFacts ? diagram.edges : edgesOf(diagram);
  const nodes = new Map();
  for (const node of nodeList) {
    if (!node?.id) continue;
    nodes.set(node.id, node);
  }
  return {
    viewId,
    type,
    diagram,
    nodes,
    edges: edgeList,
    revision: diagram.meta?.repository?.revision,
    cards: diagram.cards || [],
  };
}

function mergeRelationship(list, entry) {
  if (list.some((item) => item.nodeId === entry.nodeId && item.id === entry.id && item.label === entry.label)) return;
  list.push(entry);
}

function relationshipsFor(nodeId, indexes, labels) {
  const incoming = [];
  const outgoing = [];
  for (const index of indexes) {
    for (const edge of index.edges) {
      const from = edge.from;
      const to = edge.to;
      if (!from || !to) continue;
      const edgeId = edge.id || `${from}~${to}`;
      const label = typeof edge.label === 'string' ? edge.label : '';
      if (to === nodeId && index.nodes.has(from)) {
        mergeRelationship(incoming, {
          ...(edgeId ? { id: String(edgeId) } : {}),
          ...(label ? { label } : {}),
          nodeId: from,
          nodeLabel: labels.get(from) || nodeLabel(index.nodes.get(from), from),
        });
      }
      if (from === nodeId && index.nodes.has(to)) {
        mergeRelationship(outgoing, {
          ...(edgeId ? { id: String(edgeId) } : {}),
          ...(label ? { label } : {}),
          nodeId: to,
          nodeLabel: labels.get(to) || nodeLabel(index.nodes.get(to), to),
        });
      }
    }
  }
  return { incoming, outgoing };
}

export function buildElementInfo({
  diagrams = {},
  factsByView = {},
  htmlByView = {},
  steps = [],
  storyNotes = new Map(),
  revision,
  cards,
} = {}) {
  const indexes = [];
  for (const [viewId, diagram] of Object.entries(diagrams || {})) {
    if (diagram) indexes.push(indexFromDiagram(diagram, viewId));
  }
  for (const [viewId, facts] of Object.entries(factsByView || {})) {
    if (indexes.some((index) => index.viewId === viewId)) continue;
    const synthetic = factsAsDiagram(facts, viewId, facts.diagramType, htmlByView[viewId]);
    if (synthetic) indexes.push(indexFromDiagram(synthetic, viewId));
  }
  if (!indexes.length) {
    fail('story/missing-diagram', 'Interactive story compilation needs at least one diagram or native HTML view.', {
      supportedFixes: ['pass views[].diagram, views[].input JSON, or a native HTML file'],
    });
  }

  const labels = new Map();
  for (const index of indexes) {
    for (const [id, node] of index.nodes) labels.set(id, nodeLabel(node, id));
  }

  const elements = {};
  for (const index of indexes) {
    const pin = index.revision && FULL_SHA.test(index.revision) ? index.revision.toLowerCase() : revision;
    for (const [id, node] of index.nodes) {
      if (elements[id]) continue;
      const explanation = clip(node.explanation, EXPLANATION_LIMIT);
      const summary = payloadSummary(node.payload)
        || relatedPayloadSummary(index.edges, id)
        || notesCardSummary(cards || index.cards, node);
      const sources = (Array.isArray(node.sources) ? node.sources : [])
        .slice(0, 3)
        .map((source) => normalizeSource(source, pin))
        .filter(Boolean);
      const drilldowns = drilldownsOf(node);
      const notes = storyNotes.get(id);
      const payload = node.payload && typeof node.payload === 'object' ? node.payload : undefined;
      const context = node.context || laneContext(index.diagram, node) || boundaryContext(index.diagram, id);
      elements[id] = {
        id,
        view: index.viewId,
        kind: String(node.type || node.kind || index.type || 'node'),
        label: nodeLabel(node, id),
        ...(node.sublabel ? { sublabel: clip(node.sublabel, 160) } : {}),
        ...(context ? { context: clip(context, 160) } : {}),
        ...(node.tag ? { tag: clip(node.tag, 80) } : {}),
        ...(summary ? { summary } : {}),
        ...(explanation ? { explanation } : {}),
        ...(sources.length ? { sources } : {}),
        ...(payload ? { payload } : {}),
        ...(drilldowns ? { drilldowns } : {}),
        relationships: relationshipsFor(id, indexes, labels),
        ...(notes && Object.keys(notes).length ? { storyNotes: notes } : {}),
      };
    }
  }
  if (!Object.keys(elements).length) {
    fail('story/missing-elements', 'The source diagram has no nodes to explain.', {
      supportedFixes: ['cite a native diagram with at least one node'],
    });
  }
  return elements;
}

function referencedIds(step) {
  return unique([
    ...(step.visible || []),
    ...(step.highlight || []),
    ...(step.focus?.nodes || []),
    ...(step.detail?.nodes || []),
    ...(step.inspect?.nodes || []),
    ...Object.keys(step.callouts || {}),
  ]);
}

function referencedEdges(step) {
  return unique(step.trace?.edges || []);
}

function knownEdgeIds(indexes, factsByView = {}) {
  const ids = new Set();
  const addEdge = (edge) => {
    if (!edge) return;
    if (edge.id) ids.add(String(edge.id));
    if (edge.key) ids.add(String(edge.key));
    if (edge.from && edge.to) {
      ids.add(`${edge.from}~${edge.to}`);
      ids.add(`edge:${edge.from}~${edge.to}`);
    }
  };
  for (const index of indexes) {
    for (const edge of index.edges) addEdge(edge);
  }
  for (const facts of Object.values(factsByView || {})) {
    for (const edge of facts?.edges || []) addEdge(edge);
  }
  return ids;
}

function validateRefs(steps, elements, diagrams, viewIdsFromSpec = [], factsByView = {}) {
  const viewIds = new Set([
    ...Object.keys(diagrams || {}),
    ...Object.keys(factsByView || {}),
    ...viewIdsFromSpec,
    ...Object.values(elements).map((element) => element.view),
  ]);
  const indexes = Object.entries(diagrams || {}).map(([viewId, diagram]) => indexFromDiagram(diagram, viewId));
  const edgeIds = knownEdgeIds(indexes, factsByView);
  for (const step of steps) {
    if (viewIds.size && step.view && !viewIds.has(step.view) && !Object.values(elements).some((element) => element.view === step.view)) {
      fail('story/broken-ref', `Step "${step.id}" references unknown view "${step.view}".`, {
        subject: { step: step.id, view: step.view },
        supportedFixes: ['cite a view id declared in views[]'],
      });
    }
    for (const elementId of referencedIds(step)) {
      if (!elements[elementId]) {
        fail('story/unknown-element', `Step "${step.id}" references unknown element id "${elementId}".`, {
          subject: { step: step.id, element: elementId },
          supportedFixes: ['cite an element id present in the diagram'],
        });
      }
    }
    for (const edgeId of referencedEdges(step)) {
      if (edgeIds.size && !edgeIds.has(String(edgeId))) {
        fail('story/broken-ref', `Step "${step.id}" traces unknown edge "${edgeId}".`, {
          subject: { step: step.id, edge: edgeId },
          supportedFixes: ['cite an authored edge id or from~to key present in that view'],
        });
      }
    }
  }
}

function missingExplanationWarnings(steps, elements) {
  const warnings = [];
  for (const step of steps) {
    for (const elementId of step.highlight || []) {
      const element = elements[elementId];
      if (!element) continue;
      const note = element.storyNotes?.[step.id];
      if (element.explanation || (typeof note === 'string' && note.trim())) continue;
      warnings.push({
        code: 'MISSING_EXPLANATION',
        stepId: step.id,
        elementId,
        message: `warn [MISSING_EXPLANATION] step "${step.id}" highlights "${elementId}" with no explanation or storyNote`,
      });
    }
  }
  return warnings;
}

function loadDiagramsFromSpec(spec, options = {}) {
  const diagrams = { ...(options.diagrams || {}) };
  for (const view of spec.views || []) {
    if (diagrams[view.id]) continue;
    if (view.diagram) diagrams[view.id] = view.diagram;
  }
  return diagrams;
}

function normalizeInput(input, options = {}) {
  const bundle = asObject(input) || {};
  const html = options.html || bundle.html;
  const facts = options.facts || bundle.facts;
  const brief = isBrief(bundle.brief) ? bundle.brief : (isBrief(bundle) ? bundle : (isBrief(options.brief) ? options.brief : null));
  if (brief) {
    const viewId = options.viewId || 'main';
    const diagramType = options.diagramType || bundle.diagramType || facts?.diagramType || 'architecture';
    const spec = fromStoryBriefToChoreography(brief, facts || { nodes: [], edges: [], title: brief.title }, {
      viewId,
      diagramType,
      locale: options.locale || 'en',
    });
    return { spec, brief, html, facts, viewId, diagramType };
  }
  if (Array.isArray(bundle.steps)) {
    return {
      spec: bundle,
      brief: null,
      html,
      facts,
      viewId: defaultViewId(bundle, options),
      diagramType: options.diagramType || bundle.views?.[0]?.type,
    };
  }
  fail('story/invalid-input', 'compileInteractiveStory expects a choreography JSON object or a native HTML + brief JSON pair.', {
    supportedFixes: ['pass a story-choreography object, or { html, brief, facts }'],
  });
  return undefined;
}

export function compileInteractiveStory(input, options = {}) {
  const layout = resolveLayout(input, options);
  const normalized = normalizeInput(input, options);
  const diagrams = loadDiagramsFromSpec(normalized.spec, options);
  const factsByView = { ...(options.factsByView || {}) };
  const htmlByView = { ...(options.htmlByView || {}) };
  if (normalized.facts) factsByView[normalized.viewId] = normalized.facts;
  if (normalized.html) htmlByView[normalized.viewId] = normalized.html;

  const steps = compileSteps(normalized.spec);
  const notesFromBrief = briefStoryNotes(normalized.brief, steps);
  for (const [stepId, notes] of notesFromBrief) {
    const step = steps.find((entry) => entry.id === stepId);
    if (!step) continue;
    step._storyNotes = { ...(step._storyNotes || {}), ...notes };
  }
  const storyNotes = collectStoryNotes(steps, normalized.spec);
  const revision = options.revision
    || normalized.spec.views?.map((view) => view.diagram?.meta?.repository?.revision).find((sha) => sha && FULL_SHA.test(sha))
    || Object.values(diagrams).map((diagram) => diagram?.meta?.repository?.revision).find((sha) => sha && FULL_SHA.test(sha))
    || normalized.facts?.repository?.revision;

  const elements = buildElementInfo({
    diagrams,
    factsByView,
    htmlByView,
    steps,
    storyNotes,
    revision: revision && FULL_SHA.test(revision) ? revision.toLowerCase() : undefined,
    cards: options.cards,
  });

  validateRefs(
    steps,
    elements,
    diagrams,
    (normalized.spec.views || []).map((view) => view.id).filter(Boolean),
    factsByView,
  );
  const warnings = missingExplanationWarnings(steps, elements);
  const document = {
    schema_version: 1,
    kind: 'story-document',
    ...(normalized.spec.id && ID_PATTERN.test(normalized.spec.id) ? { id: normalized.spec.id } : {}),
    ...(normalized.spec.title ? { title: clip(normalized.spec.title, 160) } : {}),
    layout,
    steps,
    elements,
  };
  try {
    validateSchema('storyDocument', document);
  } catch (error) {
    const message = error.message || 'Compiled story document failed schema validation.';
    fail('story/invalid-document', message, {
      stage: 'compile',
      subject: { schema: 'story-document' },
      supportedFixes: ['fix unknown element ids, empty steps, or invalid layout and retry'],
    });
  }
  return { document, warnings };
}
