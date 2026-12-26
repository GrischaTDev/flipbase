import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const execFileAsync = promisify(execFile);
const writeMetadataScript = fileURLToPath(
  new URL('./write-deployment-metadata.mjs', import.meta.url),
);
const verifyDeploymentScript = fileURLToPath(
  new URL('./verify-public-deployment.mjs', import.meta.url),
);
const verifyLandingScript = fileURLToPath(
  new URL('./verify-landing-deployment.mjs', import.meta.url),
);
const workflowPath = fileURLToPath(new URL('../.github/workflows/ci.yml', import.meta.url));
const landingHtml = await readFile(new URL('../landing/index.html', import.meta.url), 'utf8');
const commit = '0123456789abcdef0123456789abcdef01234567';

async function withServer(handler, callback) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');

  try {
    await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

test('schreibt die vollständige Build-SHA als auslieferbare Metadaten', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'flipbase-deployment-'));
  const output = join(directory, 'deployment.json');

  try {
    await execFileAsync(process.execPath, [writeMetadataScript, output], {
      env: { ...process.env, FLIPBASE_COMMIT: commit },
    });

    assert.deepEqual(JSON.parse(await readFile(output, 'utf8')), { commit });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('verweigert eine unvollständige Build-SHA', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'flipbase-deployment-'));
  const output = join(directory, 'deployment.json');

  try {
    await assert.rejects(
      execFileAsync(process.execPath, [writeMetadataScript, output], {
        env: { ...process.env, FLIPBASE_COMMIT: '0123456' },
      }),
      /vollständige 40-stellige Git-SHA/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('bestätigt öffentliche Startseite und exakt ausgelieferte Build-SHA', async () => {
  const buildId = 'a'.repeat(64);
  const html = `<!doctype html><html data-flipbase-build="${buildId}"><title>Flipbase</title></html>`;
  const digest = (content) => createHash('sha256').update(content).digest('hex');
  const inventory = JSON.stringify({
    version: 1,
    buildId,
    assets: [{ url: '/index.html', sha256: digest(html) }],
  });
  await withServer(
    (request, response) => {
      if (request.url === '/manifest.webmanifest') {
        response.writeHead(200, { 'content-type': 'application/manifest+json' });
        response.end(JSON.stringify({ scope: '/', start_url: '/', display: 'standalone' }));
        return;
      }
      if (request.url === '/pwa-assets.json') {
        response.writeHead(200, {
          'content-type': 'application/json',
          'cache-control': 'no-cache',
        });
        response.end(inventory);
        return;
      }
      if (request.url === '/sw.js') {
        response.writeHead(200, {
          'content-type': 'application/javascript',
          'cache-control': 'no-cache',
        });
        response.end(
          `const BUILD_ID = '${buildId}'; const INVENTORY_HASH = '${digest(inventory)}';`,
        );
        return;
      }
      if (request.url === '/') {
        response.writeHead(200, { 'content-type': 'text/html' });
        response.end(html);
        return;
      }

      if (request.url === '/deployment.json') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ commit }));
        return;
      }

      if (request.url === '/healthz') {
        response.writeHead(200, { 'content-type': 'text/plain' });
        response.end('ok');
        return;
      }

      response.writeHead(404).end();
    },
    async (baseUrl) => {
      const { stdout } = await execFileAsync(process.execPath, [
        verifyDeploymentScript,
        '--base-url',
        baseUrl,
        '--expected-commit',
        commit,
        '--attempts',
        '1',
      ]);

      assert.match(stdout, new RegExp(`Commit ${commit} ist öffentlich ausgeliefert`));
    },
  );
});

test('stoppt bei einer anderen öffentlich ausgelieferten SHA', async () => {
  const oldCommit = 'fedcba9876543210fedcba9876543210fedcba98';

  await withServer(
    (request, response) => {
      if (request.url === '/') {
        response.writeHead(200, { 'content-type': 'text/html' });
        response.end('<!doctype html>');
        return;
      }
      if (request.url === '/healthz') {
        response.writeHead(200, { 'content-type': 'text/plain' });
        response.end('ok');
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ commit: oldCommit }));
    },
    async (baseUrl) => {
      await assert.rejects(
        execFileAsync(process.execPath, [
          verifyDeploymentScript,
          '--base-url',
          baseUrl,
          '--expected-commit',
          commit,
          '--attempts',
          '1',
        ]),
        new RegExp(`Erwartet ${commit}, ausgeliefert ${oldCommit}`),
      );
    },
  );
});

test('stoppt, wenn die öffentliche Startseite nicht mit HTTP 200 antwortet', async () => {
  await withServer(
    (request, response) => {
      if (request.url === '/') {
        response.writeHead(503).end('maintenance');
        return;
      }

      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ commit }));
    },
    async (baseUrl) => {
      await assert.rejects(
        execFileAsync(process.execPath, [
          verifyDeploymentScript,
          '--base-url',
          baseUrl,
          '--expected-commit',
          commit,
          '--attempts',
          '1',
        ]),
        /Startseite antwortet mit HTTP 503 statt 200/,
      );
    },
  );
});

test('stoppt, wenn der öffentliche Healthcheck nicht exakt ok liefert', async () => {
  await withServer(
    (request, response) => {
      if (request.url === '/') {
        response.writeHead(200, { 'content-type': 'text/html' });
        response.end('<!doctype html>');
        return;
      }
      if (request.url === '/healthz') {
        response.writeHead(200, { 'content-type': 'text/plain' });
        response.end('starting');
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ commit }));
    },
    async (baseUrl) => {
      await assert.rejects(
        execFileAsync(process.execPath, [
          verifyDeploymentScript,
          '--base-url',
          baseUrl,
          '--expected-commit',
          commit,
          '--attempts',
          '1',
        ]),
        /Healthcheck liefert "starting" statt "ok"/,
      );
    },
  );
});

const landingEnHtml = await readFile(
  fileURLToPath(new URL('../landing/en/index.html', import.meta.url)),
  'utf8',
);

test('bestätigt die echte Landingpage, lokale Demo-/Formularlogik und passende CSP', async () => {
  const requests = [];
  await withServer(
    (request, response) => {
      requests.push(request.url);
      if (request.url === '/') {
        response.writeHead(200, {
          'content-type': 'text/html',
          'content-security-policy': "default-src 'self'; script-src 'self'; object-src 'none'",
        });
        response.end(landingHtml);
        return;
      }
      if (request.url === '/en/') {
        response.writeHead(200, {
          'content-type': 'text/html',
          'content-security-policy': "default-src 'self'; script-src 'self'; object-src 'none'",
        });
        response.end(landingEnHtml);
        return;
      }
      if (request.url === '/beta-application.js') {
        response.writeHead(200, { 'content-type': 'text/javascript' });
        response.end("var ENDPOINT = 'https://api.flipbase.de/functions/v1/beta-application';");
        return;
      }
      if (
        ['/landing.js', '/product-demo.js', '/analytics-consent.js', '/calculators.js'].includes(
          request.url,
        )
      ) {
        response.writeHead(200, { 'content-type': 'text/javascript' });
        response.end('');
        return;
      }
      if (request.url === '/robots.txt') {
        response.writeHead(200, { 'content-type': 'text/plain' });
        response.end('Sitemap: https://flipbase.de/sitemap.xml');
        return;
      }
      if (request.url === '/sitemap.xml') {
        response.writeHead(200, { 'content-type': 'application/xml' });
        response.end(
          '<loc>https://flipbase.de/</loc><loc>https://flipbase.de/en/</loc><loc>https://flipbase.de/vinted-feed/</loc><loc>https://flipbase.de/vinted-automatisierung/</loc><loc>https://flipbase.de/ki-fotostudio/</loc><loc>https://flipbase.de/reselling-software/</loc><loc>https://flipbase.de/reselling-buchhaltung/</loc><loc>https://flipbase.de/preise/</loc><loc>https://flipbase.de/gebuehren-vergleich/</loc><loc>https://flipbase.de/ebay-gebuehrenrechner/</loc><loc>https://flipbase.de/ratgeber/</loc><loc>https://flipbase.de/ratgeber/differenzbesteuerung-reselling/</loc><loc>https://flipbase.de/ratgeber/psttg-dac7-gewerbe-reselling/</loc><loc>https://flipbase.de/ratgeber/vinted-schneller-verkaufen/</loc><loc>https://flipbase.de/ratgeber/vinted-deals-finden/</loc>',
        );
        return;
      }
      if (request.url === '/llms.txt') {
        response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
        response.end('# Flipbase\n');
        return;
      }
      response.writeHead(404).end('<h1>Diese Seite gibt es nicht.</h1>');
    },
    async (baseUrl) => {
      const { stdout } = await execFileAsync(process.execPath, [
        verifyLandingScript,
        '--base-url',
        baseUrl,
        '--attempts',
        '1',
      ]);

      assert.match(stdout, /Landingpage \(DE\/EN\) und Formularskript sind öffentlich nutzbar/u);
      assert.ok(requests.includes('/en/'));
      assert.ok(requests.includes('/product-demo.js'));
    },
  );
});

for (const [asset, label] of [
  ['product-demo.js', 'Demoskript'],
  ['beta-application.js', 'Formularskript'],
])
  test(`stoppt, wenn das ausgelagerte ${label} fehlt`, async () => {
    await withServer(
      (request, response) => {
        if (request.url === '/') {
          response.writeHead(200, {
            'content-type': 'text/html',
            'content-security-policy': "default-src 'self'; script-src 'self'; object-src 'none'",
          });
          response.end(landingHtml);
        } else if (request.url === '/en/') {
          response.writeHead(200, {
            'content-type': 'text/html',
            'content-security-policy': "default-src 'self'; script-src 'self'; object-src 'none'",
          });
          response.end(landingEnHtml);
        } else if (request.url === '/' + asset) {
          response.writeHead(404).end();
        } else if (['/landing.js', '/product-demo.js'].includes(request.url)) {
          response.writeHead(200, { 'content-type': 'text/javascript' }).end('');
        } else {
          response.writeHead(404).end();
        }
      },
      async (baseUrl) => {
        await assert.rejects(
          execFileAsync(process.execPath, [
            verifyLandingScript,
            '--base-url',
            baseUrl,
            '--attempts',
            '1',
          ]),
          new RegExp(`${label} antwortet mit HTTP 404 statt 200`, 'u'),
        );
      },
    );
  });

test('stoppt bei einer veralteten CSP ohne Freigabe für das lokale Formularskript', async () => {
  await withServer(
    (request, response) => {
      response.writeHead(200, {
        'content-type': 'text/html',
        'content-security-policy': "default-src 'self'; script-src 'sha256-veraltet='",
      });
      response.end('<!doctype html><script src="landing.js" defer></script>');
    },
    async (baseUrl) => {
      await assert.rejects(
        execFileAsync(process.execPath, [
          verifyLandingScript,
          '--base-url',
          baseUrl,
          '--attempts',
          '1',
        ]),
        /script-src muss lokale Skripte mit 'self' erlauben/u,
      );
    },
  );
});

test('prüft die Landingpage nach jedem Produktionsdeployment', async () => {
  const workflow = await readFile(workflowPath, 'utf8');
  assert.match(
    workflow,
    /node scripts\/verify-landing-deployment\.mjs --base-url https:\/\/flipbase\.de/u,
  );
});
