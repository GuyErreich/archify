import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileDirectorDocument } from '../archify/director/compile-states.mjs';
import { ChromeVisualBrowser, findChrome } from '../archify/bin/visual-check.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chromeConfigured = Object.prototype.hasOwnProperty.call(process.env, 'ARCHIFY_CHROME');
const chrome = chromeConfigured ? findChrome() : null;
if (chromeConfigured && !chrome) {
  throw new Error(`ARCHIFY_CHROME does not resolve to an executable browser: ${process.env.ARCHIFY_CHROME}`);
}

const BOOT = `(() => {
  window.directorTestErrors = [];
  addEventListener('error', e => directorTestErrors.push(e.message));
  addEventListener('unhandledrejection', e => directorTestErrors.push(String(e.reason)));
  window.directorWait = (predicate, description) => new Promise((resolve, reject) => {
    const start = performance.now();
    const sample = () => {
      try { if (predicate()) return resolve(true); } catch (error) {
        if (performance.now() - start > 10000) return reject(error);
      }
      if (performance.now() - start > 10000) {
        return reject(new Error(description + ' timed out; ' + JSON.stringify({
          ready: document.documentElement.getAttribute('data-director-ready'),
          state: window.ArchifyDirector && ArchifyDirector.state(),
          errors: directorTestErrors,
        })));
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  window.__legendSnap = (event) => {
    const expected = {};
    const state = JSON.parse(document.getElementById('archify-states-data').textContent).states.find((row) => row.id === event.detail.to);
    for (const node of Object.values(state.nodes)) {
      const kind = node.kind || 'neutral';
      expected[kind] = (expected[kind] || 0) + 1;
    }
    const read = (sel) => Object.fromEntries([...document.querySelectorAll(sel)].map((el) => [el.getAttribute('data-legend-kind'), Number(el.getAttribute('data-legend-count') || 0)]));
    const canvas = [...document.querySelectorAll('svg [data-legend-kind]')].find((el) => el.getAttribute('data-legend-kind') === 'messagebus');
    const pill = [...document.querySelectorAll('.diagram-legend-bar [data-legend-kind]')].find((el) => el.getAttribute('data-legend-kind') === 'messagebus');
    return {
      to: event.detail.to, expected,
      canvas: read('svg [data-legend] [data-legend-kind]'),
      bar: read('.diagram-legend-bar [data-legend-kind]'),
      messagebus: {
        canvasRole: canvas ? canvas.getAttribute('role') : null,
        canvasCount: canvas ? Number(canvas.getAttribute('data-legend-count') || 0) : null,
        pillDisabled: pill ? pill.disabled : null,
        pillCount: pill ? Number(pill.getAttribute('data-legend-count') || 0) : null,
      },
    };
  };
})();`;

const STATES = ['monolith', 'cache-queue', 'edge'];
const n = (id, type, label, pos) => ({ id, type, label, pos, size: [130, 60] });
const arch = (output, components, connections) => ({
  schema_version: 1, diagram_type: 'architecture', boundaries: [], components, connections,
  meta: { title: 'Edge evolution', output, quality_profile: 'standard', legend: { mode: 'all' } },
});
const CORE = [n('users', 'external', 'Users', [40, 180]), n('api', 'backend', 'API', [280, 180]), n('db', 'database', 'PostgreSQL', [520, 180])];
const CORE_EDGES = [{ id: 'https', from: 'users', to: 'api', label: 'HTTPS' }, { id: 'sql', from: 'api', to: 'db', label: 'SQL' }];

test('Director mobile Live chrome suppresses inactive pulses and keeps legend/toolbar honest', {
  skip: chrome ? false : 'Set ARCHIFY_CHROME for the real-browser director mobile Live check.',
}, async (t) => {
  const scratch = createScratchDirectory(path.join(os.tmpdir(), 'archify-director-mobile-live-'));
  const compiled = await compileDirectorDocument({
    version: 1, mode: 'switch', defaultState: 'cache-queue', title: 'Edge evolution',
    states: [
      { id: 'monolith', label: 'Monolith', diagram: arch('monolith.html', CORE, CORE_EDGES) },
      { id: 'cache-queue', label: 'Add Cache & Queue', diagram: arch('cache-queue.html', [
        ...CORE, n('cache', 'database', 'Cache', [280, 40]), n('queue', 'messagebus', 'Queue', [520, 40]), n('worker', 'backend', 'Worker', [760, 40]),
      ], [...CORE_EDGES,
        { id: 'api-cache', from: 'api', to: 'cache', label: 'cache', variant: 'dashed', fromSide: 'top', toSide: 'bottom' },
        { id: 'api-queue', from: 'api', to: 'queue', label: 'jobs', variant: 'dashed', fromSide: 'top', toSide: 'bottom' },
        { id: 'queue-worker', from: 'queue', to: 'worker', label: 'work', variant: 'dashed' },
      ]) },
      { id: 'edge', label: 'Consolidated Edge', diagram: arch('edge.html', [
        n('users', 'external', 'Users', [40, 40]), n('cdn', 'cloud', 'Edge CDN', [280, 40]),
        n('api', 'backend', 'API', [520, 220]), n('db', 'database', 'PostgreSQL', [760, 360]),
      ], [
        { id: 'users-cdn', from: 'users', to: 'cdn', label: 'HTTPS' },
        { id: 'cdn-api', from: 'cdn', to: 'api', label: 'origin' },
        { id: 'sql', from: 'api', to: 'db', label: 'SQL' },
      ]) },
    ],
  }, { repoRoot, quality: 'standard' });
  const file = path.join(scratch, 'director.html');
  fs.writeFileSync(file, compiled.html);
  assert.deepEqual(compiled.payload.states.map((state) => state.id), STATES);

  const browser = new ChromeVisualBrowser(chrome);
  t.after(() => browser.close());
  const session = await browser.sessionPromise;
  const send = (method, params = {}) => browser.cdp.send(method, params, session, 30000);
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
  const waitFor = (expression, description) => run(`directorWait(() => (${expression}), ${JSON.stringify(description)})`);
  async function emulate(reducedMotion, { hover = 'hover', pointer = 'fine' } = {}) {
    await send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' },
      { name: 'prefers-color-scheme', value: 'dark' },
      { name: 'hover', value: hover },
      { name: 'pointer', value: pointer },
    ] });
  }
  async function load({ width = 1440, height = 900, reducedMotion = false, motion = 'live' } = {}) {
    await send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    await send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: width < 640, screenWidth: width, screenHeight: height,
    });
    await send('Emulation.setTouchEmulationEnabled', { enabled: width < 640 }).catch(() => {});
    await emulate(reducedMotion, width < 640 ? { hover: 'none', pointer: 'coarse' } : { hover: 'hover', pointer: 'fine' });
    const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
    const navigated = await send('Page.navigate', { url: `${pathToFileURL(file).href}?theme=dark&t=${Date.now()}` });
    assert.equal(navigated.errorText, undefined, navigated.errorText);
    await loaded;
    await run('document.fonts.ready');
    await run(`(async () => {
      if (Archify.viewerChromeLayout?.whenStable) await Archify.viewerChromeLayout.whenStable();
      if (Archify.readerLayout?.whenStable) await Archify.readerLayout.whenStable();
    })()`);
    await waitFor(`document.documentElement.getAttribute('data-director-ready') === 'true' && ArchifyDirector.state().settled === true`, 'boot');
    if (motion === 'live') {
      await run(`Archify.motionGovernor?.resume?.()`);
      await waitFor(`document.documentElement.getAttribute('data-motion') === 'live' && document.querySelectorAll('[data-ambient-flow-overlay]').length > 0 && ArchifyDirector.state().settled === true`, 'live overlays');
    } else {
      await run(`document.documentElement.setAttribute('data-motion', 'still')`);
    }
    assert.equal(await run(`document.documentElement.getAttribute('data-theme')`), 'dark');
    assert.deepEqual(await run('directorTestErrors'), []);
  }
  async function goTo(id) {
    const result = await run(`(() => {
      let snap = null;
      const onChange = (event) => { snap = window.__legendSnap(event); };
      document.addEventListener('archify:state-change', onChange);
      const moved = ArchifyDirector.goTo(${JSON.stringify(id)});
      document.removeEventListener('archify:state-change', onChange);
      return { moved, snap };
    })()`);
    assert.equal(result.moved, true, `goTo(${id})`);
    await waitFor(`ArchifyDirector.state().current === ${JSON.stringify(id)} && ArchifyDirector.state().settled && !ArchifyDirector.state().transitioning`, `settle ${id}`);
    return result.snap;
  }
  async function captureGoTo(id) {
    await run(`(() => {
      const orig = requestAnimationFrame.bind(window);
      const frames = window.__directorFrames = [];
      requestAnimationFrame = (cb) => orig((now) => {
        const result = cb(now);
        if (ArchifyDirector.state().transitioning) {
          const svg = document.querySelector('.diagram-container > svg');
          const cam = Archify.view?.state();
          const phase = (name) => [...document.querySelectorAll('[data-director-el][data-director-phase="' + name + '"]')];
          const paint = (el) => ({
            hidden: el.getAttribute('data-director-hidden') === 'true',
            display: getComputedStyle(el).display,
            opacity: Number(getComputedStyle(el).opacity),
          });
          frames.push({
            transitioning: true, settled: ArchifyDirector.state().settled,
            transform: svg?.style.transform || getComputedStyle(svg).transform || '',
            camera: cam,
            exit: phase('exit').map(paint),
            enter: phase('enter').map(paint),
          });
        }
        return result;
      });
      window.__restoreDirectorRaf = () => { requestAnimationFrame = orig; };
    })()`);
    const snap = await goTo(id);
    const frames = await run(`(() => { window.__restoreDirectorRaf(); return window.__directorFrames.slice(); })()`);
    return { frames, snap };
  }
  const livePulseReady = `[...document.querySelectorAll('.ambient-edge-flow')].some((el) => {
    if (el.classList.contains('director-flow-hidden') || getComputedStyle(el).display === 'none') return false;
    const anims = el.getAnimations();
    return anims.length > 0 && anims.some((a) => a.startTime != null);
  })`;
  const pulseEpochReport = `(() => {
    const current = ArchifyDirector.state().current;
    const extraData = (el) => [...el.attributes].map((a) => a.name).filter((name) => name.startsWith('data-') && name !== 'data-ambient-flow-overlay' && name !== 'data-tree-ancestors');
    const rows = [...document.querySelectorAll('.ambient-edge-flow')].map((el) => {
      const source = el.__archifySourceEdge || el.previousElementSibling;
      const from = source?.getAttribute?.('data-edge-from') || '', to = source?.getAttribute?.('data-edge-to') || '';
      const states = (source?.getAttribute?.('data-director-states') || '').split(/\\s+/).filter(Boolean);
      const s = getComputedStyle(el), host = el.parentElement && getComputedStyle(el.parentElement);
      const hidden = el.classList.contains('director-flow-hidden') || s.display === 'none' || !!(host && (host.display === 'none' || host.visibility === 'hidden'));
      const inactive = states.length > 0 && !states.includes(current);
      const anims = el.getAnimations();
      return {
        hop: from + '->' + to, extraData: extraData(el), hidden, inactive, play: s.animationPlayState,
        running: anims.filter((a) => a.playState === 'running').length,
        starts: anims.map((a) => Number(a.startTime)).filter((t) => Number.isFinite(t)),
      };
    });
    const active = rows.filter((row) => !row.hidden && !row.inactive);
    const starts = active.flatMap((row) => row.starts);
    return {
      current, timeline: document.timeline.currentTime, rows, active: active.length,
      min: starts.length ? Math.min(...starts) : null, max: starts.length ? Math.max(...starts) : null,
      spread: starts.length ? Math.max(...starts) - Math.min(...starts) : Infinity,
    };
  })()`;
  const relayHopReport = `(() => {
    const seconds = (el, name) => parseFloat(getComputedStyle(el).getPropertyValue(name));
    const hop = (from, to) => {
      const edge = [...document.querySelectorAll('[data-director-el="edge"]')].find((el) =>
        el.getAttribute('data-edge-from') === from && el.getAttribute('data-edge-to') === to
        && el.getAttribute('data-director-hidden') !== 'true');
      if (!edge) return null;
      let head = null, ripple = null;
      for (let s = edge.nextElementSibling; s && s.hasAttribute('data-ambient-flow-overlay'); s = s.nextElementSibling) {
        if (s.classList.contains('ambient-flow-head') && !s.classList.contains('packet')) head = s;
        if (s.classList.contains('ambient-flow-ripple')) ripple = s;
      }
      const delay = seconds(head, '--flow-delay'), land = seconds(ripple, '--flow-delay');
      return { from, to, delay, land, travel: land - delay };
    };
    return { 'users->cdn': hop('users', 'cdn'), 'cdn->api': hop('cdn', 'api'), 'api->db': hop('api', 'db'), 'users->api': hop('users', 'api') };
  })()`;
  async function settleTo(id) {
    const result = await run(`(async () => {
      const settled = new Promise((resolve) => {
        const on = (event) => {
          if (event.detail && event.detail.to === ${JSON.stringify(id)}) {
            document.removeEventListener('archify:state-settled', on);
            resolve(event.detail);
          }
        };
        document.addEventListener('archify:state-settled', on);
      });
      return { moved: ArchifyDirector.goTo(${JSON.stringify(id)}), detail: await settled, state: ArchifyDirector.state() };
    })()`);
    assert.equal(result.moved && result.detail.to === id && result.state.current === id && result.state.settled, true, `settle ${id}`);
    return result;
  }
  function assertEpoch(report, baseline, hops, name) {
    assert.ok(report.active >= 1, `${name} active ${report.active}`);
    assert.ok(report.spread <= 1, `${name} spread ${report.spread} ${report.min}..${report.max} tl=${report.timeline}`);
    assert.ok(Math.abs(report.min - baseline) <= 1, `${name} epoch ${report.min} vs ${baseline} tl=${report.timeline}`);
    const visible = new Set(report.rows.filter((row) => !row.hidden && !row.inactive).map((row) => row.hop));
    for (const hop of hops) assert.ok(visible.has(hop), `${name} missing ${hop} ${[...visible]}`);
    for (const row of report.rows) {
      assert.deepEqual(row.extraData, [], `${name} attrs ${JSON.stringify(row)}`);
      if (row.hidden || row.inactive) {
        assert.equal(row.hidden, true, `${name} hidden ${JSON.stringify(row)}`);
        assert.ok(row.play === 'paused' || row.hidden, `${name} paused ${JSON.stringify(row)}`);
      } else {
        assert.ok(row.running > 0 && row.starts.length > 0, `${name} run ${JSON.stringify(row)}`);
      }
    }
  }
  async function snapGoTo(id) {
    return run(`(() => {
      const originalRaf = requestAnimationFrame; let scheduled = 0; let snap = null;
      requestAnimationFrame = function (cb) {
        if (ArchifyDirector.state().transitioning) scheduled += 1;
        return originalRaf.call(this, cb);
      };
      const onChange = (event) => { snap = window.__legendSnap(event); };
      document.addEventListener('archify:state-change', onChange);
      try {
        const moved = ArchifyDirector.goTo(${JSON.stringify(id)});
        return { moved, state: ArchifyDirector.state(), errors: directorTestErrors.slice(), rafScheduled: scheduled, instant: true, snap };
      } finally {
        document.removeEventListener('archify:state-change', onChange);
        requestAnimationFrame = originalRaf;
      }
    })()`);
  }

  const pulseReport = `(() => {
    const current = ArchifyDirector.state().current;
    const nodes = new Set(Object.keys(JSON.parse(document.getElementById('archify-states-data').textContent).states.find((s) => s.id === current).nodes));
    const extra = (from, to) => ['cache','queue','worker'].includes(from) || ['cache','queue','worker'].includes(to);
    const extraData = (el) => [...el.attributes].map((a) => a.name).filter((name) => name.startsWith('data-') && name !== 'data-ambient-flow-overlay' && name !== 'data-tree-ancestors');
    const edgePaint = (el) => {
      const s = getComputedStyle(el), from = el.getAttribute('data-edge-from'), to = el.getAttribute('data-edge-to');
      const states = (el.getAttribute('data-director-states') || '').split(/\\s+/).filter(Boolean);
      const endpointsMissing = !!(from && to) && (!nodes.has(from) || !nodes.has(to));
      return {
        key: el.getAttribute('data-director-key'), extra: extra(from, to),
        inactive: endpointsMissing || (states.length > 0 && !states.includes(current)),
        endpointsMissing, hiddenAttr: el.getAttribute('data-director-hidden') === 'true',
        display: s.display, visibility: s.visibility, play: s.animationPlayState,
        fullyHidden: s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0',
      };
    };
    const overlayPaint = (el) => {
      const source = el.__archifySourceEdge || el.previousElementSibling;
      const from = source?.getAttribute?.('data-edge-from'), to = source?.getAttribute?.('data-edge-to');
      const states = (source?.getAttribute?.('data-director-states') || '').split(/\\s+/).filter(Boolean);
      const endpointsMissing = !!(from && to) && (!nodes.has(from) || !nodes.has(to));
      const s = getComputedStyle(el);
      const host = el.parentElement && getComputedStyle(el.parentElement);
      const hostHidden = !!(host && (host.visibility === 'hidden' || host.display === 'none'));
      const classHidden = el.classList.contains('director-flow-hidden');
      return {
        extra: extra(from, to), extraData: extraData(el),
        inactive: endpointsMissing || (states.length > 0 && !states.includes(current)),
        endpointsMissing, display: s.display, visibility: s.visibility, play: s.animationPlayState,
        classHidden, hostHidden, hidden: classHidden || s.display === 'none' || hostHidden,
      };
    };
    return {
      current, errors: directorTestErrors.slice(),
      edges: [...document.querySelectorAll('[data-director-el="edge"]')].map(edgePaint),
      overlays: [...document.querySelectorAll('.ambient-edge-flow, [data-ambient-flow-overlay]')].map(overlayPaint),
    };
  })()`;
  function assertPulses(report, extrasOn, name) {
    assert.deepEqual(report.errors, [], name);
    const extras = report.edges.filter((edge) => edge.extra);
    assert.ok(extras.length >= 1, `${name} extra edges`);
    for (const edge of extras) {
      assert.equal(edge.inactive, !extrasOn, `${name} extra ${edge.key}`);
      if (extrasOn) {
        assert.equal(edge.hiddenAttr, false, `${name} extra hidden ${edge.key}`);
        assert.equal(edge.fullyHidden, false, `${name} extra vis ${JSON.stringify(edge)}`);
      }
    }
    for (const item of report.edges.filter((row) => row.inactive || row.endpointsMissing)) {
      assert.equal(item.hiddenAttr, true, `${name} ${item.key} ${JSON.stringify(item)}`);
      assert.equal(item.fullyHidden, true, `${name} hidden ${JSON.stringify(item)}`);
      assert.ok(item.play === 'paused' || item.display === 'none' || item.visibility === 'hidden', `${name} paused ${JSON.stringify(item)}`);
    }
    for (const overlay of report.overlays) {
      assert.deepEqual(overlay.extraData, [], `${name} overlay attrs ${JSON.stringify(overlay)}`);
      if (overlay.extra) assert.equal(overlay.hidden, extrasOn ? false : true, `${name} extra overlay ${JSON.stringify(overlay)}`);
      if (!(overlay.inactive || overlay.endpointsMissing)) continue;
      assert.equal(overlay.hidden, true, `${name} overlay hidden ${JSON.stringify(overlay)}`);
      assert.ok(overlay.play === 'paused' || overlay.hostHidden, `${name} overlay paused ${JSON.stringify(overlay)}`);
    }
  }
  function assertChoreography(frames, { requireExit, name }) {
    assert.ok(frames.length >= 2, `${name} frames ${frames.length}`);
    assert.equal(frames[0].transitioning, true, name);
    assert.equal(frames[0].settled, false, name);
    const poses = new Set(frames.map((f) => `${f.transform}|${f.camera?.x}|${f.camera?.y}|${f.camera?.scale}`));
    const opacities = new Set(frames.flatMap((f) => [...(f.exit || []), ...(f.enter || [])].map((row) => row.opacity)));
    assert.ok(poses.size >= 2 || opacities.size >= 2, `${name} interpolate ${JSON.stringify({ poses: poses.size, opacities: [...opacities] })}`);
    const first = frames.find((f) => (requireExit ? f.exit : f.enter).length);
    assert.ok(first, `${name} ${requireExit ? 'exit' : 'enter'} samples`);
    const rows = requireExit ? first.exit : first.enter;
    assert.ok(rows.every((row) => row.display !== 'none' && row.hidden === false), `${name} ${JSON.stringify(first)}`);
  }
  function assertImmediate(snap, id, extrasOn, name) {
    assert.ok(snap, name);
    assert.equal(snap.to, id, name);
    for (const [kind, count] of [...Object.entries(snap.canvas), ...Object.entries(snap.bar)]) {
      assert.equal(count, snap.expected[kind] || 0, `${name} ${kind}`);
    }
    const bus = snap.messagebus;
    assert.equal(typeof bus.canvasCount, 'number', `${name} bus ${JSON.stringify(bus)}`);
    assert.equal(bus.canvasCount > 0 && bus.pillCount > 0, extrasOn, `${name} bus count ${JSON.stringify(bus)}`);
    assert.equal(bus.canvasRole === 'button', extrasOn, `${name} role ${JSON.stringify(bus)}`);
    assert.equal(bus.pillDisabled, !extrasOn, `${name} pill ${JSON.stringify(bus)}`);
  }
  const legendReport = `(() => {
    const current = ArchifyDirector.state().current;
    const expected = {}, visible = {};
    const add = (bag, kind) => { bag[kind] = (bag[kind] || 0) + 1; };
    for (const node of Object.values(JSON.parse(document.getElementById('archify-states-data').textContent).states.find((s) => s.id === current).nodes)) add(expected, node.kind || 'neutral');
    for (const el of document.querySelectorAll('[data-node-id][data-node-kind]')) {
      if (el.getAttribute('data-director-hidden') !== 'true') add(visible, el.getAttribute('data-node-kind') || 'neutral');
    }
    const read = (sel) => Object.fromEntries([...document.querySelectorAll(sel)].map((el) => [el.getAttribute('data-legend-kind'), Number(el.getAttribute('data-legend-count') || 0)]));
    return { current, expected, visible, canvas: read('svg [data-legend] [data-legend-kind]'), bar: read('.diagram-legend-bar [data-legend-kind]') };
  })()`;
  function assertLegend(report, name) {
    assert.deepEqual(report.visible, report.expected, `${name} visible`);
    for (const [kind, count] of [...Object.entries(report.canvas), ...Object.entries(report.bar)]) {
      assert.equal(count, report.expected[kind] || 0, `${name} ${kind}`);
    }
  }
  const chromeReport = `(() => {
    const box = (el) => el ? ((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }))(el.getBoundingClientRect()) : null;
    const overlap = (a, b) => a && b ? Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) : 0;
    const legend = document.querySelector('.diagram-container svg g[data-legend]');
    const bar = document.querySelector('.diagram-legend-bar');
    const nav = document.querySelector('.diagram-nav');
    const zoomIn = nav?.querySelector('[data-view="in"]');
    const zoomBox = box(zoomIn);
    const hit = zoomBox ? document.elementFromPoint(zoomBox.left + zoomBox.width / 2, zoomBox.top + zoomBox.height / 2) : null;
    return {
      viewport: { width: innerWidth, height: innerHeight },
      narrow: matchMedia('(max-width: 639px)').matches,
      hover: matchMedia('(hover: hover)').matches,
      legendDisplay: legend && getComputedStyle(legend).display,
      barDisplay: bar && getComputedStyle(bar).display,
      bar: box(bar), container: box(document.querySelector('.diagram-container')),
      nav: nav && { ...box(nav), scrollWidth: nav.scrollWidth, clientWidth: nav.clientWidth },
      zoomIn: zoomBox, zoomHit: !!(hit && zoomIn && (hit === zoomIn || zoomIn.contains(hit))),
      buttons: [...(nav?.querySelectorAll('button') || [])].map((el) => {
        const r = el.getBoundingClientRect();
        return { view: el.getAttribute('data-view'), width: r.width, height: r.height, right: r.right, display: getComputedStyle(el).display };
      }).filter((el) => el.display !== 'none' && el.width > 0 && el.height > 0),
      navOverlap: overlap(box(bar), box(nav)),
      hintDisplay: document.querySelector('[data-director-switcher] [data-director-hint]') && getComputedStyle(document.querySelector('[data-director-switcher] [data-director-hint]')).display,
    };
  })()`;

  await t.test('#1 inactive Live pulses stay suppressed until their state is active', async () => {
    await load();
    assert.equal(await run(`document.documentElement.getAttribute('data-director-ready')`), 'true');
    assertImmediate(await goTo('monolith'), 'monolith', false, 'change monolith');
    assertPulses(await run(pulseReport), false, 'monolith');
    assertLegend(await run(legendReport), 'desktop monolith');
    const entered = await captureGoTo('cache-queue');
    assertImmediate(entered.snap, 'cache-queue', true, 'change cache-queue');
    assertChoreography(entered.frames, { requireExit: false, name: 'enter cache-queue' });
    assertPulses(await run(pulseReport), true, 'cache-queue');
    const exited = await captureGoTo('edge');
    assertImmediate(exited.snap, 'edge', false, 'change edge');
    assertChoreography(exited.frames, { requireExit: true, name: 'exit to edge' });
    assertPulses(await run(pulseReport), false, 'edge');
    const settled = await run('ArchifyDirector.state()');
    assert.equal(settled.settled && !settled.transitioning, true);
    const desktop = await run(chromeReport);
    assert.equal(desktop.viewport.width === 1440 && desktop.narrow === false, true);
    assert.ok(desktop.legendDisplay && desktop.legendDisplay !== 'none', JSON.stringify(desktop));
    assert.equal(desktop.barDisplay, 'none');
    if (desktop.hover) {
      assert.ok(desktop.hintDisplay && desktop.hintDisplay !== 'none', JSON.stringify(desktop));
    } else {
      assert.equal(desktop.hintDisplay, 'none', JSON.stringify(desktop));
    }
    assert.deepEqual(await run('directorTestErrors'), []);
  });

  await t.test('#2 rapid Live taps cancel; Still and reduced-motion snap with zero rAF', async () => {
    await run(`['monolith','cache-queue','edge','monolith','edge'].forEach((id) => ArchifyDirector.goTo(id))`);
    await waitFor(`ArchifyDirector.state().current === 'edge' && ArchifyDirector.state().settled && !ArchifyDirector.state().transitioning`, 'rapid settle');
    assertPulses(await run(pulseReport), false, 'rapid edge');
    assert.deepEqual(await run('directorTestErrors'), []);
    await run(`document.documentElement.setAttribute('data-motion', 'still')`);
    const still = await snapGoTo('monolith');
    assert.equal(still.moved && still.state.settled && !still.state.transitioning && still.state.current === 'monolith', true);
    assert.equal(still.rafScheduled, 0, `still rAF ${still.rafScheduled}`);
    assertImmediate(still.snap, 'monolith', false, 'still monolith');
    assert.deepEqual(still.errors, []);
    await run(`document.documentElement.setAttribute('data-motion', 'live')`);
    await emulate(true);
    const reduced = await snapGoTo('cache-queue');
    assert.equal(reduced.moved && reduced.state.settled && !reduced.state.transitioning && reduced.state.current === 'cache-queue', true);
    assert.equal(reduced.rafScheduled, 0, `reduced rAF ${reduced.rafScheduled}`);
    assertImmediate(reduced.snap, 'cache-queue', true, 'reduced cache-queue');
    assert.deepEqual(reduced.errors, []);
  });

  await t.test('#3 Live pulse epoch lock and active-state topological relay', async () => {
    await load();
    await settleTo('monolith');
    await waitFor(livePulseReady, 'monolith pulses');
    const primed = await run(`(async () => {
      const startsOf = () => [...document.querySelectorAll('.ambient-edge-flow')].flatMap((el) => {
        if (el.classList.contains('director-flow-hidden') || getComputedStyle(el).display === 'none') return [];
        return el.getAnimations().map((a) => Number(a.startTime)).filter((t) => Number.isFinite(t));
      });
      const initial = { min: Math.min(...startsOf()), timeline: document.timeline.currentTime };
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return { initial, timeline: document.timeline.currentTime, min: Math.min(...startsOf()) };
    })()`);
    assert.ok(Number.isFinite(primed.initial.min), `monolith startTime ${JSON.stringify(primed)}`);
    assert.ok(primed.timeline > primed.initial.min, `timeline after epoch ${JSON.stringify(primed)}`);
    const baseline = primed.initial.min;
    await settleTo('cache-queue');
    await waitFor(livePulseReady, 'cache-queue pulses');
    assertEpoch(await run(pulseEpochReport), baseline, ['users->api', 'api->db', 'api->cache', 'api->queue', 'queue->worker'], 'cache-queue');
    await settleTo('edge');
    await waitFor(livePulseReady, 'edge pulses');
    assertEpoch(await run(pulseEpochReport), baseline, ['users->cdn', 'cdn->api', 'api->db'], 'edge');
    const hops = await run(relayHopReport);
    const usersCdn = hops['users->cdn'], cdnApi = hops['cdn->api'], apiDb = hops['api->db'];
    assert.equal(hops['users->api'], null, `shortcut hidden ${JSON.stringify(hops)}`);
    assert.ok(usersCdn && cdnApi && apiDb, JSON.stringify(hops));
    assert.ok(cdnApi.delay + 1e-9 >= usersCdn.delay + usersCdn.travel, `cdn->api before users->cdn lands ${JSON.stringify(hops)}`);
    assert.ok(apiDb.delay + 1e-9 >= cdnApi.delay + cdnApi.travel, `api->db before cdn->api lands ${JSON.stringify(hops)}`);
    for (const row of [
      { name: 'Still', setup: async () => { await run(`Archify.motionGovernor.pause()`); }, id: 'monolith' },
      { name: 'prefers-reduced-motion', setup: async () => { await emulate(true); }, id: 'cache-queue' },
    ]) {
      await row.setup();
      const snap = await snapGoTo(row.id);
      assert.equal(snap.moved && snap.state.settled && snap.state.current === row.id, true, row.name);
      assert.equal(snap.rafScheduled, 0, `${row.name} rAF ${snap.rafScheduled}`);
      assert.equal(await run(`[...document.querySelectorAll('.ambient-edge-flow')].filter((el) => el.getAnimations().some((a) => a.playState === 'running')).length`), 0, `${row.name} pulses`);
    }
    assert.deepEqual(await run('directorTestErrors'), []);
  });

  await t.test('#4–#6 mobile toolbar, legend placement, [D] hint, and mobile legend counts', async () => {
    await load({ width: 390, height: 844 });
    const counts = [];
    for (const id of STATES) {
      const snap = await goTo(id);
      assertImmediate(snap, id, id === 'cache-queue', `mobile change ${id}`);
      const legend = await run(legendReport);
      assertLegend(legend, `mobile ${id}`);
      counts.push(legend.expected);
    }
    assert.notDeepEqual(counts[0], counts[1]);
    assert.notDeepEqual(counts[1], counts[2]);
    const mobile = await run(chromeReport);
    assert.equal(mobile.viewport.width, 390);
    assert.ok(mobile.nav.scrollWidth <= mobile.nav.clientWidth, JSON.stringify(mobile.nav));
    assert.ok(mobile.nav.left >= 0 && mobile.nav.right <= 390, JSON.stringify(mobile.nav));
    assert.ok(mobile.zoomIn?.width > 0 && mobile.zoomIn.height > 0 && mobile.zoomIn.right <= 390, JSON.stringify(mobile.zoomIn));
    assert.equal(mobile.zoomHit, true);
    assert.ok(mobile.buttons.length >= 1, JSON.stringify(mobile.buttons));
    for (const button of mobile.buttons) {
      assert.ok(button.width >= 44 && button.height >= 44, JSON.stringify(button));
      assert.ok(button.right <= 390, JSON.stringify(button));
    }
    assert.equal(mobile.legendDisplay, 'none');
    assert.notEqual(mobile.barDisplay, 'none');
    assert.ok(mobile.bar.top >= mobile.container.bottom - 1, JSON.stringify(mobile));
    assert.ok(mobile.bar.left >= 0 && mobile.bar.right <= 390, JSON.stringify(mobile.bar));
    assert.equal(mobile.navOverlap, 0);
    assert.equal(mobile.hintDisplay, 'none');
    assert.deepEqual(await run('directorTestErrors'), []);
  });
});
