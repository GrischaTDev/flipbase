const PREFIX = 'flipbase_notification_account:';

/** Zuletzt gewähltes Konto der Glocke; je Person getrennt, falls sich mehrere ein Gerät teilen. */
export function readNotificationAccount(userId: string | undefined): string {
  try {
    return (userId && localStorage.getItem(PREFIX + userId)) || 'all';
  } catch {
    return 'all';
  }
}

export function saveNotificationAccount(userId: string | undefined, accountId: string): void {
  if (!userId) return;
  try {
    localStorage.setItem(PREFIX + userId, accountId);
  } catch {
    // Bei gesperrtem Speicher gilt die Auswahl für die laufende Sitzung.
  }
}
