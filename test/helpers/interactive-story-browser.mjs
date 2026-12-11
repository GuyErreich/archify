import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { ChromeVisualBrowser, findChrome } from '../../archify/bin/visual-check.mjs';
import { createViewerClick } from './viewer-click.mjs';

export const STORY_BOOT_SCRIPT = `(() => {
  window.storyTestErrors = [];
  addEventListener('error', e => storyTestErrors.push(e.message));
  addEventListener('unhandledrejection', e => storyTestErrors.push(String(e.reason)));
  window.storyWait = (predicate, description = 'story observation') => new Promise((resolve, reject) => {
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
        const active = document.activeElement;
        return reject(new Error(description + ' timed out; ' + JSON.stringify({
          ready: document.documentElement.getAttribute('data-story-ready'),
          state: window.ArchifyStory && ArchifyStory.state(),
          active: active && { tag: active.tagName, id: active.id, node: active.getAttribute('data-node-id') },
        })));
      }
      requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
})();`;

const KEYS = {
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
  Home: { key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 },
  End: { key: 'End', code: 'End', windowsVirtualKeyCode: 35 },
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
};

export function resolveStoryChrome() {
  const configured = Object.prototype.hasOwnProperty.call(process.env, 'ARCHIFY_CHROME');
  const chrome = configured ? findChrome() : null;
  if (configured && !chrome) {
    throw new Error(`ARCHIFY_CHROME does not resolve to an executable browser: ${process.env.ARCHIFY_CHROME}`);
  }
  return chrome;
}

export function skipStoryChrome(chrome) {
  return chrome ? false : 'Set ARCHIFY_CHROME for the real-browser interactive story check.';
}

export async function createStoryBrowserSession(chrome) {
  const browser = new ChromeVisualBrowser(chrome);
  const session = await browser.sessionPromise;
  const send = (method, params = {}) => browser.cdp.send(method, params, session, 30000);
  await send('Browser.setDownloadBehavior', { behavior: 'deny' });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['http://*', 'https://*', 'ws://*', 'wss://*'] });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: STORY_BOOT_SCRIPT });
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
  const click = await createViewerClick({ send, run, timeout: 10000 });
  async function load(file, { width = 1440, height = 900, hash = '', theme = 'dark', reducedMotion = true } = {}) {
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
    const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
    const url = pathToFileURL(file).href + `?theme=${theme}&storyt=${Date.now()}` + (hash ? `#${hash.replace(/^#/, '')}` : '');
    const navigated = await send('Page.navigate', { url });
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
  async function key(name) {
    const spec = KEYS[name] || (/^[1-9]$/.test(name)
      ? { key: name, code: `Digit${name}`, windowsVirtualKeyCode: 48 + Number(name) }
      : null);
    assert.ok(spec, `unknown key ${name}`);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...spec });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...spec });
  }
  async function wait(expression, description) {
    await run(`storyWait(() => (${expression}), ${JSON.stringify(description)})`);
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
  async function openNode(id) {
    const opened = await run(`ArchifyStory.inspect(${JSON.stringify(id)})`);
    if (!opened) {
      await run(`(() => {
        const node = document.querySelector(${JSON.stringify(`.diagram-container > svg [data-node-id="${id}"]`)});
        if (!node) throw new Error('missing node ' + ${JSON.stringify(id)});
        node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      })()`);
    }
    await wait(`ArchifyStory.state().selected === ${JSON.stringify(id)}`, `open node ${id}`);
  }
  async function clickNode(id) {
    await run(`document.querySelector('[data-view="reset"]')?.click()`);
    await run(`(async () => {
      if (Archify.viewerChromeLayout && typeof Archify.viewerChromeLayout.whenStable === 'function') {
        await Archify.viewerChromeLayout.whenStable();
      }
    })()`);
    const selector = `.diagram-container > svg [data-node-id="${id}"]`;
    const point = await run(`(() => {
      const node = document.querySelector(${JSON.stringify(selector)});
      if (!node) return null;
      const shape = node.querySelector('[data-animate="node"], rect, ellipse, circle') || node;
      const r = shape.getBoundingClientRect();
      const x = r.x + Math.max(8, Math.min(r.width, 72) / 2);
      const y = r.y + Math.max(8, Math.min(r.height, 36) / 2);
      const hit = document.elementFromPoint(x, y);
      return { x, y, hittable: Boolean(hit && (node === hit || node.contains(hit))) };
    })()`);
    assert.ok(point, `missing node ${id}`);
    if (point.hittable) {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 });
    } else {
      await run(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }))`);
    }
  }
  return { browser, session, send, run, click, clickDom, clickNode, openNode, load, key, wait };
}
