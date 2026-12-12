-- Private Profilbilder: storage.buckets/objects und public.profiles.avatar_url.
-- Policies aus PostgreSQL-Schemavergleich; Bucketwerte und Kommentar aus dem Zielkatalog erzeugt.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('profile-avatars', 'profile-avatars', false, 5242880, array['image/png','image/jpeg','image/webp']) on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "Eigene Profilbilder hochladen"
on "storage"."objects"
as permissive
for insert
to authenticated
with check (((bucket_id = 'profile-avatars'::text) and (name ~ (('^'::text || (( select auth.uid() as uid))::text) || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'::text))));


create policy "Eigene Profilbilder lesen"
on "storage"."objects"
as permissive
for select
to authenticated
using (((bucket_id = 'profile-avatars'::text) and (name ~ (('^'::text || (( select auth.uid() as uid))::text) || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'::text))));


create policy "Ungenutzte eigene Profilbilder loeschen"
on "storage"."objects"
as permissive
for delete
to authenticated
using (((bucket_id = 'profile-avatars'::text) and (name ~ (('^'::text || (( select auth.uid() as uid))::text) || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'::text)) and (not (exists ( select 1
   from public.profiles
  where ((profiles.id = ( select auth.uid() as uid)) and (profiles.avatar_url = objects.name)))))));



comment on column public.profiles.avatar_url is 'Relativer Pfad zum eigenen Profilbild im privaten Bucket profile-avatars; null ohne Bild.';
