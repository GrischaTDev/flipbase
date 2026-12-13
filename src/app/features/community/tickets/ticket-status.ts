import type { BadgeTone } from '../../../shared/components/badge/badge.component';
import type { TicketStatus } from '../community-contracts';

export const ticketTones: Record<TicketStatus, BadgeTone> = {
  new: 'info',
  open: 'neutral',
  waiting: 'caution',
  solved: 'success',
};
const labels: Record<TicketStatus, string> = {
  new: 'Neu',
  open: 'Offen',
  waiting: 'Rückfrage',
  solved: 'Gelöst',
};

export function ticketLabel(status: TicketStatus, admin: boolean): string {
  return status === 'waiting' && !admin ? 'Du bist dran' : labels[status];
}
