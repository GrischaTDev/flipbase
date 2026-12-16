import type { TemplateRef } from '@angular/core';
import type { BadgeTone } from '../../../shared/components/badge/badge.component';

/** Kontozustand, den der Kleiderschrank unter seinem Titel zeigt. */
export interface VintedWardrobeAccountStatus {
  /** Nur ein Zustand, der Aufmerksamkeit braucht; ein gesundes Konto hat keinen. */
  readonly problem: { readonly label: string; readonly tone: BadgeTone } | null;
  readonly intervalMinutes: number | null;
  readonly syncedAt: string | null;
}

/**
 * Daten, die die Vinted-Seite an den Kleiderschrank weiterreicht: Die Kontowerkzeuge bleiben
 * in der Vinted-Seite verdrahtet und erscheinen nur in der Chipreihe des Kleiderschranks.
 */
export interface VintedWardrobeHeaderData {
  readonly accountChips: TemplateRef<unknown> | null;
  readonly accountStatus: VintedWardrobeAccountStatus | null;
}

export function readVintedWardrobeHeaderData(value: unknown): VintedWardrobeHeaderData | null {
  if (!value || typeof value !== 'object' || !('accountChips' in value)) return null;
  return value as VintedWardrobeHeaderData;
}

/** „gerade eben“, „vor 3 Min“, „vor 2 Std“ oder ein Datum; kein Wert für die Zukunft. */
export function formatVintedSyncAge(syncedAt: string, now: number): string {
  const time = Date.parse(syncedAt);
  if (!Number.isFinite(time)) return '';
  const minutes = Math.floor(Math.max(0, now - time) / 60_000);
  if (minutes < 1) return 'gerade eben';
  if (minutes < 60) return `vor ${minutes} Min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `vor ${hours} Std`;
  const date = new Date(time);
  return `am ${String(date.getDate()).padStart(2, '0')}.${String(date.getMonth() + 1).padStart(2, '0')}.`;
}
