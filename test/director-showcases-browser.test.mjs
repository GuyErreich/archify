import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ChromeVisualBrowser, findChrome } from '../archify/bin/visual-check.mjs';
import { createViewerClick } from './helpers/viewer-click.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chromeConfigured = Object.prototype.hasOwnProperty.call(process.env, 'ARCHIFY_CHROME');
const chrome = chromeConfigured ? findChrome() : null;
if (chromeConfigured && !chrome) {
  throw new Error(`ARCHIFY_CHROME does not resolve to an executable browser: ${process.env.ARCHIFY_CHROME}`);
}

const BOOT = `(() => {
  window.pageTestErrors = [];
  addEventListener('error', (e) => pageTestErrors.push(e.message));
  addEventListener('unhandledrejection', (e) => pageTestErrors.push(String(e.reason)));
  window.pageWait = (predicate, description) => new Promise((resolve, reject) => {
    const start = performance.now();
    const sample = () => {
      try { if (predicate()) return resolve(true); } catch (error) {
        if (performance.now() - start > 10000) return reject(error);
      }
      if (performance.now() - start > 10000) {
        return reject(new Error(description + ' timed out; ' + JSON.stringify({
          ready: document.documentElement.getAttribute('data-director-ready'),
          story: document.documentElement.getAttribute('data-story-ready'),
          director: window.ArchifyDirector && ArchifyDirector.state(),
          errors: pageTestErrors,
        })));
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
})();`;

const HEALTH = `(() => {
  const nan = [];
  const walk = (node) => {
    if (!node?.attributes) return;
    for (const attr of node.attributes) {
      if (/\\b(?:NaN|Infinity)\\b/.test(attr.value)) nan.push(attr.name + '=' + attr.value);
    }
    for (const child of node.children || []) walk(child);
  };
  walk(document.querySelector('.diagram-container > svg'));
  const finite = (n) => typeof n === 'number' && Number.isFinite(n);
  const boxOk = (b) => b && [b.x, b.y, b.width, b.height].every(finite);
  const vis = (el) => {
    if (!el || el.hidden) return null;
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden') return null;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5 ? r : null;
  };
  const cam = window.ArchifyStory?.state?.().camera;
  const director = window.ArchifyDirector?.state?.();
  const boxes = director?.current && window.ArchifyDirector.getStateBoxes(director.current);
  return {
    errors: pageTestErrors.slice(), nan,
    overflow: document.documentElement.scrollWidth > innerWidth,
    theme: document.documentElement.getAttribute('data-theme'),
    motion: document.documentElement.getAttribute('data-motion'),
    cameraFinite: !cam || (finite(cam.x) && finite(cam.y) && finite(cam.scale) && cam.scale > 0),
    boxesFinite: !boxes || Object.values(boxes.nodes || {}).every(boxOk),
    switcherVisible: Boolean(vis(document.querySelector('[data-director-switcher]'))),
    directorGlobal: document.documentElement.getAttribute('data-director-global'),
  };
})()`;

const SWITCH_STATES = [
  { id: 'monolith', label: 'Monolith', metrics: { hops: 2, cache: 'none', queue: 'none', edge: 'none' }, nodes: ['users', 'api', 'db'] },
  { id: 'cache-queue', label: 'Cache & Queue', metrics: { hops: 4, cache: 'Redis', queue: 'jobs', edge: 'none' }, nodes: ['users', 'api', 'db', 'cache', 'queue', 'worker'] },
  { id: 'edge', label: 'Edge', metrics: { hops: 3, cache: 'none', queue: 'none', edge: 'CDN' }, nodes: ['users', 'cdn', 'api', 'db'] },
];
const BASELINE_NODES = ['buyers', 'edge', 'checkout', 'cache', 'orders', 'queue', 'worker', 'payments'];
const STORY_STEPS = [
  { id: 'baseline', director: 'before', rows: 0, nodes: BASELINE_NODES, pulses: true },
  { id: 'choose', director: 'after', rows: 2, title: 'Fraud gate' },
  { id: 'screen', director: 'after', rows: 0, trace: 'fraud-check', endpoints: ['checkout', 'fraud'] },
  { id: 'authorize', director: 'after', rows: 0, trace: 'authorize-payment', endpoints: ['fraud', 'payments'] },
];
const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
];
const SHOWCASES = [
  { id: 'director-edge-evolution', kind: 'switch', file: path.join(repoRoot, 'examples', 'director-edge-evolution.html') },
  { id: 'director-checkout-diff', kind: 'story', file: path.join(repoRoot, 'examples', 'director-checkout-diff.html') },
];

test('Director flagship showcases in real Chrome', {
  skip: chrome ? false : 'Set ARCHIFY_CHROME for the real-browser director showcase check.',
}, async (t) => {
  const browser = new ChromeVisualBrowser(chrome);
  t.after(() => browser.close());
  const session = await browser.sessionPromise;
  const send = (method, params = {}) => browser.cdp.send(method, params, session, 30000);
  const pageErrors = [];
  const consoleErrors = [];
  const resetCdpErrors = () => { pageErrors.length = 0; consoleErrors.length = 0; };
  browser.cdp.subscribe((event) => {
    if (event.method === 'Runtime.exceptionThrown') {
      pageErrors.push(event.params.exceptionDetails?.exception?.description || event.params.exceptionDetails?.text);
    }
    if (event.method === 'Runtime.consoleAPICalled' && event.params.type === 'error') {
      consoleErrors.push((event.params.args || []).map((arg) => arg.value || arg.description || '').join(' '));
    }
  });
  await send('Browser.setDownloadBehavior', { behavior: 'deny' });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['http://*', 'https://*', 'ws://*', 'wss://*'] });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: BOOT });
  const run = async (expression) => {
    const result = await send('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true, userGesture: true,
    });
    assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
    return result.result?.value;
  };
  const click = await createViewerClick({ send, run, timeout: 10000 });
  const wait = (expression, description) => run(`pageWait(() => (${expression}), ${JSON.stringify(description)})`);

  async function load(file, { width, height, kind }) {
    resetCdpErrors();
    await send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    await send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: width < 640, screenWidth: width, screenHeight: height,
    });
    await send('Emulation.setTouchEmulationEnabled', { enabled: width < 640 }).catch(() => {});
    await send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-reduced-motion', value: 'no-preference' },
      { name: 'prefers-color-scheme', value: 'dark' },
      { name: 'hover', value: width < 640 ? 'none' : 'hover' },
      { name: 'pointer', value: width < 640 ? 'coarse' : 'fine' },
    ] });
    const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
    const navigated = await send('Page.navigate', { url: `${pathToFileURL(file).href}?theme=dark&t=${Date.now()}` });
    assert.equal(navigated.errorText, undefined, navigated.errorText);
    await loaded;
    await run('document.fonts.ready');
    await run(`(async () => {
      if (window.Archify?.viewerChromeLayout?.whenStable) await Archify.viewerChromeLayout.whenStable();
      if (window.Archify?.readerLayout?.whenStable) await Archify.readerLayout.whenStable();
    })()`);
    if (kind === 'gallery') return;
    const ready = kind === 'story'
      ? `document.documentElement.getAttribute('data-story-ready') === 'true' && ArchifyStory.state().stepCount > 0 && document.documentElement.getAttribute('data-director-ready') === 'true' && ArchifyDirector.state().settled === true`
      : `document.documentElement.getAttribute('data-director-ready') === 'true' && ArchifyDirector.state().settled === true`;
    await wait(ready, `${kind} boot`);
    await run(`Archify.motionGovernor?.resume?.()`);
    await wait(`document.documentElement.getAttribute('data-motion') === 'live' && document.querySelectorAll('[data-ambient-flow-overlay]').length > 0 && ArchifyDirector.state().settled === true`, 'live');
  }

  async function assertHealth(label) {
    const health = await run(HEALTH);
    assert.deepEqual(health.errors, [], `${label} page errors`);
    assert.deepEqual(pageErrors, [], `${label} uncaught ${JSON.stringify(pageErrors)}`);
    assert.deepEqual(consoleErrors, [], `${label} console ${JSON.stringify(consoleErrors)}`);
    assert.deepEqual(health.nan, [], `${label} NaN/Infinity ${JSON.stringify(health.nan)}`);
    assert.equal(health.overflow, false, `${label} overflow`);
    assert.equal(health.theme, 'dark', label);
    assert.equal(health.motion, 'live', label);
    assert.equal(health.cameraFinite, true, label);
    assert.equal(health.boxesFinite, true, label);
    return health;
  }

  async function switchSnapshot() {
    return run(`(() => {
      const payload = JSON.parse(document.getElementById('archify-states-data').textContent);
      const current = ArchifyDirector.state().current;
      const record = payload.states.find((row) => row.id === current);
      const hidden = (el) => el.getAttribute('data-director-hidden') === 'true';
      const strokes = [...document.querySelectorAll('[data-director-el="edge"]')]
        .filter((el) => !el.hasAttribute('data-ambient-flow-overlay') && !el.closest('[data-ambient-flow-overlay]') && !hidden(el))
        .map((el) => ({ key: el.getAttribute('data-director-key'), d: el.getAttribute('d') || el.getAttribute('points') || '' }));
      return {
        current, settled: ArchifyDirector.state().settled,
        labels: [...document.querySelectorAll('[data-director-switcher] [data-director-state]')].map((btn) => btn.textContent.trim()),
        pressed: [...document.querySelectorAll('[data-director-switcher] [data-director-state]')]
          .filter((btn) => btn.getAttribute('aria-pressed') === 'true').map((btn) => btn.getAttribute('data-director-state')),
        metrics: record && record.metrics,
        nodes: [...document.querySelectorAll('[data-director-el="node"][data-node-id]')]
          .filter((el) => !hidden(el)).map((el) => el.getAttribute('data-node-id')).sort(),
        strokeKeys: strokes.map((row) => row.key).sort(),
        badStrokes: strokes.filter((row) => !row.d || /\\b(?:NaN|Infinity)\\b/.test(row.d)).map((row) => row.key),
      };
    })()`);
  }

  async function storySnapshot() {
    return run(`(() => {
      const vis = (el) => {
        if (!el || el.hidden) return null;
        const s = getComputedStyle(el);
        if (s.display === 'none' || s.visibility === 'hidden') return null;
        const r = el.getBoundingClientRect();
        return r.width > 0.5 && r.height > 0.5 ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null;
      };
      const overlap = (a, b) => a && b
        ? Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
        : 0;
      const panel = document.querySelector('[data-story-overlay="panel"]');
      const bar = vis(document.querySelector('[data-story-stepper]'));
      const story = ArchifyStory.state();
      const hidden = (el) => el.getAttribute('data-director-hidden') === 'true' || el.hasAttribute('data-step-focus-hidden');
      const edgeView = (id) => {
        const el = document.querySelector('[data-edge-id="' + id + '"]') || document.querySelector('[data-director-key="' + id + '"]');
        if (!el) return { present: false };
        const s = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return { present: true, hidden: hidden(el), opacity: Number(s.opacity === '' ? 1 : s.opacity), visibility: s.visibility, painted: r.width + r.height > 0.5 };
      };
      const rowBoxes = [...document.querySelectorAll('[data-story-overlay="panel"] .story-data-row')].map((row) => vis(row));
      return {
        stepId: document.documentElement.getAttribute('data-story-step'),
        director: ArchifyDirector.state().current,
        settled: ArchifyDirector.state().settled && story.cameraSettled,
        camera: story.camera,
        showGlobalSwitcher: JSON.parse(document.getElementById('archify-story-data').textContent).showGlobalSwitcher,
        panelRows: rowBoxes.length,
        panelTitle: panel?.querySelector('.story-panel-title')?.textContent || '',
        panelHidden: panel?.hidden ?? true,
        sheetOverlap: overlap(vis(document.querySelector('[data-story-card]')), vis(panel)),
        chromePanelOverlap: overlap(vis(document.querySelector('[data-story-director-chrome]')), vis(panel)),
        sheetOverflow: Boolean((stack => stack && stack.right > innerWidth + 0.5)(vis(document.querySelector('[data-story-sheet-stack]')))),
        stepper: Boolean(document.querySelector('[data-story-action="next"]')),
        visibleNodes: [...document.querySelectorAll('[data-director-el="node"][data-node-id], .diagram-container > svg [data-node-id]')]
          .filter((el) => !hidden(el)).map((el) => el.getAttribute('data-node-id')),
        hiddenFocus: document.querySelectorAll('[data-step-focus-hidden]').length,
        pulses: document.querySelectorAll('[data-ambient-flow-overlay]').length,
        edges: { 'fraud-check': edgeView('fraud-check'), 'authorize-payment': edgeView('authorize-payment') },
        rowNav: {
          bar: Boolean(bar),
          inView: rowBoxes.every((row) => row && row.top >= 0 && row.bottom <= innerHeight + 0.5 && row.left >= -0.5 && row.right <= innerWidth + 0.5),
          aboveBar: !bar || rowBoxes.every((row) => row && row.bottom <= bar.top + 0.5),
          overlapBar: rowBoxes.reduce((sum, row) => sum + overlap(row, bar), 0),
        },
      };
    })()`);
  }

  await t.test('edge evolution switcher steps states, metrics, and authored strokes', async () => {
    for (const viewport of VIEWPORTS) {
      await load(SHOWCASES[0].file, { ...viewport, kind: 'switch' });
      const health = await assertHealth(`${SHOWCASES[0].id} ${viewport.name}`);
      assert.equal(health.switcherVisible, true, `${viewport.name} switcher`);
      const boot = await switchSnapshot();
      assert.deepEqual(boot.labels, SWITCH_STATES.map((row) => row.label), viewport.name);
      assert.equal(boot.current, 'monolith', viewport.name);
      for (const state of SWITCH_STATES) {
        await click(`[data-director-switcher] [data-director-state="${state.id}"]`);
        await wait(`ArchifyDirector.state().current === ${JSON.stringify(state.id)} && ArchifyDirector.state().settled === true && ArchifyDirector.state().transitioning === false`, `${viewport.name} ${state.id}`);
        const snap = await switchSnapshot();
        assert.deepEqual(snap.pressed, [state.id], `${viewport.name} ${state.id}`);
        assert.equal(snap.settled, true, `${viewport.name} ${state.id}`);
        assert.equal(Object.keys(snap.metrics || {}).length, 4, `${viewport.name} ${state.id}`);
        assert.deepEqual(snap.metrics, state.metrics, `${viewport.name} ${state.id}`);
        assert.deepEqual(snap.nodes, [...state.nodes].sort(), `${viewport.name} ${state.id}`);
        assert.deepEqual(snap.badStrokes, [], `${viewport.name} ${state.id}`);
        assert.ok(snap.strokeKeys.length > 0, `${viewport.name} ${state.id}`);
      }
      await assertHealth(`edge after switch ${viewport.name}`);
    }
  });

  await t.test('checkout diff Story owns chrome, steps panels, and frames without sheet overlap', async () => {
    for (const viewport of VIEWPORTS) {
      await load(SHOWCASES[1].file, { ...viewport, kind: 'story' });
      const health = await assertHealth(`${SHOWCASES[1].id} ${viewport.name}`);
      assert.equal(health.switcherVisible, false, `${viewport.name} double-chrome`);
      assert.notEqual(health.directorGlobal, 'true', `${viewport.name} global`);
      const scales = [];
      for (const [index, step] of STORY_STEPS.entries()) {
        if (index > 0) {
          await click('[data-story-action="next"]');
          await wait(`ArchifyStory.state().step === ${index} && ArchifyStory.state().cameraSettled === true && ArchifyDirector.state().settled === true && ArchifyDirector.state().transitioning === false`, `${viewport.name} ${step.id}`);
        }
        const snap = await storySnapshot();
        const tag = `${viewport.name} ${step.id}`;
        assert.equal(snap.stepId, step.id, tag);
        assert.equal(snap.director, step.director, tag);
        assert.equal(snap.settled, true, tag);
        assert.equal(snap.showGlobalSwitcher, false, tag);
        assert.equal(snap.stepper, true, tag);
        assert.ok(snap.camera && Number.isFinite(snap.camera.scale) && snap.camera.scale > 0, tag);
        scales.push(snap.camera.scale);
        if (step.rows) {
          assert.equal(snap.panelHidden, false, tag);
          assert.equal(snap.panelRows, step.rows, tag);
          assert.equal(snap.panelTitle, step.title, tag);
        }
        if (step.nodes) {
          assert.equal(snap.hiddenFocus, 0, tag);
          assert.deepEqual([...new Set(snap.visibleNodes)].sort(), [...step.nodes].sort(), tag);
        }
        if (step.pulses) assert.ok(snap.pulses > 0, tag);
        if (step.trace) {
          const edge = snap.edges[step.trace];
          assert.equal(edge?.present && edge?.hidden === false && edge?.opacity > 0 && edge?.visibility !== 'hidden' && edge?.painted, true, tag);
          for (const id of step.endpoints) assert.ok(snap.visibleNodes.includes(id), `${tag} ${id}`);
        }
        if (viewport.name === 'mobile') {
          assert.equal(snap.sheetOverflow, false, tag);
          assert.equal(snap.sheetOverlap, 0, tag);
          assert.equal(snap.chromePanelOverlap, 0, tag);
          if (step.rows) {
            assert.equal(snap.rowNav.bar && snap.rowNav.inView && snap.rowNav.aboveBar && snap.rowNav.overlapBar === 0, true, tag);
          }
        }
      }
      assert.ok(new Set(scales.map((scale) => Number(scale.toFixed(4)))).size >= 2, `${viewport.name} ${scales}`);
      await assertHealth(`story after steps ${viewport.name}`);
    }
  });

  await t.test('Proof Lab director-cards point at both showcase HTML files', async () => {
    await load(path.join(repoRoot, 'docs', 'gallery.html'), { width: 1440, height: 900, kind: 'gallery' });
    const cards = await run(`(() => [...document.querySelectorAll('.director-card')].map((card) => ({
      id: card.getAttribute('data-proof-id'),
      index: card.querySelector('.card-index')?.textContent.trim(),
      hrefs: [...card.querySelectorAll('a.card-link')].map((a) => a.getAttribute('href')),
      src: card.querySelector('iframe')?.getAttribute('data-src-base') || card.querySelector('iframe')?.getAttribute('src'),
      visible: card.getBoundingClientRect().height > 0,
    })))()`);
    assert.deepEqual(cards.map((card) => card.id), ['director-edge-evolution', 'director-checkout-diff']);
    assert.deepEqual(cards.map((card) => card.index), ['D1', 'D2']);
    assert.equal(cards.every((card) => card.visible), true);
    assert.ok(cards[0].hrefs.some((href) => href.includes('director-edge-evolution.html')));
    assert.ok(cards[1].hrefs.some((href) => href.includes('director-checkout-diff.html')));
    assert.match(cards[0].src || '', /director-edge-evolution\.html/);
    assert.match(cards[1].src || '', /director-checkout-diff\.html/);
    assert.deepEqual(pageErrors.concat(consoleErrors), []);
  });
});
