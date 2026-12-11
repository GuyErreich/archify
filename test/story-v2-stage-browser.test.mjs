import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  browserArchitectureDiagram,
  compileV2StageWalkthrough,
  renderArchitectureHtml,
  V2_STAGE_STEPS,
} from './helpers/interactive-story.mjs';
import {
  createStoryBrowserSession,
  resolveStoryChrome,
  skipStoryChrome,
} from './helpers/interactive-story-browser.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const chrome = resolveStoryChrome();
const VIEWPORTS = [
  { name: 'desktop-wide', width: 1920, height: 1080 },
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'phone', width: 390, height: 844 },
];

function gitHeadRevision(cwd) {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const revision = result.stdout.trim();
  assert.match(revision, /^[a-f0-9]{40}$/i);
  return revision;
}

const GEOMETRY_SCRIPT = `(() => {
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
  const overlapArea = (a, b) => {
    if (!a || !b) return 0;
    const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    return x * y;
  };
  const state = ArchifyStory.state();
  const card = visibleBox(document.querySelector('[data-story-card]'));
  const panel = visibleBox(document.querySelector('[data-story-panel]'));
  const callout = visibleBox(document.querySelector('[data-story-callout]'));
  const bar = visibleBox(document.querySelector('[data-story-stepper]'));
  const header = visibleBox(document.querySelector('.toolbar'));
  const title = document.querySelector('[data-story-caption-title]');
  const body = document.querySelector('[data-story-card-body]');
  const diffBody = document.querySelector('.story-diff-code-body');
  const counter = document.querySelector('[data-story-counter]');
  const prev = document.querySelector('[data-story-action="prev"]');
  const next = document.querySelector('[data-story-action="next"]');
  const activePill = document.querySelector('[data-story-active-step] .story-step-segment-n');
  const nodes = (state.highlighted || []).map((id) => {
    const el = document.querySelector('.diagram-container > svg [data-node-id="' + id + '"]');
    const shape = el && (el.querySelector('[data-animate="node"], rect, ellipse, circle') || el);
    return { id, box: visibleBox(shape) };
  });
  const collisions = [];
  const named = [
    ['card', card],
    ['panel', panel],
    ['callout', callout],
    ['bar', bar],
    ['header', header],
  ];
  for (const [leftName, left] of named) {
    for (const [rightName, right] of named) {
      if (leftName >= rightName) continue;
      const area = overlapArea(left, right);
      if (area >= 1) collisions.push({ pair: leftName + '/' + rightName, area });
    }
  }
  for (const node of nodes) {
    for (const [name, chromeBox] of [['card', card], ['panel', panel], ['callout', callout], ['bar', bar], ['header', header]]) {
      if (name === 'callout' && window.innerWidth < 720) continue;
      const area = overlapArea(node.box, chromeBox);
      if (area < 1) continue;
      if (window.innerWidth < 720 && node.box && chromeBox && (name === 'card' || name === 'panel' || name === 'callout')) {
        const overlapH = Math.max(0, Math.min(node.box.bottom, chromeBox.bottom) - Math.max(node.box.top, chromeBox.top));
        if (node.box.top < chromeBox.top && overlapH < node.box.height / 2) continue;
      }
      collisions.push({ pair: 'node:' + node.id + '/' + name, area, node: node.box, chrome: chromeBox });
    }
  }
  const titleStyle = title ? getComputedStyle(title) : null;
  const bodyStyle = body ? getComputedStyle(body) : null;
  const diffStyle = diffBody ? getComputedStyle(diffBody) : null;
  const calloutEl = document.querySelector('[data-story-callout]');
  const calloutStyle = calloutEl && !calloutEl.hidden ? getComputedStyle(calloutEl) : null;
  const inViewport = (el) => {
    const r = visibleBox(el);
    if (!r) return false;
    return r.left >= -1 && r.top >= -1 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1;
  };
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    sheetMode: document.documentElement.hasAttribute('data-story-sheet-mode'),
    step: state.step,
    stepId: state.stepId,
    highlighted: state.highlighted,
    camera: state.camera,
    cameraSettled: state.cameraSettled,
    overlays: state.overlays,
    collisions,
    titleSize: titleStyle ? parseFloat(titleStyle.fontSize) : null,
    bodySize: bodyStyle ? parseFloat(bodyStyle.fontSize) : null,
    panelType: panel ? document.querySelector('[data-story-panel]').getAttribute('data-story-panel-type') : null,
    panelHidden: document.querySelector('[data-story-panel]')?.hidden ?? true,
    calloutHidden: document.querySelector('[data-story-callout]')?.hidden ?? true,
    calloutPointerEvents: calloutStyle ? calloutStyle.pointerEvents : null,
    calloutText: {
      heading: document.querySelector('.story-callout-heading')?.textContent || '',
      summary: document.querySelector('.story-callout-summary')?.textContent || '',
      route: document.querySelector('.story-callout-route')?.textContent || '',
      chips: [...document.querySelectorAll('.story-callout-chips span')].map((el) => el.textContent),
    },
    diffOverflowX: diffStyle ? diffStyle.overflowX : null,
    diffScrolls: diffBody ? diffBody.scrollWidth > diffBody.clientWidth + 1 : false,
    counterWhiteSpace: counter ? getComputedStyle(counter).whiteSpace : null,
    counterText: counter?.textContent || '',
    prevInViewport: inViewport(prev),
    nextInViewport: inViewport(next),
    prevText: prev?.textContent || '',
    nextText: next?.textContent || '',
    activePill: activePill?.textContent || '',
    pulsePresent: Boolean(document.querySelector('.story-pulse-overlay')),
    nodeCount: nodes.filter((node) => node.box).length,
  };
})()`;

test('v2 stage visual contract covers typography, geometry, camera, and overlays', {
  skip: skipStoryChrome(chrome),
}, async (t) => {
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'archify-story-v2-stage-browser-'));
  const compiled = compileV2StageWalkthrough(dir, {
    revision: gitHeadRevision(repoRoot),
    repoRoot,
  });
  assert.equal(compiled.document.layout, 'stage');
  assert.equal(compiled.warnings.filter((warning) => warning.code === 'MISSING_EXPLANATION').length, 0);
  for (const [name, meta] of Object.entries(V2_STAGE_STEPS)) {
    assert.equal(compiled.document.steps[meta.index].id, meta.id, name);
  }
  const file = compiled.file;
  const session = await createStoryBrowserSession(chrome);
  t.after(() => session.browser.close());
  const { run, clickDom, load, key, wait } = session;

  async function settle(description) {
    await wait('ArchifyStory.state().cameraSettled === true', description);
  }

  async function goTo(index, description) {
    const current = await run('ArchifyStory.state().step');
    if (current !== index) {
      const moved = await run(`ArchifyStory.goTo(${index})`);
      assert.equal(moved, true, description);
      await wait(`ArchifyStory.state().step === ${index}`, description);
    }
    await settle(`${description} camera`);
  }

  async function geometry() {
    return run(GEOMETRY_SCRIPT);
  }

  await t.test('typography floor at 1920×1080 and 1440×900', async () => {
    await load(file, { width: 1920, height: 1080 });
    await settle('boot 1920');
    const wide = await geometry();
    assert.equal(wide.titleSize, 28);
    assert.equal(wide.bodySize, 20);
    assert.deepEqual(await run('storyTestErrors'), []);

    await load(file, { width: 1440, height: 900 });
    await settle('boot 1440');
    const desktop = await geometry();
    assert.ok(desktop.titleSize >= 22, `title font-size ${desktop.titleSize}`);
    assert.ok(desktop.bodySize >= 17, `body font-size ${desktop.bodySize}`);
    assert.deepEqual(await run('storyTestErrors'), []);
  });

  for (const viewport of VIEWPORTS) {
    await t.test(`zero-overlap and safe-zone geometry at ${viewport.width}×${viewport.height}`, async () => {
      await load(file, { width: viewport.width, height: viewport.height });
      await settle(`boot ${viewport.name}`);
      const phone = viewport.width < 720;

      for (const meta of Object.values(V2_STAGE_STEPS)) {
        await goTo(meta.index, `${viewport.name} step ${meta.id}`);
        const shot = await geometry();
        assert.equal(shot.step, meta.index, meta.id);
        assert.equal(shot.collisions.length, 0, `${viewport.name} ${meta.id} overlap ${JSON.stringify(shot.collisions)}`);
        assert.equal(shot.counterWhiteSpace, 'nowrap');
        assert.match(shot.counterText, /^\d{2} \/ \d{2}$/);
        assert.equal(shot.activePill, String(meta.index + 1).padStart(2, '0'));
        if (phone) {
          assert.equal(shot.prevInViewport, true, `${viewport.name} Prev stays in-viewport`);
          assert.equal(shot.nextInViewport, true, `${viewport.name} Next stays in-viewport`);
          assert.equal(shot.prevText, '← Prev');
          assert.equal(shot.nextText, 'Next →');
        }
        if (meta.id === V2_STAGE_STEPS.codeDiff.id) {
          assert.equal(shot.panelType, 'code-diff');
          assert.equal(shot.diffOverflowX, 'auto');
          assert.equal(shot.diffScrolls, true, 'code-diff long line must scroll instead of clipping');
        }
        if (meta.id === V2_STAGE_STEPS.precedence.id) {
          assert.equal(shot.panelType, 'precedence');
        }
        if (meta.id === V2_STAGE_STEPS.data.id) {
          assert.equal(shot.panelType, 'data');
        }
        if (meta.id === V2_STAGE_STEPS.callout.id) {
          assert.equal(shot.calloutHidden, false);
          assert.equal(shot.calloutText.heading, 'Embed contract');
          assert.match(shot.calloutText.summary, /StoryDocument/);
          assert.equal(shot.calloutText.route, 'embeds story payload');
          assert.deepEqual(shot.calloutText.chips, ['stage', 'json']);
          if (phone) {
            assert.equal(shot.sheetMode, true);
          } else {
            assert.equal(shot.calloutPointerEvents, 'none');
          }
        }
        if (meta.id === V2_STAGE_STEPS.overview.id) {
          assert.equal(shot.panelHidden, true);
          assert.equal(shot.calloutHidden, true);
          assert.equal(shot.nodeCount, 5);
        }
      }
      assert.deepEqual(await run('storyTestErrors'), []);
    });
  }

  await t.test('camera, overview, overlays, and pulses follow Live/Still without errors', async () => {
    await load(file, { width: 1440, height: 900, reducedMotion: false });
    await settle('boot live camera');
    await run('Archify.motionGovernor.setMode("live", { persist: false })');
    await wait(`document.documentElement.getAttribute('data-motion') === 'live'`, 'Motion Live');

    const bootCam = await run('ArchifyStory.state().camera');
    const stepped = await run(`(() => {
      const advanced = ArchifyStory.next();
      const current = ArchifyStory.state();
      return { advanced, step: current.step, cameraSettled: current.cameraSettled };
    })()`);
    assert.equal(stepped.advanced, true);
    assert.equal(stepped.step, V2_STAGE_STEPS.codeDiff.index);
    assert.equal(stepped.cameraSettled, false);
    await settle('focus camera after Next');
    const focusCam = await run('ArchifyStory.state().camera');
    assert.notEqual(focusCam.scale, bootCam.scale);

    await clickDom('[data-story-action="prev"]');
    await wait(`ArchifyStory.state().step === ${V2_STAGE_STEPS.auto.index}`, 'Prev button');
    await settle('camera after Prev');

    await clickDom(`[data-story-step-index="${V2_STAGE_STEPS.overview.index}"]`);
    await wait(`ArchifyStory.state().step === ${V2_STAGE_STEPS.overview.index}`, 'overview pill');
    await settle('overview camera');
    const overview = await geometry();
    assert.equal(overview.overlays.panel, null);
    assert.equal(overview.overlays.floatingCallout, null);
    assert.equal(overview.nodeCount, 5);
    assert.ok(overview.camera.scale < focusCam.scale, `overview scale ${overview.camera.scale} should fit more than focus ${focusCam.scale}`);

    await run(`(() => {
      const svg = document.querySelector('.diagram-container svg');
      svg.setAttribute('tabindex', '0');
      svg.focus({ preventScroll: true });
    })()`);
    await key('Home');
    await wait(`ArchifyStory.state().step === 0`, 'Home from diagram');
    await settle('camera after Home');
    await key('ArrowRight');
    await wait(`ArchifyStory.state().step === 1`, 'ArrowRight from diagram');
    await settle('camera after ArrowRight');

    async function overlayShot() {
      return run(`(() => {
        const panel = document.querySelector('[data-story-panel]');
        const callout = document.querySelector('[data-story-callout]');
        const overlay = document.querySelector('.story-pulse-overlay');
        const motion = document.documentElement.getAttribute('data-motion');
        const label = document.getElementById('motion-label')?.textContent || '';
        const style = overlay ? getComputedStyle(overlay) : null;
        const visible = Boolean(overlay && style.display !== 'none' && style.visibility !== 'hidden' && overlay.childElementCount > 0);
        return {
          panelType: panel && !panel.hidden ? panel.getAttribute('data-story-panel-type') : null,
          callout: Boolean(callout && !callout.hidden),
          pulse: { present: Boolean(overlay), visible, children: overlay ? overlay.childElementCount : 0, motion, label },
        };
      })()`);
    }

    const overlayCases = [
      { index: V2_STAGE_STEPS.codeDiff.index, panel: 'code-diff', callout: false, pulse: true },
      { index: V2_STAGE_STEPS.precedence.index, panel: 'precedence', callout: false, pulse: true },
      { index: V2_STAGE_STEPS.data.index, panel: 'data', callout: false, pulse: true },
      { index: V2_STAGE_STEPS.callout.index, panel: null, callout: true, pulse: true },
      { index: V2_STAGE_STEPS.overview.index, panel: null, callout: false, pulse: false },
    ];
    let previous = null;
    for (const row of overlayCases) {
      await goTo(row.index, `overlay step ${row.index}`);
      if (row.pulse) {
        await wait(`document.documentElement.getAttribute('data-motion') === 'live' && (() => {
          const overlay = document.querySelector('.story-pulse-overlay');
          if (!overlay) return false;
          const style = getComputedStyle(overlay);
          return style.display !== 'none' && overlay.childElementCount > 0;
        })()`, `pulse mounts on step ${row.index}`);
      } else {
        await wait(`!document.querySelector('.story-pulse-overlay')`, `pulse unmounts on step ${row.index}`);
      }
      const shot = await overlayShot();
      assert.equal(shot.panelType, row.panel, `panel on step ${row.index}`);
      assert.equal(shot.callout, row.callout, `callout on step ${row.index}`);
      assert.equal(shot.pulse.visible, row.pulse, `pulse visibility on step ${row.index}: ${JSON.stringify(shot.pulse)}`);
      if (previous && previous.panel && previous.panel !== row.panel) {
        assert.notEqual(shot.panelType, previous.panel, `previous panel ${previous.panel} must unmount`);
      }
      if (previous && previous.callout && !row.callout) {
        assert.equal(shot.callout, false, 'previous callout must unmount');
      }
      previous = row;
    }

    await goTo(V2_STAGE_STEPS.callout.index, 'return to pulsed callout');
    await wait(`Boolean(document.querySelector('.story-pulse-overlay'))`, 'pulse present before Still');
    await clickDom('#btn-motion');
    await wait(`document.documentElement.getAttribute('data-motion') === 'still'`, 'Motion Still');
    const still = await overlayShot();
    assert.equal(still.pulse.motion, 'still');
    assert.equal(still.pulse.label, 'Still');
    assert.equal(still.pulse.visible, false);
    await clickDom('#btn-motion');
    await wait(`document.documentElement.getAttribute('data-motion') === 'live' && (() => {
      const overlay = document.querySelector('.story-pulse-overlay');
      if (!overlay) return false;
      const style = getComputedStyle(overlay);
      return style.display !== 'none' && overlay.childElementCount > 0;
    })()`, 'Motion Live restores pulses');
    const live = await overlayShot();
    assert.equal(live.pulse.motion, 'live');
    assert.equal(live.pulse.label, 'Live');
    assert.equal(live.pulse.visible, true);
    assert.deepEqual(await run('storyTestErrors'), []);
  });
});

const STAGE_CLIP_VIEWPORTS = [
  { name: 'desktop-wide', width: 1920, height: 1080 },
  { name: 'laptop', width: 1440, height: 900 },
  { name: 'laptop-narrow', width: 1280, height: 800 },
];

// Zoomed/overscan stage steps. `routeStory` parks its card bottom-left with a
// bottom-left panel so camera bias/overscan is in play.
const STAGE_OVERSCAN_STEPS = [
  { name: 'fit-zoom-auto', ...V2_STAGE_STEPS.auto },
  { name: 'zoomed-code-diff-panel', ...V2_STAGE_STEPS.codeDiff, panelType: 'code-diff' },
  { name: 'bottom-left-panel-overscan', ...V2_STAGE_STEPS.precedence, panelType: 'precedence' },
  { name: 'zoomed-data-panel', ...V2_STAGE_STEPS.data, panelType: 'data' },
  { name: 'zoomed-callout', ...V2_STAGE_STEPS.callout },
];

const STAGE_CLIP_SCRIPT = `(() => {
  const diagram = document.querySelector('.diagram-container');
  const svg = document.querySelector('.diagram-container > svg');
  const panel = document.querySelector('[data-story-panel]');
  const diagramRect = diagram.getBoundingClientRect();
  const state = ArchifyStory.state();
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    layout: document.documentElement.getAttribute('data-story-layout'),
    stepAttr: svg.getAttribute('data-story-step'),
    diagram: {
      left: diagramRect.left,
      width: diagramRect.width,
      right: diagramRect.right,
      top: diagramRect.top,
      height: diagramRect.height,
    },
    clipPath: svg.style.clipPath,
    computedClipPath: getComputedStyle(svg).clipPath,
    containerMaxWidth: getComputedStyle(document.querySelector('.container')).maxWidth,
    camera: state.camera,
    cameraSettled: state.cameraSettled,
    step: state.step,
    panelType: panel && !panel.hidden ? panel.getAttribute('data-story-panel-type') : null,
  };
})()`;

test('v2 stage is full-bleed with no SVG clip-path, and Adaptive Reader zoom clip stays on non-stage diagrams', {
  skip: skipStoryChrome(chrome),
}, async (t) => {
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'archify-story-v2-stage-clip-browser-'));
  const compiled = compileV2StageWalkthrough(dir, {
    revision: gitHeadRevision(repoRoot),
    repoRoot,
  });
  const native = renderArchitectureHtml(dir, browserArchitectureDiagram(), { repoRoot });
  const session = await createStoryBrowserSession(chrome);
  t.after(() => session.browser.close());
  const { run, load, wait, send } = session;

  async function settle(description) {
    await wait('ArchifyStory.state().cameraSettled === true', description);
  }

  async function goTo(index, description) {
    const current = await run('ArchifyStory.state().step');
    if (current !== index) {
      const moved = await run(`ArchifyStory.goTo(${index})`);
      assert.equal(moved, true, description);
      await wait(`ArchifyStory.state().step === ${index}`, description);
    }
    await settle(`${description} camera`);
  }

  async function loadPlain(file, { width = 1440, height = 900, theme = 'dark', reducedMotion = true } = {}) {
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' },
      { name: 'prefers-color-scheme', value: theme },
    ] });
    const loaded = session.browser.cdp.waitFor('Page.loadEventFired', session.session);
    const url = pathToFileURL(file).href + `?theme=${theme}&t=${Date.now()}`;
    const navigated = await send('Page.navigate', { url });
    assert.equal(navigated.errorText, undefined, navigated.errorText);
    await loaded;
    await run('document.fonts.ready');
    await run(`storyWait(() => Boolean(window.Archify && Archify.view && document.querySelector('.diagram-container > svg')), 'plain diagram boot')`);
    await run(`(async () => {
      if (Archify.viewerChromeLayout && typeof Archify.viewerChromeLayout.whenStable === 'function') {
        await Archify.viewerChromeLayout.whenStable();
      }
      if (Archify.readerLayout && typeof Archify.readerLayout.whenStable === 'function') {
        await Archify.readerLayout.whenStable();
      }
    })()`);
    await wait('Archify.view.settled()', 'plain diagram camera');
    assert.deepEqual(await run('storyTestErrors'), []);
  }

  for (const viewport of STAGE_CLIP_VIEWPORTS) {
    await t.test(`stage fills the window with no inner SVG clip at ${viewport.width}×${viewport.height}`, async () => {
      await load(compiled.file, { width: viewport.width, height: viewport.height });
      await settle(`boot ${viewport.name} clip`);
      let zoomedPastOne = false;
      for (const meta of STAGE_OVERSCAN_STEPS) {
        await goTo(meta.index, `${viewport.name} ${meta.name}`);
        const shot = await run(STAGE_CLIP_SCRIPT);
        assert.equal(shot.layout, 'stage', meta.name);
        assert.equal(shot.step, meta.index, meta.name);
        assert.equal(shot.stepAttr, meta.id, meta.name);
        assert.equal(shot.cameraSettled, true, `${meta.name} cameraSettled`);
        assert.equal(Math.round(shot.diagram.left), 0, `${viewport.name} ${meta.name} diagram left ${shot.diagram.left}`);
        assert.equal(
          Math.round(shot.diagram.width),
          shot.viewport.width,
          `${viewport.name} ${meta.name} diagram width ${shot.diagram.width} vs viewport ${shot.viewport.width}`,
        );
        assert.equal(shot.clipPath, '', `${viewport.name} ${meta.name} svg.style.clipPath ${JSON.stringify(shot.clipPath)}`);
        assert.equal(shot.computedClipPath, 'none', `${viewport.name} ${meta.name} computed clip-path ${JSON.stringify(shot.computedClipPath)}`);
        assert.equal(shot.containerMaxWidth, 'none', `${viewport.name} ${meta.name} container max-width`);
        if (meta.panelType) {
          assert.equal(shot.panelType, meta.panelType, `${meta.name} panel`);
        }
        if (shot.camera && shot.camera.scale > 1.001) zoomedPastOne = true;
      }
      assert.equal(zoomedPastOne, true, `${viewport.name} must include an overscan step with camera.scale > 1 so clip-path skip is exercised`);
      assert.deepEqual(await run('storyTestErrors'), []);
    });
  }

  await t.test('non-stage Adaptive Reader still applies zoom clip-path: inset(...)', async () => {
    await loadPlain(native, { width: 1440, height: 900 });
    const before = await run(`(() => {
      const svg = document.querySelector('.diagram-container > svg');
      return {
        layout: document.documentElement.getAttribute('data-story-layout'),
        scale: Archify.view.state().scale,
        clipPath: svg.style.clipPath,
        computedClipPath: getComputedStyle(svg).clipPath,
      };
    })()`);
    assert.equal(before.layout, null);
    assert.equal(before.scale, 1);
    assert.equal(before.clipPath, '');
    assert.equal(before.computedClipPath, 'none');

    await run('Archify.view.zoomIn()');
    await wait(`Archify.view.settled() && Archify.view.state().scale > 1.001 && /^inset\\(/.test(document.querySelector('.diagram-container > svg').style.clipPath)`, 'Adaptive Reader zoom clip');
    const after = await run(`(() => {
      const svg = document.querySelector('.diagram-container > svg');
      return {
        scale: Archify.view.state().scale,
        clipPath: svg.style.clipPath,
        computedClipPath: getComputedStyle(svg).clipPath,
      };
    })()`);
    assert.ok(after.scale > 1, `zoomed scale ${after.scale}`);
    assert.match(after.clipPath, /^inset\(/);
    assert.match(after.computedClipPath, /^inset\(/);
    assert.notEqual(after.computedClipPath, 'none');
    assert.deepEqual(await run('storyTestErrors'), []);
  });
});

const CORNER_AWARE_VIEWPORTS = STAGE_CLIP_VIEWPORTS;

// Dual-overlay steps: top-right explanation card + bottom-left typed panel.
// Authored zoom stays readable; auto-fit `routeStory` uses the 2D L-region instead
// of the old 1D corridor that crushed wide focus to ZOOM_MIN 0.60.
const CORNER_AWARE_STEPS = [
  { name: 'code-diff-panel', ...V2_STAGE_STEPS.codeDiff, panelType: 'code-diff' },
  { name: 'route-story-auto-fit', ...V2_STAGE_STEPS.precedence, panelType: 'precedence' },
  { name: 'compile-document-data-panel', ...V2_STAGE_STEPS.data, panelType: 'data' },
];

const CORNER_AWARE_SCRIPT = `(() => {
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
  const overlapArea = (a, b) => {
    if (!a || !b) return 0;
    const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    return x * y;
  };
  const union = (boxes) => {
    const valid = boxes.filter(Boolean);
    if (!valid.length) return null;
    const left = Math.min(...valid.map((item) => item.left));
    const top = Math.min(...valid.map((item) => item.top));
    const right = Math.max(...valid.map((item) => item.right));
    const bottom = Math.max(...valid.map((item) => item.bottom));
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  };
  const state = ArchifyStory.state();
  const card = visibleBox(document.querySelector('[data-story-card]'));
  const panel = visibleBox(document.querySelector('[data-story-panel]'));
  const bar = visibleBox(document.querySelector('[data-story-stepper]'));
  const header = visibleBox(document.querySelector('.toolbar'));
  const diagram = document.querySelector('.diagram-container');
  const svg = document.querySelector('.diagram-container > svg');
  const nodes = (state.highlighted || []).map((id) => {
    const el = document.querySelector('.diagram-container > svg [data-node-id="' + id + '"]');
    const shape = el && (el.querySelector('[data-animate="node"], rect, ellipse, circle') || el);
    return { id, box: visibleBox(shape) };
  });
  const focus = union(nodes.map((node) => node.box));
  const chrome = [['card', card], ['panel', panel], ['bar', bar], ['header', header]];
  const collisions = [];
  for (const node of nodes) {
    for (const [name, chromeBox] of chrome) {
      const area = overlapArea(node.box, chromeBox);
      if (area >= 1) collisions.push({ pair: 'node:' + node.id + '/' + name, area });
    }
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const inViewport = Boolean(
    focus
    && focus.left >= -1
    && focus.top >= -1
    && focus.right <= vw + 1
    && focus.bottom <= vh + 1,
  );
  const focusCx = focus ? focus.left + focus.width / 2 : null;
  const focusCy = focus ? focus.top + focus.height / 2 : null;
  const centerDx = focusCx == null ? null : focusCx - vw / 2;
  const centerDy = focusCy == null ? null : focusCy - vh / 2;
  const centerDist = focusCx == null ? null : Math.hypot(centerDx, centerDy);
  const diagramRect = diagram.getBoundingClientRect();
  return {
    viewport: { width: vw, height: vh },
    layout: document.documentElement.getAttribute('data-story-layout'),
    step: state.step,
    stepId: state.stepId,
    highlighted: state.highlighted,
    camera: state.camera,
    cameraSettled: state.cameraSettled,
    overlays: state.overlays,
    collisions,
    nodeCount: nodes.filter((node) => node.box).length,
    focus,
    inViewport,
    centerDx,
    centerDy,
    centerDist,
    card,
    panel,
    clipPath: svg.style.clipPath,
    computedClipPath: getComputedStyle(svg).clipPath,
    diagram: {
      left: diagramRect.left,
      width: diagramRect.width,
      right: diagramRect.right,
      top: diagramRect.top,
      height: diagramRect.height,
    },
  };
})()`;

test('v2 stage 2D corner-aware framing keeps dual-overlay focus readable, centered, and clear of chrome', {
  skip: skipStoryChrome(chrome),
}, async (t) => {
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'archify-story-v2-corner-aware-browser-'));
  const compiled = compileV2StageWalkthrough(dir, {
    revision: gitHeadRevision(repoRoot),
    repoRoot,
  });
  const session = await createStoryBrowserSession(chrome);
  t.after(() => session.browser.close());
  const { run, load, wait } = session;

  async function settle(description) {
    await wait('ArchifyStory.state().cameraSettled === true', description);
  }

  async function goTo(index, description) {
    const current = await run('ArchifyStory.state().step');
    if (current !== index) {
      const moved = await run(`ArchifyStory.goTo(${index})`);
      assert.equal(moved, true, description);
      await wait(`ArchifyStory.state().step === ${index}`, description);
    }
    await settle(`${description} camera`);
  }

  for (const viewport of CORNER_AWARE_VIEWPORTS) {
    await t.test(`dual overlays frame the active focus at ${viewport.width}×${viewport.height}`, async () => {
      await load(compiled.file, { width: viewport.width, height: viewport.height });
      await settle(`boot ${viewport.name} corner-aware`);

      for (const meta of CORNER_AWARE_STEPS) {
        await goTo(meta.index, `${viewport.name} ${meta.name}`);
        const shot = await run(CORNER_AWARE_SCRIPT);
        const label = `${viewport.name} ${meta.name}`;

        assert.equal(shot.layout, 'stage', label);
        assert.equal(shot.step, meta.index, label);
        assert.equal(shot.cameraSettled, true, `${label} cameraSettled`);
        assert.equal(shot.overlays.card != null, true, `${label} story card is open`);
        assert.equal(shot.overlays.panel?.type, meta.panelType, `${label} panel`);
        assert.ok(shot.card, `${label} rendered card`);
        assert.ok(shot.panel, `${label} rendered panel`);
        assert.ok(shot.card.left > shot.viewport.width / 2, `${label} card stays top-right ${JSON.stringify(shot.card)}`);
        assert.ok(shot.panel.left < shot.viewport.width / 2, `${label} panel stays bottom-left ${JSON.stringify(shot.panel)}`);
        assert.ok(shot.nodeCount >= 1, `${label} focused node count ${shot.nodeCount}`);

        const scale = shot.camera && shot.camera.scale;
        assert.ok(
          Number.isFinite(scale) && scale >= 0.9,
          `${label} readable focus scale ${scale} must stay well above the crushed 0.60 1D-corridor floor`,
        );
        assert.equal(shot.inViewport, true, `${label} focus stays in the viewport ${JSON.stringify(shot.focus)}`);
        assert.equal(
          shot.collisions.length,
          0,
          `${label} 0px overlap with card/panel/toolbar/step bar ${JSON.stringify(shot.collisions)}`,
        );
        assert.ok(
          Number.isFinite(shot.centerDist) && shot.centerDist < 40,
          `${label} focus is centered in the unobstructed 2D region (viewport-center distance ${shot.centerDist}px, dx=${shot.centerDx}, dy=${shot.centerDy})`,
        );

        assert.equal(Math.round(shot.diagram.left), 0, `${label} full-bleed left ${shot.diagram.left}`);
        assert.equal(
          Math.round(shot.diagram.width),
          shot.viewport.width,
          `${label} full-bleed width ${shot.diagram.width} vs viewport ${shot.viewport.width}`,
        );
        assert.equal(shot.clipPath, '', `${label} svg.style.clipPath ${JSON.stringify(shot.clipPath)}`);
        assert.equal(shot.computedClipPath, 'none', `${label} computed clip-path ${JSON.stringify(shot.computedClipPath)}`);
      }

      assert.deepEqual(await run('storyTestErrors'), []);
    });
  }
});


