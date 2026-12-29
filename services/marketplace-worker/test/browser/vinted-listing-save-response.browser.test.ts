import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firefox } from 'playwright';
import { observeVintedListingSave } from '../../src/vinted-listing-save-response.ts';
import { recordVintedWriteRequests } from '../../src/vinted-write-request-shape.ts';

const target = '/api/v2/item_upload/items/98765';

test('Firefox ordnet nur die neue Schreibantwort des Hauptframes der Bearbeitung zu', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const writes: string[] = [];
    await page.route('**/*', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/start')
        return route.fulfill({ contentType: 'text/html', body: '<iframe src="/frame"></iframe>' });
      if (url.pathname === '/frame')
        return route.fulfill({ contentType: 'text/html', body: '<main></main>' });
      if (request.method() !== 'GET') writes.push(url.pathname + url.search);
      if (url.pathname === target && url.search === '?save')
        return route.fulfill({ json: { item: { id: 98765 } } });
      return route.fulfill({ status: 422 });
    });
    await page.goto('https://www.vinted.de/start');
    const frame = page.frames().find((frame) => frame !== page.mainFrame())!;
    const observer = await observeVintedListingSave(page, '98765', 5_000);
    const recorder = await recordVintedWriteRequests(page);
    await frame.evaluate(async (url) => {
      await fetch(url, { method: 'PUT' });
    }, target);
    await page.evaluate(async (url) => {
      await fetch(url);
      await fetch(url + '1', { method: 'PUT' });
      await fetch(url, { method: 'DELETE' });
      const response = await fetch(url + '?save', { method: 'PATCH' });
      await response.text();
      location.href = '/frame';
    }, target);
    await page.waitForURL('https://www.vinted.de/frame');
    assert.deepEqual(await observer.result, { outcome: 'saved', item: { id: 98765 } });
    await observer.close();
    await recorder.close();
    assert.deepEqual(writes, [target, target + '1', target, target + '?save']);
    assert.deepEqual(
      recorder.shapes().map(({ method, status }) => [method, status]),
      [
        ['PUT', 422],
        ['DELETE', 422],
        ['PATCH', 200],
      ],
    );
  } finally {
    await browser.close();
  }
});

test('HTTP-Erfolg allein bestätigt keinen Artikel, verspätete und fremde Antworten bleiben außen vor', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    let release: () => void = () => undefined;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/start')
        return route.fulfill({ contentType: 'text/html', body: '<main></main>' });
      if (url.search === '?before') {
        await blocked;
        return route.fulfill({ status: 422 });
      }
      if (url.search === '?empty') return route.fulfill({ status: 204 });
      if (url.search === '?wrong') return route.fulfill({ json: { item: { id: 98766 } } });
      if (url.search === '?broken')
        return route.fulfill({ contentType: 'application/json', body: '{' });
      if (url.search === '?large')
        return route.fulfill({ json: { item: { id: 98765, text: 'x'.repeat(1_048_576) } } });
      return route.fulfill({ contentType: 'text/html', body: '{"item":{"id":98765}}' });
    });
    await page.goto('https://www.vinted.de/start');
    const send = (query: string) =>
      page.evaluate(async (url) => {
        const response = await fetch(url, { method: 'POST' });
        await response.text();
      }, target + query);
    const recorder = await recordVintedWriteRequests(page);
    const started = page.waitForRequest((request) => request.url().endsWith('?before'));
    const previous = send('?before');
    await started;
    await recorder.close();
    for (const query of ['?empty', '?broken', '?large', '?html', '?wrong']) {
      const observer = await observeVintedListingSave(page, '98765', 5_000);
      if (query === '?empty') {
        release();
        await previous;
      }
      await send(query);
      assert.deepEqual(await observer.result, { outcome: 'acknowledged' }, query);
      await observer.close();
    }
    // Beim Schließen noch offene Anfragen dürfen auch durch eine spätere Antwort nicht umgeschrieben werden.
    assert.deepEqual(
      recorder.shapes().map(({ status }) => status),
      [null],
    );
    const closed = await observeVintedListingSave(page, '98765', 5_000);
    await closed.close();
    assert.equal(await closed.result, null);
    const timeout = await observeVintedListingSave(page, '98765', 10);
    assert.equal(await timeout.result, null);
    await timeout.close();
  } finally {
    await browser.close();
  }
});

test('Die Antwort zählt auch vom umgelenkten Dienst; nach 401 gilt Vinteds eigene Wiederholung', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const statuses = [401, 200, 422];
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === 'www.vinted.de')
        return route.fulfill({ contentType: 'text/html', body: '<main></main>' });
      return route.fulfill({
        status: statuses.shift()!,
        headers: { 'Access-Control-Allow-Origin': 'https://www.vinted.de' },
        json: { item: { id: 98765 } },
      });
    });
    await page.goto('https://www.vinted.de/start');
    const send = (service: string) =>
      page.evaluate(
        async (url) => {
          const response = await fetch(url, { method: 'POST' });
          await response.text();
        },
        'https://' + service + target,
      );
    const saved = await observeVintedListingSave(page, '98765', 5_000);
    await send('core.vinted.de');
    await send('core.vinted.de');
    assert.deepEqual(await saved.result, { outcome: 'saved', item: { id: 98765 } });
    await saved.close();
    const rejected = await observeVintedListingSave(page, '98765', 5_000);
    await send('core.vinted.de');
    assert.deepEqual(await rejected.result, { outcome: 'rejected', httpStatus: 422 });
    await rejected.close();
  } finally {
    await browser.close();
  }
});
