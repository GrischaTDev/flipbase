-- Private Änderungen der team_invitations an die Glocke und Ablehnungen an das Team melden.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

set check_function_bodies = false;

create function public.notify_team_invitation()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  as $function$
begin
  perform realtime.send('{}'::jsonb,'team_invitations_changed',
    'user:'||new.invited_user_id::text||':team_invitations',true);
  -- Beim Annehmen meldet bereits notify_team_access die neue Mitgliedschaft.
  if new.declined_at is not null then
    perform realtime.send('{}'::jsonb,'workspace_access_changed',
      'workspace:'||new.workspace_id::text||':access',true);
  end if;
  return null;
end;
$function$;

revoke all on function public.notify_team_invitation() from public,anon,authenticated;

grant all on function public.notify_team_invitation() to service_role;

create trigger notify_team_invitation
  after insert or update of accepted_at, revoked_at on public.team_invitations
  for each row
  when (new.invited_user_id is not null)
  execute function public.notify_team_invitation();

create policy "Eigene Teameinladungen empfangen" on realtime.messages for select to authenticated using (((extension = 'broadcast'::text) and (topic = ( select realtime.topic() as topic)) and (topic = (('user:'::text || (( select auth.uid() as uid))::text) || ':team_invitations'::text))));
