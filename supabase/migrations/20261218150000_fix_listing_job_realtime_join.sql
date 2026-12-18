-- Zweck: Kontoverwalter dürfen dem privaten Kanal für den Stand ihrer Inserataufträge wieder beitreten.
-- Betroffen: Leserecht "Kontoverwalter empfangen Inserataufträge" auf realtime.messages; keine Tabellen oder Daten.
-- Realtime legt für die Beitrittsprüfung eine leere Zeile ohne Private-Kennzeichnung an. Die bisherige
-- Regel verlangte die Kennzeichnung auch dort und lehnte deshalb jeden Beitritt ab.
alter policy "Kontoverwalter empfangen Inserataufträge" on realtime.messages
using (extension='broadcast' and topic=(select realtime.topic())
  and (private is true or (event is null and payload is null)) and exists (
  select 1 from public.marketplace_listing_drafts d
  where realtime.messages.topic='workspace:'||d.workspace_id::text||':marketplace_listing:'||d.id::text
    and public.marketplace_can_manage(d.workspace_id)
));
