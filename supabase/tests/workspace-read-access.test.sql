-- Die Leseregeln der großen Listen prüfen den Zugriff einmal je Abfrage.
-- Das gesammelte Ergebnis muss für jede Rolle und jeden Kontozustand der Einzelprüfung entsprechen.
\set ON_ERROR_STOP on
begin;
select plan(12);

create temp table account(id uuid, state text);
insert into account select ('85000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid, state
from unnest(array['free','active','pending','suspended','expired','ended','archived','foreign']) with ordinality as x(state,n);
create temp table person(id uuid, label text, role text, permissions text[]);
insert into person select ('85000000-0000-4000-9000-'||lpad(n::text,12,'0'))::uuid, label, role, permissions from (values
  (1,'owner','owner',null::text[]),(2,'admin','admin',null),(3,'accountant','accountant',null),(4,'default member','member',null),
  (5,'inventory','member',array['inventory']),(6,'finance','member',array['finance']),(7,'vinted','member',array['vinted']),
  (8,'inventory and finance','member',array['inventory','finance']),(9,'all areas','member',array['inventory','finance','vinted','ebay','kleinanzeigen']),
  (10,'stranger',null,null)) as x(n,label,role,permissions);
grant select on account, person to authenticated, anon;

set local session_replication_role = replica;
insert into auth.users(id,aud,role,email) select id,'authenticated','authenticated',id||'@example.test' from person;
insert into public.workspaces(id,name,archived_at) select id,state,case when state='archived' then now() end from account;
insert into public.workspace_licenses(workspace_id,access_source,status,granted_days,starts_at,ends_at,ended_at)
select id,'beta',case when state in ('pending','suspended') then state else 'active' end,30,now()-interval '10 days',
  case when state='expired' then now()-interval '1 day' else now()+interval '20 days' end,
  case when state='ended' then now()-interval '1 day' end
from account where state in ('active','pending','suspended','expired','ended');
insert into public.team_roles(workspace_id,name,permissions)
select a.id,p.label,p.permissions from account a cross join person p where p.permissions is not null;
insert into public.workspace_members(workspace_id,user_id,role,team_role_id)
select a.id,p.id,p.role,r.id from account a cross join person p
left join public.team_roles r on r.workspace_id=a.id and r.name=p.label
where p.role is not null and a.state<>'foreign';
insert into public.purchases(workspace_id,title,type,purchase_date) select id,state,'single',current_date from account;
insert into public.expenses(workspace_id,category_id,title,gross_amount,expense_date,status)
select id,gen_random_uuid(),state,1,current_date,'open' from account;
set local session_replication_role = origin;

-- Je Person: Abweichungen zwischen Sammel- und Einzelprüfung sowie sichtbare Kontozustände.
create temp table result(label text, differences bigint, purchases text, expenses text);
do $$
declare p record; d bigint; purchases text; expenses text;
begin
  for p in select * from person loop
    perform set_config('request.jwt.claims',json_build_object('sub',p.id,'role','authenticated')::text,true);
    set local role authenticated;
    select count(*) into d from account a where
      public.can_access_workspace(a.id) is distinct from (a.id = any(public.readable_workspace_ids()))
      or exists(select from unnest(array['inventory','finance','management']) area
        where (public.team_can_read_settings(a.id) or public.team_has_permission(a.id,area))
          is distinct from (a.id = any(public.team_readable_workspace_ids(array[area]))))
      or (public.team_can_read_settings(a.id) or public.team_has_permission(a.id,'inventory') or public.team_has_permission(a.id,'finance'))
        is distinct from (a.id = any(public.team_readable_workspace_ids(array['inventory','finance'])));
    select string_agg(a.state,',' order by a.state) into purchases from public.purchases x join account a on a.id=x.workspace_id;
    select string_agg(a.state,',' order by a.state) into expenses from public.expenses x join account a on a.id=x.workspace_id;
    reset role;
    insert into result values(p.label,d,purchases,expenses);
  end loop;
end;
$$;

select is((select sum(differences) from result),0::numeric,'Sammelprüfung und Einzelprüfung sind für alle Personen und Konten gleich');
select is((select purchases from result where label='owner'),'active,archived,free','Inhaber lesen Einkäufe gültiger und archivierter Konten');
select is((select purchases from result where label='accountant'),'active,archived,free','Steuerberater lesen Einkäufe');
select is((select purchases from result where label='default member'),null,'Mitarbeiter ohne Bereich lesen keine Einkäufe');
select is((select purchases from result where label='inventory'),'active,free','Bestandsfreigabe gilt nur in aktiven Konten');
select is((select expenses from result where label='inventory'),null,'Bestandsfreigabe öffnet keine Ausgaben');
select is((select expenses from result where label='finance'),'active,free','Finanzfreigabe öffnet Ausgaben');
select is((select coalesce(purchases,'')||coalesce(expenses,'') from result where label='stranger'),'','Fremde lesen nichts');

select function_privs_are('public','readable_workspace_ids',array[]::text[],'anon',array[]::text[],'Ohne Anmeldung kein Aufruf');
select function_privs_are('public','team_readable_workspace_ids',array['text[]'],'anon',array[]::text[],'Ohne Anmeldung kein Aufruf je Bereich');

-- Eine Regel mit zeilenweiser Rechteprüfung würde große Listen wieder in das Zeitlimit treiben.
select is((select string_agg(tablename||': '||policyname,', ' order by tablename) from pg_policies
  where schemaname='public' and cmd='SELECT' and qual ~ '(can_access_workspace|team_can_read_settings|team_has_permission)\('
    and tablename in ('sales','sale_lines','sale_cost_entries','sale_corrections','sale_line_lot_allocations','returns','inventory_items',
      'item_costs','item_media','stock_lots','stock_movements','stock_removals','purchases','purchase_lines','purchase_costs',
      'purchase_documents','catalog_products','catalog_product_media','catalog_product_groups','brands','sources','suppliers','listings',
      'listing_images','shipping_orders','invoices','invoice_items','expenses','expense_documents','bank_transactions','activity_logs')),
  null,'Große Listen rufen keine Rechtefunktion je Zeile auf');
select is((select count(*)::int from pg_policies where schemaname='public' and cmd='SELECT'
    and qual ~ '(= ANY \(\(? ?\( SELECT (public\.)?(team_)?readable_workspace_ids)'),58,
  'Alle umgestellten Regeln rufen die Sammelprüfung als eigene Unterabfrage auf');

select * from finish();
rollback;
