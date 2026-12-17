const berlin = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Berlin',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const day = 86_400_000;
export function berlinDate(value: string | Date = new Date()) {
  return berlin.format(typeof value === 'string' ? new Date(value) : value);
}
export function archiveYear(value: string | Date = new Date()) {
  return Number(berlinDate(value).slice(0, 4));
}
/** expiresAt ist die erste Sekunde nach Ablauf der Aufbewahrungsfrist. */
export function archiveLastDay(expiresAt: string) {
  return berlinDate(new Date(Date.parse(expiresAt) - 1))
    .split('-')
    .reverse()
    .join('.');
}
export function validUntil(value: string | null, today = berlinDate()) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = Date.parse(value);
  const diff = date - Date.parse(today);
  return diff >= 0 && diff <= 365 * day && new Date(date).toISOString().slice(0, 10) === value;
}
export function safeEvidenceImage(value: string) {
  if (!/^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(value))
    throw new Error('Das Bildformat kann nicht angezeigt werden.');
  return value;
}
