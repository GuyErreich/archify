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
  const { document, warnings } = compileInteractiveStory(spec, { layout: 'stepper' });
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
  { name: 'options.layout wins over authored layout', inputLayout: 'rail', options: { layout: 'popover' }, expected: 'popover' },
  { name: 'authored layout wins when options omit layout', inputLayout: 'rail', options: {}, expected: 'rail' },
  { name: 'default stepper when neither options nor input set layout', inputLayout: undefined, options: {}, expected: 'stepper' },
  { name: 'options.layout wins over missing authored layout', inputLayout: undefined, options: { layout: 'rail' }, expected: 'rail' },
];

for (const row of layoutPrecedence) {
  test(`resolveLayout precedence: ${row.name}`, () => {
    const input = choreography();
    if (row.inputLayout === undefined) delete input.layout;
    else input.layout = row.inputLayout;
    assert.equal(compileInteractiveStory(input, row.options).document.layout, row.expected);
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
