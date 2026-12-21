-- Finanzabschluss: Prüfentscheidungen und Kontierung je Arbeitsbereich mit Versionsschutz.
create table public.financial_close_reviews (
  "id"           bigint                   generated always as identity not null,
  "workspace_id" uuid                     not null,
  "revision"     integer                  not null,
  "decisions"    jsonb                    not null default '{}'::jsonb,
  "accounts"     jsonb                    not null default '{}'::jsonb,
  "updated_at"   timestamp with time zone not null default now(),
  constraint financial_close_reviews_accounts_check check ((jsonb_typeof(accounts) = 'object'::text)),
  constraint financial_close_reviews_decisions_check check ((jsonb_typeof(decisions) = 'object'::text)),
  constraint financial_close_reviews_pkey primary key (id),
  constraint financial_close_reviews_revision_check check ((revision > 0)),
  constraint financial_close_reviews_workspace_id_key unique (workspace_id),
  "updated_by"   uuid                     not null default auth.uid()
);

alter table public.financial_close_reviews
  enable row level security;

create or replace function public.check_financial_close_review()
  returns trigger
  language plpgsql
  set search_path to ''
  as $function$
declare
  item record;
  field text;
begin
  if (tg_op = 'INSERT' and new.revision <> 1)
    or (tg_op = 'UPDATE' and (new.workspace_id <> old.workspace_id or new.revision <> old.revision + 1)) then
    raise exception 'financial_review_conflict' using errcode = '40001';
  end if;
  for item in select * from jsonb_each(new.decisions) loop
    if item.key !~ '^(sale|credit|purchase|expense|fee|shipping|extra):[a-zA-Z0-9_-]+(:[0-9]+)?$'
      or jsonb_typeof(item.value) <> 'object'
      or jsonb_typeof(item.value->'basis') is distinct from 'string'
      or length(item.value->>'basis') not between 1 and 2048
      or item.value - array['basis','paid','invoiceDate','deductible','exclude'] <> '{}'::jsonb
      or (item.value ? 'exclude' and (item.value->'exclude' <> 'true'::jsonb or item.key ~ '^(sale|credit):'))
      or (item.value ? 'deductible' and (item.value->'deductible' <> 'true'::jsonb or item.key !~ '^expense:'))
      or (item.value ? 'deductible') <> (item.value ? 'invoiceDate') then
      raise exception 'invalid_financial_decision' using errcode = '22023';
    end if;
    foreach field in array array['paid','invoiceDate'] loop
      if item.value ? field and (jsonb_typeof(item.value->field) <> 'string'
        or item.value->>field !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$'
        or to_char((item.value->>field)::date,'YYYY-MM-DD') <> item.value->>field) then
        raise exception 'invalid_financial_date' using errcode = '22023';
      end if;
    end loop;
  end loop;
  for item in select * from jsonb_each(new.accounts) loop
    if item.key not in ('SKR03','SKR04') or jsonb_typeof(item.value) <> 'object'
      or item.value - array['settlement','regular_19','kleinunternehmer_19','diff_25a','output','input',
        'purchase','expense','shipping','fee','extra'] <> '{}'::jsonb
      or exists (select 1 from jsonb_each(item.value) a where a.value::text !~ '^"[1-9][0-9]{3}"$')
      or exists (select 1 from jsonb_each(item.value) a group by a.value having count(*) > 1) then
      raise exception 'invalid_financial_accounts' using errcode = '22023';
    end if;
  end loop;
  new.updated_at := clock_timestamp();
  new.updated_by := (select auth.uid());
  return new;
end;
$function$;

revoke all on function public.check_financial_close_review() from public, "anon", authenticated;

alter table public.financial_close_reviews
  add constraint financial_close_reviews_workspace_id_fkey foreign key (workspace_id) references public.workspaces(id) on delete cascade;

create trigger check_financial_close_review
  before insert or update on public.financial_close_reviews
  for each row
  execute function public.check_financial_close_review();

create policy "Finanzbereich lesen" on public.financial_close_reviews
  for select
  to authenticated
  using (public.team_has_permission(workspace_id, 'finance'::text));

create policy "Finanzprüfung anlegen" on public.financial_close_reviews
  for insert
  to authenticated
  with check ((public.team_has_permission(workspace_id, 'finance'::text) and (public.team_role(workspace_id) <> 'accountant'::text)));

create policy "Finanzprüfung ändern" on public.financial_close_reviews
  for update
  to authenticated
  using ((public.team_has_permission(workspace_id, 'finance'::text) and (public.team_role(workspace_id) <> 'accountant'::text)))
  with check ((public.team_has_permission(workspace_id, 'finance'::text) and (public.team_role(workspace_id) <> 'accountant'::text)));

comment on table public.financial_close_reviews is 'Prüfentscheidungen je Belegposition und Kontierung je Kontenrahmen. Keine Exportfreigabe.';

revoke all on public.financial_close_reviews from public, anon, authenticated;
revoke all on sequence public.financial_close_reviews_id_seq from public, anon, authenticated;
grant select, insert, update on public.financial_close_reviews to authenticated;
grant all on public.financial_close_reviews to service_role;
