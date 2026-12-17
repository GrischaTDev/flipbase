import { readFile, writeFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { format, resolveConfig } from 'prettier';

// Die Bestätigung benötigt eine dauerhaft lesbare Kopie der bei Buchung geltenden Texte.
const target = 'supabase/functions/cloud-billing/contract-documents.ts';
const parts = [];
for (const slug of ['impressum', 'agb', 'widerrufsbelehrung']) {
  const page = await readFile('landing/' + slug + '/index.html', 'utf8');
  const { document } = new JSDOM(page, { url: 'https://flipbase.de/' + slug + '/' }).window;
  const main = document.querySelector('main');
  if (!main?.querySelector('h1')) throw new Error('Fehlender Rechtstext ' + slug);
  for (const link of main.querySelectorAll('a[href]')) {
    if (link.protocol === 'https:' && link.textContent.trim() !== link.href)
      link.append(' (' + link.href + ')');
  }
  for (const br of main.querySelectorAll('br')) br.replaceWith('\n');
  const blocks = [...main.querySelectorAll('h1,h2,h3,p,address,li,pre')].filter(
    (block) => !block.querySelector('p,li'),
  );
  parts.push(
    blocks
      .map((block) =>
        block.textContent
          .replace(/[ \t]+/g, ' ')
          .replace(/ *\n[ \n]*/g, '\n')
          .trim(),
      )
      .join('\n\n'),
  );
}
const source =
  '// Generiert mit node scripts/generate-contract-documents.mjs aus den öffentlichen Rechtstexten.\nexport const legalDocumentsText = ' +
  JSON.stringify(parts.join('\n\n')) +
  ';\n';
const output = await format(source, { ...(await resolveConfig(target)), filepath: target });
if (process.argv.includes('--check')) {
  if ((await readFile(target, 'utf8')).replaceAll('\r\n', '\n') !== output)
    throw new Error(
      'Vertragstexte für E-Mails mit node scripts/generate-contract-documents.mjs aktualisieren.',
    );
} else await writeFile(target, output);
