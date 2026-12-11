import {
  isCameraFrame,
  isTransitionPreset,
  storyUsesDirectorStates,
  TRANSITION_PRESETS,
  unionNodeFrameIds,
  validateStoryDirector,
} from '../director/validate.mjs';
import { NODE_COLLECTIONS } from '../renderers/shared/node-collections.mjs';
import { validateSchema } from '../renderers/shared/validator.mjs';
import { failChoreography, fromStoryBriefToChoreography } from './choreography-plan.mjs';

export const CANONICAL_STORY_LAYOUT = 'stage';
export const DEPRECATED_STORY_LAYOUTS = ['stepper', 'popover', 'rail'];
export const STORY_LAYOUTS = [CANONICAL_STORY_LAYOUT, ...DEPRECATED_STORY_LAYOUTS];
const LAYOUTS = new Set(STORY_LAYOUTS);
const DEPRECATED_LAYOUTS = new Set(DEPRECATED_STORY_LAYOUTS);
const CAMERA_ZOOM_MIN = 0.6;
const CAMERA_ZOOM_MAX = 2.2;
const PANEL_CODE_DIFF_LINE_CAP = { min: 1, max: 12 };
const PANEL_PRECEDENCE_ITEM_CAP = { min: 2, max: 5 };
const PANEL_DATA_ROW_CAP = { min: 1, max: 6 };
const FLOATING_CALLOUT_CHIP_CAP = 8;
const CARD_ANCHORS = new Set(['auto', 'top-right', 'bottom-left', 'top-left', 'bottom-right']);
const CAMERA_MODES = new Set(['auto', 'overview', 'focus']);
const CAMERA_COORD_KEYS = new Set([
  'x', 'y', 'cx', 'cy', 'width', 'height', 'viewBox', 'pan', 'position', 'left', 'top', 'translate',
]);
const CALLOUT_SIDES = new Set(['auto', 'right', 'left', 'top', 'bottom']);
const PANEL_TYPES = new Set(['code-diff', 'precedence', 'data']);
const DIFF_LINE_KINDS = new Set(['ctx', 'add', 'del']);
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
  const warnings = [];
  const raw = options.layout ?? authoredLayout(input);
  if (raw === undefined) return { layout: CANONICAL_STORY_LAYOUT, warnings };
  if (!LAYOUTS.has(raw)) {
    fail('story/invalid-layout', `Unknown layout "${raw}". Expected one of: ${STORY_LAYOUTS.join(', ')}.`, {
      stage: 'arguments',
      subject: { option: 'layout', value: raw },
      supportedFixes: [`pass layout as ${STORY_LAYOUTS.join('|')}`],
    });
  }
  if (DEPRECATED_LAYOUTS.has(raw)) {
    warnings.push({
      code: 'DEPRECATED_LAYOUT',
      layout: raw,
      message: `warn [DEPRECATED_LAYOUT] layout "${raw}" is deprecated; compiled as "${CANONICAL_STORY_LAYOUT}"`,
    });
    return { layout: CANONICAL_STORY_LAYOUT, warnings };
  }
  return { layout: raw, warnings };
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
  if (!Array.isArray(trace) && typeof trace.pulse === 'boolean') resolved.pulse = trace.pulse;
  else resolved.pulse = true;
  return resolved;
}

function clipOptional(value, limit) {
  const text = clip(value, limit);
  return text || undefined;
}

function normalizeCamera(camera, stepId, warnings) {
  const obj = asObject(camera);
  if (!obj) return undefined;
  for (const key of Object.keys(obj)) {
    if (!CAMERA_COORD_KEYS.has(key)) continue;
    fail('story/invalid-camera', `Step "${stepId}" camera.${key} is not allowed; cite node or frame ids with camera.frame.`, {
      subject: { step: stepId, option: `camera.${key}` },
      supportedFixes: ['set camera.keepInView to node/frame ids and camera.frame to tight|balanced|wide|overview'],
    });
  }
  const resolved = {};
  if (CAMERA_MODES.has(obj.mode)) resolved.mode = obj.mode;
  else if (obj.mode !== undefined) {
    fail('story/invalid-camera', `Step "${stepId}" camera.mode must be auto, overview, or focus.`, {
      subject: { step: stepId, option: 'camera.mode', value: obj.mode },
      supportedFixes: ['pass camera.mode as auto|overview|focus'],
    });
  }
  if (obj.frame !== undefined) {
    if (!isCameraFrame(obj.frame)) {
      fail('story/invalid-camera', `Step "${stepId}" camera.frame must be tight, balanced, wide, or overview.`, {
        subject: { step: stepId, option: 'camera.frame', value: obj.frame },
        supportedFixes: ['pass camera.frame as tight|balanced|wide|overview'],
      });
    }
    resolved.frame = obj.frame;
  }
  if (obj.keepInView !== undefined) {
    if (!Array.isArray(obj.keepInView) || obj.keepInView.length > 24) {
      fail('story/invalid-camera', `Step "${stepId}" camera.keepInView must be an array of at most 24 node or frame ids.`, {
        subject: { step: stepId, option: 'camera.keepInView' },
        supportedFixes: ['pass camera.keepInView as an array of node or frame ids'],
      });
    }
    resolved.keepInView = obj.keepInView.map(String);
    if (!resolved.frame) resolved.frame = 'balanced';
  }
  if (obj.targets !== undefined) {
    if (!Array.isArray(obj.targets)) {
      fail('story/invalid-camera', `Step "${stepId}" camera.targets must be an array of node or edge ids.`, {
        subject: { step: stepId, option: 'camera.targets' },
        supportedFixes: ['pass camera.targets as an array of ids from the step view'],
      });
    }
    resolved.targets = obj.targets.map(String);
  }
  if (obj.zoom !== undefined) {
    if (!Number.isFinite(obj.zoom)) {
      fail('story/invalid-camera', `Step "${stepId}" camera.zoom must be a number.`, {
        subject: { step: stepId, option: 'camera.zoom', value: obj.zoom },
        supportedFixes: [`pass camera.zoom between ${CAMERA_ZOOM_MIN} and ${CAMERA_ZOOM_MAX}`],
      });
    }
    const clamped = Math.min(CAMERA_ZOOM_MAX, Math.max(CAMERA_ZOOM_MIN, obj.zoom));
    if (clamped !== obj.zoom) {
      warnings.push({
        code: 'CAMERA_ZOOM_CLAMPED',
        stepId,
        message: `warn [CAMERA_ZOOM_CLAMPED] step "${stepId}" camera.zoom ${obj.zoom} clamped to ${clamped}`,
      });
    }
    resolved.zoom = clamped;
  }
  if (obj.padding !== undefined) {
    if (!Number.isFinite(obj.padding) || obj.padding < 0) {
      fail('story/invalid-camera', `Step "${stepId}" camera.padding must be a number ≥ 0.`, {
        subject: { step: stepId, option: 'camera.padding', value: obj.padding },
        supportedFixes: ['pass a non-negative camera.padding'],
      });
    }
    resolved.padding = obj.padding;
  }
  if (obj.durationMs !== undefined) {
    if (!Number.isFinite(obj.durationMs) || obj.durationMs < 0) {
      fail('story/invalid-camera', `Step "${stepId}" camera.durationMs must be a number ≥ 0.`, {
        subject: { step: stepId, option: 'camera.durationMs', value: obj.durationMs },
        supportedFixes: ['pass a non-negative camera.durationMs'],
      });
    }
    resolved.durationMs = obj.durationMs;
  }
  return Object.keys(resolved).length ? resolved : undefined;
}

function normalizeCard(card, stepId) {
  const obj = asObject(card);
  if (!obj) return undefined;
  if (obj.anchor !== undefined && !CARD_ANCHORS.has(obj.anchor)) {
    fail('story/invalid-card', `Step "${stepId}" card.anchor must be auto, top-right, bottom-left, top-left, or bottom-right.`, {
      subject: { step: stepId, option: 'card.anchor', value: obj.anchor },
      supportedFixes: ['pass card.anchor as auto|top-right|bottom-left|top-left|bottom-right'],
    });
  }
  return obj.anchor ? { anchor: obj.anchor } : undefined;
}

function optionalBadge(value) {
  return clipOptional(value, 24);
}

function optionalTone(value) {
  return clipOptional(value, 32);
}

function normalizePanel(panel, stepId) {
  const obj = asObject(panel);
  if (!obj) return undefined;
  if (!PANEL_TYPES.has(obj.type)) {
    fail('story/invalid-panel', `Step "${stepId}" panel.type must be code-diff, precedence, or data.`, {
      subject: { step: stepId, option: 'panel.type', value: obj.type },
      supportedFixes: ['pass panel.type as code-diff|precedence|data'],
    });
  }
  const title = clip(obj.title, 120);
  if (!title) {
    fail('story/invalid-panel', `Step "${stepId}" panel needs a title.`, {
      subject: { step: stepId, option: 'panel.title' },
      supportedFixes: ['set a non-empty panel.title'],
    });
  }
  if (obj.type === 'code-diff') {
    if (!Array.isArray(obj.lines) || obj.lines.length < PANEL_CODE_DIFF_LINE_CAP.min || obj.lines.length > PANEL_CODE_DIFF_LINE_CAP.max) {
      fail('story/invalid-panel', `Step "${stepId}" panel.code-diff needs ${PANEL_CODE_DIFF_LINE_CAP.min} to ${PANEL_CODE_DIFF_LINE_CAP.max} lines.`, {
        subject: { step: stepId, option: 'panel.lines' },
        supportedFixes: [`keep code-diff lines between ${PANEL_CODE_DIFF_LINE_CAP.min} and ${PANEL_CODE_DIFF_LINE_CAP.max}`],
      });
    }
    const lines = obj.lines.map((line, index) => {
      const entry = asObject(line) || {};
      if (!DIFF_LINE_KINDS.has(entry.kind)) {
        fail('story/invalid-panel', `Step "${stepId}" panel.code-diff line ${index + 1} kind must be ctx, add, or del.`, {
          subject: { step: stepId, option: 'panel.lines', index },
          supportedFixes: ['pass line.kind as ctx|add|del'],
        });
      }
      const resolved = { kind: entry.kind, text: String(entry.text ?? '').slice(0, 240) };
      if (Number.isInteger(entry.num) && entry.num >= 1) resolved.num = entry.num;
      return resolved;
    });
    return {
      type: 'code-diff',
      title,
      ...(clipOptional(obj.file, 240) ? { file: clip(obj.file, 240) } : {}),
      ...(optionalBadge(obj.badge) ? { badge: optionalBadge(obj.badge) } : {}),
      lines,
    };
  }
  if (obj.type === 'precedence') {
    if (!Array.isArray(obj.items) || obj.items.length < PANEL_PRECEDENCE_ITEM_CAP.min || obj.items.length > PANEL_PRECEDENCE_ITEM_CAP.max) {
      fail('story/invalid-panel', `Step "${stepId}" panel.precedence needs ${PANEL_PRECEDENCE_ITEM_CAP.min} to ${PANEL_PRECEDENCE_ITEM_CAP.max} items.`, {
        subject: { step: stepId, option: 'panel.items' },
        supportedFixes: [`keep precedence items between ${PANEL_PRECEDENCE_ITEM_CAP.min} and ${PANEL_PRECEDENCE_ITEM_CAP.max}`],
      });
    }
    const items = obj.items.map((item, index) => {
      const entry = asObject(item) || {};
      const label = clip(entry.label, 80);
      if (!Number.isFinite(entry.rank) || !label) {
        fail('story/invalid-panel', `Step "${stepId}" panel.precedence item ${index + 1} needs rank and label.`, {
          subject: { step: stepId, option: 'panel.items', index },
          supportedFixes: ['set rank and a non-empty label on each precedence item'],
        });
      }
      return {
        rank: entry.rank,
        label,
        ...(clipOptional(entry.detail, 160) ? { detail: clip(entry.detail, 160) } : {}),
        ...(optionalBadge(entry.badge) ? { badge: optionalBadge(entry.badge) } : {}),
        ...(optionalTone(entry.tone) ? { tone: optionalTone(entry.tone) } : {}),
      };
    });
    return {
      type: 'precedence',
      title,
      ...(clipOptional(obj.subtitle, 160) ? { subtitle: clip(obj.subtitle, 160) } : {}),
      items,
    };
  }
  if (!Array.isArray(obj.rows) || obj.rows.length < PANEL_DATA_ROW_CAP.min || obj.rows.length > PANEL_DATA_ROW_CAP.max) {
    fail('story/invalid-panel', `Step "${stepId}" panel.data needs ${PANEL_DATA_ROW_CAP.min} to ${PANEL_DATA_ROW_CAP.max} rows.`, {
      subject: { step: stepId, option: 'panel.rows' },
      supportedFixes: [`keep data rows between ${PANEL_DATA_ROW_CAP.min} and ${PANEL_DATA_ROW_CAP.max}`],
    });
  }
  const rows = obj.rows.map((row, index) => {
    const entry = asObject(row) || {};
    const key = clip(entry.key, 80);
    const value = clip(entry.value, 160);
    if (!key || !value) {
      fail('story/invalid-panel', `Step "${stepId}" panel.data row ${index + 1} needs key and value.`, {
        subject: { step: stepId, option: 'panel.rows', index },
        supportedFixes: ['set key and value on each data row'],
      });
    }
    return {
      key,
      value,
      ...(optionalBadge(entry.badge) ? { badge: optionalBadge(entry.badge) } : {}),
      ...(optionalTone(entry.tone) ? { tone: optionalTone(entry.tone) } : {}),
    };
  });
  return {
    type: 'data',
    title,
    ...(clipOptional(obj.subtitle, 160) ? { subtitle: clip(obj.subtitle, 160) } : {}),
    rows,
  };
}

function normalizeFloatingCallout(callout, stepId) {
  const obj = asObject(callout);
  if (!obj) return undefined;
  if (obj.targetType !== 'edge' && obj.targetType !== 'node') {
    fail('story/invalid-callout', `Step "${stepId}" floatingCallout.targetType must be edge or node.`, {
      subject: { step: stepId, option: 'floatingCallout.targetType', value: obj.targetType },
      supportedFixes: ['pass floatingCallout.targetType as edge|node'],
    });
  }
  const targetId = String(obj.targetId || '').trim();
  const heading = clip(obj.heading, 80);
  const summary = clip(obj.summary, 240);
  if (!targetId || !heading || !summary) {
    fail('story/invalid-callout', `Step "${stepId}" floatingCallout needs targetId, heading, and summary.`, {
      subject: { step: stepId, option: 'floatingCallout' },
      supportedFixes: ['set targetId, heading, and summary on floatingCallout'],
    });
  }
  if (obj.chips !== undefined) {
    if (!Array.isArray(obj.chips) || obj.chips.length > FLOATING_CALLOUT_CHIP_CAP) {
      fail('story/invalid-callout', `Step "${stepId}" floatingCallout supports at most ${FLOATING_CALLOUT_CHIP_CAP} chips.`, {
        subject: { step: stepId, option: 'floatingCallout.chips' },
        supportedFixes: [`keep floatingCallout.chips to ${FLOATING_CALLOUT_CHIP_CAP} or fewer`],
      });
    }
  }
  if (obj.side !== undefined && !CALLOUT_SIDES.has(obj.side)) {
    fail('story/invalid-callout', `Step "${stepId}" floatingCallout.side must be auto, right, left, top, or bottom.`, {
      subject: { step: stepId, option: 'floatingCallout.side', value: obj.side },
      supportedFixes: ['pass floatingCallout.side as auto|right|left|top|bottom'],
    });
  }
  const chips = Array.isArray(obj.chips)
    ? obj.chips.map((chip) => clip(chip, 32)).filter(Boolean)
    : undefined;
  return {
    targetType: obj.targetType,
    targetId,
    heading,
    summary,
    ...(clipOptional(obj.routeLabel, 80) ? { routeLabel: clip(obj.routeLabel, 80) } : {}),
    ...(chips && chips.length ? { chips } : {}),
    ...(obj.side ? { side: obj.side } : {}),
  };
}

function normalizeDirectorFields(step, id) {
  const resolved = {};
  if (step.state !== undefined) {
    const state = String(step.state).trim();
    if (!ID_PATTERN.test(state)) {
      fail('story/invalid-state', `Step "${id}" state must be a director state id.`, {
        subject: { step: id, option: 'state', value: step.state },
        supportedFixes: ['set step.state to a compiled director state id'],
      });
    }
    resolved.state = state;
  }
  if (step.switchOptions !== undefined) {
    if (!Array.isArray(step.switchOptions) || step.switchOptions.length < 2 || step.switchOptions.length > 6) {
      fail('story/invalid-switch', `Step "${id}" switchOptions must list 2 to 6 director state ids.`, {
        subject: { step: id, option: 'switchOptions' },
        supportedFixes: ['pass 2 to 6 unique compiled director state ids'],
      });
    }
    resolved.switchOptions = unique(step.switchOptions.map(String));
    if (resolved.switchOptions.length !== step.switchOptions.length) {
      fail('story/invalid-switch', `Step "${id}" switchOptions must be unique.`, {
        subject: { step: id, option: 'switchOptions' },
        supportedFixes: ['remove duplicate switchOptions ids'],
      });
    }
  }
  if (step.transition !== undefined && typeof step.transition === 'string') {
    if (!isTransitionPreset(step.transition)) {
      fail('story/invalid-transition', `Step "${id}" transition must be a known transitionPreset.`, {
        subject: { step: id, option: 'transition', value: step.transition },
        evidence: { allowed: [...TRANSITION_PRESETS] },
        supportedFixes: [`pass step.transition as ${TRANSITION_PRESETS.join('|')}`],
      });
    }
    resolved.transition = step.transition;
  }
  if (step.statePanels !== undefined) {
    const obj = asObject(step.statePanels);
    if (!obj) {
      fail('story/invalid-panel', `Step "${id}" statePanels must be an object of state id to panel.`, {
        subject: { step: id, option: 'statePanels' },
        supportedFixes: ['map each director state id to a companion panel'],
      });
    }
    const panels = {};
    for (const [stateId, panel] of Object.entries(obj)) {
      if (!ID_PATTERN.test(stateId)) {
        fail('story/invalid-state', `Step "${id}" statePanels key "${stateId}" is not a valid state id.`, {
          subject: { step: id, option: 'statePanels', state: stateId },
          supportedFixes: ['use compiled director state ids as statePanels keys'],
        });
      }
      const normalized = normalizePanel(panel, `${id}:${stateId}`);
      if (!normalized) {
        fail('story/invalid-panel', `Step "${id}" statePanels.${stateId} needs a valid companion panel.`, {
          subject: { step: id, option: 'statePanels', state: stateId },
          supportedFixes: ['pass a code-diff, precedence, or data panel'],
        });
      }
      panels[stateId] = normalized;
    }
    resolved.statePanels = panels;
  }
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

function compileSteps(spec, { storyNotesFromBrief = new Map(), warnings = [] } = {}) {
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
    const panel = normalizePanel(step.panel, id);
    const floatingCallout = normalizeFloatingCallout(step.floatingCallout, id);
    if (panel && floatingCallout) {
      fail('story/overlay-conflict', `Step "${id}" cannot combine panel and floatingCallout; use at most one secondary overlay.`, {
        subject: { step: id },
        supportedFixes: ['keep either panel or floatingCallout on the step, not both'],
      });
    }
    const detail = step.detail ? { ...step.detail } : undefined;
    const focusIds = focusNodes(step.focus);
    const highlight = unique(step.highlight || focusIds);
    const trace = normalizeTrace(step.trace);
    const camera = normalizeCamera(step.camera, id, warnings);
    const card = normalizeCard(step.card, id);
    const visible = unique(step.visible || [
      ...highlight,
      ...focusIds,
      ...(detail?.nodes || []),
    ]);
    const inspect = step.inspect
      || (step.preset === 'inspect' ? { preset: 'inspect', ...(focusIds.length ? { nodes: focusIds } : {}) } : undefined);
    const callouts = step.callouts || collectCallouts(spec, view, highlight);
    const director = normalizeDirectorFields(step, id);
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
      ...(camera ? { camera } : {}),
      ...(card ? { card } : {}),
      ...(panel ? { panel } : {}),
      ...(floatingCallout ? { floatingCallout } : {}),
      ...(detail ? { detail } : {}),
      ...(inspect ? { inspect } : {}),
      ...director,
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

function addEdgeIds(ids, edge) {
  if (!edge) return;
  if (edge.id) ids.add(String(edge.id));
  if (edge.key) ids.add(String(edge.key));
  if (edge.from && edge.to) {
    ids.add(`${edge.from}~${edge.to}`);
    ids.add(`edge:${edge.from}~${edge.to}`);
  }
}

function knownEdgeIds(indexes, factsByView = {}) {
  const ids = new Set();
  for (const index of indexes) {
    for (const edge of index.edges) addEdgeIds(ids, edge);
  }
  for (const facts of Object.values(factsByView || {})) {
    for (const edge of facts?.edges || []) addEdgeIds(ids, edge);
  }
  return ids;
}

function diagramNodeFrameIds(diagram) {
  const ids = new Set();
  if (!asObject(diagram)) return ids;
  const collection = NODE_COLLECTIONS[diagram.diagram_type];
  for (const node of (collection && diagram[collection]) || []) {
    if (node?.id) ids.add(String(node.id));
  }
  for (const key of ['boundaries', 'groups', 'lanes', 'frames', 'stages']) {
    for (const entry of diagram[key] || []) {
      if (entry?.id) ids.add(String(entry.id));
      if (entry?.label) ids.add(String(entry.label));
    }
  }
  return ids;
}

function cameraTargetIds(step, diagrams, factsByView, elements, payload) {
  const ids = new Set();
  for (const id of unionNodeFrameIds(payload)) ids.add(id);
  for (const id of diagramNodeFrameIds(diagrams?.[step.view])) ids.add(id);
  for (const node of factsByView?.[step.view]?.nodes || []) {
    if (node?.id) ids.add(String(node.id));
  }
  for (const [id, element] of Object.entries(elements || {})) {
    if (!step.view || element.view === step.view) ids.add(id);
  }
  return ids;
}

function catalogForView(viewId, diagrams, factsByView, elements, allEdgeIds) {
  const nodes = new Set();
  const edges = new Set();
  const diagram = diagrams?.[viewId];
  const facts = factsByView?.[viewId];
  if (diagram) {
    const index = indexFromDiagram(diagram, viewId);
    for (const id of index.nodes.keys()) nodes.add(id);
    for (const edge of index.edges) addEdgeIds(edges, edge);
  }
  if (facts) {
    for (const node of facts.nodes || []) {
      if (node?.id) nodes.add(String(node.id));
    }
    for (const edge of facts.edges || []) addEdgeIds(edges, edge);
  }
  if (diagram || facts) return { nodes, edges };
  for (const [id, element] of Object.entries(elements || {})) {
    if (!viewId || element.view === viewId) nodes.add(id);
  }
  if (allEdgeIds) {
    for (const id of allEdgeIds) edges.add(id);
  }
  return { nodes, edges };
}

function validateRefs(steps, elements, diagrams, viewIdsFromSpec = [], factsByView = {}, payload = null) {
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
    const catalog = catalogForView(step.view, diagrams, factsByView, elements, edgeIds);
    for (const target of step.camera?.targets || []) {
      if (!catalog.nodes.has(target) && !catalog.edges.has(String(target))) {
        fail('story/broken-ref', `Step "${step.id}" camera.targets cites unknown id "${target}".`, {
          subject: { step: step.id, target },
          supportedFixes: ['cite a node or edge id present in that step view'],
        });
      }
    }
    const keepIds = cameraTargetIds(step, diagrams, factsByView, elements, payload);
    for (const target of step.camera?.keepInView || []) {
      if (!keepIds.has(String(target)) && !catalog.nodes.has(target)) {
        fail('story/broken-ref', `Step "${step.id}" camera.keepInView cites unknown id "${target}".`, {
          subject: { step: step.id, target },
          supportedFixes: ['cite a node or frame id present in the compiled diagram'],
        });
      }
    }
    if (step.floatingCallout) {
      const { targetType, targetId } = step.floatingCallout;
      const pool = targetType === 'edge' ? catalog.edges : catalog.nodes;
      if (!pool.has(String(targetId))) {
        fail(
          'story/broken-ref',
          `Step "${step.id}" floatingCallout targetId "${targetId}" is not a ${targetType} in view "${step.view}".`,
          {
            subject: { step: step.id, targetId, targetType },
            supportedFixes: [`cite a ${targetType} id present in that step view`],
          },
        );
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
  const { layout, warnings: layoutWarnings } = resolveLayout(input, options);
  const normalized = normalizeInput(input, options);
  const diagrams = loadDiagramsFromSpec(normalized.spec, options);
  const factsByView = { ...(options.factsByView || {}) };
  const htmlByView = { ...(options.htmlByView || {}) };
  if (normalized.facts) factsByView[normalized.viewId] = normalized.facts;
  if (normalized.html) htmlByView[normalized.viewId] = normalized.html;

  const warnings = [...layoutWarnings];
  const steps = compileSteps(normalized.spec, { warnings });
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

  const directorPayload = options.directorPayload || null;
  validateRefs(
    steps,
    elements,
    diagrams,
    (normalized.spec.views || []).map((view) => view.id).filter(Boolean),
    factsByView,
    directorPayload,
  );
  validateStoryDirector(steps, directorPayload, fail);
  warnings.push(...missingExplanationWarnings(steps, elements));
  const showSwitcher = normalized.spec.showGlobalSwitcher === true;
  const document = {
    schema_version: 1,
    kind: 'story-document',
    ...(normalized.spec.id && ID_PATTERN.test(normalized.spec.id) ? { id: normalized.spec.id } : {}),
    ...(normalized.spec.title ? { title: clip(normalized.spec.title, 160) } : {}),
    layout,
    ...(normalized.spec.showGlobalSwitcher !== undefined || storyUsesDirectorStates(steps)
      ? { showGlobalSwitcher: showSwitcher }
      : {}),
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
