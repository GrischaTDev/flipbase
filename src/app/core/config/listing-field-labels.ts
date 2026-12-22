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
  save_check_unavailable: 'Direktabgleich mit Vinted nicht möglich',
  save_item_mismatch: 'Vinted-Artikel weicht vom Auftrag ab',
};

export function listingSubmissionLabel(stage: string): string | undefined {
  return Object.hasOwn(listingSubmissionLabels, stage) ? listingSubmissionLabels[stage] : undefined;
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
