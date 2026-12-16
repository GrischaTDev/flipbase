import type { BadgeTone } from '../../../shared/components/badge/badge.component';
import type { FeedbackKind, FeedbackStatus } from '../community-contracts';

export const feedbackKinds: Record<FeedbackKind, string> = { idea: 'Idee', bug: 'Bug' };
export const feedbackTones: Record<FeedbackStatus, BadgeTone> = {
  open: 'neutral',
  review: 'info',
  planned: 'info',
  working: 'info',
  done: 'success',
  declined: 'critical',
};

export function feedbackLabel(status: FeedbackStatus, kind: FeedbackKind): string {
  const labels: Record<FeedbackStatus, string> = {
    open: 'Offen',
    review: 'In Prüfung',
    planned: 'Geplant',
    working: 'In Arbeit',
    done: kind === 'idea' ? 'Umgesetzt' : 'Behoben',
    declined: 'Abgelehnt',
  };
  return labels[status];
}
