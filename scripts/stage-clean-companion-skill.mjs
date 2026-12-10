#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { containedBy } from '../archify/renderers/shared/path-semantics.mjs';
import { validatePortablePathSet } from '../archify/renderers/shared/portable-path.mjs';

const scriptRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const COMPANION_SKILLS = Object.freeze({
  'archify-pr': Object.freeze({
    requiredFiles: Object.freeze([
      'archify-pr/SKILL.md',
      'archify-pr/LICENSE',
      'archify-pr/bin/archify-pr.mjs',
      'archify-pr/references/pr-workflow.md',
    ]),
  }),
  'archify-explain': Object.freeze({
    requiredFiles: Object.freeze([
      'archify-explain/SKILL.md',
      'archify-explain/LICENSE',
      'archify-explain/bin/archify-explain.mjs',
      'archify-explain/references/explain-workflow.md',
    ]),
  }),
});

function resolveCompanion(skillName) {
  const spec = COMPANION_SKILLS[skillName];
  if (!spec) {
    throw new Error(`unknown companion Skill "${skillName}"`);
  }
  return { skillName, prefix: `${skillName}/`, requiredFiles: spec.requiredFiles };
}

function decodeGitOutput(value, skillName) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(value);
  } catch {
    throw new Error(`tracked ${skillName} paths must be valid UTF-8`);
  }
}

function gitFailureDetail(result, skillName) {
  if (result.stderr?.length) return decodeGitOutput(result.stderr, skillName).trim();
  if (result.error?.message) return result.error.message;
  return `exit status ${result.status ?? 'unknown'}`;
}

function trackedEntries(repoRoot, { skillName, prefix }) {
  const result = spawnSync('git', ['ls-files', '--stage', '-z', '--', skillName], {
    cwd: repoRoot,
    encoding: 'buffer',
  });
  if (result.status !== 0) {
    throw new Error(`unable to enumerate tracked ${skillName} files: ${gitFailureDetail(result, skillName)}`);
  }
  return decodeGitOutput(result.stdout, skillName).split('\0').filter(Boolean).map((record) => {
    const separator = record.indexOf('\t');
    const metadata = separator === -1 ? [] : record.slice(0, separator).split(' ');
    const relative = separator === -1 ? '' : record.slice(separator + 1);
    // path-contract-allow: git-path -- git ls-files emits repository-relative POSIX paths.
    if (metadata.length !== 3 || !relative.startsWith(prefix)) {
      throw new Error(`unexpected git ls-files record for ${skillName}: ${record}`);
    }
    const [mode, , stage] = metadata;
    return { mode, stage, relative };
  });
}

function preflightSourceEntry(repoRoot, entry) {
  const segments = entry.relative.split('/');
  let source = repoRoot;
  for (const [index, segment] of segments.entries()) {
    source = path.join(source, segment);
    const metadata = fs.lstatSync(source);
    const traversed = segments.slice(0, index + 1).join('/');
    const isLeaf = index === segments.length - 1;
    if (metadata.isSymbolicLink()) {
      if (isLeaf) throw new Error(`refusing to package tracked symlink: ${entry.relative}`);
      throw new Error(`refusing to package path through symlink: ${traversed} (for ${entry.relative})`);
    }
    if (!isLeaf && !metadata.isDirectory()) {
      throw new Error(`tracked package path has a non-directory ancestor: ${traversed}`);
    }
    if (isLeaf && !metadata.isFile()) {
      throw new Error(`tracked package input is not a regular file: ${entry.relative}`);
    }
  }
  if (!['100644', '100755'].includes(entry.mode)) {
    throw new Error(`unsupported tracked package mode ${entry.mode}: ${entry.relative}`);
  }
  return { ...entry, source };
}

export function stageCleanCompanionSkill({
  repoRoot = scriptRoot,
  destination,
  modeManifest = null,
  skillName = 'archify-pr',
}) {
  if (!destination) throw new Error('clean companion Skill staging requires a destination');
  const companion = resolveCompanion(skillName);
  const resolvedRoot = fs.realpathSync(path.resolve(repoRoot));
  const resolvedDestination = path.resolve(destination);
  const resolvedModeManifest = modeManifest === null ? null : path.resolve(modeManifest);
  if (resolvedModeManifest !== null && fs.existsSync(resolvedModeManifest)) {
    throw new Error(`mode manifest path already exists: ${resolvedModeManifest}`);
  }
  if (resolvedModeManifest !== null) {
    const containment = containedBy(resolvedDestination, resolvedModeManifest);
    if (containment.status === 'match') {
      throw new Error(`mode manifest must be written outside the staged Skill tree: ${resolvedModeManifest}`);
    }
    if (containment.status === 'unknown') {
      throw new Error(`mode manifest location could not be verified safely (${containment.reason.code}): ${resolvedModeManifest}`);
    }
  }

  const entries = trackedEntries(resolvedRoot, companion);
  for (const entry of entries) {
    if (entry.stage !== '0') {
      throw new Error(`refusing to package unmerged index entry (stage ${entry.stage}): ${entry.relative}`);
    }
  }
  const tracked = new Set(entries.map((entry) => entry.relative));
  for (const required of companion.requiredFiles) {
    if (!tracked.has(required)) {
      throw new Error(`required companion package input is not tracked by Git: ${required}`);
    }
  }

  const relativeInside = entries.map((entry) => entry.relative.slice(companion.prefix.length));
  validatePortablePathSet(relativeInside, { profile: 'archive' });
  const sourceEntries = entries.map((entry) => preflightSourceEntry(resolvedRoot, entry));

  fs.mkdirSync(resolvedDestination, { recursive: true, mode: 0o755 });
  const modes = {};
  let fileCount = 0;
  for (const entry of sourceEntries) {
    const inside = entry.relative.slice(companion.prefix.length);
    const target = path.join(resolvedDestination, ...inside.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o755 });
    fs.copyFileSync(entry.source, target);
    fs.chmodSync(target, entry.mode === '100755' ? 0o755 : 0o644);
    modes[inside] = entry.mode;
    fileCount += 1;
  }
  if (resolvedModeManifest !== null) {
    const sorted = Object.fromEntries(Object.entries(modes).sort(([left], [right]) => (
      left < right ? -1 : left > right ? 1 : 0
    )));
    fs.writeFileSync(resolvedModeManifest, `${JSON.stringify(sorted, null, 2)}\n`);
  }
  return { destination: resolvedDestination, fileCount, modes };
}
