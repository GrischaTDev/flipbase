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
