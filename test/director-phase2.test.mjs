import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeDirectorDocument } from '../archify/director/compile-states.mjs';
import {
  buildTransitions,
  inferTransitionPreset,
  matchPair,
  TRANSITION_PRESETS,
} from '../archify/director/match-elements.mjs';
import { readDirectorPayload } from '../archify/director/validate.mjs';
import {
  states as validateStates,
  storyChoreography as validateStoryChoreography,
  storyDocument as validateStoryDocument,
} from '../archify/renderers/shared/generated-validators.mjs';
import { buildInteractiveStoryHtml } from '../archify/story/interactive-html.mjs';
import { compileInteractiveStory } from '../archify/story/interactive-plan.mjs';
import { choreography, nativeHtml, runCli } from './helpers/interactive-story.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

const PRESETS = [...TRANSITION_PRESETS];
const FRAMES = ['tight', 'balanced', 'wide', 'overview'];
const stub = { diagram_type: 'architecture' };
const panel = { type: 'data', title: 'Load', rows: [{ key: 'rps', value: '120' }] };

function box(x, y, w = 120, h = 56) {
  return { x, y, width: w, height: h, cx: x + w / 2, cy: y + h / 2 };
}
function node(id, x, y) {
  return [id, { id, label: id, kind: 'backend', ...box(x, y) }];
}
function edge(from, to) {
  return { id: `${from}-${to}`, key: `${from}-${to}`, from, to, label: '', points: [[0, 0], [1, 1]] };
}
function compiled(id, nodes, edges) {
  return { id, label: id, nodes: new Map(nodes), frames: new Map(), edges };
}
function inferred(fromState, toState) {
  return inferTransitionPreset(fromState, toState, matchPair(fromState, toState));
}
function throwsCode(fn, code) {
  assert.throws(fn, (err) => (err.archifyArgument?.code || err.code) === code, code);
}

function directorPayload(ids = ['before', 'after'], preset = 'standard') {
  const pts = Array.from({ length: 24 }, (_, i) => [i, 0]);
  const n = { x: 0, y: 0, width: 10, height: 10 };
  return {
    version: 1,
    mode: ids.length === 2 ? 'diff' : 'switch',
    defaultState: ids[0],
    viewBox: [0, 0, 400, 200],
    states: ids.map((id) => ({
      id,
      label: id,
      nodes: { client: n, gateway: n, db: n },
      frames: { zone: { ...n, label: 'zone' } },
      edges: { e: { from: 'client', to: 'gateway', points: pts } },
    })),
    transitions: Object.fromEntries(ids.flatMap((from) => ids.filter((to) => to !== from).map((to) => [
      `${from}>${to}`,
      { preset, nodes: {}, frames: {}, edges: {} },
    ]))),
  };
}

function directorSpec(fields = {}, extras = {}) {
  const spec = choreography({
    steps: [{
      id: 'intro',
      view: 'arch',
      title: 'Meet the gateway',
      body: 'Traffic enters through the gateway.',
      focus: ['gateway'],
      storyNotes: { gateway: 'Story note for this step.' },
      ...fields,
    }],
  });
  if (extras.showGlobalSwitcher !== undefined) spec.showGlobalSwitcher = extras.showGlobalSwitcher;
  return spec;
}

function compileDirectorStory(fields = {}, extras = {}) {
  return compileInteractiveStory(directorSpec(fields, extras), {
    directorPayload: extras.payload || directorPayload(),
  });
}

const insertFrom = compiled('before', [node('client', 40, 200), node('api', 280, 200)], [edge('client', 'api')]);
const insertTo = compiled('after', [node('client', 40, 200), node('lb', 280, 200), node('api', 520, 200)], [edge('client', 'lb'), edge('lb', 'api')]);
const swapFrom = compiled('cache', [node('api', 40, 200), node('cache', 280, 40)], [edge('api', 'cache')]);
const swapTo = compiled('db', [node('api', 40, 200), node('db', 280, 40)], [edge('api', 'db')]);
const fanFrom = compiled('hub', [node('hub', 0, 0), node('keep', 200, 0)], [edge('hub', 'keep')]);
const fanTo = compiled('fan', [node('hub', 0, 0), node('keep', 200, 0), node('a', 200, 80), node('b', 200, 160)], [edge('hub', 'keep'), edge('hub', 'a'), edge('hub', 'b')]);
const plainFrom = compiled('plain', [node('client', 40, 200), node('api', 280, 200)], [edge('client', 'api')]);
const plainTo = compiled('worker', [node('client', 40, 200), node('api', 280, 200), node('worker', 520, 40)], [edge('client', 'api'), edge('api', 'worker')]);

for (const preset of PRESETS) {
  test(`accepts transitionPreset "${preset}" on states, pair, and step`, () => {
    const normalized = normalizeDirectorDocument({
      states: [
        { id: 'before', diagram: stub, transition: preset },
        { id: 'after', diagram: stub },
      ],
      transitions: { 'before>after': { preset } },
    });
    assert.equal(normalized.authoredPresets.states.get('before'), preset);
    assert.equal(normalized.authoredPresets.pairs.get('before>after'), preset);

    const payload = directorPayload(['before', 'after'], preset);
    assert.equal(validateStates(payload), true, JSON.stringify(validateStates.errors));

    const spec = directorSpec({ state: 'after', transition: preset });
    assert.equal(validateStoryChoreography(spec), true, JSON.stringify(validateStoryChoreography.errors));
    const { document } = compileInteractiveStory(spec, { directorPayload: payload });
    assert.equal(document.steps[0].transition, preset);
    assert.equal(validateStoryDocument(document), true, JSON.stringify(validateStoryDocument.errors));
  });
}

for (const [name, fromState, toState, expected] of [
  ['a new node splits A→B into A→X→B', insertFrom, insertTo, 'insert-between'],
  ['removed and added nodes share a slot', swapFrom, swapTo, 'swap-in-place'],
  ['net ≥2 fan-out appears from one parent', fanFrom, fanTo, 'expand-fanout'],
  ['net ≥2 children collapse into one parent', fanTo, fanFrom, 'collapse-merge'],
  ['no structural heuristic matches', plainFrom, plainTo, 'standard'],
]) {
  test(`infers ${expected} when ${name}`, () => {
    assert.equal(inferred(fromState, toState), expected);
    const transitions = buildTransitions([fromState, toState]);
    assert.equal(transitions[`${fromState.id}>${toState.id}`].preset, expected);
    assert.notEqual(expected, 'instant');
  });
}

test('instant is explicit-only and authored presets override inference', () => {
  assert.equal(inferred(insertFrom, insertTo), 'insert-between');
  assert.notEqual(inferred(plainFrom, plainFrom), 'instant');
  const authored = {
    pairs: new Map([['before>after', 'instant']]),
    states: new Map([['after', 'standard']]),
  };
  const transitions = buildTransitions([insertFrom, insertTo], authored);
  assert.equal(transitions['before>after'].preset, 'instant');
  const byState = buildTransitions([insertFrom, insertTo], { states: new Map([['after', 'swap-in-place']]) });
  assert.equal(byState['before>after'].preset, 'swap-in-place');
  assert.equal(byState['after>before'].preset, 'standard');
});

for (const frame of FRAMES) {
  test(`compileInteractiveStory accepts camera.frame "${frame}" with keepInView ids`, () => {
    const { document } = compileDirectorStory({
      camera: { frame, keepInView: ['gateway', 'zone'] },
    });
    assert.deepEqual(document.steps[0].camera, { frame, keepInView: ['gateway', 'zone'] });
    assert.equal(document.steps[0].camera.x, undefined);
    assert.equal(document.steps[0].camera.pan, undefined);
    assert.equal(validateStoryDocument(document), true, JSON.stringify(validateStoryDocument.errors));
  });
}

test('keepInView defaults camera.frame to balanced without pixel coordinates', () => {
  const { document } = compileDirectorStory({ camera: { keepInView: ['gateway'] } });
  assert.deepEqual(document.steps[0].camera, { frame: 'balanced', keepInView: ['gateway'] });
});

test('story director fields embed in HTML and stay off non-director stories', () => {
  const payload = directorPayload(['before', 'after'], 'insert-between');
  const fields = {
    state: 'after',
    switchOptions: ['before', 'after'],
    transition: 'insert-between',
    statePanels: { after: panel },
    camera: { frame: 'tight', keepInView: ['gateway'] },
  };
  const { document } = compileInteractiveStory(directorSpec(fields, { showGlobalSwitcher: true }), { directorPayload: payload });
  assert.equal(document.showGlobalSwitcher, true);
  assert.equal(document.steps[0].state, 'after');
  assert.deepEqual(document.steps[0].switchOptions, ['before', 'after']);
  assert.equal(document.steps[0].transition, 'insert-between');
  assert.deepEqual(document.steps[0].statePanels.after, panel);
  const json = JSON.stringify(payload).replaceAll('<', '\\u003c');
  const native = nativeHtml().replace('</body>', `<script id="archify-states-data" type="application/json">${json}</script>\n</body>`);
  const html = buildInteractiveStoryHtml(native, document);
  assert.match(html, /<script[^>]*id="archify-states-data"/);
  assert.match(html, /<script[^>]*id="archify-story-data"/);
  assert.equal(readDirectorPayload(html).transitions['before>after'].preset, 'insert-between');
  const story = JSON.parse(/<script type="application\/json" id="archify-story-data">([\s\S]*?)<\/script>/.exec(html)[1]);
  assert.equal(story.steps[0].state, 'after');
  assert.equal(story.showGlobalSwitcher, true);

  const omitted = compileInteractiveStory(directorSpec({ state: 'before' }), { directorPayload: payload });
  assert.equal(omitted.document.showGlobalSwitcher, false);

  const plain = compileInteractiveStory(choreography());
  assert.equal('showGlobalSwitcher' in plain.document, false);
  const plainHtml = buildInteractiveStoryHtml(nativeHtml(), plain.document);
  assert.doesNotMatch(plainHtml, /id="archify-states-data"/);
});

test('story interactive CLI preserves #archify-states-data on director stories only', () => {
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'archify-director-phase2-'));
  const payload = directorPayload(['before', 'after'], 'standard');
  const json = JSON.stringify(payload).replaceAll('<', '\\u003c');
  const directorHtml = nativeHtml().replace('</body>', `<script id="archify-states-data" type="application/json">${json}</script>\n</body>`);
  const directorSpecJson = directorSpec({
    state: 'after',
    switchOptions: ['before', 'after'],
    transition: 'standard',
    statePanels: { after: panel },
  });
  directorSpecJson.views = [{ id: 'arch', type: 'architecture', input: 'native.html' }];
  fs.writeFileSync(path.join(dir, 'native.html'), directorHtml);
  fs.writeFileSync(path.join(dir, 'director.json'), JSON.stringify(directorSpecJson, null, 2));
  const directorOut = path.join(dir, 'director.html');
  const directorRun = runCli(['story', 'interactive', path.join(dir, 'director.json'), directorOut, '--json'], dir);
  assert.equal(directorRun.status, 0, directorRun.stderr + directorRun.stdout);
  const compiled = fs.readFileSync(directorOut, 'utf8');
  assert.match(compiled, /id="archify-states-data"/);
  assert.match(compiled, /id="archify-story-data"/);
  const story = JSON.parse(/<script type="application\/json" id="archify-story-data">([\s\S]*?)<\/script>/.exec(compiled)[1]);
  assert.equal(story.steps[0].state, 'after');
  assert.deepEqual(story.steps[0].switchOptions, ['before', 'after']);
  assert.equal(story.steps[0].transition, 'standard');
  assert.equal(story.showGlobalSwitcher, false);

  const plainSpec = choreography();
  plainSpec.views = [{ id: 'arch', type: 'architecture', input: 'plain.html' }];
  fs.writeFileSync(path.join(dir, 'plain.html'), nativeHtml());
  fs.writeFileSync(path.join(dir, 'plain.json'), JSON.stringify(plainSpec, null, 2));
  const plainOut = path.join(dir, 'plain-story.html');
  const plainRun = runCli(['story', 'interactive', path.join(dir, 'plain.json'), plainOut, '--json'], dir);
  assert.equal(plainRun.status, 0, plainRun.stderr + plainRun.stdout);
  assert.doesNotMatch(fs.readFileSync(plainOut, 'utf8'), /id="archify-states-data"/);
});

for (const [name, fn, code] of [
  ['unknown states[].transition', () => normalizeDirectorDocument({
    states: [{ id: 'a', diagram: stub, transition: 'wipe' }, { id: 'b', diagram: stub }],
  }), 'director/invalid-preset'],
  ['unknown pair preset', () => normalizeDirectorDocument({
    states: [{ id: 'a', diagram: stub }, { id: 'b', diagram: stub }],
    transitions: { 'a>b': { preset: 'morph' } },
  }), 'director/invalid-preset'],
  ['unknown step.transition', () => compileDirectorStory({ transition: 'wipe' }), 'story/invalid-transition'],
  ['unknown camera.frame "focus"', () => compileDirectorStory({ camera: { frame: 'focus' } }), 'story/invalid-camera'],
  ['unknown camera.frame "context"', () => compileDirectorStory({ camera: { frame: 'context' } }), 'story/invalid-camera'],
  ['authored camera coordinates', () => compileDirectorStory({ camera: { x: 40, y: 80, frame: 'tight' } }), 'story/invalid-camera'],
  ['unknown keepInView id', () => compileDirectorStory({ camera: { keepInView: ['missingNode'] } }), 'story/broken-ref'],
  ['unknown step.state', () => compileDirectorStory({ state: 'nope' }), 'story/unknown-state'],
  ['unknown switchOptions id', () => compileDirectorStory({ switchOptions: ['before', 'ghost'] }), 'story/unknown-state'],
  ['unknown statePanels key', () => compileDirectorStory({ statePanels: { ghost: panel } }), 'story/unknown-state'],
  ['director fields without payload', () => compileInteractiveStory(directorSpec({ state: 'before' })), 'story/missing-states'],
]) {
  test(`rejects ${name}`, () => throwsCode(fn, code));
}

test('states schema rejects unknown compiled presets and missing pair preset', () => {
  const unknown = directorPayload(['before', 'after'], 'wipe');
  assert.equal(validateStates(unknown), false);
  const missing = directorPayload();
  delete missing.transitions['before>after'].preset;
  assert.equal(validateStates(missing), false);
});
