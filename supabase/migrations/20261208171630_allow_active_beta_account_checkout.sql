-- Aktive Beta-Lizenzen erlauben den kontoweiten Checkout bis zum Beta-Ende.

create or replace function public.account_beta_license (
  p_actor uuid
)
  returns jsonb
  language sql
  stable
  set search_path = ''
  as $function$
 with licenses as (select l.ends_at from public.workspace_members m join public.workspaces w on w.id=m.workspace_id
   join public.workspace_licenses l on l.workspace_id=w.id where m.user_id=p_actor and m.role='owner' and w.archived_at is null
   and l.access_source='beta' and l.status='active' and l.ended_at is null and public.workspace_access_is_valid(w.id))
 select jsonb_build_object('access',count(*)>0,'eligible',count(*)>0,
 'endsAt',case when count(ends_at)=count(*) then max(ends_at) end) from licenses;
$function$;
