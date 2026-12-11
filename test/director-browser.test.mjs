import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileDirectorDocument } from '../archify/director/compile-states.mjs';
import { ChromeVisualBrowser, findChrome } from '../archify/bin/visual-check.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skillRoot = path.join(repoRoot, 'archify');
const chromeConfigured = Object.prototype.hasOwnProperty.call(process.env, 'ARCHIFY_CHROME');
const chrome = chromeConfigured ? findChrome() : null;
if (chromeConfigured && !chrome) {
  throw new Error(`ARCHIFY_CHROME does not resolve to an executable browser: ${process.env.ARCHIFY_CHROME}`);
}

const DIRECTOR_BOOT = `(() => {
  window.directorTestErrors = [];
  window.directorEvents = { change: [], settled: [] };
  addEventListener('error', e => directorTestErrors.push(e.message));
  addEventListener('unhandledrejection', e => directorTestErrors.push(String(e.reason)));
  document.addEventListener('archify:state-change', (event) => {
    directorEvents.change.push({
      t: performance.now(),
      mode: event.detail && event.detail.mode,
      from: event.detail && event.detail.from,
      to: event.detail && event.detail.to,
      instant: !!(event.detail && event.detail.instant),
    });
  });
  document.addEventListener('archify:state-settled', (event) => {
    directorEvents.settled.push({
      t: performance.now(),
      mode: event.detail && event.detail.mode,
      from: event.detail && event.detail.from,
      to: event.detail && event.detail.to,
      instant: !!(event.detail && event.detail.instant),
    });
  });
  window.directorWait = (predicate, description) => new Promise((resolve, reject) => {
    const start = performance.now();
    function sample() {
      let ok = false;
      try { ok = Boolean(predicate()); } catch (error) {
        if (performance.now() - start > 10000) return reject(error);
        requestAnimationFrame(sample);
        return;
      }
      if (ok) return resolve(true);
      if (performance.now() - start > 10000) {
        const state = window.ArchifyDirector && ArchifyDirector.state();
        return reject(new Error(description + ' timed out; ' + JSON.stringify({
          ready: document.documentElement.getAttribute('data-director-ready'),
          directorState: document.documentElement.getAttribute('data-director-state'),
          state,
          errors: directorTestErrors,
        })));
      }
      requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
})();`;

const KEYS = {
  d: { key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 },
  D: { key: 'D', code: 'KeyD', windowsVirtualKeyCode: 68 },
  '[': { key: '[', code: 'BracketLeft', windowsVirtualKeyCode: 219 },
  ']': { key: ']', code: 'BracketRight', windowsVirtualKeyCode: 221 },
};

function architecture({ title, output, components, connections }) {
  return {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title, output, quality_profile: 'standard' },
    components,
    connections,
    boundaries: [],
  };
}

function node(id, type, label, pos, extras = {}) {
  return { id, type, label, pos, size: [130, 60], ...extras };
}

const DIFF_BEFORE = architecture({
  title: 'Load Balancer evolution',
  output: 'lb-before.html',
  components: [
    node('users', 'external', 'Users', [40, 180], { sublabel: 'Browser' }),
    node('lb', 'cloud', 'Load Balancer', [250, 180], { sublabel: 'HTTPS :443' }),
    node('api', 'backend', 'API Server', [460, 180], { sublabel: 'v1' }),
    node('db', 'database', 'PostgreSQL', [670, 180], { sublabel: 'primary' }),
    node('cache', 'database', 'Session Cache', [460, 40], { sublabel: 'Redis' }),
  ],
  connections: [
    { id: 'https', from: 'users', to: 'lb', label: 'HTTPS', variant: 'emphasis' },
    { id: 'lb-api', from: 'lb', to: 'api' },
    { id: 'sql', from: 'api', to: 'db', label: 'SQL' },
    { id: 'session', from: 'api', to: 'cache', label: 'session', fromSide: 'top', toSide: 'bottom', labelDy: -36 },
  ],
});

const DIFF_AFTER = architecture({
  title: 'Load Balancer evolution',
  output: 'lb-after.html',
  components: [
    node('users', 'external', 'Users', [40, 180], { sublabel: 'Browser' }),
    node('cdn', 'cloud', 'CloudFront', [250, 40], { sublabel: 'CDN' }),
    node('lb', 'cloud', 'Load Balancer', [250, 220], { sublabel: 'HTTPS :443' }),
    node('api', 'backend', 'API Gateway', [480, 180], { sublabel: 'v2' }),
    node('db', 'database', 'PostgreSQL', [720, 240], { sublabel: 'primary' }),
  ],
  connections: [
    { id: 'https', from: 'users', to: 'lb', label: 'HTTPS', variant: 'emphasis' },
    { id: 'lb-api', from: 'lb', to: 'api' },
    { id: 'sql', from: 'api', to: 'db', label: 'SQL :5432' },
    { id: 'static', from: 'users', to: 'cdn', label: 'static', variant: 'dashed', fromSide: 'top', toSide: 'left' },
  ],
});

function switchOption(id, label, extraNode, extraEdge) {
  const components = [
    node('users', 'external', 'Users', [40, 160]),
    node('lb', 'cloud', 'Load Balancer', [250, 160]),
    node('api', 'backend', 'API Server', [460, 160]),
  ];
  const connections = [
    { id: 'https', from: 'users', to: 'lb', label: 'HTTPS' },
    { id: 'lb-api', from: 'lb', to: 'api', label: 'HTTP' },
  ];
  if (extraNode) components.push(extraNode);
  if (extraEdge) connections.push(extraEdge);
  return {
    id,
    label,
    summary: `${label} keeps HTTPS through the load balancer.`,
    tradeoffs: `${label} tradeoff`,
    diagram: architecture({
      title: 'Load Balancer options',
      output: `${id}.html`,
      components,
      connections,
    }),
  };
}

const SWITCH_DOCUMENT = {
  version: 1,
  mode: 'switch',
  defaultState: 'option-a',
  title: 'Load Balancer options',
  states: [
    switchOption('option-a', 'Option A'),
    switchOption(
      'option-b',
      'Option B',
      node('cache', 'database', 'Redis', [460, 40]),
      { id: 'api-cache', from: 'api', to: 'cache', label: 'cache', fromSide: 'top', toSide: 'bottom' },
    ),
    switchOption(
      'option-c',
      'Option C',
      node('worker', 'backend', 'Worker', [670, 160]),
      { id: 'api-worker', from: 'api', to: 'worker', label: 'jobs' },
    ),
  ],
};

const PLAIN_DIAGRAM = architecture({
  title: 'Plain architecture',
  output: 'plain.html',
  components: [
    node('users', 'external', 'Users', [40, 120]),
    node('api', 'backend', 'API', [250, 120]),
  ],
  connections: [{ id: 'users-api', from: 'users', to: 'api', label: 'HTTPS' }],
});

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
    return r && r.width > 0.5 && r.height > 0.5 ? r : null;
  };
  const overlapArea = (a, b) => {
    if (!a || !b) return 0;
    const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    return x * y;
  };
  const inViewport = (el) => {
    const r = visibleBox(el);
    if (!r) return false;
    return r.left >= -1 && r.top >= -1 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1;
  };
  const switcher = document.querySelector('[data-director-switcher]');
  const canvas = document.querySelector('.diagram-container');
  const header = document.querySelector('.header-row');
  const title = document.querySelector('h1');
  const toolbar = document.querySelector('.toolbar');
  const exportBtn = document.getElementById('btn-export');
  const switcherBox = visibleBox(switcher);
  const canvasBox = visibleBox(canvas);
  const headerBox = visibleBox(header);
  const titleBox = visibleBox(title);
  const toolbarBox = visibleBox(toolbar);
  const exportBox = visibleBox(exportBtn);
  const clipped = (() => {
    if (!switcherBox || !canvasBox || !switcher || switcher.parentElement !== canvas) return false;
    return switcherBox.left < canvasBox.left - 1
      || switcherBox.top < canvasBox.top - 1
      || switcherBox.right > canvasBox.right + 1
      || switcherBox.bottom > canvasBox.bottom + 1;
  })();
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    desktop: window.matchMedia('(min-width: 640px)').matches,
    parentIsCanvas: !!(switcher && canvas && switcher.parentElement === canvas),
    beforeCanvas: !!(switcher && canvas && switcher.nextElementSibling === canvas),
    inViewport: inViewport(switcher),
    clippedByCanvas: clipped,
    overlaps: {
      header: overlapArea(switcherBox, headerBox),
      title: overlapArea(switcherBox, titleBox),
      toolbar: overlapArea(switcherBox, toolbarBox),
      export: overlapArea(switcherBox, exportBox),
    },
    pressed: [...document.querySelectorAll('[data-director-switcher] [data-director-state]')]
      .filter((btn) => btn.getAttribute('aria-pressed') === 'true')
      .map((btn) => btn.getAttribute('data-director-state')),
  };
})()`;

function parsePayload(html) {
  const match = html.match(/<script id="archify-states-data" type="application\/json">([^<]+)<\/script>/);
  assert.ok(match, 'compiled director HTML is missing #archify-states-data');
  return JSON.parse(match[1].replaceAll('\\u003c', '<').replaceAll('\\u003e', '>').replaceAll('\\u0026', '&'));
}

test('ArchifyDirector Phase 1 viewer runtime and switcher in real Chrome', {
  skip: chrome ? false : 'Set ARCHIFY_CHROME for the real-browser director check.',
}, async (t) => {
  const scratch = createScratchDirectory(path.join(os.tmpdir(), 'archify-director-browser-'));
  const diffCompiled = await compileDirectorDocument({
    version: 1,
    mode: 'diff',
    defaultState: 'before',
    title: 'Load Balancer evolution',
    states: [
      { id: 'before', label: 'Before', diagram: DIFF_BEFORE },
      { id: 'after', label: 'After', diagram: DIFF_AFTER },
    ],
  }, { repoRoot, quality: 'standard' });
  const switchCompiled = await compileDirectorDocument(SWITCH_DOCUMENT, { repoRoot, quality: 'standard' });
  const diffFile = path.join(scratch, 'diff.html');
  const switchFile = path.join(scratch, 'switch.html');
  const plainFile = path.join(scratch, 'plain.html');
  fs.writeFileSync(diffFile, diffCompiled.html);
  fs.writeFileSync(switchFile, switchCompiled.html);
  const plainJson = path.join(scratch, 'plain.json');
  fs.writeFileSync(plainJson, `${JSON.stringify(PLAIN_DIAGRAM, null, 2)}\n`);
  execFileSync(process.execPath, [
    path.join(skillRoot, 'renderers/architecture/render-architecture.mjs'),
    plainJson,
    plainFile,
  ]);

  const diffPayload = parsePayload(diffCompiled.html);
  const switchPayload = parsePayload(switchCompiled.html);
  assert.equal(diffPayload.mode, 'diff');
  assert.equal(diffPayload.defaultState, 'before');
  assert.equal(switchPayload.mode, 'switch');
  assert.deepEqual(switchPayload.states.map((state) => state.id), ['option-a', 'option-b', 'option-c']);

  const beforeState = diffPayload.states.find((state) => state.id === 'before');
  const afterState = diffPayload.states.find((state) => state.id === 'after');
  const removedLabelKeys = Object.keys(beforeState.edges).filter((key) => {
    const beforeEdge = beforeState.edges[key];
    const afterEdge = afterState.edges[key];
    return beforeEdge && beforeEdge.label && !(afterEdge && afterEdge.label);
  });
  const survivingLabelKeys = Object.keys(beforeState.edges).filter((key) => {
    const beforeEdge = beforeState.edges[key];
    const afterEdge = afterState.edges[key];
    return beforeEdge && afterEdge && beforeEdge.label && afterEdge.label;
  });
  assert.ok(removedLabelKeys.length >= 1, 'diff fixture needs a removed labeled edge');
  assert.ok(survivingLabelKeys.includes('https') || survivingLabelKeys.some((key) => beforeState.edges[key].label === 'HTTPS'), survivingLabelKeys.join(','));
  assert.ok(survivingLabelKeys.includes('sql') || survivingLabelKeys.some((key) => /SQL/.test(beforeState.edges[key].label)), survivingLabelKeys.join(','));

  const browser = new ChromeVisualBrowser(chrome);
  t.after(() => browser.close());
  const session = await browser.sessionPromise;
  const send = (method, params = {}) => browser.cdp.send(method, params, session, 30000);
  await send('Browser.setDownloadBehavior', { behavior: 'deny' });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['http://*', 'https://*', 'ws://*', 'wss://*'] });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: DIRECTOR_BOOT });

  const run = async (expression) => {
    const result = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
    return result.result?.value;
  };

  async function waitForFunction(expression, description) {
    await run(`directorWait(() => (${expression}), ${JSON.stringify(description)})`);
  }

  async function load(file, {
    width = 1440,
    height = 900,
    theme = 'dark',
    reducedMotion = true,
    motion = 'still',
    query = '',
    director = true,
  } = {}) {
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 640,
    });
    await send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' },
      { name: 'prefers-color-scheme', value: theme },
    ] });
    const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
    const params = new URLSearchParams({ theme, t: String(Date.now()) });
    if (query) {
      for (const [key, value] of new URLSearchParams(query.replace(/^\?/, ''))) params.set(key, value);
    }
    const navigated = await send('Page.navigate', { url: `${pathToFileURL(file).href}?${params}` });
    assert.equal(navigated.errorText, undefined, navigated.errorText);
    await loaded;
    await run('document.fonts.ready');
    await run(`(async () => {
      if (Archify.viewerChromeLayout && typeof Archify.viewerChromeLayout.whenStable === 'function') {
        await Archify.viewerChromeLayout.whenStable();
      }
      if (Archify.readerLayout && typeof Archify.readerLayout.whenStable === 'function') {
        await Archify.readerLayout.whenStable();
      }
    })()`);
    if (director) {
      await waitForFunction(
        `document.documentElement.getAttribute('data-director-ready') === 'true' && window.ArchifyDirector && ArchifyDirector.state().settled === true`,
        'director boot',
      );
      if (motion === 'live') {
        await run(`Archify.motionGovernor && Archify.motionGovernor.resume && Archify.motionGovernor.resume()`);
        await waitForFunction(
          `document.documentElement.getAttribute('data-motion') === 'live' && ArchifyDirector.state().settled === true`,
          'live motion',
        );
      } else {
        await run(`document.documentElement.setAttribute('data-motion', 'still')`);
      }
    }
    assert.deepEqual(await run('directorTestErrors'), []);
  }

  async function resetEvents() {
    await run(`directorEvents.change.length = 0; directorEvents.settled.length = 0;`);
  }

  async function snapshotEvents() {
    return run(`({ change: directorEvents.change.slice(), settled: directorEvents.settled.slice(), errors: directorTestErrors.slice() })`);
  }

  async function markSvg() {
    return run(`(() => {
      const svg = document.querySelector('.diagram-container > svg');
      if (!svg) return false;
      svg.setAttribute('data-director-test-svg', 'keep');
      return true;
    })()`);
  }

  async function svgPreserved() {
    return run(`document.querySelector('.diagram-container > svg')?.getAttribute('data-director-test-svg') === 'keep'`);
  }

  async function goTo(id, options = {}) {
    const opts = JSON.stringify(options);
    const moved = await run(`ArchifyDirector.goTo(${JSON.stringify(id)}, ${opts})`);
    assert.equal(moved, true, `goTo(${id})`);
    await waitForFunction(
      `ArchifyDirector.state().current === ${JSON.stringify(id)} && ArchifyDirector.state().settled === true && ArchifyDirector.state().transitioning === false`,
      `settle ${id}`,
    );
  }

  async function pressedStates() {
    return run(`[...document.querySelectorAll('[data-director-switcher] [data-director-state]')]
      .filter((btn) => btn.getAttribute('aria-pressed') === 'true')
      .map((btn) => ({ id: btn.getAttribute('data-director-state'), label: btn.textContent.trim() }))`);
  }

  async function badgeSnapshot() {
    return run(`(() => {
      const chips = [...document.querySelectorAll('[data-director-badge]')].map((el) => ({
        mark: el.getAttribute('data-director-badge'),
        glyph: el.textContent,
      }));
      const marks = [...document.querySelectorAll('[data-director-el="node"][data-director-mark]')]
        .filter((el) => el.getAttribute('data-director-hidden') !== 'true')
        .map((el) => ({
          id: el.getAttribute('data-node-id'),
          mark: el.getAttribute('data-director-mark'),
        }));
      return { chips, marks, glyphs: chips.map((chip) => chip.glyph).sort() };
    })()`);
  }

  async function labelSnapshot() {
    return run(`(() => {
      return [...document.querySelectorAll('[data-director-el="edge-label"]')].map((el) => {
        const style = getComputedStyle(el);
        const opacity = style.opacity === '' ? 1 : Number(style.opacity);
        const hidden = el.getAttribute('data-director-hidden') === 'true' || style.visibility === 'hidden' || opacity === 0;
        const text = el.querySelector('text');
        const box = el.getBoundingClientRect();
        return {
          key: el.getAttribute('data-director-key'),
          states: el.getAttribute('data-director-states'),
          text: text ? text.textContent : '',
          hidden,
          opacity,
          visibility: style.visibility,
          transform: style.transform,
          x: box.left,
          y: box.top,
        };
      });
    })()`);
  }

  async function clickDom(selector) {
    const clicked = await run(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.click();
      return true;
    })()`);
    assert.equal(clicked, true, `missing click target ${selector}`);
  }

  async function key(name) {
    const spec = KEYS[name];
    assert.ok(spec, `unknown key ${name}`);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...spec });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...spec });
  }

  await t.test('mounts the switcher on compiled director diagrams and not on a plain diagram', async () => {
    await load(plainFile, { director: false });
    const plain = await run(`({
      switcher: Boolean(document.querySelector('[data-director-switcher]')),
      payload: Boolean(document.getElementById('archify-states-data')),
      mode: document.documentElement.getAttribute('data-director-mode'),
      api: typeof ArchifyDirector.goTo === 'function' && ArchifyDirector.state().mode === null,
    })`);
    assert.equal(plain.switcher, false);
    assert.equal(plain.payload, false);
    assert.equal(plain.mode, null);
    assert.equal(plain.api, true);
    assert.deepEqual(await run('directorTestErrors'), []);

    for (const [name, file, mode, labels] of [
      ['diff', diffFile, 'diff', ['Before', 'After']],
      ['switch', switchFile, 'switch', ['Option A', 'Option B', 'Option C']],
    ]) {
      await load(file);
      const mounted = await run(`({
        switcher: Boolean(document.querySelector('[data-director-switcher]')),
        mode: document.documentElement.getAttribute('data-director-mode'),
        state: document.documentElement.getAttribute('data-director-state'),
        labels: [...document.querySelectorAll('[data-director-switcher] [data-director-state]')].map((btn) => btn.textContent.trim()),
        replay: Boolean(document.querySelector('[data-director-replay]')),
        api: ArchifyDirector.state(),
      })`);
      assert.equal(mounted.switcher, true, name);
      assert.equal(mounted.mode, mode, name);
      assert.deepEqual(mounted.labels, labels, name);
      assert.equal(mounted.replay, true, name);
      assert.equal(mounted.api.mode, mode, name);
      assert.equal(mounted.api.settled, true, name);
      assert.equal(mounted.api.transitioning, false, name);
      const pressed = await pressedStates();
      assert.equal(pressed.length, 1, name);
      assert.equal(pressed[0].id, mounted.api.current, name);
    }
  });

  await t.test('diff mode pills, API, Replay, SVG identity, and +/~/− badges settle', async () => {
    await load(diffFile, { reducedMotion: false, motion: 'live' });
    assert.equal(await markSvg(), true);
    const boot = await run('ArchifyDirector.state()');
    assert.equal(boot.current, 'before');
    assert.deepEqual(boot.states, ['before', 'after']);
    assert.equal((await pressedStates())[0].id, 'before');

    await resetEvents();
    await clickDom('[data-director-switcher] [data-director-state="after"]');
    await waitForFunction(
      `Boolean(document.querySelector('[data-director-mark="removed"]'))`,
      'removed mark during Before → After',
    );
    await waitForFunction(
      `ArchifyDirector.state().current === 'after' && ArchifyDirector.state().settled === true && ArchifyDirector.state().transitioning === false`,
      'click After',
    );
    assert.equal(await svgPreserved(), true);
    assert.equal((await pressedStates())[0].id, 'after');
    let badges = await badgeSnapshot();
    assert.ok(badges.glyphs.includes('+'), JSON.stringify(badges));
    assert.ok(badges.glyphs.includes('~'), JSON.stringify(badges));
    assert.ok(badges.chips.some((chip) => chip.mark === 'added'), JSON.stringify(badges));
    assert.ok(badges.chips.some((chip) => chip.mark === 'moved' || chip.mark === 'modified'), JSON.stringify(badges));

    await resetEvents();
    await clickDom('[data-director-replay]');
    await waitForFunction(
      `ArchifyDirector.state().current === 'after' && ArchifyDirector.state().settled === true && ArchifyDirector.state().transitioning === false`,
      'Replay After',
    );
    assert.equal(await svgPreserved(), true);

    await goTo('before');
    assert.equal((await pressedStates())[0].id, 'before');
    await run('ArchifyDirector.next()');
    await waitForFunction(
      `ArchifyDirector.state().current === 'after' && ArchifyDirector.state().settled === true`,
      'next After',
    );
    await run('ArchifyDirector.prev()');
    await waitForFunction(
      `ArchifyDirector.state().current === 'before' && ArchifyDirector.state().settled === true`,
      'prev Before',
    );
    await run('ArchifyDirector.replay()');
    await waitForFunction(
      `ArchifyDirector.state().current === 'before' && ArchifyDirector.state().settled === true && ArchifyDirector.state().transitioning === false`,
      'replay Before',
    );
    assert.equal(await svgPreserved(), true);
    badges = await badgeSnapshot();
    assert.ok(badges.glyphs.includes('+') || badges.glyphs.includes('~') || badges.glyphs.includes('−'), JSON.stringify(badges));
    assert.deepEqual(await run('directorTestErrors'), []);
  });

  await t.test('archify:state-change fires once per goTo start and archify:state-settled fires on finish', async () => {
    const cases = [
      { name: 'animated', reducedMotion: false, motion: 'live', options: {} },
      { name: 'instant option', reducedMotion: false, motion: 'live', options: { instant: true } },
      { name: 'still', reducedMotion: false, motion: 'still', options: {} },
    ];
    for (const row of cases) {
      await load(diffFile, { reducedMotion: row.reducedMotion, motion: row.motion });
      await resetEvents();
      const started = await run(`performance.now()`);
      await goTo('after', row.options);
      const events = await snapshotEvents();
      assert.equal(events.change.length, 1, `${row.name} change ${JSON.stringify(events)}`);
      assert.equal(events.settled.length, 1, `${row.name} settled ${JSON.stringify(events)}`);
      assert.equal(events.change[0].to, 'after', row.name);
      assert.equal(events.settled[0].to, 'after', row.name);
      assert.equal(events.change[0].from, 'before', row.name);
      if (row.options.instant || row.motion === 'still') {
        assert.equal(events.change[0].instant, true, row.name);
        assert.equal(events.settled[0].instant, true, row.name);
        assert.ok(events.settled[0].t - events.change[0].t < 16, `${row.name} ${events.settled[0].t - events.change[0].t}`);
        assert.ok(events.settled[0].t - started < 50, `${row.name} wall ${events.settled[0].t - started}`);
      } else {
        assert.equal(events.change[0].instant, false, row.name);
        assert.equal(events.settled[0].instant, false, row.name);
      }
      await resetEvents();
      const again = await run(`ArchifyDirector.goTo('after')`);
      assert.equal(again, true, row.name);
      const noop = await snapshotEvents();
      assert.equal(noop.change.length, 0, `${row.name} same-state must not re-fire ${JSON.stringify(noop)}`);
      assert.equal(noop.settled.length, 0, `${row.name} same-state settled ${JSON.stringify(noop)}`);
      assert.deepEqual(events.errors, [], row.name);
    }
  });

  await t.test('switch mode cycles three options with neutral active styling and no removed badges', async () => {
    await load(switchFile);
    const rows = [
      { id: 'option-a', label: 'Option A' },
      { id: 'option-b', label: 'Option B' },
      { id: 'option-c', label: 'Option C' },
    ];
    for (const row of rows) {
      await goTo(row.id);
      const view = await run(`({
        pressed: [...document.querySelectorAll('[data-director-switcher] [data-director-state]')].map((btn) => ({
          id: btn.getAttribute('data-director-state'),
          pressed: btn.getAttribute('aria-pressed'),
          label: btn.textContent.trim(),
          shadow: getComputedStyle(btn).boxShadow,
        })),
        badges: [...document.querySelectorAll('[data-director-badge]')].map((el) => el.getAttribute('data-director-badge')),
        removedMarks: [...document.querySelectorAll('[data-director-mark="removed"]')]
          .filter((el) => el.getAttribute('data-director-hidden') !== 'true').length,
        summaries: JSON.parse(document.getElementById('archify-states-data').textContent).states.map((state) => ({
          id: state.id,
          summary: state.summary || '',
        })),
        visibleSummary: document.body.innerText,
        mode: document.documentElement.getAttribute('data-director-mode'),
        current: ArchifyDirector.state().current,
      })`);
      assert.equal(view.mode, 'switch', row.id);
      assert.equal(view.current, row.id, row.id);
      assert.deepEqual(view.pressed.map((btn) => btn.label), ['Option A', 'Option B', 'Option C'], row.id);
      for (const btn of view.pressed) {
        assert.equal(btn.pressed, btn.id === row.id ? 'true' : 'false', JSON.stringify(btn));
      }
      const active = view.pressed.find((btn) => btn.id === row.id);
      assert.notEqual(active.shadow, 'none', row.id);
      assert.deepEqual(view.badges, [], row.id);
      assert.equal(view.removedMarks, 0, row.id);
      const meta = view.summaries.find((state) => state.id === row.id);
      assert.match(meta.summary, /load balancer/i, row.id);
      if (view.visibleSummary.includes(meta.summary)) {
        assert.match(view.visibleSummary, new RegExp(meta.summary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      }
    }
    assert.deepEqual(await run('directorTestErrors'), []);
  });

  await t.test('switcher sits inside the canvas on desktop and in-flow above it on mobile without chrome overlap', async () => {
    const viewports = [
      { name: 'desktop-1440', file: diffFile, width: 1440, height: 900, desktop: true },
      { name: 'desktop-1280', file: switchFile, width: 1280, height: 800, desktop: true },
      { name: 'mobile-390', file: diffFile, width: 390, height: 844, desktop: false },
    ];
    for (const viewport of viewports) {
      await load(viewport.file, { width: viewport.width, height: viewport.height });
      const geometry = await run(GEOMETRY_SCRIPT);
      assert.equal(geometry.viewport.width, viewport.width, viewport.name);
      assert.equal(geometry.desktop, viewport.desktop, viewport.name);
      assert.equal(geometry.inViewport, true, JSON.stringify(geometry));
      assert.equal(geometry.overlaps.header, 0, `${viewport.name} header ${JSON.stringify(geometry.overlaps)}`);
      assert.equal(geometry.overlaps.title, 0, `${viewport.name} title ${JSON.stringify(geometry.overlaps)}`);
      assert.equal(geometry.overlaps.toolbar, 0, `${viewport.name} toolbar ${JSON.stringify(geometry.overlaps)}`);
      assert.equal(geometry.overlaps.export, 0, `${viewport.name} export ${JSON.stringify(geometry.overlaps)}`);
      if (viewport.desktop) {
        assert.equal(geometry.parentIsCanvas, true, viewport.name);
        assert.equal(geometry.clippedByCanvas, false, viewport.name);
      } else {
        assert.equal(geometry.beforeCanvas, true, viewport.name);
        assert.equal(geometry.parentIsCanvas, false, viewport.name);
      }
    }
  });

  await t.test('removed edge labels hide after Before → After and survivors move to After text and position', async () => {
    await load(diffFile, { reducedMotion: false, motion: 'live' });
    const beforeLabels = await labelSnapshot();
    const removedBefore = beforeLabels.filter((label) => removedLabelKeys.includes(label.key));
    assert.ok(removedBefore.length >= 1, JSON.stringify(beforeLabels));
    assert.ok(removedBefore.every((label) => !label.hidden && label.opacity > 0), JSON.stringify(removedBefore));
    const survivorsBefore = Object.fromEntries(
      beforeLabels.filter((label) => survivingLabelKeys.includes(label.key)).map((label) => [label.key, label]),
    );

    await goTo('after');
    const afterLabels = await labelSnapshot();
    for (const key of removedLabelKeys) {
      const label = afterLabels.find((entry) => entry.key === key);
      assert.ok(label, key);
      assert.equal(label.hidden, true, JSON.stringify(label));
      assert.ok(label.opacity === 0 || label.visibility === 'hidden', JSON.stringify(label));
    }
    for (const key of survivingLabelKeys) {
      const expected = afterState.edges[key].label;
      const afterLabel = afterLabels.find((entry) => entry.key === key);
      const beforeLabel = survivorsBefore[key];
      assert.ok(afterLabel, key);
      assert.equal(afterLabel.hidden, false, JSON.stringify(afterLabel));
      assert.equal(afterLabel.text, expected, key);
      if (beforeLabel && (Math.abs((afterState.edges[key].labelPos || [0, 0])[0] - (beforeState.edges[key].labelPos || [0, 0])[0]) > 1
        || Math.abs((afterState.edges[key].labelPos || [0, 0])[1] - (beforeState.edges[key].labelPos || [0, 0])[1]) > 1)) {
        const moved = Math.hypot(afterLabel.x - beforeLabel.x, afterLabel.y - beforeLabel.y) > 1;
        assert.equal(moved, true, `${key} ${JSON.stringify({ before: beforeLabel, after: afterLabel })}`);
      }
    }
    assert.deepEqual(await run('directorTestErrors'), []);
  });

  await t.test('?state= overrides defaultState and D / [ / ] cycle unless typing in an input', async () => {
    await load(diffFile, { query: 'state=after' });
    const booted = await run('ArchifyDirector.state()');
    assert.equal(booted.current, 'after');
    assert.equal(await run(`document.documentElement.getAttribute('data-director-state')`), 'after');
    assert.equal((await pressedStates())[0].id, 'after');

    await key(']');
    await waitForFunction(`ArchifyDirector.state().current === 'before' && ArchifyDirector.state().settled === true`, 'wrap ] to before');
    await key('d');
    await waitForFunction(`ArchifyDirector.state().current === 'after' && ArchifyDirector.state().settled === true`, 'D to after');
    await key('[');
    await waitForFunction(`ArchifyDirector.state().current === 'before' && ArchifyDirector.state().settled === true`, '[ to before');
    await key('D');
    await waitForFunction(`ArchifyDirector.state().current === 'after' && ArchifyDirector.state().settled === true`, 'Shift D to after');

    for (const tag of ['input', 'textarea']) {
      const ignored = await run(`(() => {
        const current = ArchifyDirector.state().current;
        const field = document.createElement(${JSON.stringify(tag)});
        field.setAttribute('data-director-test-field', ${JSON.stringify(tag)});
        document.body.appendChild(field);
        field.focus();
        const active = document.activeElement === field;
        field.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true, cancelable: true }));
        field.dispatchEvent(new KeyboardEvent('keydown', { key: ']', bubbles: true, cancelable: true }));
        field.dispatchEvent(new KeyboardEvent('keydown', { key: '[', bubbles: true, cancelable: true }));
        return { active, current, next: ArchifyDirector.state().current, tag: ${JSON.stringify(tag)} };
      })()`);
      assert.equal(ignored.active, true, tag);
      assert.equal(ignored.next, ignored.current, JSON.stringify(ignored));
    }
    await run(`document.querySelector('[data-director-test-field]')?.blur()`);
    assert.deepEqual(await run('directorTestErrors'), []);
  });

  await t.test('rapid live goTo settles on the last state and Still / reduced-motion snaps with zero errors', async () => {
    await load(diffFile, { reducedMotion: false, motion: 'live' });
    await resetEvents();
    await run(`(() => {
      ArchifyDirector.goTo('after');
      ArchifyDirector.goTo('before');
      ArchifyDirector.goTo('after');
      ArchifyDirector.goTo('before');
      ArchifyDirector.goTo('after');
      return true;
    })()`);
    await waitForFunction(
      `ArchifyDirector.state().current === 'after' && ArchifyDirector.state().settled === true && ArchifyDirector.state().transitioning === false`,
      'interrupt settle after',
    );
    const live = await snapshotEvents();
    assert.equal(live.settled.at(-1)?.to, 'after', JSON.stringify(live));
    assert.deepEqual(live.errors, []);

    for (const row of [
      { name: 'data-motion still', reducedMotion: false, motion: 'still' },
      { name: 'prefers-reduced-motion', reducedMotion: true, motion: 'still' },
    ]) {
      await load(diffFile, { reducedMotion: row.reducedMotion, motion: row.motion });
      await resetEvents();
      const started = await run('performance.now()');
      await goTo('after');
      const events = await snapshotEvents();
      assert.equal(events.change.length, 1, row.name);
      assert.equal(events.settled.length, 1, row.name);
      assert.equal(events.change[0].instant, true, row.name);
      assert.equal(events.settled[0].instant, true, row.name);
      assert.ok(events.settled[0].t - events.change[0].t < 16, `${row.name} ${events.settled[0].t - events.change[0].t}`);
      assert.ok(events.settled[0].t - started < 50, `${row.name} wall`);
      const state = await run('ArchifyDirector.state()');
      assert.equal(state.current, 'after', row.name);
      assert.equal(state.settled, true, row.name);
      assert.equal(state.transitioning, false, row.name);
      assert.deepEqual(events.errors, [], row.name);
    }
  });
});
