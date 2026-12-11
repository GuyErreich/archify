import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { storyDocument as validateStoryDocument } from '../archify/renderers/shared/generated-validators.mjs';
import { buildInteractiveStoryHtml, serializeStoryDocumentJson } from '../archify/story/interactive-html.mjs';
import { buildElementInfo, compileInteractiveStory } from '../archify/story/interactive-plan.mjs';
import {
  EXPLANATION_LIMIT,
  REVISION,
  SOURCE_LIMIT,
  STORY_NOTE_LIMIT,
  architectureDiagram,
  brief,
  choreography,
  factsFromHtml,
  nativeHtml,
  runCli,
} from './helpers/interactive-story.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

function scratch() {
  return createScratchDirectory(path.join(os.tmpdir(), 'archify-story-interactive-'));
}

const run = runCli;

test('compileInteractiveStory compiles choreography steps and ElementInfo', () => {
  const { document, warnings } = compileInteractiveStory(choreography());
  assert.equal(document.layout, 'stage');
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

test('layout option defaults to stage, normalizes deprecated aliases, overrides input, and rejects invalid values', () => {
  const input = choreography({ layout: 'rail' });
  assert.equal(input.layout, 'rail');
  const aliased = compileInteractiveStory(input);
  assert.equal(aliased.document.layout, 'stage');
  assert.equal(aliased.warnings.some((warning) => warning.code === 'DEPRECATED_LAYOUT'), true);
  const untitled = structuredClone(input);
  delete untitled.layout;
  const omitted = compileInteractiveStory(untitled);
  assert.equal(omitted.document.layout, 'stage');
  assert.equal(omitted.warnings.some((warning) => warning.code === 'DEPRECATED_LAYOUT'), false);
  const override = compileInteractiveStory(input, { layout: 'popover' });
  assert.equal(override.document.layout, 'stage');
  assert.match(override.warnings.find((warning) => warning.code === 'DEPRECATED_LAYOUT').message, /"popover"/);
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
  const briefCompiled = compileInteractiveStory(briefInput);
  assert.equal(briefCompiled.document.layout, 'stage');
  assert.equal(briefCompiled.warnings.some((warning) => warning.code === 'DEPRECATED_LAYOUT'), true);
  const canonical = compileInteractiveStory(choreography({ layout: 'stage' }));
  assert.equal(canonical.document.layout, 'stage');
  assert.equal(canonical.warnings.some((warning) => warning.code === 'DEPRECATED_LAYOUT'), false);
});

test('compiled documents validate against story-document.schema.json', () => {
  const { document } = compileInteractiveStory(choreography(), { layout: 'rail' });
  assert.equal(document.layout, 'stage');
  assert.equal(validateStoryDocument(document), true, JSON.stringify(validateStoryDocument.errors));
  const invalid = { ...document, steps: [] };
  assert.equal(validateStoryDocument(invalid), false);
  assert.equal(validateStoryDocument.errors.some((error) => error.keyword === 'minItems'), true);
  const badLayout = { ...document, layout: 'carousel' };
  assert.equal(validateStoryDocument(badLayout), false);
  for (const alias of ['stepper', 'popover', 'rail']) {
    assert.equal(validateStoryDocument({ ...document, layout: alias }), true, alias);
  }
});

test('story interactive CLI uses authored layout, overrides with --layout, and rejects invalid values', () => {
  const dir = scratch();
  const htmlPath = path.join(dir, 'native.html');
  const briefPath = path.join(dir, 'brief.json');
  const choreoPath = path.join(dir, 'choreography.json');
  fs.writeFileSync(htmlPath, nativeHtml());
  fs.writeFileSync(briefPath, JSON.stringify(brief(), null, 2));
  const spec = choreography({ layout: 'rail' });
  spec.views = [{ id: 'arch', type: 'architecture', input: 'native.html' }];
  fs.writeFileSync(choreoPath, JSON.stringify(spec, null, 2));

  const authoredOut = path.join(dir, 'authored.html');
  const authoredRun = run(['story', 'interactive', choreoPath, authoredOut, '--json'], dir);
  assert.equal(authoredRun.status, 0, authoredRun.stderr + authoredRun.stdout);
  const authoredReceipt = JSON.parse(authoredRun.stdout);
  assert.equal(authoredReceipt.layout, 'stage');
  assert.match(authoredRun.stderr, /warn \[DEPRECATED_LAYOUT] layout "rail" is deprecated; compiled as "stage"/);
  assert.match(fs.readFileSync(authoredOut, 'utf8'), /data-story-layout="stage"/);
  assert.match(authoredRun.stderr, /warn \[MISSING_EXPLANATION] step "clientStep" highlights "client" with no explanation or storyNote/);

  const overrideOut = path.join(dir, 'popover.html');
  const overrideRun = run(['story', 'interactive', choreoPath, overrideOut, '--layout', 'popover', '--json'], dir);
  assert.equal(overrideRun.status, 0, overrideRun.stderr + overrideRun.stdout);
  assert.equal(JSON.parse(overrideRun.stdout).layout, 'stage');
  assert.match(overrideRun.stderr, /warn \[DEPRECATED_LAYOUT] layout "popover" is deprecated; compiled as "stage"/);
  assert.match(fs.readFileSync(overrideOut, 'utf8'), /data-story-layout="stage"/);

  const briefOut = path.join(dir, 'brief.html');
  const briefRun = run(['story', 'interactive', htmlPath, briefPath, briefOut, '--json'], dir);
  assert.equal(briefRun.status, 0, briefRun.stderr + briefRun.stdout);
  assert.equal(JSON.parse(briefRun.stdout).layout, 'stage');
  assert.match(fs.readFileSync(briefOut, 'utf8'), /data-story-layout="stage"/);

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

const compileRejections = [
  {
    name: 'empty steps array',
    spec: () => ({ ...choreography(), steps: [] }),
    pattern: /at least one step/,
  },
  {
    name: 'duplicate step ids',
    spec: () => {
      const input = choreography();
      input.steps[1].id = 'intro';
      return input;
    },
    pattern: /Duplicate step id "intro"/,
  },
  {
    name: 'unknown view reference',
    spec: () => choreography({
      extraStep: {
        id: 'elsewhere',
        view: 'missingView',
        title: 'Unknown view',
        body: 'This step names a view that was never declared.',
        focus: ['gateway'],
      },
    }),
    pattern: /unknown view "missingView"/,
  },
];

for (const row of compileRejections) {
  test(`compileInteractiveStory rejects ${row.name}`, () => {
    assert.throws(() => compileInteractiveStory(row.spec()), row.pattern);
  });
}

test('compileInteractiveStory accepts a one-step story', () => {
  const spec = choreography({
    steps: [{
      id: 'only',
      view: 'arch',
      title: 'Single beat',
      body: 'One step is enough to compile.',
      focus: ['gateway'],
      storyNotes: { gateway: 'Only this note.' },
    }],
  });
  const { document, warnings } = compileInteractiveStory(spec);
  assert.equal(document.steps.length, 1);
  assert.equal(document.steps[0].id, 'only');
  assert.deepEqual(document.steps[0].highlight, ['gateway']);
  assert.equal(document.elements.gateway.storyNotes.only, 'Only this note.');
  assert.equal(warnings.length, 0);
  assert.equal(validateStoryDocument(document), true, JSON.stringify(validateStoryDocument.errors));
});

test('revisits keep per-step storyNotes isolated on the same node', () => {
  const spec = choreography({
    steps: [
      {
        id: 'intro',
        view: 'arch',
        title: 'First visit',
        body: 'Gateway appears in the opening beat.',
        focus: ['gateway'],
        storyNotes: { gateway: 'Note for the first visit.' },
      },
      {
        id: 'revisit',
        view: 'arch',
        title: 'Second visit',
        body: 'The same gateway, a later beat.',
        focus: ['gateway'],
        storyNotes: { gateway: 'Note for the revisit only.' },
      },
      {
        id: 'clientStep',
        view: 'arch',
        title: 'Leave the gateway',
        body: 'The client is a different node.',
        focus: ['client'],
      },
    ],
  });
  const { document } = compileInteractiveStory(spec);
  assert.equal(document.elements.gateway.storyNotes.intro, 'Note for the first visit.');
  assert.equal(document.elements.gateway.storyNotes.revisit, 'Note for the revisit only.');
  assert.equal(document.elements.gateway.storyNotes.clientStep, undefined);
  assert.equal(document.elements.client.storyNotes, undefined);
  assert.notEqual(document.elements.gateway.storyNotes.intro, document.elements.gateway.storyNotes.revisit);
});

const layoutPrecedence = [
  { name: 'options.layout alias wins over authored layout and compiles as stage', inputLayout: 'rail', options: { layout: 'popover' }, expected: 'stage', deprecated: 'popover' },
  { name: 'authored alias compiles as stage when options omit layout', inputLayout: 'rail', options: {}, expected: 'stage', deprecated: 'rail' },
  { name: 'default stage when neither options nor input set layout', inputLayout: undefined, options: {}, expected: 'stage' },
  { name: 'options.layout alias compiles as stage over missing authored layout', inputLayout: undefined, options: { layout: 'rail' }, expected: 'stage', deprecated: 'rail' },
  { name: 'canonical stage has no deprecation warning', inputLayout: 'stage', options: {}, expected: 'stage' },
];

for (const row of layoutPrecedence) {
  test(`resolveLayout precedence: ${row.name}`, () => {
    const input = choreography();
    if (row.inputLayout === undefined) delete input.layout;
    else input.layout = row.inputLayout;
    const { document, warnings } = compileInteractiveStory(input, row.options);
    assert.equal(document.layout, row.expected);
    const deprecation = warnings.find((warning) => warning.code === 'DEPRECATED_LAYOUT');
    if (row.deprecated) {
      assert.equal(deprecation.layout, row.deprecated);
      assert.match(deprecation.message, new RegExp(`"${row.deprecated}"`));
    } else {
      assert.equal(deprecation, undefined);
    }
  });
}

test('content caps clip explanation to 1200 characters, storyNotes to the schema limit, and sources to 3', () => {
  const longExplanation = 'E'.repeat(EXPLANATION_LIMIT + 80);
  const longNote = 'N'.repeat(STORY_NOTE_LIMIT + 80);
  const twelveHundredNote = 'S'.repeat(EXPLANATION_LIMIT);
  const sources = [
    { path: 'src/a.mjs', line: 1, label: 'a' },
    { path: 'src/b.mjs', line: 2, label: 'b' },
    { path: 'src/c.mjs', line: 3, label: 'c' },
    { path: 'src/d.mjs', line: 4, label: 'd' },
    { path: 'src/e.mjs', line: 5, label: 'e' },
  ];
  const spec = choreography({
    steps: [
      {
        id: 'intro',
        view: 'arch',
        title: 'Caps',
        body: 'Oversize explanation, notes, and sources must clip.',
        focus: ['gateway'],
        storyNotes: { gateway: longNote },
      },
      {
        id: 'revisit',
        view: 'arch',
        title: 'Preserved note',
        body: 'A 1200-character story note must survive compile.',
        focus: ['gateway'],
        storyNotes: { gateway: twelveHundredNote },
      },
    ],
  });
  spec.views[0].diagram = architectureDiagram({
    explanation: false,
    sources,
  });
  spec.views[0].diagram.components.find((node) => node.id === 'gateway').explanation = longExplanation;

  const { document } = compileInteractiveStory(spec);
  const gateway = document.elements.gateway;
  assert.equal(gateway.explanation.length, EXPLANATION_LIMIT);
  assert.equal(gateway.storyNotes.intro.length, STORY_NOTE_LIMIT);
  assert.equal(gateway.storyNotes.revisit.length, EXPLANATION_LIMIT);
  assert.equal(gateway.sources.length, SOURCE_LIMIT);
  assert.deepEqual(gateway.sources.map((source) => source.path), ['src/a.mjs', 'src/b.mjs', 'src/c.mjs']);
  assert.equal(validateStoryDocument(document), true, JSON.stringify(validateStoryDocument.errors));

  const direct = buildElementInfo({
    diagrams: { arch: spec.views[0].diagram },
    storyNotes: new Map([['gateway', document.elements.gateway.storyNotes]]),
    revision: REVISION,
  });
  assert.equal(direct.gateway.explanation.length, EXPLANATION_LIMIT);
  assert.equal(direct.gateway.sources.length, SOURCE_LIMIT);
  assert.equal(direct.gateway.storyNotes.intro.length, STORY_NOTE_LIMIT);
  assert.equal(direct.gateway.storyNotes.revisit.length, EXPLANATION_LIMIT);
});

test('MISSING_EXPLANATION warnings include code, stepId, elementId, and the CLI writes them to stderr', () => {
  const { warnings } = compileInteractiveStory(choreography({ explanation: false, storyNotes: false }));
  const warning = warnings.find((entry) => entry.stepId === 'intro' && entry.elementId === 'gateway');
  assert.deepEqual(
    { code: warning.code, stepId: warning.stepId, elementId: warning.elementId, message: warning.message },
    {
      code: 'MISSING_EXPLANATION',
      stepId: 'intro',
      elementId: 'gateway',
      message: 'warn [MISSING_EXPLANATION] step "intro" highlights "gateway" with no explanation or storyNote',
    },
  );

  const dir = scratch();
  const htmlPath = path.join(dir, 'native.html');
  const choreoPath = path.join(dir, 'choreography.json');
  fs.writeFileSync(htmlPath, nativeHtml().replace(
    /<script id="archify-explanations-data" type="application\/json">[\s\S]*?<\/script>/,
    '<script id="archify-explanations-data" type="application/json">{}</script>',
  ));
  const spec = choreography({ explanation: false, storyNotes: false });
  spec.views = [{ id: 'arch', type: 'architecture', input: 'native.html' }];
  fs.writeFileSync(choreoPath, JSON.stringify(spec, null, 2));
  const result = run(['story', 'interactive', choreoPath, path.join(dir, 'out.html'), '--json'], dir);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stderr, /warn \[MISSING_EXPLANATION] step "intro" highlights "gateway" with no explanation or storyNote/);
  assert.match(result.stderr, /warn \[MISSING_EXPLANATION] step "clientStep" highlights "client" with no explanation or storyNote/);
});

function v2Spec(stepFields) {
  const spec = choreography({
    steps: [{
      id: 'intro',
      view: 'arch',
      title: 'Meet the gateway',
      body: 'Traffic enters through the gateway.',
      focus: ['gateway'],
      storyNotes: { gateway: 'Story note for this step.' },
      ...stepFields,
    }],
  });
  return spec;
}

const panelFixtures = {
  'code-diff': {
    type: 'code-diff',
    title: 'dispatch.ts',
    file: 'src/dispatch.ts',
    badge: 'PR',
    lines: [
      { num: 10, kind: 'ctx', text: 'function dispatch(job) {' },
      { num: 11, kind: 'del', text: '  queue.push(job);' },
      { num: 11, kind: 'add', text: '  queue.enqueue(job);' },
    ],
  },
  precedence: {
    type: 'precedence',
    title: 'Who decides',
    subtitle: 'Highest rank wins',
    items: [
      { rank: 1, label: 'Explicit override', detail: 'CLI flag', badge: 'win', tone: 'accent' },
      { rank: 2, label: 'Authored spec' },
      { rank: 3, label: 'Default stage' },
    ],
  },
  data: {
    type: 'data',
    title: 'Request',
    subtitle: 'Inbound job',
    rows: [
      { key: 'method', value: 'POST', badge: 'http', tone: 'accent' },
      { key: 'path', value: '/jobs' },
    ],
  },
};

for (const [type, panel] of Object.entries(panelFixtures)) {
  test(`compileInteractiveStory preserves panel type ${type}`, () => {
    const { document, warnings } = compileInteractiveStory(v2Spec({ panel }));
    assert.equal(document.layout, 'stage');
    assert.deepEqual(document.steps[0].panel, panel);
    assert.equal(warnings.some((warning) => warning.code === 'MISSING_EXPLANATION'), false);
    assert.equal(validateStoryDocument(document), true, JSON.stringify(validateStoryDocument.errors));
  });
}

const floatingCallouts = [
  {
    name: 'edge',
    floatingCallout: {
      targetType: 'edge',
      targetId: 'c_req',
      heading: 'Request path',
      summary: 'The browser posts a job through this edge.',
      routeLabel: 'POST /jobs',
      chips: ['sync', 'edge'],
      side: 'right',
    },
  },
  {
    name: 'node',
    floatingCallout: {
      targetType: 'node',
      targetId: 'gateway',
      heading: 'Front door',
      summary: 'TLS terminates here before routing.',
      side: 'auto',
    },
  },
];

for (const row of floatingCallouts) {
  test(`compileInteractiveStory preserves floatingCallout on ${row.name === 'edge' ? 'an edge' : 'a node'}`, () => {
    const { document } = compileInteractiveStory(v2Spec({ floatingCallout: row.floatingCallout }));
    assert.deepEqual(document.steps[0].floatingCallout, row.floatingCallout);
    assert.equal(validateStoryDocument(document), true, JSON.stringify(validateStoryDocument.errors));
  });
}

const cameraCases = [
  { name: 'auto', camera: { mode: 'auto' } },
  { name: 'overview', camera: { mode: 'overview', padding: 24, durationMs: 400 } },
  { name: 'focus', camera: { mode: 'focus', targets: ['gateway', 'c_req'], zoom: 1.2 } },
];

for (const row of cameraCases) {
  test(`compileInteractiveStory preserves camera mode ${row.name}`, () => {
    const { document, warnings } = compileInteractiveStory(v2Spec({ camera: row.camera }));
    assert.deepEqual(document.steps[0].camera, row.camera);
    assert.equal(warnings.some((warning) => warning.code === 'CAMERA_ZOOM_CLAMPED'), false);
    assert.equal(validateStoryDocument(document), true, JSON.stringify(validateStoryDocument.errors));
  });
}

test('compileInteractiveStory clamps camera.zoom to [0.6, 2.2] and warns', () => {
  const high = compileInteractiveStory(v2Spec({ camera: { zoom: 3 } }));
  assert.equal(high.document.steps[0].camera.zoom, 2.2);
  assert.equal(high.warnings.some((warning) => warning.code === 'CAMERA_ZOOM_CLAMPED'), true);
  assert.match(high.warnings.find((warning) => warning.code === 'CAMERA_ZOOM_CLAMPED').message, /clamped to 2\.2/);
  assert.equal(validateStoryDocument(high.document), true, JSON.stringify(validateStoryDocument.errors));

  const low = compileInteractiveStory(v2Spec({ camera: { zoom: 0.2 } }));
  assert.equal(low.document.steps[0].camera.zoom, 0.6);
  assert.equal(low.warnings.some((warning) => warning.code === 'CAMERA_ZOOM_CLAMPED'), true);
});

const cardAnchors = ['top-right', 'bottom-left', 'auto', 'top-left', 'bottom-right'];

for (const anchor of cardAnchors) {
  test(`compileInteractiveStory preserves card.anchor ${anchor}`, () => {
    const { document } = compileInteractiveStory(v2Spec({ card: { anchor } }));
    assert.deepEqual(document.steps[0].card, { anchor });
    assert.equal(validateStoryDocument(document), true, JSON.stringify(validateStoryDocument.errors));
  });
}

test('compileInteractiveStory defaults trace.pulse to true when edges are present', () => {
  const implicit = compileInteractiveStory(v2Spec({ trace: { edges: ['c_req'] } }));
  assert.equal(implicit.document.steps[0].trace.pulse, true);
  assert.deepEqual(implicit.document.steps[0].trace.edges, ['c_req']);

  const explicitFalse = compileInteractiveStory(v2Spec({ trace: { edges: ['c_req'], pulse: false } }));
  assert.equal(explicitFalse.document.steps[0].trace.pulse, false);

  const noTrace = compileInteractiveStory(v2Spec({}));
  assert.equal(noTrace.document.steps[0].trace, undefined);
});

const compileV2Rejections = [
  {
    name: 'panel and floatingCallout on the same step',
    fields: {
      panel: panelFixtures.data,
      floatingCallout: floatingCallouts[1].floatingCallout,
    },
    pattern: /cannot combine panel and floatingCallout/,
  },
  {
    name: 'dangling camera target',
    fields: { camera: { targets: ['missing-node'] } },
    pattern: /camera\.targets cites unknown id "missing-node"/,
  },
  {
    name: 'dangling floatingCallout node',
    fields: {
      floatingCallout: {
        targetType: 'node',
        targetId: 'missing-node',
        heading: 'Gone',
        summary: 'This node is not in the view.',
      },
    },
    pattern: /floatingCallout targetId "missing-node" is not a node/,
  },
  {
    name: 'dangling floatingCallout edge',
    fields: {
      floatingCallout: {
        targetType: 'edge',
        targetId: 'missing-edge',
        heading: 'Gone',
        summary: 'This edge is not in the view.',
      },
    },
    pattern: /floatingCallout targetId "missing-edge" is not a edge/,
  },
  {
    name: 'code-diff over the line cap',
    fields: {
      panel: {
        type: 'code-diff',
        title: 'too many',
        lines: Array.from({ length: 13 }, (_, index) => ({ kind: 'ctx', text: `line ${index}` })),
      },
    },
    pattern: /code-diff needs 1 to 12 lines/,
  },
  {
    name: 'precedence under the item cap',
    fields: {
      panel: {
        type: 'precedence',
        title: 'too few',
        items: [{ rank: 1, label: 'only one' }],
      },
    },
    pattern: /precedence needs 2 to 5 items/,
  },
  {
    name: 'data over the row cap',
    fields: {
      panel: {
        type: 'data',
        title: 'too many',
        rows: Array.from({ length: 7 }, (_, index) => ({ key: `k${index}`, value: `v${index}` })),
      },
    },
    pattern: /data needs 1 to 6 rows/,
  },
  {
    name: 'floatingCallout over the chip cap',
    fields: {
      floatingCallout: {
        targetType: 'node',
        targetId: 'gateway',
        heading: 'Chips',
        summary: 'Too many chips.',
        chips: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'],
      },
    },
    pattern: /at most 8 chips/,
  },
];

for (const row of compileV2Rejections) {
  test(`compileInteractiveStory rejects ${row.name}`, () => {
    assert.throws(() => compileInteractiveStory(v2Spec(row.fields)), row.pattern);
  });
}

const xssProbe = '</script><img src=x onerror=alert(1)><!--';

const xssSurfaces = [
  {
    name: 'code-diff lines',
    fields: {
      panel: {
        type: 'code-diff',
        title: xssProbe,
        file: 'src/dispatch.ts',
        badge: xssProbe.slice(0, 24),
        lines: [
          { num: 10, kind: 'ctx', text: xssProbe },
          { num: 11, kind: 'add', text: xssProbe },
          { num: 12, kind: 'del', text: xssProbe },
        ],
      },
    },
    inspect(document) {
      const panel = document.steps[0].panel;
      assert.equal(panel.title, xssProbe);
      assert.deepEqual(panel.lines.map((line) => line.text), [xssProbe, xssProbe, xssProbe]);
    },
  },
  {
    name: 'precedence labels and tags',
    fields: {
      panel: {
        type: 'precedence',
        title: xssProbe,
        subtitle: xssProbe,
        items: [
          { rank: 1, label: xssProbe, detail: xssProbe, badge: 'win', tone: 'accent' },
          { rank: 2, label: xssProbe, badge: xssProbe.slice(0, 24) },
        ],
      },
    },
    inspect(document) {
      const panel = document.steps[0].panel;
      assert.equal(panel.title, xssProbe);
      assert.equal(panel.items[0].label, xssProbe);
      assert.equal(panel.items[0].detail, xssProbe);
      assert.equal(panel.items[1].badge, xssProbe.slice(0, 24));
    },
  },
  {
    name: 'data rows',
    fields: {
      panel: {
        type: 'data',
        title: xssProbe,
        subtitle: xssProbe,
        rows: [
          { key: xssProbe.slice(0, 80), value: xssProbe.slice(0, 160), badge: xssProbe.slice(0, 24), tone: 'accent' },
          { key: 'path', value: xssProbe.slice(0, 160) },
        ],
      },
    },
    inspect(document) {
      const panel = document.steps[0].panel;
      assert.equal(panel.rows[0].key, xssProbe.slice(0, 80));
      assert.equal(panel.rows[0].value, xssProbe.slice(0, 160));
      assert.equal(panel.rows[1].value, xssProbe.slice(0, 160));
    },
  },
  {
    name: 'floatingCallout heading, summary, and chips',
    fields: {
      floatingCallout: {
        targetType: 'node',
        targetId: 'gateway',
        heading: xssProbe.slice(0, 80),
        summary: xssProbe,
        routeLabel: xssProbe.slice(0, 80),
        chips: [xssProbe.slice(0, 32), 'safe'],
        side: 'auto',
      },
    },
    inspect(document) {
      const callout = document.steps[0].floatingCallout;
      assert.equal(callout.heading, xssProbe.slice(0, 80));
      assert.equal(callout.summary, xssProbe);
      assert.equal(callout.routeLabel, xssProbe.slice(0, 80));
      assert.deepEqual(callout.chips, [xssProbe.slice(0, 32), 'safe']);
    },
  },
];

for (const row of xssSurfaces) {
  test(`buildInteractiveStoryHtml sanitizes XSS on ${row.name}`, () => {
    const { document } = compileInteractiveStory(v2Spec(row.fields));
    row.inspect(document);
    assert.equal(validateStoryDocument(document), true, JSON.stringify(validateStoryDocument.errors));
    const html = buildInteractiveStoryHtml(
      '<!DOCTYPE html><html lang="en" data-theme="dark"><body><p>native</p></body></html>',
      document,
    );
    const payload = /<script type="application\/json" id="archify-story-data">([\s\S]*?)<\/script>/.exec(html)[1];
    assert.doesNotMatch(payload, /<\/script>/i);
    assert.doesNotMatch(payload, /<!--/);
    assert.equal(payload.includes('<'), false);
    assert.ok(payload.includes('\\u003c'));
    const parsed = JSON.parse(payload);
    row.inspect(parsed);
    assert.equal(html.split('<script').length - 1, 1);
  });
}

test('v1 choreography without v2 fields still compiles', () => {
  const spec = choreography();
  assert.equal(spec.layout, undefined);
  assert.equal(spec.steps[0].panel, undefined);
  assert.equal(spec.steps[0].floatingCallout, undefined);
  assert.equal(spec.steps[0].camera, undefined);
  const { document, warnings } = compileInteractiveStory(spec);
  assert.equal(document.layout, 'stage');
  assert.equal(document.steps[0].panel, undefined);
  assert.equal(document.steps[0].floatingCallout, undefined);
  assert.equal(document.steps[0].camera, undefined);
  assert.equal(document.steps[1].trace.pulse, true);
  assert.equal(warnings.some((warning) => warning.code === 'DEPRECATED_LAYOUT'), false);
  assert.equal(validateStoryDocument(document), true, JSON.stringify(validateStoryDocument.errors));
});
