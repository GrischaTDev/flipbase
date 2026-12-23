export const listingFieldLabels: Readonly<Record<string, string>> = {
  title: 'Titel',
  description: 'Beschreibung',
  price: 'Verkaufspreis',
  currency: 'Währung',
  category: 'Kategorie',
  brand: 'Marke',
  size: 'Größe',
  condition: 'Zustand',
  color: 'Farben',
  material: 'Materialien',
  package: 'Paketgröße',
  photos: 'Fotos',
  ai_photo: 'Kennzeichnung für KI-Fotos',
  attributes: 'Weitere Artikelangaben',
  accessory_department: 'Zielgruppe',
  controls: 'Formularfelder',
  bump: 'Push-Option',
  height: 'Länge',
  shoulder_width: 'Schulterweite',
  isbn: 'ISBN',
  video_game_platform: 'Spielplattform',
  keyboard_layout: 'Tastaturlayout',
  computer_operating_system: 'Betriebssystem',
  computer_ram: 'Arbeitsspeicher',
  computer_storage_capacity: 'Speicherplatz',
  internal_memory_capacity: 'Interner Speicher',
  computer_cpu_line: 'Prozessor',
  video_game_ratings: 'Altersfreigabe',
  laptop_charger_included: 'Ladegerät enthalten',
  laptop_display_size: 'Bildschirmgröße',
  sim_lock: 'SIM-Lock',
  skirt_length: 'Rocklänge',
  form: 'Vinted-Formular',
};

export const listingCheckUnclearLabel = 'Abgleich unklar. Prüfe das Inserat bei Vinted.';

const listingSubmissionLabels: Readonly<Record<string, string>> = {
  photo_input_not_ready: 'Vinted-Fotoauswahl noch nicht bereit',
  photo_form_error: 'Vinted meldet einen Fehler im Fotobereich',
  photo_receipt_without_tile: 'Fotoupload bestätigt, aber keine neue Fotokachel erkannt',
  photo_download: 'Originalfoto konnte nicht geladen werden',
  photo_prepare: 'Foto konnte nicht vorbereitet werden',
  photo_upload: 'Fotoupload zu Vinted fehlgeschlagen',
  photo_preview: 'Vinted-Fotovorschau nicht bestätigt',
  photo_preview_grid: 'Vinted-Fotobereich hat sich unerwartet verändert',
  photo_preview_timeout_empty: 'Keine neue Fotokachel bei Vinted erkannt',
  photo_preview_timeout_url: 'Die Bildadresse der Vinted-Vorschau konnte nicht bestätigt werden',
  photo_preview_local: 'Nur eine lokale Fotovorschau sichtbar. Vinted-Upload unbestätigt',
  photo_upload_unseen: 'Nur eine Vorschau sichtbar. Kein Vinted-Fotoupload erkannt',
  photo_upload_pending: 'Keine rechtzeitige Bestätigung für den Vinted-Fotoupload',
  photo_upload_other_form: 'Die Anfrage des Vinted-Formulars ließ sich keinem Fotoupload zuordnen',
  photo_upload_rejected: 'Vinted hat den Fotoupload abgelehnt',
  photo_upload_network: 'Übertragung des Fotos zu Vinted unterbrochen',
  photo_upload_unverified: 'Die Vinted-Antwort konnte dem Foto nicht sicher zugeordnet werden',
  photo_preview_timeout_render: 'Vinted-Fotovorschau konnte nicht geladen werden',
  photo_preview_confirm: 'Vinted-Fotovorschau nach dem Upload nicht bestätigt',
  save_button_blocked: 'Absenden bei Vinted blockiert',
  save_click_unconfirmed: 'Unklar, ob das Formular abgesendet wurde',
  save_rejected: 'Vinted hat das Speichern abgelehnt',
  save_response_lost: 'Übertragung zu Vinted unterbrochen',
  save_missing_id: 'Vinted-Antwort ohne bestätigte Artikelnummer',
  save_check_missing: 'Inserat noch nicht in der Kleiderstange gefunden',
  save_check_unavailable: 'Direktabgleich mit Vinted ohne eindeutiges Ergebnis',
  save_item_mismatch: listingCheckUnclearLabel,
  save_mismatch_account: 'Das Vinted-Konto weicht vom Auftrag ab',
  save_mismatch_item: 'Vinted zeigt eine andere Artikelnummer',
  save_mismatch_title: 'Der Titel weicht bei Vinted ab',
  save_mismatch_description: 'Die Beschreibung weicht bei Vinted ab',
  save_mismatch_price: 'Der Verkaufspreis weicht bei Vinted ab',
  save_mismatch_currency: 'Die Währung weicht bei Vinted ab',
  save_mismatch_category: 'Die Kategorie weicht bei Vinted ab',
  save_mismatch_brand: 'Die Marke weicht bei Vinted ab',
  save_mismatch_size: 'Die Größe weicht bei Vinted ab',
  save_mismatch_condition: 'Der Zustand weicht bei Vinted ab',
  save_mismatch_accessory_department: 'Die Zielgruppe weicht bei Vinted ab',
  save_mismatch_package: 'Die Paketgröße weicht bei Vinted ab',
  save_mismatch_color: 'Die Farbangaben weichen bei Vinted ab',
  save_mismatch_material: 'Die Materialangaben weichen bei Vinted ab',
  save_mismatch_attributes: 'Weitere Artikelangaben weichen bei Vinted ab',
  save_mismatch_measurements: 'Die Maße weichen bei Vinted ab',
  save_mismatch_bump: 'Die Push-Option weicht bei Vinted ab',
  save_mismatch_ai_photo: 'Die Kennzeichnung für KI-Fotos weicht bei Vinted ab',
  save_mismatch_status: 'Der Inseratsstatus weicht bei Vinted ab',
  save_mismatch_photo_count: 'Die Anzahl der Fotos weicht bei Vinted ab',
  save_mismatch_photo_order: 'Die Reihenfolge der Fotos weicht bei Vinted ab',
  save_mismatch_photos: 'Die Fotos weichen bei Vinted ab',
  save_mismatch_controls: 'Die Vinted-Formularangaben ließen sich nicht bestätigen',
  save_mismatch_multiple: 'Mehrere Inserate kommen infrage. Prüfe sie bei Vinted.',
  save_mismatch_previous: 'Vinted zeigt die Artikelnummer des alten Inserats',
};

export function listingSubmissionLabel(stage: string): string | undefined {
  if (Object.hasOwn(listingSubmissionLabels, stage)) return listingSubmissionLabels[stage];
  return stage.startsWith('save_mismatch_') ? listingCheckUnclearLabel : undefined;
}

export function listingVerificationLabel(stage: string): string | undefined {
  if (stage === 'required_color') return 'Vinted verlangt eine Farbe für diese Kategorie';
  if (stage === 'required_material') return 'Vinted verlangt ein Material für diese Kategorie';
  if (stage === 'verify_controls') return 'Vinted-Formular konnte nicht vollständig gelesen werden';
  if (stage === 'verify_photos') return 'Vinted-Fotos stimmen nicht mit dem Upload überein';
  if (!/^(verify|invalid)_/.test(stage)) return undefined;
  const key = stage.slice(stage.indexOf('_') + 1);
  const label = Object.hasOwn(listingFieldLabels, key) ? listingFieldLabels[key] : undefined;
  if (label && stage.startsWith('invalid_')) return 'Vinted markiert „' + label + '“ als ungültig';
  return label ? 'Abweichung im Vinted-Formular bei „' + label + '“' : undefined;
}
