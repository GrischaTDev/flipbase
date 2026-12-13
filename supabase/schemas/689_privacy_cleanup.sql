-- Entkoppelt von Benutzeraktivität. Der Dienst fragt beim Start und stündlich
-- nach. Nur der erste erfolgreiche Versuch eines UTC-Tages zählt.
create function public.privacy_beta_cleanup()
returns void language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.beta_application_attempts where created_at<=now()-interval '24 hours';
  if now()<public.privacy_cutover()+interval '30 days' then return; end if;
  -- Aktive Arbeitsbereiche, Konten, Verträge und ungeklärte Rücknahmen sind
  -- ausdrücklich ausgenommen. Ihre Prüfung erfolgt im Beta-Bereich.
  delete from public.beta_registration_links l where least(l.consumed_at,l.revoked_at,l.expires_at)<=now()-interval '30 days'
    and not exists(select from public.beta_applications a where a.id=l.application_id and
      public.privacy_is_held('account',a.auth_user_id::text));
  delete from public.beta_lifecycle_operations o
    where o.status in ('succeeded','failed') and greatest(o.lease_expires_at,o.created_at)<=now()-interval '30 days'
      and not exists(select from public.beta_applications a where a.id=o.application_id and
        public.privacy_is_held('account',a.auth_user_id::text));
  delete from public.beta_applications a where a.status='rejected'
    and a.decided_at<=now()-interval '30 days' and a.auth_user_id is null and a.registered_at is null
    and a.withdrawal_status='not_requested' and a.rejection_email_status<>'sending'
    and not exists(select from public.workspace_licenses l where l.beta_application_id=a.id)
    and not exists(select from public.beta_lifecycle_operations o where o.application_id=a.id and o.status='processing');
end;
$$;

create function public.run_privacy_cleanup()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_day date:=(now() at time zone 'UTC')::date;
  v_case_id bigint;
begin
  if not pg_try_advisory_xact_lock(685,1) then return jsonb_build_object('ok',false); end if;
  if exists(select from public.privacy_schedule where (last_success at time zone 'UTC')::date=v_day) then
    return jsonb_build_object('ok',true,'skipped',true);
  end if;
  begin
    perform public.community_cleanup();
    perform public.privacy_beta_cleanup();
    for v_case_id in
      update public.privacy_requests set reminded_at=now()
        where closed_at is null and due_at<=now() and reminded_at is null returning id
    loop
      perform public.community_notify(null,'privacy_overdue','privacy_admin',v_case_id::text);
    end loop;
    delete from public.privacy_archives a where a.expires_at<=now() and not public.privacy_is_held('archive',a.id::text);
    with removed as (
      delete from public.privacy_requests r where r.closed_at<=now()-interval '90 days'
        and not public.privacy_is_held('account',r.subject_id::text) returning id
    )
    delete from public.community_notifications n using removed r
      where n.target in ('privacy','privacy_admin') and n.entity=r.id::text;
    delete from public.privacy_events where created_at<=now()-interval '90 days';
    delete from public.privacy_holds where least(released_at,until_at)<=now()-interval '90 days';
    insert into public.community_cleanup_runs(run_day) values(v_day) on conflict (run_day) do nothing;
    delete from public.community_cleanup_runs where run_day<v_day-6;
    update public.privacy_schedule set last_success=now(),failed_at=null where id=1;
    return jsonb_build_object('ok',true,'skipped',false);
  exception when others then
    -- Der Unterblock wird vollständig zurückgerollt. Keine Texte oder
    -- Fehlermeldungen aus Nutzerdaten in Monitor oder Worker-Protokoll ablegen.
    update public.privacy_schedule set failed_at=now() where id=1;
    return jsonb_build_object('ok',false,'code',sqlstate);
  end;
end;
$$;
revoke all on function public.privacy_beta_cleanup(),public.run_privacy_cleanup() from public,anon,authenticated,service_role;
grant execute on function public.run_privacy_cleanup() to service_role;
