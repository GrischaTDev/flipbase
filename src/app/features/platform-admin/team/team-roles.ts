export const permissionLabels = {
  moderate: 'Live-Chat moderieren',
  private_reports: 'Gemeldete Direktnachrichten prüfen',
  tickets: 'Private Supporttickets bearbeiten',
  feedback: 'Bugs & Ideen verwalten',
};
export type Permission = keyof typeof permissionLabels;
export const permissions = Object.keys(permissionLabels) as Permission[];
export interface TeamRole {
  id: number;
  name: string;
  code: 'admin' | 'support' | 'moderation' | null;
  permissions: Permission[];
}
export interface TeamAccount {
  userId: string;
  email: string;
  name: string | null;
}
export interface TeamMember extends TeamAccount {
  roleId: number;
  invitationId: number | null;
  expiresAt: string | null;
}
export const eventLabels = {
  team_invite: 'Eingeladen',
  team_cancel: 'Einladung zurückgezogen',
  team_accept: 'Einladung angenommen',
  team_decline: 'Einladung abgelehnt',
  team_save_role: 'Rolle gespeichert',
  team_change: 'Rolle geändert',
  team_remove: 'Teamzugang entfernt',
};
export interface TeamEvent {
  id: number;
  action: keyof typeof eventLabels;
  actor: string | null;
  subject: string | null;
  before: string | null;
  after: string | null;
  at: string;
}
export interface TeamDirectory {
  ownerId: string | null;
  members: TeamMember[];
  roles: TeamRole[];
  events: TeamEvent[];
}
export type TeamDialog =
  | { kind: 'invite' }
  | { kind: 'role'; role?: TeamRole }
  | { kind: 'member' | 'remove' | 'cancel'; member: TeamMember };
export interface Invitation {
  id: number;
  role: string;
  permissions: Permission[];
  admin: boolean;
  expiresAt: string;
}
export function eventRole(value: string | null) {
  return value?.replace(
    /\b(moderate|private_reports|tickets|feedback)\b/g,
    (key) => permissionLabels[key as Permission],
  );
}
