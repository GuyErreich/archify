import fs from 'node:fs';
import path from 'node:path';
import { createOwnedTempDirectory } from '../renderers/shared/owned-temp-directory.mjs';
import { rendererPath, runNode, rendererEnv } from '../bin/cli/runtime.mjs';
import {
  extractDiagramSvg,
  extractNodes,
  extractFrames,
  extractEdges,
  parseViewBox,
  unionViewBox,
} from './svg-extract.mjs';
import { buildTransitions, isTransitionPreset, TRANSITION_PRESETS } from './match-elements.mjs';
import { directorBootCss, emitUnion } from './emit-union.mjs';
import { readDirectorPayload, validateDirectorPayload } from './validate.mjs';

export const DIRECTOR_TYPES = [
  'architecture',
  'workflow',
  'sequence',
  'dataflow',
  'lifecycle',
  'erd',
  'tree',
  'class',
  'timeline',
  'waterfall',
];

const ID_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
const MAX_STATES = 12;

function serializeScriptJson(value) {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026');
}

function directorError(message, code = 'director/invalid-input', details = {}) {
  const error = new Error(message);
  error.archifyArgument = {
    code,
    subject: details.subject || {},
    evidence: details.evidence || {},
    supportedFixes: details.supportedFixes || ['correct the director input and retry'],
  };
  return error;
}

function inferType(diagram, fallback) {
  const type = diagram?.diagram_type || fallback;
  if (!DIRECTOR_TYPES.includes(type)) {
    throw directorError(
      `Director can compile native diagrams (${DIRECTOR_TYPES.join(', ')}), not "${type || 'unknown'}".`,
      'director/unsupported-type',
      { subject: { type: type || '' }, supportedFixes: [`use one of: ${DIRECTOR_TYPES.join(', ')}`] },
    );
  }
  return type;
}

function readJson(filePath) {
  let text;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    throw directorError(`Input could not be read: ${error.message}`, 'director/input-read', {
      subject: { input: filePath },
      evidence: { reason: error.message },
    });
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw directorError(`Input JSON could not be parsed: ${error.message}`, 'director/json-parse', {
      subject: { input: filePath },
      evidence: { reason: error.message },
    });
  }
}

function normalizeState(raw, index, { baseDir, fallbackType }) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw directorError('Each state must be an object with an id and a diagram source.', 'director/invalid-state', {
      subject: { index },
    });
  }
  const id = String(raw.id || '').trim();
  if (!ID_PATTERN.test(id)) {
    throw directorError(`State id "${id || '(empty)'}" is not a valid identifier.`, 'director/invalid-id', {
      subject: { id },
      supportedFixes: ['use an id matching ^[a-zA-Z][a-zA-Z0-9_-]*$'],
    });
  }
  let diagram = raw.diagram;
  let sourcePath = raw.file || raw.source;
  if (typeof sourcePath === 'string') {
    sourcePath = path.resolve(baseDir, sourcePath);
    diagram = readJson(sourcePath);
  }
  if (!diagram || typeof diagram !== 'object') {
    throw directorError(`State "${id}" is missing a diagram object or file.`, 'director/missing-diagram', {
      subject: { id },
      supportedFixes: ['set states[].diagram or states[].file to a native diagram JSON document'],
    });
  }
  const type = inferType(diagram, raw.type || fallbackType);
  const label = String(raw.label || id).trim() || id;
  return {
    id,
    label: label.slice(0, 80),
    summary: raw.summary ? String(raw.summary).slice(0, 400) : undefined,
    tradeoffs: raw.tradeoffs ? String(raw.tradeoffs).slice(0, 400) : undefined,
    metrics: raw.metrics && typeof raw.metrics === 'object' ? raw.metrics : undefined,
    transition: readPreset(raw.transition, { state: id, option: 'transition' }),
    type,
    diagram,
    sourcePath,
  };
}

function readPreset(value, subject) {
  if (value === undefined) return undefined;
  if (!isTransitionPreset(value)) {
    throw directorError(
      `Unknown transitionPreset "${value}".`,
      'director/invalid-preset',
      {
        subject,
        evidence: { allowed: [...TRANSITION_PRESETS] },
        supportedFixes: [`use one of: ${TRANSITION_PRESETS.join(', ')}`],
      },
    );
  }
  return value;
}

function authoredPairPresets(document) {
  const pairs = new Map();
  const raw = document?.transitions;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return pairs;
  for (const [key, value] of Object.entries(raw)) {
    const preset = typeof value === 'string' ? value : value?.preset;
    const resolved = readPreset(preset, { pair: key, option: 'preset' });
    if (resolved) pairs.set(key, resolved);
  }
  return pairs;
}

export function normalizeDirectorDocument(document, { baseDir = process.cwd(), fallbackType, mode, defaultState } = {}) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    throw directorError('Director input must be a JSON object.', 'director/invalid-document');
  }
  const rawStates = Array.isArray(document.states) ? document.states : null;
  if (!rawStates || rawStates.length < 2) {
    throw directorError('Director requires at least two states.', 'director/too-few-states', {
      supportedFixes: ['pass --before and --after, or a states array with two or more diagrams'],
    });
  }
  if (rawStates.length > MAX_STATES) {
    throw directorError(`Director supports at most ${MAX_STATES} states.`, 'director/too-many-states');
  }
  const states = rawStates.map((raw, index) => normalizeState(raw, index, { baseDir, fallbackType }));
  const ids = new Set();
  for (const state of states) {
    if (ids.has(state.id)) {
      throw directorError(`Duplicate state id "${state.id}".`, 'director/duplicate-id', { subject: { id: state.id } });
    }
    ids.add(state.id);
  }
  const resolvedMode = mode || document.mode || (states.length === 2 ? 'diff' : 'switch');
  if (resolvedMode !== 'diff' && resolvedMode !== 'switch') {
    throw directorError('Director mode must be "diff" or "switch".', 'director/invalid-mode', {
      subject: { mode: resolvedMode },
    });
  }
  const resolvedDefault = defaultState || document.defaultState || states[0].id;
  if (!ids.has(resolvedDefault)) {
    throw directorError(`defaultState "${resolvedDefault}" is not one of the compiled states.`, 'director/unknown-default', {
      subject: { defaultState: resolvedDefault },
    });
  }
  const statePresets = new Map();
  for (const state of states) {
    if (state.transition) statePresets.set(state.id, state.transition);
  }
  return {
    mode: resolvedMode,
    defaultState: resolvedDefault,
    title: document.title || states[0].diagram?.meta?.title || states[0].label,
    states,
    authoredPresets: { pairs: authoredPairPresets(document), states: statePresets },
  };
}

function renderStateHtml(state, directory, { quality, repoRoot, index }) {
  const inputPath = path.join(directory, `${index}-${state.id}.json`);
  const outputPath = path.join(directory, `${index}-${state.id}.html`);
  fs.writeFileSync(inputPath, `${JSON.stringify(state.diagram, null, 2)}\n`);
  const result = runNode([rendererPath(state.type), inputPath, outputPath], {
    stdio: 'pipe',
    env: rendererEnv(quality, repoRoot),
  });
  if (result.status !== 0) {
    const detail = String(result.stderr || result.stdout || '').trim().slice(0, 800);
    throw directorError(
      `State "${state.id}" failed to render${detail ? `: ${detail}` : '.'}`,
      'director/render-failed',
      { subject: { id: state.id, type: state.type }, evidence: { status: result.status } },
    );
  }
  return fs.readFileSync(outputPath, 'utf8');
}

function extractCompiledState(state, html) {
  const svg = extractDiagramSvg(html);
  return {
    id: state.id,
    label: state.label,
    summary: state.summary,
    tradeoffs: state.tradeoffs,
    metrics: state.metrics,
    transition: state.transition,
    type: state.type,
    html,
    svg,
    viewBox: parseViewBox(svg),
    nodes: extractNodes(svg),
    frames: extractFrames(svg),
    edges: extractEdges(svg),
  };
}

export function injectDirectorPayload(html, { svg, payload, bootCss }) {
  const originalSvg = extractDiagramSvg(html);
  let next = html.split(originalSvg).join(svg);
  const json = serializeScriptJson(payload);
  const inject = `    <style id="archify-director-boot">${bootCss}</style>\n    <script id="archify-states-data" type="application/json">${json}</script>\n`;
  if (next.includes('<script id="archify-i18n-data"')) {
    next = next.replace('<script id="archify-i18n-data"', `${inject}    <script id="archify-i18n-data"`);
  } else if (next.includes('</body>')) {
    next = next.replace('</body>', `${inject}</body>`);
  } else {
    next += inject;
  }
  return next;
}

export async function compileDirectorDocument(document, options = {}) {
  const normalized = normalizeDirectorDocument(document, options);
  const temporary = createOwnedTempDirectory('archify-director-');
  try {
    const compiledStates = normalized.states.map((state, index) => {
      const html = renderStateHtml(state, temporary.path, {
        quality: options.quality,
        repoRoot: options.repoRoot,
        index,
      });
      return extractCompiledState(state, html);
    });
    const viewBox = unionViewBox(compiledStates.map((state) => state.viewBox));
    const transitions = buildTransitions(compiledStates, normalized.authoredPresets);
    const { svg, payload } = emitUnion({
      defaultState: normalized.defaultState,
      mode: normalized.mode,
      viewBox,
      compiledStates,
      transitions,
    });
    try {
      validateDirectorPayload(payload);
    } catch (error) {
      throw directorError(
        error.message || 'Compiled director payload failed schema validation.',
        'director/invalid-payload',
        { evidence: { diagnostics: error.archifyDiagnostics || [] } },
      );
    }
    const base = compiledStates.find((state) => state.id === normalized.defaultState) || compiledStates[0];
    const html = injectDirectorPayload(base.html, {
      svg,
      payload,
      bootCss: directorBootCss(compiledStates.map((state) => state.id), payload.defaultState),
    });
    return { html, payload, viewBox };
  } finally {
    await temporary.cleanup();
  }
}

export { readDirectorPayload };

export function pairDocument({ before, after, beforePath, afterPath, mode = 'diff', type }) {
  const beforeId = 'before';
  const afterId = 'after';
  return {
    version: 1,
    mode,
    defaultState: beforeId,
    title: before?.meta?.title || after?.meta?.title,
    states: [
      {
        id: beforeId,
        label: 'Before',
        type,
        diagram: before,
        file: beforePath,
      },
      {
        id: afterId,
        label: 'After',
        type,
        diagram: after,
        file: afterPath,
      },
    ],
  };
}
