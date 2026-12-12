-- Private Profilbilder im eigenen Nutzerordner; neue Bilder ersetzen keine Originaldateien.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'profile-avatars',
  'profile-avatars',
  false,
  5242880,
  array['image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = 5242880,
    allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp'];

create policy "Eigene Profilbilder lesen"
on storage.objects for select to authenticated
using (
  bucket_id = 'profile-avatars'
  and name ~ (
    '^' || (select auth.uid())::text
    || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'
  )
);

create policy "Eigene Profilbilder hochladen"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'profile-avatars'
  and name ~ (
    '^' || (select auth.uid())::text
    || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'
  )
);

create policy "Ungenutzte eigene Profilbilder loeschen"
on storage.objects for delete to authenticated
using (
  bucket_id = 'profile-avatars'
  and name ~ (
    '^' || (select auth.uid())::text
    || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'
  )
  and not exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and avatar_url = name
  )
);

comment on column public.profiles.avatar_url is
  'Relativer Pfad zum eigenen Profilbild im privaten Bucket profile-avatars; null ohne Bild.';
