import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { storyDocument as validateStoryDocument } from '../archify/renderers/shared/generated-validators.mjs';
import { buildInteractiveStoryHtml, serializeStoryDocumentJson } from '../archify/story/interactive-html.mjs';
import { buildElementInfo, compileInteractiveStory } from '../archify/story/interactive-plan.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(here, '..', 'archify');
const cli = path.join(skillRoot, 'bin', 'archify.mjs');
const REVISION = 'a'.repeat(40);

function scratch() {
  return createScratchDirectory(path.join(os.tmpdir(), 'archify-story-interactive-'));
}

function run(args, cwd = skillRoot) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' },
  });
}

function architectureDiagram({ explanation = true, notes = true } = {}) {
  return {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: {
      title: 'Gateway',
      output: 'gateway.html',
      repository: { url: 'https://github.com/example/repo', revision: REVISION },
    },
    components: [
      { id: 'client', type: 'frontend', label: 'Client', sublabel: 'Web', pos: [40, 40], size: [120, 60] },
      {
        id: 'gateway',
        type: 'backend',
        label: 'Gateway',
        sublabel: 'edge',
        tag: 'prod',
        ...(explanation ? { explanation: 'Terminates TLS and routes inbound jobs.' } : {}),
        sources: [{ path: 'src/gateway.mjs', line: 1, end_line: 4, label: 'enqueue' }],
        href: 'gateway-detail.html',
        pos: [220, 40],
        size: [140, 60],
      },
      { id: 'db', type: 'database', label: 'DB', pos: [420, 40], size: [120, 60] },
    ],
    connections: [
      { id: 'c_req', from: 'client', to: 'gateway', label: 'POST /jobs' },
      { id: 'c_store', from: 'gateway', to: 'db', label: 'SQL' },
    ],
    cards: notes
      ? [
        { dot: 'slate', title: 'Notes', items: ['Edge notes card'] },
        { dot: 'cyan', title: 'Gateway', items: ['TLS terminator'] },
      ]
      : [],
  };
}

function choreography({ explanation = true, storyNotes = true, extraStep = null, highlightUnknown = false } = {}) {
  const steps = [
    {
      id: 'intro',
      view: 'arch',
      title: 'Meet the gateway',
      body: 'Traffic enters through the gateway.',
      focus: ['gateway'],
      ...(storyNotes ? { storyNotes: { gateway: 'Story note for this step.' } } : {}),
    },
    {
      id: 'clientStep',
      view: 'arch',
      title: 'Client starts the call',
      body: 'The browser posts a job.',
      focus: ['client'],
      trace: { edges: ['c_req'] },
    },
  ];
  if (extraStep) steps.push(extraStep);
  if (highlightUnknown) {
    steps.push({
      id: 'broken',
      view: 'arch',
      title: 'Broken reference',
      body: 'This step names a node that does not exist.',
      focus: ['missingNode'],
    });
  }
  return {
    schema_version: 1,
    kind: 'story-choreography',
    id: 'walkthrough',
    title: 'Gateway walkthrough',
    layout: 'rail',
    views: [{ id: 'arch', type: 'architecture', diagram: architectureDiagram({ explanation }) }],
    steps,
  };
}

function nativeHtml() {
  const evidence = {
    verified: true,
    repository: { url: 'https://github.com/example/repo', revision: REVISION },
    nodes: {
      gateway: [{ path: 'src/gateway.mjs', line: 1, end_line: 4, label: 'enqueue', revision: REVISION }],
    },
  };
  return `<!DOCTYPE html>
<html lang="en" data-theme="dark" data-preset="classic">
<head><title>Gateway</title></head>
<body>
<svg viewBox="0 0 400 200" data-quality-profile="standard" data-diagram-type="architecture">
  <g data-node-id="client" data-node-label="Client" data-node-kind="frontend" data-node-sublabel="Web"><text>Client</text></g>
  <g data-node-id="gateway" data-node-label="Gateway" data-node-kind="backend" data-node-tag="prod"><text>Gateway</text></g>
  <g data-node-id="db" data-node-label="DB" data-node-kind="database"><text>DB</text></g>
  <g data-edge-id="c_req" data-edge-key="client~gateway" data-edge-from="client" data-edge-to="gateway" data-edge-label="POST /jobs"></g>
  <g data-edge-id="c_store" data-edge-key="gateway~db" data-edge-from="gateway" data-edge-to="db" data-edge-label="SQL"></g>
</svg>
<script id="archify-explanations-data" type="application/json">{"gateway":"Terminates TLS and routes inbound jobs."}</script>
<script id="archify-source-evidence-data" type="application/json">${JSON.stringify(evidence)}</script>
</body>
</html>`;
}

function brief() {
  return {
    version: 2,
    title: 'Gateway path',
    intro: 'Establish the complete diagram.',
    outro: 'Return to its original context.',
    scenes: [{
      title: 'Gateway',
      points: [{
        anchor: 'gateway',
        via: 'c_req',
        title: 'Meet the gateway',
        text: 'The gateway is the front door.',
      }],
    }],
  };
}

function factsFromHtml() {
  return {
    title: 'Gateway',
    diagramType: 'architecture',
    repository: { url: 'https://github.com/example/repo', revision: REVISION },
    nodes: [
      { id: 'client', label: 'Client', kind: 'frontend', sublabel: 'Web', sources: [] },
      {
        id: 'gateway',
        label: 'Gateway',
        kind: 'backend',
        tag: 'prod',
        explanation: 'Terminates TLS and routes inbound jobs.',
        sources: [{ path: 'src/gateway.mjs', line: 1, end_line: 4, label: 'enqueue', revision: REVISION }],
      },
      { id: 'db', label: 'DB', kind: 'database', sources: [] },
    ],
    edges: [
      { id: 'c_req', from: 'client', to: 'gateway', label: 'POST /jobs' },
      { id: 'c_store', from: 'gateway', to: 'db', label: 'SQL' },
    ],
  };
}

test('compileInteractiveStory compiles choreography steps and ElementInfo', () => {
  const { document, warnings } = compileInteractiveStory(choreography(), { layout: 'stepper' });
  assert.equal(document.layout, 'stepper');
  assert.equal(document.schema_version, 1);
  assert.equal(document.kind, 'story-document');
  assert.equal(document.steps.length, 2);
  assert.equal(document.steps[0].id, 'intro');
  assert.equal(document.steps[0].view, 'arch');
  assert.equal(document.steps[0].title, 'Meet the gateway');
  assert.deepEqual(document.steps[0].highlight, ['gateway']);
  assert.deepEqual(document.steps[0].focus.nodes, ['gateway']);
  assert.deepEqual(document.steps[1].trace.edges, ['c_req']);

  const gateway = document.elements.gateway;
  assert.equal(gateway.label, 'Gateway');
  assert.equal(gateway.sublabel, 'edge');
  assert.equal(gateway.kind, 'backend');
  assert.equal(gateway.tag, 'prod');
  assert.equal(gateway.explanation, 'Terminates TLS and routes inbound jobs.');
  assert.equal(gateway.storyNotes.intro, 'Story note for this step.');
  assert.equal(gateway.summary, 'TLS terminator');
  assert.equal(gateway.sources[0].path, 'src/gateway.mjs');
  assert.equal(gateway.sources[0].line, 1);
  assert.equal(gateway.sources[0].end_line, 4);
  assert.equal(gateway.sources[0].revision, REVISION);
  assert.equal(gateway.drilldowns[0].href, 'gateway-detail.html');
  assert.equal(gateway.relationships.incoming[0].nodeId, 'client');
  assert.equal(gateway.relationships.incoming[0].nodeLabel, 'Client');
  assert.equal(gateway.relationships.incoming[0].label, 'POST /jobs');
  assert.equal(gateway.relationships.outgoing[0].nodeId, 'db');
  assert.equal(gateway.relationships.outgoing[0].label, 'SQL');

  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].code, 'MISSING_EXPLANATION');
  assert.equal(warnings[0].stepId, 'clientStep');
  assert.equal(warnings[0].elementId, 'client');
  assert.match(warnings[0].message, /warn \[MISSING_EXPLANATION] step "clientStep" highlights "client"/);
  assert.equal(validateStoryDocument(document), true, JSON.stringify(validateStoryDocument.errors));
});

test('compileInteractiveStory compiles native HTML + brief steps with storyNotes', () => {
  const html = nativeHtml();
  const { document, warnings } = compileInteractiveStory({
    brief: brief(),
    html,
    facts: factsFromHtml(),
    diagramType: 'architecture',
  });
  assert.ok(document.steps.length >= 2);
  assert.ok(document.steps.some((step) => step.title.includes('gateway') || step.body.includes('gateway') || step.title === 'Meet the gateway'));
  const gateway = document.elements.gateway;
  assert.equal(gateway.label, 'Gateway');
  assert.equal(gateway.explanation, 'Terminates TLS and routes inbound jobs.');
  assert.equal(gateway.sources[0].revision, REVISION);
  assert.equal(gateway.relationships.incoming[0].nodeId, 'client');
  const note = gateway.storyNotes && Object.values(gateway.storyNotes).find(Boolean);
  assert.equal(note, 'The gateway is the front door.');
  assert.equal(warnings.some((warning) => warning.elementId === 'gateway'), false);
  assert.equal(validateStoryDocument(document), true, JSON.stringify(validateStoryDocument.errors));
});

test('buildElementInfo computes relationships, explanation, notes, and pinned sources', () => {
  const diagram = architectureDiagram();
  const elements = buildElementInfo({
    diagrams: { arch: diagram },
    storyNotes: new Map([['gateway', { intro: 'Pinned story note.' }]]),
    revision: REVISION,
  });
  assert.equal(elements.gateway.view, 'arch');
  assert.equal(elements.gateway.storyNotes.intro, 'Pinned story note.');
  assert.deepEqual(elements.client.relationships.outgoing.map((rel) => rel.nodeId), ['gateway']);
  assert.deepEqual(elements.db.relationships.incoming.map((rel) => rel.nodeId), ['gateway']);
  assert.equal(elements.client.summary, 'Edge notes card');
});

test('buildInteractiveStoryHtml escapes script breakouts and sets data-story-layout', () => {
  const { document } = compileInteractiveStory(choreography());
  document.steps[0].title = '</script><script>alert(1)</script>';
  document.elements.gateway.explanation = 'before <!-- <script>probe</script> after \u2028\u2029';
  const html = buildInteractiveStoryHtml(
    '<!DOCTYPE html><html lang="en" data-theme="dark"><body><p>native</p></body></html>',
    { ...document, layout: 'popover' },
  );
  assert.match(html, /<html\b[^>]*\bdata-story-layout="popover"/);
  assert.match(html, /<script type="application\/json" id="archify-story-data">/);
  const payload = /<script type="application\/json" id="archify-story-data">([\s\S]*?)<\/script>/.exec(html)[1];
  assert.doesNotMatch(payload, /<\/script>/i);
  assert.doesNotMatch(payload, /<!--/);
  assert.ok(payload.includes('\\u003c'));
  assert.ok(payload.includes('\\u2028') && payload.includes('\\u2029'));
  const parsed = JSON.parse(payload);
  assert.equal(parsed.steps[0].title, '</script><script>alert(1)</script>');
  assert.equal(html.split('<script').length - 1, 1);
  assert.equal(serializeStoryDocumentJson({ x: '<!--</script>' }).includes('<'), false);
});

test('compileInteractiveStory fails on unknown element ids and broken edge refs', () => {
  assert.throws(
    () => compileInteractiveStory(choreography({ highlightUnknown: true })),
    /unknown element id "missingNode"/,
  );
  const brokenEdge = choreography();
  brokenEdge.steps[1].trace = { edges: ['missing-edge'] };
  assert.throws(
    () => compileInteractiveStory(brokenEdge),
    /unknown edge "missing-edge"/,
  );
});

test('MISSING_EXPLANATION warns only when a highlighted node has neither explanation nor storyNote', () => {
  const missing = compileInteractiveStory(choreography({ explanation: false, storyNotes: false }));
  assert.ok(missing.warnings.some((warning) => warning.stepId === 'intro' && warning.elementId === 'gateway'));
  assert.ok(missing.warnings.some((warning) => warning.stepId === 'clientStep' && warning.elementId === 'client'));
  for (const warning of missing.warnings) {
    assert.equal(warning.code, 'MISSING_EXPLANATION');
    assert.equal(
      warning.message,
      `warn [MISSING_EXPLANATION] step "${warning.stepId}" highlights "${warning.elementId}" with no explanation or storyNote`,
    );
  }

  const explained = compileInteractiveStory(choreography({ explanation: true, storyNotes: false }));
  assert.equal(explained.warnings.some((warning) => warning.elementId === 'gateway'), false);

  const noted = compileInteractiveStory(choreography({ explanation: false, storyNotes: true }));
  assert.equal(noted.warnings.some((warning) => warning.elementId === 'gateway'), false);
});

test('layout option defaults to stepper, uses authored layout, overrides input, and rejects invalid values', () => {
  const input = choreography();
  assert.equal(input.layout, 'rail');
  assert.equal(compileInteractiveStory(input).document.layout, 'rail');
  const untitled = structuredClone(input);
  delete untitled.layout;
  assert.equal(compileInteractiveStory(untitled).document.layout, 'stepper');
  assert.equal(compileInteractiveStory(input, { layout: 'popover' }).document.layout, 'popover');
  assert.throws(() => compileInteractiveStory(input, { layout: 'carousel' }), /Unknown layout "carousel"/);
  const invalidAuthored = structuredClone(input);
  invalidAuthored.layout = 'carousel';
  assert.throws(() => compileInteractiveStory(invalidAuthored), /Unknown layout "carousel"/);
  const briefInput = {
    brief: { ...brief(), layout: 'popover' },
    html: nativeHtml(),
    facts: factsFromHtml(),
    diagramType: 'architecture',
  };
  assert.equal(compileInteractiveStory(briefInput).document.layout, 'popover');
});

test('compiled documents validate against story-document.schema.json', () => {
  const { document } = compileInteractiveStory(choreography(), { layout: 'rail' });
  assert.equal(validateStoryDocument(document), true, JSON.stringify(validateStoryDocument.errors));
  const invalid = { ...document, steps: [] };
  assert.equal(validateStoryDocument(invalid), false);
  assert.equal(validateStoryDocument.errors.some((error) => error.keyword === 'minItems'), true);
  const badLayout = { ...document, layout: 'carousel' };
  assert.equal(validateStoryDocument(badLayout), false);
});

test('story interactive CLI uses authored layout, overrides with --layout, and rejects invalid values', () => {
  const dir = scratch();
  const htmlPath = path.join(dir, 'native.html');
  const briefPath = path.join(dir, 'brief.json');
  const choreoPath = path.join(dir, 'choreography.json');
  fs.writeFileSync(htmlPath, nativeHtml());
  fs.writeFileSync(briefPath, JSON.stringify(brief(), null, 2));
  const spec = choreography();
  spec.views = [{ id: 'arch', type: 'architecture', input: 'native.html' }];
  fs.writeFileSync(choreoPath, JSON.stringify(spec, null, 2));

  const authoredOut = path.join(dir, 'authored.html');
  const authoredRun = run(['story', 'interactive', choreoPath, authoredOut, '--json'], dir);
  assert.equal(authoredRun.status, 0, authoredRun.stderr + authoredRun.stdout);
  const authoredReceipt = JSON.parse(authoredRun.stdout);
  assert.equal(authoredReceipt.layout, 'rail');
  assert.match(fs.readFileSync(authoredOut, 'utf8'), /data-story-layout="rail"/);
  assert.match(authoredRun.stderr, /warn \[MISSING_EXPLANATION] step "clientStep" highlights "client" with no explanation or storyNote/);

  const overrideOut = path.join(dir, 'popover.html');
  const overrideRun = run(['story', 'interactive', choreoPath, overrideOut, '--layout', 'popover', '--json'], dir);
  assert.equal(overrideRun.status, 0, overrideRun.stderr + overrideRun.stdout);
  assert.equal(JSON.parse(overrideRun.stdout).layout, 'popover');
  assert.match(fs.readFileSync(overrideOut, 'utf8'), /data-story-layout="popover"/);

  const briefOut = path.join(dir, 'brief.html');
  const briefRun = run(['story', 'interactive', htmlPath, briefPath, briefOut, '--json'], dir);
  assert.equal(briefRun.status, 0, briefRun.stderr + briefRun.stdout);
  assert.equal(JSON.parse(briefRun.stdout).layout, 'stepper');
  assert.match(fs.readFileSync(briefOut, 'utf8'), /data-story-layout="stepper"/);

  const invalidFlag = run(['story', 'interactive', choreoPath, path.join(dir, 'bad.html'), '--layout', 'carousel'], dir);
  assert.notEqual(invalidFlag.status, 0);
  assert.match(invalidFlag.stderr, /Unknown layout "carousel"/);
  assert.equal(fs.existsSync(path.join(dir, 'bad.html')), false);

  const invalidAuthoredPath = path.join(dir, 'invalid-layout.json');
  const invalidSpec = choreography();
  invalidSpec.layout = 'carousel';
  invalidSpec.views = [{ id: 'arch', type: 'architecture', input: 'native.html' }];
  fs.writeFileSync(invalidAuthoredPath, JSON.stringify(invalidSpec, null, 2));
  const invalidAuthored = run(['story', 'interactive', invalidAuthoredPath, path.join(dir, 'authored-bad.html')], dir);
  assert.notEqual(invalidAuthored.status, 0);
  assert.match(invalidAuthored.stderr, /Unknown layout "carousel"/);
  assert.equal(fs.existsSync(path.join(dir, 'authored-bad.html')), false);
});
