import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseChromeSessionConfiguration } from '../runtime/chrome-session-config.ts';
import {
  camoucatOpenboxConfig,
  loadOrCreateCamoucatIdentity,
  resolveCamoucatScreenConfig,
} from '../runtime/camoucat-session.ts';

const configuration = { headless: false, locale: 'de-DE', viewport: { width: 1280, height: 900 } };

test('starts ordinary Chrome with its persistent directory and without automation arguments', () => {
  const result = parseChromeSessionConfiguration(configuration);
  assert.deepEqual({ width: result.width, height: result.height }, configuration.viewport);
  assert.ok(result.argumentsList.includes('--user-data-dir=/profile'));
  assert.ok(result.argumentsList.includes('--remote-debugging-port=9223'));
  assert.equal(result.argumentsList.at(-1), 'about:blank');
  assert.equal(
    result.argumentsList.some((argument) =>
      /enable-automation|no-sandbox|user-agent/.test(argument),
    ),
    false,
  );
});

test('keeps authenticated upstream credentials out of browser arguments', () => {
  const result = parseChromeSessionConfiguration({
    ...configuration,
    proxy: {
      server: 'http://196.44.122.35:12323',
      username: 'fixture-user',
      password: 'fixture-password',
    },
  });
  assert.ok(result.argumentsList.includes('--proxy-server=http://127.0.0.1:3128'));
  assert.ok(result.argumentsList.includes('--proxy-bypass-list=<-loopback>'));
  assert.equal(
    result.argumentsList.some((argument) => /fixture-user|fixture-password/.test(argument)),
    false,
  );
  assert.equal(result.proxy?.password, 'fixture-password');
});

test('rejects unknown settings, invalid dimensions, headless mode and unsafe proxy addresses', () => {
  for (const invalid of [
    { ...configuration, args: ['--no-sandbox'] },
    { ...configuration, engine: 'webkit' },
    { ...configuration, headless: true },
    { ...configuration, locale: '--no-sandbox' },
    { ...configuration, viewport: { width: -1, height: 900 } },
    { ...configuration, viewport: { width: 1280, height: 900, extra: true } },
    { ...configuration, proxy: { server: 'http://127.0.0.1:8000' } },
    { ...configuration, proxy: { server: 'http://user:password@196.44.122.35:12323' } },
    { ...configuration, proxy: { server: 'socks5://196.44.122.35:12323' } },
    { ...configuration, proxy: { server: 'http://196.44.122.35:12323', password: 123 } },
  ])
    assert.throws(() => parseChromeSessionConfiguration(invalid));
});

test('keeps the cloud Chrome in German for new and existing profiles', async () => {
  const dockerfile = await readFile(
    new URL('../Dockerfile.chromium-session', import.meta.url),
    'utf8',
  );
  // Linux-Chrome ignoriert --lang; die Oberfläche folgt LANG/LANGUAGE.
  assert.match(dockerfile, /^ENV .* LANG=de_DE\.UTF-8 LANGUAGE=de_DE:de$/mu);
  // Bestehende Profile behalten sonst ihre gespeicherte englische Sprachliste.
  assert.match(
    dockerfile,
    /'\{"ForcedLanguages":\["de-DE","de","en-US","en"\]\}' > \/etc\/opt\/chrome\/policies\/managed\/flipbase-languages\.json/u,
  );
});

test('accepts optional camoucat session engine and persists one Windows identity per profile', async () => {
  assert.equal(parseChromeSessionConfiguration(configuration).engine, 'chrome');
  assert.equal(
    parseChromeSessionConfiguration({ ...configuration, engine: 'camoucat' }).engine,
    'camoucat',
  );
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
