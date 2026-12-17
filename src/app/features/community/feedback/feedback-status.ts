import type { BadgeTone } from '../../../shared/components/badge/badge.component';
import type { FeedbackKind, FeedbackStatus } from '../community-contracts';

export const feedbackKinds: Record<FeedbackKind, string> = { idea: 'Idee', bug: 'Bug' };
export const feedbackStatuses: readonly FeedbackStatus[] = [
  'open',
  'review',
  'planned',
  'working',
  'done',
  'declined',
];
export const feedbackTones: Record<FeedbackStatus, BadgeTone> = {
  open: 'neutral',
  review: 'info',
  planned: 'info',
  working: 'info',
  done: 'success',
  declined: 'critical',
};
/** Farbpunkt vor dem Statusnamen. Die Bedeutung trägt immer die Beschriftung. */
export const feedbackDots: Record<FeedbackStatus, string> = {
  open: 'bg-fb-text-muted',
  review: 'bg-account-blue-ink dark:bg-account-blue',
  planned: 'bg-account-violet-ink dark:bg-account-violet',
  working: 'bg-fb-brand',
  done: 'bg-fb-success',
  declined: 'bg-fb-critical',
};

export function feedbackLabel(status: FeedbackStatus, kind: FeedbackKind | null): string {
  const labels: Record<FeedbackStatus, string> = {
    open: 'Offen',
    review: 'In Prüfung',
    planned: 'Geplant',
    working: 'In Arbeit',
    done: kind === 'idea' ? 'Umgesetzt' : kind === 'bug' ? 'Behoben' : 'Erledigt',
    declined: 'Abgelehnt',
  };
  return labels[status];
}

const avatarColors = [
  'bg-account-blue text-account-blue-ink',
  'bg-fb-success-surface text-fb-success',
  'bg-account-violet text-account-violet-ink',
  'bg-account-teal text-account-teal-ink',
  'bg-fb-badge-brand text-fb-badge-on-brand',
];

/** Gleicher Name, gleiche Farbe. Beiträge enthalten bewusst keine Konto-ID. */
export function feedbackAvatarColor(name: string): string {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return avatarColors[hash % avatarColors.length];
}

export function feedbackInitials(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => Array.from(part)[0])
      .join('')
      .toLocaleUpperCase('de') || '?'
  );
}

const clock = new Intl.DateTimeFormat('de-DE', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Berlin',
});
const day = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'Europe/Berlin',
});

/** „Heute, 14:32 Uhr“, „Gestern, 09:15 Uhr“ oder „15.12.2026, 21:48 Uhr“. */
export function feedbackTime(value: string, now: Date): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const time = clock.format(date) + ' Uhr';
  const today = day.format(now);
  const yesterday = day.format(new Date(now.getTime() - 86_400_000));
  const label = day.format(date);
  if (label === today) return 'Heute, ' + time;
  if (label === yesterday) return 'Gestern, ' + time;
  return label + ', ' + time;
}
