import {
  parseAccountActionClaim,
  SupabaseMarketplaceAccountActionStore,
} from '../../src/supabase-marketplace-account-action-store.ts';

const ids = Array.from(
  { length: 7 },
  (_, index) => `57000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
);
export const workerId = ids[0]!,
  runnerId = ids[1]!,
  workspaceId = ids[2]!,
  connectionId = ids[3]!,
  userId = ids[4]!,
  sessionId = ids[5]!,
  entryId = ids[6]!;
/** Reservierter Kontoauftrag samt Speicher, der jeden Datenbankaufruf mitschreibt. */
export function accountActionFixture(
  kind = 'profile_edit_read',
  payload: Record<string, unknown> = {},
  localPlan?: Record<string, unknown>,
) {
  const target = {
    accountId: '123',
    externalId: '456',
    entryId,
    entryKind: 'publication',
    body: {},
  };
  const expiresAt = new Date(Date.now() + 60_000).toISOString(),
    absoluteExpiresAt = new Date(Date.now() + 600_000).toISOString();
  const claim = parseAccountActionClaim(
    {
      actionId: entryId,
      claimToken: sessionId,
      actionKind: kind,
      payload,
      target,
      workspaceId,
      connectionId,
      userId,
      sessionId,
      workerId,
      workerEpoch: 1,
      runnerId,
      expiresAt,
      absoluteExpiresAt,
    },
    workerId,
    1,
    runnerId,
  );
  const calls: { name: string; body: Record<string, unknown> }[] = [];
  const store = new SupabaseMarketplaceAccountActionStore({
    url: 'https://db.example',
    serviceRoleKey: 'server',
    publishableKey: 'public',
    fetch: async (input, init) => {
      const name = new URL(String(input)).pathname.split('/').at(-1)!;
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      calls.push({ name, body });
      if (name === 'marketplace_listing_edit_photos' && localPlan) return Response.json(localPlan);
      const result =
        name === 'marketplace_account_action_check'
          ? { active: true, sessionId, expiresAt, absoluteExpiresAt, target: claim.target }
          : true;
      return Response.json(result);
    },
  });
  return { claim, store, calls };
}
