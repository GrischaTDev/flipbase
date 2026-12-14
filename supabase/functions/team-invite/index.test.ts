import { deepStrictEqual as assertEquals, ok as assert } from 'node:assert';
import { hashBetaRegistrationToken } from '../_shared/beta-registration-link.ts';
import {
  createTeamInviteHandler,
  type InspectedTeamInvitation,
  TeamInvitationError,
  teamInvitationUrl,
  type TeamInviteDependencies,
} from './index.ts';

const token = 'b'.repeat(43);
const terms = { acceptedTerms: true, legalVersion: '2026-12-12' };
const acceptance = { action: 'accept', token, password: 'Long-password1!', ...terms };
const expectedAttributes = {
  password: acceptance.password,
  email_confirm: true,
  user_metadata: { team_invitation: 'true', beta_registration_completed: true },
  app_metadata: {
    beta_terms_version: terms.legalVersion,
    beta_terms_accepted_at: '2026-12-13T10:00:00.000Z',
    team_invitation_hash: await hashBetaRegistrationToken(token),
  },
};
const workspaceId = 'a6600000-0000-4000-8000-000000000001';
const invitation: InspectedTeamInvitation = {
  atomic_acceptance: true,
  workspace_id: workspaceId,
  email: 'neu@example.test',
  role: 'member',
  expires_at: '2026-12-20T12:00:00Z',
  inviter_name: 'Alex',
  existing_user_id: null,
};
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
    inspect: () => Promise.resolve(invitation),
    createUser: (email, attributes) => {
      steps.push(`user:${email}`);
      assertEquals(attributes, expectedAttributes);
      return Promise.resolve('new-user');
    },
    setPassword: (userId, attributes) => {
      steps.push(`password:${userId}`);
      assertEquals(attributes, expectedAttributes);
      return Promise.resolve();
    },
    isMember: (workspace, userId, role) => {
      steps.push(`member:${workspace}:${userId}:${role}`);
      return Promise.resolve(true);
    },
    session: (userId) => {
      steps.push(`session:${userId}`);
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
  const response = await createTeamInviteHandler(deps.value)(request(acceptance));
  assertEquals(response.status, 200);
  assertEquals(await response.json(), {
    session: { access_token: 'access', refresh_token: 'refresh' },
  });
  assertEquals(deps.steps, [
    'user:neu@example.test',
    `member:${workspaceId}:new-user:member`,
    'session:new-user',
  ]);
});

Deno.test(
  'Ein früher entferntes Teammitglied setzt beim Wiedereintritt ein neues Passwort',
  async () => {
    const deps = dependencies({
      inspect: () =>
        Promise.resolve({ ...invitation, role: 'accountant', existing_user_id: 'old-user' }),
    });
    const response = await createTeamInviteHandler(deps.value)(request(acceptance));
    assertEquals(response.status, 200);
    assertEquals(deps.steps, [
      'password:old-user',
      `member:${workspaceId}:old-user:accountant`,
      'session:old-user',
    ]);
  },
);

Deno.test('Die öffentliche Linkprüfung gibt keine internen Kontodaten aus', async () => {
  const deps = dependencies({
    inspect: () => Promise.resolve({ ...invitation, existing_user_id: 'old-user' }),
  });
  const response = await createTeamInviteHandler(deps.value)(request({ action: 'inspect', token }));
  assertEquals(await response.json(), {
    email: invitation.email,
    role: invitation.role,
    expiresAt: invitation.expires_at,
    inviterName: invitation.inviter_name,
  });
  assertEquals(deps.steps, []);
});

Deno.test(
  'Ohne atomare Annahme wird weder ein Konto angelegt noch ein Passwort geändert',
  async () => {
    for (const existing_user_id of [null, 'old-user']) {
      const deps = dependencies({
        inspect: () =>
          Promise.resolve({ ...invitation, existing_user_id, atomic_acceptance: false }),
      });
      const response = await createTeamInviteHandler(deps.value)(
        request({ ...acceptance, atomic_acceptance: true }),
      );
      assertEquals(response.status, 503);
      assertEquals(deps.steps, []);
    }
  },
);

Deno.test('Eine abgelehnte Vorprüfung verhindert jeden Auth-Schreibzugriff', async () => {
  const deps = dependencies({
    inspect: () => Promise.reject(new TeamInvitationError('team_limit_reached', 2)),
  });
  const response = await createTeamInviteHandler(deps.value)(request(acceptance));
  assertEquals(response.status, 409);
  assertEquals(await response.json(), { error: 'team_limit_reached', limit: 2 });
  assertEquals(deps.steps, []);
});

Deno.test(
  'Ein Tarifwechsel während der Kontoanlage wird nach dem Auth-Fehler nur lesend geprüft',
  async () => {
    let checks = 0;
    let attempts = 0;
    const deps = dependencies({
      inspect: () =>
        ++checks === 1
          ? Promise.resolve(invitation)
          : Promise.reject(new TeamInvitationError('team_limit_reached', 2)),
      createUser: () => {
        attempts++;
        return Promise.reject(new Error('Database error creating new user'));
      },
    });
    const response = await createTeamInviteHandler(deps.value)(request(acceptance));
    assertEquals(response.status, 409);
    assertEquals(await response.json(), { error: 'team_limit_reached', limit: 2 });
    assertEquals([checks, attempts], [2, 1]);
    assertEquals(deps.steps, []);
  },
);

Deno.test(
  'Bei parallelem Wiedereintritt erhält nur die bestätigte Annahme eine Sitzung',
  async () => {
    const bothInspected = Promise.withResolvers<void>();
    let checks = 0;
    let accepted = false;
    const deps = dependencies({
      inspect: async () => {
        if (accepted) throw new TeamInvitationError('team_invitation_invalid');
        if (++checks === 2) bothInspected.resolve();
        await bothInspected.promise;
        return { ...invitation, existing_user_id: 'old-user' };
      },
      setPassword: () => {
        if (accepted) return Promise.reject(new Error('Database error updating user'));
        accepted = true;
        return Promise.resolve();
      },
    });
    const handler = createTeamInviteHandler(deps.value);
    const responses = await Promise.all([
      handler(request(acceptance)),
      handler(request({ ...acceptance, password: 'Other-password2!' })),
    ]);
    assertEquals(responses.map((response) => response.status).sort(), [200, 400]);
    const rejected = responses.find((response) => response.status === 400);
    assertEquals(await rejected?.json(), { error: 'team_invitation_invalid' });
    assertEquals(deps.steps, [`member:${workspaceId}:old-user:member`, 'session:old-user']);
  },
);

Deno.test('Ein Auth-Ausfall löst keinen zweiten Schreibversuch aus und bleibt intern', async () => {
  let attempts = 0;
  const deps = dependencies({
    inspect: () => Promise.resolve({ ...invitation, existing_user_id: 'old-user' }),
    setPassword: () => {
      attempts++;
      return Promise.reject(new Error('Interne Auth-Fehlermeldung'));
    },
  });
  const response = await createTeamInviteHandler(deps.value)(request(acceptance));
  assertEquals(response.status, 503);
  assertEquals(await response.json(), { error: 'unavailable' });
  assertEquals(attempts, 1);
  assertEquals(deps.steps, []);
});

Deno.test('Ohne bestätigte Mitgliedschaft gibt es keine Sitzung', async () => {
  const deps = dependencies({ isMember: () => Promise.resolve(false) });
  const response = await createTeamInviteHandler(deps.value)(request(acceptance));
  assertEquals(response.status, 400);
  assertEquals(await response.json(), { error: 'team_invitation_invalid' });
  assertEquals(deps.steps, ['user:neu@example.test']);
});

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
