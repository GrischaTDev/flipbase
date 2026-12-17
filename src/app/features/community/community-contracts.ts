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
}
export interface CommunityPage<T> {
  items: T[];
  more: boolean;
}
