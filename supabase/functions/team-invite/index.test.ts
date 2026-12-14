import { deepStrictEqual as assertEquals, ok as assert } from 'node:assert';
import {
  createTeamInviteHandler,
  TeamInvitationError,
  teamInvitationUrl,
  type TeamInviteDependencies,
} from './index.ts';

const token = 'b'.repeat(43);
const terms = { acceptedTerms: true, legalVersion: '2026-12-12' };
const expectedTerms = {
  beta_terms_version: terms.legalVersion,
  beta_terms_accepted_at: '2026-12-13T10:00:00.000Z',
};
const workspaceId = 'a6600000-0000-4000-8000-000000000001';
function request(body: Record<string, unknown>, authorization?: string) {
  return new Request('https://api.flipbase.de/functions/v1/team-invite', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://app.flipbase.de',
      ...(authorization ? { Authorization: authorization } : {}),
    },
    body: JSON.stringify(body),
  });
}
function dependencies(overrides: Partial<TeamInviteDependencies> = {}) {
  const steps: string[] = [];
  const mails: { to: string; text: string }[] = [];
  const value: TeamInviteDependencies = {
    allowAttempt: () => Promise.resolve(true),
    authenticate: (jwt) => Promise.resolve(jwt === 'owner-jwt' ? 'owner-id' : null),
    createInvitation: (input) => {
      steps.push(`create:${input.actorId}:${input.email}:${input.role}`);
      return Promise.resolve({
        id: 7,
        email: input.email,
        role: input.role,
        expires_at: input.expiresAt,
        inviter_name: 'Alex',
      });
    },
    discardInvitation: (id) => {
      steps.push(`discard:${id}`);
      return Promise.resolve();
    },
    inspect: () =>
      Promise.resolve({
        email: 'neu@example.test',
        role: 'member',
        expires_at: '2026-12-20T12:00:00Z',
        inviter_name: 'Alex',
        existing_user_id: null,
      }),
    createUser: (email, _password, acceptedTerms) => {
      assertEquals(acceptedTerms, expectedTerms);
      steps.push(`user:${email}`);
      return Promise.resolve('new-user');
    },
    setPassword: (userId, _password, acceptedTerms) => {
      assertEquals(acceptedTerms, expectedTerms);
      steps.push(`password:${userId}`);
      return Promise.resolve();
    },
    accept: (_hash, userId) => {
      steps.push(`accept:${userId}`);
      return Promise.resolve();
    },
    session: () => {
      steps.push('session');
      return Promise.resolve({ access_token: 'access', refresh_token: 'refresh' });
    },
    sendEmail: (message) => {
      mails.push({ to: message.to, text: message.text });
      return Promise.resolve();
    },
    createToken: () => token,
    now: () => Date.parse('2026-12-13T10:00:00Z'),
    appUrl: 'https://app.flipbase.de',
    ...overrides,
  };
  return { value, steps, mails };
}

Deno.test('Einladen verlangt eine angemeldete Person', async () => {
  const deps = dependencies();
  const response = await createTeamInviteHandler(deps.value)(
    request({ action: 'invite', workspaceId, email: 'neu@example.test', role: 'member' }),
  );
  assertEquals(response.status, 401);
  assertEquals(deps.steps, []);
});

Deno.test('Die Einladung geht mit Link nur per E-Mail an die eingeladene Adresse', async () => {
  const deps = dependencies();
  const response = await createTeamInviteHandler(deps.value)(
    request(
      { action: 'invite', workspaceId, email: ' Neu@Example.test ', role: 'accountant' },
      'Bearer owner-jwt',
    ),
  );
  assertEquals(response.status, 200);
  const body = await response.json();
  assertEquals(body.invitation.email, 'neu@example.test');
  assertEquals(body.invitation.expires_at, '2026-12-20T10:00:00.000Z');
  assert(!JSON.stringify(body).includes(token), 'Der Link gehört nicht in die Antwort');
  assertEquals(deps.steps, ['create:owner-id:neu@example.test:accountant']);
  assertEquals(deps.mails[0].to, 'neu@example.test');
  assert(deps.mails[0].text.includes(teamInvitationUrl('https://app.flipbase.de', token)));
  assert(deps.mails[0].text.includes('als Steuerberater'));
});

Deno.test('Die Inhaberrolle kann nicht eingeladen werden', async () => {
  const deps = dependencies();
  const response = await createTeamInviteHandler(deps.value)(
    request(
      { action: 'invite', workspaceId, email: 'a@example.test', role: 'owner' },
      'Bearer owner-jwt',
    ),
  );
  assertEquals(response.status, 400);
  assertEquals(deps.steps, []);
});

Deno.test('Eine volle Personengrenze wird mit der Grenze gemeldet', async () => {
  const deps = dependencies({
    createInvitation: () => Promise.reject(new TeamInvitationError('team_limit_reached', 3)),
  });
  const response = await createTeamInviteHandler(deps.value)(
    request(
      { action: 'invite', workspaceId, email: 'a@example.test', role: 'member' },
      'Bearer owner-jwt',
    ),
  );
  assertEquals(response.status, 409);
  assertEquals(await response.json(), { error: 'team_limit_reached', limit: 3 });
  assertEquals(deps.mails, []);
});

Deno.test('Eine nicht zugestellte Einladung belegt keinen Platz', async () => {
  const deps = dependencies({ sendEmail: () => Promise.reject(new Error('SMTP')) });
  const response = await createTeamInviteHandler(deps.value)(
    request(
      { action: 'invite', workspaceId, email: 'a@example.test', role: 'member' },
      'Bearer owner-jwt',
    ),
  );
  assertEquals(response.status, 502);
  assertEquals(deps.steps, ['create:owner-id:a@example.test:member', 'discard:7']);
});

Deno.test('Die Annahme legt ein Konto ohne eigenen Bereich an und meldet an', async () => {
  const deps = dependencies();
  const response = await createTeamInviteHandler(deps.value)(
    request({ action: 'accept', token, password: 'Long-password1!', ...terms }),
  );
  assertEquals(response.status, 200);
  assertEquals((await response.json()).session.access_token, 'access');
  assertEquals(deps.steps, ['user:neu@example.test', 'accept:new-user', 'session']);
});

Deno.test(
  'Ein früher entferntes Teammitglied setzt beim Wiedereintritt ein neues Passwort',
  async () => {
    const deps = dependencies({
      inspect: () =>
        Promise.resolve({
          email: 'neu@example.test',
          role: 'member',
          expires_at: '2026-12-20T12:00:00Z',
          inviter_name: null,
          existing_user_id: 'old-user',
        }),
    });
    const response = await createTeamInviteHandler(deps.value)(
      request({ action: 'accept', token, password: 'Long-password1!', ...terms }),
    );
    assertEquals(response.status, 200);
    assertEquals(deps.steps, ['password:old-user', 'accept:old-user', 'session']);
  },
);

Deno.test('Ohne Zustimmung und gültiges Passwort wird nichts angelegt', async () => {
  const deps = dependencies();
  const response = await createTeamInviteHandler(deps.value)(
    request({ action: 'accept', token, password: 'kurz', ...terms }),
  );
  assertEquals(response.status, 400);
  const withoutTerms = await createTeamInviteHandler(deps.value)(
    request({
      action: 'accept',
      token,
      password: 'Long-password1!',
      ...terms,
      acceptedTerms: false,
    }),
  );
  assertEquals(withoutTerms.status, 400);
  for (const legalVersion of [undefined, '2025-01-01']) {
    const invalidVersion = await createTeamInviteHandler(deps.value)(
      request({ action: 'accept', token, password: 'Long-password1!', ...terms, legalVersion }),
    );
    assertEquals(invalidVersion.status, 400);
  }
  assertEquals(deps.steps, []);
});

Deno.test('Ungültige Links melden nur einen fachlichen Fehler', async () => {
  const deps = dependencies({
    inspect: () => Promise.reject(new TeamInvitationError('team_invitation_invalid')),
  });
  const response = await createTeamInviteHandler(deps.value)(request({ action: 'inspect', token }));
  assertEquals(response.status, 400);
  assertEquals(await response.json(), { error: 'team_invitation_invalid' });
});

Deno.test('Öffentliche Linkprüfungen sind begrenzt', async () => {
  const deps = dependencies({ allowAttempt: () => Promise.resolve(false) });
  const response = await createTeamInviteHandler(deps.value)(request({ action: 'inspect', token }));
  assertEquals(response.status, 429);
});
