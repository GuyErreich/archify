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
const repoRoot = path.join(here, '..');
const CANONICAL_DIRECTOR_AUTHORING = path.join(referencesDir, 'director-authoring.md');
const COMPANION_SKILLS = [
  {
    name: 'archify-explain',
    root: path.join(repoRoot, 'archify-explain'),
    docs: ['SKILL.md', path.join('references', 'explain-workflow.md')],
    wrapper: path.join('bin', 'archify-explain.mjs'),
    route: /architecture evolution[\s\S]{0,120}option comparison[\s\S]{0,120}multi-stage topology/,
    preserve: [
      [/Hard Gate — First-idea proposal/, 'Hard Gate'],
      [/\*\*STOP\*\*/, 'STOP'],
      [/Do not write `states\.json`[\s\S]{0,80}do not run `director` until the user approves/, 'Director Hard Gate'],
      [/bin\/archify-explain\.mjs/, 'wrapper'],
      [/archify-explain\/core-skill-missing/, 'core-missing'],
    ],
  },
  {
    name: 'archify-pr',
    root: path.join(repoRoot, 'archify-pr'),
    docs: ['SKILL.md', path.join('references', 'pr-workflow.md')],
    wrapper: path.join('bin', 'archify-pr.mjs'),
    route: /before\/after architecture[\s\S]{0,120}migration[\s\S]{0,120}state-machine/,
    preserve: [
      [/Materiality filter/, 'materiality'],
      [/bin\/archify-pr\.mjs/, 'wrapper'],
      [/archify-pr\/core-skill-missing/, 'core-missing'],
      [/\bpr validate\b/, 'pr validate'],
      [/\bpr build\b/, 'pr build'],
      [/\bpr attach\b/, 'pr attach'],
    ],
  },
];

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

function jsonFences(text) {
  return [...text.matchAll(/```json\r?\n([\s\S]*?)```/g)].map((match, index) => {
    try {
      return JSON.parse(match[1]);
    } catch (error) {
      assert.fail(`json fence ${index + 1} is not valid JSON: ${error.message}`);
    }
  });
}

function directorCliFlags() {
  const help = spawnSync(process.execPath, [cli, '--help'], { cwd: skillRoot, encoding: 'utf8' });
  assert.equal(help.status, 0, help.stderr);
  const directorUsage = help.stdout.split(/\r?\n/).filter((line) => /archify director/.test(line)).join(' ');
  assert.ok(directorUsage.trim(), 'help must list archify director');
  const flags = [...new Set([...directorUsage.matchAll(/--[a-z][a-z-]*/g)].map((match) => match[0]))];
  assert.ok(flags.length > 0, 'director help must advertise flags');
  return flags;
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

  const flags = directorCliFlags();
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

test('companion skills cite repo-root director-authoring.md, not a package-local copy', () => {
  assert.equal(existsSync(CANONICAL_DIRECTOR_AUTHORING), true, 'archify/references/director-authoring.md must exist');
  for (const skill of COMPANION_SKILLS) {
    assert.equal(
      existsSync(path.join(skill.root, 'references', 'director-authoring.md')),
      false,
      `${skill.name} must not ship a package-local director-authoring.md`,
    );
    for (const rel of skill.docs) {
      const file = path.join(skill.root, rel);
      const text = readText(file);
      assert.match(text, /archify\/references\/director-authoring\.md/, `${skill.name} ${rel} must cite archify/references/director-authoring.md`);
      assert.doesNotMatch(
        text.replaceAll('archify/references/director-authoring.md', ''),
        /references\/director-authoring\.md/,
        `${skill.name} ${rel} must not cite a package-local references/director-authoring.md`,
      );
      const hrefs = markdownHrefs(text).filter((href) => /director-authoring\.md$/.test(stripHash(href)));
      assert.ok(hrefs.length > 0, `${skill.name} ${rel} must link director-authoring.md`);
      for (const href of hrefs) {
        const resolved = resolveFrom(file, href);
        assert.equal(existsSync(resolved), true, `${skill.name} ${rel} broken link ${href} → ${resolved}`);
        assert.equal(resolved, CANONICAL_DIRECTOR_AUTHORING, `${skill.name} ${rel} ${href} must resolve to the repo-root guide`);
      }
    }
  }
});

test('companion skills route evolution and structural diffs to ArchifyDirector', () => {
  const frames = readJson(path.join(skillRoot, 'schemas', 'common.schema.json')).$defs.cameraFrame.enum;
  const cliFlags = directorCliFlags();
  for (const skill of COMPANION_SKILLS) {
    const wrapper = path.join(skill.root, skill.wrapper);
    assert.equal(existsSync(wrapper), true, `${skill.name} wrapper must exist`);
    const help = spawnSync(process.execPath, [wrapper, '--help'], { cwd: skill.root, encoding: 'utf8' });
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /archify director/, `${skill.name} wrapper must advertise director`);

    const docs = skill.docs.map((rel) => ({ rel, text: readText(path.join(skill.root, rel)) }));
    const combined = docs.map((doc) => doc.text).join('\n');
    assert.match(combined, skill.route, `${skill.name} must route matching work to ArchifyDirector`);
    for (const [pattern, label] of skill.preserve) {
      assert.match(combined, pattern, `${skill.name} must keep ${label}`);
    }
    for (const doc of docs) {
      assert.match(doc.text, /ArchifyDirector/, `${skill.name} ${doc.rel} must name ArchifyDirector`);
      assert.match(doc.text, /states\.json/, `${skill.name} ${doc.rel} must author states.json`);
      assert.match(doc.text, /Never Double-Chrome/, `${skill.name} ${doc.rel} must keep Never Double-Chrome`);
      assert.match(doc.text, /#archify-states-data/, `${skill.name} ${doc.rel} must confirm #archify-states-data`);
      assert.match(doc.text, /archify director|director states\.json/, `${skill.name} ${doc.rel} must compile via director`);
      for (const key of [...DIRECTOR_STEP_BINDINGS, ...DIRECTOR_CAMERA_BINDINGS]) {
        assert.match(doc.text, new RegExp(`\\b${key}\\b`), `${skill.name} ${doc.rel} must bind ${key}`);
      }
      for (const frame of frames) {
        assert.match(doc.text, new RegExp(`\\b${frame}\\b`), `${skill.name} ${doc.rel} must document frame ${frame}`);
      }
    }

    const directorLines = combined.split(/\r?\n/).filter((line) => /\bdirector\b/.test(line)).join('\n');
    for (const flag of cliFlags) {
      assert.match(directorLines, new RegExp(flag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `${skill.name} must document ${flag}`);
    }

    const blobs = jsonFences(combined);
    const stateDocs = blobs.filter((blob) => Array.isArray(blob?.states));
    assert.ok(stateDocs.length > 0, `${skill.name} must include a states.json recipe`);
    for (const doc of stateDocs) {
      assert.match(String(doc.mode), /^(diff|switch)$/, `${skill.name} states recipe must set mode`);
      assert.ok(doc.states.length >= 2 && doc.states.length <= 12);
      for (const state of doc.states) {
        assert.ok(state.id && (state.file || state.diagram || state.source), `${state.id || 'state'} needs diagram or file`);
        assert.doesNotMatch(String(state.file || state.source || ''), /\\/, 'state paths must be POSIX');
      }
      for (const preset of Object.values(doc.transitions || {})) {
        assert.equal(TRANSITION_PRESETS.includes(preset), true, `unknown preset ${preset}`);
      }
    }
    for (const step of blobs.filter((blob) => blob?.state && Array.isArray(blob.switchOptions))) {
      assert.equal(TRANSITION_PRESETS.includes(step.transition), true, 'step.transition must be a Director preset string');
      assert.equal(new Set(step.switchOptions).size, step.switchOptions.length);
      assert.ok(step.switchOptions.length >= 2 && step.switchOptions.length <= 6);
      if (step.camera?.frame) assert.equal(frames.includes(step.camera.frame), true);
      if (step.camera?.keepInView) assert.ok(step.camera.keepInView.length <= 24);
    }
  }
});
