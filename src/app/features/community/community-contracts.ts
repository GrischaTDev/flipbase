export interface CommunityPerson {
  badge?: 'admin' | 'support' | 'moderation' | null;
  id: string;
  name: string;
  handle: string;
}
export type TicketStatus = 'new' | 'open' | 'waiting' | 'solved';
export interface SupportTicket {
  id: number;
  title: string;
  category: string;
  author: string;
  assigned: string | null;
  mine: boolean;
  unread: boolean;
  status: TicketStatus;
  updatedAt: string;
}
export interface TicketMessage {
  id: number;
  author: string;
  staff: boolean;
  body: string;
  createdAt: string;
  path: string | null;
}
export interface TicketDetail {
  ticket: SupportTicket;
  messages: TicketMessage[];
  more: boolean;
}
export type FeedbackStatus = 'open' | 'review' | 'planned' | 'working' | 'done' | 'declined';
export type FeedbackKind = 'bug' | 'idea';
export interface FeedbackPost {
  id: number;
  title: string;
  body: string;
  kind: FeedbackKind;
  status: FeedbackStatus;
  author: string;
  votes: number;
  voted: boolean;
  answer: string | null;
  createdAt: string;
  hidden: boolean;
  reported: boolean;
  reports?: string[];
  /** Statuswechsel mit Zeitpunkt, älteste zuerst. */
  history?: FeedbackStatusChange[];
  /** Ungelesene Änderung an einem eigenen oder unterstützten Beitrag. */
  updated?: boolean;
  /** Nur im Arbeitsplatz: vom eigenen Teamkonto schon geöffnet. */
  seen?: boolean;
  assignee?: FeedbackAssignee | null;
  activity?: FeedbackActivity[];
}
export interface FeedbackStatusChange {
  status: FeedbackStatus;
  at: string;
}
export interface FeedbackAssignee {
  name: string;
  me: boolean;
}
export type FeedbackActivityKind =
  'status' | 'answer' | 'note' | 'assign' | 'kind' | 'hide' | 'merge' | 'view';
export interface FeedbackActivity {
  kind: FeedbackActivityKind;
  value: string | null;
  body: string | null;
  at: string;
  actor: string;
  mine: boolean;
}
export type FeedbackDeskView =
  'active' | 'unseen' | 'mine' | 'unassigned' | FeedbackStatus | 'reported' | 'hidden';
export type FeedbackDeskCounts = Record<FeedbackDeskView, number>;
export interface CommunityPage<T> {
  items: T[];
  more: boolean;
}
