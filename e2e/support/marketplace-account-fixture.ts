import { salesPage } from '../../src/test-support/sales-page.fixture';
import { salesTableResponse } from './sales-fixture';
import type { Page } from '@playwright/test';
import { mockMarketplaceAccountActions } from './marketplace-account-action-fixture';

export const workspaceId = '25000000-0000-4000-8000-000000000011';
export const accountIds = [
  '25000000-0000-4000-8000-000000000021',
  '25000000-0000-4000-8000-000000000022',
];
export const conversationId = '25000000-0000-4000-8000-000000000031';
export const emptyPage = () => ({ items: [], total: 0, nextCursor: null });

/** Nur lokale HTTP-Antworten. Weder echte Anmeldung noch Vinted-Zugriff. */
export async function mockMarketplace(
  page: Page,
  browserLogin = false,
  rejectFirstLogin = false,
  verificationRequired = false,
  networkUnavailable = false,
  importedFeedbacks?: readonly Record<string, unknown>[],
  importedOverview?: {
    publicationsTotal: number;
    profile?: { username: string; bio: string };
    publicationExternalId?: string;
    publicationAge?: { value: number; unit: 'day'; observedAt: string };
    views?: number | null;
    favorites?: number | null;
    observedAt?: string;
    text?: string | null;
    textState?: 'loaded' | 'not_loaded';
    imageUrl?: string | null;
    imageUrls?: readonly string[];
    conversationId?: string;
  },
  localAccounts = false,
  accountCount = accountIds.length,
  backend: {
    origin: string;
    userId: string;
    preserveExistingSession?: boolean;
    displayName?: string;
    cancelledCloudSetupConnectionId?: string;
  } = {
    origin: process.env['PWA_TEST_BACKEND_ORIGIN'] ?? 'http://127.0.0.1:54351',
    userId: '25000000-0000-4000-8000-000000000001',
  },
) {
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, (socket) => {
    socket.onMessage((message) => {
      let value: unknown;
      try {
        value = JSON.parse(String(message));
      } catch {
        return;
      }
      if (
        Array.isArray(value) &&
        ['phx_join', 'phx_leave', 'heartbeat'].includes(String(value[3]))
      ) {
        socket.send(
          JSON.stringify([
            value[0],
            value[1],
            value[2],
            'phx_reply',
            { status: 'ok', response: {} },
          ]),
        );
      } else if (
        value &&
        typeof value === 'object' &&
        'event' in value &&
        ['phx_join', 'phx_leave', 'heartbeat'].includes(String(value.event)) &&
        'topic' in value &&
        'ref' in value
      ) {
        socket.send(
          JSON.stringify({
            topic: value.topic,
            ref: value.ref,
            event: 'phx_reply',
            payload: { status: 'ok', response: {} },
            ...('join_ref' in value ? { join_ref: value.join_ref } : {}),
          }),
        );
      }
    });
  });
  // Die Fixture hält den synthetischen Präsenzkanal bis zum Abort offen wie die echte SSE-Verbindung.
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (!/\/marketplace-browser\/(?:cloud-setups\/[^/]+|sessions)\/presence$/.test(url))
        return original(input, options);
      const response = await original(input, options);
      if (!response.ok) return response;
      const initial = await response.text();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          let ended = false;
          const disconnect = () => {
            if (ended) return;
            ended = true;
            controller.error(new Error('Synthetischer mobiler Verbindungsabbruch'));
          };
          controller.enqueue(new TextEncoder().encode(initial));
          window.addEventListener('marketplace-fixture-presence-disconnect', disconnect, {
            once: true,
          });
          options?.signal?.addEventListener(
            'abort',
            () => {
              window.removeEventListener('marketplace-fixture-presence-disconnect', disconnect);
              if (!ended) {
                ended = true;
                controller.close();
              }
            },
            { once: true },
          );
        },
      });
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    };
  });
  await page.route('**/marketplace-browser/healthz', (route) =>
    route.fulfill({
      json: { ok: true, readOnly: !browserLogin, apiVersion: 2, accountActionsEnabled: true },
    }),
  );
  const user = {
    id: backend.userId,
    email: 'marketplace@example.test',
    aud: 'authenticated',
    role: 'authenticated',
    app_metadata: {},
    user_metadata: {},
    created_at: '2026-09-26T00:00:00Z',
  };
  const token = `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: user.id, session_id: '25000000-0000-4000-8000-000000000099', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')}.test`;
  await page.addInitScript(
    ({ user, token, storageKey, preserveExistingSession }) => {
      if (!preserveExistingSession || !localStorage.getItem(storageKey))
        localStorage.setItem(
          storageKey,
          JSON.stringify({
            access_token: token,
            refresh_token: 'fixture',
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            expires_in: 3600,
            token_type: 'bearer',
            user,
          }),
        );
      localStorage.setItem('flipbase_theme', 'light');
    },
    {
      user,
      token,
      storageKey: `sb-${new URL(backend.origin).hostname.split('.')[0]}-auth-token`,
      preserveExistingSession: backend.preserveExistingSession ?? false,
    },
  );
  await page.routeWebSocket(`**://${new URL(backend.origin).host}/**`, (socket) => socket.close());
  const connectionIds = Array.from(
    { length: accountCount },
    (_, index) =>
      accountIds[index] ?? `25000000-0000-4000-8000-${String(21 + index).padStart(12, '0')}`,
  );
  const accounts = connectionIds.map((connectionId, index) => ({
    workspaceId,
    connectionId,
    marketplace: 'vinted',
    executionMode: localAccounts ? 'local' : 'cloud',
    displayName: backend.displayName ?? `Testkonto ${String.fromCharCode(65 + index)}`,
    externalAccountId: importedFeedbacks ? String(100 + index) : null,
    status: importedFeedbacks ? 'connected' : 'needs_login',
    capabilities: {},
    allowedActions: [],
    lastSyncedAt: null,
  }));
  const calls: { name: string; body: Record<string, unknown> }[] = [];
  const marketplaceVisibility = new Map<
    string,
    { vinted: boolean; ebay: boolean; kleinanzeigen: boolean }
  >();
  const notificationCategories = {
    messages: true,
    offers: true,
    orders: true,
    shipping: true,
    payments: true,
    feedback: true,
    other: true,
  };
  const messageNotificationSettings = new Map<
    string,
    {
      workspaceId: string;
      connectionId: string;
      enabled: boolean;
      version: number;
      categories: typeof notificationCategories;
    }
  >();
  const syncOperationId = '25000000-0000-4000-8000-000000000091';
  await page.route('**/marketplace-browser/connections/sync/start', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    calls.push({ name: 'browser_sync_start', body });
    if (
      body['workspaceId'] !== workspaceId ||
      !accounts.some(
        (account) =>
          account.connectionId === body['connectionId'] &&
          account.executionMode === 'cloud' &&
          account.status === 'connected',
      )
    )
      return route.fulfill({ status: 403 });
    return route.fulfill({ status: 202, json: { id: syncOperationId } });
  });
  await page.route('**/marketplace-browser/connections/sync/status', (route) =>
    route.fulfill({
      json: {
        id: syncOperationId,
        state: 'succeeded',
        stage: 'cleanup',
        errorCode: null,
        sourceResults: {
          profile: { status: 'complete' },
          publications: { status: 'complete' },
          conversations: { status: 'complete' },
          messages: { status: 'partial' },
          sales: { status: 'partial' },
          feedback: { status: 'complete' },
        },
      },
    }),
  );
  const snapshotConversationId = importedOverview?.conversationId ?? 'conversation-1';
  const conversationCheckedAt = new Map<string, string>();
  await page.route('**/marketplace-browser/conversations/read', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    calls.push({ name: 'browser_read_conversation', body });
    if (
      body['workspaceId'] !== workspaceId ||
      body['conversationId'] !== snapshotConversationId ||
      !accounts.some(
        (account) =>
          account.connectionId === body['connectionId'] &&
          account.executionMode === 'cloud' &&
          account.status === 'connected',
      )
    )
      return route.fulfill({ status: 403 });
    const observedAt = new Date().toISOString();
    conversationCheckedAt.set(String(body['connectionId']), observedAt);
    return route.fulfill({ json: { conversationId: snapshotConversationId, observedAt } });
  });
  const cloudSetups = new Map<
    string,
    {
      connectionId: string;
      state: string;
      sessionId: string | null;
      submitted: boolean;
      codeSubmitted: boolean;
      identityChecks: number;
      dialogId: string | null;
      version: number;
    }
  >();
  if (backend.cancelledCloudSetupConnectionId)
    cloudSetups.set('25000000-0000-4000-8000-000000000041', {
      connectionId: backend.cancelledCloudSetupConnectionId,
      state: 'cancelled',
      sessionId: null,
      submitted: false,
      codeSubmitted: false,
      identityChecks: 0,
      dialogId: null,
      version: 3,
    });
  await page.route('**/marketplace-browser/cloud-setups/**', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    const path = new URL(route.request().url()).pathname;
    if (body['workspaceId'] !== workspaceId) return route.fulfill({ status: 403 });
    if (path.endsWith('/availability')) return route.fulfill({ json: { canSetup: true } });
    if (path.endsWith('/resume')) {
      calls.push({ name: 'browser_cloud_setup_resume', body });
      const account = accounts.find((value) => value.connectionId === body['connectionId']);
      if (!account || typeof body['requestId'] !== 'string' || Object.keys(body).length !== 3)
        return route.fulfill({ status: 403 });
      let existing = [...cloudSetups.entries()]
        .filter(([, value]) => value.connectionId === account.connectionId)
        .at(-1);
      if (!existing || existing[1].state === 'completed')
        return route.fulfill({ json: { status: 'normal' } });
      if (existing[1].state === 'cancelled') {
        const setupId = `25000000-0000-4000-8000-${String(41 + cloudSetups.size).padStart(12, '0')}`;
        const setup = {
          ...existing[1],
          state: 'reserved',
          sessionId: null,
          submitted: false,
          codeSubmitted: false,
          identityChecks: 0,
          dialogId: null,
          version: 1,
        };
        cloudSetups.set(setupId, setup);
        existing = [setupId, setup];
      }
      const [setupId, setup] = existing;
      return route.fulfill({
        json: {
          status: 'ready',
          setup: {
            workspaceId,
            connectionId: account.connectionId,
            setupId,
            state: setup.state,
            sessionId: setup.sessionId,
            startActionId: null,
            startState: setup.sessionId ? 'running' : 'idle',
            waitReason: null,
            version: setup.version,
          },
        },
      });
    }
    if (path.endsWith('/begin')) {
      calls.push({ name: 'browser_cloud_setup_begin', body });
      if (!browserLogin) return route.fulfill({ json: { status: 'no_capacity' } });
      const setupId = `25000000-0000-4000-8000-${String(41 + cloudSetups.size).padStart(12, '0')}`;
      const connectionId =
        typeof body['connectionId'] === 'string'
          ? body['connectionId']
          : `25000000-0000-4000-8000-${String(24 + cloudSetups.size).padStart(12, '0')}`;
      if (!accounts.some((account) => account.connectionId === connectionId))
        accounts.push({
          workspaceId,
          connectionId,
          marketplace: 'vinted',
          executionMode: 'local',
          displayName: String(body['displayName']),
          externalAccountId: null,
          status: 'needs_login',
          capabilities: {},
          allowedActions: [],
          lastSyncedAt: null,
        });
      cloudSetups.set(setupId, {
        connectionId,
        state: 'reserved',
        sessionId: null,
        submitted: false,
        codeSubmitted: false,
        identityChecks: 0,
        dialogId: null,
        version: 1,
      });
      return route.fulfill({
        json: {
          status: 'ready',
          setup: {
            workspaceId,
            connectionId,
            setupId,
            state: 'reserved',
            sessionId: null,
            startActionId: null,
            startState: 'idle',
            waitReason: null,
            version: 1,
          },
        },
      });
    }
    const setupId = path.split('/').at(-2) ?? '';
    const setup = cloudSetups.get(setupId);
    if (!setup || body['connectionId'] !== setup.connectionId)
      return route.fulfill({ status: 403 });
    const view = () => ({
      workspaceId,
      connectionId: setup.connectionId,
      setupId,
      state: setup.state,
      sessionId: setup.sessionId,
      startActionId: setup.dialogId ? '70000000-0000-4000-8000-000000000001' : null,
      startState: setup.sessionId ? 'running' : 'idle',
      waitReason: null,
      version: setup.version,
    });
    if (path.endsWith('/presence')) {
      if (typeof body['dialogId'] !== 'string') return route.fulfill({ status: 400 });
      setup.dialogId = body['dialogId'];
      calls.push({ name: 'browser_cloud_setup_presence', body });
      return route.fulfill({
        contentType: 'text/event-stream',
        body: `event: setup_changed\ndata: ${JSON.stringify(view())}\n\n`,
      });
    }
    if (path.endsWith('/open')) {
      calls.push({ name: 'browser_cloud_setup_open', body });
      if (body['dialogId'] !== setup.dialogId) return route.fulfill({ status: 409 });
      if (setup.state === 'cancelled' || setup.state === 'cleanup_pending')
        return route.fulfill({ status: 403 });
      setup.state = 'login';
      setup.sessionId = '25000000-0000-4000-8000-000000000031';
      setup.version++;
      return route.fulfill({ status: 202, json: view() });
    }
    if (path.endsWith('/login')) {
      calls.push({ name: 'browser_login', body });
      setup.submitted = true;
      return route.fulfill({ json: { status: 'submitted' } });
    }
    if (path.endsWith('/register')) {
      calls.push({ name: 'browser_register', body });
      setup.submitted = true;
      return route.fulfill({ json: { status: 'submitted' } });
    }
    if (path.endsWith('/verify')) {
      calls.push({ name: 'browser_verify', body });
      setup.codeSubmitted = true;
      return route.fulfill({ json: { status: 'submitted' } });
    }
    if (path.endsWith('/identify')) {
      if (verificationRequired && !setup.codeSubmitted)
        return route.fulfill({ status: 422, json: { code: 'vinted_verification_required' } });
      if (rejectFirstLogin && calls.filter((call) => call.name === 'browser_login').length === 1)
        return route.fulfill({ status: 422, json: { code: 'vinted_login_rejected' } });
      if (!setup.submitted || ++setup.identityChecks === 1) return route.fulfill({ status: 422 });
      setup.state = 'verified';
      return route.fulfill({
        json: {
          workspaceId,
          connectionId: setup.connectionId,
          externalAccountId: '12345',
          username: 'synthetic-user',
        },
      });
    }
    if (path.endsWith('/complete')) {
      calls.push({ name: 'browser_cloud_setup_complete', body });
      const account = accounts.find((account) => account.connectionId === setup.connectionId);
      if (!account) return route.fulfill({ status: 403 });
      account.executionMode = 'cloud';
      account.status = 'connected';
      account.externalAccountId = '12345';
      setup.state = 'completed';
      setup.sessionId = null;
      return route.fulfill({ json: view() });
    }
    if (path.endsWith('/cancel')) {
      calls.push({ name: 'browser_cloud_setup_cancel', body });
      if (setup.state !== 'completed') {
        setup.state = 'cancelled';
        setup.sessionId = null;
      }
      return route.fulfill({ json: view() });
    }
    if (path.endsWith('/read')) return route.fulfill({ json: view() });
    return route.fulfill({ status: 404 });
  });
  await page.route('**/marketplace-browser/connections/delete', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    calls.push({ name: 'browser_delete_connection', body });
    const index = accounts.findIndex(
      (account) =>
        account.workspaceId === body['workspaceId'] &&
        account.connectionId === body['connectionId'],
    );
    if (index < 0) return route.fulfill({ status: 403 });
    accounts.splice(index, 1);
    return route.fulfill({ status: 204 });
  });
  if (browserLogin) {
    let connectionId = '';
    let loginSubmitted = false;
    let codeSubmitted = false;
    let identityChecks = 0;
    await page.route('**/marketplace-browser/sessions**', async (route) => {
      if (new URL(route.request().url()).pathname.endsWith('/presence')) {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        if (typeof body['dialogId'] !== 'string') return route.fulfill({ status: 400 });
        calls.push({ name: 'browser_session_presence', body });
        return route.fulfill({
          contentType: 'text/event-stream',
          body: `event: dialog_ready\ndata: ${JSON.stringify({ dialogId: body['dialogId'] })}\n\n`,
        });
      }
      const path = new URL(route.request().url()).pathname;
      const body = route.request().postDataJSON() as Record<string, unknown>;
      if (body['workspaceId'] !== workspaceId) return route.fulfill({ status: 403 });
      if (path.endsWith('/sessions')) {
        if (networkUnavailable)
          return route.fulfill({
            status: 409,
            json: { code: 'cloud_network_unavailable' },
          });
        connectionId = String(body['connectionId']);
        return route.fulfill({
          status: typeof body['dialogId'] === 'string' ? 200 : 201,
          json: { id: '25000000-0000-4000-8000-000000000031' },
        });
      }
      if (body['connectionId'] !== connectionId) return route.fulfill({ status: 403 });
      if (path.endsWith('/login')) {
        calls.push({ name: 'browser_login', body });
        loginSubmitted = true;
        return route.fulfill({ json: { status: 'submitted' } });
      }
      if (path.endsWith('/verify')) {
        calls.push({ name: 'browser_verify', body });
        codeSubmitted = true;
        return route.fulfill({ json: { status: 'submitted' } });
      }
      if (path.endsWith('/frame')) {
        calls.push({ name: 'unexpected_frame', body });
        return route.fulfill({ status: 500 });
      }
      if (path.endsWith('/identify')) {
        if (verificationRequired && !codeSubmitted)
          return route.fulfill({ status: 422, json: { code: 'vinted_verification_required' } });
        if (rejectFirstLogin && calls.filter((call) => call.name === 'browser_login').length === 1)
          return route.fulfill({ status: 422, json: { code: 'vinted_login_rejected' } });
        if (!loginSubmitted || ++identityChecks === 1) return route.fulfill({ status: 422 });
        const connected = accounts.find((account) => account.connectionId === connectionId)!;
        connected.status = 'connected';
        connected.externalAccountId = '12345';
        return route.fulfill({
          json: {
            workspaceId,
            connectionId,
            externalAccountId: '12345',
            username: 'synthetic-user',
          },
        });
      }
      if (path.endsWith('/close')) return route.fulfill({ status: 204 });
      return route.fulfill({ status: 404 });
    });
  }
  const testSessions = new Map<
    string,
    {
      workspaceId: string;
      connectionId: string;
      id: string;
      state: 'active' | 'expired' | 'revoked' | 'interrupted';
      expiresAt: string;
      interactionCount: number;
    }
  >();
  await page.route(`${backend.origin}/**`, async (route) => {
    const url = new URL(route.request().url());
    const name = url.pathname.split('/').at(-1) ?? '';
    let body: Record<string, unknown> = {};
    if (route.request().method() === 'POST') {
      try {
        body = (route.request().postDataJSON() as Record<string, unknown>) ?? {};
      } catch {
        body = {};
      }
    }
    if (url.pathname.includes('/storage/v1/object/sign/vinted-media-library/')) {
      return route.fulfill({
        json: { signedURL: `/object/sign/vinted-media-library/${name}?token=test` },
      });
    }
    if (url.pathname.includes('/storage/v1/object/vinted-media-library/')) {
      return route.fulfill({
        json: { Id: name, Key: `vinted-media-library/${name}` },
      });
    }
    if (name === 'sales' && route.request().method() === 'GET')
      return route.fulfill(salesTableResponse([]));
    let json: unknown = [];
    if (name === 'read_sales_page') json = salesPage([]);
    if (name === 'vinted_media_library' && route.request().method() === 'POST') {
      json = { ...body, created_at: new Date().toISOString() };
    }
    if (name === 'vinted_media_folders' && route.request().method() === 'POST') {
      const now = new Date().toISOString();
      json = {
        id: 'folder-test-1',
        kind: 'custom',
        ...body,
        created_at: now,
        updated_at: now,
      };
    }
    if (name === 'vinted_media_library_usage') {
      json = {
        usedBytes: 0,
        limitBytes: 524_288_000,
        totalCount: 0,
        aiCount: 0,
        uploadCount: 0,
      };
    }
    if (name === 'ebay-account' && body['action'] === 'status')
      json = { configured: false, connection: null };
    if (name === 'ebay_reservations_read') json = [];
    if (
      name === 'marketplace_account_entries' &&
      new URL(route.request().url()).searchParams.get('body->>publicationState') === 'eq.draft'
    )
      return route.fulfill({
        headers: { 'content-range': '*/0', 'access-control-expose-headers': 'content-range' },
        ...(route.request().method() === 'HEAD' ? { body: '' } : { json: [] }),
      });
    if (name === 'marketplace_read_message_permission')
      json = { executionMode: 'cloud', allowed: false, authorizationVersion: 0 };
    if (name === 'marketplace_read_conversation_offer')
      json = {
        ok: true,
        workspaceId,
        connectionId: body['p_connection_id'],
        conversationId: body['p_conversation_id'],
        available: false,
        canSend: false,
        pending: false,
        itemId: null,
        originalPriceCents: null,
        currency: null,
      };
    if (name === 'marketplace_read_local_extension') json = { binding: null };
    if (name === 'marketplace_account_actions_read') json = { actions: [] };
    if (name === 'user') json = user;
    if (name === 'profiles') json = { id: user.id, full_name: 'Marktplatz-Test' };
    if (name === 'is_platform_operator') json = true;
    if (name === 'get_workspace_shop_state')
      json = {
        workspace_id: workspaceId,
        shop_enabled: true,
        shop_entitled: true,
        shop_version: 0,
      };
    // Der Marktplatztest verwendet einen weiterhin aktiven Bestands-Workspace.
    if (name === 'list_my_workspace_access')
      json = [
        {
          workspace_id: workspaceId,
          access_status: 'active',
          ends_at: null,
          server_time: new Date().toISOString(),
        },
      ];
    if (name === 'workspace_members') json = [{ workspace_id: workspaceId, role: 'owner' }];
    if (name === 'workspaces')
      json = [
        {
          id: workspaceId,
          name: 'Test-Workspace',
          currency: 'EUR',
          shop_enabled: true,
          shop_entitled: true,
          shop_version: 0,
          tax_mode: 'diff_25a',
          min_roi_percent: 35,
          min_profit_amount: 20,
          archived_at: null,
          setup_completed_at: '2026-09-26T00:00:00Z',
          created_at: '2026-09-26T00:00:00Z',
        },
      ];
    if (name.startsWith('marketplace_')) calls.push({ name, body });
    if (name === 'marketplace_user_settings') {
      const setting = marketplaceVisibility.get(
        new URL(route.request().url()).searchParams.get('workspace_id')?.replace('eq.', '') ?? '',
      );
      json = setting ? setting : null;
    }
    if (name === 'marketplace_save_settings') {
      const key = String(body['p_workspace_id']);
      const setting = {
        vinted: body['p_vinted'] === true,
        ebay: body['p_ebay'] === true,
        kleinanzeigen: body['p_kleinanzeigen'] === true,
      };
      if (!body['p_only_if_absent'] || !marketplaceVisibility.has(key))
        marketplaceVisibility.set(key, setting);
      json = marketplaceVisibility.get(key);
    }
    if (name === 'marketplace_can_manage') json = true;
    // Postfach-Zahl der Seitenleiste; Tests mit eigenen Gesprächen überschreiben diese Antwort.
    if (
      name === 'marketplace_read_vinted_list' &&
      body['p_kind'] === 'conversation' &&
      body['p_filter'] === 'unread'
    )
      json = { items: [], total: 0, nextCursor: null, filterCounts: { unread: 0 } };
    if (name === 'marketplace_read_listing_jobs') json = { items: [] };
    if (name === 'marketplace_read_listing_metric_changes')
      json = {
        workspaceId,
        connectionId: body['p_connection_id'],
        periodMinutes: body['p_period_minutes'],
        items: [],
      };
    if (
      [
        'marketplace_read_favorite_notifications',
        'marketplace_read_feedback_notifications',
        'marketplace_read_message_notifications',
      ].includes(name)
    )
      json = { workspaceId, items: [], unreadCount: 0 };
    if (name === 'marketplace_read_favorite_notification_settings')
      json = { workspaceId, connectionId: body['p_connection_id'], enabled: true, version: 0 };
    if (name === 'marketplace_set_favorite_notification_settings')
      json = {
        workspaceId,
        connectionId: body['p_connection_id'],
        enabled: body['p_enabled'],
        version: 1,
      };
    if (
      name === 'marketplace_read_message_notification_settings' ||
      name === 'marketplace_set_message_notification_settings' ||
      name === 'marketplace_set_notification_category_settings'
    ) {
      const connectionId = body['p_connection_id'];
      if (
        body['p_workspace_id'] !== workspaceId ||
        typeof connectionId !== 'string' ||
        !accounts.some((account) => account.connectionId === connectionId)
      )
        return route.fulfill({ status: 403, json: { code: '42501' } });
      let setting = messageNotificationSettings.get(connectionId);
      if (!setting) {
        setting = {
          workspaceId,
          connectionId,
          enabled: true,
          version: 0,
          categories: { ...notificationCategories },
        };
        messageNotificationSettings.set(connectionId, setting);
      }
      if (name !== 'marketplace_read_message_notification_settings') {
        const category = body['p_category'];
        const enabled = body['p_enabled'];
        const expectedVersion = body['p_expected_version'];
        if (
          typeof enabled !== 'boolean' ||
          typeof expectedVersion !== 'number' ||
          !Number.isSafeInteger(expectedVersion) ||
          expectedVersion < 0 ||
          (name === 'marketplace_set_notification_category_settings' &&
            (typeof category !== 'string' || !Object.hasOwn(notificationCategories, category)))
        )
          return route.fulfill({ status: 400, json: { code: '22023' } });
        if (expectedVersion !== setting.version)
          return route.fulfill({ status: 409, json: { code: '40001' } });
        const changedCategories =
          name === 'marketplace_set_notification_category_settings'
            ? [category as keyof typeof notificationCategories]
            : (
                Object.keys(notificationCategories) as (keyof typeof notificationCategories)[]
              ).filter((key) => key !== 'feedback');
        if (
          setting.version === 0 ||
          changedCategories.some((key) => setting.categories[key] !== enabled)
        ) {
          for (const key of changedCategories) setting.categories[key] = enabled;
          setting.enabled = setting.categories.messages;
          setting.version++;
        }
      }
      json = setting;
    }
    if (
      [
        'marketplace_mark_favorite_notifications',
        'marketplace_mark_feedback_notifications',
        'marketplace_mark_message_notifications',
      ].includes(name)
    )
      json = { ok: true };
    if (name === 'vinted_cloud_account_capacity')
      json = {
        used_slots: accounts.filter((account) => account.executionMode === 'cloud').length,
        free_slots: browserLogin ? 1 : 0,
      };
    if (name === 'marketplace_list_connections') json = { canManage: true, connections: accounts };
    if (name === 'marketplace_reorder_connections') {
      const identifiers = body['p_connection_ids'];
      if (
        !Array.isArray(identifiers) ||
        identifiers.length !== accounts.length ||
        new Set(identifiers).size !== accounts.length
      )
        return route.fulfill({ status: 400 });
      const reordered = identifiers.flatMap((identifier) =>
        accounts.filter((account) => account.connectionId === identifier),
      );
      if (reordered.length !== accounts.length) return route.fulfill({ status: 400 });
      accounts.splice(0, accounts.length, ...reordered);
      json = { ok: true };
    }
    if (name === 'marketplace_create_connection') {
      const account = {
        ...accounts[0],
        connectionId: '25000000-0000-4000-8000-000000000024',
        displayName: String(body['p_display_name']),
        executionMode: 'local',
      };
      accounts.push(account);
      json = account;
    }
    if (name === 'marketplace_rename_connection') {
      accounts.find((a) => a.connectionId === body['p_connection_id'])!.displayName = String(
        body['p_display_name'],
      );
      json = { ok: true };
    }
    if (name === 'marketplace_set_paused') {
      accounts.find((a) => a.connectionId === body['p_connection_id'])!.status = body['p_paused']
        ? 'paused'
        : 'needs_login';
      json = { ok: true };
    }
    if (name === 'marketplace_read_listing_photo_sources') json = { items: [] };
    if (name === 'marketplace_read_snapshot') {
      const scope = { workspaceId, connectionId: body['p_connection_id'] };
      const account = accounts.find((a) => a.connectionId === scope.connectionId)!;
      json = {
        ...scope,
        profile: {
          ...scope,
          displayName: `Profil ${account.displayName}`,
          username: 'testprofil',
          location: 'Deutschland',
          bio: 'Künstliche Daten für den Oberflächentest.',
          ...(scope.connectionId === accountIds[0] ? importedOverview?.profile : undefined),
          ...(importedFeedbacks ? { feedbacks: importedFeedbacks } : {}),
        },
        publications: {
          items: [
            {
              ...scope,
              id: 'publication-1',
              externalId: importedOverview?.publicationExternalId,
              title: 'Vintage-Schal · Testartikel',
              publicationState: 'active',
              publicationAge: importedOverview?.publicationAge,
              text: importedOverview?.text,
              textState: importedOverview?.textState,
              imageUrl: importedOverview?.imageUrl,
              imageUrls: importedOverview?.imageUrls,
              price: 29.9,
              currency: 'EUR',
              status: 'Aktiv',
              metrics: {
                views: importedOverview?.views === undefined ? 0 : importedOverview.views,
                favorites: importedOverview?.favorites ?? null,
                observedAt: importedOverview?.observedAt ?? '2026-09-26T12:00:00Z',
              },
            },
          ],
          total: importedOverview?.publicationsTotal ?? 1,
          nextCursor: null,
        },
        conversations: {
          items: [
            {
              ...scope,
              id: snapshotConversationId,
              title: 'Frage zum Schal',
              lastMessage: 'Welche Maße hat der Schal?',
              detailCheckedAt: conversationCheckedAt.get(String(scope.connectionId)) ?? null,
            },
          ],
          total: 1,
          nextCursor: null,
        },
        sales: {
          items: [
            {
              ...scope,
              id: 'sale-1',
              title: 'Verkauftes Hemd · Testartikel',
              price: 30,
              currency: 'EUR',
              status: 'Versendet',
            },
          ],
          total: 1,
          nextCursor: null,
        },
        activity: emptyPage(),
      };
    }
    if (name === 'marketplace_read_page') {
      json = {
        items: [
          {
            workspaceId,
            connectionId: body['p_connection_id'],
            conversationId: body['p_parent_id'],
            id: 'message-1',
            text: 'Welche Maße hat der Schal?',
            direction: 'inbound',
            occurredAt: '2026-09-26T12:00:00Z',
          },
        ],
        total: 1,
        nextCursor: null,
      };
    }
    if (name === 'marketplace_test_session_start') {
      const connectionId = String(body['p_connection_id']);
      const session = {
        workspaceId,
        connectionId,
        id:
          connectionId === accountIds[0]
            ? '25000000-0000-4000-8000-000000000031'
            : '25000000-0000-4000-8000-000000000032',
        state: 'active' as const,
        expiresAt: '2099-09-27T10:00:00Z',
        interactionCount: 0,
      };
      testSessions.set(connectionId, session);
      json = session;
    }
    if (name === 'marketplace_test_session_status') {
      json = testSessions.get(String(body['p_connection_id'])) ?? null;
    }
    if (name === 'marketplace_test_session_action') {
      const session = testSessions.get(String(body['p_connection_id']));
      if (session) {
        const action = body['p_action'];
        if (session.state === 'active' && action === 'ping') session.interactionCount++;
        if (session.state === 'active' && action === 'interrupt') session.state = 'interrupted';
        if (session.state === 'active' && action === 'revoke') session.state = 'revoked';
        json = { ...session, accepted: true };
      }
    }
    await route.fulfill({ json });
  });
  await mockMarketplaceAccountActions(page);
  return calls;
}
