import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { STORY_LAYOUTS, STORY_VIEWPORTS, compileInteractiveFixtures } from './helpers/interactive-story.mjs';
import {
  createStoryBrowserSession,
  resolveStoryChrome,
  skipStoryChrome,
} from './helpers/interactive-story-browser.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

const chrome = resolveStoryChrome();
const cases = STORY_LAYOUTS.flatMap((layout) => STORY_VIEWPORTS.map((viewport) => ({ layout, ...viewport })));

test('interactive story layouts keep chrome in-viewport across stepper, popover, and rail', {
  skip: skipStoryChrome(chrome),
}, async (t) => {
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'archify-story-layout-browser-'));
  const { files } = compileInteractiveFixtures(dir, STORY_LAYOUTS);
  const session = await createStoryBrowserSession(chrome);
  t.after(() => session.browser.close());
  const { run, clickDom, openNode, load, key, wait } = session;

  for (const row of cases) {
    await t.test(`${row.layout} at ${row.width}×${row.height}`, async () => {
      await load(files[row.layout], { width: row.width, height: row.height });
      const boot = await run('ArchifyStory.state()');
      assert.equal(boot.layout, row.layout);
      assert.equal(boot.panel, null);

      await openNode('gateway');
      await wait("ArchifyStory.state().panel === 'explanation'", `${row.layout} explanation opens`);
      await clickDom('[data-story-action="details"]');
      await wait("ArchifyStory.state().panel === 'passport'", `${row.layout} Details opens passport`);
      await run('ArchifyStory.next()');
      await wait("ArchifyStory.state().step === 1 && ArchifyStory.state().selected === 'gateway'", `${row.layout} keep-open on next`);
      await key('Escape');
      await wait('ArchifyStory.state().panel === null', `${row.layout} Esc closes the panel`);
      const focusAfterEsc = await run(`(() => {
        const active = document.activeElement;
        return {
          node: active && active.getAttribute('data-node-id'),
          inPanel: Boolean(active && active.closest && active.closest('[data-story-info-card], [data-story-drawer], [data-story-popover], [data-story-sheet]')),
        };
      })()`);
      assert.equal(focusAfterEsc.inPanel, false, `${row.layout} Esc must leave the closed panel`);
      if (focusAfterEsc.node !== 'gateway') {
        const canvas = await run(`Boolean(document.activeElement && (document.activeElement.closest('.diagram-container') || document.activeElement === document.body || document.activeElement === document.documentElement))`);
        assert.equal(canvas, true, `${row.layout} focus returns to the trigger node or the canvas`);
      }

      await openNode('gateway');
      await wait("ArchifyStory.state().selected === 'gateway'", `${row.layout} re-open for geometry`);

      const geometry = await run(`(() => {
        const viewport = { width: window.innerWidth, height: window.innerHeight };
        const box = (el) => {
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
        };
        const visibleBox = (el) => {
          if (!el || el.hidden) return null;
          const style = getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') return null;
          const r = box(el);
          return r && r.width > 1 && r.height > 1 ? r : null;
        };
        const node = document.querySelector('.diagram-container > svg [data-node-id="gateway"]');
        const stepper = document.querySelector('[data-story-stepper]');
        const drawer = document.querySelector('[data-story-drawer]');
        const railList = document.querySelector('.story-rail-list');
        const rail = document.querySelector('[data-story-rail]');
        const sheet = document.querySelector('[data-story-sheet]');
        const controlSelectors = ${JSON.stringify(row.width === 1440 ? ['.toolbar', '.diagram-nav'] : ['.toolbar'])};
        const controls = controlSelectors
          .flatMap((selector) => [...document.querySelectorAll(selector)])
          .map(visibleBox)
          .filter(Boolean);
        const chromeRects = [
          visibleBox(document.querySelector('[data-story-info-card]')),
          visibleBox(drawer),
          visibleBox(document.querySelector('[data-story-popover]')),
          visibleBox(rail),
          visibleBox(stepper),
          visibleBox(document.querySelector('[data-story-dock]')),
        ].filter(Boolean);
        return {
          viewport,
          layout: document.documentElement.getAttribute('data-story-layout'),
          node: box(node),
          stepper: visibleBox(stepper),
          drawer: drawer ? { ...box(drawer), hidden: drawer.hidden, parent: drawer.parentElement === document.body ? 'body' : drawer.parentElement?.className || '' } : null,
          sheet: sheet ? { ...box(sheet), parentIsBody: sheet.parentElement === document.body, tag: sheet.tagName, hidden: sheet.hidden } : null,
          railMode: rail && rail.getAttribute('data-story-rail-mode'),
          railListHidden: railList ? railList.hidden || railList.hasAttribute('hidden') : null,
          collisions: chromeRects.flatMap((panel, i) => controls.filter((control) => (
            panel.left < control.right && panel.right > control.left && panel.top < control.bottom && panel.bottom > control.top
          )).map((control) => ({ panel: i, control }))),
        };
      })()`);

      assert.equal(geometry.layout, row.layout);
      assert.ok(geometry.node && geometry.node.width > 0 && geometry.node.height > 0, `${row.layout} selected node must keep a non-zero rect`);

      if (row.layout === 'stepper' && row.width === 1440 && row.height === 900) {
        assert.ok(geometry.stepper, 'stepper bar is present');
        assert.ok(geometry.stepper.top >= 0 && geometry.stepper.bottom <= 900, `stepper bar must sit inside the 900px fold, got ${JSON.stringify(geometry.stepper)}`);
        assert.ok(geometry.drawer && !geometry.drawer.hidden, 'open drawer is visible');
        assert.ok(geometry.drawer.top >= 0 && geometry.drawer.bottom <= 900, `drawer must stay on-screen, got ${JSON.stringify(geometry.drawer)}`);
        assert.ok(geometry.drawer.bottom <= geometry.stepper.top + 1, `drawer must sit above the stepper bar, drawer=${JSON.stringify(geometry.drawer)} stepper=${JSON.stringify(geometry.stepper)}`);
      }

      if (row.layout === 'rail' && (row.name === 'desktop' || row.name === 'phone')) {
        assert.equal(geometry.railMode, 'drill');
        assert.equal(geometry.railListHidden, true);
        await clickDom('[data-story-action="all-steps"]');
        await wait('ArchifyStory.state().panel === null', `${row.layout} All steps restores the list`);
        const restored = await run(`({
          mode: document.querySelector('[data-story-rail]')?.getAttribute('data-story-rail-mode'),
          hidden: document.querySelector('.story-rail-list')?.hidden,
        })`);
        assert.equal(restored.mode, 'list');
        assert.equal(restored.hidden, false);
        await openNode('gateway');
        await wait("ArchifyStory.state().selected === 'gateway'", 're-drill after All steps');
        await key('Escape');
        await wait('ArchifyStory.state().panel === null', 'Esc restores the rail list');
        const afterEsc = await run(`document.querySelector('[data-story-rail]')?.getAttribute('data-story-rail-mode')`);
        assert.equal(afterEsc, 'list');
      }

      if (row.width === 320 && row.height === 640) {
        await openNode('gateway');
        await wait("ArchifyStory.state().selected === 'gateway'", 'phone sheet requires an open card');
        const sheet = await run(`(() => {
          const sheet = document.querySelector('[data-story-sheet]');
          if (!sheet) return null;
          const r = sheet.getBoundingClientRect();
          return {
            parentIsBody: sheet.parentElement === document.body,
            left: r.left,
            right: r.right,
            top: r.top,
            bottom: r.bottom,
            width: r.width,
            height: r.height,
          };
        })()`);
        assert.ok(sheet, `${row.layout} phone sheet mounts`);
        assert.equal(sheet.parentIsBody, true, `${row.layout} phone sheet mounts on document.body`);
        assert.ok(sheet.left >= -1 && sheet.top >= -1, `${row.layout} sheet stays in-viewport: ${JSON.stringify(sheet)}`);
        assert.ok(sheet.right <= 320 + 1 && sheet.bottom <= 640 + 1, `${row.layout} sheet stays in-viewport: ${JSON.stringify(sheet)}`);
        assert.ok(sheet.width > 0 && sheet.height > 0);
      }

      assert.equal(geometry.collisions.length, 0, `${row.layout} chrome collided with toolbar/legend/camera controls: ${JSON.stringify(geometry.collisions)}`);
    });
  }
});
