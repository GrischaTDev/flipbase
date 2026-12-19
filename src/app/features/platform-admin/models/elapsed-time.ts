/** Vergangene Zeit seit einem Zeitpunkt, zum Beispiel „vor 12 Sek.“. */
export function formatElapsedTime(timestamp: string, now: number): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(timestamp)) / 1000));
  if (!Number.isFinite(seconds)) return '–';
  if (seconds === 0) return 'Gerade eben';
  if (seconds < 60) return `vor ${seconds} Sek.`;
  if (seconds < 3600) return `vor ${Math.floor(seconds / 60)} Min.`;
  if (seconds < 86400) return `vor ${Math.floor(seconds / 3600)} Std.`;
  if (seconds < 172800) return 'Gestern';
  return `vor ${Math.floor(seconds / 86400)} Tagen`;
}
