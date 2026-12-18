import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { inspectDemoCapture } from './landing-demo-capture-audit.mjs';

const repositoryRoot = fileURLToPath(new URL('../', import.meta.url));
test('Vertragsbestätigung entspricht den veröffentlichten Rechtstexten', () => {
  execFileSync(process.execPath, ['scripts/generate-contract-documents.mjs', '--check'], {
    cwd: repositoryRoot,
  });
});

const landingDirectory = path.join(repositoryRoot, 'landing');
const landingPath = path.join(landingDirectory, 'index.html');
const landingScriptPath = path.join(landingDirectory, 'landing.js');
const analyticsScriptPath = path.join(landingDirectory, 'analytics-consent.js');
const html = await readFile(landingPath, 'utf8');
const demoManifest = JSON.parse(
  await readFile(path.join(landingDirectory, 'images/product-demo/manifest.json'), 'utf8'),
);
const landingScript =
  (await readFile(landingScriptPath, 'utf8')) +
  '\n' +
  (await readFile(path.join(landingDirectory, 'product-demo.js'), 'utf8')) +
  '\n' +
  (await readFile(path.join(landingDirectory, 'beta-application.js'), 'utf8'));
const analyticsScript = await readFile(analyticsScriptPath, 'utf8');
function savedChoice(value, chosenAt = Date.now()) {
  return JSON.stringify({
    value,
    version: '2026-12-12',
    chosenAt,
    expires: chosenAt + 180 * 24 * 60 * 60 * 1000,
  });
}
const normalizedHtml = html.replace(/\s+/gu, ' ');
const packageJson = JSON.parse(await readFile(path.join(repositoryRoot, 'package.json'), 'utf8'));
const css =
  (await readFile(path.join(landingDirectory, 'site.css'), 'utf8')) +
  '\n' +
  extractElement(html, 'style');

async function submitBetaApplication(responseBody, responseStatus = 200, analyticsChoice = null) {
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    url: 'https://flipbase.de/',
  });
  const requests = [];
  dom.window.fetch = async (url, init) => {
    requests.push({ url, init });
    return {
      ok: responseStatus >= 200 && responseStatus < 300,
      status: responseStatus,
      json: async () => responseBody,
    };
  };
  if (analyticsChoice !== null) {
    if (analyticsChoice !== 'unset') {
      dom.window.localStorage.setItem('flipbase_analytics_consent', savedChoice(analyticsChoice));
    }
    dom.window.eval(analyticsScript);
  }
  dom.window.eval(landingScript);

  const form = dom.window.document.getElementById('zweit-bewerbung-form');
  form.querySelector('[name="firstName"]').value = 'Anna';
  form.querySelector('[name="lastName"]').value = 'Beispiel';
  form.querySelector('[name="email"]').value = 'anna@example.test';
  form.querySelector('[name="consent"]').checked = true;
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));

  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  return { dom, form, requests };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function matches(source, pattern) {
  return [...source.matchAll(pattern)].length;
}

async function assertFileExists(filePath, reference) {
  let fileStats;
  try {
    fileStats = await stat(filePath);
  } catch {
    assert.fail(`${reference} must exist as a file`);
  }
  assert.ok(fileStats.isFile(), `${reference} must exist as a file`);
}

async function assertLocalAsset(reference, baseDirectory, visitedStylesheets = new Set()) {
  if (/^(?:data:|#)/iu.test(reference)) return;
  assert.equal(isRemoteResource(reference), false, `${reference} must stay local`);

  const pathReference = reference.split(/[?#]/u, 1)[0];
  if (!pathReference) return;
  const assetPath = pathReference.startsWith('/')
    ? path.resolve(landingDirectory, pathReference.slice(1))
    : path.resolve(baseDirectory, pathReference);
  const relativePath = path.relative(landingDirectory, assetPath);
  assert.ok(
    relativePath && !relativePath.startsWith(`..${path.sep}`) && !path.isAbsolute(relativePath),
    `${reference} must stay inside landing/`,
  );
  await assertFileExists(assetPath, reference);

  if (path.extname(assetPath).toLowerCase() !== '.css' || visitedStylesheets.has(assetPath)) return;
  visitedStylesheets.add(assetPath);
  const stylesheet = await readFile(assetPath, 'utf8');
  for (const nestedReference of cssResourceReferences(stylesheet)) {
    await assertLocalAsset(nestedReference, path.dirname(assetPath), visitedStylesheets);
  }
}

function extractElement(source, tagName) {
  const match = source.match(
    new RegExp(`<${escapeRegExp(tagName)}\\b[^>]*>([\\s\\S]*?)<\\/${escapeRegExp(tagName)}>`, 'iu'),
  );
  assert.ok(match, `Expected one <${tagName}> element`);
  return match[1];
}

function extractStartTags(source, tagName) {
  return [...source.matchAll(new RegExp(`<${escapeRegExp(tagName)}\\b[^>]*>`, 'giu'))].map(
    ([tag]) => tag,
  );
}

function attribute(tag, name) {
  const match = tag.match(
    new RegExp(`\\b${escapeRegExp(name)}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'iu'),
  );
  return match?.[1] ?? match?.[2];
}

function startTagsWithClass(source, className) {
  return [...source.matchAll(/<[a-z][^>]*>/giu)]
    .map(([tag]) => tag)
    .filter((tag) => attribute(tag, 'class')?.split(/\s+/u).includes(className));
}

function elementById(source, id) {
  const match = source.match(
    new RegExp(
      `<([a-z][\\w:-]*)\\b(?=[^>]*\\bid=["']${escapeRegExp(id)}["'])[^>]*>([\\s\\S]*?)<\\/\\1>`,
      'iu',
    ),
  );
  assert.ok(match, `Expected element #${id}`);
  return { startTag: match[0].slice(0, match[0].indexOf('>') + 1), content: match[2] };
}

function labelElementFor(source, id) {
  const match = source.match(
    new RegExp(
      `<label\\b(?=[^>]*\\bfor=["']${escapeRegExp(id)}["'])[^>]*>([\\s\\S]*?)<\\/label>`,
      'iu',
    ),
  );
  assert.ok(match, `Expected label for #${id}`);
  return { startTag: match[0].slice(0, match[0].indexOf('>') + 1), content: match[1] };
}

function assertLanguagePair(fragment, germanText, englishText) {
  const normalizedFragment = fragment.replace(/\s+/gu, ' ');
  assert.match(
    normalizedFragment,
    new RegExp(`<span\\s+class=["']lang-de["']>${escapeRegExp(germanText)}<\\/span>`, 'u'),
  );
  assert.match(
    normalizedFragment,
    new RegExp(
      `<span\\s+class=["']lang-en["']\\s+lang=["']en["']>${escapeRegExp(englishText)}<\\/span>`,
      'u',
    ),
  );
}

const resourceAttributesByElement = new Map([
  ['a', ['ping']],
  ['audio', ['src']],
  ['base', ['href']],
  ['body', ['background']],
  ['embed', ['src']],
  ['feimage', ['href', 'xlink:href']],
  ['iframe', ['src']],
  ['image', ['href', 'xlink:href']],
  ['img', ['src', 'srcset']],
  ['input', ['src']],
  ['link', ['href', 'imagesrcset']],
  ['object', ['codebase', 'data']],
  ['script', ['src']],
  ['source', ['src', 'srcset']],
  ['table', ['background']],
  ['td', ['background']],
  ['th', ['background']],
  ['track', ['src']],
  ['use', ['href', 'xlink:href']],
  ['video', ['poster', 'src']],
]);

const urlAttributes = new Set([
  'action',
  'background',
  'cite',
  'codebase',
  'data',
  'formaction',
  'href',
  'imagesrcset',
  'ping',
  'poster',
  'src',
  'srcset',
  'xlink:href',
]);

function parseAttributes(tag) {
  const tagNameMatch = tag.match(/^<\s*([a-z][\w:-]*)/iu);
  assert.ok(tagNameMatch, `Expected an HTML start tag, received ${tag}`);
  const attributes = new Map();
  const source = tag.slice(tagNameMatch[0].length, -1);
  for (const match of source.matchAll(
    /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gu,
  )) {
    attributes.set(match[1].toLowerCase(), match[2] ?? match[3] ?? match[4] ?? '');
  }
  return { tagName: tagNameMatch[1].toLowerCase(), attributes };
}

function srcsetReferences(value) {
  return [...value.matchAll(/(?:^|,)\s*((?:data:[^\s]+|[^\s,]+))/giu)].map(
    ([, reference]) => reference,
  );
}

function cssResourceReferences(source) {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//gu, '');
  const references = [];
  for (const match of withoutComments.matchAll(
    /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s][^)]*))\s*\)/giu,
  )) {
    references.push((match[1] ?? match[2] ?? match[3]).trim());
  }
  for (const match of withoutComments.matchAll(/@import\s+(?:"([^"]+)"|'([^']+)')/giu)) {
    references.push((match[1] ?? match[2]).trim());
  }
  return references;
}

function htmlResourceReferences(source) {
  const references = [];
  for (const [startTag] of source.matchAll(/<[a-z][^>]*>/giu)) {
    const { tagName, attributes } = parseAttributes(startTag);
    if (tagName === 'link' && attributes.get('rel') === 'canonical') continue;
    for (const name of resourceAttributesByElement.get(tagName) ?? []) {
      const value = attributes.get(name);
      if (value === undefined) continue;
      references.push(...(name.endsWith('srcset') ? srcsetReferences(value) : [value]));
    }
    for (const value of attributes.values()) {
      if (/url\(/iu.test(value)) references.push(...cssResourceReferences(value));
    }
  }
  for (const [, stylesheet] of source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/giu)) {
    references.push(...cssResourceReferences(stylesheet));
  }
  return references;
}

function isJavascriptUrl(value) {
  return /^[\u0000-\u0020]*javascript\s*:/iu.test(value);
}

function isRemoteResource(value) {
  const reference = value.trim();
  if (/^(?:data:|#)/iu.test(reference)) return false;
  return /^(?:[a-z][a-z\d+.-]*:|\/\/)/iu.test(reference);
}

function findStaticPageThreats(source) {
  const threats = [];
  for (const [startTag] of source.matchAll(/<[a-z][^>]*>/giu)) {
    const { tagName, attributes } = parseAttributes(startTag);
    if (tagName === 'iframe' && attributes.has('srcdoc')) threats.push('iframe srcdoc');

    for (const [name, value] of attributes) {
      if (/^on/iu.test(name)) threats.push(`event handler ${name}`);
      if (urlAttributes.has(name)) {
        const references = name.endsWith('srcset') ? srcsetReferences(value) : [value];
        if (references.some(isJavascriptUrl)) threats.push(`javascript URL in ${name}`);
      }
    }
  }

  for (const reference of htmlResourceReferences(source)) {
    if (isRemoteResource(reference)) threats.push(`remote resource ${reference}`);
  }
  return threats;
}

function inputById(source, id) {
  return extractStartTags(source, 'input').find((tag) => attribute(tag, 'id') === id);
}

function labelFor(source, id) {
  const match = source.match(
    new RegExp(`<label\\b(?=[^>]*\\bfor=["']${escapeRegExp(id)}["'])[^>]*>`, 'iu'),
  );
  return match?.[0];
}

function extractBalancedBlock(source, marker) {
  const markerIndex = source.indexOf(marker);
  assert.notEqual(markerIndex, -1, `Expected CSS block ${marker}`);

  const openingBrace = source.indexOf('{', markerIndex + marker.length);
  assert.notEqual(openingBrace, -1, `Expected opening brace after ${marker}`);

  let depth = 0;
  for (let index = openingBrace; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') depth -= 1;
    if (depth === 0) return source.slice(openingBrace + 1, index);
  }

  assert.fail(`Expected closing brace for ${marker}`);
}

function declarationsFor(source, selector) {
  const match = source.match(new RegExp(`${escapeRegExp(selector)}\\s*\\{([^{}]*)\\}`, 'iu'));
  assert.ok(match, `Expected CSS rule ${selector}`);
  return match[1];
}

function assertDeclaration(source, selector, property, value) {
  const declarations = declarationsFor(source, selector);
  assert.match(
    declarations,
    new RegExp(
      `(?:^|;)\\s*${escapeRegExp(property)}\\s*:\\s*${escapeRegExp(value)}\\s*(?:;|$)`,
      'iu',
    ),
    `${selector} must set ${property}: ${value}`,
  );
}

function cssTokens(source) {
  return Object.fromEntries(
    [...source.matchAll(/--([\w-]+)\s*:\s*([^;]+);/gu)].map(([, name, value]) => [
      name,
      value.trim(),
    ]),
  );
}

function parseHexColor(value, description) {
  assert.match(value ?? '', /^#[\da-f]{6}$/iu, `${description} must be a six-digit hex color`);
  return [1, 3, 5].map((start) => Number.parseInt(value.slice(start, start + 2), 16));
}

function parseRgbaColor(value, description) {
  const match = value?.match(
    /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(0(?:\.\d+)?|1(?:\.0+)?)\s*\)$/u,
  );
  assert.ok(match, `${description} must be an rgba color`);
  return {
    color: match.slice(1, 4).map(Number),
    alpha: Number(match[4]),
  };
}

function relativeLuminance(color) {
  const [red, green, blue] = color.map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastRatio(first, second) {
  const luminances = [relativeLuminance(first), relativeLuminance(second)].sort(
    (left, right) => right - left,
  );
  return (luminances[0] + 0.05) / (luminances[1] + 0.05);
}

function composite(foreground, background, alpha) {
  return foreground.map((channel, index) =>
    Math.round(channel * alpha + background[index] * (1 - alpha)),
  );
}

const darkTokens = cssTokens(extractBalancedBlock(css, ':root'));
const lightPreference = extractBalancedBlock(css, '@media (prefers-color-scheme: light)');
const lightPreferenceTokens = cssTokens(extractBalancedBlock(lightPreference, ':root'));
const lightToggleTokens = cssTokens(extractBalancedBlock(css, 'body:has(#theme-toggle:checked)'));
const manualLightMarker = css.indexOf('body:has(#theme-toggle:checked)');
const darkToggleMedia = extractBalancedBlock(
  css.slice(manualLightMarker + 'body:has(#theme-toggle:checked)'.length),
  '@media (prefers-color-scheme: light)',
);
const darkToggleTokens = cssTokens(
  extractBalancedBlock(darkToggleMedia, 'body:has(#theme-toggle:checked)'),
);

const themeTokenSets = [
  ['dark default', darkTokens],
  ['dark preference toggle', darkToggleTokens],
  ['light preference', lightPreferenceTokens],
  ['light toggle', lightToggleTokens],
];

test('runs the landing contract immediately before the production build', () => {
  assert.equal(packageJson.scripts?.['test:landing'], 'node --test scripts/landing-page.test.mjs');
  const verifySteps = packageJson.scripts?.verify?.split(' && ') ?? [];
  const landingStep = verifySteps.indexOf('npm run test:landing');

  assert.notEqual(landingStep, -1, 'verify must run the landing contract');
  assert.equal(verifySteps[landingStep + 1], 'npm run build');
});

test('leads from the revised hero to one application form at the end of the page', () => {
  assert.doesNotMatch(html, /Vom Wühltisch zum Profit/u);
  const headline = new JSDOM(html).window.document.querySelector('h1');
  assert.equal(
    headline.querySelector('.lang-de').textContent.replace(/\s+/gu, ' ').trim(),
    'Einkäufe erfassen. Belege zuordnen. Verkäufe nachvollziehen.',
  );
  assert.equal(
    headline.querySelector('.lang-en').textContent.replace(/\s+/gu, ' ').trim(),
    'Record purchases. Organize receipts. Track your sales.',
  );
  assert.doesNotMatch(html, /id=["']hero-bewerbung-form["']/u);

  const heroCallToAction = extractStartTags(html, 'a').find((link) =>
    attribute(link, 'class')?.split(/\s+/u).includes('hero-beta-cta'),
  );
  assert.ok(heroCallToAction, 'The hero must contain the beta call to action');
  assert.equal(attribute(heroCallToAction, 'href'), '#beta-anmeldung');
  assert.match(normalizedHtml, /Kostenlos für die Beta anmelden/u);
  assert.match(html, /<section\b[^>]*\bid=["']beta-anmeldung["']/u);

  const landingDocument = new JSDOM(html).window.document;
  const betaApplicationSection = landingDocument.getElementById('beta-anmeldung');
  assert.equal(
    betaApplicationSection?.querySelector('form')?.id,
    'zweit-bewerbung-form',
    'The hero call to action must target the section that contains the beta application form',
  );

  const forms = [...html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/giu)].map(([form]) => form);

  assert.equal(forms.length, 1);
  const form = forms[0];
  const startTag = extractStartTags(form, 'form')[0];
  assert.equal(attribute(startTag, 'id'), 'zweit-bewerbung-form');
  assert.equal(attribute(startTag, 'action'), undefined);
  assert.equal(attribute(startTag, 'method'), undefined);

  const emailInput = extractStartTags(form, 'input').find(
    (tag) => attribute(tag, 'name') === 'email',
  );
  assert.ok(emailInput, 'The application form must collect an email address');
  assert.equal(attribute(emailInput, 'type'), 'email');

  const meldung = elementById(form, 'zweit-bewerbung-meldung');
  assert.equal(attribute(meldung.startTag, 'role'), 'status');
  assert.equal(attribute(meldung.startTag, 'aria-live'), 'polite');
});

test('keeps a compact sticky header with section navigation and sign in', () => {
  const document = new JSDOM(html).window.document;
  const header = document.querySelector('body > header.site-header');

  assert.ok(header, 'The landing page must keep its sticky header landmark');
  assert.equal(
    header.querySelector('.marke-badge'),
    null,
    'The Reselling OS badge must stay out of the header',
  );

  const brand = header.querySelector('a.marke');
  assert.equal(brand?.getAttribute('href'), '#top');
  assert.equal(brand?.textContent.trim(), 'Flipbase');
  assert.ok(brand?.querySelector('img[src="images/logo-mark.png"]'));

  const navigation = header.querySelector('nav#landing-navigation');
  assert.ok(navigation, 'The sticky header must contain section navigation');
  assert.deepEqual(
    [...navigation.querySelectorAll(':scope > a')].map((link) => link.getAttribute('href')),
    ['#features', '#demo', '#roadmap', '#pricing', '#faq'],
  );
  assert.match(navigation.textContent, /Funktionen/u);
  assert.match(navigation.textContent, /Überblick/u);
  assert.match(navigation.textContent, /Pakete & Preise/u);
  assert.match(navigation.textContent, /FAQ/u);

  assert.ok(header.querySelector('label[for="theme-toggle"]'));
  assert.ok(header.querySelector('label[for="lang-toggle"]'));

  const menuButton = header.querySelector('#nav-menu-button');
  assert.ok(menuButton, 'The mobile header must expose a menu button');
  assert.equal(menuButton.getAttribute('aria-controls'), 'landing-navigation');
  assert.equal(menuButton.getAttribute('aria-expanded'), 'false');

  const appLinks = [...header.querySelectorAll('a.kopf-cta')];
  assert.equal(appLinks.length, 1, 'The header must contain exactly one app link');
  assert.equal(appLinks[0].getAttribute('href'), 'https://app.flipbase.de');
  assert.match(appLinks[0].textContent, /Anmelden/u);
  assert.match(appLinks[0].textContent, /Sign in/u);

  assertDeclaration(css, '.site-header', 'position', 'sticky');
  assertDeclaration(css, '.site-header', 'top', '0');
  assertDeclaration(css, '.site-header', 'z-index', '100');
});

test('toggles and closes the mobile landing navigation accessibly', () => {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://flipbase.de/' });
  dom.window.eval(landingScript);

  const header = dom.window.document.querySelector('.site-header');
  const button = dom.window.document.getElementById('nav-menu-button');
  const firstLink = dom.window.document.querySelector('#landing-navigation a');
  // Der Menüknopf ist nur mobil sichtbar; ausgeblendete Elemente erhalten keinen Fokus.
  button.style.display = 'inline-flex';

  button.click();
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.ok(header.classList.contains('nav-open'));

  firstLink.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.equal(header.classList.contains('nav-open'), false);

  button.click();
  dom.window.document.dispatchEvent(
    new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
  );
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.equal(header.classList.contains('nav-open'), false);
  assert.equal(dom.window.document.activeElement, button);

  dom.window.close();
});

test('verbirgt den Sendezustand bis zum tatsächlichen Absenden', () => {
  const dom = new JSDOM(html, { url: 'https://flipbase.de/' });
  const loading = dom.window.document.querySelector('[data-beta-submit-loading]');
  const idle = dom.window.document.querySelector('[data-beta-submit-idle]');

  assert.equal(loading.hidden, true);
  assert.equal(dom.window.getComputedStyle(loading).display, 'none');
  assert.equal(idle.hidden, false);
  dom.window.close();
});

test('confirms a stored beta application in a focused dialog', async () => {
  const { dom, form, requests } = await submitBetaApplication({
    ok: true,
    receiptEmailSent: true,
  });
  const dialog = dom.window.document.getElementById('beta-success-dialog');
  const submitButton = form.querySelector('button[type="submit"]');
  const pageRegions = [
    ...dom.window.document.querySelectorAll('body > header, body > main, body > footer'),
  ];

  assert.equal(dialog.getAttribute('role'), 'dialog');
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  assert.equal(dialog.hidden, false);
  assert.match(dialog.textContent, /Vielen Dank für deine Anmeldung zur Beta/u);
  assert.match(dialog.textContent, /anna@example\.test/u);
  assert.match(dialog.textContent, /Spamordner/u);
  assert.ok(dialog.querySelector('#beta-success-description.beta-dialog-copy'));
  assert.ok(dialog.querySelector('.beta-dialog-email strong'));
  assert.match(dialog.textContent, /We have received your application/u);
  assert.match(
    dom.window.document.getElementById('beta-success-confirm').textContent,
    /Schließen/u,
  );
  assert.ok(pageRegions.every((region) => region.inert === true));
  assert.equal(submitButton.disabled, false);
  assert.equal(requests.length, 1);

  dom.window.document.dispatchEvent(
    new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
  );
  assert.equal(dialog.hidden, true);
  assert.ok(pageRegions.every((region) => region.inert === false));
  assert.equal(dom.window.document.activeElement, submitButton);
  dom.window.close();
});

test('bestätigt Bewerbungen neutral ohne Existenz- oder Versandstatus', async () => {
  const { dom } = await submitBetaApplication({ ok: true });
  const dialog = dom.window.document.getElementById('beta-success-dialog');
  assert.equal(dialog.hidden, false);
  assert.match(dialog.textContent, /Spamordner/u);
  assert.doesNotMatch(dialog.textContent, /neu aufgenommen/u);
  assert.doesNotMatch(
    dialog.textContent,
    /Bewerbung bereits vorhanden|E-Mail wurde an diese Adresse gesendet/u,
  );
  assert.equal(dom.window.document.getElementById('beta-existing-content'), null);
  dom.window.close();
});

test('hält Beta-Formular und Ergebnisdialoge vollständig zweisprachig', () => {
  const dom = new JSDOM(html);
  const { document } = dom.window;
  const betaSurface = document.querySelector('#zweit-bewerbung-form')?.parentElement;
  const dialog = document.getElementById('beta-success-dialog');
  const germanTexts = [...(betaSurface?.querySelectorAll('.lang-de') ?? [])];
  const dialogGermanTexts = [...(dialog?.querySelectorAll('.lang-de') ?? [])];

  assert.ok(germanTexts.length > 0);
  assert.ok(dialogGermanTexts.length > 0);
  for (const german of [...germanTexts, ...dialogGermanTexts]) {
    assert.ok(german.parentElement.querySelector('.lang-en[lang="en"]'));
  }
  dom.window.close();
});

test('zeigt während des Sendens einen unbestimmten Ladebalken im Button', async () => {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://flipbase.de/' });
  let finishRequest;
  dom.window.fetch = () =>
    new Promise((resolve) => {
      finishRequest = resolve;
    });
  dom.window.eval(landingScript);
  const form = dom.window.document.getElementById('zweit-bewerbung-form');
  form.querySelector('[name="firstName"]').value = 'Anna';
  form.querySelector('[name="lastName"]').value = 'Beispiel';
  form.querySelector('[name="email"]').value = 'anna@example.test';
  form.querySelector('[name="consent"]').checked = true;
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));

  const button = form.querySelector('button[type="submit"]');
  const idle = button.querySelector('[data-beta-submit-idle]');
  const loading = button.querySelector('[data-beta-submit-loading]');
  assert.equal(button.getAttribute('aria-busy'), 'true');
  assert.equal(idle.hidden, true);
  assert.equal(loading.hidden, false);
  assert.equal(loading.getAttribute('role'), 'status');
  assert.match(loading.textContent, /Bewerbung wird gesendet …/u);
  assert.ok(loading.querySelector('[aria-hidden="true"].hero-beta-progress'));
  assert.doesNotMatch(loading.textContent, /\d+\s*%/u);

  finishRequest({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, receiptEmailSent: true }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(button.getAttribute('aria-busy'), null);
  assert.equal(idle.hidden, false);
  assert.equal(loading.hidden, true);
  dom.window.close();
});

test('stellt den normalen Bewerbungsbutton nach einem Timeout wieder her', async () => {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://flipbase.de/' });
  dom.window.setTimeout = (callback) => {
    queueMicrotask(callback);
    return 1;
  };
  dom.window.clearTimeout = () => undefined;
  dom.window.fetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new Error('timeout')));
    });
  dom.window.eval(landingScript);
  const form = dom.window.document.getElementById('zweit-bewerbung-form');
  form.querySelector('[name="firstName"]').value = 'Anna';
  form.querySelector('[name="lastName"]').value = 'Beispiel';
  form.querySelector('[name="email"]').value = 'anna@example.test';
  form.querySelector('[name="consent"]').checked = true;
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  const button = form.querySelector('button[type="submit"]');
  assert.equal(button.disabled, false);
  assert.equal(button.getAttribute('aria-busy'), null);
  assert.equal(button.querySelector('[data-beta-submit-idle]').hidden, false);
  assert.equal(button.querySelector('[data-beta-submit-loading]').hidden, true);
  dom.window.close();
});

test('loads only local deferred scripts and keeps native toggle controls', () => {
  // Das Formular muss die Bewerbung als JSON senden und die Antwort lesen -
  // das kann ein natives HTML-Formular nicht. Das Skript bleibt als lokale
  // Datei getrennt vom Dokument, damit die CSP keinen fragilen Inline-Hash
  // mit jeder Inhaltsänderung synchron halten muss.
  // Das CSS liest weiterhin die nativen Checkboxen; das Skript speichert
  // und restauriert deren Auswahl.
  const scripts = extractStartTags(html, 'script');
  assert.deepEqual(
    scripts.map((script) => attribute(script, 'src')),
    ['landing.js', 'product-demo.js', 'beta-application.js', 'analytics-consent.js'],
  );
  for (const script of scripts) assert.match(script, /\bdefer\b/iu);

  const header = extractElement(html, 'header');
  for (const id of ['theme-toggle', 'lang-toggle']) {
    assert.equal(
      matches(html, new RegExp(`\\bid=["']${escapeRegExp(id)}["']`, 'giu')),
      1,
      `${id} must be unique`,
    );
    const input = inputById(header, id);
    assert.ok(input, `${id} must be inside the header landmark`);
    assert.equal(attribute(input, 'type'), 'checkbox');

    const label = labelFor(header, id);
    assert.ok(label, `${id} must keep its associated label`);
    assert.equal(attribute(label, 'role'), undefined);
    assert.equal(attribute(label, 'tabindex'), undefined);
  }
});

test('restores theme and language after reload and keeps an explicit theme across system changes', () => {
  function loadPage(systemUsesLight, preferences = {}) {
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://flipbase.de/' });
    const mediaQuery = {
      matches: systemUsesLight,
      addEventListener(event, listener) {
        if (event === 'change') this.onChange = listener;
      },
      setLight(value) {
        this.matches = value;
        this.onChange?.();
      },
    };
    // Nur die Farbschema-Abfrage wird gesteuert; Bewegungs- und Breitenabfragen der
    // Beispielbilder bekommen eigene, ruhende Objekte.
    dom.window.matchMedia = (query) =>
      query.includes('prefers-color-scheme')
        ? mediaQuery
        : { matches: false, addEventListener() {} };
    for (const [key, value] of Object.entries(preferences)) {
      dom.window.localStorage.setItem(key, value);
    }
    dom.window.eval(landingScript);
    return { dom, document: dom.window.document, mediaQuery };
  }

  const themeKey = 'flipbase_landing_theme';
  const languageKey = 'flipbase_landing_language';
  const firstVisit = loadPage(false);
  const themeToggle = firstVisit.document.getElementById('theme-toggle');
  const languageToggle = firstVisit.document.getElementById('lang-toggle');
  assert.equal(themeToggle.checked, false);
  assert.equal(languageToggle.checked, false);
  assert.equal(firstVisit.document.documentElement.lang, 'de');
  assert.match(firstVisit.document.title, /Reselling-Software für Vinted, eBay/u);

  themeToggle.checked = true;
  themeToggle.dispatchEvent(new firstVisit.dom.window.Event('change'));
  languageToggle.checked = true;
  languageToggle.dispatchEvent(new firstVisit.dom.window.Event('change'));
  assert.equal(firstVisit.dom.window.localStorage.getItem(themeKey), 'light');
  assert.equal(firstVisit.dom.window.localStorage.getItem(languageKey), 'en');
  assert.equal(firstVisit.document.querySelector('meta[name="theme-color"]').content, '#f4f5f7');
  assert.equal(firstVisit.document.documentElement.lang, 'en');
  assert.match(firstVisit.document.title, /Reselling software for Vinted, eBay/u);
  assert.match(
    firstVisit.document.querySelector('meta[name="description"]').content,
    /Record purchases, organize receipts, and track sales/u,
  );
  firstVisit.mediaQuery.setLight(true);
  assert.equal(themeToggle.checked, false);
  firstVisit.dom.window.close();

  const preferences = { [themeKey]: 'light', [languageKey]: 'en' };
  const darkSystem = loadPage(false, preferences);
  assert.equal(darkSystem.document.getElementById('theme-toggle').checked, true);
  assert.equal(darkSystem.document.getElementById('lang-toggle').checked, true);
  assert.equal(darkSystem.document.documentElement.lang, 'en');
  darkSystem.mediaQuery.setLight(true);
  assert.equal(darkSystem.document.getElementById('theme-toggle').checked, false);
  assert.equal(darkSystem.document.querySelector('meta[name="theme-color"]').content, '#f4f5f7');
  darkSystem.dom.window.close();

  const lightSystem = loadPage(true, preferences);
  assert.equal(lightSystem.document.getElementById('theme-toggle').checked, false);
  lightSystem.document.getElementById('theme-toggle').checked = true;
  lightSystem.document
    .getElementById('theme-toggle')
    .dispatchEvent(new lightSystem.dom.window.Event('change'));
  assert.equal(lightSystem.dom.window.localStorage.getItem(themeKey), 'dark');
  assert.equal(lightSystem.document.querySelector('meta[name="theme-color"]').content, '#16181d');
  const restoredLanguageToggle = lightSystem.document.getElementById('lang-toggle');
  restoredLanguageToggle.checked = false;
  restoredLanguageToggle.dispatchEvent(new lightSystem.dom.window.Event('change'));
  assert.equal(lightSystem.dom.window.localStorage.getItem(languageKey), 'de');
  assert.equal(lightSystem.document.documentElement.lang, 'de');
  assert.match(lightSystem.document.title, /Reselling-Software für Vinted, eBay/u);
  lightSystem.dom.window.close();
});

test('declares English passages and gives localized controls static screen-reader names', () => {
  assert.match(html, /<html\s+lang="de">/iu);

  const unswitchedDocumentText = [];
  if (
    extractElement(html, 'title').trim() !==
    'Flipbase: Reselling-Software für Vinted, eBay &amp; Kleinanzeigen'
  ) {
    unswitchedDocumentText.push('document title');
  }
  for (const logo of extractStartTags(html, 'img').filter(
    (image) => attribute(image, 'src') === 'images/logo-mark.png',
  )) {
    if (attribute(logo, 'alt') !== '') unswitchedDocumentText.push('repeated logo alternative');
  }
  assert.deepEqual(
    unswitchedDocumentText,
    [],
    'The default German document title and decorative logos must stay correct',
  );

  const englishPassages = startTagsWithClass(html, 'lang-en');
  assert.ok(englishPassages.length > 0, 'Expected English language variants');
  for (const passage of englishPassages) {
    assert.equal(attribute(passage, 'lang'), 'en', `${passage} must declare lang="en"`);
  }

  for (const control of [
    {
      id: 'theme-toggle',
      germanText: 'Design umschalten',
      englishText: 'Toggle theme',
    },
    {
      id: 'lang-toggle',
      germanText: 'Sprache umschalten',
      englishText: 'Switch language',
    },
  ]) {
    const input = inputById(html, control.id);
    const labelId = attribute(input, 'aria-labelledby');
    assert.ok(labelId, `#${control.id} must use a switchable accessible name`);
    assertLanguagePair(elementById(html, labelId).content, control.germanText, control.englishText);
    assert.equal(attribute(input, 'aria-label'), undefined);
    assert.equal(attribute(labelFor(html, control.id), 'title'), undefined);
  }

  const emailInputs = extractStartTags(html, 'input').filter(
    (input) => attribute(input, 'type') === 'email',
  );
  assert.equal(emailInputs.length, 1);
  for (const input of emailInputs) {
    const id = attribute(input, 'id');
    assert.ok(id, 'Every email field must have an id for its accessible label');
    assert.equal(attribute(input, 'aria-label'), undefined);
    assertLanguagePair(
      labelElementFor(html, id).content,
      'E-Mail-Adresse für die Beta-Bewerbung',
      'Email address for the beta application',
    );
  }

  // Vor- und Nachname bleiben im einen Bewerbungsformular getrennt, damit der
  // Betreiber eine Bewerbung einer Person zuordnen kann.
  for (const feld of [
    {
      teil: 'vorname',
      germanText: 'Vorname',
      englishText: 'First name',
    },
    {
      teil: 'nachname',
      germanText: 'Nachname',
      englishText: 'Last name',
    },
  ]) {
    const felder = extractStartTags(html, 'input').filter((input) =>
      (attribute(input, 'id') ?? '').includes(feld.teil),
    );
    assert.equal(felder.length, 1, `Expected one ${feld.teil} field`);
    for (const input of felder) {
      const id = attribute(input, 'id');
      assert.equal(attribute(input, 'required'), '');
      assertLanguagePair(labelElementFor(html, id).content, feld.germanText, feld.englishText);
    }
  }

  // Ohne Einwilligung darf keine Bewerbung abgeschickt werden.
  const einwilligungen = extractStartTags(html, 'input').filter(
    (input) =>
      attribute(input, 'type') === 'checkbox' &&
      (attribute(input, 'id') ?? '').includes('einwilligung'),
  );
  assert.equal(einwilligungen.length, 1);
  for (const input of einwilligungen) {
    assert.equal(attribute(input, 'required'), '');
  }

  const roadmapDocument = new JSDOM(html).window.document;
  const roadmapStatuses = [...roadmapDocument.querySelectorAll('#roadmap .status-item')];
  assert.ok(roadmapStatuses.length > 0, 'Expected product features');
  for (const status of roadmapStatuses) {
    assert.ok(status.querySelector('.lang-de'), 'Every status needs German text');
    assert.ok(status.querySelector('.lang-en[lang="en"]'), 'Every status needs English text');
  }

  for (const className of ['marke-badge', 'feature-badge']) {
    for (const badge of startTagsWithClass(html, className)) {
      if (attribute(badge, 'class')?.split(/\s+/u).includes('localized-badge')) continue;
      assert.equal(
        attribute(badge, 'lang'),
        'en',
        `${className} English copy must declare lang="en"`,
      );
    }
  }
});

test('rejects active content and remote resource-loading variants', () => {
  const hostileVariants = [
    ['inline CSS @import', '<style>@import "https://tracker.example/style.css";</style>'],
    ['inline CSS url()', '<style>.hero { background: url(//tracker.example/pixel.png); }</style>'],
    ['style attribute url()', '<div style="background:url(https://tracker.example/pixel)"></div>'],
    ['video resources', '<video src="https://tracker.example/movie.mp4"></video>'],
    ['video posters', '<video poster="https://tracker.example/poster.jpg"></video>'],
    ['audio resources', '<audio src="https://tracker.example/audio.mp3"></audio>'],
    ['responsive sources', '<source srcset="https://tracker.example/image.webp 1x" />'],
    ['embedded frames', '<iframe src="https://tracker.example/frame"></iframe>'],
    ['embedded objects', '<object data="https://tracker.example/file.pdf"></object>'],
    ['embedded media', '<embed src="https://tracker.example/file.pdf" />'],
    ['media tracks', '<track src="https://tracker.example/subtitles.vtt" />'],
    ['image inputs', '<input type="image" src="https://tracker.example/button.png" />'],
    ['SVG image references', '<svg><image href="https://tracker.example/vector.svg" /></svg>'],
    ['javascript URLs', '<a href=" javascript:alert(1)">Open</a>'],
    ['event handlers', '<button onclick="alert(1)">Open</button>'],
  ];

  const undetected = hostileVariants
    .filter(([, fixture]) => findStaticPageThreats(fixture).length === 0)
    .map(([name]) => name);
  assert.deepEqual(undetected, []);

  assert.deepEqual(
    findStaticPageThreats(
      '{{if .Cookie "flipbase_angemeldet"}}<a href="https://app.flipbase.de">App</a>{{ end }}' +
        '<style>.icon { background: url(data:image/svg+xml,%3Csvg%3E); }</style>',
    ),
    [],
    'Caddy templates, navigation URLs and embedded data resources must remain allowed',
  );
});

test('keeps local landing assets intact', async () => {
  assert.doesNotMatch(html, /<meta\s+name="robots"\s+content="[^"]*noindex/iu);
  assert.match(html, /<link\s+rel="canonical"\s+href="https:\/\/flipbase\.de\/"\s*\/?>/iu);
  const robots = await readFile(path.join(landingDirectory, 'robots.txt'), 'utf8');
  const sitemap = await readFile(path.join(landingDirectory, 'sitemap.xml'), 'utf8');
  assert.match(robots, /Sitemap: https:\/\/flipbase\.de\/sitemap\.xml/u);
  assert.match(sitemap, /<loc>https:\/\/flipbase\.de\/<\/loc>/u);
  assert.ok(
    matches(html, /<img\b[^>]*\bsrc="images\/logo-mark\.png"[^>]*>/giu) >= 2,
    'The header and footer must keep the Flipbase logo',
  );
  const fontStylesheet = extractStartTags(html, 'link').find(
    (link) =>
      attribute(link, 'rel') === 'stylesheet' && attribute(link, 'href') === 'fonts/fonts.css',
  );
  assert.ok(fontStylesheet, 'The landing page must load fonts/fonts.css locally');

  const faqItems = [
    ...html.matchAll(/<details\b[^>]*class="faq-item"[^>]*>[\s\S]*?<\/details>/giu),
  ];
  assert.ok(faqItems.length >= 10, 'The core FAQ accordion must remain available');
  for (const [faqItem] of faqItems) {
    assert.match(faqItem, /<summary\b[^>]*class="faq-summary"[^>]*>/iu);
    assert.match(faqItem, /<div\b[^>]*class="faq-body"[^>]*>/iu);
  }

  assert.deepEqual(findStaticPageThreats(html), [], 'The landing document must stay passive');

  const assetReferences = new Set(htmlResourceReferences(html));
  assert.ok(assetReferences.size > 0, 'Expected landing assets to be referenced');

  for (const reference of assetReferences) {
    await assertLocalAsset(reference, landingDirectory);
  }
});

const legalPaths = ['impressum', 'datenschutz', 'agb', 'widerrufsbelehrung'];

function checkPublicFooter(document) {
  const footer = document.querySelector('footer');
  assert.deepEqual(
    [...footer.querySelectorAll('.footer-documents a')].map((link) => link.getAttribute('href')),
    legalPaths.map((slug) => '/' + slug + '/'),
  );
  for (const [action, label] of [
    ['kuendigen', 'Verträge hier kündigen'],
    ['widerrufen', 'Vertrag widerrufen'],
  ]) {
    const link = footer.querySelector(
      '.footer-contracts a[href="https://app.flipbase.de/' + action + '"]',
    );
    assert.ok(link?.textContent.includes(label));
  }
  assert.equal(footer.querySelectorAll('a,button').length, 6);
  assert.match(footer.textContent, /© 2026 Flipbase/u);
  assert.doesNotMatch(footer.textContent, /Cookie-Einstellungen|Beta aktiv|Deal-Sniper|Roadmap/u);
}

test('groups legal documents and contract actions separately from consent', () => {
  const dom = new JSDOM(html);
  const { document } = dom.window;
  assert.ok(document.querySelector('link[rel="stylesheet"][href="site.css"]'));
  checkPublicFooter(document);
  const banner = document.querySelector('#analytics-consent');
  assert.deepEqual(
    [...banner.querySelectorAll('a')]
      .map((link) => link.getAttribute('href').replace(/\/$/u, ''))
      .sort(),
    ['/datenschutz', '/impressum'],
  );
  dom.window.close();
});

test('legal documents restore the landing theme and keep contract actions accessible without analytics', async () => {
  const script = await readFile(landingScriptPath, 'utf8');
  for (const dir of legalPaths) {
    const page = new JSDOM(await readFile(path.join(landingDirectory, dir, 'index.html'), 'utf8'), {
      runScripts: 'outside-only',
      url: 'https://flipbase.de/' + dir + '/',
    });
    const { document, localStorage } = page.window;
    checkPublicFooter(document);
    assert.ok(document.querySelector('link[rel="stylesheet"][href="/site.css"]'));
    assert.deepEqual(
      [...document.scripts].map((item) => item.getAttribute('src')),
      ['/landing.js'],
    );
    const toggle = document.querySelector('#theme-toggle');
    assert.ok(document.querySelector('label[for="theme-toggle"]'));
    const key = 'flipbase_landing_theme';
    localStorage.setItem(key, 'light');
    page.window.matchMedia = () => ({ matches: false, addEventListener() {} });
    page.window.eval(script);
    assert.equal(toggle.checked, true);
    toggle.click();
    assert.equal(localStorage.getItem(key), 'dark');
    localStorage.setItem(key, 'light');
    page.window.dispatchEvent(new page.window.PageTransitionEvent('pageshow', { persisted: true }));
    assert.equal(toggle.checked, true);
    assert.equal(document.querySelector('meta[name="theme-color"]').content, '#f4f5f7');
    if (dir === 'datenschutz') {
      assert.doesNotMatch(document.querySelector('main').textContent, /Arbeitsbereich|Workspace/iu);
      assert.ok(document.querySelector('main .privacy-actions a[href="/#analyse-einstellungen"]'));
      assert.equal(
        document.querySelector('main .privacy-actions a[href="/impressum/"]')?.textContent,
        'Impressum',
      );
      assert.ok(document.querySelector('main address a[href^="mailto:"]'));
    }
    const content = document.querySelector('main').textContent.replace(/\s+/gu, ' ');
    assert.match(content, /kontakt@flipbase\.de/u);
    if (dir === 'agb') {
      assert.match(content, /Proxy-IP/u);
      assert.match(content, /dauerhaft sperrt/u);
      assert.match(content, /Separat gekaufte Credits/u);
      assert.doesNotMatch(content, /100 KI-Credits/u);
    }
    if (dir === 'widerrufsbelehrung') {
      assert.match(content, /14 Tage ab dem Tag des Vertragsschlusses/u);
      assert.match(content, /Wertersatz/u);
      assert.ok(document.querySelector('a[download][href="./musterformular.txt"]'));
    }
    page.window.close();
  }
  const form = await readFile(
    path.join(landingDirectory, 'widerrufsbelehrung', 'musterformular.txt'),
    'utf8',
  );
  assert.match(form, /kontakt@flipbase\.de/u);
  assert.match(form, /Unterschrift/u);
});

test('does not ask for consent or load Google without a GA4 measurement ID', () => {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://flipbase.de/' });
  const unconfiguredScript = analyticsScript.replace(
    "var measurementId = 'G-8ZMSVBRJPK';",
    "var measurementId = '';",
  );
  assert.notEqual(unconfiguredScript, analyticsScript);
  dom.window.eval(unconfiguredScript);
  assert.equal(dom.window.document.getElementById('analytics-consent').hidden, true);
  assert.equal(dom.window.document.getElementById('google-analytics-script'), null);
  dom.window.close();
});

test('returns focus to the landing heading after the initial consent decision', () => {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://flipbase.de/' });
  const { document } = dom.window;
  dom.window.eval(analyticsScript);

  document.getElementById('analytics-accept').focus();
  document.getElementById('analytics-accept').click();
  assert.equal(document.getElementById('analytics-consent').hidden, true);
  assert.equal(document.activeElement, document.querySelector('main h1'));
  dom.window.close();
});

test('loads Google Analytics only after an explicit choice and supports withdrawal', () => {
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    url: 'https://flipbase.de/?email=test@example.com',
  });
  const { document, localStorage } = dom.window;
  dom.window.eval(analyticsScript);

  const banner = document.getElementById('analytics-consent');
  assert.equal(banner.hidden, false);
  assert.equal(document.getElementById('google-analytics-script'), null);
  assert.equal(dom.window.dataLayer, undefined);

  document.getElementById('analytics-reject').click();
  assert.equal(banner.hidden, true);
  assert.equal(document.getElementById('google-analytics-script'), null);
  assert.equal(JSON.parse(localStorage.getItem('flipbase_analytics_consent')).value, 'rejected');

  dom.window.location.hash = '#analyse-einstellungen';
  dom.window.dispatchEvent(new dom.window.HashChangeEvent('hashchange'));
  assert.equal(banner.hidden, false);
  assert.equal(document.activeElement, banner);
  assert.equal(document.getElementById('analytics-current-rejected').hidden, false);
  assert.equal(document.getElementById('analytics-current-accepted').hidden, true);
  document.getElementById('analytics-accept').click();
  assert.equal(banner.hidden, true);
  assert.equal(
    document.getElementById('google-analytics-script').src,
    'https://www.googletagmanager.com/gtag/js?id=G-8ZMSVBRJPK',
  );
  assert.equal(JSON.parse(localStorage.getItem('flipbase_analytics_consent')).value, 'accepted');
  const commands = Array.from(dom.window.dataLayer, (command) => Array.from(command));
  assert.deepEqual(
    commands.map(([command]) => command),
    ['consent', 'consent', 'js', 'config'],
  );
  assert.equal(commands[0][2].analytics_storage, 'denied');
  assert.equal(commands[1][2].analytics_storage, 'granted');
  assert.equal(commands[3][2].allow_google_signals, false);
  assert.equal(commands[3][2].page_location, 'https://flipbase.de/');
  assert.equal(commands[3][2].page_referrer, '');

  document.cookie = '_ga=test; Path=/';
  dom.window.location.hash = '#analyse-einstellungen';
  dom.window.dispatchEvent(new dom.window.HashChangeEvent('hashchange'));
  assert.equal(document.getElementById('analytics-current-accepted').hidden, false);
  assert.equal(document.getElementById('analytics-current-rejected').hidden, true);
  document.getElementById('analytics-reject').click();
  assert.equal(dom.window['ga-disable-G-8ZMSVBRJPK'], true);
  assert.equal(document.cookie.includes('_ga='), false);
  assert.equal(JSON.parse(localStorage.getItem('flipbase_analytics_consent')).value, 'rejected');
  dom.window.close();
});

test('keeps campaign attribution and the referring domain without sending personal URL details', () => {
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    url: 'https://flipbase.de/?utm_source=newsletter&utm_medium=email&utm_campaign=beta_launch&email=anna@example.test',
    referrer: 'https://www.google.com/search?q=anna@example.test',
  });
  dom.window.eval(analyticsScript);
  dom.window.document.getElementById('analytics-accept').click();

  const commands = Array.from(dom.window.dataLayer, (command) => Array.from(command));
  const config = commands.find(([command]) => command === 'config')[2];
  assert.equal(
    config.page_location,
    'https://flipbase.de/?utm_source=newsletter&utm_medium=email&utm_campaign=beta_launch',
  );
  assert.equal(config.page_referrer, 'https://www.google.com/');
  assert.doesNotMatch(JSON.stringify(commands), /anna|example\.test|search\?q/u);
  dom.window.close();
});

test('drops incomplete or unsafe campaign values and private referring sites', () => {
  for (const [url, referrer] of [
    [
      'https://flipbase.de/?utm_source=newsletter&email=anna@example.test',
      'https://app.flipbase.de/',
    ],
    [
      'https://flipbase.de/?utm_source=anna@example.test&utm_medium=email',
      'http://127.0.0.1:4200/private',
    ],
  ]) {
    const dom = new JSDOM(html, { runScripts: 'outside-only', url, referrer });
    dom.window.eval(analyticsScript);
    dom.window.document.getElementById('analytics-accept').click();
    const config = Array.from(dom.window.dataLayer, (command) => Array.from(command)).find(
      ([command]) => command === 'config',
    )[2];
    assert.equal(config.page_location, 'https://flipbase.de/');
    assert.equal(config.page_referrer, '');
    dom.window.close();
  }
});

test('does not load the production Analytics stream on a local preview', () => {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://127.0.0.1:4173/' });
  dom.window.eval(analyticsScript);
  assert.equal(dom.window.document.getElementById('google-analytics-script'), null);
  assert.equal(dom.window.dataLayer, undefined);
  dom.window.close();
});

test('counts important landing sections and the beta CTA once after consent', () => {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://flipbase.de/' });
  const observed = new Set();
  const unobserved = new Set();
  let notifyIntersection;
  dom.window.IntersectionObserver = class {
    constructor(callback) {
      notifyIntersection = callback;
    }
    observe(element) {
      observed.add(element.id);
    }
    unobserve(element) {
      unobserved.add(element.id);
    }
  };
  dom.window.eval(analyticsScript);
  assert.equal(notifyIntersection, undefined);
  dom.window.document.getElementById('analytics-accept').click();
  assert.deepEqual([...observed], ['features', 'roadmap', 'faq', 'beta-anmeldung']);

  const features = dom.window.document.getElementById('features');
  const betaForm = dom.window.document.getElementById('beta-anmeldung');
  notifyIntersection([{ target: features, isIntersecting: false }]);
  notifyIntersection([
    { target: features, isIntersecting: true },
    { target: betaForm, isIntersecting: true },
  ]);
  assert.deepEqual([...unobserved], ['features', 'beta-anmeldung']);
  dom.window.document.querySelector('.hero-beta-cta').click();

  const events = Array.from(dom.window.dataLayer, (command) => Array.from(command))
    .filter(([command]) => command === 'event')
    .map(([, name]) => name);
  assert.deepEqual(events, ['features_view', 'beta_form_view', 'beta_cta_click']);
  dom.window.close();
});

test('keeps direct cookie choices and legal links available without blocking the page', () => {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://flipbase.de/' });
  const { document } = dom.window;
  dom.window.eval(analyticsScript);

  const banner = document.getElementById('analytics-consent');
  const details = banner.querySelector('details');
  assert.equal(banner.hidden, false);
  assert.equal(document.activeElement, document.body);
  assert.equal(banner.querySelector('[role="tablist"], [aria-modal="true"], input'), null);
  assert.equal(document.querySelector('[inert]'), null);
  assert.equal(dom.window.getComputedStyle(banner).position, 'sticky');
  assert.deepEqual(
    Array.from(banner.querySelectorAll('a'), (link) => link.getAttribute('href')),
    ['/impressum/', '/datenschutz/'],
  );
  assert.equal(details.open, false);
  assert.match(details.textContent, /Google Ireland Limited/u);
  assert.match(details.textContent, /180 Tage/u);
  assert.match(details.textContent, /390 Tage/u);
  for (const expanded of [false, true]) {
    details.open = expanded;
    for (const [id, de, en] of [
      ['analytics-reject', 'Nur notwendige', 'Necessary only'],
      ['analytics-accept', 'Alle erlauben', 'Allow all'],
    ]) {
      const action = document.getElementById(id);
      assert.equal(action.disabled, false);
      assert.equal(action.closest('details, [hidden]'), null);
      assert.equal(action.querySelector('.lang-de').textContent.trim(), de);
      assert.equal(action.querySelector('.lang-en').textContent.trim(), en);
    }
  }
  assert.equal(dom.window.dataLayer, undefined);
  const contractLink = document.querySelector('footer a[href="https://app.flipbase.de/kuendigen"]');
  contractLink.focus();
  assert.equal(document.activeElement, contractLink);
  const tab = new dom.window.KeyboardEvent('keydown', {
    key: 'Tab',
    bubbles: true,
    cancelable: true,
  });
  assert.equal(contractLink.dispatchEvent(tab), true);
  assert.equal(document.activeElement, contractLink);
  assert.equal(dom.window.localStorage.getItem('flipbase_analytics_consent'), null);
  dom.window.close();
});

test('dismisses the cookie choice with Escape or close without granting analytics', () => {
  for (const escape of [true, false]) {
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://flipbase.de/' });
    const { document } = dom.window;
    dom.window.eval(analyticsScript);
    const close = document.getElementById('analytics-close');
    close.focus();
    if (escape) {
      close.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    } else close.click();
    assert.equal(document.getElementById('analytics-consent').hidden, true);
    assert.equal(
      JSON.parse(dom.window.localStorage.getItem('flipbase_analytics_consent')).value,
      'rejected',
    );
    assert.equal(dom.window.dataLayer, undefined);
    dom.window.close();
  }
});

test('counts app links only with analytics consent and without URL parameters', () => {
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    url: 'https://flipbase.de/?email=anna@example.test',
  });
  const { document } = dom.window;
  dom.window.eval(analyticsScript);

  const appLinks = [...document.querySelectorAll('a[href="https://app.flipbase.de"]')];
  assert.equal(appLinks.length, 1);
  for (const link of appLinks) {
    link.addEventListener('click', (event) => event.preventDefault());
    link.click();
  }
  assert.equal(dom.window.dataLayer, undefined);

  document.getElementById('analytics-accept').click();
  for (const link of appLinks) link.click();
  const events = Array.from(dom.window.dataLayer, (command) => Array.from(command)).filter(
    ([command]) => command === 'event',
  );
  assert.equal(events.length, 1);
  for (const event of events) {
    assert.equal(event[1], 'app_link_click');
    assert.deepEqual(Object.fromEntries(Object.entries(event[2])), {
      send_to: 'G-8ZMSVBRJPK',
      page_location: 'https://flipbase.de/',
      page_referrer: '',
      page_title: document.title,
    });
  }

  document.getElementById('analytics-reject').click();
  for (const link of appLinks) link.click();
  assert.equal(dom.window.dataLayer.length, 4 + appLinks.length);
  dom.window.close();
});

test('sends one anonymous lead event only for a new beta application with consent', async () => {
  const success = await submitBetaApplication({ receiptEmailSent: true }, 200, 'accepted');
  const events = Array.from(success.dom.window.dataLayer, (command) => Array.from(command)).filter(
    ([command]) => command === 'event',
  );
  assert.equal(events.length, 1);
  assert.equal(events[0][1], 'generate_lead');
  assert.deepEqual(Object.fromEntries(Object.entries(events[0][2])), {
    send_to: 'G-8ZMSVBRJPK',
    page_location: 'https://flipbase.de/',
    page_referrer: '',
    page_title: success.dom.window.document.title,
  });
  assert.doesNotMatch(JSON.stringify(events), /anna|example\.test/u);
  success.dom.window.close();

  for (const choice of ['rejected', 'unset']) {
    const withoutConsent = await submitBetaApplication({ receiptEmailSent: true }, 200, choice);
    assert.equal(withoutConsent.dom.window.dataLayer, undefined);
    withoutConsent.dom.window.close();
  }

  for (const [body, status] of [
    [{ error: 'application_existing' }, 409],
    [{ error: 'server_error' }, 500],
  ]) {
    const failed = await submitBetaApplication(body, status, 'accepted');
    assert.equal(failed.dom.window.dataLayer.length, 4);
    failed.dom.window.close();
  }
});

test('opens cookie settings directly without tracking the visit and rejects outdated consent', () => {
  const key = 'flipbase_analytics_consent';
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    url: 'https://flipbase.de/#analyse-einstellungen',
  });
  const { document, localStorage } = dom.window;
  localStorage.setItem(key, savedChoice('accepted'));
  dom.window.eval(analyticsScript);
  assert.equal(document.getElementById('google-analytics-script'), null);
  const banner = document.getElementById('analytics-consent');
  assert.equal(banner.hidden, false);
  assert.equal(document.activeElement, banner);
  assert.equal(document.getElementById('analytics-current-accepted').hidden, false);
  assert.equal(document.getElementById('analytics-current-rejected').hidden, true);
  document.getElementById('analytics-reject').click();
  const choice = JSON.parse(localStorage.getItem(key));
  assert.equal(choice.value, 'rejected');
  assert.equal(choice.version, '2026-12-12');
  assert.equal(choice.expires - choice.chosenAt, 180 * 24 * 60 * 60 * 1000);
  assert.equal(document.getElementById('google-analytics-script'), null);
  assert.equal(dom.window.location.hash, '');
  dom.window.close();

  const old = new JSDOM(html, { runScripts: 'outside-only', url: 'https://flipbase.de/' });
  old.window.localStorage.setItem(
    key,
    JSON.stringify({ value: 'accepted', expires: Date.now() + 1000 }),
  );
  old.window.eval(analyticsScript);
  assert.equal(old.window.document.getElementById('google-analytics-script'), null);
  assert.equal(old.window.document.getElementById('analytics-consent').hidden, false);
  old.window.close();
});

test('rechecks consent before tracking after returning from the back-forward cache', () => {
  const key = 'flipbase_analytics_consent';
  for (const [choice, expectedBanner] of [
    [savedChoice('rejected'), false],
    [savedChoice('accepted', Date.now() - 181 * 24 * 60 * 60 * 1000), true],
  ]) {
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://flipbase.de/' });
    const { document, localStorage, PageTransitionEvent } = dom.window;
    localStorage.setItem(key, savedChoice('accepted'));
    dom.window.eval(analyticsScript);
    document.cookie = '_ga=test; Path=/';
    const before = dom.window.dataLayer.length;
    localStorage.setItem(key, choice);
    dom.window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    document.dispatchEvent(new dom.window.Event('flipbase:beta-application-created'));
    assert.equal(dom.window.dataLayer.length, before);
    assert.equal(dom.window['ga-disable-G-8ZMSVBRJPK'], true);
    assert.equal(document.cookie.includes('_ga='), false);
    assert.equal(document.getElementById('analytics-consent').hidden, !expectedBanner);
    dom.window.close();
  }
});

test('restores cookie settings with the latest choice and no tracking from the back-forward cache', () => {
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    url: 'https://flipbase.de/#analyse-einstellungen',
  });
  const { document, localStorage, PageTransitionEvent } = dom.window;
  const key = 'flipbase_analytics_consent';
  localStorage.setItem(key, savedChoice('accepted'));
  dom.window.eval(analyticsScript);
  const banner = document.getElementById('analytics-consent');
  for (const choice of ['rejected', 'accepted']) {
    localStorage.setItem(key, savedChoice(choice));
    banner.querySelector('a').focus();
    dom.window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    assert.equal(document.activeElement, banner);
    assert.equal(banner.hidden, false);
    assert.equal(
      document.getElementById('analytics-current-accepted').hidden,
      choice !== 'accepted',
    );
    assert.equal(
      document.getElementById('analytics-current-rejected').hidden,
      choice !== 'rejected',
    );
    assert.equal(document.getElementById('google-analytics-script'), null);
    assert.equal(dom.window.dataLayer, undefined);
  }
  dom.window.close();
});

test('restores a newly saved decision without duplicating analytics setup', () => {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://flipbase.de/' });
  const { document, localStorage, PageTransitionEvent } = dom.window;
  dom.window.eval(analyticsScript);
  const banner = document.getElementById('analytics-consent');
  localStorage.setItem('flipbase_analytics_consent', savedChoice('accepted'));
  dom.window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
  assert.equal(banner.hidden, false);
  assert.equal(dom.window.dataLayer, undefined);
  dom.window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  assert.equal(banner.hidden, true);
  assert.equal(dom.window.dataLayer.length, 4);
  dom.window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  assert.equal(dom.window.dataLayer.length, 4);
  dom.window.close();
});

test('restores a valid analytics choice and expires it after 180 days', () => {
  for (const [choice, expectedTag] of [
    ['accepted', true],
    ['rejected', false],
  ]) {
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://flipbase.de/' });
    dom.window.localStorage.setItem('flipbase_analytics_consent', savedChoice(choice));
    dom.window.eval(analyticsScript);
    assert.equal(
      Boolean(dom.window.document.getElementById('google-analytics-script')),
      expectedTag,
    );
    assert.equal(dom.window.document.getElementById('analytics-consent').hidden, true);
    dom.window.close();
  }

  const expired = new JSDOM(html, { runScripts: 'outside-only', url: 'https://flipbase.de/' });
  expired.window.localStorage.setItem(
    'flipbase_analytics_consent',
    savedChoice('accepted', Date.now() - 181 * 24 * 60 * 60 * 1000),
  );
  expired.window.eval(analyticsScript);
  assert.equal(expired.window.document.getElementById('google-analytics-script'), null);
  assert.equal(expired.window.document.getElementById('analytics-consent').hidden, false);
  assert.equal(expired.window.localStorage.getItem('flipbase_analytics_consent'), null);
  expired.window.close();
});

test('uses a valid heading hierarchy and the compact mobile header contract', () => {
  assert.doesNotMatch(html, /<h4\b/iu);

  assertDeclaration(css, '.site-header-inner', 'display', 'grid');
  assertDeclaration(css, '.kopf-aktionen', 'min-width', '0');

  const mobileCss = extractBalancedBlock(css, '@media (max-width: 920px)');
  assertDeclaration(mobileCss, '.kopf-nav', 'position', 'absolute');
  assertDeclaration(mobileCss, '.nav-menu-button', 'display', 'inline-flex');
  assertDeclaration(mobileCss, '.schalter-gruppe--desktop', 'display', 'none');
  assertDeclaration(mobileCss, '.schalter-gruppe--mobile', 'display', 'flex');
});

test('shows keyboard focus on both visible toggle labels', () => {
  const focusRule = css.match(
    /#theme-toggle:focus-visible\s*~\s*\.site-header-inner\s+label\[for=['"]theme-toggle['"]\]\s*,\s*#lang-toggle:focus-visible\s*~\s*\.site-header-inner\s+label\[for=['"]lang-toggle['"]\]\s*\{([^{}]*)\}/iu,
  );
  assert.ok(focusRule, 'Expected one visible focus rule for both toggle labels');
  assert.match(focusRule[1], /outline\s*:\s*2px\s+solid\s+var\(--brand\)\s*;/iu);
  assert.match(focusRule[1], /outline-offset\s*:\s*3px\s*;/iu);
});

test('keeps muted text readable in every CSS-controlled theme', () => {
  for (const [theme, tokens] of themeTokenSets) {
    const muted = parseHexColor(tokens['ink-muted'], `${theme} --ink-muted`);
    const dim = parseHexColor(tokens['ink-dim'], `${theme} --ink-dim`);
    for (const backgroundName of ['canvas', 'surface', 'surface-alt']) {
      const background = parseHexColor(tokens[backgroundName], `${theme} --${backgroundName}`);
      assert.ok(
        contrastRatio(muted, background) >= 4.5,
        `${theme} muted text must reach 4.5:1 on --${backgroundName}`,
      );
      assert.ok(
        contrastRatio(dim, background) >= 4.5,
        `${theme} dim text must reach 4.5:1 on --${backgroundName}`,
      );
    }
  }
});

test('uses the Flipbase logo yellow with readable text in every CSS-controlled theme', () => {
  for (const [theme, tokens] of themeTokenSets) {
    assert.equal(tokens.brand, '#fcc601', `${theme} must use the logo yellow`);
    const brand = parseHexColor(tokens.brand, `${theme} --brand`);
    const brandHover = parseHexColor(tokens['brand-hover'], `${theme} --brand-hover`);
    const brandText = parseHexColor(tokens['brand-text'], `${theme} --brand-text`);
    const onBrand = parseHexColor(tokens['on-brand'], `${theme} --on-brand`);
    const brandBackground = parseRgbaColor(tokens['brand-bg'], `${theme} --brand-bg`);

    assert.ok(contrastRatio(onBrand, brand) >= 4.5, `${theme} brand button must reach 4.5:1`);
    assert.ok(
      contrastRatio(onBrand, brandHover) >= 4.5,
      `${theme} hovered brand button must reach 4.5:1`,
    );

    for (const backgroundName of ['canvas', 'surface', 'surface-alt']) {
      const background = parseHexColor(tokens[backgroundName], `${theme} --${backgroundName}`);
      const tintedBackground = composite(brandBackground.color, background, brandBackground.alpha);
      assert.ok(
        contrastRatio(brandText, tintedBackground) >= 4.5,
        `${theme} brand text must reach 4.5:1 on tinted --${backgroundName}`,
      );
    }
  }
});

test('describes the beta application review flow without open-registration or fixed-version wording', () => {
  assert.equal(matches(normalizedHtml, />Kostenlos für die Beta anmelden →</gu), 1);
  assert.equal(matches(normalizedHtml, />Apply for the beta for free →</gu), 1);
  assert.equal(matches(normalizedHtml, />Für die Beta bewerben →</gu), 1);
  assert.equal(matches(normalizedHtml, />Apply for the beta →</gu), 1);
  assert.match(
    normalizedHtml,
    /Schick uns deine Bewerbung\. Wir sehen uns jede Bewerbung an und wer dabei ist, bekommt eine Einladung per E-Mail\./u,
  );
  assert.match(
    normalizedHtml,
    /Send us your application\. We look at every application, and if you're in, you'll get an invitation by email\./u,
  );
  assert.match(
    normalizedHtml,
    /Du kannst dich direkt über das Formular auf dieser Seite bewerben; wer angenommen wird, bekommt eine Einladung per E-Mail\./u,
  );
  assert.match(
    normalizedHtml,
    /You can apply directly using the form on this page; if you're accepted, you'll get an invitation by email\./u,
  );
  assert.match(
    normalizedHtml,
    /Die Verfügbarkeit und der Funktionsumfang können sich während der Beta ändern\./u,
  );
  assert.match(normalizedHtml, /Availability and feature scope may change during the beta\./u);

  for (const phrase of [
    'Beta-Registrierung öffnen',
    'Open beta registration',
    'Trage deine E-Mail ein und fahre mit der Registrierung',
    'continue registration in the Flipbase app',
    'Registrierung direkt öffnen',
    'open registration directly',
    'Beta-Zugang anfragen',
    'Request Beta access',
    'Beta-Phase 0.1',
    'Beta Phase 0.1',
    'Beta 0.1',
    'Version 0.1',
    'regelmäßigen Wellen',
    'rolling batches',
    'invited users',
    '48 Stunden',
    '48 hours',
    'innerhalb von',
    'within 24 hours',
  ]) {
    assert.doesNotMatch(normalizedHtml, new RegExp(escapeRegExp(phrase), 'iu'));
  }
});

test('explains the reselling workflow and the real marketplace scope', () => {
  const document = new JSDOM(html).window.document;
  const workflowSteps = [...document.querySelectorAll('.workflow-steps li')];
  assert.deepEqual(
    workflowSteps.map((step) => step.querySelector('b.lang-de, b:not([class])')?.textContent),
    ['Einkäufe & Belege', 'Verkauf & Finanzen', 'Vinted Bot', 'Bilder & Inserate'],
  );
  assert.equal(
    workflowSteps[0]?.querySelector('small.lang-de')?.textContent,
    'Einkäufe erfassen, Belege zuordnen',
  );
  assert.equal(
    workflowSteps[3]?.querySelector('small.lang-en')?.textContent,
    'Create and relist listings',
  );

  const groups = [...document.querySelectorAll('#features .feature-group')];
  assert.deepEqual(
    groups.map((group) => group.dataset.featureGroup),
    ['business', 'marketplaces', 'tools'],
  );
  assert.equal(document.querySelector('.feature-grid'), null);
  assert.deepEqual(
    groups.map((group) =>
      [...group.querySelectorAll('.feature-topics li')].map((topic) => topic.id),
    ),
    [
      ['tracking', 'sales', 'expenses', 'accounting'],
      ['listings', 'multi-account'],
      ['vinted-bot', 'image-optimization'],
    ],
  );
  assert.match(groups[0].textContent, /Steuerdaten/u);
  assert.match(groups[1].textContent, /Vinted-Relisting/u);
  assert.match(groups[1].textContent, /Vinted · eBay · Kleinanzeigen/u);
  assert.match(
    groups[2].textContent.replace(/\s+/gu, ' '),
    /Deine Originalbilder bleiben erhalten/u,
  );
  assert.ok(groups.every((group) => group.querySelectorAll('.feature-preview').length === 1));
  assert.equal(document.querySelectorAll('#features .feature-badge').length, 0);

  const descriptionTag = extractStartTags(html, 'meta').find(
    (tag) => attribute(tag, 'name') === 'description',
  );
  assert.ok(descriptionTag, 'Expected a meta description');
  assert.match(
    attribute(descriptionTag, 'content'),
    /Einkäufe erfassen, Belege zuordnen, Verkäufe nachvollziehen/u,
  );
  assert.match(attribute(descriptionTag, 'content'), /Belege zuordnen/u);
  assert.match(normalizedHtml, /für dein Reselling/u);
  assert.match(normalizedHtml, /Vinted Bot mit Filtern/u);
  assert.match(normalizedHtml, /Lade Kaufbelege und Rechnungen hoch/u);
  assert.match(normalizedHtml, /Inserate, Nachrichten und Verkäufe bleiben klar zugeordnet/u);
  assert.match(normalizedHtml, /Ob Vintage Reselling oder andere Produkte/u);
  assert.doesNotMatch(document.title, /Vintage/iu);
  assert.doesNotMatch(document.querySelector('h1')?.textContent ?? '', /Vintage/iu);
  assert.doesNotMatch(normalizedHtml, /Vintage-Einkäufe/iu);

  for (const outdatedPhrase of [
    'Mystery-Paket',
    'Mystery-Box',
    'Konvoluten',
    'Flohmarkttüten',
    'Vinted Deal-Sniper (geplant)',
    'Multi-Channel Listing Studio für Vinted, eBay und Kleinanzeigen',
  ]) {
    assert.doesNotMatch(normalizedHtml, new RegExp(escapeRegExp(outdatedPhrase), 'iu'));
  }
  assert.doesNotMatch(normalizedHtml, /automatische Veröffentlichung|automatic publishing/iu);
});

test('limits privacy, infrastructure and accounting copy to technically bounded claims', () => {
  // Ein Konto je Nutzer: keine Arbeitsbereiche und kein Ersatztext über Datentrennung.
  assert.doesNotMatch(normalizedHtml, /Arbeitsbereich|Workspace|Datentrennung/iu);

  for (const phrase of [
    'Welche Einstellung im Einzelfall passt, muss fachlich geprüft werden.',
    'The appropriate setting for each case must be reviewed by a qualified adviser.',
    'Ob § 25a anwendbar ist und welche Rechnungsangaben erforderlich sind, muss im Einzelfall geprüft werden.',
    'Whether § 25a applies and which invoice details are required must be reviewed for each case.',
    'Die Daten können zur Prüfung und weiteren Verarbeitung an die Steuerberatung übergeben werden.',
    'The data can be passed to a tax adviser for review and further processing.',
  ]) {
    assert.match(normalizedHtml, new RegExp(escapeRegExp(phrase), 'u'));
  }

  for (const phrase of [
    'DSGVO-konform',
    'GDPR Compliant',
    'ohne US-Datentransfer',
    'without US cloud routing',
    'Hetzner',
    'Nürnberg',
    'Nuremberg',
    'Falkenstein',
    'automatisierte Backups',
    'automated backups',
    'cryptographically isolated',
    'strictly isolated',
    'ausschließlich du',
    'ausschließlich die Daten seines eigenen Workspaces',
    'strict database isolation',
    'sovereign German server hosting',
    'Serverstandort Deutschland',
    'Hosted in Germany',
    'compliant audit logs',
    'Compliant 19/119 margin calculation',
    'Betriebsprüfungssichere',
    'Audit-proof',
    'Ja, uneingeschränkt',
    'Yes, completely',
    'passt sich die Plattform nahtlos an',
    'the platform adapts seamlessly',
    'als gesetzlich vorgeschrieben',
    'as legally mandated',
    'Gesetzliches Wareneingangs- und Ausgangsbuch',
    'ready-to-import DATEV files',
    'import everything without tedious manual entry',
    'Tax Ready',
    'Centgenaue Abrechnung',
    'Penny-accurate calculation',
    'geht lückenlos auf',
    'splits perfectly',
    'centgenaue Differenzbesteuerung',
    'penny-accurate margin taxation',
    'export-ready DATEV tax files',
  ]) {
    assert.doesNotMatch(normalizedHtml, new RegExp(escapeRegExp(phrase), 'iu'));
  }
});

test('pricing shows the four current packages and separates expiring subscription credits from purchases', () => {
  const dom = new JSDOM(html);
  const pricing = dom.window.document.getElementById('pricing');
  assert.match(pricing.querySelector('#pricing-title').textContent, /Dein Reselling. Dein Paket./u);
  const cards = [...pricing.querySelectorAll('[data-pricing-plan]')];
  assert.deepEqual(
    cards.map((card) => card.dataset.pricingPlan),
    ['beta', 'standard', 'pro', 'ultra'],
  );
  assert.deepEqual(
    cards.map((card) => card.querySelector('.pricing-amount').textContent),
    ['9,99 €', '19,99 €', '35,99 €', '59,99 €'],
  );
  for (const [index, count] of [1, 1, 3, 6].entries()) {
    const text = cards[index].textContent;
    assert.ok(
      text.includes(
        count === 1 ? '1 Vinted-Cloud-Konto inklusive' : `${count} Vinted-Cloud-Konten inklusive`,
      ),
    );
    assert.ok(
      text.includes(
        count === 1 ? '1 Vinted cloud account included' : `${count} Vinted cloud accounts included`,
      ),
    );
    assert.doesNotMatch(text, /proxy|\bIPs?\b/iu);
  }
  assert.match(cards[0].textContent, /250 KI-Credits/u);
  assert.match(cards[1].textContent, /500 KI-Credits/u);
  assert.match(cards[2].textContent, /1\.500 KI-Credits/u);
  assert.match(cards[3].textContent, /3\.000 KI-Credits/u);
  assert.equal(pricing.querySelectorAll('s').length, 0, 'Prices must not suggest a discount');
  for (const card of cards) {
    assert.match(card.textContent, /Monatlich kündbar/u);
    assert.equal(
      card.querySelector('.pricing-cta').getAttribute('href'),
      'https://app.flipbase.de/plans',
    );
  }
  assert.match(pricing.textContent, /Abo-Credits verfallen am Ende des Abrechnungszeitraums/u);
  assert.match(pricing.textContent, /Separat\s+gekaufte Credits verfallen nicht/u);
  assert.match(pricing.textContent, /Die Beta mit lokaler Verbindung ist kostenlos/u);
  assert.match(pricing.textContent, /dauerhaften\s+Kontosperre/u);
  assert.match(pricing.textContent, /Ende des laufenden\s+Abrechnungsmonats/u);
  assert.ok(pricing.querySelector('a[href="/widerrufsbelehrung/"]'));
  dom.window.close();
});

test('presents core features without development status or explanatory preview captions', () => {
  const dom = new JSDOM(html);
  const currentFeatures = dom.window.document.querySelector('main').cloneNode(true);
  currentFeatures.querySelector('#shop-outlook').remove();
  const text = currentFeatures.textContent.replace(/\s+/gu, ' ');
  assert.doesNotMatch(
    text,
    /geplant|später|Zukunft|\bin Arbeit\b|vorläufig|Ausbaustufe|not available|planned|future|later release|listing draft|Nachbau|ohne verteilte Tabellen/iu,
  );
  assert.equal(dom.window.document.querySelector('.workflow-note'), null);
  assert.equal(dom.window.document.querySelector('.replica-figure figcaption'), null);
  dom.window.close();
});

test('prioritizes receipt capture and reserves stock management for the planned shop outlook', () => {
  const dom = new JSDOM(html);
  const { document } = dom.window;
  const outlook = document.querySelector('#shop-outlook');
  assert.ok(outlook);
  assert.equal(outlook.querySelector('.shop-outlook-status .lang-de').textContent, 'Geplant');
  assert.equal(outlook.querySelector('.shop-outlook-status .lang-en').textContent, 'Planned');
  assert.match(outlook.textContent, /Online-Shop-Anbindung/u);
  assert.match(outlook.textContent, /Einzelbestand und Bestandsabgleich/u);
  assert.equal(
    outlook.querySelector('a, button'),
    null,
    'The outlook must not look like an available plan or purchase',
  );
  const current = document.querySelector('main').cloneNode(true);
  current.querySelector('#shop-outlook').remove();
  assert.doesNotMatch(current.textContent, /Bestand|\binventory\b|\bstock\b/iu);
  assert.equal(
    document.querySelector('#step-inventory, #panel-inventory, .replica-stock-total'),
    null,
  );
  const tab = document.getElementById('step-receipts');
  assert.equal(tab.getAttribute('aria-controls'), 'panel-receipts');
  assert.match(tab.textContent, /Beleg zuordnen/u);
  const panel = document.getElementById('panel-receipts');
  assert.equal(panel.getAttribute('aria-labelledby'), 'step-receipts');
  assert.match(panel.textContent, /Kaufbeleg.pdf/u);
  assert.match(panel.textContent, /Beleg beim Einkauf hinterlegt/u);
  const preview = document.querySelector(
    '[data-feature-group="business"] .receipt-capture-preview',
  );
  assert.equal(preview.getAttribute('role'), 'img');
  assert.match(preview.textContent, /Belegerfassung/u);
  assert.match(preview.textContent, /Einkauf zugeordnet/u);
  assert.doesNotMatch(preview.textContent, /OCR|automatisch erkannt|rechtssicher|GoBD/iu);
  assert.match(document.querySelector('#faq').textContent, /Wie erfasse ich meine Belege/u);
  dom.window.close();
});

test('uses a parseable shared flat button role for sign in and beta actions', () => {
  const dom = new JSDOM(html);
  assert.ok(dom.window.document.styleSheets.length > 0);
  for (const selector of ['.kopf-cta', '.hero-beta-cta', '.pricing-cta', '.hero-beta-btn']) {
    const style = dom.window.getComputedStyle(dom.window.document.querySelector(selector));
    assert.equal(style.borderRadius, '6px', selector);
    assert.equal(style.boxShadow, 'none', selector);
    assert.equal(style.backgroundImage, 'none', selector);
    assert.ok(!style.transform || style.transform === 'none', selector);
  }
  dom.window.close();
});

test('does not show the spreadsheet comparison block', () => {
  const dom = new JSDOM(html);
  const comparisonGrid = dom.window.document.querySelector('.vergleich-grid');

  assert.equal(comparisonGrid, null);
  assert.doesNotMatch(normalizedHtml, /Ein klarer Ablauf statt vieler Tabellen\./u);
  assert.doesNotMatch(normalizedHtml, /One clear workflow instead of scattered sheets\./u);
});

test('uses one beta card without a nested form card', () => {
  const dom = new JSDOM(html);
  const section = dom.window.document.getElementById('beta-anmeldung');
  assert.ok(section);

  const layout = section.querySelector('.beta-application-layout');
  assert.ok(layout, 'beta application must use the two-column layout');
  assert.ok(layout.querySelector('.beta-application-copy'));
  assert.equal(layout.querySelector('.beta-application-form-panel'), null);

  const form = layout.querySelector('#zweit-bewerbung-form');
  assert.ok(form);
  assert.equal(form.parentElement, layout);
  assert.equal(form.getAttribute('style'), null);

  const nameGrid = form.querySelector('.beta-name-grid');
  assert.ok(nameGrid, 'first and last name must share one desktop row');
  assert.equal(nameGrid.querySelectorAll('.hero-beta-feld').length, 2);

  const emailField = form.querySelector('.hero-beta-feld--email');
  assert.ok(emailField, 'email must stay on its own full-width row');

  const submit = form.querySelector('button[type="submit"]');
  assert.ok(submit?.classList.contains('hero-beta-btn'));

  assertDeclaration(css, '.beta-application-layout', 'display', 'grid');
  assertDeclaration(css, '.beta-name-grid', 'display', 'grid');
  assertDeclaration(css, '.hero-beta-btn', 'width', '100%');
  assertDeclaration(css, '.banner-cta', 'text-align', 'left');
  assert.doesNotMatch(css, /\.beta-application-form-panel\s*\{/u);
});

const showcaseCss = await readFile(path.join(landingDirectory, 'landing-showcase.css'), 'utf8');

function listText(root, selector) {
  return [...root.querySelectorAll(selector)].map((element) =>
    element.textContent.replace(/\s+/gu, ' ').trim(),
  );
}

function readEuro(text) {
  return Number(text.replace(/[^\d,]/gu, '').replace(',', '.'));
}

// Seite mit steuerbaren Zeitgebern, Sichtbarkeit und Medienabfragen für die Beispielbilder.
function createShowcasePage({ reduced = false, mobile = false } = {}) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://flipbase.de/' });
  const { window } = dom;
  const timers = new Map();
  const networkCalls = [];
  window.fetch = async (...args) => {
    networkCalls.push(args);
    throw new Error('Demo must stay local');
  };
  let nextTimer = 0;
  let isHidden = false;
  Object.defineProperty(window.document, 'hidden', { get: () => isHidden });
  window.matchMedia = (query) => {
    const result = new window.EventTarget();
    result.matches = query.includes('reduced-motion')
      ? reduced
      : query.includes('color-scheme')
        ? false
        : mobile;
    return result;
  };
  window.setInterval = (callback, delay) => {
    const timerId = ++nextTimer;
    timers.set(timerId, { callback, delay });
    return timerId;
  };
  window.clearInterval = (timerId) => timers.delete(timerId);
  window.IntersectionObserver = class {
    constructor(callback) {
      void callback;
    }
    observe() {}
  };
  window.eval(landingScript);
  return {
    dom,
    window,
    document: window.document,
    timers,
    networkCalls,
    setHidden(hidden) {
      isHidden = hidden;
      window.document.dispatchEvent(new window.Event('visibilitychange'));
    },
    tick(delay) {
      [...timers.values()]
        .filter((timer) => timer.delay === delay)
        .forEach((timer) => timer.callback());
    },
  };
}

test('hero preview uses captured original views with thirteen accessible navigation targets', () => {
  const dom = new JSDOM(html);
  const { document } = dom.window;
  const replica = document.getElementById('dashboard-replica');
  assert.equal(replica.getAttribute('role'), 'region');
  assert.deepEqual(listText(replica, '[data-nav-group] .lang-de'), [
    'Warenwirtschaft',
    'Marktplätze',
    'Finanzen',
    'Tools',
  ]);
  assert.equal(replica.querySelectorAll('[data-demo-page]').length, 13);
  assert.equal(replica.querySelectorAll('.demo-panel').length, 13);
  assert.deepEqual(listText(replica, '[data-nav-active] .lang-de'), ['Übersicht']);
  assert.equal(replica.querySelector('.replica-kpis, .demo-metrics, .demo-photo-comparison'), null);
  assert.equal(replica.closest('figure').querySelector('figcaption'), null);
  assert.equal(demoManifest.capture, 'actual-angular-pages');
  assert.equal(demoManifest.syntheticData, true);
  assert.equal(demoManifest.pages.overview.figures.metrics.length, 4);
  assert.equal(demoManifest.pages.overview.figures.recentSales, 5);
  dom.window.close();
});

test('captured dashboard metrics and chart agree using the real application calculations', () => {
  const { metrics, chart } = demoManifest.pages.overview.figures;
  const revenue = readEuro(metrics[0]);
  const profit = readEuro(metrics[1]);
  const sum = (column) =>
    Math.round(chart.reduce((total, row) => total + readEuro(row[column]), 0) * 100);
  assert.equal(sum(0), Math.round(revenue * 100));
  assert.equal(sum(2), Math.round(profit * 100));
  assert.ok(sum(1) > 0);
  assert.equal(
    Number.parseFloat(metrics[2].replace(',', '.')),
    Math.round((profit / revenue) * 10000) / 100,
  );
  assert.equal(Number(metrics[3]), demoManifest.pages.overview.figures.recentSales);
});

test('uses plain section headings and names every example image in both languages', () => {
  assert.doesNotMatch(html, /sektion-kicker/u);
  for (const stylesheet of [css, showcaseCss]) {
    assert.doesNotMatch(stylesheet, /text-transform:\s*uppercase/u);
  }
  assert.doesNotMatch(showcaseCss, /@keyframes|animation\s*:/u);
  const document = new JSDOM(html).window.document;
  const demos = [...document.querySelectorAll('#features [role="img"]')];
  assert.equal(demos.length, 3);
  for (const demo of demos) {
    const name = document.getElementById(demo.getAttribute('aria-labelledby'));
    assert.ok(name?.querySelector('.lang-de'), 'Every example image needs a German name');
    assert.ok(
      name?.querySelector('.lang-en[lang="en"]'),
      'Every example image needs an English name',
    );
  }
});

test('keeps preview text and workflow stable without any automatic timers', () => {
  for (const reduced of [false, true]) {
    const page = createShowcasePage({ reduced });
    const text = page.document.querySelector('main').textContent;
    assert.equal(page.timers.size, 0);
    assert.equal(page.document.getElementById('motion-toggle'), null);
    assert.equal(page.document.getElementById('workflow-replay'), null);
    page.tick(1800);
    page.tick(2000);
    page.tick(6500);
    page.setHidden(true);
    page.setHidden(false);
    assert.equal(page.timers.size, 0);
    assert.equal(page.document.getElementById('panel-purchase').hidden, false);
    assert.equal(page.document.querySelector('main').textContent, text);
    assert.equal(page.document.getElementById('profit-scene').dataset.phase, '3');
    page.dom.window.close();
  }
});

test('workflow steps change only on selection and follow the keyboard', () => {
  const page = createShowcasePage();
  page.tick(6500);
  assert.equal(page.document.getElementById('panel-purchase').hidden, false);
  const saleButton = page.document.getElementById('step-sale');
  saleButton.click();
  assert.equal(page.document.querySelectorAll('.workflow-panel:not([hidden])').length, 1);
  assert.equal(page.document.getElementById('panel-sale').hidden, false);
  assert.equal(saleButton.getAttribute('aria-selected'), 'true');
  assert.equal(page.timers.size, 0);
  page.tick(6500);
  assert.equal(page.document.getElementById('panel-sale').hidden, false);
  assert.equal(page.timers.size, 0);
  page.dom.window.close();

  for (const mobile of [false, true]) {
    const keyboardPage = createShowcasePage({ mobile });
    const firstButton = keyboardPage.document.getElementById('step-purchase');
    firstButton.focus();
    firstButton.dispatchEvent(
      new keyboardPage.window.KeyboardEvent('keydown', {
        key: mobile ? 'ArrowRight' : 'ArrowDown',
        bubbles: true,
      }),
    );
    assert.equal(keyboardPage.document.activeElement.id, 'step-receipts');
    assert.equal(keyboardPage.document.getElementById('panel-receipts').hidden, false);
    keyboardPage.dom.window.close();
  }
});

test('keeps the examples readable without JavaScript and lets visitors pick a crop', () => {
  const dom = new JSDOM(html);
  const { document } = dom.window;
  assert.equal(document.querySelectorAll('.workflow-panel:not([hidden])').length, 3);
  assert.equal(document.getElementById('profit-scene').dataset.phase, '3');
  assert.equal(document.querySelector('.crop-controls').hidden, true);
  assert.equal(document.getElementById('motion-toggle'), null);
  dom.window.close();

  const page = createShowcasePage();
  const square = page.document.querySelector('[data-crop="square"]');
  square.click();
  assert.equal(square.getAttribute('aria-pressed'), 'true');
  assert.equal(page.document.getElementById('crop-photo').dataset.ratio, 'square');
  assert.equal(page.document.getElementById('crop-dimensions').textContent, '1 : 1');
  page.dom.window.close();
});

test('both product demos navigate all thirteen pages independently with unique accessible targets', () => {
  const page = createShowcasePage();
  const roots = [...page.document.querySelectorAll('[data-product-demo]')];
  assert.equal(roots.length, 2);
  assert.equal(page.document.getElementById('demo').hidden, false);
  assert.equal(page.document.querySelector('[data-demo-link]').hidden, false);
  const ids = [...page.document.querySelectorAll('[id]')].map((element) => element.id);
  assert.equal(ids.length, new Set(ids).size);
  for (const root of roots) {
    const tabs = [...root.querySelectorAll('[data-demo-page]')];
    assert.equal(tabs.length, 13);
    for (const tab of tabs) {
      assert.equal(tab.disabled, false);
      tab.click();
      const panel = page.document.getElementById(tab.getAttribute('aria-controls'));
      assert.equal(panel.hidden, false);
      assert.equal(panel.getAttribute('aria-labelledby'), tab.id);
      assert.equal(root.querySelectorAll('.demo-panel:not([hidden])').length, 1);
      assert.equal(root.querySelectorAll('[data-demo-page][aria-selected="true"]').length, 1);
    }
  }
  roots[0].querySelector('[data-demo-page="expenses"]').click();
  assert.equal(
    roots[1].querySelector('[data-demo-page="photos"]').getAttribute('aria-selected'),
    'true',
  );
  assert.equal(page.networkCalls.length, 0);
  assert.equal(page.timers.size, 0);
  page.dom.window.close();
});

test('product demo navigation supports arrows, Home and End on mouse and touch layouts', () => {
  for (const mobile of [false, true]) {
    const page = createShowcasePage({ mobile });
    for (const root of page.document.querySelectorAll('[data-product-demo]')) {
      const tabs = [...root.querySelectorAll('[data-demo-page]')];
      tabs[0].focus();
      tabs[0].dispatchEvent(
        new page.window.KeyboardEvent('keydown', {
          key: mobile ? 'ArrowRight' : 'ArrowDown',
          bubbles: true,
        }),
      );
      assert.equal(page.document.activeElement, tabs[1]);
      assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
      tabs[1].dispatchEvent(
        new page.window.KeyboardEvent('keydown', { key: 'End', bubbles: true }),
      );
      assert.equal(page.document.activeElement, tabs.at(-1));
      tabs
        .at(-1)
        .dispatchEvent(new page.window.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      assert.equal(page.document.activeElement, tabs[0]);
    }
    page.dom.window.close();
  }
});

test('all original-view captures have intact desktop and mobile images in both themes', async () => {
  assert.equal(Object.keys(demoManifest.pages).length, 13);
  for (const [key, page] of Object.entries(demoManifest.pages)) {
    assert.match(page.route, /^\//u);
    assert.match(page.component, /^src\/app\/features\/.+\.component\.html$/u);
    await assertFileExists(path.join(repositoryRoot, page.component), page.component);
    assert.deepEqual(Object.keys(page.captures).sort(), [
      'desktop-dark',
      'desktop-light',
      'mobile-dark',
      'mobile-light',
    ]);
    for (const [variant, capture] of Object.entries(page.captures)) {
      assert.equal(capture.file, `${key}-${variant}.webp`);
      const bytes = await readFile(
        path.join(landingDirectory, 'images/product-demo', capture.file),
      );
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
      assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
      assert.equal(createHash('sha256').update(bytes).digest('hex'), capture.sha256);
      assert.equal(
        capture.width,
        variant.startsWith('mobile') ? 358 : key === 'feed' ? 1184 : 1024,
      );
      assert.deepEqual(capture.audit.notices, []);
      assert.ok(capture.audit.text.length > 20);
      inspectDemoCapture(
        key,
        variant.startsWith('mobile') ? 'mobile' : 'desktop',
        capture.audit.text,
        capture.audit.feedCards,
      );
      if (key === 'feed' && variant.startsWith('desktop'))
        assert.equal(capture.audit.feedCards.length, 3);
      assert.ok(capture.height > 100);
    }
  }
});

test('view navigation cannot submit records or contact an application backend', () => {
  const page = createShowcasePage();
  for (const root of page.document.querySelectorAll('[data-product-demo]')) {
    for (const tab of root.querySelectorAll('[data-demo-page]')) tab.click();
    assert.equal(
      root.querySelector('form, input, select, [data-demo-export], [data-demo-photo-reset]'),
      null,
    );
  }
  assert.equal(page.document.querySelectorAll('form').length, 1);
  assert.equal(page.document.querySelector('form').id, 'zweit-bewerbung-form');
  assert.equal(page.networkCalls.length, 0);
  assert.equal(page.timers.size, 0);
  page.dom.window.close();
});

test('original captures have translated alternatives without changing either selected view', () => {
  const page = createShowcasePage();
  const compact = page.document.querySelector('[data-product-demo="compact"]');
  const expanded = page.document.querySelector('[data-product-demo="expanded"]');
  compact.querySelector('[data-demo-page="purchases"]').click();
  expanded.querySelector('[data-demo-page="photos"]').click();
  const toggle = page.document.getElementById('lang-toggle');
  toggle.checked = true;
  toggle.dispatchEvent(new page.window.Event('change', { bubbles: true }));
  for (const root of [compact, expanded]) {
    for (const image of root.querySelectorAll('[data-demo-image]'))
      assert.equal(image.alt, image.dataset.altEn);
  }
  assert.equal(compact.querySelector('[aria-selected="true"]').dataset.demoPage, 'purchases');
  assert.equal(expanded.querySelector('[aria-selected="true"]').dataset.demoPage, 'photos');
  assert.equal(page.networkCalls.length, 0);
  page.dom.window.close();
});

test('each page references its original responsive captures instead of a second product layout', () => {
  const document = new JSDOM(html).window.document;
  for (const panel of document.querySelectorAll('.demo-panel')) {
    const key = panel.id.replace('demo-panel-', '');
    for (const theme of ['light', 'dark']) {
      const picture = panel.querySelector(`.demo-screen--${theme}`);
      const image = picture.querySelector('img');
      const source = picture.querySelector('source');
      assert.equal(image.getAttribute('src'), `images/product-demo/${key}-desktop-${theme}.webp`);
      assert.equal(
        source.getAttribute('srcset'),
        `images/product-demo/${key}-mobile-${theme}.webp`,
      );
      assert.equal(source.media, '(max-width: 760px)');
      assert.equal(
        Number(image.getAttribute('height')),
        demoManifest.pages[key].captures[`desktop-${theme}`].height,
      );
      assert.ok(image.dataset.altDe && image.dataset.altEn);
    }
    assert.equal(panel.querySelector('button, input, table, svg'), null);
  }
});

test('original overview remains visible without JavaScript while extra navigation waits for initialization', () => {
  const dom = new JSDOM(html);
  assert.equal(dom.window.document.querySelectorAll('[data-product-demo]').length, 1);
  assert.equal(dom.window.document.getElementById('demo').hidden, true);
  assert.equal(dom.window.document.querySelector('[data-demo-link]').hidden, true);
  assert.ok(
    [...dom.window.document.querySelectorAll('[data-demo-page]')].every((tab) => tab.disabled),
  );
  const panels = dom.window.document.querySelectorAll('.demo-panel:not([hidden])');
  assert.equal(panels.length, 1);
  assert.equal(panels[0].id, 'demo-panel-overview');
  assert.equal(panels[0].querySelectorAll('img[data-demo-image="overview"]').length, 2);
  dom.window.close();
});

test('capture audit rejects stale bot and technical error notices without rejecting normal product copy', () => {
  for (const text of [
    'Der Bot meldet sich zurzeit nicht aktuell. Gespeicherte Artikel bleiben sichtbar.',
    'Die Kontodaten konnten nicht sicher zugeordnet werden. Bitte lade die Ansicht erneut.',
    'Automatik pausiert',
  ])
    assert.throws(() => inspectDemoCapture('feed', 'mobile', text));
  assert.deepEqual(
    inspectDemoCapture(
      'brands',
      'desktop',
      'Ein passendes Etikett allein bestätigt keine Echtheit.',
    ).notices,
    [],
  );
});

test('capture audit prevents the two-plus-one desktop feed layout while allowing stacked mobile cards', () => {
  const twoPlusOne = [
    { left: 0, top: 0, width: 300 },
    { left: 316, top: 0, width: 300 },
    { left: 0, top: 400, width: 300 },
  ];
  assert.throws(() => inspectDemoCapture('feed', 'desktop', 'Vinted Feed', twoPlusOne));
  const oneRow = twoPlusOne.map((card, index) => ({
    ...card,
    left: index * 216,
    top: 0,
    width: 200,
  }));
  assert.equal(inspectDemoCapture('feed', 'desktop', 'Vinted Feed', oneRow).feedCards.length, 3);
  assert.equal(inspectDemoCapture('feed', 'mobile', 'Vinted Feed', twoPlusOne).feedCards.length, 3);
});

test('demo notifications open, mark read, navigate and clear independently without backend calls', () => {
  const page = createShowcasePage();
  const [compact, expanded] = page.document.querySelectorAll('[data-product-demo]');
  const toggle = compact.querySelector('[data-demo-notification-toggle]');
  const menu = compact.querySelector('[data-demo-notification-menu]');
  assert.equal(toggle.disabled, false);
  assert.equal(toggle.closest('[aria-hidden="true"]'), null);
  toggle.click();
  assert.equal(menu.hidden, false);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  compact.querySelector('[data-demo-notification-read]').click();
  assert.equal(
    compact.querySelectorAll('[data-demo-notification-item][data-unread="true"]').length,
    0,
  );
  assert.equal(compact.querySelector('[data-demo-notification-badge]').hidden, true);
  assert.equal(
    expanded.querySelectorAll('[data-demo-notification-item][data-unread="true"]').length,
    3,
  );
  compact.querySelector('[data-demo-notification-target="purchases"]').click();
  assert.equal(menu.hidden, true);
  assert.equal(
    compact.querySelector('[data-demo-page="purchases"]').getAttribute('aria-selected'),
    'true',
  );
  assert.equal(page.document.activeElement.id, 'demo-panel-purchases');
  assert.equal(
    expanded.querySelector('[data-demo-page="overview"]').getAttribute('aria-selected'),
    'true',
  );
  toggle.click();
  compact.querySelector('[data-demo-notification-clear]').click();
  assert.equal(compact.querySelectorAll('[data-demo-notification-item]').length, 0);
  assert.equal(compact.querySelector('[data-demo-notification-empty]').hidden, false);
  assert.equal(expanded.querySelectorAll('[data-demo-notification-item]').length, 3);
  assert.equal(page.networkCalls.length, 0);
  assert.equal(page.timers.size, 0);
  page.dom.window.close();
});

test('demo notifications support keyboard focus, Escape and closing outside the menu', () => {
  const page = createShowcasePage();
  for (const root of page.document.querySelectorAll('[data-product-demo]')) {
    const toggle = root.querySelector('[data-demo-notification-toggle]');
    const menu = root.querySelector('[data-demo-notification-menu]');
    const entries = [...root.querySelectorAll('[data-demo-notification-target]')];
    const key = (element, value) =>
      element.dispatchEvent(
        new page.window.KeyboardEvent('keydown', { key: value, bubbles: true }),
      );
    toggle.focus();
    key(toggle, 'ArrowDown');
    assert.equal(page.document.activeElement, entries[0]);
    key(entries[0], 'ArrowUp');
    assert.equal(page.document.activeElement, entries.at(-1));
    key(entries.at(-1), 'Home');
    assert.equal(page.document.activeElement, entries[0]);
    key(entries[0], 'End');
    assert.equal(page.document.activeElement, entries.at(-1));
    key(entries.at(-1), 'Escape');
    assert.equal(menu.hidden, true);
    assert.equal(page.document.activeElement, toggle);
    toggle.click();
    page.document.body.click();
    assert.equal(menu.hidden, true);
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  }
  page.dom.window.close();
});
