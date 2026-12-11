import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileDirectorDocument } from '../archify/director/compile-states.mjs';
import { buildInteractiveStoryHtml } from '../archify/story/interactive-html.mjs';
import { compileInteractiveStory } from '../archify/story/interactive-plan.mjs';
import {
  createStoryBrowserSession,
  resolveStoryChrome,
  skipStoryChrome,
} from './helpers/interactive-story-browser.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chrome = resolveStoryChrome();
const SURFACES = [
  { name: 'stage', width: 1440, height: 900, view: 'stage' },
  { name: 'split', width: 1440, height: 900, view: 'split' },
  { name: 'dock', width: 1280, height: 800, view: 'dock' },
  { name: 'mobile', width: 390, height: 844, view: 'stage' },
];
const KEYS = {
  d: { key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 },
  D: { key: 'D', code: 'KeyD', windowsVirtualKeyCode: 68 },
  '[': { key: '[', code: 'BracketLeft', windowsVirtualKeyCode: 219 },
  ']': { key: ']', code: 'BracketRight', windowsVirtualKeyCode: 221 },
};
const DIRECTOR_BOOT = `(() => {
  window.directorTestErrors = [];
  window.directorEvents = { change: [], settled: [] };
  window.directorTransitionRafs = 0;
  addEventListener('error', e => directorTestErrors.push(e.message));
  addEventListener('unhandledrejection', e => directorTestErrors.push(String(e.reason)));
  const push = (bag, event) => bag.push({ from: event.detail?.from, to: event.detail?.to, instant: !!event.detail?.instant });
  document.addEventListener('archify:state-change', (event) => push(directorEvents.change, event));
  document.addEventListener('archify:state-settled', (event) => push(directorEvents.settled, event));
  const origRAF = requestAnimationFrame.bind(window);
  requestAnimationFrame = (cb) => {
    try { if (ArchifyDirector.state?.().transitioning) directorTransitionRafs += 1; } catch (_) {}
    return origRAF(cb);
  };
})();`;
const SHOT = `(() => {
  const box = (el) => el ? ((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }))(el.getBoundingClientRect()) : null;
  const vis = (el) => {
    if (!el || el.hidden) return null;
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden') return null;
    const r = box(el);
    return r && r.width > 0.5 && r.height > 0.5 ? r : null;
  };
  const overlap = (a, b) => {
    if (!a || !b) return 0;
    return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
      * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  };
  const nodeBox = (id) => {
    const el = document.querySelector('.diagram-container > svg [data-node-id="' + id + '"]');
    return vis(el && (el.querySelector('[data-animate="node"], rect, ellipse, circle') || el));
  };
  const finite = (n) => typeof n === 'number' && Number.isFinite(n);
  const boxOk = (r) => r && finite(r.x) && finite(r.y) && finite(r.width) && finite(r.height);
  const cam = ArchifyStory.state().camera || {};
  const director = ArchifyDirector.state();
  const boxes = ArchifyDirector.getStateBoxes(director.current);
  const pills = document.querySelector('[data-story-director-chrome] [role="tablist"]');
  const host = document.querySelector('[data-story-director-chrome]');
  const stage = document.querySelector('[data-story-stage]');
  const cardEl = document.querySelector('[data-story-card]');
  const replay = document.querySelector('[data-story-director-replay]');
  const summary = document.querySelector('[data-story-director-summary]');
  const panel = document.querySelector('[data-story-overlay="panel"]');
  const card = vis(cardEl);
  const panelBox = vis(panel);
  const mounted = (el, r) => ({
    connected: Boolean(el?.isConnected),
    inHost: Boolean(el && stage && el.parentNode === stage),
    visible: Boolean(r),
  });
  const hud = vis(document.querySelector('.diagram-nav')) || vis(document.querySelector('[data-view="reset"]'));
  return {
    layout: document.documentElement.getAttribute('data-story-layout'),
    directorGlobal: document.documentElement.getAttribute('data-director-global'),
    switcherVisible: Boolean(vis(document.querySelector('[data-director-switcher]'))),
    story: ArchifyStory.state(),
    director,
    goToCalls: (window.directorGoToCalls || []).slice(),
    events: { change: directorEvents.change.slice(), settled: directorEvents.settled.slice() },
    rafs: directorTransitionRafs,
    errors: directorTestErrors.concat(storyTestErrors),
    camera: { x: cam.x, y: cam.y, scale: cam.scale, mode: cam.mode },
    cameraFinite: finite(cam.x) && finite(cam.y) && finite(cam.scale) && cam.scale > 0
      && ![cam.x, cam.y, cam.scale].some((n) => n === Infinity || Number.isNaN(n)),
    boxesFinite: Boolean(boxes && Object.values(boxes.nodes || {}).every(boxOk) && Object.values(boxes.frames || {}).every(boxOk)),
    replay: replay ? { text: replay.textContent.trim(), visible: Boolean(vis(replay)) } : null,
    pills: pills ? {
      role: pills.getAttribute('role'),
      height: host.getBoundingClientRect().height,
      last: pills.lastElementChild?.textContent.trim(),
      options: [...document.querySelectorAll('[data-story-director-option]')].map((btn) => ({
        id: btn.getAttribute('data-story-director-option'),
        pressed: btn.getAttribute('aria-pressed') === 'true',
        shadow: getComputedStyle(btn).boxShadow,
      })),
    } : null,
    summary: summary ? { kind: summary.getAttribute('data-story-director-summary'), text: summary.textContent.trim() } : null,
    panel: {
      hidden: panel?.hidden ?? true,
      state: panel?.getAttribute('data-story-panel-state') || null,
      title: panel?.querySelector('.story-panel-title')?.textContent || '',
    },
    overlaps: { card: overlap(nodeBox('api'), card), hud: overlap(nodeBox('api'), hud), usersCard: overlap(nodeBox('users'), card), usersHud: overlap(nodeBox('users'), hud) },
    nodes: { api: nodeBox('api'), users: nodeBox('users') },
    stageMount: { card: mounted(cardEl, card), panel: mounted(panel, panelBox) },
    badgesVisible: [...document.querySelectorAll('[data-director-badge-layer], [data-director-badge]')]
      .filter((el) => vis(el)).length,
    sheet: (() => {
      const tabs = vis(document.querySelector('[data-story-director-chrome] [role="tablist"]'));
      const tab = document.querySelector('[data-story-director-option][aria-pressed="true"]')
        || document.querySelector('[data-story-director-option]');
      const tabBox = vis(tab);
      const hit = tabBox ? document.elementFromPoint(tabBox.left + tabBox.width / 2, tabBox.top + tabBox.height / 2) : null;
      return {
        overlap: overlap(tabs, panelBox),
        tabVisible: Boolean(tabBox),
        hittable: Boolean(hit && tab && (hit === tab || tab.contains(hit))),
        stacked: Boolean(document.querySelector('[data-story-sheet-stack]:not([hidden])')),
      };
    })(),
  };
})()`;

function arch(output, components, connections) {
  return {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Load path', output, quality_profile: 'standard' },
    components,
    connections,
    boundaries: [],
  };
}
function n(id, type, label, pos, extras = {}) {
  return { id, type, label, pos, size: [130, 60], ...extras };
}
function panel(title, value) {
  return { type: 'data', title, rows: [{ key: 'rps', value }] };
}
function step(id, title, fields) {
  return { id, view: 'arch', title, body: title, focus: ['api'], highlight: ['api'], state: 'after', ...fields };
}

const CORE = [
  n('users', 'external', 'Users', [40, 180]),
  n('lb', 'cloud', 'Load Balancer', [250, 180]),
  n('api', 'backend', 'API Server', [460, 180]),
];
const CORE_EDGES = [
  { id: 'https', from: 'users', to: 'lb', label: 'HTTPS' },
  { id: 'lb-api', from: 'lb', to: 'api' },
];
const BEFORE = arch('before.html', [
  ...CORE,
  n('db', 'database', 'PostgreSQL', [670, 180]),
  n('cache', 'database', 'Cache', [460, 40]),
], [...CORE_EDGES, { id: 'sql', from: 'api', to: 'db', label: 'SQL' }, { id: 'session', from: 'api', to: 'cache', label: 'cache', fromSide: 'top', toSide: 'bottom' }]);
const AFTER = arch('after.html', [
  n('users', 'external', 'Users', [40, 180]),
  n('cdn', 'cloud', 'CDN', [250, 40]),
  n('lb', 'cloud', 'Load Balancer', [250, 220]),
  n('api', 'backend', 'API Gateway', [500, 180]),
  n('db', 'database', 'PostgreSQL', [740, 240]),
], [...CORE_EDGES, { id: 'sql', from: 'api', to: 'db', label: 'SQL :5432' }, { id: 'static', from: 'users', to: 'cdn', label: 'static', variant: 'dashed', fromSide: 'top', toSide: 'left' }]);
const DIFF_STEPS = [
  step('intro', 'Before the cutover', { focus: ['users'], highlight: ['users'], state: 'before' }),
  step('tight', 'Cut over the API', {
    switchOptions: ['before', 'after'],
    transition: 'standard',
    statePanels: { before: panel('Before load', '80'), after: panel('After load', '240') },
    camera: { frame: 'tight' },
  }),
  step('balanced', 'Keep users in view', { camera: { frame: 'balanced', keepInView: ['users'] } }),
  step('wide', 'Widen the path', { camera: { frame: 'wide' } }),
  step('overview', 'See the whole path', { camera: { frame: 'overview' }, focus: undefined, highlight: undefined }),
];

function option(id, label, summary, extraNode, extraEdge) {
  const components = [...CORE];
  const connections = [...CORE_EDGES];
  if (extraNode) components.push(extraNode);
  if (extraEdge) connections.push(extraEdge);
  return { id, label, summary, metrics: { rps: id === 'option-a' ? '100' : id === 'option-b' ? '180' : '220' }, diagram: arch(`${id}.html`, components, connections) };
}

function storySpec(steps, diagram, extras = {}) {
  return {
    schema_version: 1,
    kind: 'story-choreography',
    id: 'qaStoryCamera',
    title: 'Story director camera QA',
    layout: 'stage',
    ...(extras.showGlobalSwitcher !== undefined ? { showGlobalSwitcher: extras.showGlobalSwitcher } : {}),
    views: [{ id: 'arch', type: 'architecture', diagram }],
    steps,
  };
}

function wrapStory(html, payload, diagram, steps, extras = {}) {
  const { document } = compileInteractiveStory(storySpec(steps, diagram, extras), {
    directorPayload: payload,
    layout: 'stage',
  });
  return { html: buildInteractiveStoryHtml(html, document), document };
}

test('PR 2C Story lockstep, inline director chrome, and 2D camera', {
  skip: skipStoryChrome(chrome),
}, async (t) => {
  const scratch = createScratchDirectory(path.join(os.tmpdir(), 'archify-director-story-camera-'));
  const diff = await compileDirectorDocument({
    version: 1, mode: 'diff', defaultState: 'before', title: 'Load path',
    states: [{ id: 'before', label: 'Before', diagram: BEFORE }, { id: 'after', label: 'After', diagram: AFTER }],
  }, { repoRoot, quality: 'standard' });
  const switched = await compileDirectorDocument({
    version: 1, mode: 'switch', defaultState: 'option-a', title: 'Options',
    states: [
      option('option-a', 'Option A', 'Keep HTTPS through the load balancer.'),
      option('option-b', 'Option B', 'Add Redis beside the API.', n('cache', 'database', 'Redis', [460, 40]), { id: 'api-cache', from: 'api', to: 'cache', label: 'cache', fromSide: 'top', toSide: 'bottom' }),
      option('option-c', 'Option C', 'Fan out jobs to a worker.', n('worker', 'backend', 'Worker', [670, 160]), { id: 'api-worker', from: 'api', to: 'worker', label: 'jobs' }),
    ],
  }, { repoRoot, quality: 'standard' });
  const diffStory = wrapStory(diff.html, diff.payload, BEFORE, DIFF_STEPS);
  const globalStory = wrapStory(diff.html, diff.payload, BEFORE, DIFF_STEPS, { showGlobalSwitcher: true });
  const switchStory = wrapStory(switched.html, switched.payload, option('option-a', 'Option A', 'Keep HTTPS through the load balancer.').diagram, [{
    ...step('choose', 'Pick a topology', { state: 'option-a', switchOptions: ['option-a', 'option-b', 'option-c'] }),
    statePanels: {
      'option-a': panel('Option A load', '100'),
      'option-b': panel('Option B load', '180'),
      'option-c': panel('Option C load', '220'),
    },
  }]);
  const diffFile = path.join(scratch, 'diff.html');
  const globalFile = path.join(scratch, 'global.html');
  const switchFile = path.join(scratch, 'switch.html');
  fs.writeFileSync(diffFile, diffStory.html);
  fs.writeFileSync(globalFile, globalStory.html);
  fs.writeFileSync(switchFile, switchStory.html);
  assert.equal(diffStory.document.showGlobalSwitcher, false);
  assert.equal(globalStory.document.showGlobalSwitcher, true);
  assert.deepEqual(diffStory.document.steps[2].camera, { frame: 'balanced', keepInView: ['users'] });

  const session = await createStoryBrowserSession(chrome);
  t.after(() => session.browser.close());
  const { run, clickDom, wait, send } = session;
  await send('Page.addScriptToEvaluateOnNewDocument', { source: DIRECTOR_BOOT });

  async function load(file, { width = 1440, height = 900, reducedMotion = true, layout } = {}) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 720 });
    await send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' },
      { name: 'prefers-color-scheme', value: 'dark' },
    ] });
    const loaded = session.browser.cdp.waitFor('Page.loadEventFired', session.session);
    const params = new URLSearchParams({ theme: 'dark', storyt: String(Date.now()) });
    if (layout) params.set('layout', layout);
    const navigated = await send('Page.navigate', { url: `${pathToFileURL(file).href}?${params}` });
    assert.equal(navigated.errorText, undefined, navigated.errorText);
    await loaded;
    await run('document.fonts.ready');
    await wait(
      `document.documentElement.getAttribute('data-story-ready') === 'true' && ArchifyStory.state().stepCount > 0 && document.documentElement.getAttribute('data-director-ready') === 'true' && ArchifyDirector.state().settled === true`,
      'story+director boot',
    );
    await run(`(async () => {
      if (Archify.viewerChromeLayout?.whenStable) await Archify.viewerChromeLayout.whenStable();
      if (Archify.readerLayout?.whenStable) await Archify.readerLayout.whenStable();
    })()`);
    await run(`document.documentElement.setAttribute('data-motion', 'still')`);
    await run(`(() => {
      directorEvents.change.length = 0; directorEvents.settled.length = 0; directorTransitionRafs = 0;
      window.directorGoToCalls = [];
      const orig = ArchifyDirector.goTo.bind(ArchifyDirector);
      ArchifyDirector.goTo = (id, options) => {
        directorGoToCalls.push({ id, transition: options?.transition, instant: !!options?.instant, replay: !!options?.replay });
        return orig(id, options);
      };
      return true;
    })()`);
    await wait('ArchifyStory.state().cameraSettled === true', 'boot camera');
    assert.deepEqual(await run('directorTestErrors.concat(storyTestErrors)'), []);
  }

  async function goTo(index, description) {
    assert.equal(await run(`ArchifyStory.goTo(${index})`), true, description);
    await wait(`ArchifyStory.state().step === ${index} && ArchifyStory.state().cameraSettled === true && ArchifyDirector.state().settled === true && ArchifyDirector.state().transitioning === false`, description);
  }
  async function shot() { return run(SHOT); }
  async function setView(view) {
    const current = await run(`document.documentElement.getAttribute('data-story-view') || 'stage'`);
    if (current === view) return;
    assert.equal(await run(`ArchifyStory.setView(${JSON.stringify(view)})`), true, `setView ${view}`);
    await wait(`document.documentElement.getAttribute('data-story-view') === ${JSON.stringify(view)} && ArchifyStory.state().cameraSettled === true`, `view ${view}`);
  }
  async function key(name) {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...KEYS[name] });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...KEYS[name] });
  }
  async function clickOptionSync(id) {
    const selector = `[data-story-director-option="${id}"]`;
    return run(`new Promise((resolve, reject) => {
      const onChange = (event) => {
        document.removeEventListener('archify:state-change', onChange);
        const panel = document.querySelector('[data-story-overlay="panel"]');
        resolve({
          to: event.detail && event.detail.to,
          panelState: panel && panel.getAttribute('data-story-panel-state'),
          panelTitle: panel && (panel.querySelector('.story-panel-title')?.textContent || ''),
        });
      };
      document.addEventListener('archify:state-change', onChange);
      const btn = document.querySelector(${JSON.stringify(selector)});
      if (!btn) {
        document.removeEventListener('archify:state-change', onChange);
        reject(new Error(${JSON.stringify(`missing option ${id}`)}));
        return;
      }
      btn.click();
    })`);
  }

  await t.test('lockstep goTo + getStateBoxes, and Still / reduced-motion snap', async () => {
    await load(diffFile);
    const boot = await shot();
    assert.equal(boot.story.step, 0);
    assert.equal(boot.director.current, 'before');
    assert.equal(boot.boxesFinite, true);
    await goTo(1, 'enter switchOptions step');
    const after = await shot();
    assert.equal(after.director.current, 'after');
    assert.equal(after.story.directorState, 'after');
    assert.equal(after.goToCalls.at(-1)?.id, 'after');
    assert.equal(after.goToCalls.at(-1)?.transition, 'standard');
    assert.equal(after.events.change.at(-1)?.to, 'after');
    assert.equal(after.events.settled.at(-1)?.to, 'after');
    assert.equal(after.cameraFinite, true);
    assert.equal(after.boxesFinite, true);
    assert.ok(after.nodes.api);
    assert.equal(after.badgesVisible, 0);
    assert.deepEqual(after.errors, []);

    for (const row of [
      { name: 'Still', reducedMotion: false, motion: 'still' },
      { name: 'prefers-reduced-motion', reducedMotion: true, motion: 'still' },
    ]) {
      await load(diffFile, { reducedMotion: row.reducedMotion });
      await goTo(1, row.name);
      const view = await shot();
      assert.equal(view.goToCalls.at(-1)?.instant, true, row.name);
      assert.equal(view.events.change.at(-1)?.instant, true, row.name);
      assert.equal(view.events.settled.at(-1)?.instant, true, row.name);
      assert.equal(view.director.settled, true, row.name);
      assert.equal(view.director.transitioning, false, row.name);
      assert.equal(view.rafs, 0, row.name);
      assert.deepEqual(view.errors, [], row.name);
    }
  });

  await t.test('never double-chrome; Replay, pill bar, panel swap, and D/[ /] keys', async () => {
    await load(diffFile);
    const hidden = await shot();
    assert.equal(hidden.layout, 'stage');
    assert.equal(hidden.switcherVisible, false);
    assert.notEqual(hidden.directorGlobal, 'true');
    assert.equal(hidden.replay?.visible, true);
    assert.equal(hidden.replay?.text, '↻ Replay');
    await clickDom('[data-story-director-replay]');
    await wait(`ArchifyDirector.state().current === 'before' && ArchifyDirector.state().settled === true && ArchifyStory.state().cameraSettled === true`, 'Replay');
    assert.equal((await shot()).goToCalls.at(-1)?.replay, true);

    await load(globalFile);
    const shown = await shot();
    assert.equal(shown.switcherVisible, true);
    assert.equal(shown.directorGlobal, 'true');

    for (const surface of SURFACES) {
      await load(diffFile, { width: surface.width, height: surface.height, layout: surface.view });
      await goTo(1, `${surface.name} switch`);
      await setView(surface.view);
      const view = await shot();
      assert.equal(view.pills?.role, 'tablist', surface.name);
      assert.ok(view.pills.height <= 88, `${surface.name} ${view.pills.height}`);
      assert.equal(view.pills.last, '↻', surface.name);
      assert.deepEqual(view.pills.options.map((opt) => opt.id), ['before', 'after'], surface.name);
      assert.equal(view.pills.options.find((opt) => opt.pressed)?.id, 'after', surface.name);
      assert.equal(view.summary?.kind, 'diff', surface.name);
      assert.match(view.summary?.text || '', /\+\s+\d+\s+added/, surface.name);
      assert.match(view.summary?.text || '', /~\s+\d+\s+moved/, surface.name);
      assert.match(view.summary?.text || '', /−\s+\d+\s+removed/, surface.name);
      assert.equal(view.panel.hidden, false, surface.name);
      assert.equal(view.panel.title, 'After load', surface.name);
      assert.equal(view.badgesVisible, 0, `${surface.name} badges`);
      if (surface.name === 'mobile') {
        assert.deepEqual(
          { overlap: view.sheet.overlap, tabVisible: view.sheet.tabVisible, hittable: view.sheet.hittable, stacked: view.sheet.stacked },
          { overlap: 0, tabVisible: true, hittable: true, stacked: true },
          'mobile sheet',
        );
      }
      const swapped = await clickOptionSync('before');
      assert.deepEqual(
        { to: swapped.to, panelState: swapped.panelState, panelTitle: swapped.panelTitle },
        { to: 'before', panelState: 'before', panelTitle: 'Before load' },
        `${surface.name} sync panel`,
      );
      await wait(`ArchifyDirector.state().current === 'before' && ArchifyStory.state().cameraSettled === true`, `${surface.name} Before`);
      const before = await shot();
      assert.equal(before.panel.title, 'Before load', surface.name);
      assert.equal(before.switcherVisible, false, surface.name);
      assert.equal(before.badgesVisible, 0, `${surface.name} badges after`);
      if (surface.name === 'mobile') {
        assert.deepEqual(
          { overlap: before.sheet.overlap, hittable: before.sheet.hittable },
          { overlap: 0, hittable: true },
          'mobile sheet after',
        );
      }
      assert.deepEqual(before.errors, [], surface.name);
    }

    await load(diffFile, { width: 1440, height: 900 });
    await goTo(1, 'layout remount');
    for (const via of ['split', 'dock']) {
      await setView(via);
      await setView('stage');
      const back = await shot();
      assert.deepEqual(
        back.stageMount,
        { card: { connected: true, inHost: true, visible: true }, panel: { connected: true, inHost: true, visible: true } },
        `${via}→stage`,
      );
      assert.equal(back.panel.hidden, false, `${via}→stage panel`);
      assert.equal(back.panel.title, 'After load', `${via}→stage title`);
      assert.equal(back.pills?.role, 'tablist', `${via}→stage tabs`);
    }
    assert.equal((await clickOptionSync('before')).panelTitle, 'Before load', 'remount functional');

    await load(switchFile);
    const first = await shot();
    assert.equal(first.pills?.role, 'tablist');
    assert.ok(first.pills.height <= 88);
    assert.equal(first.pills.last, '↻');
    assert.equal(first.summary?.kind, 'switch');
    assert.match(first.summary?.text || '', /load balancer/i);
    assert.match(first.summary?.text || '', /rps:\s*100/i);
    assert.notEqual(first.pills.options.find((opt) => opt.pressed)?.shadow, 'none');
    await clickDom('[data-story-director-option="option-b"]');
    await wait(`ArchifyDirector.state().current === 'option-b' && ArchifyStory.state().cameraSettled === true`, 'Option B');
    const optionB = await shot();
    assert.equal(optionB.panel.title, 'Option B load');
    assert.match(optionB.summary?.text || '', /Redis/);

    await load(diffFile);
    await goTo(1, 'keys');
    await key('d');
    await wait(`ArchifyDirector.state().current === 'before' && ArchifyDirector.state().settled === true`, 'D cycles');
    await key(']');
    await wait('ArchifyStory.state().step === 2', '] next');
    await key('[');
    await wait('ArchifyStory.state().step === 1', '[ prev');
    await goTo(0, 'replay key');
    await run('directorGoToCalls.length = 0');
    await key('D');
    await wait(`ArchifyDirector.state().current === 'before' && ArchifyDirector.state().settled === true`, 'D replays');
    assert.equal((await shot()).goToCalls.at(-1)?.replay, true);
    for (const tag of ['input', 'textarea']) {
      const ignored = await run(`(() => {
        const step = ArchifyStory.state().step, current = ArchifyDirector.state().current;
        const field = document.createElement(${JSON.stringify(tag)});
        document.body.appendChild(field);
        field.focus();
        for (const key of ['d', ']', '[']) field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        return { active: document.activeElement === field, step, nextStep: ArchifyStory.state().step, current, next: ArchifyDirector.state().current };
      })()`);
      assert.equal(ignored.active, true, tag);
      assert.equal(ignored.nextStep, ignored.step, tag);
      assert.equal(ignored.next, ignored.current, tag);
    }
    assert.deepEqual(await run('directorTestErrors.concat(storyTestErrors)'), []);
  });

  await t.test('frame modes, keepInView, and held pan/zoom across Story surfaces', async () => {
    for (const surface of SURFACES) {
      await load(diffFile, { width: surface.width, height: surface.height, layout: surface.view });
      await setView(surface.view);
      const scales = [];
      for (const [index, frame] of [[1, 'tight'], [2, 'balanced'], [3, 'wide'], [4, 'overview']]) {
        await goTo(index, `${surface.name} ${frame}`);
        const view = await shot();
        const label = `${surface.name} ${frame}`;
        assert.equal(view.cameraFinite, true, label);
        assert.equal(view.boxesFinite, true, label);
        assert.equal(view.overlaps.card, 0, `${label} card ${view.overlaps.card}`);
        assert.equal(view.overlaps.hud, 0, `${label} HUD`);
        if (frame !== 'overview') {
          assert.ok(view.nodes.api, label);
          if (surface.name === 'mobile') assert.ok(view.camera.scale >= 0.72, `${label} ${view.camera.scale}`);
        }
        if (frame === 'balanced') {
          assert.ok(view.nodes.users, `${label} keepInView`);
          assert.equal(view.overlaps.usersCard, 0, `${label} users/card`);
          assert.equal(view.overlaps.usersHud, 0, `${label} users/HUD`);
        }
        scales.push(view.camera.scale);
        assert.equal(view.badgesVisible, 0, `${label} badges`);
        assert.deepEqual(view.errors, [], label);
      }
      const [tight, balanced, wide, overview] = scales;
      assert.ok(new Set(scales.map((scale) => Number(scale.toFixed(4)))).size >= 3, `${surface.name} ${scales}`);
      assert.ok(tight >= Math.max(balanced, wide, overview) - 1e-6, `${surface.name} tight max ${scales}`);
      assert.ok(overview <= Math.min(tight, balanced, wide) + 1e-6, `${surface.name} overview min ${scales}`);
      if (surface.name !== 'mobile') {
        assert.ok(tight >= balanced - 1e-6, `${surface.name} tight/balanced ${scales}`);
        assert.ok(balanced >= wide - 1e-6, `${surface.name} balanced/wide ${scales}`);
        assert.ok(overview <= wide + 1e-6, `${surface.name} overview/wide ${scales}`);
      }
    }

    await load(diffFile);
    await goTo(2, 'before pan');
    const before = await shot();
    await run('Archify.view.zoomIn()');
    await wait(`Archify.view.state().mode === 'manual' && Archify.view.settled()`, 'manual zoom');
    const held = await shot();
    assert.equal(held.camera.mode, 'manual');
    assert.notEqual(held.camera.scale, before.camera.scale);
    await wait(`Archify.view.state().scale === ${JSON.stringify(held.camera.scale)} && ArchifyStory.state().step === 2`, 'hold');
    const stillHeld = await shot();
    assert.equal(stillHeld.camera.scale, held.camera.scale);
    assert.equal(stillHeld.camera.x, held.camera.x);
    await goTo(3, 'next step releases');
    assert.notEqual((await shot()).camera.scale, held.camera.scale);
    await run('Archify.view.zoomIn()');
    await wait(`Archify.view.state().mode === 'manual' && Archify.view.settled()`, 'manual before replay');
    const beforeReplay = await shot();
    await clickDom('[data-story-director-replay]');
    await wait(`ArchifyDirector.state().settled === true && ArchifyStory.state().cameraSettled === true`, 'Replay reframes');
    const replayed = await shot();
    assert.notDeepEqual(
      { x: replayed.camera.x, y: replayed.camera.y, scale: replayed.camera.scale },
      { x: beforeReplay.camera.x, y: beforeReplay.camera.y, scale: beforeReplay.camera.scale },
    );
    await run('Archify.view.zoomIn()');
    await wait(`Archify.view.state().mode === 'manual' && Archify.view.settled()`, 'manual before reset');
    await run('Archify.view.reset()');
    await wait(`Archify.view.state().mode !== 'manual' && Archify.view.settled()`, 'reset');
    assert.notEqual((await shot()).camera.mode, 'manual');
    assert.deepEqual(await run('directorTestErrors.concat(storyTestErrors)'), []);
  });
});
