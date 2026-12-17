import type { FeedbackActivity, FeedbackKind, FeedbackStatus } from '../community-contracts';
import { feedbackKinds, feedbackLabel, feedbackStatuses } from './feedback-status';

/** Ein Satz je Eintrag im Arbeitsplatz-Verlauf, z. B. „Du hast den Beitrag übernommen.“ */
export function feedbackActivityText(entry: FeedbackActivity, kind: FeedbackKind): string {
  const who = entry.mine ? 'Du' : entry.actor;
  const has = entry.mine ? 'hast' : 'hat';
  const status = feedbackStatuses.includes(entry.value as FeedbackStatus)
    ? feedbackLabel(entry.value as FeedbackStatus, kind)
    : '';
  switch (entry.kind) {
    case 'status':
      return `${who} ${has} den Status auf „${status}“ gesetzt.`;
    case 'answer':
      return entry.value === 'removed'
        ? `${who} ${has} die öffentliche Antwort entfernt.`
        : `${who} ${has} öffentlich geantwortet.`;
    case 'note':
      return `${who} ${has} eine interne Notiz geschrieben.`;
    case 'assign':
      return entry.value === 'release'
        ? `${who} ${has} die Zuständigkeit abgegeben.`
        : `${who} ${has} den Beitrag übernommen.`;
    case 'kind':
      return `${who} ${has} die Art auf „${feedbackKinds[entry.value === 'bug' ? 'bug' : 'idea']}“ geändert.`;
    case 'hide':
      return entry.value === 'hidden'
        ? `${who} ${has} den Beitrag ausgeblendet.`
        : `${who} ${has} den Beitrag wieder eingeblendet.`;
    case 'merge':
      return `${who} ${has} Beitrag #${entry.value} hierher zusammengeführt.`;
    case 'view':
      return `${who} ${has} den Beitrag angesehen.`;
  }
}
