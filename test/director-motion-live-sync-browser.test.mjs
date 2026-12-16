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
          state: window.ArchifyDirector && ArchifyDirector.state(), errors: directorTestErrors,
        })));
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  const authored = (node) => node && !node.hasAttribute('data-ambient-flow-overlay');
  const opacityOf = (el) => { const v = getComputedStyle(el).opacity; return v === '' ? 1 : Number(v); };
  const poseOf = (el) => {
    const t = getComputedStyle(el).transform;
    if (!t || t === 'none') return { scale: 1, glide: 0, dx: 0, dy: 0 };
    const m = new DOMMatrixReadOnly(t);
    return { scale: Math.hypot(m.a, m.b), glide: Math.hypot(m.e, m.f), dx: m.e, dy: m.f };
  };
  const pathPt = (path, at) => {
    const p = path.getPointAtLength(at);
    return { x: p.x, y: p.y };
  };
  const distRect = (p, r) => {
    const ix = p.x >= r.x && p.x <= r.x + r.width, iy = p.y >= r.y && p.y <= r.y + r.height;
    if (ix && iy) return 0;
    return Math.hypot(ix ? 0 : (p.x < r.x ? r.x - p.x : p.x - (r.x + r.width)), iy ? 0 : (p.y < r.y ? r.y - p.y : p.y - (r.y + r.height)));
  };
  const nodeLiveBox = (id) => {
    const el = document.querySelector('[data-director-el="node"][data-node-id="' + id + '"]');
    if (!el) return null;
    const shape = el.querySelector('[data-animate="node"]') || el;
    let b;
    try { b = shape.getBBox(); } catch (_) { return null; }
    const t = getComputedStyle(el).transform;
    let dx = 0, dy = 0, s = 1;
    if (t && t !== 'none') {
      const m = new DOMMatrixReadOnly(t);
      dx = m.e; dy = m.f; s = Math.hypot(m.a, m.b);
    }
    return {
      x: b.x + dx + (1 - s) * b.width / 2,
      y: b.y + dy + (1 - s) * b.height / 2,
      width: b.width * s,
      height: b.height * s,
    };
  };
  window.__motionSnap = () => {
    const overlay = (el) => {
      const s = getComputedStyle(el), host = el.parentElement && getComputedStyle(el.parentElement);
      const hidden = el.classList.contains('director-flow-hidden') || s.display === 'none'
        || !!(host && (host.display === 'none' || host.visibility === 'hidden'));
      return { hidden, display: s.display, play: s.animationPlayState };
    };
    const edge = (el) => {
      const from = el.getAttribute('data-edge-from') || '', to = el.getAttribute('data-edge-to') || '';
      let len = 0; try { len = el.getTotalLength(); } catch (_) {}
      const start = len > 0 ? pathPt(el, 0) : null, end = len > 0 ? pathPt(el, len) : null;
      const fr = from ? nodeLiveBox(from) : null, tr = to ? nodeLiveBox(to) : null;
      const dash = getComputedStyle(el);
      const offset = parseFloat(dash.strokeDashoffset);
      const enterT = len > 0 && Number.isFinite(offset) && dash.strokeDasharray && dash.strokeDasharray !== 'none'
        ? Math.min(1, Math.max(0, 1 - offset / len)) : (el.getAttribute('marker-end') && el.getAttribute('marker-end') !== 'none' ? 1 : 0);
      return {
        key: el.getAttribute('data-director-key'), from, to,
        phase: el.getAttribute('data-director-phase') || '', overlay: !authored(el),
        opacity: opacityOf(el), marker: el.getAttribute('marker-end') || '', enterT,
        hidden: el.getAttribute('data-director-hidden') === 'true' || getComputedStyle(el).visibility === 'hidden',
        startDist: start && fr ? distRect(start, fr) : null, endDist: end && tr ? distRect(end, tr) : null,
      };
    };
    const node = (el) => ({ id: el.getAttribute('data-node-id'), phase: el.getAttribute('data-director-phase') || '', opacity: opacityOf(el), ...poseOf(el) });
    const label = (el) => ({
      key: el.getAttribute('data-director-key'), phase: el.getAttribute('data-director-phase') || '',
      opacity: opacityOf(el), hidden: el.getAttribute('data-director-hidden') === 'true' || getComputedStyle(el).visibility === 'hidden',
    });
    return {
      transitioning: ArchifyDirector.state().transitioning,
      overlays: [...document.querySelectorAll('.ambient-edge-flow')].map(overlay),
      edges: [...document.querySelectorAll('[data-director-el="edge"]:not([data-ambient-flow-overlay])')].map(edge),
      nodes: [...document.querySelectorAll('[data-director-el="node"][data-node-id]')].map(node),
      labels: [...document.querySelectorAll('[data-director-el="edge-label"]')].map(label),
    };
  };
  window.__settledSnap = () => {
    const sec = (el, name) => parseFloat(el.style.getPropertyValue(name));
    const dashOf = (el) => { const v = getComputedStyle(el).strokeDasharray; return !v || v === 'none' ? '' : v.replace(/\\s+/g, ' ').trim(); };
    const center = (id) => {
      const el = document.querySelector('[data-director-el="node"][data-node-id="' + id + '"]');
      if (!el) return null;
      const b = el.getBBox(), t = getComputedStyle(el).transform;
      let dx = 0, dy = 0;
      if (t && t !== 'none') { const m = new DOMMatrixReadOnly(t); dx = m.e; dy = m.f; }
      return { x: b.x + dx + b.width / 2, y: b.y + dy + b.height / 2 };
    };
    const hops = [];
    const edges = [...document.querySelectorAll('[data-director-el="edge"]:not([data-ambient-flow-overlay])')];
    for (const edge of edges) {
      if (edge.getAttribute('data-director-hidden') === 'true') continue;
      let head = null, ripple = null, wake = null;
      for (let s = edge.nextElementSibling; s && s.hasAttribute('data-ambient-flow-overlay'); s = s.nextElementSibling) {
        if (s.classList.contains('ambient-flow-head') && !s.classList.contains('packet')) head = s;
        if (s.classList.contains('ambient-flow-ripple')) ripple = s;
        if (s.classList.contains('ambient-flow-wake')) wake = s;
      }
      if (!head || !ripple) continue;
      const delay = sec(head, '--flow-delay'), land = sec(ripple, '--flow-delay');
      const len = parseFloat(head.style.getPropertyValue('--flow-len')) || (wake ? wake.getTotalLength() : 0);
      const travel = land - delay;
      hops.push({
        from: edge.getAttribute('data-edge-from'), to: edge.getAttribute('data-edge-to'),
        delay, land, travel, len, velocity: travel > 0 ? len / travel : null,
        wakeD: wake ? wake.getAttribute('d') : '', sourceD: edge.getAttribute('d') || '',
        sourceDash: dashOf(edge), wakeDash: wake ? (wake.style.getPropertyValue('--flow-dasharray') || dashOf(wake)) : '',
        ripple: { cx: Number(ripple.getAttribute('cx')), cy: Number(ripple.getAttribute('cy')) },
        target: center(edge.getAttribute('data-edge-to')),
      });
    }
    const overlays = [...document.querySelectorAll('.ambient-edge-flow')].map((el) => {
      const s = getComputedStyle(el), host = el.parentElement && getComputedStyle(el.parentElement);
      const hidden = el.classList.contains('director-flow-hidden') || s.display === 'none'
        || !!(host && (host.display === 'none' || host.visibility === 'hidden'));
      return { hidden, running: el.getAnimations().filter((a) => a.playState === 'running').length };
    });
    const badge = (el) => el ? { property: getComputedStyle(el).transitionProperty, duration: getComputedStyle(el).transitionDuration } : null;
    return {
      hops, shown: overlays.filter((row) => !row.hidden).length,
      runningPulses: overlays.filter((row) => row.running > 0 && !row.hidden).length,
      authoredOverlayMix: edges.some((el) => el.hasAttribute('data-ambient-flow-overlay')),
      badge: badge(document.querySelector('[data-legend-count-badge] rect')),
      badgeText: badge(document.querySelector('[data-legend-count-badge] text')),
      errors: directorTestErrors.slice(),
    };
  };
})();`;

const n = (id, type, label, pos, size = [130, 60]) => ({ id, type, label, pos, size });
const arch = (output, components, connections) => ({
  schema_version: 1, diagram_type: 'architecture', boundaries: [], components, connections,
  meta: { title: 'Live overlay sync', output, quality_profile: 'standard', legend: { mode: 'all' } },
});
const BEFORE = arch('before.html', [
  n('users', 'external', 'Users', [40, 180]),
  n('api', 'backend', 'Core API', [280, 180], [130, 60]),
  n('db', 'database', 'Primary DB', [520, 180]),
  n('cache', 'database', 'Cache', [280, 40]),
], [
  { id: 'https', from: 'users', to: 'api', label: 'HTTPS' },
  { id: 'sql', from: 'api', to: 'db', label: 'SQL' },
  { id: 'session', from: 'api', to: 'cache', label: 'session', variant: 'dashed', fromSide: 'top', toSide: 'bottom' },
]);
const AFTER = arch('after.html', [
  n('users', 'external', 'Users', [40, 180]),
  n('api', 'backend', 'Core API', [450, 240], [180, 80]),
  n('db', 'database', 'Primary DB', [820, 360]),
  n('grpc', 'backend', 'gRPC', [40, 40]),
  n('worker', 'backend', 'Worker', [820, 40]),
], [
  { id: 'https', from: 'users', to: 'api', label: 'HTTPS' },
  { id: 'sql', from: 'api', to: 'db', label: 'SQL' },
  { id: 'grpc-api', from: 'grpc', to: 'api', label: 'gRPC' },
  { id: 'api-worker', from: 'api', to: 'worker', label: 'jobs', variant: 'dashed', fromSide: 'top', toSide: 'bottom' },
]);

function badgeInstant(style, name) {
  assert.ok(style, name);
  const duration = String(style.duration || ''), property = String(style.property || '');
  const none = property === 'none' || duration === 'none'
    || duration.split(',').every((part) => part.trim() === '0s' || part.trim() === '0ms');
  assert.equal(none, true, `${name} ${JSON.stringify(style)}`);
}

function scaleOf(nodes, id) {
  return nodes.find((node) => node.id === id)?.scale ?? 1;
}

test('Director motion keeps Live overlays synced and pins mid-flight ports', {
  skip: chrome ? false : 'Set ARCHIFY_CHROME for the real-browser director Live overlay check.',
}, async (t) => {
  const scratch = createScratchDirectory(path.join(os.tmpdir(), 'archify-director-motion-live-'));
  const compiled = await compileDirectorDocument({
    version: 1, mode: 'diff', defaultState: 'before', title: 'Live overlay sync',
    states: [{ id: 'before', label: 'Before', diagram: BEFORE }, { id: 'after', label: 'After', diagram: AFTER }],
  }, { repoRoot, quality: 'standard' });
  const file = path.join(scratch, 'director.html');
  fs.writeFileSync(file, compiled.html);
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
  async function emulate(reducedMotion) {
    await send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' },
      { name: 'prefers-color-scheme', value: 'dark' },
    ] });
  }
  async function load({ reducedMotion = false, motion = 'live' } = {}) {
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await emulate(reducedMotion);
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
    assert.deepEqual(await run('directorTestErrors'), []);
  }
  async function captureGoTo(id, options = {}) {
    await run(`(() => {
      const orig = requestAnimationFrame.bind(window);
      const frames = window.__directorFrames = [];
      requestAnimationFrame = (cb) => orig((now) => {
        const result = cb(now);
        if (ArchifyDirector.state().transitioning) frames.push(window.__motionSnap());
        return result;
      });
      window.__restoreDirectorRaf = () => { requestAnimationFrame = orig; };
    })()`);
    assert.equal(await run(`ArchifyDirector.goTo(${JSON.stringify(id)}, ${JSON.stringify(options)})`), true, `goTo(${id})`);
    await waitFor(`ArchifyDirector.state().current === ${JSON.stringify(id)} && ArchifyDirector.state().settled === true && ArchifyDirector.state().transitioning === false`, `settle ${id}`);
    return run(`(() => { window.__restoreDirectorRaf(); return window.__directorFrames.slice(); })()`);
  }
  async function waitPulses() {
    await waitFor(`[...document.querySelectorAll('.ambient-edge-flow')].some((el) => !el.classList.contains('director-flow-hidden') && el.getAnimations().some((a) => a.startTime != null))`, 'post-settle pulses');
  }

  await t.test('entering gRPC→Core API and persisting SQL pin to live borders; overlays resync after settle', async () => {
    await load();
    const inflight = (await captureGoTo('after', { transition: 'expand-fanout' })).filter((frame) => frame.transitioning);
    assert.ok(inflight.length >= 3, `interpolated frames ${inflight.length}`);
    assert.equal(inflight.every((frame) => frame.edges.every((edge) => edge.overlay === false)), true);
    assert.ok(inflight.every((frame) => frame.overlays.length > 0 && frame.overlays.every((row) => row.hidden && (row.play === 'paused' || row.display === 'none'))));
    let held = 0, drawn = 0, persistPinned = 0;
    for (const frame of inflight) {
      const grpc = frame.edges.find((edge) => edge.from === 'grpc' && edge.to === 'api');
      const sql = frame.edges.find((edge) => edge.from === 'api' && edge.to === 'db' && edge.phase !== 'exit');
      const grpcScale = Math.min(scaleOf(frame.nodes, 'grpc'), scaleOf(frame.nodes, 'api'));
      const grpcLabel = frame.labels.find((label) => label.key === grpc?.key && label.phase === 'enter');
      if (grpc && grpcScale < 0.85) {
        assert.ok(grpc.opacity <= 0.02 && grpc.hidden, `held gRPC stroke ${JSON.stringify({ grpc, grpcScale })}`);
        if (grpcLabel) assert.ok(grpcLabel.opacity <= 0.02 || grpcLabel.hidden, `held gRPC label ${JSON.stringify(grpcLabel)}`);
        held += 1;
      } else if (grpc && grpc.opacity >= 0.02) {
        assert.ok(grpc.startDist != null && grpc.startDist <= 2, `gRPC start ${JSON.stringify(grpc)}`);
        assert.ok(grpc.endDist != null && grpc.endDist <= 2, `gRPC end ${JSON.stringify(grpc)}`);
        assert.equal(!!(grpc.marker && grpc.marker !== 'none'), grpc.enterT >= 0.85, `gRPC marker ${JSON.stringify(grpc)}`);
        drawn += 1;
      }
      if (sql && sql.opacity >= 0.02 && sql.phase !== 'enter') {
        assert.ok(sql.startDist != null && sql.startDist <= 2, `SQL start ${JSON.stringify(sql)}`);
        assert.ok(sql.endDist != null && sql.endDist <= 2, `SQL end ${JSON.stringify(sql)}`);
        persistPinned += 1;
      }
    }
    assert.ok(held >= 1, 'gRPC stroke/label must wait for scale >= 0.85');
    assert.ok(drawn >= 1 && persistPinned >= 1, JSON.stringify({ drawn, persistPinned }));
    assert.ok(inflight.some((frame) => frame.edges.some((edge) => edge.from === 'grpc' && edge.to === 'api' && edge.enterT < 0.85 && (!edge.marker || edge.marker === 'none'))));
    assert.ok(inflight.some((frame) => frame.edges.some((edge) => edge.from === 'grpc' && edge.to === 'api' && edge.enterT >= 0.85 && edge.marker && edge.marker !== 'none')));
    await waitPulses();
    const report = await run('window.__settledSnap()');
    assert.deepEqual(report.errors, []);
    assert.equal(report.authoredOverlayMix, false);
    assert.ok(report.shown >= 1 && report.runningPulses >= 1, JSON.stringify(report));
    assert.ok(Math.min(...report.hops.map((hop) => hop.travel)) + 1e-6 >= 0.18, `minTravel ${JSON.stringify(report.hops)}`);
    const short = report.hops.reduce((best, hop) => hop.len < best.len ? hop : best);
    const long = report.hops.reduce((best, hop) => hop.len > best.len ? hop : best);
    assert.ok(long.len - short.len > 40 && long.travel > short.travel + 1e-6, JSON.stringify({ short, long }));
    for (const hop of report.hops) {
      assert.equal(hop.wakeD, hop.sourceD, `${hop.from}->${hop.to} d`);
      if (hop.sourceDash) assert.equal(hop.wakeDash.replace(/\s+/g, ' ').trim(), hop.sourceDash, `${hop.from}->${hop.to} dash`);
      assert.ok(hop.ripple && hop.target && Number.isFinite(hop.ripple.cx) && Number.isFinite(hop.ripple.cy), JSON.stringify(hop));
      assert.ok(Math.hypot(hop.ripple.cx - hop.target.x, hop.ripple.cy - hop.target.y) < 120, JSON.stringify(hop));
      if (hop.len / 280 >= 0.18 && hop.len / 280 <= 1.5) {
        assert.ok(Math.abs(hop.velocity - 280) / 280 <= 0.08, `velocity ${hop.velocity}`);
      }
    }
    const hop = (from, to) => report.hops.find((row) => row.from === from && row.to === to);
    const https = hop('users', 'api'), sql = hop('api', 'db'), grpc = hop('grpc', 'api');
    assert.ok(https && sql && grpc, JSON.stringify(report.hops));
    assert.ok(sql.delay + 1e-9 >= https.delay + https.travel, JSON.stringify({ https, sql }));
    assert.ok(report.badge, 'legend count badge');
    assert.match(String(report.badge.property), /x|all/i, JSON.stringify(report.badge));
    assert.ok(!String(report.badge.duration).split(',').every((part) => part.trim() === '0s'), JSON.stringify(report.badge));
  });

  await t.test('retiring strokes and labels hit 0 before persist FLIP; nodes scale toward 0.96', async () => {
    const inflight = (await captureGoTo('before', { transition: 'standard' })).filter((frame) => frame.transitioning);
    assert.ok(inflight.length >= 3, `interpolated frames ${inflight.length}`);
    const rest = Object.fromEntries(inflight[0].nodes.filter((node) => node.phase === '').map((node) => [node.id, node]));
    const retiring = inflight.map((frame) => ({
      edges: frame.edges.filter((edge) => edge.phase === 'exit'),
      labels: frame.labels.filter((label) => label.phase === 'exit'),
      nodes: frame.nodes.filter((node) => node.phase === 'exit'),
      persistGlide: Math.max(0, ...frame.nodes.filter((node) => node.phase === '' && rest[node.id]).map((node) => (
        Math.hypot(node.dx - rest[node.id].dx, node.dy - rest[node.id].dy)
      ))),
      overlaysHidden: frame.overlays.length > 0 && frame.overlays.every((row) => row.hidden && (row.play === 'paused' || row.display === 'none')),
    }));
    assert.ok(retiring.every((frame) => frame.overlaysHidden));
    assert.ok(retiring.some((frame) => frame.edges.some((edge) => edge.opacity > 0.05) && frame.persistGlide <= 2));
    const gliding = retiring.filter((frame) => frame.persistGlide > 2);
    assert.ok(gliding.length >= 1, 'persisting nodes must FLIP');
    for (const frame of gliding) {
      assert.ok(frame.edges.every((edge) => edge.opacity <= 0.02 && edge.hidden && (!edge.marker || edge.marker === 'none')),
        `retiring strokes ${JSON.stringify(frame.edges)}`);
      assert.ok(frame.labels.every((label) => label.opacity <= 0.02 || label.hidden), `retiring labels ${JSON.stringify(frame.labels)}`);
    }
    const exitNodes = retiring.flatMap((frame) => frame.nodes);
    assert.ok(exitNodes.some((node) => node.scale < 0.995 && node.scale > 0.955), JSON.stringify(exitNodes.map((node) => node.scale)));
    for (let i = 1; i < retiring.length; i += 1) {
      for (const node of retiring[i].nodes) {
        const prev = retiring[i - 1].nodes.find((row) => row.id === node.id);
        if (!prev) continue;
        assert.ok(node.opacity <= prev.opacity + 1e-6 && node.scale <= prev.scale + 1e-6 && node.scale >= 0.955, JSON.stringify(node));
      }
    }
  });

  await t.test('Still and prefers-reduced-motion keep 0 rAF, 0 pulses, and instant legend badges', async () => {
    for (const row of [
      { name: 'Still', reducedMotion: false, motion: 'still', id: 'after' },
      { name: 'prefers-reduced-motion', reducedMotion: true, motion: 'still', isolate: true, id: 'before' },
    ]) {
      await load({ reducedMotion: row.reducedMotion, motion: row.motion });
      if (row.isolate) {
        await run(`document.documentElement.setAttribute('data-motion', 'live')`);
        assert.equal(await run(`window.matchMedia('(prefers-reduced-motion: reduce)').matches`), true, row.name);
      }
      const snap = await run(`(() => {
        const originalRaf = requestAnimationFrame; let scheduled = 0;
        requestAnimationFrame = function (cb) { scheduled += 1; return originalRaf.call(this, cb); };
        try {
          const moved = ArchifyDirector.goTo(${JSON.stringify(row.id)});
          return { moved, state: ArchifyDirector.state(), errors: directorTestErrors.slice(), rafScheduled: scheduled,
            running: [...document.querySelectorAll('.ambient-edge-flow')].filter((el) => el.getAnimations().some((a) => a.playState === 'running')).length };
        } finally { requestAnimationFrame = originalRaf; }
      })()`);
      assert.equal(snap.moved && snap.state.settled && snap.state.current === row.id, true, row.name);
      assert.equal(snap.rafScheduled, 0, `${row.name} rAF ${snap.rafScheduled}`);
      assert.equal(snap.running, 0, `${row.name} pulses`);
      assert.deepEqual(snap.errors, [], row.name);
      const report = await run('window.__settledSnap()');
      badgeInstant(report.badge, `${row.name} badge`);
      badgeInstant(report.badgeText, `${row.name} badge text`);
    }
  });
});
