#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { copySiteAssets } from './copy-site-assets.mjs';
import { diagramTypeCopyReplacements } from './site-copy.mjs';

import { CASES, DIRECTOR_CASES, renderCard, renderDirectorCard } from '../website/src/data/gallery-presentation.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const skillRoot = path.join(repoRoot, 'archify');
const outputRoot = path.resolve(process.argv[2] || path.join(repoRoot, 'docs'));
const artifactsRoot = path.join(outputRoot, 'gallery', 'artifacts');
const sourcesRoot = path.join(outputRoot, 'gallery', 'sources');
const templatePath = path.join(__dirname, 'gallery-template.html');
const packageJson = JSON.parse(fs.readFileSync(path.join(skillRoot, 'package.json'), 'utf8'));


const SHAPES = {
  architecture: ['components', 'connections'],
  workflow: ['nodes', 'edges'],
  sequence: ['participants', 'messages'],
  dataflow: ['nodes', 'flows'],
  lifecycle: ['states', 'transitions'],
  erd: ['entities', 'relationships'],
  class: ['types', 'relationships'],
  tree: ['nodes', 'edges'],
  timeline: ['events', 'transitions'],
  waterfall: ['spans', 'phases'],
};

function digest(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function graphDiagram(source, inputPath) {
  if (Array.isArray(source.states) && source.states.length) {
    const state = source.states.find((row) => row.id === source.defaultState) || source.states[0];
    if (state.diagram) return state.diagram;
    if (state.file) return JSON.parse(fs.readFileSync(path.resolve(path.dirname(inputPath), state.file), 'utf8'));
  }
  if (Array.isArray(source.views) && source.views.length) {
    const view = source.views[0];
    if (view.diagram) return view.diagram;
    if (view.input) return JSON.parse(fs.readFileSync(path.resolve(path.dirname(inputPath), view.input), 'utf8'));
  }
  return source;
}

function compileGalleryItem(item, inputPath, artifactPath) {
  const env = { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' };
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  if (item.compile === 'director') {
    execFileSync(process.execPath, [cli, 'director', '--quality', 'showcase', inputPath, artifactPath], {
      stdio: ['ignore', 'ignore', 'pipe'], env,
    });
    return;
  }
  if (item.compile === 'story-director') {
    execFileSync(process.execPath, [cli, 'story', 'interactive', inputPath, artifactPath], {
      stdio: ['ignore', 'ignore', 'pipe'], env,
    });
    return;
  }
  execFileSync(process.execPath, [
    path.join(skillRoot, 'renderers', item.type, `render-${item.type}.mjs`),
    inputPath,
    artifactPath,
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
}

function collectEntry(item, inputPath, artifactPath, sourceBuffer, source) {
  const diagram = graphDiagram(source, inputPath);
  let checkOutput;
  try {
    checkOutput = execFileSync(process.execPath, [
      path.join(skillRoot, 'scripts', 'check-render-output.mjs'),
      artifactPath,
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    if (!item.compile) throw error;
    checkOutput = error.stdout?.toString?.() || error.stdout || '';
    if (!checkOutput.trim().startsWith('{')) throw error;
  }
  const validation = JSON.parse(checkOutput);
  const artifactBuffer = fs.readFileSync(artifactPath);
  const [nodeKey, edgeKey] = SHAPES[item.type];
  const checksPassed = validation.checks.filter((check) => check.ok).length;
  return {
    ...item,
    title: source.meta?.title || source.title || item.titleEn,
    subtitle: source.meta?.subtitle || '',
    schemaVersion: source.schema_version || source.version || 1,
    visualPreset: source.meta?.visual_preset || source.preset || diagram.meta?.visual_preset || 'classic',
    animation: ['class', 'tree', 'timeline', 'waterfall'].includes(item.type)
      ? artifactBuffer.toString('utf8').match(/<svg\b[^>]*\bdata-animation="([^"]+)"/)?.[1] || 'static'
      : source.meta?.animation || (item.compile ? 'director' : 'static'),
    engineeringProfile: source.meta?.engineering_profile || null,
    nodeCount: Array.isArray(diagram[nodeKey]) ? diagram[nodeKey].length : 0,
    edgeCount: ['tree', 'waterfall'].includes(item.type)
      ? diagram[nodeKey].filter(node => node.parent).length
      : Array.isArray(diagram[edgeKey]) ? diagram[edgeKey].length : 0,
    artifactBytes: artifactBuffer.byteLength,
    sourceBytes: sourceBuffer.byteLength,
    artifactSha256: digest(artifactBuffer),
    sourceSha256: digest(sourceBuffer),
    checkCount: validation.checks.length,
    checksPassed,
    checks: validation.checks.map((check) => ({ name: check.name, ok: check.ok })),
    composition: validation.composition,
    mode: item.compile === 'story-director' ? 'story + director' : item.compile === 'director' ? source.mode || 'switch' : undefined,
  };
}


fs.rmSync(artifactsRoot, { recursive: true, force: true });
fs.rmSync(sourcesRoot, { recursive: true, force: true });
fs.mkdirSync(artifactsRoot, { recursive: true });
fs.mkdirSync(sourcesRoot, { recursive: true });

function publishItem(item, bucket) {
  const inputPath = path.join(skillRoot, 'examples', item.input);
  const sourceBuffer = fs.readFileSync(inputPath);
  const source = JSON.parse(sourceBuffer.toString('utf8'));
  const artifactPath = path.join(artifactsRoot, item.output);
  compileGalleryItem(item, inputPath, artifactPath);
  fs.copyFileSync(inputPath, path.join(sourcesRoot, item.input));
  for (const extra of item.extras || []) {
    fs.copyFileSync(path.join(skillRoot, 'examples', extra), path.join(sourcesRoot, extra));
  }
  bucket.push(collectEntry(item, inputPath, artifactPath, sourceBuffer, source));
}

const entries = [];
for (const item of CASES) publishItem(item, entries);
const directorEntries = [];
for (const item of DIRECTOR_CASES) publishItem(item, directorEntries);

const manifest = {
  schemaVersion: 1,
  generator: 'scripts/build-gallery.mjs',
  archifyVersion: packageJson.version,
  entryCount: entries.length,
  checkCount: entries.reduce((sum, entry) => sum + entry.checkCount, 0),
  entries: entries.map((entry) => ({
    id: entry.id,
    type: entry.type,
    title: entry.title,
    subtitle: entry.subtitle,
    input: `gallery/sources/${entry.input}`,
    artifact: `gallery/artifacts/${entry.output}`,
    focus: entry.focus,
    schemaVersion: entry.schemaVersion,
    visualPreset: entry.visualPreset,
    animation: entry.animation,
    engineeringProfile: entry.engineeringProfile,
    nodeCount: entry.nodeCount,
    edgeCount: entry.edgeCount,
    artifactBytes: entry.artifactBytes,
    artifactSha256: entry.artifactSha256,
    sourceBytes: entry.sourceBytes,
    sourceSha256: entry.sourceSha256,
    checks: entry.checks,
    composition: entry.composition,
  })),
  directorEntries: directorEntries.map((entry) => ({
    id: entry.id,
    type: entry.type,
    compile: entry.compile,
    title: entry.title,
    subtitle: entry.subtitle,
    input: `gallery/sources/${entry.input}`,
    artifact: `gallery/artifacts/${entry.output}`,
    focus: entry.focus,
    schemaVersion: entry.schemaVersion,
    visualPreset: entry.visualPreset,
    animation: entry.animation,
    mode: entry.mode,
    nodeCount: entry.nodeCount,
    edgeCount: entry.edgeCount,
    artifactBytes: entry.artifactBytes,
    artifactSha256: entry.artifactSha256,
    sourceBytes: entry.sourceBytes,
    sourceSha256: entry.sourceSha256,
    checks: entry.checks,
    composition: entry.composition,
  })),
};

const manifestJson = JSON.stringify(manifest, null, 2);
fs.writeFileSync(path.join(outputRoot, 'gallery', 'manifest.json'), `${manifestJson}\n`);

const replacements = {
  ...diagramTypeCopyReplacements(),
  '[[ARCHIFY_VERSION]]': packageJson.version,
  '[[ENTRY_COUNT]]': String(manifest.entryCount),
  '[[CHECK_COUNT]]': String(manifest.checkCount),
  '[[GALLERY_CARDS]]': [
    ...directorEntries.map((entry, index) => renderDirectorCard(entry, index)),
    ...entries.map(renderCard),
  ].join('\n'),
  '[[MANIFEST_JSON]]': manifestJson.replace(/<\/script/gi, '<\\/script'),
};

let html = fs.readFileSync(templatePath, 'utf8');
for (const [placeholder, value] of Object.entries(replacements)) {
  html = html.split(placeholder).join(value);
}
if (/\[\[[A-Z0-9_]+\]\]/.test(html)) {
  throw new Error('Gallery template contains unresolved placeholders');
}
const galleryPath = path.join(outputRoot, 'gallery.html');
copySiteAssets(galleryPath);
fs.writeFileSync(galleryPath, html);

console.log(`gallery ${manifest.entryCount} artifacts / ${manifest.checkCount} checks`);
console.log(path.join(outputRoot, 'gallery.html'));
