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

const LAYOUT_VIEWS = ['stage', 'split', 'dock'];
const LAYOUT_LABELS = { stage: 'Stage', split: 'Split', dock: 'Dock' };
const LAYOUT_DESKTOPS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'desktop-wide', width: 1920, height: 1080 },
];
const LAYOUT_PHONE = { name: 'phone', width: 390, height: 844 };

const LAYOUT_SHOT_SCRIPT = `(() => {
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
  };
  const visible = (el) => {
    if (!el || el.hidden) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const r = box(el);
    return Boolean(r && r.width > 1 && r.height > 1);
  };
  const overlapArea = (a, b) => {
    if (!a || !b) return 0;
    const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    return x * y;
  };
  const html = document.documentElement;
  const btn = document.getElementById('btn-layout');
  const menu = document.getElementById('layout-menu');
  const svg = document.querySelector('.diagram-container > svg');
  const diagram = document.querySelector('.diagram-container');
  const pane = document.querySelector('[data-story-view-pane]');
  const card = document.querySelector('[data-story-card]');
  const panel = document.querySelector('[data-story-panel]');
  const diagramBox = box(diagram);
  const paneBox = visible(pane) ? box(pane) : null;
  const state = window.ArchifyStory ? ArchifyStory.state() : null;
  const inViewport = (el) => {
    const r = visible(el) ? box(el) : null;
    if (!r) return false;
    return r.left >= -1 && r.top >= -1 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1;
  };
  let stored = null;
  try { stored = localStorage.getItem('archify-story-layout'); } catch (_) {}
  return {
    layout: html.getAttribute('data-story-layout'),
    viewAttr: html.getAttribute('data-story-view'),
    view: state ? state.view : null,
    step: state ? state.step : null,
    highlighted: state ? [...(state.highlighted || [])] : [],
    camera: state ? state.camera : null,
    cameraSettled: state ? state.cameraSettled : null,
    viewScale: window.Archify && Archify.view && typeof Archify.view.state === 'function'
      ? Archify.view.state().scale
      : null,
    btnHidden: btn ? btn.hidden : true,
    btnDisplay: btn ? getComputedStyle(btn).display : 'none',
    btnLabel: document.getElementById('layout-label')?.textContent || '',
    btnOption: btn ? btn.getAttribute('data-layout-option') : null,
    btnExpanded: btn ? btn.getAttribute('aria-expanded') : null,
    wrapDisplay: (() => {
      const wrap = document.querySelector('.layout-wrap');
      return wrap ? getComputedStyle(wrap).display : 'none';
    })(),
    menuOpen: Boolean(menu && menu.classList.contains('open')),
    menuDisplay: menu ? getComputedStyle(menu).display : 'none',
    menuHelp: menu ? (menu.querySelector('.preset-menu-shortcut')?.textContent || '') : '',
    menuKbd: menu ? (menu.querySelector('kbd')?.textContent || '') : '',
    menuBox: menu && visible(menu) ? box(menu) : null,
    options: [...(menu ? menu.querySelectorAll('[data-layout-value]') : [])].map((el) => ({
      value: el.getAttribute('data-layout-value'),
      checked: el.getAttribute('aria-checked'),
      label: el.querySelector('strong')?.textContent || '',
    })),
    svgSame: Boolean(window.__storySvg) && svg === window.__storySvg,
    stepAttr: svg ? svg.getAttribute('data-story-step') : null,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    diagram: diagramBox,
    pane: paneBox,
    paneHidden: pane ? pane.hidden : true,
    paneDisplay: pane ? getComputedStyle(pane).display : 'none',
    overlap: overlapArea(diagramBox, paneBox),
    cardInPane: Boolean(pane && card && pane.contains(card) && visible(card)),
    panelInPane: Boolean(pane && panel && !panel.hidden && pane.contains(panel) && visible(panel)),
    clipPath: svg ? svg.style.clipPath : '',
    computedClipPath: svg ? getComputedStyle(svg).clipPath : '',
    svgOverflow: svg ? getComputedStyle(svg).overflow : '',
    diagramOverflow: diagram ? getComputedStyle(diagram).overflow : '',
    stored,
    lensOpen: Boolean(window.Archify && Archify.semanticLens && Archify.semanticLens.isOpen()),
    lensHidden: document.getElementById('semantic-lens')?.hidden ?? true,
    scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    bodyOverflow: getComputedStyle(document.body).overflow,
    prevInViewport: inViewport(document.querySelector('[data-story-action="prev"]')),
    nextInViewport: inViewport(document.querySelector('[data-story-action="next"]')),
    cardInViewport: inViewport(card),
    panelInViewport: inViewport(panel),
  };
})()`;

test('v2 stage live page layout switcher keeps the SVG, camera, and chrome contracts', {
  skip: skipStoryChrome(chrome),
}, async (t) => {
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'archify-story-v2-layout-browser-'));
  const compiled = compileV2StageWalkthrough(dir, {
    revision: gitHeadRevision(repoRoot),
    repoRoot,
  });
  const native = renderArchitectureHtml(dir, browserArchitectureDiagram(), { repoRoot });
  const session = await createStoryBrowserSession(chrome);
  t.after(() => session.browser.close());
  const { run, clickDom, wait, send } = session;

  async function settle(description) {
    await wait('ArchifyStory.state().cameraSettled === true', description);
  }

  async function frames() {
    await run(`(() => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    }))()`);
  }

  async function waitView(view, description) {
    await wait(
      `document.documentElement.getAttribute('data-story-view') === ${JSON.stringify(view)} && ArchifyStory.state().view === ${JSON.stringify(view)}`,
      description,
    );
    await frames();
    await settle(`${description} camera`);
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

  async function markSvg() {
    await run(`window.__storySvg = document.querySelector('.diagram-container > svg')`);
  }

  async function shot() {
    return run(LAYOUT_SHOT_SCRIPT);
  }

  async function pressLetter(letter) {
    const key = letter;
    await send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key,
      code: 'KeyL',
      windowsVirtualKeyCode: 76,
      nativeVirtualKeyCode: 76,
      text: letter.toLowerCase() === letter ? letter : undefined,
    });
    await send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key,
      code: 'KeyL',
      windowsVirtualKeyCode: 76,
      nativeVirtualKeyCode: 76,
    });
  }

  async function guideShortcuts() {
    return run(`(() => {
      const visible = (el) => {
        if (!el) return false;
        const style = getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden';
      };
      const layout = document.querySelector('[data-story-layout-shortcut]');
      const lens = document.querySelector('[data-story-lens-shortcut]');
      return {
        open: Boolean(window.Archify && Archify.guide && Archify.guide.isOpen()),
        layoutVisible: visible(layout),
        layoutText: (layout?.textContent || '').replace(/\\s+/g, ' ').trim(),
        lensVisible: visible(lens),
        lensText: (lens?.textContent || '').replace(/\\s+/g, ' ').trim(),
      };
    })()`);
  }

  async function openGuide(description) {
    const opened = await run('Archify.guide.open()');
    assert.equal(opened, true, description);
    await wait('Archify.guide.isOpen() === true', description);
  }

  async function closeGuide(description) {
    await run('Archify.guide.close({ restoreFocus: false })');
    await wait('Archify.guide.isOpen() === false', description);
  }

  async function loadStory(file, {
    width = 1440,
    height = 900,
    theme = 'dark',
    reducedMotion = true,
    layout,
  } = {}) {
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 720,
    });
    await send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' },
      { name: 'prefers-color-scheme', value: theme },
    ] });
    const loaded = session.browser.cdp.waitFor('Page.loadEventFired', session.session);
    const params = new URLSearchParams({ theme, storyt: String(Date.now()) });
    if (layout != null) params.set('layout', layout);
    const navigated = await send('Page.navigate', { url: `${pathToFileURL(file).href}?${params}` });
    assert.equal(navigated.errorText, undefined, navigated.errorText);
    await loaded;
    await run('document.fonts.ready');
    await run(`storyWait(() => document.documentElement.getAttribute('data-story-ready') === 'true' && window.ArchifyStory && ArchifyStory.state().stepCount > 0, 'interactive story boot')`);
    await run(`(async () => {
      if (Archify.viewerChromeLayout && typeof Archify.viewerChromeLayout.whenStable === 'function') {
        await Archify.viewerChromeLayout.whenStable();
      }
      if (Archify.readerLayout && typeof Archify.readerLayout.whenStable === 'function') {
        await Archify.readerLayout.whenStable();
      }
    })()`);
    assert.deepEqual(await run('storyTestErrors'), []);
  }

  async function loadPlain(file, { width = 1440, height = 900, theme = 'dark', reducedMotion = true } = {}) {
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 720,
    });
    await send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' },
      { name: 'prefers-color-scheme', value: theme },
    ] });
    const loaded = session.browser.cdp.waitFor('Page.loadEventFired', session.session);
    const navigated = await send('Page.navigate', {
      url: `${pathToFileURL(file).href}?theme=${theme}&t=${Date.now()}`,
    });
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

  function assertChrome(record, view, description) {
    assert.equal(record.layout, 'stage', `${description} data-story-layout`);
    assert.equal(record.viewAttr, view, `${description} data-story-view`);
    assert.equal(record.view, view, `${description} ArchifyStory.state().view`);
    assert.equal(record.btnLabel, LAYOUT_LABELS[view], `${description} button label`);
    assert.equal(record.btnOption, view, `${description} data-layout-option`);
    assert.equal(record.btnHidden, false, `${description} layout button shown`);
    assert.notEqual(record.btnDisplay, 'none', `${description} layout button display`);
    assert.deepEqual(
      record.options.map((option) => [option.value, option.checked, option.label]),
      LAYOUT_VIEWS.map((name) => [name, String(name === view), LAYOUT_LABELS[name]]),
      `${description} aria-checked`,
    );
  }

  await t.test('menu switching updates view chrome without rebuilding the SVG', async () => {
    await loadStory(compiled.file, { width: 1440, height: 900, layout: 'stage' });
    await settle('boot menu stage');
    await goTo(V2_STAGE_STEPS.codeDiff.index, 'menu park on code-diff');
    await markSvg();
    const before = await shot();
    assertChrome(before, 'stage', 'boot');
    assert.equal(before.svgSame, true);
    assert.equal(before.step, V2_STAGE_STEPS.codeDiff.index);
    assert.ok(before.highlighted.length > 0, 'code-diff must expose highlights to preserve');

    await clickDom('#btn-layout');
    await wait(`document.getElementById('layout-menu').classList.contains('open') && document.getElementById('btn-layout').getAttribute('aria-expanded') === 'true'`, 'layout menu open');
    const open = await shot();
    assert.equal(open.menuOpen, true);
    assert.equal(open.menuDisplay, 'block');
    assert.equal(open.menuKbd, 'L');
    assert.match(open.menuHelp, /to cycle/);
    assert.ok(open.menuBox, 'open menu must be measurable');
    assert.ok(open.menuBox.left >= -1, `menu left ${open.menuBox.left}`);
    assert.ok(open.menuBox.top >= -1, `menu top ${open.menuBox.top}`);
    assert.ok(open.menuBox.right <= open.viewport.width + 1, `menu right ${open.menuBox.right}`);
    assert.ok(open.menuBox.bottom <= open.viewport.height + 1, `menu bottom ${open.menuBox.bottom}`);

    for (const view of ['split', 'dock', 'stage']) {
      if (!(await run(`document.getElementById('layout-menu').classList.contains('open')`))) {
        await clickDom('#btn-layout');
        await wait(`document.getElementById('layout-menu').classList.contains('open')`, `reopen for ${view}`);
      }
      await clickDom(`[data-layout-value="${view}"]`);
      await wait(`!document.getElementById('layout-menu').classList.contains('open')`, `${view} menu closed`);
      await waitView(view, `menu ${view}`);
      const after = await shot();
      assertChrome(after, view, `menu ${view}`);
      assert.equal(after.menuOpen, false, `menu ${view} closed`);
      assert.equal(after.svgSame, true, `menu ${view} must keep the same SVG node`);
      assert.equal(after.step, before.step, `menu ${view} step`);
      assert.equal(after.stepAttr, before.stepAttr, `menu ${view} step attr`);
      assert.deepEqual(after.highlighted, before.highlighted, `menu ${view} highlights`);
      assert.equal(after.stored, view, `menu ${view} localStorage`);
    }
    assert.deepEqual(await run('storyTestErrors'), []);
  });

  await t.test('L cycles stage → split → dock → stage, and opens Semantic Lens on a plain diagram', async () => {
    await loadStory(compiled.file, { width: 1440, height: 900, layout: 'stage' });
    await settle('boot keyboard stage');
    await openGuide('story ? guide');
    const storyGuide = await guideShortcuts();
    assert.equal(storyGuide.open, true);
    assert.equal(storyGuide.layoutVisible, true, 'story guide must show L as page layout');
    assert.match(storyGuide.layoutText, /^L\s/);
    assert.match(storyGuide.layoutText, /Stage \/ Split \/ Dock|Page layout/i);
    assert.equal(storyGuide.lensVisible, false, 'story guide must hide Semantic Lens for L');
    await closeGuide('story ? guide closed');
    await goTo(V2_STAGE_STEPS.codeDiff.index, 'keyboard park on code-diff');
    await markSvg();
    const parked = await shot();

    const cycle = [
      { key: 'l', view: 'split' },
      { key: 'L', view: 'dock' },
      { key: 'l', view: 'stage' },
    ];
    for (const row of cycle) {
      await run(`(() => {
        if (Archify.storyView && Archify.storyView.isOpen()) Archify.storyView.close(false);
        document.activeElement && document.activeElement.blur && document.activeElement.blur();
      })()`);
      await pressLetter(row.key);
      await waitView(row.view, `key ${row.key} → ${row.view}`);
      const after = await shot();
      assertChrome(after, row.view, `key ${row.key}`);
      assert.equal(after.lensOpen, false, `story ${row.key} must not open Semantic Lens`);
      assert.equal(after.svgSame, true, `key ${row.key} SVG identity`);
      assert.equal(after.step, parked.step, `key ${row.key} step`);
      assert.deepEqual(after.highlighted, parked.highlighted, `key ${row.key} highlights`);
    }

    await loadPlain(native, { width: 1440, height: 900 });
    const plain = await shot();
    assert.equal(plain.btnHidden, true, 'plain diagram hides #btn-layout');
    assert.equal(plain.btnDisplay, 'none');
    assert.equal(plain.wrapDisplay, 'none');
    assert.equal(plain.lensOpen, false);
    await openGuide('plain ? guide');
    const plainGuide = await guideShortcuts();
    assert.equal(plainGuide.open, true);
    assert.equal(plainGuide.layoutVisible, false, 'plain guide must hide page-layout L');
    assert.equal(plainGuide.lensVisible, true, 'plain guide must show L as Semantic Lens');
    assert.match(plainGuide.lensText, /^L\s/);
    assert.match(plainGuide.lensText, /Semantic Lens/);
    await closeGuide('plain ? guide closed');
    await pressLetter('L');
    await wait('Archify.semanticLens.isOpen() === true', 'plain L opens Semantic Lens');
    const lens = await shot();
    assert.equal(lens.lensOpen, true);
    assert.equal(lens.lensHidden, false);
    assert.equal(lens.btnHidden, true);
    assert.equal(lens.viewAttr, 'stage');
    assert.deepEqual(await run('storyTestErrors'), []);
  });

  await t.test('URL boot and localStorage persistence, with ?layout= winning over storage', async () => {
    const boots = [
      { query: 'split', view: 'split' },
      { query: 'dock', view: 'dock' },
      { query: 'deck', view: 'dock' },
    ];
    for (const row of boots) {
      await loadStory(compiled.file, { width: 1440, height: 900, layout: row.query });
      await settle(`boot ?layout=${row.query}`);
      const record = await shot();
      assertChrome(record, row.view, `?layout=${row.query}`);
    }

    await loadStory(compiled.file, { width: 1440, height: 900, layout: 'stage' });
    await settle('reset storage writer');
    await clickDom('#btn-layout');
    await wait(`document.getElementById('layout-menu').classList.contains('open')`, 'open to persist split');
    await clickDom('[data-layout-value="split"]');
    await waitView('split', 'persist split');
    assert.equal((await shot()).stored, 'split');

    await loadStory(compiled.file, { width: 1440, height: 900 });
    await settle('reload without layout param');
    const restored = await shot();
    assertChrome(restored, 'split', 'localStorage restore');
    assert.equal(restored.stored, 'split');

    await loadStory(compiled.file, { width: 1440, height: 900, layout: 'dock' });
    await settle('URL override');
    const overridden = await shot();
    assertChrome(overridden, 'dock', '?layout= overrides localStorage');
    assert.equal(overridden.stored, 'split', 'URL override must not rewrite stored layout on boot');
    assert.deepEqual(await run('storyTestErrors'), []);
  });

  for (const viewport of LAYOUT_DESKTOPS) {
    await t.test(`camera refit and pane clipping at ${viewport.width}×${viewport.height}`, async () => {
      await loadStory(compiled.file, {
        width: viewport.width,
        height: viewport.height,
        layout: 'stage',
      });
      await settle(`boot ${viewport.name} layout clip`);
      await goTo(V2_STAGE_STEPS.codeDiff.index, `${viewport.name} zoomed code-diff`);
      let previousCamera = null;

      for (const view of LAYOUT_VIEWS) {
        const applied = await run(`ArchifyStory.setView(${JSON.stringify(view)})`);
        assert.equal(applied, true, `${viewport.name} setView ${view}`);
        await waitView(view, `${viewport.name} ${view}`);
        const record = await shot();
        assertChrome(record, view, `${viewport.name} ${view}`);
        assert.equal(record.cameraSettled, true, `${viewport.name} ${view} cameraSettled`);
        assert.equal(record.step, V2_STAGE_STEPS.codeDiff.index);
        if (previousCamera) {
          assert.notDeepEqual(
            record.camera,
            previousCamera,
            `${viewport.name} ${view} camera must refit after the pane change`,
          );
        }
        previousCamera = record.camera;

        if (view === 'stage') {
          assert.equal(Math.round(record.diagram.left), 0, `${viewport.name} stage left`);
          assert.equal(
            Math.round(record.diagram.width),
            record.viewport.width,
            `${viewport.name} stage width ${record.diagram.width}`,
          );
          assert.equal(record.clipPath, '', `${viewport.name} stage clip-path`);
          assert.equal(record.computedClipPath, 'none', `${viewport.name} stage computed clip-path`);
          assert.equal(record.paneDisplay, 'none', `${viewport.name} stage pane hidden`);
          assert.equal(record.cardInPane, false);
        }

        if (view === 'split') {
          assert.equal(Math.round(record.diagram.left), 0, `${viewport.name} split diagram left`);
          assert.ok(record.pane, `${viewport.name} split pane`);
          assert.ok(
            record.diagram.width < record.viewport.width - 80,
            `${viewport.name} split diagram width ${record.diagram.width}`,
          );
          assert.ok(
            Math.round(record.pane.left) >= Math.round(record.diagram.right) - 1,
            `${viewport.name} split pane left ${record.pane.left} vs diagram right ${record.diagram.right}`,
          );
          assert.equal(Math.round(record.pane.right), record.viewport.width, `${viewport.name} split pane right`);
          assert.ok(record.overlap < 1, `${viewport.name} split overlap ${record.overlap}`);
          assert.equal(record.cardInPane, true, `${viewport.name} split card in rail`);
          assert.equal(record.panelInPane, true, `${viewport.name} split panel in rail`);
        }

        if (view === 'dock') {
          assert.equal(Math.round(record.diagram.left), 0, `${viewport.name} dock diagram left`);
          assert.equal(
            Math.round(record.diagram.width),
            record.viewport.width,
            `${viewport.name} dock diagram width`,
          );
          assert.ok(record.pane, `${viewport.name} dock pane`);
          assert.ok(
            record.diagram.height < record.viewport.height - 80,
            `${viewport.name} dock diagram height ${record.diagram.height}`,
          );
          assert.ok(
            Math.round(record.pane.top) >= Math.round(record.diagram.bottom) - 1,
            `${viewport.name} dock pane top ${record.pane.top} vs diagram bottom ${record.diagram.bottom}`,
          );
          assert.equal(Math.round(record.pane.left), 0, `${viewport.name} dock pane left`);
          assert.equal(Math.round(record.pane.width), record.viewport.width, `${viewport.name} dock pane width`);
          assert.ok(record.overlap < 1, `${viewport.name} dock overlap ${record.overlap}`);
          assert.equal(record.cardInPane, true, `${viewport.name} dock card in tray`);
          assert.equal(record.panelInPane, true, `${viewport.name} dock panel in tray`);
        }

        if (view !== 'stage') {
          if (!(record.viewScale > 1.001)) {
            await run('Archify.view.zoomIn()');
            await wait(
              `Archify.view.settled() && Archify.view.state().scale > 1.001`,
              `${viewport.name} ${view} zoom clip`,
            );
          }
          const clipped = await shot();
          assert.ok(clipped.viewScale > 1.001, `${viewport.name} ${view} zoomed scale ${clipped.viewScale}`);
          assert.equal(clipped.clipPath, '', `${viewport.name} ${view} must not use camera clip-path ${clipped.clipPath}`);
          assert.equal(clipped.computedClipPath, 'none', `${viewport.name} ${view} computed clip-path`);
          assert.match(clipped.svgOverflow, /hidden/, `${viewport.name} ${view} svg overflow`);
          assert.match(clipped.diagramOverflow, /hidden/, `${viewport.name} ${view} diagram overflow`);
          assert.ok(clipped.overlap < 1, `${viewport.name} ${view} zoomed overlap ${clipped.overlap}`);
        }
      }
      assert.deepEqual(await run('storyTestErrors'), []);
    });
  }

  await t.test('390×844 stacked reader stays inside the viewport in split and dock', async () => {
    await loadStory(compiled.file, {
      width: LAYOUT_PHONE.width,
      height: LAYOUT_PHONE.height,
      layout: 'stage',
    });
    await settle('boot phone layout');
    await goTo(V2_STAGE_STEPS.codeDiff.index, 'phone code-diff');

    for (const view of ['split', 'dock']) {
      const applied = await run(`ArchifyStory.setView(${JSON.stringify(view)})`);
      assert.equal(applied, true, `phone setView ${view}`);
      await waitView(view, `phone ${view}`);
      const record = await shot();
      assert.equal(record.layout, 'stage', `phone ${view} layout`);
      assert.equal(record.viewAttr, view, `phone ${view} data-story-view`);
      assert.equal(record.view, view, `phone ${view} state().view`);
      assert.equal(record.paneDisplay, 'none', `phone ${view} must not open a desktop rail`);
      assert.equal(record.cardInPane, false, `phone ${view} card stays in the stacked host`);
      assert.equal(Math.round(record.diagram.left), 0, `phone ${view} diagram left`);
      assert.equal(
        Math.round(record.diagram.width),
        record.viewport.width,
        `phone ${view} diagram width ${record.diagram.width}`,
      );
      assert.match(record.bodyOverflow, /hidden/, `phone ${view} body overflow ${record.bodyOverflow}`);
      assert.ok(record.scrollWidth <= record.viewport.width + 1, `phone ${view} overflow-x ${record.scrollWidth}`);
      assert.equal(record.prevInViewport, true, `phone ${view} Prev in viewport`);
      assert.equal(record.nextInViewport, true, `phone ${view} Next in viewport`);
      assert.equal(record.cardInViewport, true, `phone ${view} card in viewport`);
      assert.equal(record.panelInViewport, true, `phone ${view} panel in viewport`);
    }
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


