-- Zugriffe auf Firmenlogos, Einkaufs- und Ausgabenbelege in storage.objects auf freigegebene Bereiche begrenzen.
CREATE POLICY "Unternehmensunterlagen schützen" ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated USING (((bucket_id <> ALL (ARRAY['company-assets'::text, 'purchase-documents'::text, 'expense-documents'::text])) OR (NOT (EXISTS ( SELECT 1
   FROM public.workspace_members m
  WHERE ((m.user_id = ( SELECT auth.uid() AS uid)) AND (m.role = 'member'::text) AND ((m.workspace_id)::text = ANY (string_to_array(lower(objects.name), '/'::text))) AND (NOT public.team_has_permission(m.workspace_id,
        CASE objects.bucket_id
            WHEN 'purchase-documents'::text THEN 'inventory'::text
            WHEN 'expense-documents'::text THEN 'finance'::text
            ELSE 'management'::text
        END))))))));
