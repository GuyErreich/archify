import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compileInteractiveFixtures } from './helpers/interactive-story.mjs';
import {
  createStoryBrowserSession,
  resolveStoryChrome,
  skipStoryChrome,
} from './helpers/interactive-story-browser.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

const chrome = resolveStoryChrome();

function nodeSelector(id) {
  return `.diagram-container > svg [data-node-id="${id}"]`;
}

test('interactive story stepper boots, steps, isolates keyboard, and keeps explanation-first cards', {
  skip: skipStoryChrome(chrome),
}, async (t) => {
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'archify-story-interactive-browser-'));
  const { files, documents } = compileInteractiveFixtures(dir, ['stage']);
  const file = files.stage;
  assert.equal(documents.stage.layout, 'stage');
  assert.match(fs.readFileSync(file, 'utf8'), /\bdata-story-layout="stage"/);
  const session = await createStoryBrowserSession(chrome);
  t.after(() => session.browser.close());
  const { run, click, clickDom, clickNode, load, key, wait, send } = session;

  async function state() {
    return run('ArchifyStory.state()');
  }

  async function chromeCopy() {
    return run(`({
      counter: document.querySelector('[data-story-counter]')?.textContent || '',
      title: document.querySelector('[data-story-caption-title]')?.textContent || '',
      hash: location.hash.replace(/^#/, ''),
    })`);
  }

  async function focusNode(id) {
    const focused = await run(`(() => {
      const node = document.querySelector(${JSON.stringify(nodeSelector(id))});
      if (!node) return null;
      if (!node.hasAttribute('tabindex')) node.setAttribute('tabindex', '0');
      node.focus({ preventScroll: true });
      return document.activeElement && document.activeElement.getAttribute('data-node-id');
    })()`);
    assert.equal(focused, id, `could not focus node ${id}`);
  }

  async function nodeStyle(id) {
    return run(`(() => {
      const node = document.querySelector(${JSON.stringify(nodeSelector(id))});
      if (!node) return null;
      const style = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      const hit = document.elementFromPoint(point.x, point.y);
      return {
        hidden: node.hasAttribute('data-step-focus-hidden'),
        opacity: style.opacity,
        pointerEvents: style.pointerEvents,
        width: rect.width,
        height: rect.height,
        hitNode: hit && (hit.closest('[data-node-id]') || hit).getAttribute?.('data-node-id') || hit?.id || hit?.tagName || null,
      };
    })()`);
  }

  await t.test('initial boot and stepping update ArchifyStory state and chrome', async () => {
    await load(file, { width: 1440, height: 900 });
    const boot = await state();
    assert.equal(boot.layout, 'stage');
    assert.equal(boot.step, 0);
    assert.equal(boot.stepCount, 5);
    assert.equal(boot.selected, null);
    assert.equal(boot.panel, null);
    assert.deepEqual(boot.highlighted, ['gateway']);
    assert.ok(boot.visible.includes('gateway'));
    const initial = await chromeCopy();
    assert.equal(initial.counter, '01 / 05');
    assert.equal(initial.title, 'Meet the gateway');
    assert.match(initial.hash, /step=0/);

    assert.equal(await run('ArchifyStory.next()'), true);
    await wait('ArchifyStory.state().step === 1', 'next() to step 1');
    assert.equal((await state()).step, 1);
    assert.equal((await chromeCopy()).counter, '02 / 05');
    assert.equal((await chromeCopy()).title, 'Client starts the call');

    assert.equal(await run('ArchifyStory.prev()'), true);
    await wait('ArchifyStory.state().step === 0', 'prev() to step 0');
    assert.equal((await chromeCopy()).counter, '01 / 05');

    assert.equal(await run('ArchifyStory.goTo(3)'), true);
    await wait('ArchifyStory.state().step === 3', 'goTo(3)');
    assert.equal((await chromeCopy()).counter, '04 / 05');
    assert.equal((await chromeCopy()).title, 'Cache on this step');

    await run('ArchifyStory.goTo(0)');
    await wait('ArchifyStory.state().step === 0', 'return to first step before chrome clicks');
    await clickDom('[data-story-action="next"]');
    await wait('ArchifyStory.state().step === 1', 'stepper next button');
    await clickDom('[data-story-action="prev"]');
    await wait('ArchifyStory.state().step === 0', 'stepper prev button');
    await clickDom('[data-story-step-index="4"]');
    await wait('ArchifyStory.state().step === 4', 'stepper segment 5');
    assert.equal((await chromeCopy()).counter, '05 / 05');
    assert.equal(await run('document.querySelector("[data-story-action=next]").disabled'), true, 'next is disabled on the last step');
    await run('ArchifyStory.goTo(0)');
    await wait('ArchifyStory.state().step === 0', 'return to first step');
  });

  await t.test('keyboard steps only from canvas, diagram root, or a node', async () => {
    await load(file, { width: 1440, height: 900 });
    await run(`(() => {
      const svg = document.querySelector('.diagram-container svg');
      svg.setAttribute('tabindex', '0');
      svg.focus({ preventScroll: true });
    })()`);
    await key('ArrowRight');
    await wait('ArchifyStory.state().step === 1', 'ArrowRight from diagram');
    await key('ArrowLeft');
    await wait('ArchifyStory.state().step === 0', 'ArrowLeft from diagram');
    await key('End');
    await wait('ArchifyStory.state().step === 4', 'End from diagram');
    await key('Home');
    await wait('ArchifyStory.state().step === 0', 'Home from diagram');
    await key('3');
    await wait('ArchifyStory.state().step === 2', 'digit 3 jump from diagram');

    await focusNode('gateway');
    await key('1');
    await wait('ArchifyStory.state().step === 0', 'digit 1 from a focused node');
    await key('Enter');
    await wait("ArchifyStory.state().panel === 'explanation'", 'Enter opens the focused node');

    await run(`document.querySelector('[data-story-action="details"]').focus()`);
    const panelStep = (await state()).step;
    await key('ArrowRight');
    assert.equal((await state()).step, panelStep, 'ArrowRight inside the info panel must not change steps');
    await key('4');
    assert.equal((await state()).step, panelStep, 'jump keys inside the info panel must not change steps');

    await run('document.querySelector("#btn-theme").focus()');
    await key('ArrowRight');
    assert.equal((await state()).step, panelStep, 'ArrowRight in the toolbar must not change steps');

    await run(`document.querySelector('[data-story-counter]').closest('[data-story-chrome]').querySelector('[data-story-action="next"]').focus()`);
    await key('Home');
    assert.equal((await state()).step, panelStep, 'Home in story chrome must not change steps');

    await key('Escape');
    await wait('ArchifyStory.state().panel === null', 'Esc closes the panel');
    const restored = await run('document.activeElement && document.activeElement.getAttribute("data-node-id")');
    assert.equal(restored, 'gateway', 'Esc restores keyboard focus to the trigger node');
  });

  await t.test('deep links open step and focus, then stay synced', async () => {
    await load(file, { width: 1440, height: 900, hash: 'step=2&focus=gateway' });
    const linked = await state();
    assert.equal(linked.step, 2);
    assert.equal(linked.selected, 'gateway');
    assert.equal(linked.panel, 'explanation');
    assert.match((await chromeCopy()).hash, /step=2/);
    assert.match((await chromeCopy()).hash, /focus=gateway/);

    await run('location.hash = "step=1&focus=client"');
    await wait("ArchifyStory.state().step === 1 && ArchifyStory.state().selected === 'client'", 'hashchange updates step and focus');
    assert.equal((await state()).panel, 'passport', 'client has neither explanation nor note');

    await run('ArchifyStory.goTo(3)');
    await wait('ArchifyStory.state().step === 3', 'goTo writes the hash');
    assert.match((await chromeCopy()).hash, /step=3/);
  });

  await t.test('step-hidden nodes stay unclickable, including while Passport is open', async () => {
    await load(file, { width: 1440, height: 900 });
    await run('ArchifyStory.goTo(1)');
    await wait('ArchifyStory.state().step === 1', 'step with a hidden db node');
    const hidden = await nodeStyle('db');
    assert.equal(hidden.hidden, true);
    assert.equal(hidden.opacity, '0');
    assert.equal(hidden.pointerEvents, 'none');
    const hiddenPoint = await run(`(() => {
      const r = document.querySelector(${JSON.stringify(nodeSelector('db'))}).getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...hiddenPoint, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...hiddenPoint, button: 'left', clickCount: 1 });
    assert.notEqual((await state()).selected, 'db');

    await clickNode('client');
    await wait("ArchifyStory.state().panel === 'passport'", 'client opens Passport');
    const hiddenWhileOpen = await nodeStyle('db');
    assert.equal(hiddenWhileOpen.hidden, true);
    assert.equal(hiddenWhileOpen.opacity, '0');
    assert.equal(hiddenWhileOpen.pointerEvents, 'none');
    assert.notEqual(hiddenWhileOpen.hitNode, 'db');
  });

  await t.test('clicking a visible dimmed out-of-step node shows the Not in this step badge', async () => {
    await load(file, { width: 1440, height: 900 });
    const dimmed = await nodeStyle('client');
    assert.equal(dimmed.hidden, false);
    assert.ok(Number(dimmed.opacity) > 0 && Number(dimmed.opacity) < 1, `expected dimmed opacity, got ${dimmed.opacity}`);
    assert.notEqual(dimmed.pointerEvents, 'none');
    await clickNode('client');
    await wait("ArchifyStory.state().selected === 'client'", 'dimmed client opens');
    const badge = await run(`document.querySelector('[data-story-not-in-step]')?.textContent || ''`);
    assert.equal(badge, 'Not in this step');
  });

  await t.test('stepping keeps a visible card and closes plus syncs chrome when the node hides', async () => {
    await load(file, { width: 1440, height: 900 });
    await click(nodeSelector('gateway'));
    await wait("ArchifyStory.state().panel === 'explanation'", 'gateway explanation');
    assert.match(await run(`document.querySelector('[data-story-note] p')?.textContent || ''`), /Intro note/);

    assert.equal(await run('ArchifyStory.next()'), true);
    await wait("ArchifyStory.state().step === 1 && ArchifyStory.state().selected === 'gateway'", 'keep gateway open on the next step');
    assert.equal((await state()).panel, 'explanation');
    assert.equal(await run(`document.querySelector('[data-story-note]') ? true : false`), false, 'intro note must not bleed into clientStep');

    await run('ArchifyStory.goTo(3)');
    await wait('ArchifyStory.state().step === 3', 'cache note step');
    await clickNode('cache');
    await wait("ArchifyStory.state().panel === 'explanation' && ArchifyStory.state().selected === 'cache'", 'cache explanation from storyNote');
    assert.match(await run(`document.querySelector('[data-story-note] p')?.textContent || ''`), /Cache note only on this step/);
    assert.equal(await run('ArchifyStory.next()'), true);
    await wait("ArchifyStory.state().step === 4 && ArchifyStory.state().panel === 'passport'", 'coerce explanation to passport when the new step has no note');

    await run('ArchifyStory.goTo(0)');
    await wait('ArchifyStory.state().step === 0', 'back to intro');
    await clickNode('db');
    await wait("ArchifyStory.state().selected === 'db'", 'dimmed db selected');
    const before = await chromeCopy();
    assert.equal(before.counter, '01 / 05');
    assert.equal(await run('ArchifyStory.next()'), true);
    await wait('ArchifyStory.state().step === 1 && ArchifyStory.state().panel === null', 'hidden node closes the panel');
    const after = await chromeCopy();
    assert.equal(after.counter, '02 / 05', 'stepper counter must sync immediately when goto closes the card');
    assert.equal(after.title, 'Client starts the call');
  });

  await t.test('explanation-first flow skips the empty face and Esc restores the step', async () => {
    await load(file, { width: 1440, height: 900 });
    await click(nodeSelector('gateway'));
    await wait("ArchifyStory.state().panel === 'explanation'", 'explained node opens explanation');
    await clickDom('[data-story-action="details"]');
    await wait("ArchifyStory.state().panel === 'passport'", 'Details flips to passport');
    const back = await run(`document.querySelector('[data-story-action="explanation"]')?.textContent || ''`);
    assert.equal(back, '← Explain');
    await clickDom('[data-story-action="explanation"]');
    await wait("ArchifyStory.state().panel === 'explanation'", '← Explain returns to explanation');

    await run('ArchifyStory.close()');
    await wait('ArchifyStory.state().panel === null', 'close before the empty-face case');
    await run('ArchifyStory.goTo(1)');
    await wait('ArchifyStory.state().step === 1', 'client step');
    await clickNode('client');
    await wait("ArchifyStory.state().panel === 'passport' && ArchifyStory.state().selected === 'client'", 'node with neither explanation nor note opens passport');
    assert.equal(await run(`document.querySelector('[data-story-face="explanation"]') ? true : false`), false);
    assert.equal(await run(`document.querySelector('[data-story-action="explanation"]') ? true : false`), false);

    await focusNode('client');
    await key('Enter');
    await wait("ArchifyStory.state().panel === 'passport'", 'Enter reopens passport');
    await key('Escape');
    await wait('ArchifyStory.state().panel === null', 'Esc closes passport');
    assert.equal(await run('document.activeElement && document.activeElement.getAttribute("data-node-id")'), 'client');
    const restored = await nodeStyle('db');
    assert.equal(restored.hidden, true);
    assert.equal(restored.opacity, '0');
    const visible = await nodeStyle('client');
    assert.equal(visible.hidden, false);
    assert.equal(Number(visible.opacity) > 0.5, true);
  });

  await t.test('Guided Views stay disabled while an interactive story is active', async () => {
    await load(file, { width: 1440, height: 900 });
    const guided = await run(`(() => {
      const panel = document.getElementById('guided-views');
      const style = panel ? getComputedStyle(panel) : null;
      return {
        present: Boolean(panel),
        hidden: panel ? panel.hidden : true,
        disabled: panel ? panel.hasAttribute('data-story-disabled') : true,
        display: style ? style.display : 'none',
        active: document.documentElement.getAttribute('data-story-active'),
      };
    })()`);
    assert.equal(guided.active, 'true');
    assert.equal(guided.hidden, true);
    assert.equal(guided.display, 'none');
    if (guided.present) assert.equal(guided.disabled, true);
  });

  await t.test('motion-enabled camera transitions and pulse overlay follow Live/Still', async () => {
    assert.equal(documents.stage.steps[1].camera.durationMs, 800);
    assert.deepEqual(documents.stage.steps[1].trace.edges, ['c_req']);

    await load(file, { width: 1440, height: 900, reducedMotion: false });
    const boot = await state();
    assert.equal(boot.layout, 'stage');
    await wait('ArchifyStory.state().cameraSettled === true', 'boot camera is settled');

    await run('Archify.motionGovernor.setMode("live", { persist: false })');
    await wait(`document.documentElement.getAttribute('data-motion') === 'live'`, 'Motion Live before the traced step');

    const stepped = await run(`(() => {
      const advanced = ArchifyStory.next();
      const current = ArchifyStory.state();
      return {
        advanced,
        step: current.step,
        cameraSettled: current.cameraSettled,
      };
    })()`);
    assert.equal(stepped.advanced, true);
    assert.equal(stepped.step, 1);
    assert.equal(stepped.cameraSettled, false, 'cameraSettled is false during a non-zero durationMs transition');
    await wait('ArchifyStory.state().cameraSettled === true', 'camera transition completes');
    assert.equal((await state()).cameraSettled, true);

    async function pulseOverlay() {
      return run(`(() => {
        const overlay = document.querySelector('.story-pulse-overlay');
        const motion = document.documentElement.getAttribute('data-motion');
        const label = document.getElementById('motion-label')?.textContent || '';
        if (!overlay) {
          return { present: false, visible: false, children: 0, motion, label };
        }
        const style = getComputedStyle(overlay);
        const visible = style.display !== 'none' && style.visibility !== 'hidden' && overlay.childElementCount > 0;
        return {
          present: true,
          visible,
          children: overlay.childElementCount,
          display: style.display,
          motion,
          label,
        };
      })()`);
    }

    await wait(`document.documentElement.getAttribute('data-motion') === 'live' && (() => {
      const overlay = document.querySelector('.story-pulse-overlay');
      if (!overlay) return false;
      const style = getComputedStyle(overlay);
      return style.display !== 'none' && style.visibility !== 'hidden' && overlay.childElementCount > 0;
    })()`, 'pulse overlay is active under Motion Live');
    const livePulse = await pulseOverlay();
    assert.equal(livePulse.motion, 'live');
    assert.equal(livePulse.label, 'Live');
    assert.equal(livePulse.visible, true, `expected a visible pulse overlay, got ${JSON.stringify(livePulse)}`);
    assert.ok(livePulse.children > 0);

    await clickDom('#btn-motion');
    await wait(`document.documentElement.getAttribute('data-motion') === 'still'`, 'Motion Still hides pulses');
    const stillPulse = await pulseOverlay();
    assert.equal(stillPulse.motion, 'still');
    assert.equal(stillPulse.label, 'Still');
    assert.equal(stillPulse.visible, false, `Motion Still must hide or pause the pulse overlay, got ${JSON.stringify(stillPulse)}`);

    await clickDom('#btn-motion');
    await wait(`document.documentElement.getAttribute('data-motion') === 'live' && (() => {
      const overlay = document.querySelector('.story-pulse-overlay');
      if (!overlay) return false;
      const style = getComputedStyle(overlay);
      return style.display !== 'none' && style.visibility !== 'hidden' && overlay.childElementCount > 0;
    })()`, 'Motion Live restores the pulse overlay');
    const restored = await pulseOverlay();
    assert.equal(restored.motion, 'live');
    assert.equal(restored.label, 'Live');
    assert.equal(restored.visible, true, `toggling back to Live must restore the pulse overlay, got ${JSON.stringify(restored)}`);
  });
});
