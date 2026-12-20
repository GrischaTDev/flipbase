-- Hilfeseite: Fragen und Antworten nach Kategorie und Position in public.support_faqs.
create table public.support_faqs (
    id bigint generated always as identity primary key,
    category text not null check (char_length(category) between 1 and 60 and category ~ '[^[:space:]]'),
    question text not null check (char_length(question) between 1 and 180 and question ~ '[^[:space:]]'),
    answer text not null check (char_length(answer) between 1 and 4000 and answer ~ '[^[:space:]]'),
    position integer not null default 1 check (position between 1 and 9999)
);

comment on table public.support_faqs is 'Häufige Fragen für alle angemeldeten Personen, gepflegt durch die Plattformadministration.';

alter table public.support_faqs enable row level security;
revoke all on table public.support_faqs from public, anon, authenticated;
grant select, insert, update on table public.support_faqs to authenticated;

create policy "Signed-in users can read support FAQs"
    on public.support_faqs for select to authenticated
    using (true);

create policy "Platform operators can add support FAQs"
    on public.support_faqs for insert to authenticated
    with check ((select public.is_platform_operator()));

create policy "Platform operators can edit support FAQs"
    on public.support_faqs for update to authenticated
    using ((select public.is_platform_operator()))
    with check ((select public.is_platform_operator()));
