\set ON_ERROR_STOP on

begin;

select plan(7);

insert into auth.users (
  id, aud, role, email, encrypted_password, raw_app_meta_data,
  raw_user_meta_data, created_at, updated_at
) values
  (
    'b6400000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
    'prompt-operator@example.test', 'not-used-by-this-test', '{}'::jsonb,
    '{}'::jsonb, now(), now()
  ),
  (
    'b6400000-0000-4000-8000-000000000002', 'authenticated', 'authenticated',
    'prompt-user@example.test', 'not-used-by-this-test', '{}'::jsonb,
    '{}'::jsonb, now(), now()
  );

insert into public.platform_operators (user_id, note) values
  ('b6400000-0000-4000-8000-000000000001', 'Systemprompt-Pruefung');

select ok(
  not has_table_privilege('anon', 'public.ai_system_prompts', 'select')
    and not has_table_privilege('authenticated', 'public.ai_system_prompts', 'select')
    and not has_table_privilege('authenticated', 'public.ai_system_prompts', 'insert')
    and not has_table_privilege('authenticated', 'public.ai_system_prompts', 'update')
    and not has_table_privilege('authenticated', 'public.ai_system_prompts', 'delete'),
  'Nutzer lesen und aendern Systemprompts nie direkt in der Tabelle'
);

select ok(
  not has_function_privilege('anon', 'public.set_ai_system_prompt(text, text)', 'execute')
    and not has_function_privilege('anon', 'public.reset_ai_system_prompt(text)', 'execute'),
  'Anonyme duerfen keine Systemprompts aendern'
);

set local role authenticated;
set local request.jwt.claim.sub = 'b6400000-0000-4000-8000-000000000002';

do $$
begin
  begin
    perform public.set_ai_system_prompt('listing_core', 'Fremder Text');
    raise exception 'Nichtbetreiber durfte einen Systemprompt speichern';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.reset_ai_system_prompt('listing_core');
    raise exception 'Nichtbetreiber durfte einen Systemprompt zuruecksetzen';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
select pass('Nichtbetreiber duerfen Systemprompts weder speichern noch zuruecksetzen');

set local role authenticated;
set local request.jwt.claim.sub = 'b6400000-0000-4000-8000-000000000001';

select ok(
  (
    select prompt.content = 'Erste Fassung'
      and prompt.updated_by = 'b6400000-0000-4000-8000-000000000001'::uuid
    from public.set_ai_system_prompt('listing_core', 'Erste Fassung') as prompt
  ),
  'Betreiber speichern eine eigene Fassung'
);

select is(
  (select prompt.content from public.set_ai_system_prompt('listing_core', 'Zweite Fassung') as prompt),
  'Zweite Fassung',
  'Erneutes Speichern ersetzt die vorhandene Fassung'
);

do $$
begin
  begin
    perform public.set_ai_system_prompt('listing_core', '   ');
    raise exception 'Leerer Prompt wurde gespeichert';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.set_ai_system_prompt('Falscher Schluessel', 'Text');
    raise exception 'Ungueltiger Schluessel wurde gespeichert';
  exception when invalid_parameter_value then null;
  end;
end;
$$;

select public.reset_ai_system_prompt('listing_core');

reset role;
select pass('Leere Texte und ungueltige Schluessel werden abgelehnt');

select is(
  (select count(*)::integer from public.ai_system_prompts),
  0,
  'Zuruecksetzen entfernt die Fassung, danach gilt der Standard aus dem Code'
);

select * from finish();
rollback;
