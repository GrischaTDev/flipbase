// Supabase Edge Function: team-invite
//
// Lädt Personen in das Team eines Kontos ein und nimmt Einladungen an. Der
// Einladungslink steht nur in der E-Mail; gespeichert wird allein sein Hash.
// Personengrenze, Rollen und bestehende Konten prüft die Datenbank.

import { createClient } from 'npm:@supabase/supabase-js@2.112.3';
import { type BetaEmailMessage, sendBetaEmail } from '../_shared/beta-email-delivery.ts';
import { renderTeamInvitation } from '../_shared/beta-email-template.ts';
import {
  createBetaRegistrationToken,
  hashBetaRegistrationToken,
} from '../_shared/beta-registration-link.ts';
import { readLimitedJsonBody, RequestBodyTooLargeError } from '../_shared/limited-request-body.ts';

export type TeamRole = 'admin' | 'member' | 'accountant';

const legalVersion = '2026-12-12';
type TeamRegistrationAttributes = ReturnType<typeof teamRegistrationAttributes>;

export interface CreatedTeamInvitation {
  id: number;
  email: string;
  role: TeamRole;
  expires_at: string;
  inviter_name: string | null;
}

export interface InspectedTeamInvitation {
  atomic_acceptance: boolean;
  workspace_id: string;
  email: string;
  role: TeamRole;
  expires_at: string;
  inviter_name: string | null;
  existing_user_id: string | null;
}

export interface TeamInviteDependencies {
  allowAttempt(request: Request): Promise<boolean>;
  authenticate(authorization: string): Promise<string | null>;
  createInvitation(input: {
    actorId: string;
    workspaceId: string;
    email: string;
    role: TeamRole;
    teamRoleId?: number;
    tokenHash: string;
    expiresAt: string;
  }): Promise<CreatedTeamInvitation>;
  discardInvitation(invitationId: number): Promise<void>;
  inspect(tokenHash: string): Promise<InspectedTeamInvitation>;
  createUser(email: string, attributes: TeamRegistrationAttributes): Promise<string>;
  setPassword(userId: string, attributes: TeamRegistrationAttributes): Promise<void>;
  isMember(workspaceId: string, userId: string, role: TeamRole): Promise<boolean>;
  session(
    userId: string,
    email: string,
    password: string,
  ): Promise<{ access_token: string; refresh_token: string }>;
  sendEmail(message: BetaEmailMessage): Promise<void>;
  createToken(): string;
  now(): number;
  appUrl: string;
}

/** Fachlicher Datenbankfehler, dessen Code der Oberfläche gemeldet werden darf. */
export class TeamInvitationError extends Error {
  constructor(
    readonly code: string,
    readonly limit: number | null = null,
  ) {
    super(code);
  }
}

const INVITATION_DAYS = 7;
const ROLE_LABELS: Record<TeamRole, string> = {
  admin: 'Administrator',
  member: 'Mitarbeiter',
  accountant: 'Steuerberater',
};
const origins = new Set(
  (
    Deno.env.get('BETA_APPLICATION_ALLOWED_ORIGINS') ||
    'https://app.flipbase.de,https://flipbase.de,http://localhost:4200,http://127.0.0.1:4200'
  )
    .split(',')
    .map((value) => value.trim()),
);
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu;
const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/u;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/u;

const errorStatus: Record<string, number> = {
  team_forbidden: 403,
  team_limit_reached: 409,
  team_existing_account: 409,
  team_invalid_role: 400,
  team_invalid_email: 400,
  team_invitation_invalid: 400,
};

function isRole(value: unknown): value is TeamRole {
  return value === 'admin' || value === 'member' || value === 'accountant';
}

export function teamInvitationUrl(appUrl: string, token: string): string {
  const url = new URL('/auth/set-password', appUrl);
  url.hash = new URLSearchParams({ team_token: token }).toString();
  return url.toString();
}

export function createTeamInviteHandler(deps: TeamInviteDependencies) {
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('origin');
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      Vary: 'Origin',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
      ...(origin && origins.has(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
    };
    const respond = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers });
    if (origin && !origins.has(origin)) return respond({ error: 'forbidden_origin' }, 403);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return respond({ error: 'method_not_allowed' }, 405);

    let body: Record<string, unknown>;
    try {
      const parsed = await readLimitedJsonBody(request, 4096);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        return respond({ error: 'invalid_body' }, 400);
      body = parsed as Record<string, unknown>;
    } catch (error) {
      return respond(
        { error: 'invalid_body' },
        error instanceof RequestBodyTooLargeError ? 413 : 400,
      );
    }
    const fail = (error: unknown) => {
      if (error instanceof TeamInvitationError)
        return respond(
          { error: error.code, ...(error.limit === null ? {} : { limit: error.limit }) },
          errorStatus[error.code] ?? 400,
        );
      return respond({ error: 'unavailable' }, 503);
    };

    if (body.action === 'invite') {
      const authorization = request.headers.get('authorization') ?? '';
      const actorId = authorization.startsWith('Bearer ')
        ? await deps.authenticate(authorization.slice(7)).catch(() => null)
        : null;
      if (!actorId) return respond({ error: 'unauthorized' }, 401);
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (
        typeof body.workspaceId !== 'string' ||
        !uuidPattern.test(body.workspaceId) ||
        !isRole(body.role) ||
        (body.teamRoleId !== undefined &&
          (body.role !== 'member' ||
            typeof body.teamRoleId !== 'number' ||
            !Number.isSafeInteger(body.teamRoleId) ||
            body.teamRoleId < 1)) ||
        email.length > 254 ||
        !emailPattern.test(email)
      )
        return respond({ error: 'invalid_invitation' }, 400);
      const token = deps.createToken();
      let invitation: CreatedTeamInvitation;
      try {
        invitation = await deps.createInvitation({
          actorId,
          workspaceId: body.workspaceId,
          email,
          role: body.role,
          ...(typeof body.teamRoleId === 'number' ? { teamRoleId: body.teamRoleId } : {}),
          tokenHash: await hashBetaRegistrationToken(token),
          expiresAt: new Date(deps.now() + INVITATION_DAYS * 86_400_000).toISOString(),
        });
      } catch (error) {
        return fail(error);
      }
      try {
        await deps.sendEmail({
          to: invitation.email,
          ...renderTeamInvitation({
            inviterName: invitation.inviter_name ?? '',
            roleLabel: ROLE_LABELS[invitation.role],
            actionLink: teamInvitationUrl(deps.appUrl, token),
            expiresAt: invitation.expires_at,
          }),
        });
      } catch {
        // Eine nicht zugestellte Einladung belegt keinen Platz im Team.
        await deps.discardInvitation(invitation.id).catch(() => undefined);
        return respond({ error: 'email_failed' }, 502);
      }
      return respond({
        invitation: {
          id: invitation.id,
          email: invitation.email,
          role: invitation.role,
          expires_at: invitation.expires_at,
        },
      });
    }

    if (body.action !== 'inspect' && body.action !== 'accept')
      return respond({ error: 'invalid_action' }, 400);
    try {
      if (!(await deps.allowAttempt(request))) return respond({ error: 'rate_limited' }, 429);
    } catch {
      return respond({ error: 'unavailable' }, 503);
    }
    if (typeof body.token !== 'string' || !tokenPattern.test(body.token))
      return respond({ error: 'team_invitation_invalid' }, 400);
    const tokenHash = await hashBetaRegistrationToken(body.token);
    if (body.action === 'inspect') {
      try {
        const invitation = await deps.inspect(tokenHash);
        return respond({
          email: invitation.email,
          role: invitation.role,
          inviterName: invitation.inviter_name,
          expiresAt: invitation.expires_at,
        });
      } catch (error) {
        return fail(error);
      }
    }
    if (
      typeof body.password !== 'string' ||
      body.password.length < 8 ||
      new TextEncoder().encode(body.password).length > 72 ||
      body.acceptedTerms !== true ||
      body.legalVersion !== legalVersion
    )
      return respond({ error: 'invalid_registration' }, 400);
    try {
      const invitation = await deps.inspect(tokenHash);
      // Auf älteren Datenbanken könnte die Passwortänderung ohne Beitritt bestehen bleiben.
      if (invitation.atomic_acceptance !== true || !uuidPattern.test(invitation.workspace_id))
        return respond({ error: 'unavailable' }, 503);
      const attributes = teamRegistrationAttributes(body.password, tokenHash, deps.now());
      let userId = invitation.existing_user_id;
      try {
        // Der Datenbanktrigger nimmt die Einladung in derselben Auth-Transaktion an.
        if (userId) await deps.setPassword(userId, attributes);
        else userId = await deps.createUser(invitation.email, attributes);
      } catch (error) {
        // Auth verdeckt den fachlichen Fehler des Triggers. Nur erneut lesen, nie neu schreiben.
        await deps.inspect(tokenHash);
        throw error;
      }
      if (!(await deps.isMember(invitation.workspace_id, userId, invitation.role)))
        return respond({ error: 'team_invitation_invalid' }, 400);
      return respond({ session: await deps.session(userId, invitation.email, body.password) });
    } catch (error) {
      return fail(error);
    }
  };
}

function databaseError(error: { message: string; details?: string | null }): Error {
  const code = Object.keys(errorStatus).find((key) => error.message.includes(key));
  if (!code) return new Error(error.message);
  const limit = Number.parseInt(error.details ?? '', 10);
  return new TeamInvitationError(code, Number.isFinite(limit) ? limit : null);
}

function teamRegistrationAttributes(password: string, tokenHash: string, acceptedAt: number) {
  return {
    password,
    email_confirm: true,
    user_metadata: { team_invitation: 'true', beta_registration_completed: true },
    // Nur die Admin-API darf die Annahme auslösen. Der Trigger entfernt den Hash vor dem Commit.
    app_metadata: {
      beta_terms_version: legalVersion,
      beta_terms_accepted_at: new Date(acceptedAt).toISOString(),
      team_invitation_hash: tokenHash,
    },
  };
}

function productionDependencies(): TeamInviteDependencies {
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const pepper = Deno.env.get('BETA_APPLICATION_PEPPER');
  if (!url || !serviceKey || !anonKey || !pepper)
    throw new Error('Team-Einladungen sind nicht konfiguriert');
  const options = {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input: RequestInfo | URL, init?: RequestInit) =>
        fetch(input, { ...init, signal: AbortSignal.timeout(30_000) }),
    },
  };
  const admin = createClient(url, serviceKey, options);
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await admin.rpc(name, args);
    if (error) throw databaseError(error);
    return data;
  };
  return {
    async allowAttempt(request) {
      const originHash = await hashBetaRegistrationToken(
        `${pepper}:team:${request.headers.get('x-forwarded-for')?.split(',')[0] ?? 'unknown'}`,
      );
      return (
        (await rpc('beta_application_attempt', {
          p_origin_hash: originHash,
          p_max_per_origin: 60,
          p_max_total: 10000,
        })) === true
      );
    },
    async authenticate(jwt) {
      const { data, error } = await admin.auth.getUser(jwt);
      return error ? null : (data.user?.id ?? null);
    },
    createInvitation: async (input) =>
      (await rpc('create_team_email_invitation', {
        p_team_role_id: input.teamRoleId ?? 0,
        p_actor: input.actorId,
        p_workspace_id: input.workspaceId,
        p_email: input.email,
        p_role: input.role,
        p_token_hash: input.tokenHash,
        p_expires_at: input.expiresAt,
      })) as CreatedTeamInvitation,
    discardInvitation: async (invitationId) => {
      await rpc('discard_team_invitation', { p_invitation_id: invitationId });
    },
    inspect: async (tokenHash) =>
      (await rpc('inspect_team_invitation', {
        p_token_hash: tokenHash,
      })) as InspectedTeamInvitation,
    async createUser(email, attributes) {
      const { data, error } = await admin.auth.admin.createUser({ email, ...attributes });
      if (error || !data.user) throw new Error(error?.message ?? 'Konto nicht angelegt');
      return data.user.id;
    },
    async setPassword(userId, attributes) {
      const { data, error } = await admin.auth.admin.updateUserById(userId, attributes);
      if (error || data.user?.id !== userId)
        throw new Error(error?.message ?? 'Passwort nicht geändert');
    },
    async isMember(workspaceId, userId, role) {
      const { data, error } = await admin
        .from('workspace_members')
        .select('user_id')
        .eq('workspace_id', workspaceId)
        .eq('user_id', userId)
        .eq('role', role)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data?.user_id === userId;
    },
    async session(userId, email, password) {
      const client = createClient(url, anonKey, options);
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error || !data.session || data.session.user.id !== userId)
        throw new Error('Anmeldung fehlgeschlagen');
      return {
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      };
    },
    sendEmail: sendBetaEmail,
    createToken: createBetaRegistrationToken,
    now: () => Date.now(),
    appUrl: Deno.env.get('BETA_APP_URL')?.trim() || 'https://app.flipbase.de',
  };
}

if (import.meta.main) {
  try {
    Deno.serve(createTeamInviteHandler(productionDependencies()));
  } catch {
    Deno.serve(
      () =>
        new Response(JSON.stringify({ error: 'configuration_missing' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
  }
}
