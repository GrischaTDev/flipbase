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
const calculatorsJs = await readFile(path.join(landingDirectory, 'calculators.js'), 'utf8');
const sitemapXml = await readFile(path.join(landingDirectory, 'sitemap.xml'), 'utf8');
const llmsTxt = await readFile(path.join(landingDirectory, 'llms.txt'), 'utf8');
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
    assert.equal(doc.querySelector('meta[property="og:image:width"]').content, '1200');
    assert.equal(doc.querySelector('meta[property="og:image:height"]').content, '630');
    assert.ok(doc.querySelector('meta[name="twitter:title"]').content.length > 0);
    assert.ok(doc.querySelector('meta[name="twitter:description"]').content.length > 0);
    assert.ok(doc.querySelector('.trust-strip'), 'factual trust strip present');
    assert.ok(doc.querySelector('.compare-grid'), 'without vs with Flipbase comparison present');
    assert.ok(doc.querySelector('.steps-strip'), '3-step onboarding strip present');
    assert.ok(doc.querySelector('.plan-popular-pill'), 'popular plan marker present');
    const ld = JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent);
    const software = ld['@graph'].find((item) => item['@type'] === 'SoftwareApplication');
    assert.equal(software.offers.lowPrice, '9.99');
    assert.equal(software.offers.highPrice, '59.99');
    assert.equal(software.offers.offers.length, 4);
    assert.equal(doc.querySelector('.footer-lang-links'), null, 'no footer language switch');
    const faqPage = ld['@graph'].find((item) => item['@type'] === 'FAQPage');
    assert.ok(faqPage, 'FAQPage JSON-LD present');
    assert.equal(faqPage.mainEntity.length, 7);
    assert.equal(doc.querySelectorAll('.faq-item').length, 7);
  }

  assert.match(sitemapXml, /xmlns:xhtml="http:\/\/www\.w3\.org\/1999\/xhtml"/u);
  assert.match(sitemapXml, /<loc>https:\/\/flipbase\.de\/<\/loc>/u);
  assert.match(sitemapXml, /<loc>https:\/\/flipbase\.de\/en\/<\/loc>/u);
  assert.match(
    sitemapXml,
    /<xhtml:link rel="alternate" hreflang="de" href="https:\/\/flipbase\.de\/" \/>/u,
  );
  assert.match(
    sitemapXml,
    /<xhtml:link rel="alternate" hreflang="en" href="https:\/\/flipbase\.de\/en\/" \/>/u,
  );
  assert.match(
    sitemapXml,
    /<xhtml:link rel="alternate" hreflang="x-default" href="https:\/\/flipbase\.de\/" \/>/u,
  );
  assert.equal((sitemapXml.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/gu) ?? []).length, 15);
  for (const slug of [
    'vinted-feed',
    'vinted-automatisierung',
    'ki-fotostudio',
    'reselling-software',
    'reselling-buchhaltung',
    'preise',
    'gebuehren-vergleich',
    'ebay-gebuehrenrechner',
    'ratgeber',
    'ratgeber/differenzbesteuerung-reselling',
    'ratgeber/psttg-dac7-gewerbe-reselling',
    'ratgeber/vinted-schneller-verkaufen',
    'ratgeber/vinted-deals-finden',
  ]) {
    assert.match(sitemapXml, new RegExp(`<loc>https://flipbase\\.de/${slug}/</loc>`, 'u'));
  }
  for (const legalSlug of ['impressum', 'datenschutz', 'agb', 'widerrufsbelehrung']) {
    assert.doesNotMatch(sitemapXml, new RegExp(`/${legalSlug}/`, 'u'));
  }
});

test('keeps llms.txt accurate and in sync with subscription-plans.ts and public URLs', async () => {
  const plansSource = await readFile(
    path.join(repositoryRoot, 'src/app/features/subscriptions/models/subscription-plans.ts'),
    'utf8',
  );
  assert.match(llmsTxt, /^# Flipbase\b/u);
  assert.match(llmsTxt, /kein Auto-Buy-Bot/iu);
  for (const url of [
    'https://flipbase.de/',
    'https://flipbase.de/en/',
    'https://flipbase.de/vinted-feed/',
    'https://flipbase.de/vinted-automatisierung/',
    'https://flipbase.de/ki-fotostudio/',
    'https://flipbase.de/reselling-software/',
    'https://flipbase.de/reselling-buchhaltung/',
    'https://flipbase.de/preise/',
    'https://flipbase.de/gebuehren-vergleich/',
    'https://flipbase.de/ebay-gebuehrenrechner/',
    'https://flipbase.de/ratgeber/',
    'https://flipbase.de/ratgeber/differenzbesteuerung-reselling/',
    'https://flipbase.de/ratgeber/psttg-dac7-gewerbe-reselling/',
    'https://flipbase.de/ratgeber/vinted-schneller-verkaufen/',
    'https://flipbase.de/ratgeber/vinted-deals-finden/',
  ]) {
    assert.ok(llmsTxt.includes(url), `llms.txt must include ${url}`);
  }
  for (const id of ['beta', 'standard', 'pro', 'ultra']) {
    const match = plansSource.match(
      new RegExp(
        `id:\\s*'${id}'[\\s\\S]*?name:\\s*'([^']+)'[\\s\\S]*?price:\\s*(\\d+)[\\s\\S]*?seats:\\s*(\\d+)[\\s\\S]*?teamMembers:\\s*(\\d+)[\\s\\S]*?credits:\\s*(\\d+)`,
        'u',
      ),
    );
    assert.ok(match, `Plan ${id} must exist in subscription-plans.ts`);
    const [, name, priceCents, seats, teamMembers, credits] = match;
    const dePrice = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(
      Number(priceCents) / 100,
    );
    const deCredits = new Intl.NumberFormat('de-DE').format(Number(credits));
    const line = llmsTxt.split(/\r?\n/u).find((entry) => entry.includes(`**${name}:**`));
    assert.ok(line, `llms.txt must list plan ${name}`);
    assert.ok(line.replace(/\s+/gu, ' ').includes(dePrice.replace(/\s+/gu, ' ')), `${name} price`);
    assert.match(line, new RegExp(`\\b${seats} Vinted-Kont(?:o|en)\\b`, 'u'), `${name} seats`);
    assert.ok(line.includes(`${teamMembers} Teammitglied`), `${name} teamMembers`);
    assert.ok(line.includes(`${deCredits} KI-Credits`), `${name} credits`);
  }
});

test('serves dedicated SEO topic and calculator pages with metadata, structured data, and local assets only', async () => {
  for (const slug of [
    'vinted-feed',
    'vinted-automatisierung',
    'ki-fotostudio',
    'reselling-software',
    'reselling-buchhaltung',
    'preise',
    'gebuehren-vergleich',
    'ebay-gebuehrenrechner',
  ]) {
    const html = await readFile(path.join(landingDirectory, slug, 'index.html'), 'utf8');
    const doc = new JSDOM(html, { url: `https://flipbase.de/${slug}/` }).window.document;
    assert.equal(doc.documentElement.lang, 'de', `${slug}: lang=de`);
    assert.equal(doc.querySelectorAll('h1').length, 1, `${slug}: single h1`);
    assert.equal(
      doc.querySelector('link[rel="canonical"]').href,
      `https://flipbase.de/${slug}/`,
      `${slug}: canonical URL`,
    );
    const ld = JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent);
    assert.ok(
      ld['@graph'].some((item) => item['@type'] === 'BreadcrumbList'),
      `${slug}: BreadcrumbList`,
    );
    const faq = ld['@graph'].find((item) => item['@type'] === 'FAQPage');
    assert.ok(faq && faq.mainEntity.length >= 5, `${slug}: FAQPage with >=5 items`);
    assert.equal(doc.querySelector('.footer-lang-links'), null, `${slug}: no footer lang switch`);
    assert.ok(doc.getElementById('faq'), `${slug}: #faq anchor present`);
    assert.ok(doc.getElementById('analytics-consent'), `${slug}: consent dialog present`);
    assert.ok(
      doc.querySelector('script[src="/analytics-consent.js"][defer]'),
      `${slug}: deferred analytics consent script present`,
    );
    assert.ok(
      doc.querySelector('[data-open-cookie-settings]'),
      `${slug}: footer cookie settings button present`,
    );

    for (const el of doc.querySelectorAll('*')) {
      for (const attr of el.attributes) {
        assert.equal(/^on/iu.test(attr.name), false, `${slug}: inline handler ${attr.name}`);
      }
    }
    for (const script of doc.querySelectorAll('script')) {
      if (script.type === 'application/ld+json') continue;
      const src = script.getAttribute('src');
      assert.ok(src && src.startsWith('/'), `${slug}: local script only (${src})`);
      assert.ok(script.hasAttribute('defer'), `${slug}: deferred script (${src})`);
    }
    for (const node of doc.querySelectorAll('img[src], link[rel="stylesheet"][href]')) {
      const ref = node.getAttribute('src') || node.getAttribute('href');
      if (!ref || /^(?:data:|https?:)/iu.test(ref)) continue;
      const info = await stat(path.join(landingDirectory, ref.replace(/^\//u, '')));
      assert.ok(info.isFile(), `${slug}: asset ${ref} exists`);
    }
  }
});

test('keeps pricing, seats, team limits, feature rows, and AI credits in sync with subscription-plans.ts', async () => {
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
    assert.ok(deCard.querySelector('.offer-header .module-art'));
    assert.ok(enCard.querySelector('.offer-header .module-art'));
    assert.ok(deCard.querySelector('.offer-header .premium-effect'));
    assert.ok(enCard.querySelector('.offer-header .premium-effect'));
    assert.equal(deCard.querySelectorAll('.plan-features li').length, 11);
    assert.equal(enCard.querySelectorAll('.plan-features li').length, 11);
    assert.ok(deCard.querySelector('[data-plan-info="cloud"]'));
    assert.ok(enCard.querySelector('[data-plan-info="cloud"]'));
  }
});

test('keeps the pricing page in sync with subscription-plans.ts and the homepage cards', async () => {
  const plansSource = await readFile(
    path.join(repositoryRoot, 'src/app/features/subscriptions/models/subscription-plans.ts'),
    'utf8',
  );
  const html = await readFile(path.join(landingDirectory, 'preise/index.html'), 'utf8');
  const doc = new JSDOM(html).window.document;
  const homeDoc = new JSDOM(deHtml).window.document;
  const text = (node) => node.textContent.replace(/\s+/gu, ' ').trim();
  const number = new Intl.NumberFormat('de-DE');
  const currency = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
  const table = doc.querySelector('.calc-compare-table');
  const names = [...table.querySelectorAll('thead th')].slice(1).map(text);
  const rows = [...table.querySelectorAll('tbody tr')].map((row) =>
    [...row.querySelectorAll('td')].map(text),
  );
  const ld = JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent);
  const { offers } = ld['@graph'].find((item) => item['@type'] === 'SoftwareApplication').offers;

  const plans = [
    ...plansSource.matchAll(
      /id: '(\w+)',\s*name: '([^']+)',\s*price: (\d+),\s*seats: (\d+),\s*teamMembers: (\d+),\s*credits: (\d+)/gu,
    ),
  ];
  assert.equal(plans.length, 4);
  for (const [index, [, id, name, price, seats, team, credits]] of plans.entries()) {
    assert.equal(names[index], name);
    assert.deepEqual(
      rows.map((row) => row[index]),
      [
        text({ textContent: currency.format(price / 100) }),
        seats,
        team,
        number.format(credits),
        number.format(credits / 10),
        id === 'standard' ? 'Nein' : 'Ja',
      ],
      `${name}: comparison table`,
    );
    assert.equal(offers[index].name, name);
    assert.equal(offers[index].price, (price / 100).toFixed(2));
    const card = `[data-tier="${id}"] .plan-inside`;
    assert.equal(text(doc.querySelector(card)), text(homeDoc.querySelector(card)), `${name}: card`);
  }
  assert.ok(doc.getElementById('feature-modal'), 'plan details need the dialog');

  const faq = ld['@graph'].find((item) => item['@type'] === 'FAQPage').mainEntity;
  assert.deepEqual(
    [...doc.querySelectorAll('.faq-item')].map((item) => [
      text(item.querySelector('summary')),
      text(item.querySelector('.faq-body')),
    ]),
    faq.map((item) => [item.name, item.acceptedAnswer.text]),
    'visible answers match the structured data',
  );
});

test('answers unknown addresses with a readable 404 page that stays out of search results', async () => {
  const html = await readFile(path.join(landingDirectory, '404.html'), 'utf8');
  const doc = new JSDOM(html, { url: 'https://flipbase.de/a/b/' }).window.document;
  assert.equal(doc.querySelector('meta[name="robots"]').content, 'noindex');
  assert.equal(doc.querySelector('link[rel="canonical"]'), null);
  assert.equal(doc.querySelectorAll('h1').length, 1);
  assert.doesNotMatch(sitemapXml, /404/u);
  // Die Seite erscheint unter beliebig tiefen Adressen; relative Verweise wären dort kaputt.
  for (const node of doc.querySelectorAll('[src], [href]')) {
    const ref = node.getAttribute('src') ?? node.getAttribute('href');
    assert.match(ref, /^(?:\/|https:\/\/)/u, ref);
    if (!ref.startsWith('/')) continue;
    const target = ref.split('#')[0].replace(/^\//u, '');
    const file = target === '' || target.endsWith('/') ? `${target}index.html` : target;
    assert.ok((await stat(path.join(landingDirectory, file))).isFile(), `${ref} exists`);
  }

  const caddy = await readFile(path.join(repositoryRoot, 'deploy/Caddyfile'), 'utf8');
  assert.match(
    caddy,
    /@nicht_gefunden not file \{path\} \{path\}\/index\.html\n\thandle @nicht_gefunden \{[\s\S]*?rewrite \* \/404\.html\n\t\tfile_server \{\n\t\t\tstatus 404/u,
  );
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
    assert.equal(doc.querySelector('[data-motion-toggle]'), null, `${label}: no pause button`);
    assert.equal(doc.querySelector('.hero-note'), null, `${label}: no hero note under CTAs`);
    assert.equal(
      doc.querySelector('[data-showcase-page="photos"]'),
      null,
      `${label}: no photo optimizer tab in hero`,
    );
    assert.equal(doc.querySelector('[data-crop-ratio]'), null, `${label}: no 4:5/1:1 ratio toggle`);
    assert.equal(
      doc.querySelectorAll('#feed-grid .deal-card').length,
      3,
      `${label}: 3 live deal cards in feed`,
    );
    assert.ok(
      doc.querySelector('#footer-wordmark .footer-wordmark-text'),
      `${label}: architectural footer wordmark`,
    );
    assert.ok(
      doc.querySelector('.landing-footer .footer-grid'),
      `${label}: structured multi-column footer`,
    );
    assert.equal(
      doc.querySelector('.footer-wordmark-glow'),
      null,
      `${label}: no cursor glow layer`,
    );
    assert.equal(doc.querySelector('.app-rail'), null, `${label}: no multi-menu rail in hero`);
    assert.equal(
      doc.querySelectorAll('[data-showcase-menu]').length,
      0,
      `${label}: no multi-menu sidebar in hero`,
    );
    assert.match(
      doc.getElementById('app-showcase-img').getAttribute('src'),
      /overview-desktop-dark\.webp/u,
      `${label}: hero displays focused dashboard overview`,
    );
    assert.ok(
      doc.querySelector('[data-chat-action="accept"]'),
      `${label}: Vinted chat accept button`,
    );
    assert.ok(
      doc.querySelector('[data-chat-action="counter"]'),
      `${label}: Vinted chat counter-offer button`,
    );
    assert.ok(
      doc.querySelector('[data-open-cookie-settings]'),
      `${label}: footer cookie settings trigger`,
    );
    assert.ok(doc.getElementById('theme-menu'), `${label}: theme popover menu`);
    assert.ok(doc.getElementById('lang-menu'), `${label}: language popover menu`);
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
  for (const file of [
    'studio-before.webp',
    'studio-after.webp',
    'og-flipbase.jpg',
    'feed/feed-1.webp',
    'feed/feed-2.webp',
    'feed/feed-3.webp',
    'feed/feed-4.webp',
  ]) {
    const info = await stat(path.join(landingDirectory, 'images', file));
    assert.ok(info.isFile() && info.size > 1000, `${file} must exist and be non-empty`);
  }
});

test('defaults to dark theme and supports dark, light, and system selection via popover with persistence', () => {
  const dom = createDom(deHtml, 'https://flipbase.de/', { systemLight: true });
  try {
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

    const doc = dom.window.document;
    const root = doc.documentElement;
    assert.equal(root.dataset.theme, 'dark');
    assert.equal(root.dataset.themePreference, 'dark');
    assert.equal(doc.querySelector('meta[name="theme-color"]').content, '#14161b');

    // Theme popover open/close and selection
    const themeTrigger = doc.querySelector('[aria-controls="theme-menu"]');
    const themeMenu = doc.getElementById('theme-menu');
    assert.equal(themeMenu.hidden, true);
    themeTrigger.click();
    assert.equal(themeMenu.hidden, false);
    assert.equal(themeTrigger.getAttribute('aria-expanded'), 'true');

    doc.querySelector('[data-theme-choice="light"]').click();
    assert.equal(root.dataset.theme, 'light');
    assert.equal(themeMenu.hidden, true);
    assert.equal(dom.window.localStorage.getItem('flipbase_landing_theme'), 'light');
    assert.equal(doc.querySelector('meta[name="theme-color"]').content, '#f6f7fa');

    themeTrigger.click();
    doc.querySelector('[data-theme-choice="system"]').click();
    assert.equal(root.dataset.themePreference, 'system');
    assert.equal(root.dataset.theme, 'light');
    media.matches = false;
    listener();
    assert.equal(root.dataset.theme, 'dark');

    // Language popover open and Escape close
    const langTrigger = doc.querySelector('[aria-controls="lang-menu"]');
    const langMenu = doc.getElementById('lang-menu');
    langTrigger.click();
    assert.equal(langMenu.hidden, false);
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(langMenu.hidden, true);
  } finally {
    dom.window.close();
  }
});

test('gives all four legal pages the editorial hero, sticky sidebar, valid anchors, and cookie controls', async () => {
  for (const slug of ['impressum', 'datenschutz', 'agb', 'widerrufsbelehrung']) {
    const html = await readFile(path.join(landingDirectory, slug, 'index.html'), 'utf8');
    const doc = new JSDOM(html, { url: `https://flipbase.de/${slug}/` }).window.document;
    assert.ok(doc.body.classList.contains('legal-has-hero'), `${slug}: legal-has-hero body class`);
    assert.equal(
      doc.querySelector('meta[name="robots"]').content,
      'noindex, nofollow',
      `${slug}: robots noindex, nofollow`,
    );
    assert.ok(doc.querySelector('footer.landing-footer'), `${slug}: unified landing footer`);
    assert.equal(doc.querySelector('.footer-lang-links'), null, `${slug}: no footer lang switch`);
    assert.ok(doc.querySelector('.legal-hero'), `${slug}: editorial top hero`);
    assert.ok(doc.querySelector('.legal-shell .legal-sidebar'), `${slug}: sticky sidebar`);
    assert.equal(doc.querySelectorAll('main h1').length, 1, `${slug}: single h1 inside main`);
    assert.equal(
      doc.querySelectorAll('a[href^="tel:"], a[href^="mailto:"]').length,
      0,
      `${slug}: no clickable tel or mailto links`,
    );
    assert.equal(
      doc.querySelector('meta[name="format-detection"]')?.content,
      'telephone=no, email=no, address=no',
      `${slug}: disables browser auto-linking for phone/email/address`,
    );

    if (slug === 'impressum') {
      assert.ok(
        doc.querySelector('.legal-sidebar .legal-sidebar-contact'),
        'impressum: contact box in sidebar',
      );
      assert.equal(doc.querySelector('.legal-toc'), null, 'impressum: no TOC list in sidebar');
    } else {
      const tocLinks = [...doc.querySelectorAll('.legal-toc a[href^="#"]')];
      assert.ok(tocLinks.length >= 3, `${slug}: at least 3 TOC links`);
      for (const link of tocLinks) {
        const targetId = link.getAttribute('href').slice(1);
        const target = doc.getElementById(targetId);
        assert.ok(target && doc.querySelector('main').contains(target), `${slug}: #${targetId}`);
      }
    }

    if (slug === 'datenschutz') {
      assert.ok(doc.querySelector('.legal-callout'), 'datenschutz: objection callout');
      assert.ok(
        doc.querySelector('[data-open-cookie-settings]'),
        'datenschutz: cookie settings button',
      );
      assert.ok(doc.getElementById('analytics-consent'), 'datenschutz: consent dialog');
      assert.ok(
        doc.querySelector('script[src="/analytics-consent.js"][defer]'),
        'datenschutz: deferred analytics consent script',
      );
    }
  }
});

test('keeps legal pages compatible with the shared dark/light theme storage key', async () => {
  const legalHtml = await readFile(path.join(landingDirectory, 'agb/index.html'), 'utf8');
  const dom = createDom(legalHtml, 'https://flipbase.de/agb/');
  try {
    dom.window.localStorage.setItem('flipbase_landing_theme', 'light');
    dom.window.eval(landingJs);
    const toggle = dom.window.document.getElementById('theme-toggle');
    assert.equal(toggle.checked, true);
    assert.equal(dom.window.document.documentElement.dataset.theme, 'light');
    toggle.checked = false;
    toggle.dispatchEvent(new dom.window.Event('change'));
    assert.equal(dom.window.localStorage.getItem('flipbase_landing_theme'), 'dark');
  } finally {
    dom.window.close();
  }
});

test('supports mobile navigation, feed filters, automation tabs, beta stepper, MCP simulator, and feature modal', () => {
  const dom = createDom(deHtml);
  try {
    dom.window.eval(combinedScripts);
    const doc = dom.window.document;

    // Mobile nav
    const menuBtn = doc.getElementById('nav-menu-button');
    menuBtn.click();
    assert.equal(menuBtn.getAttribute('aria-expanded'), 'true');
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(menuBtn.getAttribute('aria-expanded'), 'false');

    // Feed filters on live deal card grid
    doc.querySelector('[data-feed-filter="sweatshirts"]').click();
    const onlySweatshirts = [...doc.querySelectorAll('#feed-grid .deal-card')].every(
      (card) => card.dataset.cat === 'sweatshirts',
    );
    assert.equal(onlySweatshirts, true);
    doc.querySelector('[data-feed-filter="all"]').click();
    assert.equal(doc.querySelectorAll('#feed-grid .deal-card').length, 3);

    // Studio before/after range sync (center handle / keyboard fallback)
    const baSlider = doc.getElementById('ba-slider');
    baSlider.value = '30';
    baSlider.dispatchEvent(new dom.window.Event('input'));
    assert.equal(doc.getElementById('ba-before').style.clipPath, 'inset(0 70% 0 0)');
    assert.equal(doc.getElementById('ba-divider').style.left, '30%');

    // Automation tabs + interactive Vinted chat actions
    const acceptBtn = doc.querySelector('[data-chat-action="accept"]');
    acceptBtn.click();
    assert.equal(doc.getElementById('vchat-status').hidden, false);
    assert.match(doc.getElementById('vchat-status').textContent, /36/u);
    assert.equal(acceptBtn.getAttribute('aria-pressed'), 'true');
    const counterBtn = doc.querySelector('[data-chat-action="counter"]');
    counterBtn.click();
    assert.match(doc.getElementById('vchat-status').textContent, /34/u);
    assert.equal(counterBtn.getAttribute('aria-pressed'), 'true');

    doc.querySelector('[data-auto-tab="relist"]').click();
    assert.equal(doc.querySelector('[data-auto-panel="relist"]').hidden, false);
    assert.equal(doc.querySelector('[data-auto-panel="negotiation"]').hidden, true);

    // Beta seat stepper
    doc.getElementById('beta-plus').click();
    assert.equal(doc.getElementById('beta-seats').textContent, '2');
    assert.match(doc.getElementById('beta-price').textContent, /19,98/u);
    doc.getElementById('beta-minus').click();
    assert.equal(doc.getElementById('beta-seats').textContent, '1');

    // MCP simulator
    doc.querySelector('[data-mcp-prompt="sale"]').click();
    assert.match(doc.getElementById('mcp-chat').textContent, /record_sale/u);

    // Feature modal for plan features and cloud label
    for (const key of ['cloud', 'listings', 'relist', 'offers', 'inventory', 'photos', 'mcp']) {
      doc.querySelector(`[data-plan-info="${key}"]`).click();
      assert.equal(doc.getElementById('feature-modal').hidden, false);
      assert.ok(doc.getElementById('feature-modal-title').textContent.length > 0);
      doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      assert.equal(doc.getElementById('feature-modal').hidden, true);
    }
  } finally {
    dom.window.close();
  }
});

test('switches dashboard showcase slides, theme, and viewport variants without backend calls', async () => {
  for (const [label, html] of [
    ['DE', deHtml],
    ['EN', enHtml],
  ]) {
    const dom = createDom(html);
    try {
      let fetched = false;
      dom.window.fetch = () => {
        fetched = true;
        throw new Error('No fetch expected');
      };
      let mobile = false;
      let onMediaChange;
      Object.defineProperty(dom.window.document, 'hidden', { value: false, configurable: true });
      dom.window.matchMedia = (q) => ({
        get matches() {
          return q.includes('max-width: 640px') ? mobile : false;
        },
        addEventListener(type, cb) {
          if (type === 'change' && q.includes('max-width: 640px')) onMediaChange = cb;
        },
      });
      dom.window.eval(productDemoJs);
      const doc = dom.window.document;
      const img = doc.getElementById('app-showcase-img');
      const vintedSlide = doc.querySelector('[data-showcase-slide="vinted"]');
      const feedSlide = doc.querySelector('[data-showcase-slide="feed"]');
      const reportsSlide = doc.querySelector('[data-showcase-slide="reports"]');
      const urlText = doc.querySelector('[data-showcase-url]');
      const stepText = doc.querySelector('[data-showcase-step]');

      assert.match(img.src, /overview-desktop-dark\.webp/u, `${label}: initial overview dark`);
      assert.match(vintedSlide.src, /vinted-desktop-dark\.webp/u, `${label}: vinted slide dark`);
      assert.equal(
        feedSlide.querySelectorAll('.hero-sniper-card').length,
        6,
        `${label}: live feed slide has 6 cards`,
      );
      assert.equal(
        feedSlide.querySelectorAll('[data-sniper-age]').length,
        6,
        `${label}: live feed cards have age badges`,
      );
      assert.match(reportsSlide.src, /reports-desktop-dark\.webp/u, `${label}: reports slide dark`);

      // Theme & viewport switching updates all slides
      doc.documentElement.dataset.theme = 'light';
      await new Promise((r) => setImmediate(r));
      assert.match(img.src, /overview-desktop-light\.webp/u, `${label}: overview light`);
      assert.match(vintedSlide.src, /vinted-desktop-light\.webp/u, `${label}: vinted light`);

      mobile = true;
      if (onMediaChange) onMediaChange();
      assert.match(img.src, /overview-mobile-light\.webp/u, `${label}: overview mobile light`);
      assert.match(
        reportsSlide.src,
        /reports-mobile-light\.webp/u,
        `${label}: reports mobile light`,
      );

      // Tab clicks update slide, address bar URL, and step counter — and keep autoplay runnable
      const showcase = doc.querySelector('[data-hero-showcase]');
      const vintedTab = doc.querySelector('[data-showcase-tab="vinted"]');
      vintedTab.click();
      showcase.dispatchEvent(new dom.window.Event('mouseleave'));
      assert.equal(vintedTab.getAttribute('aria-selected'), 'true');
      assert.equal(vintedSlide.classList.contains('is-active'), true);
      assert.equal(img.classList.contains('is-active'), false);
      assert.equal(urlText.textContent, 'app.flipbase.de/marketplaces/vinted/listings');
      assert.equal(stepText.textContent, '2 / 4');
      assert.equal(
        showcase.dataset.autoplay,
        'running',
        `${label}: clicking a tab does not freeze autoplay`,
      );

      // Keyboard ArrowRight advances to Vinted Sniper, then Auswertungen
      const tablist = doc.querySelector('[data-hero-showcase] [role="tablist"]');
      tablist.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      );
      assert.equal(feedSlide.classList.contains('is-active'), true);
      assert.equal(doc.getElementById('app-showcase-stage').dataset.activeSlide, 'feed');
      assert.equal(urlText.textContent, 'app.flipbase.de/vinted-bot');
      assert.equal(stepText.textContent, '3 / 4');

      tablist.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      );
      assert.equal(reportsSlide.classList.contains('is-active'), true);
      assert.equal(urlText.textContent, 'app.flipbase.de/analytics');
      assert.equal(stepText.textContent, '4 / 4');
      assert.equal(fetched, false);
    } finally {
      dom.window.close();
    }
  }
});

test('submits beta application cleanly and shows neutral confirmation dialog', async () => {
  const dom = createDom(deHtml);
  try {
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
  } finally {
    dom.window.close();
  }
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
  assert.ok(ratio('#f6f7fb', '#14161b') > 12);
  assert.ok(ratio('#b4bdce', '#1e2129') >= 4.5);
  assert.ok(ratio('#191c25', '#f6f7fa') > 12);
  assert.ok(ratio('#586170', '#ffffff') >= 4.5);
  assert.ok(ratio('#1a1a1a', '#fcc601') >= 10);
  assert.doesNotMatch(landingCss, /@keyframes\s+wordmarkSweep/u);
  assert.match(landingCss, /prefers-reduced-motion:\s*reduce/u);
  assert.match(siteCss, /html\[data-theme='light'\]/u);
});

test('loads analytics only after explicit consent on flipbase.de and tracks CTA, app, and topic clicks', () => {
  const dom = createDom(deHtml, 'https://flipbase.de/');
  try {
    dom.window.eval(analyticsJs);
    const doc = dom.window.document;
    const events = () =>
      (dom.window.dataLayer ?? []).filter((entry) => entry[0] === 'event').map((entry) => entry);

    assert.equal(doc.getElementById('google-analytics-script'), null);
    assert.equal(doc.getElementById('analytics-consent').hidden, false);

    // Vor Einwilligung dürfen keine Klickereignisse erfasst werden.
    const heroBeta = doc.querySelector('.hero-beta-cta');
    const appLink = doc.querySelector('a[href="https://app.flipbase.de"]');
    const plansLink = doc.querySelector('a[href="https://app.flipbase.de/plans"]');
    const topicLink = doc.querySelector('a[href="/vinted-feed/"]');
    heroBeta.addEventListener('click', (e) => e.preventDefault());
    appLink.addEventListener('click', (e) => e.preventDefault());
    plansLink?.addEventListener('click', (e) => e.preventDefault());
    topicLink.addEventListener('click', (e) => e.preventDefault());
    heroBeta.click();
    appLink.click();
    assert.equal(events().length, 0);

    doc.getElementById('analytics-reject').click();
    assert.equal(doc.getElementById('analytics-consent').hidden, true);
    assert.equal(doc.getElementById('google-analytics-script'), null);
    assert.equal(events().length, 0);

    doc.getElementById('analytics-accept').click();
    assert.ok(doc.getElementById('google-analytics-script'));

    heroBeta.click();
    appLink.click();
    plansLink?.click();
    topicLink.click();

    const captured = events();
    const betaEvent = captured.find(([, name]) => name === 'beta_cta_click');
    const appEvent = captured.find(
      ([, name, params]) => name === 'app_link_click' && params.link_target === 'app',
    );
    const plansEvent = captured.find(
      ([, name, params]) => name === 'app_link_click' && params.link_target === 'plans',
    );
    const topicEvent = captured.find(([, name]) => name === 'topic_page_click');

    assert.ok(betaEvent && betaEvent[2].cta_location === 'hero', 'beta_cta_click from hero');
    assert.ok(appEvent, 'app_link_click with link_target=app');
    if (plansLink) assert.ok(plansEvent, 'app_link_click with link_target=plans');
    assert.ok(
      topicEvent && topicEvent[2].topic_slug === 'vinted-feed',
      'topic_page_click with topic_slug=vinted-feed',
    );

    // calculator_used feuert nach Einwilligung über das Custom Event
    doc.dispatchEvent(
      new dom.window.CustomEvent('flipbase:calculator-used', {
        detail: { calculator_type: 'platform_compare' },
      }),
    );
    const calcEvent = events().find(([, name]) => name === 'calculator_used');
    assert.ok(
      calcEvent && calcEvent[2].calculator_type === 'platform_compare',
      'calculator_used with calculator_type=platform_compare',
    );
  } finally {
    dom.window.close();
  }
});

test('computes Vinted, eBay, and Kleinanzeigen fees and § 25a / § 19 / regular tax comparison accurately', async () => {
  const compareHtml = await readFile(
    path.join(landingDirectory, 'gebuehren-vergleich/index.html'),
    'utf8',
  );
  const dom = createDom(compareHtml, 'https://flipbase.de/gebuehren-vergleich/');
  try {
    const events = [];
    dom.window.document.addEventListener('flipbase:calculator-used', (e) =>
      events.push(e.detail?.calculator_type),
    );
    dom.window.eval(calculatorsJs);
    const doc = dom.window.document;
    const text = (sel) => doc.querySelector(sel).textContent.replace(/\s+/gu, ' ').trim();

    // Default: VK 45 €, EK 15 €, Zusatz 0,80 €, § 25a Differenz, eBay gewerblich Kleidung
    assert.equal(text('[data-out="vinted-fee"]'), '0,00 €');
    assert.equal(text('[data-out="vinted-buyer-price"]'), '47,95 €');
    assert.equal(text('[data-out="vinted-vat"]'), '4,79 €');
    assert.equal(text('[data-out="vinted-profit"]'), '+24,41 €');
    assert.equal(text('[data-out="ebay-fee"]'), '6,96 €');
    assert.equal(text('[data-out="ebay-profit"]'), '+17,45 €');
    assert.equal(text('[data-out="kleinanzeigen-fee"]'), '0,00 €');
    assert.equal(text('[data-out="kleinanzeigen-profit"]'), '+24,41 €');

    // eBay Privat innerhalb Deutschlands -> 0,00 € Gebühren
    doc.querySelector('[data-cmp-ebay-seller="private"]').click();
    assert.equal(text('[data-out="ebay-fee"]'), '0,00 €');
    assert.equal(text('[data-out="ebay-profit"]'), '+24,41 €');
    assert.equal(events.length, 1);
    assert.equal(events[0], 'platform_compare');

    // § 19 Kleinunternehmer
    doc.querySelector('[data-tax-mode="kleinunternehmer_19"]').click();
    assert.equal(text('[data-out="vinted-vat"]'), '0,00 €');
    assert.equal(text('[data-out="vinted-profit"]'), '+29,20 €');

    // Regelbesteuerung 19 %
    doc.querySelector('[data-tax-mode="regular_19"]').click();
    assert.equal(text('[data-out="vinted-vat"]'), '7,18 €');
    assert.equal(text('[data-out="vinted-profit"]'), '+22,02 €');

    // Negativer Rohgewinn unter § 25a -> 0,00 € USt
    doc.querySelector('[data-tax-mode="diff_25a"]').click();
    const sale = doc.getElementById('cmp-sale-price');
    const purchase = doc.getElementById('cmp-purchase-price');
    sale.value = '40';
    purchase.value = '50';
    sale.dispatchEvent(new dom.window.Event('input'));
    assert.equal(text('[data-out="vinted-vat"]'), '0,00 €');
  } finally {
    dom.window.close();
  }
});

test('computes eBay.de 2026 fees accurately for business, sneaker, re-commerce, and private sales', async () => {
  const ebayHtml = await readFile(
    path.join(landingDirectory, 'ebay-gebuehrenrechner/index.html'),
    'utf8',
  );
  const dom = createDom(ebayHtml, 'https://flipbase.de/ebay-gebuehrenrechner/');
  try {
    const events = [];
    dom.window.document.addEventListener('flipbase:calculator-used', (e) =>
      events.push(e.detail?.calculator_type),
    );
    dom.window.eval(calculatorsJs);
    const doc = dom.window.document;
    const text = (sel) => doc.querySelector(sel).textContent.replace(/\s+/gu, ' ').trim();
    const setVal = (id, value) => {
      const el = doc.getElementById(id);
      el.value = value;
      el.dispatchEvent(new dom.window.Event('change'));
    };

    // Default: Gewerblich Kleidung 49,99 € + 5,49 € = 55,48 € -> 12 % (6,66 €) + 0,45 € = 7,11 € + 19 % (1,35 €) = 8,46 €
    assert.equal(text('[data-out="transaction-amount"]'), '55,48 €');
    assert.equal(text('[data-out="variable-fee"]'), '6,66 €');
    assert.equal(text('[data-out="order-fee"]'), '0,45 €');
    assert.equal(text('[data-out="fee-vat"]'), '1,35 €');
    assert.equal(text('[data-out="fees-total"]'), '8,46 €');

    // Sneaker-Hinweis ab 100 € in Kleidung & Accessoires
    assert.equal(doc.getElementById('ebay-sneaker-hint').hidden, true);
    setVal('ebay-sale-price', '120');
    assert.equal(doc.getElementById('ebay-sneaker-hint').hidden, false);
    assert.equal(events[0], 'ebay_fees');

    // Sneaker-Kategorie ab 100 € -> 7 %
    setVal('ebay-category', 'sneakers');
    assert.equal(doc.getElementById('ebay-sneaker-hint').hidden, true);
    assert.match(text('[data-out="rule-label"]'), /7 % bis 990 €/u);

    // Technik gebraucht -> 5 % Re-Commerce
    setVal('ebay-category', 'electronics-devices');
    setVal('ebay-condition', 'used');
    assert.match(text('[data-out="rule-label"]'), /5 % Re-Commerce/u);

    // Privat innerhalb Deutschlands -> 0,00 € Gebühren
    doc.querySelector('[data-ebay-seller="private"]').click();
    assert.equal(text('[data-out="fees-total"]'), '0,00 €');
    assert.match(text('[data-out="rule-label"]'), /keine Verkaufsprovision/u);

    // Privat ins Ausland (100 € + 10 € Versand): ohne vs. mit qualifiziertem eBay-Versand
    setVal('ebay-sale-price', '100');
    setVal('ebay-buyer-shipping', '10');
    setVal('ebay-destination', 'eurozone-sweden');
    const intShipWrap = doc.getElementById('ebay-international-shipping-wrap');
    const intShipCheck = doc.getElementById('ebay-international-shipping');
    assert.equal(intShipWrap.hidden, false);
    assert.match(
      doc.querySelector('[data-ebay-int-ship-label]').textContent,
      /Qualifizierter Versand über eBay/u,
    );
    assert.equal(text('[data-out="international-fee"]'), '5,50 €');
    assert.equal(text('[data-out="fees-total"]'), '5,50 €');

    intShipCheck.checked = true;
    intShipCheck.dispatchEvent(new dom.window.Event('change'));
    assert.equal(text('[data-out="international-fee"]'), '0,00 €');
    assert.equal(text('[data-out="fees-total"]'), '0,00 €');
    assert.match(text('[data-out="rule-label"]'), /qualifiziertem eBay-Versand/u);
  } finally {
    dom.window.close();
  }
});

test('serves the Ratgeber hub and all four SEO guide articles with valid JSON-LD, sticky TOC anchors, and local assets', async () => {
  const hubHtml = await readFile(path.join(landingDirectory, 'ratgeber/index.html'), 'utf8');
  const hubDoc = new JSDOM(hubHtml, { url: 'https://flipbase.de/ratgeber/' }).window.document;
  assert.equal(hubDoc.documentElement.lang, 'de');
  assert.equal(hubDoc.querySelectorAll('h1').length, 1);
  assert.equal(hubDoc.querySelector('link[rel="canonical"]').href, 'https://flipbase.de/ratgeber/');
  assert.equal(hubDoc.querySelectorAll('.guide-hub-card').length, 4);
  const hubLd = JSON.parse(hubDoc.querySelector('script[type="application/ld+json"]').textContent);
  assert.ok(hubLd['@graph'].some((item) => item['@type'] === 'BreadcrumbList'));
  assert.ok(hubLd['@graph'].some((item) => item['@type'] === 'CollectionPage'));
  assert.ok(hubDoc.getElementById('analytics-consent'));
  assert.ok(hubDoc.querySelector('[data-open-cookie-settings]'));
  assert.ok(hubDoc.querySelector('script[src="/analytics-consent.js"][defer]'));

  for (const slug of [
    'differenzbesteuerung-reselling',
    'psttg-dac7-gewerbe-reselling',
    'vinted-schneller-verkaufen',
    'vinted-deals-finden',
  ]) {
    const html = await readFile(
      path.join(landingDirectory, 'ratgeber', slug, 'index.html'),
      'utf8',
    );
    const doc = new JSDOM(html, { url: `https://flipbase.de/ratgeber/${slug}/` }).window.document;
    assert.equal(doc.documentElement.lang, 'de', `${slug}: lang=de`);
    assert.equal(doc.querySelectorAll('h1').length, 1, `${slug}: single h1`);
    assert.equal(
      doc.querySelector('link[rel="canonical"]').href,
      `https://flipbase.de/ratgeber/${slug}/`,
      `${slug}: canonical URL`,
    );
    const ld = JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent);
    assert.ok(
      ld['@graph'].some((item) => item['@type'] === 'BreadcrumbList'),
      `${slug}: BreadcrumbList`,
    );
    assert.ok(
      ld['@graph'].some((item) => item['@type'] === 'Article'),
      `${slug}: Article JSON-LD`,
    );
    const faq = ld['@graph'].find((item) => item['@type'] === 'FAQPage');
    assert.ok(faq && faq.mainEntity.length >= 5, `${slug}: FAQPage with >=5 items`);
    assert.equal(doc.querySelectorAll('.faq-item').length, 5, `${slug}: 5 visible FAQs`);

    const tocLinks = [...doc.querySelectorAll('.guide-toc a[href^="#"]')];
    assert.ok(tocLinks.length >= 5, `${slug}: at least 5 TOC links`);
    for (const link of tocLinks) {
      const targetId = link.getAttribute('href').slice(1);
      const target = doc.getElementById(targetId);
      assert.ok(target && doc.querySelector('main').contains(target), `${slug}: #${targetId}`);
    }

    assert.ok(doc.getElementById('analytics-consent'), `${slug}: consent dialog present`);
    assert.ok(
      doc.querySelector('script[src="/analytics-consent.js"][defer]'),
      `${slug}: deferred analytics script`,
    );
    assert.ok(doc.querySelector('[data-open-cookie-settings]'), `${slug}: cookie button`);

    for (const el of doc.querySelectorAll('*')) {
      for (const attr of el.attributes) {
        assert.equal(/^on/iu.test(attr.name), false, `${slug}: inline handler ${attr.name}`);
      }
    }
    for (const script of doc.querySelectorAll('script')) {
      if (script.type === 'application/ld+json') continue;
      const src = script.getAttribute('src');
      assert.ok(src && src.startsWith('/'), `${slug}: local script only (${src})`);
      assert.ok(script.hasAttribute('defer'), `${slug}: deferred script (${src})`);
    }
  }

  // Verify topic_page_click fires for /ratgeber/... links after consent
  const dom = createDom(hubHtml, 'https://flipbase.de/ratgeber/');
  try {
    dom.window.localStorage.setItem('flipbase_analytics_consent', savedChoice('accepted'));
    dom.window.eval(analyticsJs);
    const guideLink = dom.window.document.querySelector(
      'a[href="/ratgeber/differenzbesteuerung-reselling/"]',
    );
    guideLink.addEventListener('click', (e) => e.preventDefault());
    guideLink.click();
    const event = (dom.window.dataLayer ?? []).find(
      (entry) => entry[0] === 'event' && entry[1] === 'topic_page_click',
    );
    assert.ok(
      event && event[2].topic_slug === 'ratgeber/differenzbesteuerung-reselling',
      'topic_page_click tracks ratgeber guide slug',
    );
  } finally {
    dom.window.close();
  }
});
