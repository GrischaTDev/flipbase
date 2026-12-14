-- Tarifwechsel mit bestätigter Teamauswahl in account_subscription_changes.
-- Nur gewählte Zugänge in workspace_members und team_invitations enden zur bezahlten Folgeperiode.
-- Die Registrierung in auth.users und der Teambeitritt werden gemeinsam abgeschlossen.

create or replace function public.account_subscription_checkout_claim (
  p_actor       uuid,
  p_plan_key    text,
  p_addon_seats integer default 0
)
  returns public.cloud_beta_subscriptions
  language plpgsql
  set search_path to ''
  as $function$
declare booking public.cloud_beta_subscriptions; plan jsonb; total integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(91731,1);
  plan := public.account_subscription_plan(p_plan_key);
  if plan is null or p_addon_seats is null or p_addon_seats < 0 or p_addon_seats > 99998
    or not public.account_subscription_checkout_eligible(p_actor,p_plan_key) then
    raise exception 'Kein buchbarer Zugang' using errcode = '42501';
  end if;
  total := (plan->>'includedSeats')::integer + p_addon_seats;
  select * into booking from public.cloud_beta_subscriptions where account_id = p_actor for update;
  if booking.subscription_status = 'checkout_pending' then
    perform public.validate_subscription_team(p_actor,booking.plan_key,'[]',false);
    return booking;
  end if;
  if booking.id is not null and booking.subscription_status not in ('available','canceled','incomplete_expired') then
    raise exception 'Abo vorhanden' using errcode = '55000';
  end if;
  perform public.validate_subscription_team(p_actor,p_plan_key,'[]',false);
  if booking.id is not null and public.account_beta_used(booking.id) > 0 then
    raise exception 'Freigabe vorheriger Plätze ausstehend' using errcode = '55000';
  end if;
  if (select coalesce(sum(greatest(0,10-(select count(*) from public.marketplace_cloud_setups setup
    where setup.workspace_id = member.workspace_id and setup.state <> 'cancelled'
      and setup.cloud_subscription_id is distinct from booking.id))),0)
    from public.workspace_members member join public.workspaces workspace on workspace.id = member.workspace_id
    left join public.workspace_licenses license on license.workspace_id = workspace.id
    left join public.beta_applications application on application.id = license.beta_application_id
    where member.user_id = p_actor and member.role = 'owner' and workspace.archived_at is null
      and coalesce(license.status,'active') not in ('pending','suspended') and application.revoked_at is null) < total then
    raise exception 'Nicht genügend freie Plätze' using errcode = 'P0002';
  end if;
  insert into public.cloud_beta_subscriptions(account_id,seats,addon_seats,plan_key,subscription_status)
    values(p_actor,total,p_addon_seats,p_plan_key,'checkout_pending')
    on conflict(account_id) do update set seats = excluded.seats,addon_seats = excluded.addon_seats,
      plan_key = excluded.plan_key,subscription_status = excluded.subscription_status,
      checkout_attempt = gen_random_uuid(),attempt_started_at = now(),checkout_session_id = null,subscription_id = null,
      first_paid_at = coalesce(public.cloud_beta_subscriptions.first_paid_at,public.cloud_beta_subscriptions.paid_from),
      paid_from = null,paid_until = null,cancels_at = null,reconciled_at = null,period_credit_granted = null,
      scheduled_plan_key = null,revision = public.cloud_beta_subscriptions.revision+1
    returning * into booking;
  return booking;
end;
$function$;

create or replace function public.account_subscription_validate_quote (
  p_booking public.cloud_beta_subscriptions,
  p_details jsonb
)
  returns void
  language plpgsql
  set search_path to ''
  as $function$
declare additional integer; existing integer;
begin
  if p_details->>'kind' is distinct from 'addon' then
    perform public.account_subscription_validate_change(p_booking,p_details->>'targetPlanKey');
    perform public.validate_subscription_team(p_booking.account_id,p_details->>'targetPlanKey',
      coalesce(p_details->'teamRemovalIds','[]'),
      (public.account_subscription_plan(p_details->>'targetPlanKey')->>'rank')::integer
        < (public.account_subscription_plan(p_booking.plan_key)->>'rank')::integer);
    return;
  end if;
  if p_details ? 'teamRemovalIds' then raise exception 'team_selection_invalid' using errcode='P0001'; end if;
  if not public.account_subscription_checkout_eligible(p_booking.account_id,'standard') then
    raise exception 'Kein buchbarer Zugang' using errcode='42501';
  end if;
  if not public.account_beta_has_access(p_booking) or p_booking.subscription_status <> 'active'
    or p_booking.cancels_at is not null or p_booking.scheduled_plan_key is not null
    or p_details->>'targetPlanKey' is distinct from p_booking.plan_key then
    raise exception 'Zusatzplätze erfordern ein aktives Abo' using errcode = '55000';
  end if;
  additional := (p_details->>'additionalSeats')::integer;
  existing := public.account_cloud_addon_seats(p_booking);
  if (p_details->>'amountDueCents')::integer is distinct from additional * 999
    or (p_details->>'nextAmountCents')::integer is distinct from additional * 999
    or additional is null or additional not between 1 and 99999 - p_booking.seats - existing
    or (p_details->>'addonSeats')::integer is distinct from p_booking.addon_seats + existing + additional
    or p_booking.seats + existing + additional > public.account_beta_checkout_capacity(p_booking.account_id) then
    raise exception 'Zu wenige freie Cloud-Plätze für diese Buchung' using errcode = '55000';
  end if;
end;
$function$;

create or replace function public.workspace_team_member_limit (
  p_workspace_id uuid
)
  returns integer
  language sql
  stable
  security definer
  set search_path to ''
  as $function$
  select coalesce(max(least(
      public.account_team_member_limit(booking.plan_key),
      case when booking.scheduled_plan_key is not null then public.account_team_member_limit(booking.scheduled_plan_key) end,
      (select min(public.account_team_member_limit(c.details->>'targetPlanKey'))
        from public.account_subscription_changes c where c.booking_id=booking.id
          and c.status in ('processing','pending_payment','scheduled') and c.details ? 'targetPlanKey')
    ))
    filter (where public.account_beta_has_access(booking)), 1)
  from public.workspace_members as member
  join public.cloud_beta_subscriptions as booking on booking.account_id = member.user_id
  where member.workspace_id = p_workspace_id and member.role = 'owner';
$function$;

create function public.account_subscription_team (
  p_actor uuid
)
  returns jsonb
  language sql
  stable
  set search_path to ''
  as $function$
  with owned as (
    select w.id from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
    where m.user_id=p_actor and m.role='owner' and w.archived_at is null
  ), team as (
    select 'member:'||m.id as id,coalesce(nullif(btrim(p.full_name),''),p.email,'') as name,
      coalesce(p.email,'') as email,m.role,false as invitation
    from owned o join public.workspace_members m on m.workspace_id=o.id
      join public.profiles p on p.id=m.user_id
    union all
    select 'invitation:'||i.id,i.email,i.email,i.role,true
    from owned o join public.team_invitations i on i.workspace_id=o.id
    where i.accepted_at is null and i.revoked_at is null and i.expires_at>now()
  )
  select jsonb_build_object('members',coalesce(jsonb_agg(team order by (role='owner') desc,invitation,name,id),'[]'))
  from team where (select count(*) from owned)=1;
$function$;

create function public.validate_subscription_team (
  p_actor     uuid,
  p_plan_key  text,
  p_removals  jsonb,
  p_downgrade boolean
)
  returns void
  language plpgsql
  set search_path to ''
  as $function$
declare
  v_limit integer := public.account_team_member_limit(p_plan_key);
  v_required integer;
  v_selected integer;
  v_matched integer;
begin
  perform w.id from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
    where m.user_id=p_actor and m.role='owner' and w.archived_at is null
    order by w.id for update of w;
  if not found or not public.account_subscription_checkout_eligible(p_actor,'standard') then
    raise exception 'Kein buchbarer Zugang' using errcode='42501';
  end if;
  if jsonb_typeof(p_removals) is distinct from 'array' then
    raise exception 'team_selection_invalid' using errcode='P0001';
  end if;
  v_selected := jsonb_array_length(p_removals);
  select coalesce(max(public.workspace_team_member_count(w.id)-v_limit),0) into v_required
    from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
    where m.user_id=p_actor and m.role='owner' and w.archived_at is null;
  if v_selected=0 then
    if v_required>0 then
      raise exception 'team_limit_reached' using errcode='P0001',detail=v_limit::text;
    end if;
    return;
  end if;
  if p_downgrade is not true or v_required<>v_selected then
    raise exception 'team_selection_invalid' using errcode='P0001';
  end if;
  -- IDs werden nur einmal gezählt. Sie kennzeichnen die konkrete Mitgliedschaft,
  -- nicht den Nutzer. Eine erneute Einladung erzeugt deshalb keine alte Auswahl.
  select count(*) into v_matched
    from jsonb_array_elements(public.account_subscription_team(p_actor)->'members') as person
    where person->>'role' in ('member','admin') and p_removals ? (person->>'id');
  if v_matched<>v_selected then
    raise exception 'team_selection_invalid' using errcode='P0001';
  end if;
end;
$function$;

create function public.apply_subscription_team_selection()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare
  v_workspace uuid;
  v_removals jsonb := new.details->'teamRemovalIds';
begin
  if not exists(
    select 1 from public.account_subscription_credit_grants g
    join public.cloud_beta_subscriptions b on b.id=g.booking_id
    where b.subscription_id=new.details->>'subscriptionId'
      and g.period_start=(new.details->>'periodEnd')::timestamptz
      and g.stripe_invoice_id=new.invoice_id and g.booking_id=new.booking_id and g.kind='renewal'
      and g.plan_key=new.details->>'targetPlanKey'
      and (public.account_subscription_plan(g.plan_key)->>'rank')::integer
        < (public.account_subscription_plan(new.details->>'sourcePlanKey')->>'rank')::integer
  ) then return new; end if;
  select w.id into v_workspace from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
    where m.user_id=new.account_id and m.role='owner' and w.archived_at is null
    and public.account_subscription_active_workspaces(new.account_id)=1 for update of w;
  if not found then return new; end if;

  -- Nur den Kontozugang entfernen. Auth-Konto, persönliche Daten, Belege und
  -- Plattformrollen bleiben erhalten. Ausgeschiedene Personen werden nicht ersetzt.
  delete from public.workspace_members m
    where m.workspace_id=v_workspace and m.role in ('member','admin')
      and v_removals ? ('member:'||m.id);
  update public.team_invitations i set revoked_at=now()
    where i.workspace_id=v_workspace and i.role in ('member','admin')
      and i.accepted_at is null and i.revoked_at is null and i.expires_at>now()
      and v_removals ? ('invitation:'||i.id);
  return new;
end;
$function$;

create function public.check_team_invitation_capacity (
  p_invitation public.team_invitations
)
  returns void
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
declare
  v_limit integer;
  v_removals jsonb;
  v_retained integer;
begin
  if p_invitation.role='accountant' then return; end if;
  v_limit := public.workspace_team_member_limit(p_invitation.workspace_id);
  select c.details->'teamRemovalIds' into v_removals from public.account_subscription_changes c
    join public.workspace_members m on m.user_id=c.account_id and m.role='owner'
    where m.workspace_id=p_invitation.workspace_id and c.status in ('processing','pending_payment','scheduled');
  v_removals := coalesce(v_removals,'[]'::jsonb);
  select count(*) into v_retained from public.workspace_members m
    where m.workspace_id=p_invitation.workspace_id and m.role<>'accountant'
      and not (v_removals ? ('member:'||m.id));
  if v_removals ? ('invitation:'||p_invitation.id) or v_retained>=v_limit then
    raise exception 'team_limit_reached' using errcode='P0001',detail=v_limit::text;
  end if;
end;
$function$;

create or replace function public.inspect_team_invitation (
  p_token_hash text
)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path to ''
  as $function$
declare v_invitation public.team_invitations;
begin
  select * into v_invitation from public.team_invitations
    where token_hash = p_token_hash and accepted_at is null and revoked_at is null and expires_at > now();
  if v_invitation.id is null
    or not exists(select 1 from public.workspaces where id = v_invitation.workspace_id and archived_at is null)
    or not public.workspace_access_is_valid(v_invitation.workspace_id)
    or public.team_email_has_account(v_invitation.email) then
    raise exception 'team_invitation_invalid' using errcode = '22023';
  end if;
  perform public.check_team_invitation_capacity(v_invitation);
  return jsonb_build_object('atomic_acceptance',true,'workspace_id',v_invitation.workspace_id,
    'email', v_invitation.email, 'role', v_invitation.role,
    'expires_at', v_invitation.expires_at, 'inviter_name', public.team_inviter_name(v_invitation.invited_by),
    'existing_user_id', (select id from auth.users where lower(email) = v_invitation.email));
end;
$function$;

create or replace function public.accept_team_invitation (
  p_token_hash text,
  p_user_id    uuid
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_invitation public.team_invitations; v_workspace_id uuid;
begin
  -- Auch zwei Links aus unterschiedlichen Teams dürfen nur eine Mitgliedschaft ergeben.
  perform 1 from auth.users where id=p_user_id for update;
  select workspace_id into v_workspace_id from public.team_invitations where token_hash = p_token_hash;
  perform 1 from public.workspaces where id = v_workspace_id and archived_at is null for update;
  if not found or not public.workspace_access_is_valid(v_workspace_id) then
    raise exception 'team_invitation_invalid' using errcode = '22023';
  end if;
  select * into v_invitation from public.team_invitations
    where token_hash = p_token_hash and accepted_at is null and revoked_at is null and expires_at > now()
    for update;
  if v_invitation.id is null or v_workspace_id is null
    or not exists(select 1 from auth.users where id = p_user_id and lower(email) = v_invitation.email
      and email_confirmed_at is not null and nullif(encrypted_password, '') is not null)
    or exists(select 1 from public.workspace_members where user_id = p_user_id)
    or exists(select 1 from public.platform_operators where user_id = p_user_id) then
    raise exception 'team_invitation_invalid' using errcode = '22023';
  end if;
  perform public.check_team_invitation_capacity(v_invitation);
  insert into public.workspace_members(workspace_id, user_id, role)
    values (v_workspace_id, p_user_id, v_invitation.role);
  update public.team_invitations set accepted_at = now(), accepted_user_id = p_user_id
    where id = v_invitation.id;
  return jsonb_build_object('workspace_id', v_workspace_id);
end;
$function$;

create function public.finish_team_registration()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_hash text;
begin
  select raw_app_meta_data->>'team_invitation_hash' into v_hash from auth.users where id=new.id;
  if v_hash is null then return new; end if;
  perform public.accept_team_invitation(v_hash,new.id);
  update auth.users set raw_app_meta_data=raw_app_meta_data-'team_invitation_hash' where id=new.id;
  return new;
end;
$function$;

create or replace function public.revoke_team_invitation (
  p_invitation_id bigint
)
  returns void
  language plpgsql
  security definer
  set search_path to ''
  as $function$
declare v_workspace_id uuid;
begin
  select workspace_id into v_workspace_id from public.team_invitations
    where id = p_invitation_id and accepted_at is null and revoked_at is null;
  if v_workspace_id is null or not public.can_administer_workspace(v_workspace_id) then
    raise exception 'team_invitation_unavailable' using errcode = '42501';
  end if;
  update public.team_invitations set revoked_at = now() where id = p_invitation_id
    and accepted_at is null and revoked_at is null;
  if not found then raise exception 'team_invitation_unavailable' using errcode = '42501'; end if;
end;
$function$;

revoke all on function public.apply_subscription_team_selection() from public,anon,authenticated,service_role;

revoke all on function public.finish_team_registration() from public,anon,authenticated,service_role;

revoke all on function public.check_team_invitation_capacity(public.team_invitations)
  from public,anon,authenticated,service_role;

revoke all on function public.account_subscription_team(uuid),public.validate_subscription_team(uuid,text,jsonb,boolean)
  from public,anon,authenticated;

grant execute on function public.account_subscription_team(uuid),public.validate_subscription_team(uuid,text,jsonb,boolean)
  to service_role;

create constraint trigger finish_team_registration
  after insert or update of raw_app_meta_data on auth.users deferrable initially deferred
  for each row
  when (new.raw_app_meta_data ? 'team_invitation_hash'::text)
  execute function public.finish_team_registration();

create trigger apply_subscription_team_selection
  after update of status on public.account_subscription_changes
  for each row
  when (new.status = 'applied'::text and (old.status = any (array['scheduled'::text, 'processing'::text])) and jsonb_typeof(new.details -> 'teamRemovalIds'::text) = 'array'::text)
  execute function public.apply_subscription_team_selection();
