-- Live-Aktualisierung des Fehlerprotokolls und persönliche Lesemarken der Betreiber.
create table "public"."platform_error_reads" (
    "id" bigint generated always as identity not null,
    "operator_id" uuid not null,
    "event_id" bigint,
    "seen_at" timestamp with time zone not null default statement_timestamp()
      );


alter table "public"."platform_error_reads" enable row level security;

CREATE INDEX platform_error_reads_event ON public.platform_error_reads USING btree (event_id);

CREATE UNIQUE INDEX platform_error_reads_operator_id_event_id_key ON public.platform_error_reads USING btree (operator_id, event_id) NULLS NOT DISTINCT;

CREATE UNIQUE INDEX platform_error_reads_pkey ON public.platform_error_reads USING btree (id);

alter table "public"."platform_error_reads" add constraint "platform_error_reads_pkey" PRIMARY KEY using index "platform_error_reads_pkey";

alter table "public"."platform_error_reads" add constraint "platform_error_reads_event_id_fkey" FOREIGN KEY (event_id) REFERENCES public.platform_error_events(id) ON DELETE CASCADE not valid;

alter table "public"."platform_error_reads" validate constraint "platform_error_reads_event_id_fkey";

alter table "public"."platform_error_reads" add constraint "platform_error_reads_operator_id_event_id_key" UNIQUE using index "platform_error_reads_operator_id_event_id_key";

alter table "public"."platform_error_reads" add constraint "platform_error_reads_operator_id_fkey" FOREIGN KEY (operator_id) REFERENCES public.platform_operators(user_id) ON DELETE CASCADE not valid;

alter table "public"."platform_error_reads" validate constraint "platform_error_reads_operator_id_fkey";

set local check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.platform_error_mark_seen(p_ids bigint[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_operator uuid := auth.uid();
begin
  if not public.is_platform_operator() then raise exception 'Kein Betreiberzugriff' using errcode = '42501'; end if;
  insert into public.platform_error_reads(operator_id) values (v_operator) on conflict do nothing;
  if cardinality(p_ids)>0 then
    insert into public.platform_error_reads(operator_id,event_id)
      select v_operator,id from public.platform_error_events
      where id=any(p_ids) and occurred_at>=now()-interval '30 days'
      on conflict do nothing;
    if found then
      perform realtime.send('{}'::jsonb,'reads_changed','platform:errors:operator:'||v_operator::text,true);
    end if;
  end if;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.platform_notify_error_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform realtime.send('{}'::jsonb,'errors_changed','platform:errors:all',true);
  return null;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.platform_error_events_list(p_area text, p_before_id bigint DEFAULT NULL::bigint, p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_platform_operator() then raise exception 'Kein Betreiberzugriff' using errcode = '42501'; end if;
  if p_area not in ('all','vinted_sync','vinted_actions','kleinanzeigen','push','feed_bot','app') then raise exception 'Ungültiger Bereich' using errcode = '22023'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id',e.id,'occurredAt',e.occurred_at,'severity',e.severity,'source',e.source,'code',e.code,
      'area',e.area,'message',e.message,'accountLabel',e.account_label,'workspaceName',w.name,'userEmail',u.email,'referenceId',e.reference_id,
      'detail',case when j.state in ('confirmed','cancelled') then e.detail || jsonb_build_object('current_state',j.state) else e.detail end)
      order by e.occurred_at desc, e.id desc)
    from (select * from public.platform_error_events
      where (p_area='all' or area=p_area) and (p_before_id is null or (occurred_at,id) < (select cursor_event.occurred_at,cursor_event.id from public.platform_error_events cursor_event where cursor_event.id=p_before_id))
        and occurred_at >= now() - interval '30 days'
      order by occurred_at desc, id desc limit least(greatest(coalesce(p_limit,100),1),200)) e
    left join public.marketplace_listing_jobs j on e.source='marketplace_listing_jobs' and j.workspace_id=e.workspace_id
      and j.id=case when e.reference_id ~ '^[0-9]{1,18}$' then e.reference_id::bigint end
    left join public.workspaces w on w.id = e.workspace_id
    left join auth.users u on u.id = e.user_id), '[]'::jsonb);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.platform_error_events_summary()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_now timestamptz := statement_timestamp();
  v_start timestamptz;
begin
  if not public.is_platform_operator() then raise exception 'Kein Betreiberzugriff' using errcode = '42501'; end if;
  select seen_at into v_start from public.platform_error_reads where operator_id=auth.uid() and event_id is null;
  return coalesce((select jsonb_object_agg(s.area, jsonb_build_object('lastDay', s.last_day, 'errorsLastDay', s.errors_last_day, 'lastAt', s.last_at))
    from (select area,
        count(*) filter (where occurred_at > v_now - interval '24 hours') as last_day,
        count(*) filter (where severity = 'error' and occurred_at > v_now - interval '24 hours') as errors_last_day,
        max(occurred_at) as last_at
      from public.platform_error_events group by area) s), '{}'::jsonb)
    || jsonb_build_object('openApplications',(select count(*) from public.beta_applications where status='open'),
      'applicationsToday',(select count(*) from public.beta_applications where status='open'
        and created_at>=date_trunc('day',v_now,'Europe/Berlin')),
      'openTickets',(select count(*) from public.support_tickets where status in ('new','open','waiting')),
      'newTickets',(select count(*) from public.support_tickets where status='new'),
      'checkedAt',v_now,
      'hours',coalesce((select jsonb_agg(jsonb_build_object('bucket',b.bucket,'errors',b.errors,'warnings',b.warnings))
        from (select floor(extract(epoch from (v_now-occurred_at))/3600)::integer as bucket,
          count(*) filter (where severity='error') as errors, count(*) filter (where severity='warning') as warnings
          from public.platform_error_events where occurred_at>v_now-interval '24 hours' group by 1) b),'[]'::jsonb),
      'unseenIds',coalesce((select jsonb_agg(e.id order by e.occurred_at desc,e.id desc)
        from public.platform_error_events e where e.occurred_at>=v_start and e.occurred_at>=v_now-interval '30 days'
          and not exists (select 1 from public.platform_error_reads r where r.operator_id=auth.uid() and r.event_id=e.id)),'[]'::jsonb));
end;
$function$
;

grant select on table "public"."platform_error_reads" to "authenticated";


  create policy "Betreiber lesen eigene Lesemarken"
  on "public"."platform_error_reads"
  as permissive
  for select
  to authenticated
using (((operator_id = ( SELECT auth.uid() AS uid)) AND ( SELECT public.is_platform_operator() AS is_platform_operator)));


CREATE TRIGGER platform_notify_error_event AFTER INSERT ON public.platform_error_events FOR EACH STATEMENT EXECUTE FUNCTION public.platform_notify_error_event();


  create policy "Betreiber empfangen Hinweise zum Fehlerprotokoll"
  on "realtime"."messages"
  as permissive
  for select
  to authenticated
using (((extension = 'broadcast'::text) AND (topic = ( SELECT realtime.topic() AS topic)) AND ((private IS TRUE) OR ((event IS NULL) AND (payload IS NULL))) AND (topic = ANY (ARRAY['platform:errors:all'::text, ('platform:errors:operator:'::text || (( SELECT auth.uid() AS uid))::text)])) AND ( SELECT public.is_platform_operator() AS is_platform_operator)));

-- Vom Schema übernommene Rechte und Tabellenbeschreibung.
comment on table public.platform_error_reads is 'Persönliche Lesemarken im Systemzustand. Ein Eintrag ohne Ereignis legt den ersten Besuch fest.';
revoke all on public.platform_error_reads from public,anon,authenticated,service_role;
revoke all on sequence public.platform_error_reads_id_seq from public,anon,authenticated,service_role;
grant select on public.platform_error_reads to authenticated;
revoke all on function public.platform_error_mark_seen(bigint[]) from public,anon,service_role;
grant execute on function public.platform_error_mark_seen(bigint[]) to authenticated;
revoke all on function public.platform_notify_error_event() from public,anon,authenticated,service_role;
