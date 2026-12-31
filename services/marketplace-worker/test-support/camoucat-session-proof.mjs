import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readdir, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { mock } from 'node:test';
import { firefox } from 'playwright';

async function checkProfileCache(context, phase) {
  // Dieselbe lokale Origin nach dem Containerwechsel. Routing über Playwright würde den Cache deaktivieren.
  const chunk = Buffer.alloc(1024 * 1024, 42);
  const server = createServer((request, response) => {
    if (request.url.startsWith('/asset/')) {
      response.writeHead(200, {
        'Cache-Control': 'public, max-age=3600',
        'Content-Length': chunk.length,
      });
      response.end(chunk);
      return;
    }
    if (phase === 'write')
      response.setHeader('Set-Cookie', 'login=fixture; HttpOnly; Max-Age=3600; Path=/');
    response.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': 'text/html' });
    response.end(request.headers.cookie?.includes('login=fixture') ? 'signed-in' : 'anonymous');
  });
  server.listen(18457, '127.0.0.1');
  await once(server, 'listening');
  const page = await context.newPage();
  try {
    await page.goto('http://127.0.0.1:18457/');
    const restored = phase === 'read';
    assert.equal(await page.locator('body').textContent(), restored ? 'signed-in' : 'anonymous');
    assert.equal(
      await page.evaluate(() => localStorage.getItem('draft')),
      restored ? 'saved' : null,
    );
    if (phase === 'write') {
      await page.evaluate(async () => {
        localStorage.setItem('draft', 'saved');
        for (let i = 0; i < 160; i++) {
          const bytes = await (await fetch('/asset/' + i)).arrayBuffer();
          if (bytes.byteLength !== 1024 * 1024) throw new Error('Unvollständige Testdatei');
        }
      });
    } else if (restored) {
      // Nach 160 MiB Daten muss der Cache aktiv sein und ältere Einträge verdrängt haben.
      const path = '/profile/camoucat/cache2/entries';
      const files = await readdir(path);
      const sizes = await Promise.all(
        files.map(async (name) => (await stat(path + '/' + name)).size),
      );
      const mib = sizes.reduce((sum, size) => sum + size, 0) / 1024 ** 2;
      assert.ok(mib > 64 && mib < 136, `Unerwartete Cachegröße: ${mib} MiB`);
      console.log(`Camoucat: ${mib.toFixed(1)} MiB nach 160 MiB Testdaten und Neustart`);
    }
  } finally {
    await page.close();
    server.close();
  }
}

const phase = process.argv[2];
// Der echte Start läuft unverändert durch. user.js ist danach nicht mehr zuverlässig vorhanden.
const launch = mock.method(firefox, 'launchPersistentContext');
const { sessionReady } = await import('../runtime/chromium-session.ts');
const session = await sessionReady.catch(() => undefined);
launch.mock.restore();
if (!session) {
  assert.equal(phase, 'blocked');
} else {
  assert.notEqual(phase, 'blocked');
  assert.equal(launch.mock.callCount(), 1);
  const prefs = launch.mock.calls[0].arguments[1].firefoxUserPrefs;
  assert.equal(prefs['browser.cache.disk.smart_size.enabled'], false);
  assert.equal(prefs['browser.cache.disk.capacity'], 131072);
  const { context, desktop } = session;
  const marker = (await context.cookies('https://fixture.invalid')).find(
    (cookie) => cookie.name === 'fixture_marker',
  );
  if (phase === 'write' || phase === 'recovery-write') {
    assert.equal(marker, undefined);
    await context.addCookies([
      {
        name: 'fixture_marker',
        value: 'persistent',
        domain: 'fixture.invalid',
        path: '/',
        expires: Math.floor(Date.now() / 1000) + 3600,
      },
    ]);
  } else if (phase === 'isolated') assert.equal(marker, undefined);
  else assert.equal(marker?.value, 'persistent');
  if (!phase.startsWith('recovery-')) {
    if (['write', 'read', 'isolated'].includes(phase)) await checkProfileCache(context, phase);
    const page = context.pages()[0];
    await page.setContent(
      '<html><body style="margin:0"><textarea aria-label="Fixture" style="width:100vw;height:100vh;box-sizing:border-box"></textarea></body></html>',
    );
    await desktop.capture();
    await desktop.click(0.5, 0.75);
    await desktop.type('native-desktop-fixture-x');
    await desktop.press('Backspace');
    await desktop.drag([
      { x: 0.2, y: 0.5, elapsedMs: 0 },
      { x: 0.7, y: 0.5, elapsedMs: 150 },
    ]);
    assert.equal(await page.locator('textarea').inputValue(), 'native-desktop-fixture-');
    if (phase === 'native-read')
      await (
        await import('./vinted-desktop-login-smoke.mjs')
      ).verifyVintedDesktopLogin(session.connection);
  }
  await writeFile('/tmp/camoucat-proof-ready', 'ok', { flag: 'wx', mode: 0o600 });
}
