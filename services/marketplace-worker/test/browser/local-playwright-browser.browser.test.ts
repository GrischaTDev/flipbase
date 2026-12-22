import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firefox } from 'playwright';
import { LocalPlaywrightBrowser } from '../../src/local-playwright-browser.ts';

test('lokaler Worker öffnet Firefox, liefert eine Vorschau und beendet das reservierte Profil', async (t) => {
  const url = 'https://fixture.invalid/start';
  const browser = await firefox.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.route('**/*', (route) =>
      route.request().url() === url
        ? route.fulfill({ contentType: 'text/html', body: '<main>Lokale Testseite</main>' })
        : route.abort(),
    );
    // Die Testseite fängt alle Anfragen ab. Kein Aufruf verlässt den Browser.
    t.mock.method(context, 'newPage', async () => page);
    t.mock.method(browser, 'newContext', async () => context);
    const launch = t.mock.method(firefox, 'launch', async () => browser);
    const worker = new LocalPlaywrightBrowser(url);
    const handle = await worker.open('fixture');
    await assert.rejects(worker.open('fixture'), /Browserprofil/);
    assert.equal(launch.mock.callCount(), 1);
    await handle.run(async (info) => {
      assert.equal(info.version(), browser.version());
      const image = await info.capture!();
      assert.deepEqual([...image.subarray(0, 3)], [255, 216, 255]);
    });
    await handle.close();
    assert.equal(browser.isConnected(), false);
  } finally {
    if (browser.isConnected()) await browser.close();
  }
});
