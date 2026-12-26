function argument(name, fallback) {
  const position = process.argv.indexOf(name);
  if (position === -1) return fallback;
  return process.argv[position + 1];
}

const baseUrlValue = argument('--base-url');
const attempts = Number.parseInt(argument('--attempts', '5'), 10);
const delayMs = Number.parseInt(argument('--delay-ms', '3000'), 10);

if (!baseUrlValue) throw new Error('--base-url fehlt.');
if (!Number.isInteger(attempts) || attempts < 1 || attempts > 10) {
  throw new Error('--attempts muss zwischen 1 und 10 liegen.');
}
if (!Number.isInteger(delayMs) || delayMs < 0 || delayMs > 30_000) {
  throw new Error('--delay-ms muss zwischen 0 und 30000 liegen.');
}

const baseUrl = new URL(baseUrlValue);
if (!['http:', 'https:'].includes(baseUrl.protocol) || baseUrl.username || baseUrl.password) {
  throw new Error('--base-url muss eine öffentliche HTTP(S)-Adresse ohne Zugangsdaten sein.');
}

async function requireOkResponse(url, label) {
  const response = await fetch(url, {
    cache: 'no-store',
    redirect: 'follow',
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status !== 200) {
    throw new Error(`${label} antwortet mit HTTP ${response.status} statt 200.`);
  }
  return response;
}

function scriptSources(policy) {
  const directive = policy
    .split(';')
    .map((part) => part.trim())
    .find((part) => part === 'script-src' || part.startsWith('script-src '));
  if (!directive) throw new Error('Content-Security-Policy enthält kein script-src.');
  return directive.split(/\s+/u).slice(1);
}

const expectedScripts = [
  '/landing.js',
  '/product-demo.js',
  '/beta-application.js',
  '/analytics-consent.js',
];

function verifyPageHtml(html, { label, canonical }) {
  if (/name=["']robots["'][^>]*noindex/iu.test(html)) {
    throw new Error(`${label} darf nicht mit noindex gesperrt sein.`);
  }
  if (
    !new RegExp(
      `<link\\s+rel=["']canonical["']\\s+href=["']${canonical.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}["']`,
      'iu',
    ).test(html)
  ) {
    throw new Error(`${label} hat keine erwartete Canonical-URL (${canonical}).`);
  }
  const executableScripts = [...html.matchAll(/<script\b([^>]*)>[\s\S]*?<\/script>/giu)].filter(
    ([, attributes]) => !/\btype\s*=\s*["']application\/ld\+json["']/iu.test(attributes),
  );
  if (executableScripts.length !== expectedScripts.length) {
    throw new Error(
      `${label} enthält ${executableScripts.length} statt ${expectedScripts.length} lokalen Skripten.`,
    );
  }
  for (const [index, [, attributes]] of executableScripts.entries()) {
    const sourceMatch = attributes.match(/\bsrc\s*=\s*["']([^"']+)["']/iu);
    if (!sourceMatch || sourceMatch[1] !== expectedScripts[index]) {
      throw new Error(`${label}: Skript ${index + 1} hat nicht die erwartete lokale Adresse.`);
    }
    if (!/\bdefer\b/iu.test(attributes)) {
      throw new Error(`${label}: Skript ${index + 1} muss mit defer geladen werden.`);
    }
  }
}

async function verify() {
  const pageResponse = await requireOkResponse(new URL('/', baseUrl), 'Landingpage (DE)');
  const policy = pageResponse.headers.get('content-security-policy');
  if (!policy) throw new Error('Landingpage liefert keine Content-Security-Policy.');

  const sources = scriptSources(policy);
  if (!sources.includes("'self'")) {
    throw new Error("script-src muss lokale Skripte mit 'self' erlauben.");
  }
  if (sources.includes("'unsafe-inline'")) {
    throw new Error("script-src darf 'unsafe-inline' nicht erlauben.");
  }

  verifyPageHtml(await pageResponse.text(), {
    label: 'Landingpage (DE)',
    canonical: 'https://flipbase.de/',
  });

  const englishResponse = await requireOkResponse(new URL('/en/', baseUrl), 'Landingpage (EN)');
  verifyPageHtml(await englishResponse.text(), {
    label: 'Landingpage (EN)',
    canonical: 'https://flipbase.de/en/',
  });

  await requireOkResponse(new URL('landing.js', baseUrl), 'Seitenskript');
  await requireOkResponse(new URL('product-demo.js', baseUrl), 'Demoskript');
  const scriptResponse = await requireOkResponse(
    new URL('beta-application.js', baseUrl),
    'Formularskript',
  );
  const script = await scriptResponse.text();
  if (
    !/ENDPOINT\s*=\s*['"]https:\/\/api\.flipbase\.de\/functions\/v1\/beta-application['"]/u.test(
      script,
    )
  ) {
    throw new Error('Formularskript enthält nicht den erwarteten Beta-Endpunkt.');
  }
  await requireOkResponse(new URL('analytics-consent.js', baseUrl), 'Einwilligungsskript');
  await requireOkResponse(new URL('calculators.js', baseUrl), 'Rechnerskript');
  const robots = await (
    await requireOkResponse(new URL('robots.txt', baseUrl), 'robots.txt')
  ).text();
  const sitemap = await (
    await requireOkResponse(new URL('sitemap.xml', baseUrl), 'Sitemap')
  ).text();
  const llms = await (await requireOkResponse(new URL('llms.txt', baseUrl), 'llms.txt')).text();
  if (!robots.includes('Sitemap: https://flipbase.de/sitemap.xml')) {
    throw new Error('robots.txt verweist nicht auf die Sitemap.');
  }
  if (!sitemap.includes('<loc>https://flipbase.de/</loc>')) {
    throw new Error('Die Sitemap enthält die deutsche Startseite nicht.');
  }
  if (!sitemap.includes('<loc>https://flipbase.de/en/</loc>')) {
    throw new Error('Die Sitemap enthält die englische Startseite nicht.');
  }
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
    if (!sitemap.includes(`<loc>https://flipbase.de/${slug}/</loc>`)) {
      throw new Error(`Die Sitemap enthält die Seite /${slug}/ nicht.`);
    }
  }
  const missing = await fetch(new URL('/seite-die-es-nicht-gibt', baseUrl), {
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (missing.status !== 404 || !(await missing.text()).includes('Diese Seite gibt es nicht.')) {
    throw new Error('Unbekannte Adressen zeigen keine Fehlerseite mit HTTP 404.');
  }
  if (!llms.includes('# Flipbase')) {
    throw new Error('llms.txt enthält nicht den erwarteten Flipbase-Titel.');
  }
}

let lastError;
let verified = false;
for (let attempt = 1; attempt <= attempts; attempt += 1) {
  try {
    await verify();
    console.log('Landingpage (DE/EN) und Formularskript sind öffentlich nutzbar.');
    verified = true;
    break;
  } catch (error) {
    lastError = error;
    if (attempt < attempts) {
      console.error(`Landing-Prüfung ${attempt}/${attempts} fehlgeschlagen: ${error.message}`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

if (!verified) throw lastError;
