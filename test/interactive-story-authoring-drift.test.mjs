import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { SCENARIO_RECIPES } from '../archify/recipes/scenarios.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.join(here, '..', 'archify');
const cli = path.join(skillRoot, 'bin', 'archify.mjs');
const referencesDir = path.join(skillRoot, 'references');
const guideFile = path.join(referencesDir, 'interactive-story-authoring.md');
const ROUTERS = [path.join(skillRoot, 'SKILL.md'), path.join(referencesDir, 'story-authoring.md'), path.join(referencesDir, 'director-authoring.md')];
const PANEL_DEFS = { 'code-diff': 'panelCodeDiff', precedence: 'panelPrecedence', data: 'panelData' };
const PANEL_ROWS = { panelCodeDiff: ['lines', 'panelCodeDiffLine'], panelPrecedence: ['items', 'panelPrecedenceItem'], panelData: ['rows', 'panelDataRow'] };
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const readText = (file) => readFileSync(file, 'utf8');
const stripHash = (href) => href.split('#')[0].trim();
const runCli = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: skillRoot, encoding: 'utf8' });
const escaped = (token) => new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

function assertLinksResolve(file) {
  const text = readText(file);
  const name = path.basename(file);
  for (const href of [...text.matchAll(/`(references\/[^`\s]+)`/g)].map((match) => stripHash(match[1]))) {
    const resolved = path.join(skillRoot, ...href.split('/'));
    assert.equal(existsSync(resolved), true, `${name} packaged ${href} → ${resolved}`);
  }
  for (const href of [...text.matchAll(/\[[^\]]+\]\(([^)\s]+)\)/g)].map((match) => match[1])) {
    const target = stripHash(href);
    if (!target || /^[a-z]+:/i.test(target) || target.startsWith('/') || target.startsWith('\\')) continue;
    if (!/(?:^|\/)references\/.+\.md$|\.md$/i.test(target)) continue;
    const resolved = path.resolve(path.dirname(file), ...target.split('/').filter(Boolean));
    assert.equal(existsSync(resolved), true, `${name} markdown ${href} → ${resolved}`);
  }
}

function assertKnownKeys(def, obj, label) {
  const props = def.properties || {};
  for (const [key, value] of Object.entries(obj)) {
    assert.ok(props[key], `${label} unknown key ${key}`);
    if (props[key].enum) assert.ok(props[key].enum.includes(value), `${label}.${key}=${value}`);
    if (props[key].const !== undefined) assert.equal(value, props[key].const, `${label}.${key}`);
  }
}

function assertPanel(schema, panel, label) {
  const defName = PANEL_DEFS[panel.type];
  assert.ok(defName, `${label} type ${panel.type}`);
  assertKnownKeys(schema.$defs[defName], panel, label);
  const nested = PANEL_ROWS[defName];
  if (!nested) return;
  for (const [index, item] of (panel[nested[0]] || []).entries()) {
    assertKnownKeys(schema.$defs[nested[1]], item, `${label}.${nested[0]}[${index}]`);
  }
}

function assertExample(schema, example, label) {
  if (PANEL_DEFS[example.type]) return assertPanel(schema, example, label);
  if (example.targetType) return assertKnownKeys(schema.$defs.floatingCallout, example, label);
  if (example.anchor !== undefined && example.mode === undefined && example.frame === undefined) {
    return assertKnownKeys(schema.$defs.stepCard, example, label);
  }
  if (example.schema_version === undefined) return assertKnownKeys(schema.$defs.stepCamera, example, label);
  assertKnownKeys(schema, example, label);
  for (const [index, view] of (example.views || []).entries()) {
    assertKnownKeys(schema.properties.views.items, view, `${label}.views[${index}]`);
    if (view.type) assert.ok(schema.$defs.viewType.enum.includes(view.type), view.type);
  }
  for (const [index, step] of (example.steps || []).entries()) {
    assertKnownKeys(schema.$defs.stepItem, step, `${label}.steps[${index}]`);
    if (step.panel) assertPanel(schema, step.panel, `${label}.panel`);
    if (step.floatingCallout) assertKnownKeys(schema.$defs.floatingCallout, step.floatingCallout, `${label}.callout`);
    if (step.camera) assertKnownKeys(schema.$defs.stepCamera, step.camera, `${label}.camera`);
    if (step.card) assertKnownKeys(schema.$defs.stepCard, step.card, `${label}.card`);
  }
}

test('interactive story authoring is linked from the skill router and related references, and those links resolve', () => {
  for (const file of ROUTERS) {
    assert.match(readText(file), /interactive-story-authoring\.md/, `${path.basename(file)} must point at interactive-story-authoring.md`);
    assertLinksResolve(file);
  }
  assert.match(readText(guideFile), /director-authoring\.md/, 'interactive-story-authoring.md must cross-link director-authoring.md');
  assertLinksResolve(guideFile);
});

test('interactive-story-authoring.md stays aligned with schema overlays, JSON examples, and story interactive CLI flags', () => {
  const schema = readJson(path.join(skillRoot, 'schemas', 'story-choreography.schema.json'));
  const frames = readJson(path.join(skillRoot, 'schemas', 'common.schema.json')).$defs.cameraFrame.enum;
  const text = readText(guideFile);
  const panelTypes = schema.$defs.stepPanel.oneOf.map((entry) => schema.$defs[entry.$ref.split('/').pop()].properties.type.const);
  const floating = schema.$defs.floatingCallout.properties;
  const camera = schema.$defs.stepCamera.properties;
  assert.ok(schema.$defs.stepItem.properties.panel && schema.$defs.stepItem.properties.floatingCallout);
  assert.match(text, /story\/overlay-conflict/);
  assert.match(text, /`panel` or `floatingCallout`, not both/);
  for (const token of [
    ...panelTypes, 'floatingCallout', ...Object.keys(floating), ...floating.targetType.enum, ...floating.side.enum,
    'camera', ...Object.keys(camera), ...camera.mode.enum, ...frames, 'card.anchor', ...schema.$defs.stepCard.properties.anchor.enum,
  ]) {
    assert.match(text, escaped(token), `guide must document ${token}`);
  }
  const fences = [...text.matchAll(/```json\r?\n([\s\S]*?)```/g)].map((match) => JSON.parse(match[1]));
  assert.ok(fences.length > 0, 'guide must include JSON examples');
  for (const [index, example] of fences.entries()) assertExample(schema, example, `example[${index}]`);
  const help = runCli('--help');
  assert.equal(help.status, 0, help.stderr);
  const usage = help.stdout.split(/\r?\n/).filter((line) => /archify story interactive/.test(line)).join(' ');
  assert.ok(usage.trim(), 'help must list archify story interactive');
  const flags = [...new Set([...usage.matchAll(/--[a-z][a-z-]*/g)].map((match) => match[0]))].sort();
  assert.deepEqual(flags, ['--json', '--layout', '--repo-root']);
  for (const flag of flags) assert.match(text, escaped(flag), `guide must document ${flag}`);
  const layouts = schema.$defs.storyLayout.enum;
  assert.deepEqual(usage.match(/--layout\s+([a-z|]+)/)?.[1]?.split('|'), layouts);
  for (const layout of layouts) assert.match(text, new RegExp(`\\b${layout}\\b`), `guide must document layout ${layout}`);
});

test('interactive-story recipe is POSIX-safe and returned by archify guide', () => {
  const recipe = SCENARIO_RECIPES.find((entry) => entry.id === 'interactive-story');
  assert.ok(recipe, 'SCENARIO_RECIPES must include interactive-story');
  const authored = [recipe.en.prompt, recipe.zh.prompt, recipe.start.en.descriptionPrompt, recipe.start.zh.descriptionPrompt, ...recipe.en.include, ...recipe.zh.include].join('\n');
  assert.doesNotMatch(authored, /\\/, 'recipe copy must not use backslashes');
  assert.doesNotMatch(authored, /\b[A-Za-z]:[\\/]/, 'recipe copy must not use drive letters');
  assert.doesNotMatch(authored, /(^|[\s"'`])\.\.(\/|$)/, 'recipe copy must not traverse parent directories');
  for (const file of ['choreography.json', 'walkthrough.html']) {
    assert.match(authored, new RegExp(file.replaceAll('.', '\\.')), `recipe must name ${file}`);
  }
  const listed = runCli('guide', '--json');
  assert.equal(listed.status, 0, listed.stderr);
  assert.equal(JSON.parse(listed.stdout).recipes.some((entry) => entry.id === 'interactive-story'), true);
  const detail = runCli('guide', 'interactive-story', '--json');
  assert.equal(detail.status, 0, detail.stderr);
  const parsed = JSON.parse(detail.stdout);
  assert.equal(`${parsed.recommendation.id}:${parsed.confidence}`, 'interactive-story:high');
});
