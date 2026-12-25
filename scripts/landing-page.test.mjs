import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const repositoryRoot = fileURLToPath(new URL('../', import.meta.url));
const landingDirectory = path.join(repositoryRoot, 'landing');
const deHtml = await readFile(path.join(landingDirectory, 'index.html'), 'utf8');
const enHtml = await readFile(path.join(landingDirectory, 'en/index.html'), 'utf8');
const siteCss = await readFile(path.join(landingDirectory, 'site.css'), 'utf8');
const landingCss = await readFile(path.join(landingDirectory, 'landing.css'), 'utf8');
const landingJs = await readFile(path.join(landingDirectory, 'landing.js'), 'utf8');
const productDemoJs = await readFile(path.join(landingDirectory, 'product-demo.js'), 'utf8');
const betaJs = await readFile(path.join(landingDirectory, 'beta-application.js'), 'utf8');
const analyticsJs = await readFile(path.join(landingDirectory, 'analytics-consent.js'), 'utf8');
const sitemapXml = await readFile(path.join(landingDirectory, 'sitemap.xml'), 'utf8');
const packageJson = JSON.parse(await readFile(path.join(repositoryRoot, 'package.json'), 'utf8'));
const combinedScripts = `${landingJs}\n${productDemoJs}\n${betaJs}`;

function savedChoice(value, chosenAt = Date.now()) {
  return JSON.stringify({
    value,
    version: '2026-12-12',
    chosenAt,
    expires: chosenAt + 180 * 24 * 60 * 60 * 1000,
  });
}

function createDom(html, url = 'https://flipbase.de/', options = {}) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url });
  if (!dom.window.matchMedia) {
    dom.window.matchMedia = (query) => ({
      matches: Boolean(options.systemLight && query.includes('prefers-color-scheme: light')),
      addEventListener() {},
      removeEventListener() {},
    });
  }
  return dom;
}

test('Vertragsbestätigung entspricht den veröffentlichten Rechtstexten', () => {
  execFileSync(process.execPath, ['scripts/generate-contract-documents.mjs', '--check'], {
    cwd: repositoryRoot,
  });
});

test('runs the landing contract immediately before the production build', () => {
  assert.equal(packageJson.scripts?.['test:landing'], 'node --test scripts/landing-page.test.mjs');
  const verifySteps = packageJson.scripts?.verify?.split(' && ') ?? [];
  const landingStep = verifySteps.indexOf('npm run test:landing');
  assert.notEqual(landingStep, -1);
  assert.equal(verifySteps[landingStep + 1], 'npm run build');
});

test('serves separate canonical German and English URLs with hreflang and valid JSON-LD', () => {
  const deDoc = new JSDOM(deHtml).window.document;
  const enDoc = new JSDOM(enHtml).window.document;

  assert.equal(deDoc.documentElement.lang, 'de');
  assert.equal(enDoc.documentElement.lang, 'en');
  assert.equal(deDoc.querySelector('link[rel="canonical"]').href, 'https://flipbase.de/');
  assert.equal(enDoc.querySelector('link[rel="canonical"]').href, 'https://flipbase.de/en/');

  for (const doc of [deDoc, enDoc]) {
    assert.equal(
      doc.querySelector('link[rel="alternate"][hreflang="de"]').href,
      'https://flipbase.de/',
    );
    assert.equal(
      doc.querySelector('link[rel="alternate"][hreflang="en"]').href,
      'https://flipbase.de/en/',
    );
    assert.equal(
      doc.querySelector('link[rel="alternate"][hreflang="x-default"]').href,
      'https://flipbase.de/',
    );
    assert.equal(doc.querySelectorAll('h1').length, 1);
    const ld = JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent);
    const software = ld['@graph'].find((item) => item['@type'] === 'SoftwareApplication');
    assert.equal(software.offers.lowPrice, '9.99');
    assert.equal(software.offers.highPrice, '59.99');
    assert.equal(software.offers.offers.length, 4);
  }

  assert.match(sitemapXml, /<loc>https:\/\/flipbase\.de\/<\/loc>/u);
  assert.match(sitemapXml, /<loc>https:\/\/flipbase\.de\/en\/<\/loc>/u);
});

test('keeps pricing, seats, team limits, and AI credits in sync with subscription-plans.ts', async () => {
  const plansSource = await readFile(
    path.join(repositoryRoot, 'src/app/features/subscriptions/models/subscription-plans.ts'),
    'utf8',
  );
  const deDoc = new JSDOM(deHtml).window.document;
  const enDoc = new JSDOM(enHtml).window.document;

  for (const id of ['beta', 'standard', 'pro', 'ultra']) {
    const match = plansSource.match(
      new RegExp(
        `id:\\s*'${id}'[\\s\\S]*?price:\\s*(\\d+)[\\s\\S]*?seats:\\s*(\\d+)[\\s\\S]*?teamMembers:\\s*(\\d+)[\\s\\S]*?credits:\\s*(\\d+)`,
        'u',
      ),
    );
    assert.ok(match, `Plan ${id} must exist in subscription-plans.ts`);
    const [, priceCents, seats, teamMembers, credits] = match;
    const dePrice = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(
      Number(priceCents) / 100,
    );
    const enPrice = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(
      Number(priceCents) / 100,
    );
    const deCredits = new Intl.NumberFormat('de-DE').format(Number(credits));
    const enCredits = new Intl.NumberFormat('en-US').format(Number(credits));

    const deCard = deDoc.querySelector(`[data-tier="${id}"]`);
    const enCard = enDoc.querySelector(`[data-tier="${id}"]`);
    assert.ok(deCard.textContent.replace(/\s+/gu, ' ').includes(dePrice.replace(/\s+/gu, ' ')));
    assert.ok(enCard.textContent.replace(/\s+/gu, ' ').includes(enPrice.replace(/\s+/gu, ' ')));
    assert.ok(deCard.textContent.includes(deCredits));
    assert.ok(enCard.textContent.includes(enCredits));
    assert.ok(deCard.textContent.includes(seats));
    assert.ok(deCard.textContent.includes(teamMembers));
  }
});

test('loads only the four local deferred scripts and has no inline event handlers or remote assets', () => {
  for (const [label, html] of [
    ['DE', deHtml],
    ['EN', enHtml],
  ]) {
    const doc = new JSDOM(html).window.document;
    const execScripts = [...doc.querySelectorAll('script')].filter(
      (script) => script.type !== 'application/ld+json',
    );
    assert.deepEqual(
      execScripts.map((script) => script.getAttribute('src')),
      ['/landing.js', '/product-demo.js', '/beta-application.js', '/analytics-consent.js'],
      `${label} must load only local scripts`,
    );
    for (const script of execScripts) assert.ok(script.hasAttribute('defer'));

    for (const el of doc.querySelectorAll('*')) {
      for (const attr of el.attributes) {
        assert.equal(/^on/iu.test(attr.name), false, `${label}: inline handler ${attr.name}`);
      }
    }
    const forms = doc.querySelectorAll('form');
    assert.equal(forms.length, 1);
    assert.equal(forms[0].id, 'zweit-bewerbung-form');
    assert.equal(forms[0].hasAttribute('action'), false);
    assert.equal(forms[0].hasAttribute('method'), false);
  }
});

test('references only existing local images and stylesheets', async () => {
  const checked = new Set();
  for (const html of [deHtml, enHtml]) {
    const doc = new JSDOM(html).window.document;
    for (const node of doc.querySelectorAll(
      'img[src], link[rel="stylesheet"][href], link[rel="icon"][href]',
    )) {
      const ref = node.getAttribute('src') || node.getAttribute('href');
      if (!ref || /^(?:data:|https?:)/iu.test(ref)) continue;
      if (checked.has(ref)) continue;
      checked.add(ref);
      const filePath = path.join(landingDirectory, ref.replace(/^\//u, ''));
      const info = await stat(filePath);
      assert.ok(info.isFile(), `${ref} must exist`);
    }
  }
  for (const file of ['studio-before.webp', 'studio-after.webp', 'og-flipbase.jpg']) {
    const info = await stat(path.join(landingDirectory, 'images', file));
    assert.ok(info.isFile() && info.size > 1000, `${file} must exist and be non-empty`);
  }
});

test('defaults to dark theme and supports dark, light, and system selection with persistence', () => {
  const dom = createDom(deHtml, 'https://flipbase.de/', { systemLight: true });
  let listener;
  const media = {
    matches: true,
    addEventListener(type, cb) {
      if (type === 'change') listener = cb;
    },
  };
  dom.window.matchMedia = (q) =>
    q.includes('prefers-color-scheme') ? media : { matches: false, addEventListener() {} };
  dom.window.eval(landingJs);

  const root = dom.window.document.documentElement;
  assert.equal(root.dataset.theme, 'dark');
  assert.equal(root.dataset.themePreference, 'dark');
  assert.equal(dom.window.document.querySelector('meta[name="theme-color"]').content, '#121316');

  dom.window.document.querySelector('[data-theme-choice="light"]').click();
  assert.equal(root.dataset.theme, 'light');
  assert.equal(dom.window.localStorage.getItem('flipbase_landing_theme'), 'light');
  assert.equal(dom.window.document.querySelector('meta[name="theme-color"]').content, '#f5f5f7');

  dom.window.document.querySelector('[data-theme-choice="system"]').click();
  assert.equal(root.dataset.themePreference, 'system');
  assert.equal(root.dataset.theme, 'light');
  media.matches = false;
  listener();
  assert.equal(root.dataset.theme, 'dark');
  dom.window.close();
});

test('keeps legal pages compatible with the shared dark/light theme storage key', async () => {
  const legalHtml = await readFile(path.join(landingDirectory, 'agb/index.html'), 'utf8');
  const dom = createDom(legalHtml, 'https://flipbase.de/agb/');
  dom.window.localStorage.setItem('flipbase_landing_theme', 'light');
  dom.window.eval(landingJs);
  const toggle = dom.window.document.getElementById('theme-toggle');
  assert.equal(toggle.checked, true);
  assert.equal(dom.window.document.documentElement.dataset.theme, 'light');
  toggle.checked = false;
  toggle.dispatchEvent(new dom.window.Event('change'));
  assert.equal(dom.window.localStorage.getItem('flipbase_landing_theme'), 'dark');
  dom.window.close();
});

test('toggles mobile navigation, motion pause, beta stepper, MCP simulator, and feature modal', () => {
  const dom = createDom(deHtml);
  dom.window.eval(combinedScripts);
  const doc = dom.window.document;

  // Mobile nav
  const menuBtn = doc.getElementById('nav-menu-button');
  menuBtn.click();
  assert.equal(menuBtn.getAttribute('aria-expanded'), 'true');
  doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(menuBtn.getAttribute('aria-expanded'), 'false');

  // Motion pause
  const motionBtn = doc.querySelector('[data-motion-toggle]');
  motionBtn.click();
  assert.ok(doc.documentElement.classList.contains('motion-paused'));
  assert.equal(motionBtn.getAttribute('aria-pressed'), 'true');

  // Beta seat stepper
  doc.getElementById('beta-plus').click();
  assert.equal(doc.getElementById('beta-seats').textContent, '2');
  assert.match(doc.getElementById('beta-price').textContent, /19,98/u);
  doc.getElementById('beta-minus').click();
  assert.equal(doc.getElementById('beta-seats').textContent, '1');

  // MCP simulator
  doc.querySelector('[data-mcp-prompt="sale"]').click();
  assert.match(doc.getElementById('mcp-chat').textContent, /record_sale/u);

  // Feature modal
  doc.querySelector('[data-plan-info="mcp"]').click();
  assert.equal(doc.getElementById('feature-modal').hidden, false);
  doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(doc.getElementById('feature-modal').hidden, true);
  dom.window.close();
});

test('switches hero OS tabs, notifications, and real screenshot viewer without backend calls', () => {
  const dom = createDom(deHtml);
  let fetched = false;
  dom.window.fetch = () => {
    fetched = true;
    throw new Error('No fetch expected');
  };
  dom.window.eval(productDemoJs);
  const doc = dom.window.document;

  doc.getElementById('os-tab-studio').click();
  assert.equal(doc.getElementById('os-panel-studio').hidden, false);
  assert.equal(doc.getElementById('os-panel-overview').hidden, true);

  doc.getElementById('os-bell-btn').click();
  assert.equal(doc.getElementById('os-bell-menu').hidden, false);
  doc.getElementById('os-bell-read').click();
  assert.equal(doc.getElementById('os-bell-badge').hidden, true);

  doc.querySelector('[data-open-demo-viewer="accounting"]').click();
  assert.equal(doc.getElementById('demo-viewer-modal').hidden, false);
  assert.match(doc.getElementById('demo-viewer-img').src, /accounting-desktop-dark\.webp/u);
  assert.equal(fetched, false);
  dom.window.close();
});

test('submits beta application cleanly and shows neutral confirmation dialog', async () => {
  const dom = createDom(deHtml);
  const requests = [];
  dom.window.fetch = async (url, init) => {
    requests.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  dom.window.localStorage.setItem('flipbase_analytics_consent', savedChoice('accepted'));
  dom.window.eval(analyticsJs);
  dom.window.eval(betaJs);

  const form = dom.window.document.getElementById('zweit-bewerbung-form');
  form.querySelector('[name="firstName"]').value = 'Anna';
  form.querySelector('[name="lastName"]').value = 'Beispiel';
  form.querySelector('[name="email"]').value = 'anna@example.test';
  form.querySelector('[name="consent"]').checked = true;
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));

  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));

  const dialog = dom.window.document.getElementById('beta-success-dialog');
  assert.equal(requests.length, 1);
  assert.equal(dialog.hidden, false);
  assert.match(dialog.textContent, /anna@example\.test/u);
  assert.equal(dom.window.document.querySelector('main').inert, true);
  dom.window.document.getElementById('beta-success-confirm').click();
  assert.equal(dialog.hidden, true);
  assert.equal(dom.window.document.querySelector('main').inert, false);
  dom.window.close();
});

test('keeps dark and light contrast tokens well above WCAG AA', () => {
  const hex = (value) => [1, 3, 5].map((i) => Number.parseInt(value.slice(i, i + 2), 16));
  const lum = (rgb) => {
    const [r, g, b] = rgb.map((c) => {
      const n = c / 255;
      return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => {
    const [l1, l2] = [lum(hex(a)), lum(hex(b))].sort((x, y) => y - x);
    return (l1 + 0.05) / (l2 + 0.05);
  };
  assert.ok(ratio('#f5f5f7', '#121316') > 12);
  assert.ok(ratio('#a8aeb9', '#1b1c20') >= 4.5);
  assert.ok(ratio('#1d1d1f', '#f5f5f7') > 12);
  assert.ok(ratio('#525661', '#ffffff') >= 4.5);
  assert.ok(ratio('#18181b', '#fcc601') >= 10);
  assert.match(landingCss, /prefers-reduced-motion:\s*reduce/u);
  assert.match(siteCss, /html\[data-theme='light'\]/u);
});

test('loads analytics only after explicit consent on flipbase.de', () => {
  const dom = createDom(deHtml, 'https://flipbase.de/');
  dom.window.eval(analyticsJs);
  assert.equal(dom.window.document.getElementById('google-analytics-script'), null);
  assert.equal(dom.window.document.getElementById('analytics-consent').hidden, false);
  dom.window.document.getElementById('analytics-reject').click();
  assert.equal(dom.window.document.getElementById('analytics-consent').hidden, true);
  assert.equal(dom.window.document.getElementById('google-analytics-script'), null);
  dom.window.document.getElementById('analytics-accept').click();
  assert.ok(dom.window.document.getElementById('google-analytics-script'));
  dom.window.close();
});
