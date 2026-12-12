import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { TRANSITION_PRESETS } from '../archify/director/match-elements.mjs';
import { SCENARIO_RECIPES } from '../archify/recipes/scenarios.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.join(here, '..', 'archify');
const cli = path.join(skillRoot, 'bin', 'archify.mjs');
const referencesDir = path.join(skillRoot, 'references');

const AUTHORING_DOCS = [
  { name: 'SKILL.md', file: path.join(skillRoot, 'SKILL.md') },
  { name: 'story-authoring.md', file: path.join(referencesDir, 'story-authoring.md') },
  { name: 'viewer-runtime.md', file: path.join(referencesDir, 'viewer-runtime.md') },
];

const DIRECTOR_STEP_BINDINGS = ['state', 'switchOptions', 'transition', 'statePanels'];
const DIRECTOR_CAMERA_BINDINGS = ['frame', 'keepInView'];

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function readText(file) {
  return readFileSync(file, 'utf8');
}

function stripHash(href) {
  return href.split('#')[0].trim();
}

function markdownHrefs(text) {
  return [...text.matchAll(/\[[^\]]+\]\(([^)\s]+)\)/g)].map((match) => match[1]);
}

function packagedReferencePaths(text) {
  return [...text.matchAll(/`(references\/[^`\s]+)`/g)].map((match) => stripHash(match[1]));
}

function isRelativeMarkdownTarget(href) {
  const target = stripHash(href);
  if (!target || /^[a-z]+:/i.test(target) || target.startsWith('/') || target.startsWith('\\')) return false;
  return /(?:^|\/)references\/.+\.md$|\.md$/i.test(target);
}

function resolveFrom(file, href) {
  const parts = stripHash(href).split('/').filter(Boolean);
  return path.resolve(path.dirname(file), ...parts);
}

function runGuide(args) {
  return spawnSync(process.execPath, [cli, 'guide', ...args], {
    cwd: skillRoot,
    encoding: 'utf8',
  });
}

test('director authoring is linked from the skill router and related references, and those links resolve', () => {
  for (const doc of AUTHORING_DOCS) {
    const text = readText(doc.file);
    assert.match(text, /director-authoring\.md/, `${doc.name} must point at director-authoring.md`);

    const markdownTargets = markdownHrefs(text).filter((href) => /(?:^|\/)references\//.test(stripHash(href)));
    const targets = [...new Set([...markdownTargets, ...packagedReferencePaths(text)])];
    assert.ok(targets.length > 0 || doc.name !== 'SKILL.md', `${doc.name} should cite packaged references/ paths`);
    for (const href of targets) {
      const resolved = href.startsWith('references/')
        ? path.join(skillRoot, ...stripHash(href).split('/'))
        : resolveFrom(doc.file, href);
      assert.equal(existsSync(resolved), true, `${doc.name} broken references/ link ${href} → ${resolved}`);
    }

    for (const href of markdownHrefs(text).filter(isRelativeMarkdownTarget)) {
      const resolved = resolveFrom(doc.file, href);
      assert.equal(existsSync(resolved), true, `${doc.name} broken relative markdown link ${href} → ${resolved}`);
    }
  }
});

test('director-authoring.md documents every schema/runtime transition preset', () => {
  const schema = readJson(path.join(skillRoot, 'schemas', 'common.schema.json'));
  const schemaPresets = schema.$defs.transitionPreset.enum;
  assert.deepEqual([...schemaPresets], [...TRANSITION_PRESETS]);

  const guide = readText(path.join(referencesDir, 'director-authoring.md'));
  for (const preset of TRANSITION_PRESETS) {
    assert.match(guide, new RegExp(`\\b${preset}\\b`), `director-authoring.md must document preset ${preset}`);
  }
});

test('director-authoring.md stays aligned with Story Director bindings and director CLI flags', () => {
  const choreography = readJson(path.join(skillRoot, 'schemas', 'story-choreography.schema.json'));
  const stepProps = choreography.$defs.stepItem.properties;
  const cameraProps = choreography.$defs.stepCamera.properties;
  const guide = readText(path.join(referencesDir, 'director-authoring.md'));

  for (const key of DIRECTOR_STEP_BINDINGS) {
    assert.ok(stepProps[key], `story-choreography schema must define step.${key}`);
    assert.match(guide, new RegExp(`\\b${key}\\b`), `director-authoring.md must document step.${key}`);
  }
  for (const key of DIRECTOR_CAMERA_BINDINGS) {
    assert.ok(cameraProps[key], `story-choreography schema must define stepCamera.${key}`);
    assert.match(guide, new RegExp(`\\b${key}\\b`), `director-authoring.md must document ${key}`);
  }

  const frames = readJson(path.join(skillRoot, 'schemas', 'common.schema.json')).$defs.cameraFrame.enum;
  for (const frame of frames) {
    assert.match(guide, new RegExp(`\\b${frame}\\b`), `director-authoring.md must document camera.frame ${frame}`);
  }

  const help = spawnSync(process.execPath, [cli, '--help'], { cwd: skillRoot, encoding: 'utf8' });
  assert.equal(help.status, 0, help.stderr);
  const directorUsage = help.stdout.split(/\r?\n/).filter((line) => /archify director/.test(line)).join(' ');
  assert.ok(directorUsage.trim(), 'help must list archify director');
  const flags = [...new Set([...directorUsage.matchAll(/--[a-z][a-z-]*/g)].map((match) => match[0]))];
  assert.ok(flags.length > 0, 'director help must advertise flags');
  for (const flag of flags) {
    assert.match(guide, new RegExp(flag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `director-authoring.md must document ${flag}`);
  }
});

test('architecture-evolution recipe is POSIX-safe and returned by archify guide', () => {
  const recipe = SCENARIO_RECIPES.find((entry) => entry.id === 'architecture-evolution');
  assert.ok(recipe, 'SCENARIO_RECIPES must include architecture-evolution');
  assert.equal(recipe.type, 'architecture');
  assert.equal(recipe.presentation.preset, 'classic');
  assert.ok(Array.isArray(recipe.signals) && recipe.signals.length > 0);

  const authored = [
    recipe.en.prompt, recipe.zh.prompt,
    recipe.start.en.descriptionPrompt, recipe.start.zh.descriptionPrompt,
    ...recipe.en.include, ...recipe.zh.include,
  ].join('\n');
  assert.doesNotMatch(authored, /\\/, 'recipe copy must not use backslashes');
  assert.doesNotMatch(authored, /\b[A-Za-z]:[\\/]/, 'recipe copy must not use drive letters');
  assert.doesNotMatch(authored, /(^|[\s"'`])\.\.(\/|$)/, 'recipe copy must not traverse parent directories');
  for (const file of ['states.json', 'evolution.html']) {
    assert.match(authored, new RegExp(file.replace('.', '\\.')), `recipe must name ${file}`);
  }

  const listed = runGuide(['--json']);
  assert.equal(listed.status, 0, listed.stderr);
  const catalog = JSON.parse(listed.stdout);
  assert.equal(catalog.recipes.some((entry) => entry.id === 'architecture-evolution'), true);

  const detail = runGuide(['architecture-evolution', '--json']);
  assert.equal(detail.status, 0, detail.stderr);
  const parsed = JSON.parse(detail.stdout);
  assert.equal(parsed.recommendation.id, 'architecture-evolution');
  assert.equal(parsed.confidence, 'high');
});
