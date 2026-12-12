#!/usr/bin/env node
// Compile the two flagship ArchifyDirector showcases into examples/ HTML + receipts.

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(skillRoot, '..');
const examplesRoot = path.resolve(process.argv[2] || path.join(repoRoot, 'examples'));
const cli = path.join(skillRoot, 'bin/archify.mjs');
const checkScript = path.join(skillRoot, 'scripts/check-render-output.mjs');

const SHOWCASES = [
  {
    id: 'director-edge-evolution',
    command: 'director',
    input: 'director-edge-evolution.states.json',
    extras: [],
    output: 'director-edge-evolution.html',
    receipt: 'director-edge-evolution.receipt.json',
  },
  {
    id: 'director-checkout-diff',
    command: 'story interactive',
    input: 'director-checkout-diff.story.json',
    extras: [
      'director-checkout-diff.states.json',
      'checkout-platform.base.architecture.json',
      'checkout-platform.head.architecture.json',
    ],
    output: 'director-checkout-diff.html',
    receipt: 'director-checkout-diff.receipt.json',
  },
];

function digest(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function runCli(args, cwd) {
  return execFileSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' },
  });
}

fs.mkdirSync(examplesRoot, { recursive: true });

for (const item of SHOWCASES) {
  const inputPath = path.join(skillRoot, 'examples', item.input);
  const outputPath = path.join(examplesRoot, item.output);
  const args = item.command === 'director'
    ? ['director', '--quality', 'showcase', inputPath, outputPath]
    : ['story', 'interactive', inputPath, outputPath, '--json'];
  runCli(args, skillRoot);
  const sourceBuffer = fs.readFileSync(inputPath);
  const artifactBuffer = fs.readFileSync(outputPath);
  let checkOutput;
  try {
    checkOutput = execFileSync(process.execPath, [checkScript, outputPath], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    checkOutput = error.stdout?.toString?.() || error.stdout || '';
    if (!checkOutput.trim().startsWith('{')) throw error;
  }
  const validation = JSON.parse(checkOutput);
  const extras = item.extras.map((name) => {
    const buffer = fs.readFileSync(path.join(skillRoot, 'examples', name));
    return { path: name, sha256: digest(buffer), bytes: buffer.byteLength };
  });
  const receipt = {
    schemaVersion: 1,
    ok: true,
    command: item.command,
    type: 'architecture',
    completeness: 'complete',
    proofLevel: 'authored',
    source: {
      path: item.input,
      title: JSON.parse(sourceBuffer.toString('utf8')).title || item.id,
      rawSha256: digest(sourceBuffer),
      bytes: sourceBuffer.byteLength,
    },
    extras,
    artifact: {
      sha256: digest(artifactBuffer),
      bytes: artifactBuffer.byteLength,
    },
    validation: {
      checksPassed: validation.checks.filter((check) => check.ok).length,
      checkCount: validation.checks.length,
      composition: validation.composition?.status || null,
    },
  };
  fs.writeFileSync(path.join(examplesRoot, item.receipt), `${JSON.stringify(receipt, null, 2)}\n`);
  console.log(`${item.id} ${outputPath}`);
}
