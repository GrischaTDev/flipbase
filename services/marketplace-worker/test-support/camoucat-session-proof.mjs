import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { sessionReady } from '../runtime/chromium-session.ts';

const phase = process.argv[2];
const session = await sessionReady.catch(() => undefined);
if (!session) {
  assert.equal(phase, 'blocked');
} else {
  assert.notEqual(phase, 'blocked');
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
