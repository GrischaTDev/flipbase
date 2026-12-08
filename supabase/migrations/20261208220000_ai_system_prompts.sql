-- KI-Systemprompts fuer die Administration: neue Tabelle ai_system_prompts (leer,
-- ohne Zeile gilt der Standardtext aus dem Code) sowie die Betreiberfunktionen
-- set_ai_system_prompt und reset_ai_system_prompt. Keine bestehenden Daten betroffen.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default


create table public.ai_system_prompts (
    -- Bewusst ein fester Fachschluessel statt einer laufenden Nummer: die
    -- Edge Functions fragen genau diese Schluessel ab.
    prompt_key text primary key
        check (prompt_key ~ '^[a-z][a-z0-9_]{2,63}$'),
    content text not null
        check (char_length(btrim(content)) between 1 and 20000),
    updated_at timestamptz not null default now(),
    updated_by uuid references auth.users (id) on delete set null
);

comment on table public.ai_system_prompts is
    'Vom Betreiber angepasste KI-Systemprompts. Fehlt eine Zeile, gilt der Standardtext aus dem Code.';

create index ai_system_prompts_updated_by_idx
    on public.ai_system_prompts (updated_by);

alter table public.ai_system_prompts enable row level security;
revoke all on public.ai_system_prompts from public, anon, authenticated, service_role;
grant select on public.ai_system_prompts to service_role;

-- Nur die Edge Functions lesen die Texte direkt. Betreiber sehen sie ueber die
-- KI-Funktion (mit Standardtext) und aendern sie ueber die Funktionen unten.
create policy "Dienste lesen die KI-Systemprompts" on public.ai_system_prompts
    for select to service_role
    using (true);

create or replace function public.set_ai_system_prompt(
    p_prompt_key text,
    p_content text
)
returns public.ai_system_prompts
language plpgsql
security definer
volatile
set search_path = ''
as $$
declare
    v_row public.ai_system_prompts;
begin
    if not public.is_platform_operator() then
        raise exception 'Nur Betreiber duerfen Systemprompts aendern'
            using errcode = '42501';
    end if;
    if p_prompt_key is null or p_prompt_key !~ '^[a-z][a-z0-9_]{2,63}$' then
        raise exception 'Unbekannter Systemprompt' using errcode = '22023';
    end if;
    if p_content is null or char_length(btrim(p_content)) not between 1 and 20000 then
        raise exception 'Der Prompt muss zwischen 1 und 20000 Zeichen lang sein'
            using errcode = '22023';
    end if;

    insert into public.ai_system_prompts (prompt_key, content, updated_at, updated_by)
    values (p_prompt_key, p_content, now(), (select auth.uid()))
    on conflict (prompt_key) do update
    set content = excluded.content,
        updated_at = excluded.updated_at,
        updated_by = excluded.updated_by
    returning * into v_row;

    return v_row;
end;
$$;

comment on function public.set_ai_system_prompt(text, text) is
    'Speichert die Betreiberfassung eines KI-Systemprompts; nur fuer Betreiber.';

alter function public.set_ai_system_prompt(text, text) owner to postgres;
revoke all on function public.set_ai_system_prompt(text, text) from public, anon;
grant execute on function public.set_ai_system_prompt(text, text) to authenticated;

-- Entfernt die Betreiberfassung; danach gilt wieder der Standardtext aus dem Code.
create or replace function public.reset_ai_system_prompt(p_prompt_key text)
returns void
language plpgsql
security definer
volatile
set search_path = ''
as $$
begin
    if not public.is_platform_operator() then
        raise exception 'Nur Betreiber duerfen Systemprompts aendern'
            using errcode = '42501';
    end if;

    delete from public.ai_system_prompts
    where prompt_key = p_prompt_key;
end;
$$;

comment on function public.reset_ai_system_prompt(text) is
    'Stellt den Standardtext eines KI-Systemprompts wieder her; nur fuer Betreiber.';

alter function public.reset_ai_system_prompt(text) owner to postgres;
revoke all on function public.reset_ai_system_prompt(text) from public, anon;
grant execute on function public.reset_ai_system_prompt(text) to authenticated;
