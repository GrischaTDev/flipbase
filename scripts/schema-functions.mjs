/** Liest die SQL-Funktionen aus den Schemadateien, in der Reihenfolge von `schema_paths`. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function readSchemaFiles(repository = process.cwd()) {
  const config = await readFile(join(repository, 'supabase/config.toml'), 'utf8');
  const section = config.match(/schema_paths\s*=\s*\[([^\]]*)\]/u);
  if (!section) throw new Error('schema_paths fehlt in supabase/config.toml.');
  return Promise.all(
    [...section[1].matchAll(/"\.\/(schemas\/[^"]+)"/gu)].map(async ([, path]) => ({
      path: `supabase/${path}`,
      sql: (await readFile(join(repository, 'supabase', path), 'utf8')).replaceAll('\r\n', '\n'),
    })),
  );
}

const typeAliases = { int: 'integer', int4: 'integer', int8: 'bigint', bool: 'boolean' };

/** Trennt die Parameterliste ab der öffnenden Klammer; Klammern und Texte in Vorgabewerten zählen mit. */
function splitParameters(sql, start) {
  const parameters = [];
  let depth = 0;
  let parameterStart = start + 1;
  for (let index = start; index < sql.length; index += 1) {
    const character = sql[index];
    if (character === "'") index = sql.indexOf("'", index + 1);
    else if (character === '(') depth += 1;
    else if (character === ')') depth -= 1;
    if (depth === 0 || (depth === 1 && character === ',')) {
      parameters.push(sql.slice(parameterStart, index));
      parameterStart = index + 1;
    }
    if (depth === 0) return parameters;
  }
  throw new Error(`Parameterliste nicht geschlossen: ${sql.slice(start, start + 80)}`);
}

/** Gleiche Namen mit anderen Parametern sind eigene Funktionen; Vorgabewerte ändern daran nichts. */
export function functionSignatures(sql) {
  const definition =
    /^[ \t]*create\s+(?:or\s+replace\s+)?(?:function|procedure)\s+(?:"?public"?\.)?"?(\w+)"?\s*(?=\()/gimu;
  return [...sql.matchAll(definition)].map((match) => {
    const parameters = splitParameters(sql, match.index + match[0].length)
      .map((parameter) =>
        parameter
          .replace(/--.*$/gmu, '')
          .replace(/\s+(?:default\s|:?=)[\s\S]*$/iu, '')
          .replaceAll('"', '')
          .trim()
          .replace(/\s+/gu, ' ')
          .toLowerCase()
          .replace(/\b(?:int4?|int8|bool)\b/gu, (alias) => typeAliases[alias]),
      )
      .filter(Boolean);
    return `${match[1].toLowerCase()}(${parameters.join(', ')})`;
  });
}

/** Jede Funktion steht genau einmal, in der Datei ihres Themas (AGENTS.md). */
export function duplicateFunctions(files) {
  const locations = new Map();
  for (const { path, sql } of files)
    for (const signature of functionSignatures(sql))
      locations.set(signature, [...(locations.get(signature) ?? []), path]);
  return [...locations]
    .filter(([, paths]) => paths.length > 1)
    .map(([signature, paths]) => `${signature}: ${paths.join(', ')}`);
}

/** Der Text in der Datei muss der gültige sein; nichts schreibt ihn erst beim Aufbau um. */
export const filesRewritingFunctions = (files) =>
  files.filter(({ sql }) => /\bpg_get_functiondef\b/iu.test(sql)).map(({ path }) => path);
