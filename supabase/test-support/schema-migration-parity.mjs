// Vergleicht den Stand aller Migrationen mit einem Aufbau aus supabase/schemas/: Funktionen samt
// Eigentümer, Rechten und Beschreibung, Rechte an Tabellen, Spalten, Ansichten und Sequenzen sowie
// Trigger, Zugriffsregeln und eingeschaltete RLS.
// Baut das Schema in einer Transaktion neu auf und verwirft sie am Ende.
import { spawnSync } from 'node:child_process';
import { readSchemaFiles } from '../../scripts/schema-functions.mjs';

const container = process.env.SCHEMA_PARITY_DB_CONTAINER;
if (!container || !/^supabase_db_[a-zA-Z0-9_-]+$/.test(container))
  throw new Error('SCHEMA_PARITY_DB_CONTAINER muss einen getrennten Testcontainer benennen.');

// Reine Kommentarzeilen im Funktionstext ändern das Verhalten nicht und zählen deshalb nicht.
const snapshot = (table) => `
set local search_path = '';
create temp table ${table} as
with functions as (
  select oid, oid::regprocedure::text as name, proowner, proacl, prokind
  from pg_catalog.pg_proc where pronamespace = 'public'::regnamespace
), triggers as (
  select t.oid, t.tgrelid::regclass::text || '.' || t.tgname as name, t.tgenabled
  from pg_catalog.pg_trigger t
  join pg_catalog.pg_class c on c.oid = t.tgrelid
  where not t.tgisinternal and c.relnamespace::regnamespace::text in ('public', 'auth', 'storage')
), relations as (
  select oid, oid::regclass::text as name, relkind, relowner, relacl
  from pg_catalog.pg_class
  where relnamespace = 'public'::regnamespace and relkind in ('r', 'p', 'v', 'm', 'S')
)
select 'Funktion' as kind, name,
  pg_catalog.regexp_replace(pg_catalog.replace(pg_catalog.pg_get_functiondef(oid), chr(13), ''),
    '^[ \\t]*--[^\\n]*\\n', '', 'gn') as definition
  from functions where prokind in ('f', 'p')
union all select 'Eigentümer der Funktion', name, pg_catalog.pg_get_userbyid(proowner) from functions
union all select 'Rechte der Funktion', name, coalesce(
  (select pg_catalog.string_agg(entry::text, ' ' order by entry::text) from pg_catalog.unnest(proacl) entry),
  'Standardrechte') from functions
union all select 'Beschreibung der Funktion', name, pg_catalog.obj_description(oid, 'pg_proc') from functions
union all select case relkind when 'S' then 'Rechte der Sequenz' when 'v' then 'Rechte der Ansicht'
  when 'm' then 'Rechte der Ansicht' else 'Rechte der Tabelle' end, name,
  pg_catalog.pg_get_userbyid(relowner) || ': ' || coalesce(
    (select pg_catalog.string_agg(entry::text, ' ' order by entry::text) from pg_catalog.unnest(relacl) entry),
    'Standardrechte') from relations
union all select 'Rechte der Spalte', relations.name || '.' || attname,
  (select pg_catalog.string_agg(entry::text, ' ' order by entry::text) from pg_catalog.unnest(attacl) entry)
  from relations join pg_catalog.pg_attribute on attrelid = relations.oid where attacl is not null
union all select 'Trigger', name, pg_catalog.pg_get_triggerdef(oid) || ' ' || tgenabled::text from triggers
union all select 'Zugriffsregel', schemaname || '.' || tablename || '.' || policyname,
  pg_catalog.concat_ws(' | ', permissive, roles::text, cmd, coalesce(qual, '-'), coalesce(with_check, '-'))
  from pg_catalog.pg_policies where schemaname in ('public', 'storage', 'realtime')
union all select 'RLS der Tabelle', oid::regclass::text, relrowsecurity::text || ' ' || relforcerowsecurity::text
  from pg_catalog.pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p');
set local search_path = "$user", public, extensions;`;

const files = await readSchemaFiles();
const script = `
\\set ON_ERROR_STOP on
\\pset format unaligned
\\pset tuples_only on
\\o /dev/null
set client_min_messages = warning;
begin;
set local lock_timeout = '30s';
set local statement_timeout = '120s';
${snapshot('migration_state')}

-- Ausgangszustand einer leeren Supabase-Datenbank herstellen.
do $$
declare policy record;
begin
  for policy in select schemaname, tablename, policyname from pg_catalog.pg_policies
    where schemaname in ('storage', 'realtime')
  loop
    execute format('drop policy %I on %I.%I', policy.policyname, policy.schemaname, policy.tablename);
  end loop;
end $$;
drop schema public cascade;
create schema public authorization pg_database_owner;
grant usage on schema public to public, postgres, anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  grant all on tables to postgres, anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  grant all on sequences to postgres, anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  grant all on functions to postgres, anon, authenticated, service_role;
set local storage.allow_delete_query = 'true';
delete from storage.objects;
delete from storage.buckets;

set local session authorization postgres;
${files.map(({ path, sql }) => `\\echo Aufbau: ${path}\n${sql}\n;`).join('\n')}
set local session authorization default;
${snapshot('schema_state')}
\\o
select pg_catalog.json_build_object('kind', kind, 'name', name,
  'migrations', migration_state.definition, 'schemas', schema_state.definition)
from pg_temp.migration_state full join pg_temp.schema_state using (kind, name)
where migration_state.definition is distinct from schema_state.definition
order by kind, name;
select pg_catalog.json_build_object('compared', count(*)) from pg_temp.schema_state;
rollback;
`;

const { status, stdout, stderr, error } = spawnSync(
  'docker',
  ['exec', '-i', container, 'psql', '-X', '-q', '-U', 'supabase_admin', '-d', 'postgres'],
  { input: script, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
);
if (error) throw error;
if (status !== 0) {
  const lastFile = stdout.split('\n').findLast((line) => line.startsWith('Aufbau: '));
  throw new Error(`Aufbau aus den Schemadateien gescheitert. ${lastFile ?? ''}\n${stderr.trim()}`);
}

const results = stdout
  .split('\n')
  .filter((line) => line.startsWith('{'))
  .map((line) => JSON.parse(line));
const compared = results.pop()?.compared;
if (!compared) throw new Error('Der Vergleich hat keine Einträge geliefert.');

/** Zeigt ab der ersten abweichenden Zeile, was auf beiden Seiten steht. */
function firstDifference(migrations, schemas) {
  if (migrations === null) return '  fehlt in den Migrationen';
  if (schemas === null) return '  fehlt in supabase/schemas/';
  const [left, right] = [migrations.split('\n'), schemas.split('\n')];
  const line = left.findIndex((text, index) => text !== right[index]);
  const index = line === -1 ? left.length : line;
  const excerpt = (text) => (text ?? '(Ende)').trim().slice(0, 300);
  return `  Migrationen: ${excerpt(left[index])}\n  Schemadatei: ${excerpt(right[index])}`;
}

for (const { kind, name, migrations, schemas } of results)
  console.error(`${kind} ${name}\n${firstDifference(migrations, schemas)}`);
if (results.length > 0) {
  console.error(
    `${results.length} Abweichungen zwischen Migrationen und Schemadateien. Den gewollten Stand in einer neuen Migration beziehungsweise in der Schemadatei nachziehen.`,
  );
  process.exitCode = 1;
} else {
  console.log(`Migrationen und Schemadateien stimmen überein (${compared} Einträge).`);
}
