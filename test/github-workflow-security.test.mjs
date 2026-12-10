import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workflowsDir = path.join(repoRoot, '.github', 'workflows');
const checkoutPin = 'actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09';
const secretScanPin = 'GuyErreich/ci-workflows/.github/workflows/secret-scan.yml@4453b10a9e03199398b204358faddfdaa83e1d8b';
const prTitlePin = 'GuyErreich/ci-workflows/.github/workflows/pr-title.yml@4453b10a9e03199398b204358faddfdaa83e1d8b';
const codeqlPin = 'github/codeql-action/init@819595899d1cfe1cc8699600736abce75d59edb3';
const publisherWorkflows = new Set(['contributors.yml', 'star-history.yml']);
const untrustedRunContext = /\$\{\{\s*(github\.event\.(?:pull_request|issue|comment|review_comment|discussion|review|commits|inputs)|github\.head_ref)\b/;

function workflowFiles() {
  return fs.readdirSync(workflowsDir)
    .filter(name => /\.ya?ml$/i.test(name))
    .sort()
    .map(name => ({
      name,
      source: fs.readFileSync(path.join(workflowsDir, name), 'utf8'),
    }));
}

function parseWorkflow(file) {
  return { ...file, parsed: parse(file.source) };
}

function jobSteps(job) {
  return Array.isArray(job?.steps) ? job.steps : [];
}

function checkoutSteps(job) {
  return jobSteps(job).filter(step => step.uses?.startsWith('actions/checkout@'));
}

function lockfileDirectories() {
  const lockNames = new Set(['pnpm-lock.yaml', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock']);
  const skip = new Set(['node_modules', '.git', 'vendor', 'test', 'fixtures', 'benchmarks']);
  const directories = [];
  function visit(relative) {
    const absolute = path.join(repoRoot, relative);
    const entries = fs.readdirSync(absolute, { withFileTypes: true });
    const names = new Set(entries.map(entry => entry.name));
    if (names.has('package.json') && [...lockNames].some(name => names.has(name))) {
      directories.push(relative === '' ? '/' : `/${relative.split(path.sep).join('/')}`);
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || skip.has(entry.name) || entry.name.startsWith('.')) continue;
      visit(relative ? path.join(relative, entry.name) : entry.name);
    }
  }
  visit('');
  return directories.sort();
}

test('Dependabot updates GitHub Actions weekly and each Node lockfile directory', () => {
  const config = parse(fs.readFileSync(path.join(repoRoot, '.github', 'dependabot.yml'), 'utf8'));
  assert.equal(config.version, 2);
  const updates = config.updates;
  const actions = updates.filter(entry => entry['package-ecosystem'] === 'github-actions');
  assert.deepEqual(actions.map(entry => ({
    directories: entry.directories,
    interval: entry.schedule.interval,
    prefix: entry['commit-message']?.prefix,
  })), [{
    directories: ['/', '/.github/actions/setup-pnpm'],
    interval: 'weekly',
    prefix: 'ci',
  }]);
  assert.equal(actions[0].directory, undefined);
  const npm = updates.filter(entry => entry['package-ecosystem'] === 'npm');
  assert.deepEqual(
    npm.map(entry => ({
      directory: entry.directory,
      interval: entry.schedule.interval,
      prefix: entry['commit-message']?.prefix,
      limit: entry['open-pull-requests-limit'],
    })),
    lockfileDirectories().map(directory => ({
      directory,
      interval: 'weekly',
      prefix: 'chore',
      limit: 5,
    })),
  );
});

test('Gitleaks extends the default rules with only the IndexNow public-key allowlist', () => {
  const source = fs.readFileSync(path.join(repoRoot, '.gitleaks.toml'), 'utf8');
  assert.match(source, /\[extend\]/);
  assert.match(source, /useDefault\s*=\s*true/);
  assert.doesNotMatch(source, /\[\[rules\]\]/);
  assert.equal([...source.matchAll(/\[\[allowlists\]\]/g)].length, 1);
  assert.doesNotMatch(source, /^\s*paths\s*=/m);
  assert.match(source, /regexes = \[\s*'''\^0e4ac4a253b420619eb3de08ba664736\$'''\s*,?\s*\]/);
});

test('CI secret-scan always runs the pinned reusable workflow', () => {
  const ci = parse(fs.readFileSync(path.join(workflowsDir, 'ci.yml'), 'utf8'));
  const job = ci.jobs['secret-scan'];
  assert.equal(job.uses, secretScanPin);
  assert.match(fs.readFileSync(path.join(workflowsDir, 'ci.yml'), 'utf8'), new RegExp(`${secretScanPin.replaceAll('.', '\\.')} # v0\\.1\\.2`));
  assert.deepEqual(job.permissions, { contents: 'read' });
  assert.equal(job.needs, undefined);
  assert.equal(job.if, undefined);
  assert.deepEqual(ci.on.push.branches, ['main', 'dev']);
  assert.ok(Object.hasOwn(ci.on, 'pull_request'));
});

test('CodeQL analyzes JavaScript/TypeScript and Actions with pinned none-build mode', () => {
  const source = fs.readFileSync(path.join(workflowsDir, 'codeql.yml'), 'utf8');
  const workflow = parse(source);
  assert.deepEqual(workflow.on.push.branches, ['main', 'dev']);
  assert.deepEqual(workflow.on.pull_request.branches, ['main', 'dev']);
  assert.equal(workflow.on.schedule[0].cron, '23 3 * * 1');
  assert.ok(Object.hasOwn(workflow.on, 'workflow_dispatch'));
  assert.deepEqual(workflow.permissions, {});
  assert.equal(workflow.concurrency['cancel-in-progress'], '${{ github.event_name == \'pull_request\' }}');
  const job = workflow.jobs.analyze;
  assert.equal(job['timeout-minutes'], 30);
  assert.deepEqual(job.permissions, {
    actions: 'read',
    contents: 'read',
    'security-events': 'write',
  });
  assert.deepEqual(job.strategy.matrix.language, ['javascript-typescript', 'actions']);
  const checkout = job.steps.find(step => step.uses?.startsWith('actions/checkout@'));
  const init = job.steps.find(step => step.uses?.startsWith('github/codeql-action/init@'));
  const analyze = job.steps.find(step => step.uses?.startsWith('github/codeql-action/analyze@'));
  assert.equal(checkout.uses, checkoutPin);
  assert.equal(checkout.with['persist-credentials'], false);
  assert.equal(init.uses, codeqlPin);
  assert.equal(init.with['build-mode'], 'none');
  assert.equal(init.with.languages, '${{ matrix.language }}');
  assert.equal(analyze.uses, codeqlPin.replace('/init@', '/analyze@'));
  assert.match(source, /github\/codeql-action\/init@819595899d1cfe1cc8699600736abce75d59edb3 # v4\.39\.6/);
});

test('PR title workflow matches the shared conventional-title reusable workflow', () => {
  const source = fs.readFileSync(path.join(workflowsDir, 'pr-title.yml'), 'utf8');
  assert.equal(source, [
    'name: pr-title',
    'on:',
    '  pull_request:',
    '    types: [opened, edited, synchronize, reopened]',
    'permissions: {}',
    'jobs:',
    '  pr-title:',
    `    uses: ${prTitlePin} # v0.1.2`,
    '    permissions: { pull-requests: read }',
    '',
  ].join('\n'));
});

test('every workflow denies GITHUB_TOKEN by default and grants the least job scopes', () => {
  const writeJobs = {
    'ci.yml': {
      'deploy-pages': { contents: 'read', pages: 'write', 'id-token': 'write' },
      'deploy-cloudflare': { contents: 'read' },
    },
    'dsh.yml': {
      publish: { contents: 'write', 'id-token': 'write' },
    },
    'release.yml': {
      release: { contents: 'write' },
    },
    'contributors.yml': {
      update: { contents: 'write' },
    },
    'star-history.yml': {
      update: { contents: 'write' },
    },
    'codeql.yml': {
      analyze: { actions: 'read', contents: 'read', 'security-events': 'write' },
    },
    'pr-title.yml': {
      'pr-title': { 'pull-requests': 'read' },
    },
  };
  for (const file of workflowFiles().map(parseWorkflow)) {
    assert.deepEqual(file.parsed.permissions, {}, `${file.name} must set top-level permissions: {}`);
    for (const [name, job] of Object.entries(file.parsed.jobs)) {
      const expected = writeJobs[file.name]?.[name] ?? { contents: 'read' };
      assert.deepEqual(job.permissions, expected, `${file.name} job ${name}`);
      if (job.uses) {
        assert.equal(job['timeout-minutes'], undefined, `${file.name} reusable job ${name}`);
        continue;
      }
      assert.equal(typeof job['timeout-minutes'], 'number', `${file.name} job ${name} needs timeout-minutes`);
      assert.ok(job['timeout-minutes'] > 0, `${file.name} job ${name}`);
    }
  }
});

test('checkout credentials persist only for jobs that push data-branch commits', () => {
  for (const file of workflowFiles().map(parseWorkflow)) {
    const expectPersist = publisherWorkflows.has(file.name);
    for (const [name, job] of Object.entries(file.parsed.jobs)) {
      for (const step of checkoutSteps(job)) {
        assert.equal(
          step.with?.['persist-credentials'] ?? true,
          expectPersist,
          `${file.name} job ${name} checkout persist-credentials`,
        );
      }
    }
  }
});

test('scheduled publisher jobs skip forks', () => {
  for (const name of publisherWorkflows) {
    const workflow = parse(fs.readFileSync(path.join(workflowsDir, name), 'utf8'));
    assert.equal(workflow.jobs.update.if, "github.repository == 'tt-a1i/archify'", name);
  }
});

test('workflow run scripts do not interpolate untrusted GitHub event fields', () => {
  const failures = [];
  for (const file of workflowFiles().map(parseWorkflow)) {
    for (const [name, job] of Object.entries(file.parsed.jobs)) {
      for (const [index, step] of jobSteps(job).entries()) {
        const script = typeof step.run === 'string' ? step.run : '';
        if (untrustedRunContext.test(script)) {
          failures.push(`${file.name} job ${name} step ${index}`);
        }
      }
    }
  }
  assert.deepEqual(failures, []);
});
