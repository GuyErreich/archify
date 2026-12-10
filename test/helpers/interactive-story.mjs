import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildInteractiveStoryHtml } from '../../archify/story/interactive-html.mjs';
import { compileInteractiveStory } from '../../archify/story/interactive-plan.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const skillRoot = path.resolve(here, '..', '..', 'archify');
export const cli = path.join(skillRoot, 'bin', 'archify.mjs');
export const REVISION = 'a'.repeat(40);
export const EXPLANATION_LIMIT = 1200;
export const STORY_NOTE_LIMIT = 2000;
export const SOURCE_LIMIT = 3;
export const STORY_LAYOUTS = ['stepper', 'popover', 'rail'];
export const STORY_VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'phone', width: 320, height: 640 },
];

export function runCli(args, cwd = skillRoot) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' },
  });
}

export function architectureDiagram({ explanation = true, notes = true, sources } = {}) {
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
        sources: sources || [{ path: 'src/gateway.mjs', line: 1, end_line: 4, label: 'enqueue' }],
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

export function choreography({
  explanation = true,
  storyNotes = true,
  extraStep = null,
  highlightUnknown = false,
  steps,
  layout,
  views,
} = {}) {
  const resolvedSteps = steps || [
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
  if (extraStep) resolvedSteps.push(extraStep);
  if (highlightUnknown) {
    resolvedSteps.push({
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
    ...(layout ? { layout } : {}),
    views: views || [{ id: 'arch', type: 'architecture', diagram: architectureDiagram({ explanation }) }],
    steps: resolvedSteps,
  };
}

export function nativeHtml() {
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

export function brief() {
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

export function factsFromHtml() {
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

export function browserArchitectureDiagram() {
  return {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: {
      title: 'Interactive story QA',
      output: 'story-qa.html',
      quality_profile: 'standard',
    },
    components: [
      { id: 'client', type: 'frontend', label: 'Client', sublabel: 'Web', pos: [40, 80], size: [130, 64] },
      {
        id: 'gateway',
        type: 'backend',
        label: 'Gateway',
        sublabel: 'edge',
        tag: 'prod',
        explanation: 'Terminates TLS and routes inbound jobs.',
        pos: [240, 80],
        size: [150, 64],
      },
      { id: 'cache', type: 'database', label: 'Cache', pos: [460, 80], size: [130, 64] },
      { id: 'db', type: 'database', label: 'DB', pos: [680, 80], size: [130, 64] },
    ],
    connections: [
      { id: 'c_req', from: 'client', to: 'gateway', label: 'POST /jobs' },
      { id: 'c_cache', from: 'gateway', to: 'cache', label: 'GET' },
      { id: 'c_store', from: 'gateway', to: 'db', label: 'SQL' },
    ],
    cards: [
      { dot: 'cyan', title: 'Gateway', items: ['TLS terminator'] },
    ],
  };
}

export function browserChoreography({ layout = 'stepper' } = {}) {
  return {
    schema_version: 1,
    kind: 'story-choreography',
    id: 'qaWalkthrough',
    title: 'Interactive QA walkthrough',
    layout,
    views: [{ id: 'arch', type: 'architecture', diagram: browserArchitectureDiagram() }],
    steps: [
      {
        id: 'intro',
        view: 'arch',
        title: 'Meet the gateway',
        body: 'Traffic enters through the gateway.',
        focus: ['gateway'],
        highlight: ['gateway'],
        visible: [],
        storyNotes: { gateway: 'Intro note for the gateway.' },
      },
      {
        id: 'clientStep',
        view: 'arch',
        title: 'Client starts the call',
        body: 'The browser posts a job.',
        focus: ['client'],
        highlight: ['client'],
        visible: ['gateway', 'client', 'cache'],
        trace: { edges: ['c_req'] },
        camera: { durationMs: 800 },
      },
      {
        id: 'revisit',
        view: 'arch',
        title: 'Return to the gateway',
        body: 'The same node, a later note.',
        focus: ['gateway'],
        highlight: ['gateway'],
        visible: ['gateway', 'client', 'cache'],
        storyNotes: { gateway: 'Revisit note stays on this step.' },
      },
      {
        id: 'cacheNote',
        view: 'arch',
        title: 'Cache on this step',
        body: 'A note without a node explanation.',
        focus: ['cache'],
        highlight: ['cache'],
        visible: ['gateway', 'client', 'cache'],
        storyNotes: { cache: 'Cache note only on this step.' },
      },
      {
        id: 'cacheBare',
        view: 'arch',
        title: 'Cache with no note',
        body: 'The cache is still visible with no story note.',
        focus: ['cache'],
        highlight: ['cache'],
        visible: ['gateway', 'client', 'cache'],
      },
    ],
  };
}

export function compileInteractiveFixtures(dir, layouts = STORY_LAYOUTS) {
  const input = path.join(dir, 'diagram.json');
  const native = path.join(dir, 'native.html');
  fs.writeFileSync(input, `${JSON.stringify(browserArchitectureDiagram(), null, 2)}\n`);
  execFileSync(process.execPath, [
    path.join(skillRoot, 'renderers/architecture/render-architecture.mjs'),
    input,
    native,
  ], {
    timeout: 60000,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' },
  });
  const nativeHtmlText = fs.readFileSync(native, 'utf8');
  const files = {};
  const documents = {};
  for (const layout of layouts) {
    const spec = browserChoreography({ layout });
    const { document } = compileInteractiveStory(spec, { layout });
    const html = buildInteractiveStoryHtml(nativeHtmlText, document);
    const output = path.join(dir, `${layout}.html`);
    fs.writeFileSync(output, html);
    files[layout] = output;
    documents[layout] = document;
  }
  return { files, documents, native };
}

export const explainFixtureDir = path.resolve(here, '..', 'fixtures', 'archify-explain');
export const V2_STAGE_FIXTURE_FILE = 'v2-stage-walkthrough.json';

export const V2_STAGE_STEPS = {
  auto: { index: 0, id: 'nameWrapper' },
  codeDiff: { index: 1, id: 'delegateArgv' },
  precedence: { index: 2, id: 'routeStory' },
  data: { index: 3, id: 'compileDocument' },
  callout: { index: 4, id: 'embedPayload' },
  overview: { index: 5, id: 'seeWholePath' },
};

export function loadExplainFixture(file) {
  return JSON.parse(fs.readFileSync(path.join(explainFixtureDir, file), 'utf8'));
}

export function renderArchitectureHtml(dir, diagram, { repoRoot } = {}) {
  const input = path.join(dir, 'diagram.json');
  const native = path.join(dir, 'native.html');
  fs.writeFileSync(input, `${JSON.stringify(diagram, null, 2)}\n`);
  execFileSync(process.execPath, [
    path.join(skillRoot, 'renderers/architecture/render-architecture.mjs'),
    input,
    native,
  ], {
    timeout: 60000,
    maxBuffer: 16 * 1024 * 1024,
    env: {
      ...process.env,
      ARCHIFY_UPDATE_CHECK_DISABLED: '1',
      ...(repoRoot ? { ARCHIFY_REPO_ROOT: repoRoot } : {}),
    },
  });
  return native;
}

export function compileV2StageWalkthrough(dir, { revision, repoRoot } = {}) {
  const spec = loadExplainFixture(V2_STAGE_FIXTURE_FILE);
  if (revision) spec.views[0].diagram.meta.repository.revision = revision;
  const native = renderArchitectureHtml(dir, spec.views[0].diagram, { repoRoot });
  const { document, warnings } = compileInteractiveStory(spec, { layout: 'stage' });
  const html = buildInteractiveStoryHtml(fs.readFileSync(native, 'utf8'), document);
  const file = path.join(dir, 'stage.html');
  fs.writeFileSync(file, html);
  return { file, document, warnings, spec };
}
