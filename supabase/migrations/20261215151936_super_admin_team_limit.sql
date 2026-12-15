-- Unbegrenzte Teamplätze bei Einladungen und Tarifwechseln im eigenen Konto des in platform_owners eingetragenen Super-Admins.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

SET check_function_bodies = false;

CREATE OR REPLACE FUNCTION public.account_subscription_team (
  p_actor uuid
)
  RETURNS jsonb
  LANGUAGE sql
  STABLE
  SET search_path TO ''
  AS $function$
  with owned as (
    select w.id from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
    where m.user_id=p_actor and m.role='owner' and w.archived_at is null
      and public.workspace_team_member_limit(w.id) is not null
  ), team as (
    select 'member:'||m.id as id,coalesce(nullif(btrim(p.full_name),''),p.email,'') as name,
      coalesce(p.email,'') as email,m.role,false as invitation
    from owned o join public.workspace_members m on m.workspace_id=o.id
      join public.profiles p on p.id=m.user_id
    union all
    select 'invitation:'||i.id,coalesce(i.email,p.full_name,'Flipbase-Nutzer'),coalesce(i.email,''),i.role,true
    from owned o join public.team_invitations i on i.workspace_id=o.id left join public.profiles p on p.id=i.invited_user_id
    where i.accepted_at is null and i.revoked_at is null and i.expires_at>now()
  )
  select jsonb_build_object('members',coalesce(jsonb_agg(team order by (role='owner') desc,invitation,name,id),'[]'))
  from team where (select count(*) from owned)=1;
$function$;

CREATE OR REPLACE FUNCTION public.apply_subscription_team_selection()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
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
  -- Ein mehrdeutiger Altbestand darf nie zur Entfernung im falschen Team führen.
  select w.id into v_workspace from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
    where m.user_id=new.account_id and m.role='owner' and w.archived_at is null
      and not exists(select 1 from public.workspace_members other
        join public.workspaces account on account.id=other.workspace_id
        where other.user_id=new.account_id and other.role='owner'
          and account.archived_at is null and account.id<>w.id)
    for update of w;
  if not found or public.workspace_team_member_limit(v_workspace) is null then return new; end if;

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

CREATE OR REPLACE FUNCTION public.check_team_invitation_capacity (
  p_invitation public.team_invitations
)
  RETURNS void
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
declare
  v_limit integer;
  v_removals jsonb;
  v_retained integer;
begin
  if p_invitation.role='accountant' then return; end if;
  v_limit := public.workspace_team_member_limit(p_invitation.workspace_id);
  if v_limit is null then return; end if;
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

CREATE OR REPLACE FUNCTION public.validate_subscription_team (
  p_actor     uuid,
  p_plan_key  text,
  p_removals  jsonb,
  p_downgrade boolean
)
  RETURNS void
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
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
    where m.user_id=p_actor and m.role='owner' and w.archived_at is null
      and public.workspace_team_member_limit(w.id) is not null;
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

CREATE OR REPLACE FUNCTION public.workspace_team_member_limit (
  p_workspace_id uuid
)
  RETURNS integer
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
begin
  -- null bedeutet unbegrenzt. Entscheidend ist der Kontoinhaber, auch beim Kontowechsel.
  if exists (
    select from public.workspace_members m join public.platform_owners o on o.user_id=m.user_id
    where m.workspace_id=p_workspace_id and m.role='owner'
  ) then return null; end if;

  return (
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
    where member.workspace_id = p_workspace_id and member.role = 'owner'
  );
end;
$function$;
