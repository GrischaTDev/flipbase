/** Vinted liefert die Reputation als Anteil oder bereits auf der Fünferskala. */
export function vintedRatingScore(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value < 0) return null;
  return Math.min(5, value <= 1 ? value * 5 : value);
}
