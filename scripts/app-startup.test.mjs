import { readFileSync, existsSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const index = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
const helperPath = new URL('../public/app-startup.js', import.meta.url);

function start({
  storedTheme = 'dark',
  storageBlocked = false,
  prerendered = false,
  updateTarget = null,
  build = 'neu',
} = {}) {
  const dom = new JSDOM(index, { url: 'https://app.flipbase.de/', runScripts: 'outside-only' });
  if (prerendered) {
    dom.window.document.documentElement.setAttribute('data-flipbase-prerender', '');
    dom.window.document.querySelector('app-root').setAttribute('inert', '');
  }
  dom.window.document.documentElement.dataset.flipbaseBuild = build;
  if (updateTarget) dom.window.sessionStorage.setItem('flipbase_update_target', updateTarget);
  const timers = new Map();
  let timerId = 0;
  dom.window.matchMedia = () => ({ matches: false });
  dom.window.setTimeout = (callback, delay) => {
    timers.set(++timerId, { callback, delay });
    return timerId;
  };
  dom.window.clearTimeout = (id) => timers.delete(id);
  if (storageBlocked) {
    Object.defineProperty(dom.window, 'localStorage', {
      get() {
        throw new Error('blocked');
      },
    });
  } else {
    dom.window.localStorage.setItem('flipbase_theme', storedTheme);
  }
  if (existsSync(helperPath)) dom.window.eval(readFileSync(helperPath, 'utf8'));
  return {
    window: dom.window,
    timers,
    tick(delay) {
      for (const [id, timer] of [...timers]) {
        if (timer.delay <= delay) {
          timers.delete(id);
          timer.callback();
        }
      }
    },
  };
}

test('startup is visible outside Angular and loads a CSP-compatible external helper', () => {
  const { window } = start();
  assert.ok(window.document.querySelector('#app-startup'));
  assert.equal(window.document.querySelector('app-root #app-startup'), null);
  assert.ok(window.document.querySelector('script[src="app-startup.js"]'));
  assert.equal(window.document.querySelector('script:not([src])'), null);
});

test('prerendered forms stay visible but inert until hydration and update checks finish', () => {
  const { window } = start({ prerendered: true });
  const root = window.document.querySelector('app-root');
  assert.equal(window.document.querySelector('#app-startup').hidden, true);
  window.dispatchEvent(new window.Event('flipbase:startup-ready'));
  assert.ok(root.hasAttribute('inert'));
  window.dispatchEvent(new window.Event('flipbase:updates-ready'));
  assert.equal(root.hasAttribute('inert'), false);
  assert.equal(window.document.querySelector('#app-startup'), null);

  const failed = start({ prerendered: true }).window;
  failed.dispatchEvent(new failed.Event('flipbase:startup-failed'));
  assert.equal(failed.document.querySelector('#app-startup').hidden, false);
  assert.equal(failed.document.querySelector('#app-startup-retry').hidden, false);
});

test('startup respects stored theme and warns then offers retry without delaying success', () => {
  const { window, tick, timers } = start();
  assert.equal(window.document.documentElement.classList.contains('dark'), true);
  tick(10_000);
  assert.match(window.document.querySelector('#app-startup-status')?.textContent ?? '', /länger/);
  tick(30_000);
  assert.equal(window.document.querySelector('#app-startup-retry')?.hidden, false);
  window.dispatchEvent(new window.Event('flipbase:startup-ready'));
  assert.ok(
    window.document.querySelector('#app-startup'),
    'The route alone must not expose the old page',
  );
  window.dispatchEvent(new window.Event('flipbase:updates-ready'));
  assert.equal(window.document.querySelector('#app-startup'), null);
  assert.equal(timers.size, 0);
  window.dispatchEvent(new window.Event('flipbase:startup-failed'));
  assert.equal(window.document.querySelector('#app-startup'), null);
});

test('a prepared update keeps the same startup surface until both decisions finish', () => {
  const { window } = start();
  const screen = window.document.querySelector('#app-startup');
  window.dispatchEvent(new window.Event('flipbase:startup-updating'));
  window.dispatchEvent(new window.Event('flipbase:startup-ready'));
  assert.equal(window.document.querySelector('#app-startup'), screen);
  assert.match(window.document.querySelector('#app-startup-title').textContent, /aktualisiert/);
  window.dispatchEvent(new window.Event('flipbase:updates-ready'));
  assert.equal(window.document.querySelector('#app-startup'), null);
});

test('the locked last overview is visible during the update check, but never covers an update', () => {
  const ready = (window) =>
    window.dispatchEvent(
      new window.CustomEvent('flipbase:startup-ready', { detail: { locked: true } }),
    );
  const { window } = start();
  const screen = window.document.querySelector('#app-startup');
  ready(window);
  assert.equal(screen.hidden, true);
  window.dispatchEvent(new window.Event('flipbase:startup-updating'));
  assert.equal(screen.hidden, false);
  window.dispatchEvent(new window.Event('flipbase:updates-ready'));
  assert.equal(window.document.querySelector('#app-startup'), null);

  const updating = start().window;
  updating.dispatchEvent(new updating.Event('flipbase:startup-updating'));
  ready(updating);
  assert.equal(updating.document.querySelector('#app-startup').hidden, false);
});

test('the first start after an update repeats the update screen, every other start does not', () => {
  const texts = (options) => {
    const { window } = start(options);
    return ['#app-startup-title', '#app-startup-status'].map((id) =>
      window.document.querySelector(id).textContent.trim(),
    );
  };
  const notice = readFileSync(
    new URL(
      '../src/app/shared/components/pwa-update-notice/pwa-update-notice.component.html',
      import.meta.url,
    ),
    'utf8',
  );
  const updated = texts({ updateTarget: 'neu' });
  for (const text of updated) assert.ok(notice.includes(text), text);
  assert.equal(texts()[0], 'Flipbase');
  assert.equal(texts({ updateTarget: 'anderer-stand' })[0], 'Flipbase');
});

test('storage failure does not prevent startup; bootstrap failure is visible immediately', () => {
  const { window } = start({ storageBlocked: true });
  window.dispatchEvent(new window.Event('flipbase:startup-failed'));
  assert.equal(window.document.querySelector('#app-startup-retry')?.hidden, false);
  assert.match(
    window.document.querySelector('#app-startup-status')?.textContent ?? '',
    /gestartet/,
  );
});
