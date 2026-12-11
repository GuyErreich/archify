import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  architecture,
  storyChoreography,
  storyDocument,
} from '../archify/renderers/shared/generated-validators.mjs';
import { compileInteractiveStory } from '../archify/story/interactive-plan.mjs';
import { stageCleanCompanionSkill } from '../scripts/stage-clean-companion-skill.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wrapper = path.join(repoRoot, 'archify-explain', 'bin', 'archify-explain.mjs');
const coreCli = path.join(repoRoot, 'archify', 'bin', 'archify.mjs');
const fixtureDir = path.join(repoRoot, 'test', 'fixtures', 'archify-explain');
const layouts = ['stage', 'stepper', 'popover', 'rail'];
const explainFiles = [
  'LICENSE',
  'SKILL.md',
  'bin/archify-explain.mjs',
  'references/explain-workflow.md',
];
const fixtureCases = [
  {
    name: 'conceptual-walkthrough',
    file: 'conceptual-walkthrough.json',
    cited: false,
    minSteps: 4,
    maxSteps: 5,
    v2: false,
  },
  {
    name: 'codebase-walkthrough',
    file: 'codebase-walkthrough.json',
    cited: true,
    minSteps: 4,
    maxSteps: 5,
    v2: false,
  },
  {
    name: 'v2-stage-walkthrough',
    file: 'v2-stage-walkthrough.json',
    cited: true,
    minSteps: 6,
    maxSteps: 7,
    v2: true,
  },
];

function loadFixture(file) {
  return JSON.parse(fs.readFileSync(path.join(fixtureDir, file), 'utf8'));
}

function gitHeadRevision() {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const revision = result.stdout.trim();
  assert.match(revision, /^[a-f0-9]{40}$/i);
  return revision;
}

function pinCitedRevision(spec) {
  const repository = spec.views[0].diagram.meta.repository;
  assert.equal(
    Object.hasOwn(repository, 'revision'),
    false,
    'cited fixture must not pin a squash-volatile revision',
  );
  repository.revision = gitHeadRevision();
}

function isolatedHome() {
  const root = createScratchDirectory(path.join(os.tmpdir(), 'archify-explain-home-'));
  fs.mkdirSync(path.join(root, '.agents', 'skills'), { recursive: true });
  return root;
}

function copyExplainSkill(destination) {
  const skillRoot = path.join(destination, 'archify-explain');
  fs.cpSync(path.join(repoRoot, 'archify-explain'), skillRoot, { recursive: true });
  return path.join(skillRoot, 'bin', 'archify-explain.mjs');
}

function runWrapper(args, {
  cwd = repoRoot,
  bin = wrapper,
  env: extraEnv = {},
  unset = [],
} = {}) {
  const env = { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1', ...extraEnv };
  for (const name of unset) delete env[name];
  return spawnSync(process.execPath, [bin, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 16 * 1024 * 1024,
    env,
  });
}

function inventory(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (
    entry.isDirectory()
      ? inventory(path.join(dir, entry.name)).map((name) => `${entry.name}/${name}`)
      : [entry.name]
  )).sort();
}

function schemaCompatibleChoreography(spec) {
  return spec;
}

function verbLabel(label) {
  return /\b[a-z]+(?:s|ed|ing)\b/i.test(label);
}

test('explain wrapper resolves a sibling core Skill and forwards argv', () => {
  const result = runWrapper(['--help']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Usage:/);
  assert.doesNotMatch(result.stderr, /archify-explain\/core-skill-missing/);
});

test('explain wrapper honors ARCHIFY_BIN when no sibling core is present', () => {
  const isolated = createScratchDirectory(path.join(os.tmpdir(), 'archify-explain-bin-'));
  const bin = copyExplainSkill(isolated);
  const result = runWrapper(['--help'], {
    cwd: isolated,
    bin,
    env: {
      HOME: isolatedHome(),
      ARCHIFY_BIN: coreCli,
    },
    unset: ['USERPROFILE'],
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Usage:/);
});

test('explain wrapper fails closed with archify-explain/core-skill-missing', () => {
  const isolated = createScratchDirectory(path.join(os.tmpdir(), 'archify-explain-missing-'));
  const bin = copyExplainSkill(isolated);
  const home = isolatedHome();
  const json = runWrapper(['--json'], {
    cwd: isolated,
    bin,
    env: { HOME: home },
    unset: ['ARCHIFY_BIN', 'USERPROFILE'],
  });
  assert.notEqual(json.status, 0, json.stdout + json.stderr);
  const receipt = JSON.parse(json.stdout);
  assert.equal(receipt.schemaVersion, 1);
  assert.equal(receipt.ok, false);
  assert.equal(receipt.command, 'archify-explain');
  assert.equal(receipt.diagnostics[0].code, 'archify-explain/core-skill-missing');
  assert.match(receipt.diagnostics[0].supportedFixes.join('\n'), /npx -y skills add tt-a1i\/archify --skill archify/);

  const text = runWrapper(['doctor'], {
    cwd: isolated,
    bin,
    env: { HOME: home },
    unset: ['ARCHIFY_BIN', 'USERPROFILE'],
  });
  assert.notEqual(text.status, 0);
  assert.match(text.stderr, /archify-explain: The archify core Skill was not found/);
  assert.match(text.stderr, /npx -y skills add tt-a1i\/archify --skill archify --global --copy --yes/);
});

test('companion staging packages archify-explain and keeps archify-pr working', () => {
  const scratch = createScratchDirectory(path.join(os.tmpdir(), 'archify-explain-stage-'));
  const explainDest = path.join(scratch, 'explain');
  const prDest = path.join(scratch, 'pr');

  const explain = stageCleanCompanionSkill({
    repoRoot,
    destination: explainDest,
    skillName: 'archify-explain',
  });
  assert.equal(explain.fileCount, 4);
  assert.deepEqual(Object.keys(explain.modes).sort(), explainFiles);
  assert.deepEqual(inventory(explainDest), explainFiles);
  assert.equal(fs.existsSync(path.join(explainDest, 'bin', 'archify-explain.mjs')), true);
  assert.equal(fs.existsSync(path.join(explainDest, 'references', 'explain-workflow.md')), true);

  const pr = stageCleanCompanionSkill({
    repoRoot,
    destination: prDest,
    skillName: 'archify-pr',
  });
  assert.equal(pr.fileCount, 4);
  assert.deepEqual(Object.keys(pr.modes).sort(), [
    'LICENSE',
    'SKILL.md',
    'bin/archify-pr.mjs',
    'references/pr-workflow.md',
  ]);
  assert.equal(fs.existsSync(path.join(prDest, 'bin', 'archify-pr.mjs')), true);
});

function jsonFences(markdown) {
  return [...markdown.matchAll(/```json\n([\s\S]*?)```/g)].map((match) => match[1]);
}

test('explain skill docs force first-idea approval before compile', () => {
  const skill = fs.readFileSync(path.join(repoRoot, 'archify-explain', 'SKILL.md'), 'utf8');
  const workflow = fs.readFileSync(path.join(repoRoot, 'archify-explain', 'references', 'explain-workflow.md'), 'utf8');

  for (const [name, text] of [['SKILL.md', skill], ['explain-workflow.md', workflow]]) {
    assert.match(text, /\*\*STOP\*\*/, `${name} must include a STOP gate`);
    assert.match(text, /Wait for explicit approval/, `${name} must wait for explicit approval`);
    assert.match(text, /Hard Gate — First-idea proposal/, `${name} must require a first-idea proposal`);
    assert.doesNotMatch(text, /Hard Gate 1 — Style selection/, `${name} must not keep a blocking style-selection gate`);
    assert.match(text, /never ask about `--layout`/i, `${name} must not ask for --layout`);
    assert.match(text, /Do not write the full choreography JSON/, `${name} must not write choreography before approval`);
    assert.match(text, /do not run `story interactive` until the user approves/i, `${name} must not compile before approval`);
    assert.match(text, /`S`|\(S\)/, `${name} must mention toolbar shortcut S`);
    assert.match(text, /`L`|\(L\)/, `${name} must mention toolbar shortcut L`);
    assert.match(text, /`T`|\(T\)/, `${name} must mention toolbar shortcut T`);
    assert.match(text, /live-switchable/, `${name} must say the toolbar is live-switchable`);
  }

  assert.match(skill, /2\.\s+\*\*Hard Gate — First-idea proposal\*\*/);
  assert.match(skill, /Default visual preset is `classic`/);
  assert.match(skill, /Do not compile the HTML story until the user approves/);
  assert.doesNotMatch(skill, /Ask which \*\*preset\*\* and \*\*theme\*\* they want/);
  assert.match(workflow, /First-idea proposal template/);
  assert.match(workflow, /Diagram type:/);
  assert.match(workflow, /Key nodes:/);
  assert.match(workflow, /Step arc \(3–7, max 9\):/);
  assert.match(workflow, /Planned overlays:/);
  assert.match(workflow, /visual identity \(S\), page layout Stage\/Split\/Deck \(L\), and light\/dark theme \(T\)/);
  assert.match(workflow, /Confirm the first-idea Hard Gate received explicit approval[\s\S]*Do not compile without it/);
});

test('explain-workflow v2 recipes parse and the full choreography compiles', () => {
  const workflow = fs.readFileSync(path.join(repoRoot, 'archify-explain', 'references', 'explain-workflow.md'), 'utf8');
  const fences = jsonFences(workflow);
  assert.ok(fences.length >= 10, `expected v2 JSON recipes, got ${fences.length}`);
  const parsed = fences.map((source, index) => {
    try {
      return JSON.parse(source);
    } catch (error) {
      assert.fail(`explain-workflow.md json fence ${index + 1} is not valid JSON: ${error.message}`);
    }
  });
  const blobs = parsed.map((value) => JSON.stringify(value)).join('\n');
  assert.match(blobs, /"mode":"auto"/);
  assert.match(blobs, /"mode":"focus"/);
  assert.match(blobs, /"mode":"overview"/);
  assert.match(blobs, /"type":"code-diff"/);
  assert.match(blobs, /"type":"precedence"/);
  assert.match(blobs, /"type":"data"/);
  assert.match(blobs, /"targetType":"edge"/);
  assert.match(blobs, /"targetType":"node"/);
  assert.match(blobs, /"pulse":true/);
  assert.match(blobs, /"anchor":/);

  const spec = parsed.find((value) => value?.schema_version === 1 && Array.isArray(value.steps));
  assert.ok(spec, 'explain-workflow.md needs one full story-choreography recipe');
  assert.equal(spec.layout, 'stage');
  assert.equal(architecture(spec.views[0].diagram), true, JSON.stringify(architecture.errors));
  assert.equal(storyChoreography(spec), true, JSON.stringify(storyChoreography.errors));
  for (const step of spec.steps) {
    assert.equal(Object.hasOwn(step, 'explanation'), false, `${step.id} must use body, not explanation`);
    assert.equal(Boolean(step.panel) && Boolean(step.floatingCallout), false, `${step.id} cannot combine panel and floatingCallout`);
    assert.ok(step.body.length <= 240, `${step.id} body exceeds schema max`);
  }
  const overview = spec.steps.at(-1);
  assert.equal(overview.panel, undefined);
  assert.equal(overview.floatingCallout, undefined);
  assert.equal(overview.camera?.mode, 'overview');

  const { document, warnings } = compileInteractiveStory(spec);
  assert.equal(warnings.filter((warning) => warning.code === 'MISSING_EXPLANATION').length, 0);
  assert.equal(document.layout, 'stage');
  assert.equal(storyDocument(document), true, JSON.stringify(storyDocument.errors));
});

test('core skill staging enumerates only archify/ and never packages archify-explain', () => {
  const stager = fs.readFileSync(path.join(repoRoot, 'scripts/stage-clean-skill.mjs'), 'utf8');
  assert.match(stager, /\['ls-files', '--stage', '-z', '--', 'archify'\]/);
  assert.equal(stager.includes('archify-explain'), false);

  const listed = spawnSync('git', ['ls-files', '-z', '--', 'archify'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  assert.equal(listed.status, 0, listed.stderr);
  const paths = listed.stdout.split('\0').filter(Boolean);
  assert.ok(paths.some((name) => name.startsWith('archify/')));
  assert.equal(paths.some((name) => name.startsWith('archify-explain/')), false);

  const zipPath = path.join(repoRoot, 'archify.zip');
  const archive = process.platform === 'win32'
    ? spawnSync('tar', ['-tf', path.basename(zipPath)], { cwd: path.dirname(zipPath), encoding: 'utf8' })
    : spawnSync('unzip', ['-l', zipPath], { encoding: 'utf8' });
  assert.equal(archive.status, 0, archive.error?.message || archive.stderr);
  assert.doesNotMatch(String(archive.stdout || '').replaceAll('\\', '/'), /archify-explain/);
});

const compileCases = fixtureCases.flatMap((fixture) => layouts.map((layout) => ({ ...fixture, layout })));

for (const row of compileCases) {
  test(`explain fixture ${row.name} compiles as ${row.layout} with explanations`, () => {
    const spec = loadFixture(row.file);
    if (row.cited) pinCitedRevision(spec);
    const diagram = spec.views[0].diagram;
    assert.equal(architecture(diagram), true, JSON.stringify(architecture.errors));
    assert.equal(
      storyChoreography(schemaCompatibleChoreography(spec)),
      true,
      JSON.stringify(storyChoreography.errors),
    );

    const components = diagram.components;
    assert.equal(components.some((node) => Array.isArray(node.sources) && node.sources.length > 0), row.cited);
    if (!row.cited) {
      for (const node of components) {
        assert.equal(node.sources, undefined, `${node.id} must not fabricate code sources`);
      }
    } else {
      assert.ok(components.every((node) => node.sources?.length), 'cited walkthrough nodes need source files');
    }
    for (const edge of diagram.connections) {
      assert.ok(verbLabel(edge.label), `edge ${edge.id} needs a verb-bearing label`);
    }
    assert.ok(
      spec.steps.length >= row.minSteps && spec.steps.length <= row.maxSteps,
      `${row.name} expected ${row.minSteps}-${row.maxSteps} steps, got ${spec.steps.length}`,
    );
    for (const step of spec.steps.slice(1, row.v2 ? -1 : undefined)) {
      assert.ok(step.trace?.edges?.length, `${step.id} must trace a connection`);
      assert.ok(step.storyNotes && Object.keys(step.storyNotes).length > 0, `${step.id} needs storyNotes`);
    }
    if (row.v2) {
      assert.equal(spec.layout, 'stage');
      const modes = new Set(spec.steps.map((step) => step.camera?.mode).filter(Boolean));
      assert.ok(modes.has('auto') && modes.has('focus') && modes.has('overview'), 'v2 fixture needs every camera mode');
      assert.ok(spec.steps.some((step) => step.camera?.targets?.length && step.camera?.zoom && step.camera?.durationMs));
      const anchors = new Set(spec.steps.map((step) => step.card?.anchor).filter(Boolean));
      assert.ok(anchors.has('top-right') && anchors.has('bottom-left') && anchors.has('auto'));
      const panelTypes = new Set(spec.steps.map((step) => step.panel?.type).filter(Boolean));
      assert.deepEqual([...panelTypes].sort(), ['code-diff', 'data', 'precedence']);
      const diff = spec.steps.find((step) => step.panel?.type === 'code-diff');
      assert.ok(diff.panel.lines.some((line) => line.kind === 'ctx'));
      assert.ok(diff.panel.lines.some((line) => line.kind === 'add'));
      assert.ok(diff.panel.lines.some((line) => line.kind === 'del'));
      const callout = spec.steps.find((step) => step.floatingCallout);
      assert.equal(callout.floatingCallout.side, 'auto');
      assert.ok(callout.floatingCallout.heading && callout.floatingCallout.summary);
      assert.ok(callout.floatingCallout.routeLabel && callout.floatingCallout.chips?.length);
      assert.ok(spec.steps.some((step) => step.trace?.pulse === true));
      const overview = spec.steps.at(-1);
      assert.equal(overview.camera?.mode, 'overview');
      assert.equal(overview.panel, undefined);
      assert.equal(overview.floatingCallout, undefined);
    }

    const { document, warnings } = compileInteractiveStory(spec, { layout: row.layout });
    assert.equal(warnings.filter((warning) => warning.code === 'MISSING_EXPLANATION').length, 0);
    assert.equal(document.layout, 'stage');
    if (row.layout !== 'stage') {
      assert.equal(warnings.some((warning) => warning.code === 'DEPRECATED_LAYOUT' && warning.layout === row.layout), true);
    }
    assert.equal(storyDocument(document), true, JSON.stringify(storyDocument.errors));

    const dir = createScratchDirectory(path.join(os.tmpdir(), `archify-explain-${row.name}-${row.layout}-`));
    const out = path.join(dir, `${row.layout}.html`);
    let input = path.join(fixtureDir, row.file);
    if (row.cited) {
      input = path.join(dir, row.file);
      fs.writeFileSync(input, `${JSON.stringify(spec, null, 2)}\n`);
    }
    const compiled = runWrapper([
      'story', 'interactive', input, out, '--layout', row.layout, '--json',
      ...(row.cited ? ['--repo-root', repoRoot] : []),
    ]);
    assert.equal(compiled.status, 0, compiled.stderr + compiled.stdout);
    assert.doesNotMatch(compiled.stderr, /MISSING_EXPLANATION/);
    const receipt = JSON.parse(compiled.stdout);
    assert.equal(receipt.ok, true);
    assert.equal(receipt.layout, 'stage');
    const html = fs.readFileSync(out, 'utf8');
    assert.match(html, /<script type="application\/json" id="archify-story-data">/);
    assert.match(html, /data-story-layout="stage"/);
  });
}
