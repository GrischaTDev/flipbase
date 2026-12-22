import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseSessionConfiguration } from '../runtime/session-config.ts';
import {
  camoucatOpenboxConfig,
  loadOrCreateCamoucatIdentity,
  resolveCamoucatScreenConfig,
} from '../runtime/camoucat-session.ts';

const configuration = { headless: false, locale: 'de-DE', viewport: { width: 1280, height: 900 } };

test('Sitzung übernimmt nur Fenstermaße und optionale Proxykonfiguration', () => {
  assert.deepEqual(parseSessionConfiguration(configuration), configuration.viewport);
  const proxy = {
    server: 'http://196.44.122.35:12323',
    username: 'fixture-user',
    password: 'fixture-password',
  };
  assert.deepEqual(parseSessionConfiguration({ ...configuration, proxy }), {
    ...configuration.viewport,
    proxy: { ...proxy, server: proxy.server + '/' },
  });
});

test('rejects unknown settings, invalid dimensions, headless mode and unsafe proxy addresses', () => {
  for (const invalid of [
    { ...configuration, args: ['--no-sandbox'] },
    { ...configuration, engine: 'webkit' },
    { ...configuration, engine: 'chrome' },
    { ...configuration, headless: true },
    { ...configuration, locale: '--no-sandbox' },
    { ...configuration, viewport: { width: -1, height: 900 } },
    { ...configuration, viewport: { width: 1280, height: 900, extra: true } },
    { ...configuration, proxy: { server: 'http://127.0.0.1:8000' } },
    { ...configuration, proxy: { server: 'http://user:password@196.44.122.35:12323' } },
    { ...configuration, proxy: { server: 'socks5://196.44.122.35:12323' } },
    { ...configuration, proxy: { server: 'http://196.44.122.35:12323', password: 123 } },
  ])
    assert.throws(() => parseSessionConfiguration(invalid));
});

test('Das Sitzungsimage enthält nur Camoucat und verwendet die deutsche Sprachumgebung', async () => {
  const dockerfile = await readFile(
    new URL('../Dockerfile.chromium-session', import.meta.url),
    'utf8',
  );
  assert.match(dockerfile, /^ENV .* LANG=de_DE\.UTF-8 LANGUAGE=de_DE:de$/mu);
  assert.match(dockerfile, /COPY --from=camoucat-build \/opt\/camoucat/);
  assert.doesNotMatch(dockerfile, /google-chrome|dl\.google\.com|chrome-window-close/);
});

test('Camoucat behält die vorhandene Identität eines Profils', async () => {
  const root = await mkdtemp(join(tmpdir(), 'flipbase-camoucat-id-'));
  try {
    const file = join(root, 'camoucat-identity.json');
    const first = await loadOrCreateCamoucatIdentity(file);
    const second = await loadOrCreateCamoucatIdentity(file);
    assert.equal(first.os, 'windows');
    assert.deepEqual(second, first);
    assert.match(camoucatOpenboxConfig, /<decor>no<\/decor>/u);
    assert.match(
      camoucatOpenboxConfig,
      /<position force="yes">\s*<x>0<\/x>\s*<y>0<\/y>\s*<\/position>/u,
    );
    assert.match(camoucatOpenboxConfig, /<maximized>yes<\/maximized>/u);
    assert.deepEqual(
      resolveCamoucatScreenConfig(
        { screen: { width: 1280, height: 720, availHeight: 672 } },
        1280,
        900,
      ),
      { width: 1920, height: 1080, availWidth: 1920, availHeight: 1032 },
    );
    assert.deepEqual(
      resolveCamoucatScreenConfig(
        { screen: { width: 2560, height: 1440, availHeight: 1392 } },
        1280,
        900,
      ),
      { width: 2560, height: 1440, availWidth: 2560, availHeight: 1392 },
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
