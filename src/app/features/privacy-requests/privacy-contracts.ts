export const rights = {
  access: 'Auskunft',
  erase: 'Löschung',
  correct: 'Berichtigung',
  restrict: 'Einschränkung der Verarbeitung',
  object: 'Widerspruch',
  portability: 'Datenübertragbarkeit',
};
export type PrivacyRight = keyof typeof rights;
export const statuses = { open: 'Offen', processing: 'In Bearbeitung', closed: 'Abgeschlossen' };
export interface PrivacyCase {
  id: number;
  kind: PrivacyRight;
  subjectId: string;
  email: string;
  body: string;
  status: keyof typeof statuses;
  createdAt: string;
  dueAt: string;
  answer: string | null;
  closedAt: string | null;
  erasedAt: string | null;
}
export interface PrivacyPage<T> {
  items: T[];
  more: boolean;
}
export const holdTargets = {
  account: 'Konto',
  ticket: 'Ticket',
  post: 'Beitrag',
  report: 'Chatmeldung',
  archive: 'Archivbeleg',
};
export const holdReasons = {
  dispute: 'Rechtsstreit',
  restriction: 'Einschränkung der Verarbeitung',
  obligation: 'Aufbewahrungspflicht',
};
export interface HoldRequest {
  kind: keyof typeof holdTargets;
  entity: string;
  reason: keyof typeof holdReasons;
  untilAt: string;
}
export interface PrivacyHold extends HoldRequest {
  id: number;
}
export const recordKinds = {
  business: 'Geschäftsbrief · 6 Jahre',
  receipt: 'Buchungsbeleg · 8 Jahre',
};
export type RecordKind = keyof typeof recordKinds;
export interface PendingTicket {
  id: number;
  title: string;
  email: string;
  updatedAt: string;
  status: string;
}
export interface EvidenceMessage {
  id: number;
  body: string;
  staff: boolean;
  createdAt: string;
  imageId: string | null;
  archived: boolean;
  archiveKind: RecordKind | null;
  archiveYear: number | null;
  archivedImage: boolean;
}
export interface TicketEvidence {
  id: number;
  title: string;
  version: string;
  messages: EvidenceMessage[];
}
export interface ArchivedEvidence {
  id: number;
  ticketId: number;
  messageId: number;
  kind: RecordKind;
  createdAt: string;
  expiresAt: string;
  hasImage: boolean;
}
export interface ArchiveDocument {
  id: number;
  body: string;
  title: string;
  email: string;
  createdAt: string;
  staff: boolean;
  image: string | null;
}
export interface PendingReview {
  id: number;
  kind: 'open' | 'ban';
  dueAt: string;
}
export interface DeletionMonitor {
  lastRun: string | null;
  error: boolean;
  overdue: number;
  expiredInvites: number;
  unreviewed: number;
  reviews: PendingReview[];
}

interface Id {
  id: number;
}
interface Page {
  offset: number;
}
interface Success {
  ok: true;
}
interface CaseScope {
  admin: boolean;
}
interface TicketVersion {
  ticketId: number;
  version: string;
}
export interface PrivacyActions {
  list: [CaseScope & Page & { closed: boolean }, PrivacyPage<PrivacyCase>];
  get: [CaseScope & Id, PrivacyCase];
  create: [{ kind: PrivacyRight; body: string }, Id];
  process: [Id, Success];
  close: [Id & { answer: string }, Success];
  erase_community: [Id & { confirmation: string; verified: true }, Success];
  monitor: [Record<string, never>, DeletionMonitor];
  review: [Id & { basis: 'pending' | 'necessary' }, Success];
  holds: [Page, PrivacyPage<PrivacyHold>];
  hold: [HoldRequest, Success];
  release: [Id, Success];
  tickets: [Page & { ticketId?: number; subjectId?: string }, PrivacyPage<PendingTicket>];
  evidence: [{ ticketId: number }, TicketEvidence];
  evidence_image: [{ ticketId: number; messageId: number }, { image: string }];
  archive: [
    TicketVersion & { messageId: number; kind: RecordKind; year: number; includeImage: boolean },
    Success,
  ];
  classify: [TicketVersion, Success];
  archives: [Page, PrivacyPage<ArchivedEvidence>];
  document: [Id, ArchiveDocument];
}

export function optionsFor<T extends string>(labels: Record<T, string>) {
  return (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }));
}
export function positiveId(value: string | null): number | null {
  const id = Number(value);
  return value && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(id) ? id : null;
}
export function validBody(value: string) {
  const length = Array.from(value.trim()).length;
  return length >= 10 && length <= 2000;
}
