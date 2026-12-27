-- Unveränderliche Unternehmensdaten neuer Rechnungen, Gutschriften und Eigenbelege.
-- Bestehende Rechnungen, Retouren und PDFs werden ausdrücklich nicht umgeschrieben.

alter table public.returns add column credit_note_snapshot jsonb;
alter table public.purchase_documents add column company_snapshot jsonb;
comment on column public.returns.credit_note_snapshot is
  'Absender, Käufer und Steuerhinweis bei der Retourenbuchung; Originalrechnung hat Vorrang.';
comment on column public.purchase_documents.company_snapshot is
  'Im erzeugten Eigenbeleg verwendete Unternehmensdaten; historische Belege bleiben null.';

create or replace function public.company_document_party(p_workspace_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_profile public.workspace_company_profiles;
  v_tax_mode text;
  v_missing jsonb := '[]'::jsonb;
begin
  select * into v_profile from public.workspace_company_profiles
    where workspace_id = p_workspace_id;
  select tax_mode into v_tax_mode from public.workspaces where id = p_workspace_id;
  if nullif(btrim(v_profile.legal_name), '') is null then v_missing := v_missing || '["legalName"]'::jsonb; end if;
  if nullif(btrim(v_profile.street), '') is null then v_missing := v_missing || '["street"]'::jsonb; end if;
  if nullif(btrim(v_profile.house_number), '') is null then v_missing := v_missing || '["houseNumber"]'::jsonb; end if;
  if nullif(btrim(v_profile.postal_code), '') is null then v_missing := v_missing || '["postalCode"]'::jsonb; end if;
  if nullif(btrim(v_profile.city), '') is null then v_missing := v_missing || '["city"]'::jsonb; end if;
  if nullif(btrim(v_profile.country_code), '') is null then v_missing := v_missing || '["countryCode"]'::jsonb; end if;
  if v_tax_mode is null or v_tax_mode not in ('diff_25a', 'kleinunternehmer_19', 'regular_19') then v_missing := v_missing || '["taxMode"]'::jsonb; end if;
  if nullif(btrim(v_profile.tax_number), '') is null and nullif(btrim(v_profile.vat_id), '') is null then v_missing := v_missing || '["taxIdentifier"]'::jsonb; end if;
  if jsonb_array_length(v_missing) > 0 then
    raise exception using message = 'company_profile_incomplete', detail = v_missing::text;
  end if;
  return jsonb_strip_nulls(jsonb_build_object(
    'name', v_profile.legal_name, 'company', v_profile.company_name,
    'street', v_profile.street || ' ' || v_profile.house_number,
    'postalCode', v_profile.postal_code, 'city', v_profile.city, 'country', v_profile.country_code,
    'email', v_profile.email, 'phone', v_profile.phone, 'taxId', v_profile.tax_number,
    'vatId', v_profile.vat_id, 'iban', v_profile.iban, 'bic', v_profile.bic,
    'bankName', v_profile.bank_name, 'logoPath', v_profile.logo_path
  ));
end;
$$;
revoke all on function public.company_document_party(uuid) from public, anon, authenticated, service_role;

create or replace function public.capture_invoice_company()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.seller is distinct from old.seller or new.workspace_id is distinct from old.workspace_id then
      raise exception 'Der gespeicherte Rechnungsabsender darf nicht geändert werden.';
    end if;
  else
    new.seller := public.company_document_party(new.workspace_id);
    if new.store_order_id is not null then
      select tax_mode into new.tax_mode from public.workspaces where id = new.workspace_id;
      new.tax_clause := case new.tax_mode
        when 'regular_19' then 'Der Gesamtbetrag enthält die gesetzliche Umsatzsteuer in Höhe von 19%.'
        when 'kleinunternehmer_19' then 'Gemäß § 19 UStG wird keine Umsatzsteuer berechnet (Kleinunternehmerstatus).'
        else 'Sonderregelung für Gebrauchtgegenstände nach § 25a UStG (Differenzbesteuerung). Ein gesonderter Ausweis der Umsatzsteuer erfolgt nicht.' end;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.capture_invoice_company() from public, anon, authenticated, service_role;
create trigger capture_invoice_company before insert or update on public.invoices
  for each row execute function public.capture_invoice_company();

create or replace function public.capture_return_company()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_original public.invoices;
  v_seller jsonb;
  v_tax_mode text;
  v_tax_mode_count integer;
begin
  if tg_op = 'UPDATE' then
    if new.credit_note_snapshot is distinct from old.credit_note_snapshot
      or new.workspace_id is distinct from old.workspace_id or new.sale_id is distinct from old.sale_id then
      raise exception 'Die gespeicherten Gutschriftdaten dürfen nicht geändert werden.';
    end if;
    return new;
  end if;
  select * into v_original from public.invoices
    where workspace_id = new.workspace_id and sale_id = new.sale_id;
  if found then
    if nullif(v_original.seller ->> 'name', '') is null then
      new.credit_note_snapshot := null;
    else
      new.credit_note_snapshot := jsonb_build_object(
        'seller', v_original.seller, 'buyer', v_original.buyer,
        'taxMode', v_original.tax_mode, 'taxClause', coalesce(v_original.tax_clause, ''),
        'originalInvoiceNumber', v_original.invoice_number
      );
    end if;
  else
    begin
      v_seller := public.company_document_party(new.workspace_id);
    exception when raise_exception then
      if sqlerrm <> 'company_profile_incomplete' then raise; end if;
      -- Die Erstattung bleibt möglich; ohne vollständige Stammdaten kein Gutschriftbeleg.
      new.credit_note_snapshot := null;
      return new;
    end;
    select count(distinct tax_mode), min(tax_mode) into v_tax_mode_count, v_tax_mode
      from public.sale_lines where workspace_id = new.workspace_id and sale_id = new.sale_id;
    if v_tax_mode_count <> 1 then
      -- Fehlende oder gemischte historische Steuerarten dürfen nicht durch heutige Vorgaben ersetzt werden.
      new.credit_note_snapshot := null;
      return new;
    end if;
    new.credit_note_snapshot := jsonb_build_object(
      'seller', v_seller,
      'buyer', jsonb_build_object('name', coalesce(new.buyer_name, 'Kunde'), 'street', '', 'postalCode', '', 'city', '', 'country', ''),
      'taxMode', v_tax_mode,
      'taxClause', case v_tax_mode
        when 'regular_19' then 'Der Gesamtbetrag enthält die gesetzliche Umsatzsteuer in Höhe von 19%.'
        when 'kleinunternehmer_19' then 'Gemäß § 19 UStG wird keine Umsatzsteuer berechnet (Kleinunternehmerstatus).'
        else 'Sonderregelung für Gebrauchtgegenstände nach § 25a UStG (Differenzbesteuerung). Ein gesonderter Ausweis der Umsatzsteuer erfolgt nicht.' end,
      'originalInvoiceNumber', null
    );
  end if;
  return new;
end;
$$;
revoke all on function public.capture_return_company() from public, anon, authenticated, service_role;
create trigger capture_return_company before insert or update on public.returns
  for each row execute function public.capture_return_company();

create or replace function public.check_self_receipt_company()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.company_snapshot is distinct from old.company_snapshot
      or new.workspace_id is distinct from old.workspace_id
      or new.document_type is distinct from old.document_type
      or new.purchase_id is distinct from old.purchase_id
      or new.storage_path is distinct from old.storage_path then
      raise exception 'Die gespeicherten Eigenbelegdaten dürfen nicht geändert werden.';
    end if;
  elsif new.document_type = 'self_receipt' then
    if new.company_snapshot is distinct from public.company_document_party(new.workspace_id) then
      raise exception 'Die Unternehmensdaten wurden geändert. Bitte erstelle den Eigenbeleg erneut.';
    end if;
  elsif new.company_snapshot is not null then
    raise exception 'Ein Unternehmenssnapshot ist nur für Eigenbelege zulässig.';
  end if;
  return new;
end;
$$;
revoke all on function public.check_self_receipt_company() from public, anon, authenticated, service_role;
create trigger check_self_receipt_company before insert or update on public.purchase_documents
  for each row execute function public.check_self_receipt_company();
