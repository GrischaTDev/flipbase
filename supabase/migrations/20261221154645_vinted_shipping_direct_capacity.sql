-- Versandscheine benötigen auch für die Anforderung und Nachprüfung keinen Chrome-Platz.
set local check_function_bodies = off;

create or replace function public.marketplace_browser_job_reads_directly (
  p_kind          text,
  p_job_id        text,
  p_workspace_id  uuid,
  p_connection_id uuid
)
  returns boolean
  language sql
  stable
  set search_path to ''
  as $function$
  select case when p_kind='sync' then not public.marketplace_connection_ip_ids(p_workspace_id,p_connection_id) @> array[0]::bigint[]
    when p_kind='account_action' then exists(
      select 1 from public.marketplace_account_actions a
      where a.workspace_id=p_workspace_id and a.connection_id=p_connection_id and a.public_id::text=p_job_id and (
        a.kind='shipping_label_request'
        or (a.kind='outcome_reconcile' and exists(
          select 1 from public.marketplace_account_actions parent where parent.public_id=a.reconciliation_action_id
            and parent.workspace_id=a.workspace_id and parent.connection_id=a.connection_id and parent.kind='shipping_label_request'))
        or (a.kind in ('conversations_read','listing_state_read') and not a.is_write
          and not public.marketplace_connection_ip_ids(p_workspace_id,p_connection_id) @> array[0]::bigint[])
      ))
    else false end;
$function$;
