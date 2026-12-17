import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chromium } from 'playwright';
import { ChromeProcess } from '../../src/browser/chrome-process.js';
import {
  BrowserRestartPendingError,
  ChromeVintedBrowser,
} from '../../src/browser/vinted-browser.js';
import { pacedVintedFetch } from '../../src/runtime/paced-vinted-fetch.js';
import { RequestBudget } from '../../src/runtime/budget.js';

vi.mock('playwright', () => ({ chromium: { connectOverCDP: vi.fn() } }));

function setup(status = 403, requestTimeoutMs = 20_000) {
  vi.spyOn(ChromeProcess.prototype, 'start').mockResolvedValue();
  const order: string[] = [];
  let currentUrl = 'https://www.vinted.de/catalog';
  const page = {
    url: () => currentUrl,
    evaluate: vi.fn(async () => ({ kind: 'response', status: 200, headers: [], body: 'catalog' })),
    close: vi.fn(async () => {
      order.push('close');
    }),
  };
  const replacement = { ...page, close: vi.fn() };
  const session = Object.assign(new EventEmitter(), {
    send: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main' } } };
      if (method === 'Runtime.evaluate') return { result: { type: 'boolean', value: false } };
      if (method === 'Page.navigate') {
        currentUrl = String(params?.url ?? 'https://www.vinted.de/catalog');
        queueMicrotask(() =>
          session.emit('Fetch.requestPaused', {
            requestId: 'main',
            frameId: 'main',
            resourceType: 'Document',
            request: { url: String(params?.url ?? 'https://www.vinted.de/catalog') },
            responseStatusCode: status,
            responseHeaders: status === 403 ? [{ name: 'cf-mitigated', value: 'challenge' }] : [],
          }),
        );
      }
      if (method === 'Fetch.takeResponseBodyAsStream') return { stream: 'body' };
      if (method === 'IO.read')
        return { data: status === 403 ? 'challenge' : 'catalog', eof: true };
      if (method === 'Fetch.fulfillRequest')
        queueMicrotask(() =>
          session.emit('Page.lifecycleEvent', {
            frameId: 'main',
            loaderId: 'catalog',
            name: 'load',
          }),
        );
      if (method === 'Page.navigate') return { loaderId: 'catalog' };
      return {};
    }),
    detach: vi.fn(async () => undefined),
  });
  const context = {
    pages: vi.fn(() => [page]),
    newPage: vi.fn(async () => {
      order.push('open');
      return replacement;
    }),
    newCDPSession: vi.fn(async () => session),
  };
  const disconnect = vi.fn(async () => undefined);
  const connection = { contexts: () => [context], close: disconnect };
  vi.mocked(chromium.connectOverCDP)
    .mockReset()
    .mockResolvedValue(connection as never);
  const browser = new ChromeVintedBrowser('https://www.vinted.de', {
    profileDir: '/unused',
    cdpPort: 9228,
    requestTimeoutMs,
  });
  return { browser, context, page, replacement, session, disconnect, order, connection };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('ChromeVintedBrowser lifecycle', () => {
  it('keeps catalog and item switches paced without extra catalog document warmups', async () => {
    const { browser, session, page } = setup(200);
    const targets = [
      'https://www.vinted.de/catalog?brand_ids=362',
      'https://www.vinted.de/items/1001-carhartt-fleece',
      'https://www.vinted.de/catalog?brand_ids=362&page=2',
      'https://www.vinted.de/items/1002-carhartt-fleece',
      'https://www.vinted.de/catalog?brand_ids=362&page=3',
      'https://www.vinted.de/catalog?brand_ids=362&page=4',
    ];
    let time = 0;
    const starts: number[] = [];
    const budget = new RequestBudget(30, () => time);
    const paced = pacedVintedFetch((url, init) => browser.fetch(url, init), {
      minimumIntervalMs: 2500,
      requestTimeoutMs: 20_000,
      now: () => time,
      sleep: async (delay) => {
        time += delay;
      },
      assertCanStart: () => {
        expect(budget.hasCapacity()).toBe(true);
      },
      recordStart: () => {
        budget.record();
        starts.push(time);
      },
    });
    for (const target of targets) expect((await paced(target)).status).toBe(200);

    expect(starts).toEqual([0, 2500, 5000, 7500, 10000, 12500]);
    expect(budget.usageRatio()).toBe(6 / 30);
    expect(
      session.send.mock.calls
        .filter(([method]) => method === 'Page.navigate')
        .map(([, params]) => params?.url),
    ).toEqual([targets[0], targets[1], targets[3]]);
    expect(page.evaluate).toHaveBeenCalledTimes(3);
    expect(page.url()).toBe(targets[3]);
    expect(browser.needsRestart).toBe(false);
  });

  it('reads an exact public item in the existing guarded browser session', async () => {
    const { browser, session } = setup(200);
    const url = 'https://www.vinted.de/items/10693973187-giacca-carhartt';
    expect((await browser.fetch(url)).status).toBe(200);
    expect(session.send).toHaveBeenCalledWith('Page.navigate', { url });
    expect(session.send.mock.calls.filter(([method]) => method === 'Page.navigate')).toHaveLength(
      1,
    );
  });

  it.each([
    'https://other.example/items/1001-jacket',
    'https://user@www.vinted.de/items/1001-jacket',
    'https://www.vinted.de/items/1001/edit',
    'https://www.vinted.de/items/1001-jacket?redirect=/login',
    'https://www.vinted.de/items/1001-jacket#details',
    'https://www.vinted.de/items/0-jacket',
    'https://www.vinted.de/api/v2/items/1001',
  ])('refuses an unsupported comparison target before browser startup: %s', async (url) => {
    const { browser } = setup();
    await expect(browser.fetch(url)).rejects.toThrow('Ungültige Vinted-Katalogadresse');
    expect(ChromeProcess.prototype.start).not.toHaveBeenCalled();
  });

  it('keeps item paths outside the manual catalog entry point', async () => {
    const { browser } = setup();
    await expect(
      browser.openManual(new URL('https://www.vinted.de/items/1001-jacket')),
    ).rejects.toThrow();
    expect(ChromeProcess.prototype.start).not.toHaveBeenCalled();
  });

  it('rejects an item document controlled by a service worker', async () => {
    const { browser, session } = setup(200);
    const send = session.send.getMockImplementation()!;
    session.send.mockImplementation(async (method: string, params?: Record<string, unknown>) =>
      method === 'Runtime.evaluate'
        ? { result: { type: 'boolean', value: true } }
        : send(method, params),
    );
    await expect(browser.fetch('https://www.vinted.de/items/1001-jacket')).rejects.toMatchObject({
      kind: 'network_error',
    });
  });

  it('warms up once and then reads the catalog without a second document navigation', async () => {
    const { browser, session, page } = setup(200);
    await browser.fetch('https://www.vinted.de/catalog');
    await browser.fetch('https://www.vinted.de/catalog?brand_ids=53');
    expect(session.send.mock.calls.filter(([method]) => method === 'Page.navigate')).toHaveLength(
      1,
    );
    expect(page.evaluate).toHaveBeenCalled();
  });

  it('serializes simultaneous first readers until the complete warmup has finished', async () => {
    const { browser, session, page } = setup(200);
    await Promise.all([
      browser.fetch('https://www.vinted.de/catalog'),
      browser.fetch('https://www.vinted.de/catalog?brand_ids=53'),
    ]);
    expect(session.send.mock.calls.filter(([method]) => method === 'Page.navigate')).toHaveLength(
      1,
    );
    expect(page.evaluate).toHaveBeenCalledTimes(1);
  });

  it('does not accept a successful warmup from a page controlled by a service worker', async () => {
    const { browser, session } = setup(200);
    const send = session.send.getMockImplementation()!;
    session.send.mockImplementation(async (method: string) =>
      method === 'Runtime.evaluate' ? { result: { type: 'boolean', value: true } } : send(method),
    );
    await expect(browser.fetch('https://www.vinted.de/catalog')).rejects.toMatchObject({
      kind: 'network_error',
    });
  });

  it('returns an opaque redirect through the original guarded navigation path once', async () => {
    const { browser, session, page } = setup(200);
    await browser.fetch('https://www.vinted.de/catalog');
    page.evaluate.mockResolvedValueOnce({ kind: 'document-required' } as never);
    await browser.fetch('https://www.vinted.de/catalog');
    expect(session.send.mock.calls.filter(([method]) => method === 'Page.navigate')).toHaveLength(
      2,
    );
  });

  it('returns a challenge unchanged and does not retry it as a navigation', async () => {
    const { browser, session, page } = setup(200);
    await browser.fetch('https://www.vinted.de/catalog');
    page.evaluate.mockResolvedValueOnce({
      kind: 'response',
      status: 200,
      headers: [['cf-mitigated', 'challenge']],
      body: 'challenge-running',
    } as never);
    const response = await browser.fetch('https://www.vinted.de/catalog');
    expect(response.headers.get('cf-mitigated')).toBe('challenge');
    expect(await response.text()).toBe('challenge-running');
    expect(session.send.mock.calls.filter(([method]) => method === 'Page.navigate')).toHaveLength(
      1,
    );
  });

  it('falls back to guarded document navigation on a transient in-page transport failure and resumes slim reads', async () => {
    const { browser, page, context, session } = setup(200);
    await browser.fetch('https://www.vinted.de/catalog');
    page.evaluate.mockResolvedValueOnce({ kind: 'network', errorName: 'TypeError' } as never);
    expect((await browser.fetch('https://www.vinted.de/catalog')).ok).toBe(true);
    expect((await browser.fetch('https://www.vinted.de/catalog')).ok).toBe(true);
    expect(session.send.mock.calls.filter(([method]) => method === 'Page.navigate')).toHaveLength(
      2,
    );
    expect(context.newPage).not.toHaveBeenCalled();
    expect(browser.needsRestart).toBe(false);
  });

  it('rewarms a replacement tab after both in-page and guarded document reads fail', async () => {
    const { browser, page, context, session } = setup(200);
    context.newPage.mockResolvedValue(page as never);
    await browser.fetch('https://www.vinted.de/catalog');
    page.evaluate.mockResolvedValueOnce({ kind: 'network' } as never);
    const originalSend = session.send.getMockImplementation()!;
    session.send.mockImplementationOnce(async (method: string, params?: Record<string, unknown>) =>
      method === 'Page.enable'
        ? Promise.reject(new Error('transport lost'))
        : originalSend(method, params),
    );
    await expect(browser.fetch('https://www.vinted.de/catalog')).rejects.toThrow('transport lost');
    expect((await browser.fetch('https://www.vinted.de/catalog')).ok).toBe(true);
    expect(context.newPage).toHaveBeenCalledTimes(1);
    expect(browser.needsRestart).toBe(false);
  });

  it('runs warmed catalog reads concurrently across dedicated browser tabs when configured', async () => {
    const { context, page, disconnect } = setup(200);
    let releaseFirst!: () => void;
    let releaseSecond!: () => void;
    const secondPage = {
      url: () => 'https://www.vinted.de/catalog',
      evaluate: vi.fn(
        () =>
          new Promise((resolve) => {
            releaseSecond = () =>
              resolve({ kind: 'response', status: 200, headers: [], body: 'b' });
          }),
      ),
      close: vi.fn(async () => undefined),
    };
    const pages = [page];
    context.pages.mockImplementation(() => pages);
    context.newPage.mockImplementation(async () => {
      pages.push(secondPage as never);
      return secondPage as never;
    });
    const browser = new ChromeVintedBrowser('https://www.vinted.de', {
      profileDir: '/unused',
      cdpPort: 9228,
      concurrency: 2,
    });

    // Erstes Warmup seriell auf Slot 0
    expect((await browser.fetch('https://www.vinted.de/catalog')).ok).toBe(true);
    // Zweiten Tab einmal einwärmen
    page.evaluate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseFirst = () => resolve({ kind: 'response', status: 200, headers: [], body: 'a' });
        }),
    );
    const first = browser.fetch('https://www.vinted.de/catalog?catalog_ids=1858');
    await vi.waitFor(() => expect(page.evaluate).toHaveBeenCalledTimes(1));
    const second = browser.fetch('https://www.vinted.de/catalog?catalog_ids=2050');
    // Slot 1 startet parallel auf eigenem Tab, während Slot 0 noch auf Antwort wartet
    await vi.waitFor(() => expect(context.newPage).toHaveBeenCalledTimes(1));
    expect((await second).status).toBe(200);
    releaseFirst();
    expect((await first).status).toBe(200);
    expect(chromium.connectOverCDP).toHaveBeenCalledTimes(1);
    expect(disconnect).not.toHaveBeenCalled();
    expect(browser.needsRestart).toBe(false);
    expect(releaseSecond).toBeUndefined();
    await browser.close();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('reuses the CDP connection across requests and reconnects cleanly after a disconnect event', async () => {
    const { browser, disconnect, session } = setup(200);
    const events = new EventEmitter();
    let connected = true;
    const managedConnection = Object.assign(events, {
      contexts: () => [
        {
          pages: () => [
            {
              url: () => 'https://www.vinted.de/catalog',
              evaluate: vi.fn(async () => ({
                kind: 'response',
                status: 200,
                headers: [],
                body: 'catalog',
              })),
              close: vi.fn(async () => undefined),
            },
          ],
          newPage: vi.fn(),
          newCDPSession: vi.fn(async () => session),
        },
      ],
      isConnected: () => connected,
      close: disconnect,
    });
    vi.mocked(chromium.connectOverCDP)
      .mockReset()
      .mockResolvedValue(managedConnection as never);

    expect((await browser.fetch('https://www.vinted.de/catalog')).status).toBe(200);
    expect((await browser.fetch('https://www.vinted.de/catalog?page=2')).status).toBe(200);
    expect(chromium.connectOverCDP).toHaveBeenCalledTimes(1);
    expect(disconnect).not.toHaveBeenCalled();

    connected = false;
    events.emit('disconnected');
    connected = true;
    expect((await browser.fetch('https://www.vinted.de/catalog?page=3')).status).toBe(200);
    expect(chromium.connectOverCDP).toHaveBeenCalledTimes(2);
    expect(browser.needsRestart).toBe(false);
  });

  it('tolerates a single transient CDP connect timeout before requiring a restart', async () => {
    const { browser, connection } = setup(200);
    vi.mocked(chromium.connectOverCDP)
      .mockRejectedValueOnce(new Error('browserType.connectOverCDP: Timeout 10000ms exceeded.'))
      .mockResolvedValueOnce(connection as never);

    await expect(browser.fetch('https://www.vinted.de/catalog')).rejects.toThrow('Timeout');
    expect(browser.needsRestart).toBe(false);
    expect((await browser.fetch('https://www.vinted.de/catalog')).status).toBe(200);
    expect(browser.needsRestart).toBe(false);
  });

  it('requires a restart after two consecutive CDP connect failures and throws BrowserRestartPendingError afterwards', async () => {
    const { browser } = setup(200);
    vi.mocked(chromium.connectOverCDP)
      .mockRejectedValueOnce(new Error('connect 1'))
      .mockRejectedValueOnce(new Error('connect 2'));

    await expect(browser.fetch('https://www.vinted.de/catalog')).rejects.toThrow('connect 1');
    expect(browser.needsRestart).toBe(false);
    await expect(browser.fetch('https://www.vinted.de/catalog')).rejects.toThrow('connect 2');
    expect(browser.needsRestart).toBe(true);
    await expect(browser.fetch('https://www.vinted.de/catalog')).rejects.toBeInstanceOf(
      BrowserRestartPendingError,
    );
  });

  it('starts no document when cancelled during CDP connection and disconnects a late client', async () => {
    const { browser, connection, context, disconnect } = setup();
    let release: () => void = () => undefined;
    vi.mocked(chromium.connectOverCDP).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve(connection as never);
        }),
    );
    const controller = new AbortController();
    const fetching = browser.fetch('https://www.vinted.de/catalog', { signal: controller.signal });
    const rejected = expect(fetching).rejects.toThrow('cancelled');
    await vi.waitFor(() => expect(chromium.connectOverCDP).toHaveBeenCalledTimes(1));
    controller.abort(new Error('cancelled'));
    release();
    await rejected;
    await vi.waitFor(() => expect(disconnect).toHaveBeenCalled());
    expect(context.newCDPSession).not.toHaveBeenCalled();
  });

  it('times out a stalled CDP connection and allows a fresh complete warmup', async () => {
    const { browser, connection, context, disconnect } = setup(200, 50);
    let release: () => void = () => undefined;
    vi.mocked(chromium.connectOverCDP).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve(connection as never);
        }),
    );
    await expect(browser.fetch('https://www.vinted.de/catalog')).rejects.toMatchObject({
      kind: 'timeout',
    });
    expect(context.newCDPSession).not.toHaveBeenCalled();
    release();
    await vi.waitFor(() => expect(disconnect).toHaveBeenCalledTimes(1));
    expect((await browser.fetch('https://www.vinted.de/catalog')).ok).toBe(true);
    expect(browser.needsRestart).toBe(false);
  });
  it('replaces the tab before request sixteen, including completed HTTP rejections', async () => {
    const { browser, context, page, order } = setup();
    for (let index = 0; index < 15; index++)
      expect((await browser.fetch('https://www.vinted.de/catalog')).status).toBe(403);
    expect(context.newPage).not.toHaveBeenCalled();
    await browser.fetch('https://www.vinted.de/catalog');
    expect(context.newPage).toHaveBeenCalledTimes(1);
    expect(page.close).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['open', 'close']);
  });

  it('respects a higher configured tab reuse threshold', async () => {
    const { context } = setup();
    const browser = new ChromeVintedBrowser('https://www.vinted.de', {
      profileDir: '/tmp/sniper-profile',
      cdpPort: 9222,
      maxRequestsPerTab: 40,
    });
    for (let index = 0; index < 40; index++)
      expect((await browser.fetch('https://www.vinted.de/catalog')).status).toBe(403);
    expect(context.newPage).not.toHaveBeenCalled();
    await browser.fetch('https://www.vinted.de/catalog');
    expect(context.newPage).toHaveBeenCalledTimes(1);
  });

  it('does not keep opening tabs after the old tab cannot be closed', async () => {
    const { browser, context, page } = setup();
    for (let index = 0; index < 15; index++) await browser.fetch('https://www.vinted.de/catalog');
    page.close.mockRejectedValueOnce(new Error('renderer unavailable'));
    await expect(browser.fetch('https://www.vinted.de/catalog')).rejects.toThrow();
    await expect(browser.fetch('https://www.vinted.de/catalog')).rejects.toThrow();
    expect(context.newPage).toHaveBeenCalledTimes(1);
  });

  it('bounds a stuck outer detach and marks the browser for restart', async () => {
    const { session } = setup();
    const browser = new ChromeVintedBrowser('https://www.vinted.de', {
      profileDir: '/unused',
      cdpPort: 9228,
      cleanupTimeoutMs: 250,
    });
    session.detach.mockImplementationOnce(() => new Promise(() => undefined));
    const response = await Promise.race([
      browser.fetch('https://www.vinted.de/catalog'),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 800)),
    ]);
    expect(response?.status).toBe(403);
    expect(browser).toHaveProperty('needsRestart', true);
  });
  it('shares concurrent watchdog and main-loop shutdowns', async () => {
    const { browser } = setup();
    let release: () => void = () => undefined;
    const stop = vi.spyOn(ChromeProcess.prototype, 'stop').mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const first = browser.close();
    const second = browser.close();
    await Promise.resolve();
    expect(stop).toHaveBeenCalledTimes(1);
    release();
    await Promise.all([first, second]);
  });

  it('bounds an unresponsive disconnect after a dropped connection and marks the browser for restart', async () => {
    const { connection, disconnect } = setup();
    const droppedConnection = { ...connection, isConnected: () => false };
    vi.mocked(chromium.connectOverCDP)
      .mockReset()
      .mockResolvedValue(droppedConnection as never);
    disconnect.mockImplementationOnce(() => new Promise(() => undefined));
    const browser = new ChromeVintedBrowser('https://www.vinted.de', {
      profileDir: '/unused',
      cdpPort: 9228,
      cleanupTimeoutMs: 250,
    });
    const response = await Promise.race([
      browser.fetch('https://www.vinted.de/catalog'),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 800)),
    ]);
    expect(response?.status).toBe(403);
    expect(browser).toHaveProperty('needsRestart', true);
  });

  it('starts no document after shutdown begins during connection setup', async () => {
    const { browser, connection, context } = setup();
    let release: () => void = () => undefined;
    vi.mocked(chromium.connectOverCDP).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve(connection as never);
        }),
    );
    const fetching = browser.fetch('https://www.vinted.de/catalog');
    await vi.waitFor(() => expect(chromium.connectOverCDP).toHaveBeenCalledTimes(1));
    await browser.close();
    release();
    await expect(fetching).rejects.toThrow();
    expect(context.newCDPSession).not.toHaveBeenCalled();
  });
});
