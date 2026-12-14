-- Öffentlich innerhalb von Flipbase, je Konto eine Stimme. Meldungen bleiben beim Team.
create table public.feedback_posts (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('bug','idea')),
  title text not null check(char_length(title) between 1 and 100),
  body text not null check(char_length(body) between 1 and 2000),
  status text not null default 'open' check(status in ('open','review','planned','working','done','declined')),
  answer text check(char_length(answer)<=2000),
  hidden boolean not null default false,
  merged_into bigint references public.feedback_posts(id),
  check (merged_into is null or merged_into<>id)
);
comment on table public.feedback_posts is 'Fehler und Ideen, mit optionaler Teamantwort und Verweis bei Dubletten.';
create index feedback_authors on public.feedback_posts(user_id);
create index feedback_merges on public.feedback_posts(merged_into);

create table public.feedback_votes (
  id bigint generated always as identity primary key,
  post_id bigint not null references public.feedback_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  unique(post_id,user_id)
);
comment on table public.feedback_votes is 'Interessenten je Beitrag, öffentlich ist nur die Summe.';
create index feedback_voters on public.feedback_votes(user_id);

create table public.feedback_reports (
  id bigint generated always as identity primary key,
  post_id bigint not null references public.feedback_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  body text not null check(char_length(body) between 1 and 2000),
  unique(post_id,user_id)
);
comment on table public.feedback_reports is 'Offene Meldungen zu sichtbaren Beiträgen.';
create index feedback_reporters on public.feedback_reports(user_id);
alter table public.feedback_posts enable row level security;
alter table public.feedback_votes enable row level security;
alter table public.feedback_reports enable row level security;
revoke all on public.feedback_posts,public.feedback_votes,public.feedback_reports from public,anon,authenticated;
revoke all on sequence
  public.feedback_posts_id_seq,
  public.feedback_votes_id_seq,
  public.feedback_reports_id_seq
from public, anon, authenticated;
create policy "Sichtbare Beiträge" on public.feedback_posts for select to authenticated using (not hidden and merged_into is null);
create policy "Eigene Stimmen" on public.feedback_votes for select to authenticated using (user_id=(select auth.uid()));
create policy "Eigene Beitragsmeldungen" on public.feedback_reports for select to authenticated using (user_id=(select auth.uid()));

create function public.community_post(p_post public.feedback_posts,p_admin boolean)
returns jsonb language sql stable security invoker set search_path = '' as $$
 select jsonb_build_object('id',p_post.id,'title',p_post.title,'body',p_post.body,'kind',p_post.kind,
   'author',coalesce(public.community_person(p_post.user_id)->>'name','Ehemaliges Mitglied'),
   'status',p_post.status,'answer',p_post.answer,'hidden',p_post.hidden,'createdAt',p_post.created_at,
   'votes',(select count(*) from public.feedback_votes where post_id=p_post.id),
   'voted',exists(select 1 from public.feedback_votes where post_id=p_post.id and user_id=auth.uid()),
   'reported',exists(select 1 from public.feedback_reports where post_id=p_post.id and (p_admin or user_id=auth.uid())),
   'reports',case when p_admin then (select coalesce(jsonb_agg(r.body),'[]') from public.feedback_reports r where r.post_id=p_post.id) else '[]'::jsonb end);
$$;

create function public.community_feedback_request(p_action text,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_user uuid:=auth.uid();
  v_admin boolean:=coalesce((p_payload->>'admin')::boolean,false);
  v_post public.feedback_posts;
  v_id bigint:=(p_payload->>'id')::bigint;
  v_into bigint:=(p_payload->>'into')::bigint;
  v_kind text:=coalesce(p_payload->>'kind','all');
  v_query text:=lower(btrim(coalesce(p_payload->>'query','')));
  v_rows jsonb;
  v_result jsonb;
  v_recipient uuid;
begin
  if v_admin and not ('feedback'=any(public.platform_permissions((select auth.uid())))) then raise exception 'Keine Berechtigung.'; end if;
  if p_action='feedback_list' then
    select coalesce(jsonb_agg(public.community_post(q.p,v_admin)),'[]') into v_rows from (
      select p from public.feedback_posts p where p.merged_into is null
      and (case when v_admin and v_kind='hidden' then p.hidden
         when v_admin and v_kind='reported' then exists(select 1 from public.feedback_reports r where r.post_id=p.id)
         else not p.hidden and v_kind in ('all',p.kind) end)
      and strpos(lower(concat_ws(' ',p.title,p.body,'#'||p.id)),v_query)>0
      order by case when p_payload->>'sort'='votes' then (select count(*) from public.feedback_votes v where v.post_id=p.id) end desc,p.id desc
      limit 41 offset greatest(0,(p_payload->>'offset')::integer)
    ) q;
    return jsonb_build_object('items',v_rows-40,'more',jsonb_array_length(v_rows)>40);
  elsif p_action='feedback_create' then
    if public.community_person(v_user) is null then raise exception 'Bitte wähle zuerst deinen Community-Namen.'; end if;
    perform public.community_limit('feedback_new',10,3600);
    insert into public.feedback_posts(user_id,title,body,kind)
      values(v_user,btrim(p_payload->>'title'),btrim(p_payload->>'body'),v_kind) returning id into v_id;
    perform public.community_notify(null,'post','feedback_admin',v_id::text);
    v_result:=to_jsonb(v_id);
  else
    if p_action='feedback_merge' and v_admin then
      perform pg_advisory_xact_lock(hashtextextended('community_feedback_merge',0));
    end if;
    select * into v_post from public.feedback_posts p where p.id=v_id and (v_admin or not p.hidden) for update;
    if not found then raise exception 'Beitrag nicht verfügbar.'; end if;
    if v_post.merged_into is not null then
      if p_action<>'feedback_get' then raise exception 'Dieser Beitrag wurde zusammengeführt. Öffne ihn erneut.'; end if;
      select * into v_post from public.feedback_posts p where p.id=v_post.merged_into and (v_admin or not p.hidden);
      if not found then raise exception 'Beitrag nicht verfügbar.'; end if;
    end if;
    if p_action='feedback_get' then return public.community_post(v_post,v_admin); end if;
    if p_action='feedback_vote' and not v_post.hidden then
      perform public.community_limit('feedback_vote',60,60);
      if (p_payload->>'voted')::boolean then
        insert into public.feedback_votes(post_id,user_id) values(v_id,v_user) on conflict do nothing;
      else
        delete from public.feedback_votes where post_id=v_id and user_id=v_user;
      end if;
      v_result:=public.community_post(v_post,v_admin);
    elsif p_action='feedback_report' and not v_post.hidden then
      perform public.community_limit('feedback_report',12,3600);
      insert into public.feedback_reports(post_id,user_id,body) values(v_id,v_user,btrim(p_payload->>'body'))
        on conflict(post_id,user_id) do update set body=excluded.body;
      perform public.community_notify(null,'post_report','feedback_admin',v_id::text);
      return null;
    elsif v_admin and p_action='feedback_update' then
      update public.feedback_posts set status=p_payload->>'status',answer=nullif(btrim(p_payload->>'answer'),''),
        hidden=(p_payload->>'hidden')::boolean where id=v_id;
      delete from public.feedback_reports where post_id=v_id;
      if not (p_payload->>'hidden')::boolean and (v_post.status is distinct from p_payload->>'status'
         or v_post.answer is distinct from nullif(btrim(p_payload->>'answer'),'')) then
        for v_recipient in select user_id from public.feedback_votes where post_id=v_id union select v_post.user_id loop
          if v_recipient is not null then
            perform public.community_notify(v_recipient,'post_change','feedback',v_id::text);
          end if;
        end loop;
      end if;
    elsif v_admin and p_action='feedback_merge' then
      perform 1 from public.feedback_posts where id=v_into and id<>v_id and not hidden and kind=v_post.kind and merged_into is null for update;
      if not found or v_post.hidden then raise exception 'Wähle einen anderen sichtbaren Beitrag derselben Art.'; end if;
      insert into public.feedback_votes(post_id,user_id)
        select v_into,user_id from public.feedback_votes where post_id=v_id on conflict do nothing;
      delete from public.feedback_votes where post_id=v_id;
      delete from public.feedback_reports where post_id=v_id;
      update public.feedback_posts set merged_into=v_into where id=v_id or merged_into=v_id;
      if v_post.user_id is not null then perform public.community_notify(v_post.user_id,'post_change','feedback',v_into::text); end if;
    else raise exception 'Unzulässige Beitragsaktion.';
    end if;
  end if;
  perform realtime.send('{}'::jsonb,'community_changed','community:feedback:board',true);
  return v_result;
end;
$$;
revoke all on function public.community_post(public.feedback_posts,boolean),
  public.community_feedback_request(text,jsonb) from public,anon,authenticated;
