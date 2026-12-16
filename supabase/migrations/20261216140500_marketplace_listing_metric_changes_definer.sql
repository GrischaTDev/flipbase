-- Security definer verhindert die zeilenweise RLS-Auswertung auf marketplace_listing_metric_observations
-- (Statement-Timeout 57014 bei großen Konten / Teammitgliedern). Die Funktion prüft team_can_sell
-- und die Kontozugehörigkeit bereits explizit am Anfang und filtert strikt auf p_workspace_id/p_connection_id.
-- Migration unit 1: schema_changes
-- Transaction mode: transactional
-- Boundary reason: default

alter function public.marketplace_read_listing_metric_changes(uuid, uuid, integer) security definer;
