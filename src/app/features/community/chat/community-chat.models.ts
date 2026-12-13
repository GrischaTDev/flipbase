import type { CommunityPerson } from '../community-contracts';

export interface ChatQuote {
  readonly id: number;
  readonly author: CommunityPerson;
  readonly body: string;
}

export interface ChatMessage extends ChatQuote {
  readonly createdAt: string;
  readonly reply: ChatQuote | null;
  readonly mentions: readonly CommunityPerson[];
}

export interface DirectConversation {
  readonly peer: CommunityPerson;
  readonly status: 'new' | 'incoming' | 'outgoing' | 'active' | 'declined' | 'unavailable';
  readonly blocked: boolean;
  readonly unread: boolean;
  readonly updatedAt: string | null;
}

export interface ChatRestriction {
  readonly id: number;
  readonly kind: 'warn' | 'mute' | 'ban';
  readonly reason: string;
  readonly createdAt: string;
  readonly endsAt: string | null;
  readonly caseId: number;
}

export interface ChatWindow {
  readonly beforeId?: number;
  readonly afterId?: number;
  readonly aroundId?: number;
}

export interface ChatPage {
  readonly access: 'paid' | 'unpaid' | 'banned';
  readonly restriction: ChatRestriction | null;
  readonly peer: CommunityPerson | null;
  readonly direct: DirectConversation | null;
  readonly people: readonly CommunityPerson[];
  readonly chats: readonly DirectConversation[];
  readonly messages: readonly ChatMessage[];
  readonly hasOlder: boolean;
  readonly hasNewer: boolean;
}

export interface ChatDraft {
  readonly body: string;
  readonly reply: ChatQuote | null;
  readonly mentions: readonly CommunityPerson[];
  readonly clientId: string;
}

export type ContactAction = 'accept' | 'decline' | 'block' | 'unblock';
export type MessageAction = 'mention' | 'direct' | 'reply' | 'report' | 'review' | 'copy';

export interface ChatMenu {
  readonly message: ChatMessage;
  readonly anchor: HTMLElement;
  readonly x: number;
  readonly y: number;
}

export type ReportStatus = 'new' | 'decided' | 'dismissed';
export type DecisionAction = 'dismiss' | 'warn' | 'mute' | 'ban' | 'revoke';

export interface ChatReport {
  readonly id: number;
  readonly author: CommunityPerson;
  readonly reporter: CommunityPerson;
  readonly reason: string;
  readonly body: string;
  readonly private: boolean;
  readonly createdAt: string;
  readonly message: ChatMessage;
  readonly status: ReportStatus;
  readonly decision: DecisionAction | null;
  readonly note: string | null;
  readonly restriction: ChatRestriction | null;
  readonly reportCount: number;
  readonly notes?: readonly Pick<ChatReport, 'reporter' | 'reason' | 'body' | 'createdAt'>[];
}

export interface ReportReview {
  readonly report: ChatReport;
  readonly messages: readonly ChatMessage[];
  readonly hasOlder: boolean;
}

export interface ReportsPage {
  readonly reports: readonly ChatReport[];
  readonly hasOlder: boolean;
  readonly count: number;
}

export const reportStatuses: Record<ReportStatus, string> = {
  new: 'Neu',
  decided: 'Entschieden',
  dismissed: 'Verworfen',
};

export const decisionLabels: Record<DecisionAction, string> = {
  dismiss: 'Verworfen',
  warn: 'Verwarnung',
  mute: 'Stummschaltung',
  ban: 'Chatausschluss',
  revoke: 'Aufgehoben',
};

const avatarColors = [
  'bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200',
  'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  'bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-200',
  'bg-cyan-100 text-cyan-900 dark:bg-cyan-950 dark:text-cyan-200',
  'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200',
];

export function avatarColor(person: CommunityPerson): string {
  const index = person.id.charCodeAt(person.id.length - 1) % avatarColors.length;
  return avatarColors[index];
}

export function initials(person: CommunityPerson): string {
  return person.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join('')
    .toLocaleUpperCase('de');
}

export function messageParts(message: ChatMessage): { text: string; mention: boolean }[] {
  const handles = new Set(message.mentions.map((person) => '@' + person.handle));
  return message.body
    .split(/((?<!\S)@[a-zA-Z0-9_-]+)/gu)
    .filter(Boolean)
    .map((text) => ({ text, mention: handles.has(text) }));
}

export function mentionAtCaret(body: string, caret: number) {
  const match = body.slice(0, caret).match(/(?:^|\s)@([\p{L}\p{M}\p{N}_-]*)$/u);
  return match ? { query: match[1], start: caret - match[1].length - 1 } : null;
}

// Nur eine bewusste Auswahl erzeugt eine Benachrichtigung.
export function retainedMentions(
  body: string,
  selected: readonly CommunityPerson[],
): CommunityPerson[] {
  const handles = new Set(Array.from(body.matchAll(/(?:^|\s)@([a-zA-Z0-9_-]+)/gu), (m) => m[1]));
  return selected.filter((person) => handles.has(person.handle));
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Bitte versuche es erneut.';
}
