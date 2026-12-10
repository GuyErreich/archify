import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createStoryBrowserSession,
  resolveStoryChrome,
  skipStoryChrome,
} from './helpers/interactive-story-browser.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wrapper = path.join(repoRoot, 'archify-explain', 'bin', 'archify-explain.mjs');
const fixture = path.join(repoRoot, 'test', 'fixtures', 'archify-explain', 'conceptual-walkthrough.json');
const chrome = resolveStoryChrome();

function compileConceptualWalkthrough(dir) {
  const out = path.join(dir, 'conceptual.html');
  const result = spawnSync(process.execPath, [
    wrapper, 'story', 'interactive', fixture, out, '--layout', 'stepper', '--json',
  ], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' },
  });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.doesNotMatch(result.stderr, /MISSING_EXPLANATION/);
  assert.equal(fs.existsSync(out), true);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.layout, 'stage');
  assert.match(fs.readFileSync(out, 'utf8'), /\bdata-story-layout="stage"/);
  return out;
}

test('archify-explain conceptual walkthrough steps, explains, and closes without errors', {
  skip: skipStoryChrome(chrome),
}, async (t) => {
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'archify-explain-browser-'));
  const file = compileConceptualWalkthrough(dir);
  const session = await createStoryBrowserSession(chrome);
  t.after(() => session.browser.close());
  const { run, clickDom, clickNode, load, key, wait } = session;

  await load(file, { width: 1440, height: 900 });
  const boot = await run('ArchifyStory.state()');
  // main Viewer does not know layout "stage" yet; it remaps unknown layouts to stepper.
  assert.equal(boot.layout, 'stepper');
  assert.equal(boot.step, 0);
  assert.ok(boot.stepCount >= 4);
  assert.equal(boot.panel, null);
  assert.ok(boot.highlighted.includes('setpoint'));

  for (let step = 1; step < boot.stepCount; step += 1) {
    assert.equal(await run('ArchifyStory.next()'), true);
    await wait(`ArchifyStory.state().step === ${step}`, `advance to step ${step}`);
    const current = await run('ArchifyStory.state()');
    assert.equal(current.step, step);
    assert.ok(current.highlighted.length > 0, `step ${step} should highlight a node`);
  }

  await run('ArchifyStory.goTo(0)');
  await wait('ArchifyStory.state().step === 0', 'return to first step');
  await clickNode('setpoint');
  await wait("ArchifyStory.state().panel === 'explanation' && ArchifyStory.state().selected === 'setpoint'",
    'highlighted node opens explanation-first');
  const note = await run(`document.querySelector('[data-story-note] p')?.textContent || ''`);
  assert.match(note, /sets the target|reference the later comparison/i);

  await clickDom('[data-story-action="details"]');
  await wait("ArchifyStory.state().panel === 'passport'", 'Details flips to passport');
  await key('Escape');
  await wait('ArchifyStory.state().panel === null', 'Esc closes the card');
  assert.deepEqual(await run('storyTestErrors'), []);
});
