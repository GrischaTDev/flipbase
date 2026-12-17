import type { AbstractControl, ValidationErrors } from '@angular/forms';

const reservedNames = new Set(['admin', 'support', 'moderation', 'flipbase']);

export function validateCommunityName(control: AbstractControl<string>): ValidationErrors | null {
  const name = control.value.trim();
  const length = Array.from(name).length;
  if (length < 2 || length > 40 || /[@\p{Cc}]/u.test(name)) {
    return { displayName: 'Wähle einen Namen mit 2 bis 40 Zeichen ohne @ oder Steuerzeichen.' };
  }
  return reservedNames.has(name.toLowerCase())
    ? { displayName: 'Dieser Name ist für das Flipbase-Team reserviert.' }
    : null;
}

// Für Erwähnungen sind nur ASCII-Zeichen zulässig. Keine Konto- oder E-Mail-Daten ableiten.
export function communityHandle(name: string, retry: boolean): string {
  const stem = name
    .toLowerCase()
    .replaceAll('ß', 'ss')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);
  if (!retry && stem.length >= 3 && !reservedNames.has(stem)) return stem;
  const prefix = stem.slice(0, 17).replace(/_+$/g, '') || 'mitglied';
  return prefix + '_' + crypto.randomUUID().slice(0, 6);
}
