import { expect, test, type Locator, type Page } from '@playwright/test';
import axe from 'axe-core';
import {
  accountIds,
  emptyPage,
  mockMarketplace,
  workspaceId,
} from './support/marketplace-account-fixture';
import { emptyVintedListingContent } from '../src/app/features/marketplaces/vinted/listings/models/vinted-listing-content';
import { listingCategoryFixture } from './support/vinted-listing-category-fixture';

// Termine folgen der Gerätezeitzone; die erwarteten Zeitpunkte beziehen sich auf Berlin.
test.use({ timezoneId: 'Europe/Berlin' });

/** Entwürfe werden nur auf ausdrücklichen Wunsch gespeichert. */
async function saveDraft(page: Page) {
  const editor = page.locator('app-vinted-listing-editor');
  await editor.getByRole('button', { name: 'Entwurf speichern', exact: true }).click();
  await expect(editor.getByText('Entwurf gespeichert', { exact: true })).toBeVisible();
}

async function enableActionOverview(page: Page) {
  await page.route('**/rest/v1/rpc/marketplace_read_action_overview', (route) =>
    route.fulfill({
      json: { ok: true, workspaceId, connectionId: accountIds[0], actions: [] },
    }),
  );
  await page.route('**/auth/v1/user', (route) =>
    route.fulfill({
      json: {
        id: '25000000-0000-4000-8000-000000000001',
        email: 'marketplace@example.test',
        aud: 'authenticated',
        role: 'authenticated',
        app_metadata: {},
        user_metadata: { flipbase_action_overview: true },
        created_at: '2026-09-26T00:00:00Z',
      },
    }),
  );
}

async function mockCategoryCatalog(
  page: Page,
  categories: readonly { id: number; parentId: number | null; title: string; path: string }[],
) {
  await page.route('**/rest/v1/vinted_listing_categories?*', (route) =>
    route.fulfill({
      json: categories.map(({ id, parentId, title, path }) => ({
        id,
        parent_id: parentId,
        title,
        path,
        tree_observed_at: '2026-11-04T12:00:00Z',
      })),
    }),
  );
}
async function mockShoeCategories(page: Page) {
  await mockCategoryCatalog(page, [
    { id: 1, parentId: null, title: 'Damen', path: 'Damen' },
    { id: 2, parentId: 1, title: 'Schuhe', path: 'Damen > Schuhe' },
    { id: 3, parentId: 2, title: 'Sneaker', path: 'Damen > Schuhe > Sneaker' },
  ]);
}

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });

for (const [width, theme] of [[390, 'light']] as const) {
  test.describe(`direkte Bearbeitung ${width}px`, () => {
    test.use({ hasTouch: width === 390 });

    test(`trennt Vinted-Entwürfe und speichert direkte Änderungen bei ${width}px ${theme} @marketplace-preview`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      const browserErrors: string[] = [];
      page.on('pageerror', (error) => browserErrors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error' && /NG[0-9]{4}/.test(message.text()))
          browserErrors.push(message.text());
      });
      const state = await mockDrafts(page, true);
      await page.addInitScript((theme) => localStorage.setItem('flipbase_theme', theme), theme);
      await page.route('**/rest/v1/marketplace_account_entries?**', (route) => {
        const query = new URL(route.request().url()).searchParams;
        if (query.get('body->>publicationState') !== 'eq.draft') return route.fallback();
        expect(query.get('workspace_id')).toBe(`eq.${workspaceId}`);
        expect(query.get('connection_id')).toBe(`eq.${accountIds[0]}`);
        return route.fulfill({
          headers: { 'content-range': '0-0/1', 'access-control-expose-headers': 'content-range' },
          ...(route.request().method() === 'HEAD'
            ? { body: '' }
            : {
                json: [
                  {
                    id: '25000000-0000-4000-8000-000000000099',
                    external_id: '99',
                    sort_at: '2026-10-22T10:00:00Z',
                    body: {
                      title: 'Nativer Vinted-Schal',
                      publicationState: 'draft',
                      price: 20,
                      currency: 'EUR',
                    },
                  },
                ],
              }),
        });
      });
      await page.goto('/marketplaces/vinted/listing-drafts');
      await expect(page.locator('html')).toHaveClass(
        theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/,
      );
      const native = page.getByRole('region', { name: 'Bei Vinted gespeicherte Entwürfe' });
      await expect(native.getByRole('heading', { name: 'Nativer Vinted-Schal' })).toBeVisible();
      await expect(native.locator('app-badge')).toHaveText('Vinted-Entwurf');
      await expect(native).not.toContainText('Alter unbekannt');
      await expect(native.getByRole('link')).toHaveAttribute(
        'href',
        `/marketplaces/vinted/listings/${accountIds[0]}/25000000-0000-4000-8000-000000000099`,
      );
      await checkListingSurface(page, 'app-vinted-provider-drafts');
      await page.goto(`/marketplaces/vinted/listing-drafts/${state.draft().id}`);
      const editor = page.locator('app-vinted-listing-editor');
      await editor.getByRole('textbox', { name: 'Titel', exact: true }).fill('Mein Titel');
      await editor
        .getByRole('textbox', { name: 'Beschreibung', exact: true })
        .fill('Meine Beschreibung');
      await editor.getByRole('textbox', { name: 'Verkaufspreis', exact: true }).fill('12,');
      await expect(
        editor.getByRole('button', { name: 'Daten übernehmen', exact: true }),
      ).toHaveCount(0);
      await editor.getByRole('textbox', { name: 'Verkaufspreis', exact: true }).fill('12,50');
      await saveDraft(page);
      expect(state.draft().content).toMatchObject({
        title: 'Mein Titel',
        description: 'Meine Beschreibung',
        priceCents: 1250,
      });
      expect(state.creates).toEqual([]);
      await checkListingSurface(page, 'app-vinted-listing-editor');
      expect(browserErrors).toEqual([]);
    });
  });
}

async function expectPublishingCard(page: Page) {
  await expect(page).toHaveURL(/\/marketplaces\/vinted\/listings$/);
  const card = page.locator('[data-publishing], [data-listing-row]').first();
  await expect(card).toHaveAttribute('data-publishing', 'queued');
  await expect(card).toContainText('Veröffentlichung beauftragt');
  await expect(card.locator('[data-views]')).toHaveText('0');
  await expect(card.locator('[data-favorites]')).toHaveText('0');
  await expect(
    page.getByText('Die Kontodaten konnten nicht sicher zugeordnet werden.', { exact: false }),
  ).toHaveCount(0);
  await expect(
    page.getByText('Änderungszahlen konnten nicht vollständig geladen werden.'),
  ).toHaveCount(0);
}

async function checkListingSurface(page: Page, selector: string) {
  await page.evaluate(axe.source);
  const violations = await page.evaluate(
    async (selector) =>
      (await (window as unknown as { axe: typeof axe }).axe.run(document.querySelector(selector)!))
        .violations,
    selector,
  );
  expect(violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

async function mockDrafts(
  page: Page,
  planned = false,
  accountName?: string,
  connectedAccount = planned,
  accountCount = connectedAccount ? 1 : 0,
) {
  const pixel = Buffer.from(
    await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 200;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#b6d5e8';
      context.fillRect(0, 0, 160, 200);
      context.fillStyle = '#377ca7';
      context.fillRect(30, 25, 100, 150);
      return canvas.toDataURL('image/png').split(',')[1];
    }),
    'base64',
  );
  await mockMarketplace(
    page,
    false,
    false,
    false,
    false,
    connectedAccount ? [] : undefined,
    undefined,
    false,
    accountCount,
    accountName
      ? {
          origin: process.env['PWA_TEST_BACKEND_ORIGIN'] ?? 'http://127.0.0.1:54351',
          userId: '25000000-0000-4000-8000-000000000001',
          displayName: accountName,
        }
      : undefined,
  );
  let draft = {
    id: '9007199254740999',
    workspaceId,
    connectionId: planned ? accountIds[0] : null,
    revision: 1,
    content: emptyVintedListingContent(),
    images: [] as {
      id: string;
      storagePath: string;
      fileName: string;
      mimeType: string;
      byteSize: number;
    }[],
    inventoryItemId: null,
    createdAt: '2026-10-09T12:00:00Z',
    updatedAt: '2026-10-09T12:00:00Z',
  };
  let created = planned,
    imageId = 0,
    uploads = 0,
    jobReads = 0;
  let overviewDrafts: (typeof draft)[] | null = null;
  let failNextDeletion = false;
  const draftLists: Record<string, unknown>[] = [];
  const draftDeletes: Record<string, unknown>[] = [];
  const signedImageBatches: string[][] = [];
  const previewPaths: string[] = [];
  const jobs = [
    {
      id: '3',
      workspaceId,
      connectionId: planned ? accountIds[0] : null,
      draftId: draft.id,
      draftRevision: 1,
      executionMode: 'local',
      externalAccountId: '123',
      action: 'publish',
      state: 'queued',
      version: 1,
      scheduledAt: '2026-10-25T01:30:00Z',
      timeZone: 'Europe/Berlin',
      latePolicy: 'pause_after_30_minutes',
      errorCode: null,
      externalId: null as string | null,
      providerState: null as string | null,
      verifiedAt: null as string | null,
      createdAt: draft.createdAt,
      updatedAt: draft.updatedAt,
      replacesJobId: null as string | null,
    },
  ];
  jobs.push({
    ...jobs[0],
    id: '1',
    state: 'confirmed',
    externalId: '999',
    providerState: 'processing',
    verifiedAt: draft.updatedAt,
  });
  jobs.push({ ...jobs[0], id: '2', state: 'outcome_unknown' });
  const jobCancels: Record<string, unknown>[] = [];
  const reschedules: Record<string, unknown>[] = [];
  const reserved = new Map<string, (typeof draft.images)[number]>();
  const creates: Record<string, unknown>[] = [],
    templateSaves: Record<string, unknown>[] = [],
    templateDeletes: Record<string, unknown>[] = [];
  let templates = [
    {
      id: '1',
      workspaceId,
      name: 'Meine Markenjacke',
      fields: { title: '{brand} Lieblingsjacke' },
      revision: 1,
      updatedAt: draft.updatedAt,
    },
  ];
  await mockCategoryCatalog(page, [
    { id: 1, parentId: null, title: 'Kleidung', path: 'Kleidung' },
    { id: 2, parentId: 1, title: 'Jacken', path: 'Kleidung > Jacken' },
  ]);
  await page.route('**/rest/v1/rpc/marketplace_*listing*', async (route) => {
    if (/\/marketplace_read_listing_(photo_sources|metric_changes)$/.test(route.request().url()))
      return route.fallback();
    const name = new URL(route.request().url()).pathname.split('/').at(-1);
    const body = route.request().postDataJSON() as Record<string, unknown>;
    if (name === 'marketplace_read_listing_jobs') {
      jobReads++;
      return route.fulfill({ json: { items: created ? jobs : [] } });
    }
    if (name === 'marketplace_reschedule_listing') {
      reschedules.push(body);
      const previous = jobs.find((job) => job.id === body['p_job_id']);
      if (
        !previous ||
        previous.version !== body['p_expected_version'] ||
        !['queued', 'paused'].includes(previous.state)
      )
        return route.fulfill({ status: 409, json: { code: '40001' } });
      const next = {
        ...previous,
        id: '4',
        replacesJobId: previous.id,
        draftRevision: draft.revision,
        scheduledAt: String(body['p_scheduled_at']),
        timeZone: String(body['p_time_zone']),
        latePolicy: String(body['p_late_policy']),
      };
      Object.assign(previous, { state: 'cancelled', version: previous.version + 1 });
      jobs.unshift(next);
      return route.fulfill({ json: next });
    }
    if (name === 'marketplace_cancel_listing_job') {
      jobCancels.push(body);
      const job = jobs.find((job) => job.id === body['p_job_id']);
      if (!job || body['p_expected_version'] !== job.version || job.state !== 'queued')
        return route.fulfill({ status: 409, json: { code: '40001' } });
      Object.assign(job, { state: 'cancelled', version: job.version + 1 });
      return route.fulfill({ json: job });
    }
    if (name === 'marketplace_create_listing_draft') {
      creates.push(body);
      if (!created) {
        created = true;
        draft = {
          ...draft,
          content: body['p_content'] as typeof draft.content,
          connectionId: body['p_connection_id'] as string | null,
        };
      }
    } else if (name === 'marketplace_save_listing_draft') {
      if (body['p_id'] !== draft.id || body['p_expected_revision'] !== draft.revision)
        return route.fulfill({ status: 409, json: { code: '40001' } });
      draft = {
        ...draft,
        content: body['p_content'] as typeof draft.content,
        revision: draft.revision + 1,
      };
    } else if (name === 'marketplace_reserve_listing_image') {
      const id = String(++imageId),
        storagePath = `${workspaceId}/${draft.id}/${id}.png`;
      reserved.set(id, {
        id,
        storagePath,
        fileName: String(body['p_file_name']),
        mimeType: String(body['p_mime_type']),
        byteSize: Number(body['p_byte_size']),
      });
      return route.fulfill({ json: { id, storagePath } });
    } else if (name === 'marketplace_commit_listing_image') {
      const image = reserved.get(String(body['p_image_id']));
      if (!image) return route.fulfill({ status: 400, json: { code: '22023' } });
      draft = { ...draft, images: [...draft.images, image], revision: draft.revision + 1 };
    } else if (name === 'marketplace_set_listing_image_order') {
      draft = {
        ...draft,
        images: (body['p_image_ids'] as string[]).map((id) => reserved.get(id)!),
        revision: draft.revision + 1,
      };
    } else if (name === 'marketplace_list_listing_templates')
      return route.fulfill({ json: templates });
    else if (name === 'marketplace_save_listing_template') {
      templateSaves.push(body);
      const template = {
        id: '2',
        workspaceId,
        name: String(body['p_name']),
        fields: body['p_fields'] as { title: string },
        revision: 1,
        updatedAt: draft.updatedAt,
      };
      templates = [...templates, template];
      return route.fulfill({ json: template });
    } else if (name === 'marketplace_delete_listing_template') {
      templateDeletes.push(body);
      const selected = templates.find(
        (template) =>
          template.id === body['p_id'] && template.workspaceId === body['p_workspace_id'],
      );
      if (!selected) return route.fulfill({ status: 403, json: { code: '42501' } });
      if (selected.revision !== body['p_expected_revision']) {
        return route.fulfill({ status: 409, json: { code: '40001' } });
      }
      templates = templates.filter((template) => template !== selected);
      return route.fulfill({ status: 204 });
    } else if (
      name === 'marketplace_list_listing_drafts' ||
      name === 'marketplace_list_listing_drafts_scoped'
    ) {
      draftLists.push(body);
      // Wie der Server: jeder Entwurf trägt seinen jüngsten Veröffentlichungsauftrag.
      const items = (overviewDrafts ?? (created ? [draft] : []))
        .filter(
          (entry) =>
            name !== 'marketplace_list_listing_drafts_scoped' ||
            entry.connectionId === null ||
            entry.connectionId === body['p_connection_id'],
        )
        .map((entry) => ({
          ...entry,
          publication:
            jobs.find((job) => job.draftId === entry.id && job.action === 'publish') ?? null,
        }));
      return route.fulfill({ json: { items, nextCursor: null } });
    } else if (name === 'marketplace_delete_listing_draft') {
      draftDeletes.push(body);
      const selected = (overviewDrafts ?? (created ? [draft] : [])).find(
        (entry) => entry.id === body['p_id'],
      );
      if (
        !selected ||
        body['p_workspace_id'] !== selected.workspaceId ||
        body['p_expected_revision'] !== selected.revision
      )
        return route.fulfill({ status: 409, json: { code: '40001' } });
      if (failNextDeletion) {
        failNextDeletion = false;
        return route.fulfill({ status: 409, json: { code: '55000' } });
      }
      if (overviewDrafts)
        overviewDrafts = overviewDrafts.filter((entry) => entry.id !== selected.id);
      else created = false;
      return route.fulfill({ json: null });
    }
    return route.fulfill({ json: draft });
  });
  await page.route('**/storage/v1/**', async (route) => {
    if (route.request().method() === 'POST' && route.request().url().includes('/object/sign/')) {
      const body = route.request().postDataJSON() as { paths: string[] };
      signedImageBatches.push(body.paths);
      return route.fulfill({
        json: body.paths.map((path) => ({
          path,
          signedURL: `/object/sign/marketplace-listing-media/${path}?token=fixture`,
          error: null,
        })),
      });
    }
    if (route.request().method() === 'POST') {
      uploads++;
      return route.fulfill({ json: { Key: 'marketplace-listing-media/fixture', Id: 'fixture' } });
    }
    const preview = new URL(route.request().url()).pathname.split(
      '/render/image/authenticated/marketplace-listing-media/',
    )[1];
    if (preview) previewPaths.push(preview);
    return route.fulfill({ contentType: 'image/png', body: pixel });
  });
  await page.route('**/marketplace-browser/listings/category/read', (route) =>
    route.fulfill({
      json: { fields: listingCategoryFixture(Number(route.request().postDataJSON().categoryId)) },
    }),
  );
  return {
    creates,
    templateSaves,
    templateDeletes,
    bumpTemplateRevision: (id: string) => {
      templates = templates.map((template) =>
        template.id === id ? { ...template, revision: template.revision + 1 } : template,
      );
    },
    jobCancels,
    reschedules,
    draftLists,
    draftDeletes,
    signedImageBatches,
    previewPaths,
    setOverviewDrafts: (items: (typeof draft)[]) => {
      overviewDrafts = items;
    },
    startNewDraft: () => {
      created = false;
      draft = { ...draft, content: emptyVintedListingContent(), images: [] };
    },
    failNextDelete: () => {
      failNextDeletion = true;
    },
    draft: () => draft,
    uploads: () => uploads,
    pixel,
    jobs,
    jobReads: () => jobReads,
  };
}

async function mockPublication(
  page: Page,
  enabled = true,
  loseFirstResponse = false,
  accountName?: string,
  accountCount = 1,
) {
  const state = await mockDrafts(page, true, accountName, true, accountCount);
  await page.route('**/rest/v1/rpc/marketplace_read_sync_schedule', (route) =>
    route.fulfill({
      json: {
        workspaceId,
        connectionId: route.request().postDataJSON()['p_connection_id'],
        enabled: false,
        intervalMinutes: 15,
        nextDueAt: null,
        lastAttemptAt: null,
        lastSuccessAt: null,
        pausedReason: null,
        retryAfter: null,
        authorizationVersion: 1,
      },
    }),
  );
  await page.route(/\/rest\/v1\/rpc\/marketplace_read_(vinted_)?relisting_plans$/, (route) =>
    route.fulfill({
      json: {
        items: [],
        publishing: state.jobs
          .filter((job) => !job.scheduledAt && ['queued', 'claimed', 'writing'].includes(job.state))
          .map((job) => ({ job, draft: state.draft() })),
      },
    }),
  );
  const job = { ...state.jobs[0] };
  state.jobs.splice(0);
  Object.assign(state.draft(), {
    content: {
      ...emptyVintedListingContent(),
      title: 'Meine Jako-Jacke',
      description: 'Sehr gut erhalten.',
      priceCents: 2050,
      categoryId: 2,
      categoryLabel: 'Kleidung / Jacken',
      brandId: 254956,
      brandLabel: 'Jako',
      sizeId: 208,
      sizeLabel: 'M',
      conditionId: 2,
      conditionLabel: 'Sehr gut',
      colorIds: [1],
      colorLabels: ['Schwarz'],
      materialIds: [44],
      materialLabels: ['Baumwolle'],
      packageSizeId: 2,
    },
    images: [
      {
        id: '1',
        storagePath: `${workspaceId}/${state.draft().id}/1.png`,
        fileName: 'Jacke.png',
        mimeType: 'image/png',
        byteSize: state.pixel.byteLength,
      },
    ],
  });
  let allowed = false,
    authorizationVersion = 0;
  const approvals: Record<string, unknown>[] = [],
    enqueues: Record<string, unknown>[] = [],
    revocations: Record<string, unknown>[] = [];
  await page.route('**/marketplace-browser/healthz', (route) =>
    route.fulfill({
      json: {
        ok: true,
        readOnly: false,
        apiVersion: 2,
        accountActionsEnabled: true,
        listingPublishingEnabled: enabled,
      },
    }),
  );
  await page.route('**/marketplace-browser/listings/category/read', (route) => {
    const fields = listingCategoryFixture(2);
    return route.fulfill({
      json: {
        fields: {
          ...fields,
          fields: [
            ...fields.fields,
            {
              field: 'brand',
              sizeGroupId: null,
              choices: [
                { id: 999, label: 'No Brand', disabled: false, selected: false, sizeGroupId: null },
              ],
            },
          ],
        },
      },
    });
  });
  await page.route('**/functions/v1/vinted-brand-search', (route) =>
    route.fulfill({ json: { brands: [{ id: 254956, name: 'Jako' }] } }),
  );
  await page.route(
    /\/rest\/v1\/rpc\/marketplace_(read_listing_permission|approve_listings|revoke_listings|enqueue_listing)$/,
    (route) => {
      const name = new URL(route.request().url()).pathname.split('/').at(-1);
      const body = route.request().postDataJSON() as Record<string, unknown>;
      if (name === 'marketplace_enqueue_listing') {
        enqueues.push(body);
        const queued = {
          ...job,
          id: '10',
          state: 'queued',
          executionMode: 'cloud',
          externalAccountId: '100',
          draftRevision: state.draft().revision,
          scheduledAt: body['p_scheduled_at'] ? String(body['p_scheduled_at']) : null,
          timeZone: body['p_time_zone'] ? String(body['p_time_zone']) : null,
          latePolicy: body['p_late_policy']
            ? String(body['p_late_policy'])
            : 'pause_after_30_minutes',
        };
        if (!state.jobs.length) state.jobs.unshift(queued as typeof job);
        if (loseFirstResponse && enqueues.length === 1) return route.abort('failed');
        return route.fulfill({ json: queued });
      }
      if (name === 'marketplace_approve_listings') {
        approvals.push(body);
        allowed = true;
        authorizationVersion++;
      }
      if (name === 'marketplace_revoke_listings') {
        revocations.push(body);
        allowed = false;
        authorizationVersion++;
      }
      return route.fulfill({ json: { allowed, authorizationVersion, executionMode: 'cloud' } });
    },
  );
  return { ...state, approvals, enqueues, revocations };
}

test('Kleiderschrank zeigt den gespeicherten Zuschnitt auch nach Neuladen ohne schwarzen Rand @marketplace-preview', async ({
  page,
}) => {
  const state = await mockPublication(page);
  // Verkleinerte Fassung eines Fotos mit 2268 x 4032 Pixeln, wie der Speicherdienst sie liefert.
  const photo = Buffer.from(
    await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 600;
      canvas.height = 1067;
      const context = canvas.getContext('2d')!;
      context.scale(600 / 2268, 1067 / 4032);
      context.fillStyle = '#122348';
      context.fillRect(0, 0, 2268, 4032);
      // Helles Motiv mit acht Pixeln Reserve um den Ausschnitt (32, 546, 1936, 2904).
      context.fillStyle = '#c4e6ff';
      context.fillRect(24, 538, 1952, 2920);
      return canvas.toDataURL('image/png').split(',')[1];
    }),
    'base64',
  );
  const crop = {
    x: 0.014109347442680775,
    y: 0.13541666666666666,
    width: 0.8536155202821869,
    height: 0.7202380952380952,
    rotation: 0,
  };
  const draft = { ...state.draft(), photoOptions: { resize: null, crops: { '1': crop } } };
  const scope = { workspaceId, connectionId: accountIds[0] };
  const entry = {
    ...scope,
    id: 'publication-1',
    externalId: '123',
    title: draft.content.title,
    publicationState: 'active',
  };
  await page.route('**/rest/v1/rpc/marketplace_read_snapshot', (route) =>
    route.fulfill({
      json: {
        ...scope,
        profile: null,
        publications: { items: [entry], total: 1, nextCursor: null },
        conversations: emptyPage(),
        activity: emptyPage(),
        sales: emptyPage(),
      },
    }),
  );
  await page.route('**/rest/v1/rpc/marketplace_read_listing_photo_sources', (route) =>
    route.fulfill({ json: { items: [{ externalId: entry.externalId, draft }] } }),
  );
  await page.route('**/storage/v1/render/image/**/marketplace-listing-media/**', (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      contentType: 'image/png',
      body: photo,
    }),
  );

  const selector = '[data-wardrobe-grid] app-product-thumbnail img';
  // Auch ein kurz eingeblendetes Bild ohne Zuschnitt vor der fertigen Vorschau erkennen.
  await page.addInitScript((selector) => {
    document.addEventListener(
      'load',
      (event) => {
        const image = event.target;
        if (
          image instanceof HTMLImageElement &&
          image.matches(selector) &&
          image.naturalWidth === 600
        )
          document.documentElement.dataset['uncroppedLoaded'] = 'true';
      },
      true,
    );
  }, selector);
  const thumbnail = page.locator(selector);
  await page.goto('/marketplaces/vinted/listings');
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await expect(thumbnail).toHaveAttribute('src', /^blob:/);
    await expect(thumbnail).toBeVisible();
    const preview = await thumbnail.evaluate(async (image: HTMLImageElement) => {
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      const expected = [196, 230, 255, 255];
      return {
        width: canvas.width,
        height: canvas.height,
        transform: getComputedStyle(image).transform,
        uncroppedLoaded: !!document.documentElement.dataset['uncroppedLoaded'],
        lightBlue: data.every((value, i) => Math.abs(value - expected[i % 4]) < 8),
      };
    });
    expect(preview).toEqual({
      width: 512,
      height: 768,
      transform: 'none',
      uncroppedLoaded: false,
      lightBlue: true,
    });
  }
});

for (const [width, theme] of [
  [390, 'light'],
  [1440, 'dark'],
] as const) {
  test.describe(`Verkaufsartikel kopieren ${width}px`, () => {
    test.use({ hasTouch: width === 390 });

    test(`erstellt aus einem Verkauf ein unabhängiges Inserat bei ${width}px ${theme} @marketplace-preview`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const state = await mockPublication(page);
      await page.addInitScript((value) => localStorage.setItem('flipbase_theme', value), theme);
      const scope = { workspaceId, connectionId: accountIds[0] };
      const sale = {
        ...scope,
        id: '25000000-0000-4000-8000-000000000099',
        externalId: '999',
        title: 'Meine Jako-Jacke',
        itemIds: ['123'],
        itemCount: 1,
        saleState: 'completed',
        price: 18,
        currency: 'EUR',
      };
      const source = {
        ...structuredClone(state.draft()),
        id: '71',
        content: { ...state.draft().content, sizeId: 5, conditionId: 3, materialIds: [1] },
        inventoryItemId: 'old-stock',
        relistExternalId: '122',
        images: state.draft().images.map((image) => ({
          ...image,
          id: '81',
          storagePath: `${workspaceId}/71/81.png`,
        })),
      };
      const originalSource = structuredClone(source);
      const originalSale = structuredClone(sale);
      state.startNewDraft();
      const unexpectedWrites: string[] = [];
      page.on('request', (request) => {
        if (
          /marketplace_(create_relisting_draft|enqueue_relisting|bind_relisting_entry)/.test(
            request.url(),
          ) ||
          // Lesen und Zählen (HEAD) der Übersicht sind erlaubt; nur Schreibzugriffe zählen.
          (request.url().includes('/marketplace_account_entries?') &&
            !['GET', 'HEAD'].includes(request.method()))
        )
          unexpectedWrites.push(request.url());
      });
      await page.route('**/rest/v1/rpc/marketplace_read_snapshot', (route) => {
        const empty = { items: [], total: 0, nextCursor: null };
        return route.fulfill({
          json: {
            ...scope,
            profile: null,
            publications: empty,
            conversations: empty,
            activity: empty,
            sales: { items: [sale], total: 1, nextCursor: null },
          },
        });
      });
      await page.route('**/rest/v1/marketplace_account_entries?**', (route) => {
        const kind = new URL(route.request().url()).searchParams.get('kind');
        if (kind === 'eq.sale') return route.fulfill({ json: { id: sale.id, body: sale } });
        if (kind === 'eq.publication')
          return route.fulfill({
            json: {
              id: '25000000-0000-4000-8000-000000000098',
              body: { listingContent: source.content },
            },
          });
        return route.fallback();
      });
      await page.route('**/rest/v1/rpc/marketplace_read_listing_photo_sources', (route) =>
        route.fulfill({ json: { items: [{ externalId: '123', draft: source }] } }),
      );
      await page.goto('/marketplaces/vinted/sales');
      await expect
        .poll(() => page.locator('html').evaluate((element) => element.classList.contains('dark')))
        .toBe(theme === 'dark');
      const sales = page.locator('app-vinted-sales');
      await expect(sales.getByRole('heading', { name: sale.title, exact: true })).toBeVisible();
      await sales.getByRole('link', { name: sale.title + ' neu einstellen', exact: true }).click();
      const editor = page.locator('app-vinted-listing-editor');
      await expect(editor.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
        source.content.title,
      );
      await expect(editor.getByRole('textbox', { name: 'Beschreibung', exact: true })).toHaveValue(
        source.content.description,
      );
      await expect(editor.getByRole('combobox', { name: 'Marke', exact: true })).toHaveValue(
        'Jako',
      );
      await expect(editor.getByRole('combobox', { name: 'Größe', exact: true })).toHaveValue('M');
      await editor
        .getByRole('textbox', { name: 'Titel', exact: true })
        .fill('Unabhängige neue Jacke');
      await editor
        .getByRole('textbox', { name: 'Beschreibung', exact: true })
        .fill('Neue Beschreibung für die neue Anzeige.');
      await editor.getByRole('textbox', { name: 'Verkaufspreis', exact: true }).fill('29');
      await saveDraft(page);
      expect(state.creates).toHaveLength(1);
      expect(state.creates[0]).not.toHaveProperty('p_inventory_item_id');
      expect(state.creates[0]).not.toHaveProperty('p_external_id');
      expect(state.draft().id).not.toBe(source.id);
      expect(state.draft().content).toMatchObject({
        title: 'Unabhängige neue Jacke',
        description: 'Neue Beschreibung für die neue Anzeige.',
        priceCents: 2900,
        categoryId: 2,
        brandId: 254956,
        sizeId: 5,
        conditionId: 3,
        colorIds: [1],
        materialIds: [1],
        packageSizeId: 2,
      });
      expect(state.draft().images).toHaveLength(1);
      expect(state.draft().images[0].storagePath).not.toBe(source.images[0].storagePath);
      expect(state.draft().inventoryItemId).toBeNull();
      expect(state.draft()).not.toHaveProperty('relistExternalId');
      await checkListingSurface(page, 'app-vinted-listing-editor');
      await page.screenshot({
        path: testInfo.outputPath(`sold-copy-${width}-${theme}.png`),
        fullPage: true,
      });
      await editor.getByRole('button', { name: 'Jetzt veröffentlichen', exact: true }).click();
      await expectPublishingCard(page);
      expect(state.enqueues).toHaveLength(1);
      expect(state.enqueues[0]).toMatchObject({
        p_action: 'publish',
        p_draft_id: state.draft().id,
      });
      expect(unexpectedWrites).toEqual([]);
      expect(source).toEqual(originalSource);
      expect(sale).toEqual(originalSale);
      await page.goto('/marketplaces/vinted/sales');
      await expect(sales.getByRole('heading', { name: sale.title, exact: true })).toBeVisible();
      expect(errors).toEqual([]);
    });
  });
}

for (const [width, theme] of [
  [390, 'light'],
  [1440, 'dark'],
] as const) {
  test.describe(`Importierten Verkaufsartikel übernehmen ${width}px`, () => {
    test.use({ hasTouch: width === 390 });

    test(`lädt ohne Originalarchiv Verkaufsangaben und Vinted-Foto und erlaubt das Ergänzen fehlender Fotos bei ${width}px ${theme} @marketplace-preview`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      const state = await mockPublication(page);
      state.startNewDraft();
      await page.addInitScript((value) => localStorage.setItem('flipbase_theme', value), theme);
      const scope = { workspaceId, connectionId: accountIds[0] };
      const sale = {
        ...scope,
        id: '25000000-0000-4000-8000-000000000099',
        externalId: '999',
        title: 'Importierter alter Verkauf',
        itemIds: ['123'],
        itemCount: 1,
        saleState: 'completed',
        status: 'Abgeschlossen',
        price: 18,
        currency: 'EUR',
        imageUrl: 'https://images1.vinted.net/legacy-sale.png',
      };
      const originalSale = structuredClone(sale);
      await page.route('**/rest/v1/marketplace_account_entries?**', (route) => {
        const kind = new URL(route.request().url()).searchParams.get('kind');
        if (kind === 'eq.sale') return route.fulfill({ json: { id: sale.id, body: sale } });
        if (kind === 'eq.publication') return route.fulfill({ json: null });
        return route.fallback();
      });
      await page.route('**/rest/v1/rpc/marketplace_read_listing_photo_sources', (route) =>
        route.fulfill({ json: { items: [] } }),
      );
      let photoAvailable = true;
      const source = {
        externalAccountId: '100',
        externalId: '123',
        title: 'Vollständig übernommene Laufschuhe',
        description: 'Vollständige Beschreibung mit allen Angaben.',
        priceCents: 9890,
        currency: 'EUR',
        photoReferences: Array.from(
          { length: 9 },
          (_, index) => `https://images1.vinted.net/sold-${index}.png`,
        ),
        attributeHints: {
          category_id: '2',
          category: 'Sportoberteile',
          size: '45',
          status: 'Neu, ohne Etikett',
        },
      };
      const loadedPhotos: string[] = [];
      await page.route('**/marketplace-browser/healthz', (route) =>
        route.fulfill({ json: { ok: true, accountActionsEnabled: true } }),
      );
      await page.route('**/marketplace-browser/listings/content/read', (route) => {
        expect(route.request().postDataJSON()).toMatchObject({
          ...scope,
          entryId: sale.id,
          saleItemId: '123',
        });
        return photoAvailable
          ? route.fulfill({ json: { source } })
          : route.fulfill({ status: 404 });
      });
      await page.route('**/marketplace-browser/listings/photo/read', (route) => {
        const body = route.request().postDataJSON();
        expect(body).toMatchObject({ ...scope, entryId: sale.id, saleItemId: '123' });
        if (body.sourceActionId) {
          expect(body.sourceActionId).toMatch(/^[a-f0-9-]{36}$/);
          expect(source.photoReferences).toContain(body.photoUrl);
          loadedPhotos.push(body.photoUrl);
        } else expect(body.photoUrl).toBe(sale.imageUrl);
        return photoAvailable
          ? route.fulfill({ contentType: 'image/png', body: state.pixel })
          : route.fulfill({ status: 404, json: { error: 'photo_unavailable' } });
      });
      const query = new URLSearchParams({ ...scope, copySaleId: sale.id, copyItemId: '123' });
      await page.goto('/marketplaces/vinted/listings/new?' + query);
      const editor = page.locator('app-vinted-listing-editor');
      await expect(editor.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
        source.title,
      );
      await expect(editor.getByRole('textbox', { name: 'Verkaufspreis', exact: true })).toHaveValue(
        '98,90',
      );
      await expect(
        editor.getByRole('button', {
          name: 'vinted-123-1.png zuschneiden',
          exact: true,
        }),
      ).toBeAttached();
      await expect
        .poll(() =>
          editor
            .locator('img')
            .first()
            .evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0),
        )
        .toBe(true);
      await checkListingSurface(page, 'app-vinted-listing-editor');
      await page.screenshot({
        path: testInfo.outputPath('imported-sale-copy.png'),
        fullPage: true,
      });
      await expect(editor.getByRole('textbox', { name: 'Beschreibung', exact: true })).toHaveValue(
        source.description,
      );
      expect([...loadedPhotos].sort()).toEqual([...source.photoReferences].sort());
      await expect(editor.getByRole('combobox', { name: 'Zustand', exact: true })).toContainText(
        'Neu ohne Etikett',
      );
      await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
      await expect(editor.getByRole('alert')).toHaveCount(0);
      await saveDraft(page);
      expect(state.draft().images).toHaveLength(9);
      expect(state.draft().content.categoryId).toBe(2);
      expect(state.draft().content.conditionId).not.toBeNull();
      expect(state.draft().content.conditionLabel).toBe('Neu ohne Etikett');
      expect(state.draft().inventoryItemId).toBeNull();
      expect(state.draft()).not.toHaveProperty('relistExternalId');
      photoAvailable = false;
      state.startNewDraft();
      await page.reload();
      await expect(editor.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
        sale.title,
      );
      await expect(editor.getByRole('alert')).toContainText('Vinted');
      await expect(editor.getByRole('button', { name: 'Gespeicherten Stand laden' })).toHaveCount(
        0,
      );
      await checkListingSurface(page, 'app-vinted-listing-editor');
      await editor
        .locator('input[type=file]')
        .setInputFiles({ name: 'ergänzt.png', mimeType: 'image/png', buffer: state.pixel });
      await expect(editor.getByRole('alert')).toContainText('Vinted');
      await saveDraft(page);
      expect(state.draft().images).toHaveLength(1);
      expect(state.draft().inventoryItemId).toBeNull();
      expect(state.draft()).not.toHaveProperty('relistExternalId');
      expect(sale).toEqual(originalSale);
    });
  });
}

test('hält verspätete Markenvorschläge im kurzen Bildschirm sichtbar @marketplace-preview', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 460 });
  await mockDrafts(page);
  let release!: () => void;
  let requested = false;
  const response = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/functions/v1/vinted-brand-search', async (route) => {
    requested = true;
    await response;
    await route.fulfill({
      json: {
        brands: Array.from({ length: 20 }, (_, index) => ({
          id: index + 1,
          name: `Marke ${index + 1}`,
        })),
      },
    });
  });
  await page.goto('/marketplaces/vinted/listings/new');
  const editor = page.locator('app-vinted-listing-editor');
  await editor.getByRole('combobox', { name: 'Marke', exact: true }).fill('Marke');
  await expect.poll(() => requested).toBe(true);
  const panel = editor.locator('app-vinted-listing-brand-dialog [popover]');
  await expect(panel).toBeVisible();
  release();
  await expect(page.getByRole('option', { name: 'Marke 20', exact: true })).toBeAttached();
  await expect
    .poll(async () => {
      const box = await panel.boundingBox();
      return box ? box.y + box.height : 9999;
    })
    .toBeLessThanOrEqual(452);
});

for (const missing of ['account', 'photos'] as const) {
  test(`fokussiert ${missing === 'account' ? 'das fehlende Zielkonto' : 'die fehlenden Fotos'} nach angeforderter Prüfung @marketplace-preview`, async ({
    page,
  }) => {
    const state = await mockPublication(page, true, false, undefined, 2);
    if (missing === 'account') state.draft().connectionId = null;
    else state.draft().images = [];
    await page.goto('/marketplaces/vinted/listing-drafts/9007199254740999');
    const editor = page.locator('app-vinted-listing-editor');
    await editor.getByRole('button', { name: 'Jetzt veröffentlichen', exact: true }).click();
    await expect(
      missing === 'account'
        ? editor.getByRole('combobox', { name: 'Zielkonto für diesen Entwurf', exact: true })
        : editor.getByRole('button', { name: 'Bilder hinzufügen', exact: true }),
    ).toBeFocused();
    if (missing === 'photos') {
      await expect(
        editor.getByRole('group', { name: 'Fotos', exact: true }),
      ).toHaveAccessibleDescription(/Foto/);
      await page.evaluate(axe.source);
      expect(
        await page.evaluate(
          async () =>
            (await (window as unknown as { axe: typeof axe }).axe.run('app-vinted-listing-editor'))
              .violations,
        ),
      ).toEqual([]);
    }
    expect(state.approvals).toEqual([]);
    expect(state.enqueues).toEqual([]);
  });
}

for (const width of [1440, 390])
  for (const dark of [false, true]) {
    test(`Veröffentlichung ohne zweite Prüfseite planen bei ${width}px ${dark ? 'dunkel' : 'hell'} @marketplace-preview`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      const longAccountName = width === 390 ? 'MeinStore' + 'A'.repeat(100) : undefined;
      const state = await mockPublication(page, true, false, longAccountName);
      if (dark) await page.addInitScript(() => localStorage.setItem('flipbase_theme', 'dark'));
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto('/marketplaces/vinted/listing-drafts/9007199254740999');
      const editor = page.locator('app-vinted-listing-editor');
      const aiPhoto = editor.getByRole('checkbox', {
        name: 'Meine Fotos wurden mit KI erstellt oder verändert',
      });
      await aiPhoto.click();
      await saveDraft(page);
      await page.reload();
      await expect(aiPhoto).toHaveAttribute('aria-checked', 'true');
      await expect(
        page.getByRole('navigation', { name: 'Schritte der Inseraterstellung' }),
      ).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Inserat prüfen' })).toHaveCount(0);
      await expect(editor.getByRole('button', { name: 'Jetzt veröffentlichen' })).toBeEnabled();

      await editor.getByRole('button', { name: 'Veröffentlichung planen' }).click();
      const planner = page.getByRole('dialog', { name: 'Veröffentlichung planen', exact: true });
      await planner.getByRole('button', { name: 'In einer Stunde', exact: true }).click();
      await page.evaluate(axe.source);
      expect(
        await page.evaluate(
          async () => (await (window as unknown as { axe: typeof axe }).axe.run()).violations,
        ),
      ).toEqual([]);
      await planner.getByRole('button', { name: 'Termin übernehmen', exact: true }).click();
      await expect(planner).not.toBeVisible();
      await expect.poll(() => state.enqueues.length).toBe(1);
      // Nach der Beauftragung schließt der Editor; die Übersicht zeigt den geplanten Auftrag.
      await expect(page).toHaveURL(/\/marketplaces\/vinted\/listing-drafts$/);
      await expect(page.locator('[data-draft-publication]').first()).toContainText(
        'Veröffentlichung beauftragt',
      );
      await expect(page.locator('app-vinted-listing-editor')).toHaveCount(0);
      await page.screenshot({
        path: testInfo.outputPath(`publication-${width}-${dark ? 'dark' : 'light'}.png`),
        fullPage: false,
      });
      expect(state.approvals).toEqual([
        {
          p_workspace_id: workspaceId,
          p_connection_id: accountIds[0],
          p_expected_external_account_id: '100',
        },
      ]);
      expect(state.enqueues[0]).toMatchObject({
        p_draft_id: state.draft().id,
        p_expected_revision: state.draft().revision,
        p_action: 'publish',
        p_ai_photo: true,
        p_time_zone: 'Europe/Berlin',
        p_late_policy: 'pause_after_30_minutes',
      });
      expect(Date.parse(String(state.enqueues[0]['p_scheduled_at']))).toBeGreaterThan(Date.now());
      expect(state.uploads()).toBe(0);
      expect(errors).toEqual([]);
    });
  }
test('Serverfreigabe und unvollständige Angaben verhindern neue Inserataufträge @marketplace-preview', async ({
  page,
}) => {
  const state = await mockPublication(page, false);
  Object.assign(state.draft(), { content: { ...state.draft().content, description: '' } });
  await page.goto('/marketplaces/vinted/listing-drafts/9007199254740999');
  const editor = page.locator('app-vinted-listing-editor');
  await expect(
    editor.getByRole('textbox', { name: 'Beschreibung', exact: true }),
  ).not.toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('button', { name: 'Jetzt veröffentlichen', exact: true }).click();
  await expect(editor.getByRole('textbox', { name: 'Beschreibung', exact: true })).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await expect(
    page.getByRole('button', { name: 'Jetzt veröffentlichen', exact: true }),
  ).toBeEnabled();
  await expect(editor.getByRole('textbox', { name: 'Beschreibung', exact: true })).toBeFocused();
  expect(state.approvals).toEqual([]);
  expect(state.enqueues).toEqual([]);
  await editor
    .getByRole('textbox', { name: 'Beschreibung', exact: true })
    .fill('Vollständige Beschreibung.');
  await page.getByRole('button', { name: 'Jetzt veröffentlichen', exact: true }).click();
  const feedback = page.locator('app-vinted-listing-publication-preview');
  await expect(feedback.getByText(/Veröffentlichung ist derzeit nicht verfügbar/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Inserat prüfen' })).toHaveCount(0);
  await expect(
    feedback.getByRole('button', { name: 'Denselben Auftrag erneut prüfen' }),
  ).toHaveCount(0);
  expect(state.approvals).toEqual([]);
  expect(state.enqueues).toEqual([]);
});

test('Fotogrenze gilt bei der Auswahl, unvollständiger Entwurf bleibt speicherbar @marketplace-preview', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await mockDrafts(page);
  await page.goto('/marketplaces/vinted/listings/new');
  const editor = page.locator('app-vinted-listing-editor');
  await editor.locator('input[type=file]').setInputFiles(
    Array.from({ length: 21 }, (_, index) => ({
      name: `foto-${index + 1}.png`,
      mimeType: 'image/png',
      buffer: state.pixel,
    })),
  );
  await expect(editor.getByText(/20 von 20 Fotos/)).toBeVisible();
  await expect(
    editor.getByRole('alert').filter({ hasText: 'Du kannst höchstens 20 Bilder auswählen.' }),
  ).toBeVisible();
  await saveDraft(page);
  expect(state.draft().images).toHaveLength(20);
  expect(state.draft().content.title).toBe('');
  expect(state.draft().content.priceCents).toBeNull();
  await page.evaluate(axe.source);
  expect(
    await page.evaluate(
      async () =>
        (
          await (window as unknown as { axe: typeof axe }).axe.run(
            document.querySelector('app-vinted-listing-editor') as HTMLElement,
          )
        ).violations,
    ),
  ).toEqual([]);
  await page.screenshot({
    path: testInfo.outputPath('listing-editor-missing-fields-mobile.png'),
    fullPage: false,
  });
});

test('Gelesene Textgrenzen erscheinen vor der Veröffentlichung und kürzen vorhandenen Text nicht @marketplace-preview', async ({
  page,
}) => {
  const state = await mockPublication(page);
  state.draft().content.title = 'T'.repeat(101);
  await page.goto('/marketplaces/vinted/listing-drafts/9007199254740999');
  const editor = page.locator('app-vinted-listing-editor');
  const title = editor.getByRole('textbox', { name: 'Titel', exact: true });
  await expect(title).not.toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('button', { name: 'Jetzt veröffentlichen', exact: true }).click();
  await expect(title).toHaveValue('T'.repeat(101));
  await expect(title).toHaveAttribute('maxlength', '100');
  await expect(title).toHaveAttribute('aria-invalid', 'true');
  await expect(
    editor.getByRole('button', { name: 'Jetzt veröffentlichen', exact: true }),
  ).toBeEnabled();
  await editor
    .getByRole('textbox', { name: 'Beschreibung', exact: true })
    .fill('Sehr gut erhalten. Ergänzung.');
  await saveDraft(page);
  expect(state.draft().content.title).toBe('T'.repeat(101));
  await page.reload();
  await expect(title).toHaveValue('T'.repeat(101));
  expect(state.enqueues).toEqual([]);
});

test('Größerer alter Entwurf behält alle Fotos und kann nicht versehentlich veröffentlicht werden @marketplace-preview', async ({
  page,
}) => {
  const state = await mockPublication(page);
  const original = state.draft().images[0];
  Object.assign(state.draft(), {
    images: Array.from({ length: 21 }, (_, index) => ({
      ...original,
      id: String(index + 1),
      fileName: `alt-${index + 1}.png`,
    })),
  });
  await page.goto('/marketplaces/vinted/listing-drafts/9007199254740999');
  const editor = page.locator('app-vinted-listing-editor');
  await expect(editor.getByText(/21 von 20 Fotos/)).toBeVisible();
  await page.getByRole('button', { name: 'Jetzt veröffentlichen', exact: true }).click();
  await expect(
    editor.getByText('Vinted erlaubt höchstens 20 Fotos pro Inserat.', { exact: true }),
  ).toBeVisible();
  await expect(
    editor.getByRole('button', { name: 'Jetzt veröffentlichen', exact: true }),
  ).toBeEnabled();
  expect(state.draft().images).toHaveLength(21);
  expect(state.enqueues).toEqual([]);
});
test('Sofortauftrag behält bei verlorener Antwort denselben Versuch @marketplace-preview', async ({
  page,
}) => {
  const state = await mockPublication(page, true, true);
  let releaseCategories!: () => void;
  const categoryGate = new Promise<void>((resolve) => (releaseCategories = resolve));
  await page.route('**/rest/v1/vinted_listing_categories?*', async (route) => {
    await categoryGate;
    await route.fallback();
  });
  await page.goto('/marketplaces/vinted/listing-drafts/9007199254740999');
  const opener = page.getByRole('button', { name: 'Jetzt veröffentlichen', exact: true });
  await expect(page.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
    'Meine Jako-Jacke',
  );
  try {
    await expect(opener).toBeDisabled();
  } finally {
    releaseCategories();
  }
  await opener.click();
  const feedback = page.locator('app-vinted-listing-publication-preview');
  const retry = feedback.getByRole('button', {
    name: 'Denselben Auftrag erneut prüfen',
    exact: true,
  });
  await expect(retry).toBeEnabled();
  await expect(feedback.getByRole('button', { name: 'Zum Editor' })).toHaveCount(0);
  await expect(
    page.locator('app-vinted-listing-editor form, app-vinted-listing-editor [inert]').last(),
  ).toHaveAttribute('inert', '');
  expect(state.enqueues).toHaveLength(1);
  await retry.click();
  await expect(feedback).not.toBeVisible();
  expect(state.enqueues).toHaveLength(2);
  expect(state.enqueues[1]).toEqual(state.enqueues[0]);
  expect(state.enqueues[0]).toMatchObject({ p_action: 'publish', p_ai_photo: false });
  expect(state.enqueues[0]['p_scheduled_at']).toBeUndefined();
  expect(state.approvals).toHaveLength(1);
  expect(state.jobs).toHaveLength(1);
  await expectPublishingCard(page);
  await expect(page.locator('[data-publishing]')).toContainText('Sehr gut');
  await page.reload();
  await expectPublishingCard(page);
  Object.assign(state.jobs[0], { state: 'failed', version: 2 });
  await expect(page.locator('[data-publishing]')).toHaveCount(0, { timeout: 15000 });
  await page.goto('/marketplaces/vinted/listing-drafts');
  await expect(page.getByRole('link', { name: /Meine Jako-Jacke/ })).toBeVisible();
});

test('Inserataufträge erscheinen ausschließlich im zentralen Aktionsmenü @marketplace-preview', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const state = await mockDrafts(page, true);
  const second = { ...state.jobs[0], id: '4', draftId: '9007199254741000', state: 'writing' };
  state.jobs.push(second);
  await enableActionOverview(page);
  await page.goto('/marketplaces/vinted/listing-drafts/9007199254740999');
  const editor = page.locator('app-vinted-listing-editor');
  const sidebar = editor.locator('[sidebar]');
  await expect(sidebar.getByRole('heading').first()).toHaveText('Preis und Versand');
  await expect(sidebar.getByRole('heading', { name: 'Vorlagen', exact: true })).toBeVisible();
  await expect(editor.getByRole('textbox', { name: 'Beschreibung', exact: true })).toHaveAttribute(
    'rows',
    '12',
  );
  const trigger = page.getByRole('button', { name: /^Laufende Aktionen \(/ });
  await expect(trigger).toBeVisible();
  await trigger.click();
  const overview = page.getByRole('dialog', { name: 'Aktionen', exact: true });
  const listings = overview.locator('app-vinted-listing-action-overview');
  await expect(overview.getByRole('alert')).toHaveCount(0);
  await expect(listings.getByText('Veröffentlichung geplant', { exact: true })).toBeVisible();
  await expect(listings.locator('[data-listing-state="writing"]')).toBeVisible();
  await expect(listings.locator('[data-listing-state="outcome_unknown"]')).toHaveCount(0);
  Object.assign(state.jobs[0], { state: 'claimed', version: 2 });
  await expect(listings.locator('[data-listing-state="claimed"]')).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    listings.locator('[data-listing-state="claimed"] app-loading-indicator'),
  ).toBeVisible();
  await expect
    .poll(() =>
      listings
        .locator('[data-listing-state="claimed"]')
        .evaluate((row) => row.getBoundingClientRect().height),
    )
    .toBeLessThan(80);
  Object.assign(state.jobs[0], {
    state: 'confirmed',
    version: 3,
    externalId: '46609',
    providerState: 'active',
    verifiedAt: '2026-10-10T00:00:00Z',
  });
  Object.assign(second, {
    state: 'confirmed',
    version: 2,
    externalId: '46610',
    providerState: 'processing',
    verifiedAt: '2026-10-10T00:00:01Z',
  });
  const toasts = page.locator('app-toast-container');
  await expect(toasts).toContainText('Veröffentlicht', {
    timeout: 15_000,
  });
  await expect(toasts).not.toContainText('Vinted prüft');
  await expect(listings.locator('[data-listing-state="confirmed"]')).toHaveCount(0);
  await expect(
    overview.getByRole('button', { name: 'Aktionsübersicht aktualisieren' }),
  ).toHaveCount(0);
  await expect(listings.getByRole('link', { name: 'Bei Vinted ansehen' })).toHaveCount(0);
  await expect(page.locator('[data-action-overview-spinner]')).toHaveCount(0);
  await page.evaluate(axe.source);
  expect(
    await page.evaluate(
      async () =>
        (
          await (window as unknown as { axe: typeof axe }).axe.run(
            document.querySelector('[role="dialog"]') as HTMLElement,
          )
        ).violations,
    ),
  ).toEqual([]);
  await expect(toasts).not.toContainText('Veröffentlicht', { timeout: 6_000 });
  expect(state.jobCancels).toEqual([]);
  expect(state.reschedules).toEqual([]);
  expect(state.uploads()).toBe(0);
  await page.screenshot({ path: testInfo.outputPath('listing-live-status.png'), fullPage: false });
});

for (const width of [1440, 390])
  for (const dark of [false, true]) {
    const fieldTest = test.extend({ hasTouch: width === 390, isMobile: width === 390 });
    const title = `Vinted-Artikelangaben auswählen bei ${width}px ${dark ? 'dunkel' : 'hell'} @marketplace-preview`;
    fieldTest(title, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      const state = await mockDrafts(page, true);
      const requests: unknown[] = [];
      await page.route('**/marketplace-browser/listings/category/read', (route) => {
        requests.push(route.request().postDataJSON());
        return route.fulfill({
          json: { fields: listingCategoryFixture(2) },
        });
      });
      if (dark) await page.addInitScript(() => localStorage.setItem('flipbase_theme', 'dark'));
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto('/marketplaces/vinted/listing-drafts/9007199254740999');
      const editor = page.locator('app-vinted-listing-editor');
      await editor.getByRole('textbox', { name: 'Titel', exact: true }).fill('Meine Jacke');
      await editor.getByRole('textbox', { name: 'Verkaufspreis', exact: true }).fill('20,50');
      const categoryTrigger = editor.getByRole('button', { name: /^Kategorie (?!entfernen)/ });
      await categoryTrigger.click();
      if (width === 390) await page.setViewportSize({ width: 320, height: 900 });
      const categorySearch = page.getByRole('combobox', { name: 'Kategorie suchen', exact: true });
      await expect(categorySearch).toBeFocused();
      await expect(categoryTrigger).toHaveCSS('box-shadow', 'none');
      await expect(categorySearch).toHaveCSS('box-shadow', /rgb\(252, 198, 1\)/);
      await categorySearch.fill('Jacken');
      const clearSearch = editor
        .locator('app-category-picker')
        .getByRole('button', { name: 'Suche zurücksetzen' });
      if (width === 390) {
        await expect(clearSearch).toHaveCSS('height', '44px');
        await clearSearch.tap();
      } else {
        await categorySearch.press('Tab');
        await expect(clearSearch).toBeFocused();
        await clearSearch.press('Enter');
      }
      await expect(categorySearch).toHaveValue('');
      await expect(categorySearch).toBeFocused();
      await categorySearch.fill('Jacken');
      await page.getByRole('option', { name: /Jacken/ }).click();
      if (width === 390) await page.setViewportSize({ width, height: 1000 });
      await saveDraft(page);
      await expect.poll(() => state.draft().content.categoryId).toBe(2);
      await expect(
        editor.getByRole('button', { name: 'Vinted-Angaben auswählen', exact: true }),
      ).toHaveCount(0);
      const size = editor.getByRole('combobox', { name: 'Größe', exact: true });
      await expect(size).toBeVisible();
      await size.click();
      await expect(page.getByRole('option', { name: 'L', exact: true })).toBeVisible();
      await page.getByRole('option', { name: 'M', exact: true }).click();
      await size.fill('nicht angebotene Größe');
      await size.press('Escape');
      await expect(size).toHaveValue('M');
      await editor.getByRole('combobox', { name: 'Zustand', exact: true }).click();
      await page.getByRole('option', { name: 'Sehr gut', exact: true }).click();
      await editor.getByRole('combobox', { name: 'Paketgröße', exact: true }).click();
      await page.getByRole('option', { name: 'Mittel', exact: true }).click();
      const colors = editor.getByRole('combobox', { name: 'Farben', exact: true });
      const colorField = editor.locator('[data-publication-field="color"] .linear-input');
      if (width === 390) {
        for (const field of [
          editor.getByRole('textbox', { name: 'Titel', exact: true }),
          size,
          editor.getByRole('combobox', { name: 'Zustand', exact: true }),
          colorField,
        ]) {
          await expect(field).toHaveCSS('height', '44px');
          await expect(field).toHaveCSS('font-size', '16px');
          await expect(field).toHaveCSS('background-clip', 'padding-box');
          const surface = await field.evaluate((element) => {
            element.scrollIntoView({ block: 'center', behavior: 'instant' });
            const rect = element.getBoundingClientRect();
            const css = getComputedStyle(element);
            return {
              visible:
                rect.height - parseFloat(css.borderTopWidth) - parseFloat(css.borderBottomWidth),
              edges: [rect.top + 1, rect.bottom - 1].every((y) =>
                element.contains(document.elementFromPoint(rect.left + rect.width / 2, y)),
              ),
            };
          });
          expect(surface).toEqual({ visible: 40, edges: true });
        }
      }
      await colors.click();
      await page.getByRole('option', { name: 'Blau', exact: true }).click();
      if (width === 390) {
        const remove = editor.getByRole('button', { name: 'Blau entfernen', exact: true });
        await expect(remove.locator('..')).toHaveCSS('height', '30px');
        await expect(remove).toHaveCSS('height', '44px');
        await expect(remove).toHaveCSS('width', '44px');
        await expect(colorField).toHaveCSS('height', '44px');
        await page.setViewportSize({ width: 320, height: 900 });
        await expect(colorField).toHaveCSS('height', '44px');
        const [clearBox, inputBox] = await Promise.all([
          remove.boundingBox(),
          colors.boundingBox(),
        ]);
        expect(clearBox!.x + clearBox!.width).toBeLessThanOrEqual(inputBox!.x);
        await remove.tap();
        await expect(remove).toHaveCount(0);
        await expect(colorField).toHaveCSS('height', '44px');
        await page.setViewportSize({ width, height: 1000 });
        await colors.tap();
        await page.getByRole('option', { name: 'Blau', exact: true }).tap();
      }
      await page.getByRole('option', { name: 'Schwarz', exact: true }).click();
      if (width === 390) {
        await expect(editor.getByRole('button', { name: 'Schwarz entfernen' })).toBeVisible();
        await expect(colorField).toHaveCSS('height', '44px');
      }
      await expect(page.getByRole('option', { name: 'Weiß', exact: true })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await page.keyboard.press('Escape');
      await editor.getByRole('combobox', { name: 'Materialien', exact: true }).click();
      await page.getByRole('option', { name: 'Baumwolle', exact: true }).click();
      await page.keyboard.press('Escape');
      await saveDraft(page);
      await expect.poll(() => state.draft().content.sizeId).toBe(5);
      expect(state.draft().content).toMatchObject({
        title: 'Meine Jacke',
        priceCents: 2050,
        conditionId: 3,
        colorIds: [9, 1],
        colorLabels: ['Blau', 'Schwarz'],
        materialIds: [1],
        packageSizeId: 2,
      });
      expect(requests).toEqual([]);
      await page.evaluate(axe.source);
      expect(
        await page.evaluate(
          async () => (await (window as unknown as { axe: typeof axe }).axe.run()).violations,
        ),
      ).toEqual([]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      ).toBe(true);
      await editor
        .locator('app-card')
        .filter({ has: page.getByRole('combobox', { name: 'Farben', exact: true }) })
        .screenshot({
          path: testInfo.outputPath(`details-${width}-${dark ? 'dark' : 'light'}.png`),
        });
      await page.screenshot({
        path: testInfo.outputPath(`fields-${width}-${dark ? 'dark' : 'light'}.png`),
        fullPage: false,
      });
      await page.reload();
      await expect(size).toHaveValue('M');
      await expect(editor.getByRole('combobox', { name: 'Paketgröße', exact: true })).toContainText(
        'Mittel',
      );
      // Ein Ausfall von Vinted darf das eigene Formular nach Neuladen nicht beeinflussen.
      await page.route('**/marketplace-browser/listings/category/read', (route) => {
        requests.push(route.request().postDataJSON());
        return route.fulfill({ status: 503, json: { error: 'Vinted nicht erreichbar' } });
      });
      await page.reload();
      await expect(size).toHaveValue('M');
      await expect(editor.getByRole('button', { name: 'Erneut laden', exact: true })).toHaveCount(
        0,
      );
      expect(requests).toEqual([]);
      await expect(editor.getByRole('combobox', { name: 'Paketgröße', exact: true })).toContainText(
        'Mittel',
      );
      expect(state.uploads()).toBe(0);
      expect(state.reschedules).toEqual([]);
      expect(state.jobCancels).toEqual([]);
      expect(errors).toEqual([]);
    });
  }

for (const width of [1440, 390])
  for (const dark of [false, true]) {
    const fieldTest = test.extend({ hasTouch: width === 390, isMobile: width === 390 });
    const title = `Vinted-Marke auswählen bei ${width}px ${dark ? 'dunkel' : 'hell'} @marketplace-preview`;
    fieldTest(title, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      const state = await mockDrafts(page, true);
      const searches: unknown[] = [];
      await page.route('**/functions/v1/vinted-brand-search', (route) => {
        searches.push(route.request().postDataJSON());
        return route.fulfill({
          json: {
            brands: [
              { id: 317425, name: 'Jako-o' },
              { id: 254956, name: 'Jako', isHvf: true },
            ],
          },
        });
      });
      if (dark) await page.addInitScript(() => localStorage.setItem('flipbase_theme', 'dark'));
      await page.goto('/marketplaces/vinted/listing-drafts/9007199254740999');
      const editor = page.locator('app-vinted-listing-editor');
      const brand = editor.getByRole('combobox', { name: 'Marke', exact: true });
      await brand.fill('Jako');
      if (width === 390) {
        const brandField = editor.locator('app-vinted-listing-brand-dialog .linear-input');
        await expect(brandField.getByRole('button', { name: 'Marke entfernen' })).toHaveCSS(
          'height',
          '44px',
        );
        await expect(brandField).toHaveCSS('height', '44px');
      }
      await expect(
        page.getByRole('option', { name: /Jako eingeschränkte Änderung/i }),
      ).toBeVisible();
      expect(searches).toEqual([{ keyword: 'Jako', workspaceId }]);
      await page.getByRole('option', { name: /Jako eingeschränkte Änderung/i }).click();
      await page.keyboard.press('Escape');
      await expect(brand).toHaveAccessibleDescription(/neu einstellen/);
      await saveDraft(page);
      await expect.poll(() => state.draft().content.brandId).toBe(254956);
      expect(state.draft().content.brandLabel).toBe('Jako');
      await page.reload();
      await expect(brand).toHaveValue('Jako');
      await brand.fill('Jako-o');
      await saveDraft(page);
      expect(state.draft().content.brandId).toBeNull();
      await brand.fill('');
      await page.getByRole('option', { name: 'Keine Marke', exact: true }).click();
      await page.keyboard.press('Escape');
      await saveDraft(page);
      expect(state.draft().content.brandLabel).toBe('Keine Marke');
      expect(state.draft().content.brandId).toBeNull();
      await page.evaluate(axe.source);
      expect(
        await page.evaluate(
          async () => (await (window as unknown as { axe: typeof axe }).axe.run()).violations,
        ),
      ).toEqual([]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      ).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath(`brand-${width}-${dark ? 'dark' : 'light'}.png`),
        fullPage: false,
      });
      expect(state.uploads()).toBe(0);
      expect(state.reschedules).toEqual([]);
    });
  }

for (const width of [1440, 390])
  for (const dark of [false, true]) {
    test(`Planung zentral ändern bei ${width}px ${dark ? 'dunkel' : 'hell'} @marketplace-preview`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      const state = await mockDrafts(page, true);
      await enableActionOverview(page);
      await page.clock.setFixedTime(new Date('2026-10-09T12:00:00Z'));
      if (dark) await page.addInitScript(() => localStorage.setItem('flipbase_theme', 'dark'));
      await page.goto('/marketplaces/vinted/listing-drafts/9007199254740999');
      const trigger = page.getByRole('button', { name: /^Laufende Aktionen \(/ });
      await trigger.click();
      const overview = page.getByRole('dialog', { name: 'Aktionen', exact: true });
      const listings = overview.locator('app-vinted-listing-action-overview');
      const opener = listings.getByRole('button', { name: 'Termin ändern', exact: true });
      await expect(opener).toBeEnabled();
      await opener.click();
      const dialog = page.getByRole('dialog', { name: 'Veröffentlichung planen', exact: true });
      const time = dialog.getByLabel('Uhrzeit', { exact: true });
      await expect(time).toHaveAttribute('type', 'time');
      await expect(time).toHaveValue('02:30');
      await expect(dialog.getByText('Zeitzone')).toHaveCount(0);
      await time.fill('03:00');
      await page.evaluate(axe.source);
      expect(
        await page.evaluate(
          async () =>
            (
              await (window as unknown as { axe: typeof axe }).axe.run(
                document.querySelector('app-vinted-listing-schedule-dialog') as HTMLElement,
              )
            ).violations,
        ),
      ).toEqual([]);
      await page.screenshot({
        path: testInfo.outputPath(`schedule-${width}-${dark ? 'dark' : 'light'}.png`),
        fullPage: false,
      });
      await dialog.getByRole('button', { name: 'Termin übernehmen', exact: true }).click();
      await expect(dialog).not.toBeVisible();
      await expect.poll(() => state.reschedules.length).toBe(1);
      expect(state.reschedules[0]).toMatchObject({
        p_job_id: '3',
        p_expected_version: 1,
        p_expected_revision: 1,
        p_scheduled_at: '2026-10-25T02:00:00.000Z',
        p_time_zone: 'Europe/Berlin',
      });
      expect(Object.keys(state.reschedules[0])).not.toContain('p_ai_photo');
      await expect(
        listings.getByText('Veröffentlichung geplant', { exact: true }).first(),
      ).toBeVisible();
      expect(state.jobCancels).toEqual([]);
    });
  }

for (const width of [1440, 390])
  for (const dark of [false, true]) {
    test(`Entwurf mit Fotos und Vorlagen bei ${width}px ${dark ? 'dunkel' : 'hell'} @marketplace-preview @core-smoke`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      const state = await mockDrafts(page, false, undefined, true, 2);
      if (dark) await page.addInitScript(() => localStorage.setItem('flipbase_theme', 'dark'));
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto('/marketplaces/vinted/listings/new');
      const editor = page.locator('app-vinted-listing-editor');
      await expect(editor.getByRole('textbox', { name: 'Titel', exact: true })).toBeVisible();
      // Bei mehreren Konten ist keines vorausgewählt.
      await expect(
        editor.getByRole('combobox', { name: 'Zielkonto für diesen Entwurf' }),
      ).toContainText('Bitte wählen');
      expect(state.creates).toHaveLength(0);
      await editor.getByRole('textbox', { name: 'Titel', exact: true }).fill('Meine Jacke');
      await editor
        .getByRole('textbox', { name: 'Beschreibung', exact: true })
        .fill('Guter Zustand.\nOhne Flecken.');
      await editor.getByRole('textbox', { name: 'Verkaufspreis', exact: true }).fill('45,50');
      await editor.getByRole('combobox', { name: 'Marke', exact: true }).fill('Testmarke');
      // Ohne ausdrückliches Speichern entsteht kein Entwurf, auch nicht nach einer Pause.
      await page.waitForTimeout(1200);
      expect(state.creates).toHaveLength(0);
      await saveDraft(page);
      // Nach dem Speichern bleibt „Inserat erstellen“ geöffnet.
      await expect(page).toHaveURL(/listings\/new$/);
      await expect(page.getByRole('heading', { name: 'Inserat erstellen' })).toBeVisible();
      await expect.poll(() => state.draft().content.priceCents).toBe(4550);
      expect(state.creates).toHaveLength(1);
      expect(state.creates[0]['p_connection_id']).toBeNull();
      // Kategorie und Standard-Artikeldetails sind auch schon vor der Wahl eines Zielkontos sichtbar.
      await expect(editor.getByRole('button', { name: /^Kategorie (?!entfernen)/ })).toBeVisible();
      await expect(editor.getByRole('combobox', { name: 'Zustand', exact: true })).toBeVisible();
      await expect(editor.getByRole('combobox', { name: 'Paketgröße', exact: true })).toBeVisible();
      await expect(
        editor.getByRole('spinbutton', { name: 'Individueller Rabatt', exact: true }),
      ).toBeVisible();
      await editor.getByRole('combobox', { name: 'Zielkonto für diesen Entwurf' }).click();
      await page.getByRole('option', { name: 'Testkonto A', exact: true }).click();
      await editor.getByRole('button', { name: /^Kategorie (?!entfernen)/ }).click();
      await expect(page.getByRole('option', { name: /Kleidung/ })).toBeVisible();
      expect(
        (await page.getByRole('dialog', { name: 'Kategorie', exact: true }).boundingBox())!.height,
      ).toBeLessThan(220);
      await page.getByRole('combobox', { name: 'Kategorie suchen', exact: true }).fill('Jacken');
      await page.getByRole('option', { name: /Jacken/ }).click();
      await saveDraft(page);
      await expect.poll(() => state.draft().content.categoryId).toBe(2);
      expect(state.draft().content.categoryLabel).toBe('Kleidung > Jacken');
      await editor.locator('input[type=file]').setInputFiles([
        { name: 'blue.png', mimeType: 'image/png', buffer: state.pixel },
        { name: 'second.png', mimeType: 'image/png', buffer: state.pixel },
      ]);
      const cropFirst = editor.getByRole('button', {
        name: 'blue.webp zuschneiden',
        exact: true,
      });
      await cropFirst.click();
      await expect(page.getByRole('dialog', { name: 'Bilddetails', exact: true })).toHaveCount(0);
      const dialog = page.getByRole('dialog', { name: 'Bild für Vinted zuschneiden', exact: true });
      await expect(
        dialog.getByRole('button', { name: 'Bild zuschneiden', exact: true }),
      ).toBeEnabled();
      const frame = dialog.locator('.ngx-ic-cropper');
      const rect = await frame.boundingBox();
      expect(rect).not.toBeNull();
      expect(rect!.width / rect!.height).toBeCloseTo(2 / 3, 1);
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
      await saveDraft(page);
      await expect.poll(() => state.draft().images.length).toBe(2);
      expect(state.draft().images.map(({ fileName }) => fileName)).toEqual([
        'blue.webp',
        'second.webp',
      ]);
      for (const photo of state.draft().images) {
        expect(photo.mimeType).toBe('image/webp');
        expect(photo.byteSize).toBeLessThan(state.pixel.length);
      }
      await expect(editor.getByText('Entwurf gespeichert', { exact: true })).toBeVisible();
      const reorderSecond = editor.getByRole('button', {
        name: 'Bild 2: second.webp verschieben',
        exact: true,
      });
      await reorderSecond.focus();
      await page.keyboard.press('ArrowLeft');
      await saveDraft(page);
      await expect.poll(() => state.draft().images[0]?.fileName).toBe('second.webp');
      expect(state.uploads()).toBe(2);
      await editor.getByRole('combobox', { name: 'Inseratvorlage auswählen' }).click();
      await page.getByRole('option', { name: 'Meine Markenjacke', exact: true }).click();
      await expect(
        editor.getByText('Neu: Testmarke Lieblingsjacke', { exact: true }),
      ).toBeVisible();
      await expect(editor.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
        'Meine Jacke',
      );
      await editor.getByRole('button', { name: 'Vorlage übernehmen', exact: true }).click();
      await expect(editor.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
        'Testmarke Lieblingsjacke',
      );
      await expect(editor.getByRole('textbox', { name: 'Verkaufspreis', exact: true })).toHaveValue(
        '45,50',
      );
      await expect(editor.getByRole('button', { name: /^Kategorie (?!entfernen)/ })).toContainText(
        'Jacken',
      );
      await editor
        .getByRole('textbox', { name: 'Neue Vorlage', exact: true })
        .fill('Jacken ohne Preis');
      await editor.getByRole('button', { name: 'Als Vorlage speichern', exact: true }).click();
      await expect.poll(() => state.templateSaves.length).toBe(1);
      expect(Object.keys(state.templateSaves[0]['p_fields'] as object).sort()).toEqual([
        'description',
        'title',
      ]);
      expect(state.templateSaves[0]['p_id']).toBeNull();
      expect(state.templateSaves[0]['p_expected_revision']).toBeNull();
      await saveDraft(page);
      await expect.poll(() => state.draft().content.title).toBe('Testmarke Lieblingsjacke');
      expect(state.creates).toHaveLength(1);
      await page.goto('/marketplaces/vinted/listing-drafts/9007199254740999');
      await expect(editor.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
        'Testmarke Lieblingsjacke',
      );
      await expect(editor.getByRole('textbox', { name: 'Verkaufspreis', exact: true })).toHaveValue(
        '45,50',
      );
      await expect(
        editor.getByRole('button', { name: 'Hauptbild: second.webp verschieben', exact: true }),
      ).toBeAttached();
      const templateSelect = editor.getByRole('combobox', { name: 'Inseratvorlage auswählen' });
      const deleteTemplate = editor.getByRole('button', { name: 'Vorlage löschen', exact: true });
      const confirmation = page.getByRole('dialog', { name: 'Vorlage löschen?', exact: true });
      const confirmDelete = confirmation.getByRole('button', {
        name: 'Vorlage löschen',
        exact: true,
      });
      const selectSavedTemplate = async (name: string) => {
        await templateSelect.click();
        await page.getByRole('option', { name, exact: true }).click();
      };
      await expect(deleteTemplate).toBeDisabled();
      await selectSavedTemplate('Jacken ohne Preis');
      await deleteTemplate.click();
      await expect(confirmation).toContainText('„Jacken ohne Preis“');
      await expect(confirmation.getByRole('button', { name: 'Abbrechen' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(deleteTemplate).toBeFocused();
      expect(state.templateDeletes).toEqual([]);

      state.bumpTemplateRevision('2');
      await deleteTemplate.click();
      await confirmDelete.click();
      await expect(page.getByRole('alert')).toContainText('Die Vorlage wurde inzwischen geändert.');
      await selectSavedTemplate('Jacken ohne Preis');
      await deleteTemplate.click();
      await confirmDelete.click();
      await expect(deleteTemplate).toBeDisabled();
      await expect(templateSelect).toBeFocused();
      expect(state.templateDeletes).toEqual([
        { p_workspace_id: workspaceId, p_id: '2', p_expected_revision: 1 },
        { p_workspace_id: workspaceId, p_id: '2', p_expected_revision: 2 },
      ]);

      expect(state.jobCancels).toEqual([]);
      await page.evaluate(axe.source);
      expect(
        await page.evaluate(
          async () =>
            (
              await (window as unknown as { axe: typeof axe }).axe.run(
                document.querySelector('app-vinted-listing-editor') as HTMLElement,
              )
            ).violations,
        ),
      ).toEqual([]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      ).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath(`draft-${width}-${dark ? 'dark' : 'light'}.png`),
        fullPage: true,
      });
      await editor.getByRole('button', { name: 'Zur Entwurfsübersicht', exact: true }).click();
      const list = page.locator('app-vinted-listing-drafts');
      await expect(list.getByText('Testmarke Lieblingsjacke', { exact: true })).toBeVisible();
      await list
        .getByRole('link')
        .filter({
          has: page.getByRole('heading', { name: 'Testmarke Lieblingsjacke', exact: true }),
        })
        .click();
      await expect(editor.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
        'Testmarke Lieblingsjacke',
      );

      const price = editor.getByRole('textbox', { name: 'Verkaufspreis', exact: true });
      await price.fill('12,');
      await templateSelect.click();
      const remainingTemplate = page.getByRole('option', {
        name: 'Meine Markenjacke',
        exact: true,
      });
      await expect(remainingTemplate).toBeVisible();
      await expect(
        page.getByRole('option', { name: 'Jacken ohne Preis', exact: true }),
      ).toHaveCount(0);
      await remainingTemplate.click();
      await deleteTemplate.click();
      await confirmDelete.click();
      await expect(templateSelect).toBeDisabled();
      await expect(
        editor.getByRole('textbox', { name: 'Neue Vorlage', exact: true }),
      ).toBeFocused();
      await expect(price).toHaveValue('12,');
      await expect(editor.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
        'Testmarke Lieblingsjacke',
      );
      expect(errors).toEqual([]);
    });
  }

for (const width of [1440, 390]) {
  test.describe(`Entwurfsübersicht bei ${width}px`, () => {
    test.use({ hasTouch: width === 390 });

    for (const dark of [false, true]) {
      test(`zeigt und löscht Entwürfe in Raster und Liste ${dark ? 'dunkel' : 'hell'} @marketplace-preview`, async ({
        page,
      }, testInfo) => {
        await page.setViewportSize({ width, height: 1000 });
        const state = await mockDrafts(page, true);
        // Diese Übersicht prüft Entwürfe ohne Veröffentlichungsauftrag.
        state.jobs.splice(0);
        if (dark) await page.addInitScript(() => localStorage.setItem('flipbase_theme', 'dark'));
        const newestTitle =
          'Neue Lieblingsjacke mit besonders langem Titel für die Entwurfsübersicht';
        const newest = {
          ...state.draft(),
          id: '9007199254741003',
          revision: 3,
          content: {
            ...emptyVintedListingContent(),
            title: newestTitle,
            priceCents: 2550,
            brandLabel: 'BesondersLangeMarkeOhneLeerzeichen',
            sizeLabel: 'M',
            conditionLabel: 'Sehr gut',
          },
          createdAt: '2026-10-20T12:00:00Z',
          updatedAt: '2026-10-20T12:00:00Z',
        };
        newest.images = ['main', 'detail'].map((name, index) => ({
          id: index === 0 ? '9' : '1',
          storagePath: `${workspaceId}/${newest.id}/${name}.png`,
          fileName: `${name}.png`,
          mimeType: 'image/png',
          byteSize: state.pixel.length,
        }));
        const older = {
          ...state.draft(),
          id: '9007199254741001',
          revision: 7,
          connectionId: null,
          content: { ...emptyVintedListingContent(), title: 'Älterer Pullover' },
          createdAt: '2026-10-18T10:00:00Z',
          updatedAt: '2026-10-22T13:00:00Z',
        };
        const unnamed = {
          ...state.draft(),
          connectionId: null,
          images: [
            {
              id: '2',
              storagePath: `${workspaceId}/${state.draft().id}/unnamed.png`,
              fileName: 'unnamed.png',
              mimeType: 'image/png',
              byteSize: state.pixel.length,
            },
          ],
          createdAt: '2026-10-15T08:00:00Z',
          updatedAt: '2026-10-21T13:00:00Z',
        };
        // Der Server liefert Erstelldaten absteigend; spätere Änderungen dürfen diese Folge nicht ersetzen.
        const drafts = [newest, older, unnamed];
        state.setOverviewDrafts(drafts);
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.goto('/marketplaces/vinted/listing-drafts');
        const overview = page.locator('app-vinted-listing-drafts');
        const cards = overview.locator('app-card');
        const links = overview.getByRole('link', { name: / bearbeiten$/ });
        const views = overview.getByRole('group', { name: 'Entwurfsansicht', exact: true });
        const gridView = views.getByRole('button', { name: 'Rasteransicht', exact: true });
        const listView = views.getByRole('button', { name: 'Listenansicht', exact: true });
        const deleteNewest = overview.getByRole('button', {
          name: `${newestTitle} löschen`,
          exact: true,
        });
        const deleteOlder = overview.getByRole('button', {
          name: 'Älterer Pullover löschen',
          exact: true,
        });
        const activate = (button: Locator) => (width === 390 ? button.tap() : button.click());

        const checkRows = async (expectAccountLabel = true) => {
          await expect(cards).toHaveCount(3);
          await expect(links).toHaveCount(3);
          const overviewBounds = (await overview.boundingBox())!;
          const firstCardBounds = (await cards.first().boundingBox())!;
          expect(Math.abs(firstCardBounds.x - overviewBounds.x)).toBeLessThanOrEqual(1);
          if ((await listView.getAttribute('aria-pressed')) === 'true') {
            expect(Math.abs(firstCardBounds.width - overviewBounds.width)).toBeLessThanOrEqual(1);
          }
          for (const [index, draft] of drafts.entries()) {
            const title = draft.content.title || 'Unbenannter Entwurf';
            await expect(links.nth(index)).toHaveAccessibleName(
              new RegExp(`${title}.* bearbeiten$`),
            );
            await expect(links.nth(index)).toHaveAttribute(
              'href',
              `/marketplaces/vinted/listing-drafts/${draft.id}`,
            );
            await expect(cards.nth(index).getByText('Entwurf', { exact: true })).toBeVisible();
            await expect(cards.nth(index).locator('time')).toHaveAttribute(
              'datetime',
              draft.createdAt,
            );
            await expect(cards.nth(index).locator('time')).toContainText(
              draft.createdAt.slice(0, 10).split('-').reverse().join('.'),
            );
          }
          await expect(cards.first()).toContainText('25,50');
          await expect(
            cards.first().getByText(/BesondersLangeMarkeOhneLeerzeichen.*\bM\b/s),
          ).toBeVisible();
          if (expectAccountLabel) await expect(cards.first()).toContainText('Testkonto A');
          else await expect(cards.first()).not.toContainText('Testkonto A');
          await expect(cards.nth(1)).toContainText('Noch offen');
          await expect(cards.nth(1)).toContainText('Noch kein Konto');
          await expect(cards.nth(1).locator('[data-product-placeholder]')).toBeVisible();
          await expect(links.locator('button, a, [role="button"]')).toHaveCount(0);
          await expect(overview.getByRole('button', { name: / löschen$/ })).toHaveCount(3);
          expect(await deleteNewest.evaluate((button) => button.closest('a'))).toBeNull();
        };
        const checkAccessibility = async () => {
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          ).toBe(true);
          expect(
            await page.evaluate(async () => {
              const result = await (window as unknown as { axe: typeof axe }).axe.run(
                document.querySelector('app-vinted-listing-drafts') as HTMLElement,
              );
              return result.violations;
            }),
          ).toEqual([]);
        };

        await expect(gridView).toHaveAttribute('aria-pressed', 'true');
        await expect(listView).toHaveAttribute('aria-pressed', 'false');
        await checkRows(false);
        const mainImage = cards.first().locator('app-product-thumbnail img');
        await expect(mainImage).toHaveAttribute('src', /^blob:/);
        await expect
          .poll(() => mainImage.evaluate((image) => (image as HTMLImageElement).naturalWidth > 0))
          .toBe(true);
        // Nur Titelbilder, jedes genau einmal und verkleinert statt als Original.
        expect([...state.previewPaths].sort()).toEqual(
          [newest.images[0].storagePath, unnamed.images[0].storagePath].sort(),
        );
        expect(state.signedImageBatches).toEqual([]);
        expect(state.draftLists.at(-1)).toMatchObject({ p_workspace_id: workspaceId, p_query: '' });
        const gridBounds = (await cards.first().boundingBox())!;
        const gridImageWidth = (await cards.first().locator('app-product-thumbnail').boundingBox())!
          .width;
        if (width === 390) {
          expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
          for (const button of [gridView, listView, deleteNewest]) {
            const bounds = (await button.boundingBox())!;
            expect(bounds.width).toBeGreaterThanOrEqual(44);
            expect(bounds.height).toBeGreaterThanOrEqual(44);
          }
        }
        await page.evaluate(axe.source);
        await checkAccessibility();
        await page.screenshot({
          path: testInfo.outputPath(`draft-overview-grid-${width}-${dark ? 'dark' : 'light'}.png`),
          fullPage: true,
        });

        await activate(listView);
        await expect(listView).toHaveAttribute('aria-pressed', 'true');
        await expect(gridView).toHaveAttribute('aria-pressed', 'false');
        await checkRows();
        expect(
          (await cards.first().locator('app-product-thumbnail').boundingBox())!.width,
        ).toBeLessThan(gridImageWidth);
        expect((await cards.first().boundingBox())!.height).toBeLessThan(gridBounds.height);
        expect((await cards.first().boundingBox())!.width).toBeGreaterThan(width / 2);
        await expect(mainImage).toHaveAttribute('src', /^blob:/);
        await checkAccessibility();
        await page.screenshot({
          path: testInfo.outputPath(`draft-overview-list-${width}-${dark ? 'dark' : 'light'}.png`),
          fullPage: true,
        });

        await gridView.focus();
        await page.keyboard.press('Enter');
        await expect(gridView).toHaveAttribute('aria-pressed', 'true');
        await listView.focus();
        await page.keyboard.press('Space');
        await expect(listView).toHaveAttribute('aria-pressed', 'true');
        expect(state.previewPaths).toHaveLength(2);

        await activate(deleteNewest);
        const dialog = page.getByRole('dialog', { name: 'Entwurf löschen?', exact: true });
        await expect(dialog).toContainText(newestTitle);
        expect(state.draftDeletes).toHaveLength(0);
        await activate(dialog.getByRole('button', { name: 'Abbrechen', exact: true }));
        await expect(dialog).not.toBeVisible();
        await expect(deleteNewest).toBeFocused();
        expect(state.draftDeletes).toHaveLength(0);
        await checkRows();

        state.failNextDelete();
        await activate(deleteOlder);
        await activate(dialog.getByRole('button', { name: 'Löschen', exact: true }));
        await expect(dialog).not.toBeVisible();
        await expect(overview.getByRole('alert')).toContainText(
          'Dieser Entwurf hat noch eine geplante, laufende oder ungeklärte Veröffentlichung.',
        );
        await expect(deleteOlder).toBeEnabled();
        await checkRows();
        expect(state.draftDeletes).toEqual([
          { p_workspace_id: workspaceId, p_id: older.id, p_expected_revision: older.revision },
        ]);

        await activate(deleteNewest);
        await activate(dialog.getByRole('button', { name: 'Löschen', exact: true }));
        await expect(dialog).not.toBeVisible();
        await expect(overview.getByText('Entwurf gelöscht.', { exact: true })).toBeVisible();
        await expect(links).toHaveCount(2);
        await expect(links.first()).toHaveAccessibleName(/Älterer Pullover.* bearbeiten$/);
        await expect(links.last()).toHaveAccessibleName(/Unbenannter Entwurf.* bearbeiten$/);
        await expect(links.first()).toBeFocused();
        await expect(deleteNewest).toHaveCount(0);
        expect(state.draftDeletes).toEqual([
          { p_workspace_id: workspaceId, p_id: older.id, p_expected_revision: older.revision },
          { p_workspace_id: workspaceId, p_id: newest.id, p_expected_revision: newest.revision },
        ]);
        await expect(page).toHaveURL(/\/marketplaces\/vinted\/listing-drafts$/);
        await page.reload();
        await expect(links).toHaveCount(2);
        await expect(deleteNewest).toHaveCount(0);
        const section = overview.getByRole('region', { name: 'Flipbase-Entwürfe', exact: true });
        const search = section.getByRole('searchbox', { name: 'Entwürfe nach Titel durchsuchen' });
        let finishFailure!: () => void;
        const pendingFailure = new Promise<void>((resolve) => (finishFailure = resolve));
        let failNextRead = true;
        await page.route(/\/rpc\/marketplace_list_listing_drafts(?:_scoped)?$/, async (route) => {
          const query = (route.request().postDataJSON() as { p_query?: unknown }).p_query;
          if (query === 'Fehlerprüfung' && failNextRead) {
            await pendingFailure;
            failNextRead = false;
            return route.fulfill({ status: 400, json: { code: 'XX000' } });
          }
          if (query === 'Kein Treffer' || query === 'Fehlerprüfung') {
            return route.fulfill({ json: { items: [], nextCursor: null } });
          }
          if (query === 'Pullover') {
            return route.fulfill({ json: { items: [older], nextCursor: null } });
          }
          return route.fallback();
        });
        await search.fill('Kein Treffer');
        await expect(
          section.getByText('Noch keine passenden Entwürfe', { exact: true }),
        ).toBeVisible();
        await expect(
          section.getByRole('link', { name: 'Inserat erstellen', exact: true }),
        ).toBeVisible();
        await expect(links).toHaveCount(0);
        await search.fill('Pullover');
        await expect(links).toHaveCount(1);
        await expect(links.first()).toHaveAccessibleName(/Älterer Pullover.* bearbeiten$/);
        await search.fill('Fehlerprüfung');
        await expect(section.getByRole('status')).toHaveText('Entwürfe werden geladen …');
        finishFailure();
        await expect(section.getByRole('alert')).toBeVisible();
        await activate(section.getByRole('button', { name: 'Erneut versuchen', exact: true }));
        await expect(section.getByRole('alert')).toHaveCount(0);
        await expect(
          section.getByText('Noch keine passenden Entwürfe', { exact: true }),
        ).toBeVisible();
        await search.fill('');
        await expect(links).toHaveCount(2);
        await page.evaluate(axe.source);
        await checkAccessibility();
        expect(errors).toEqual([]);
      });
    }
  });
}

for (const [width, theme] of [[390, 'light']] as const) {
  test.describe(`Eigenes Schuhformular ${width}px`, () => {
    test.use({ hasTouch: width === 390 });

    test(`erstellt Damenschuhe trotz ausgefallenem Vinted-Formularabruf ${width}px ${theme} @marketplace-preview`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      const state = await mockPublication(page);
      await page.addInitScript((theme) => localStorage.setItem('flipbase_theme', theme), theme);
      state.draft().content = {
        ...state.draft().content,
        title: 'Nike Sneaker',
        categoryId: 3,
        categoryLabel: 'Damen > Schuhe > Sneaker',
        brandId: null,
        brandLabel: 'Nike',
        sizeId: null,
        sizeLabel: '',
        packageSizeId: null,
      };
      await mockShoeCategories(page);
      await page.route('**/functions/v1/vinted-brand-search', (route) =>
        route.fulfill({ json: { brands: [{ id: 53, name: 'Nike' }] } }),
      );
      const categoryRequests: unknown[] = [];
      await page.route('**/marketplace-browser/listings/category/read', (route) => {
        categoryRequests.push(route.request().postDataJSON());
        return route.fulfill({
          status: 503,
          json: { error: 'Vinted-Auswahl konnte nicht geladen werden' },
        });
      });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto('/marketplaces/vinted/listing-drafts/9007199254740999');
      await expect(page.locator('html')).toHaveClass(
        theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/,
      );
      const editor = page.locator('app-vinted-listing-editor');
      const size = editor.getByRole('combobox', { name: 'Größe', exact: true });
      await size.click();
      await expect(page.getByRole('option', { name: 'M', exact: true })).toHaveCount(0);
      await page.getByRole('option', { name: '38', exact: true }).click();
      await expect(editor.getByRole('combobox', { name: 'Zustand', exact: true })).toBeVisible();
      await expect(editor.getByRole('combobox', { name: 'Farben', exact: true })).toBeVisible();
      await expect(
        editor.getByRole('combobox', { name: 'Materialien', exact: true }),
      ).toBeVisible();
      await expect(editor.getByRole('combobox', { name: 'Paketgröße', exact: true })).toBeVisible();
      await saveDraft(page);
      expect(state.draft().content.sizeLabel).toBe('38');
      expect(state.draft().content.brandId).toBeNull();
      expect(state.draft().content.brandLabel).toBe('Nike');
      expect(state.draft().content.attributes['flipbaseListingForm']).toBe('1');
      await page.reload();
      await expect(size).toHaveValue('38');
      await page.screenshot({
        path: testInfo.outputPath(`shoes-editor-${width}-${theme}.png`),
        fullPage: true,
      });
      await editor
        .locator('app-card')
        .filter({ has: page.locator('#vinted-choice-size') })
        .screenshot({ path: testInfo.outputPath(`shoes-details-${width}-${theme}.png`) });
      await editor.getByRole('button', { name: 'Jetzt veröffentlichen', exact: true }).click();
      const parcel = editor.getByRole('combobox', { name: 'Paketgröße', exact: true });
      await expect(editor.getByText('Ergänze bitte: Paketgröße.', { exact: true })).toBeVisible();
      await parcel.click();
      await page.getByRole('option', { name: 'Mittel', exact: true }).click();
      await expect(parcel).toContainText('Mittel');
      await expect(editor.getByText('Ergänze bitte: Paketgröße.', { exact: true })).toHaveCount(0);
      await expect(
        editor.getByText('Wähle erneut bei Vinted: Marke.', { exact: true }),
      ).toBeVisible();
      const brand = editor.getByRole('combobox', { name: 'Marke', exact: true });
      await brand.fill('Nike');
      await page.getByRole('option', { name: 'Nike', exact: true }).click();
      await editor.getByRole('button', { name: 'Jetzt veröffentlichen', exact: true }).click();
      await expect.poll(() => state.draft().content.packageSizeId).toBe(2);
      expect(state.draft().content.brandId).toBe(53);
      await expect.poll(() => state.enqueues.length).toBe(1);
      await expectPublishingCard(page);
      await checkListingSurface(page, 'app-vinted-listings');
      await page.screenshot({
        path: testInfo.outputPath(`shoes-direct-${width}-${theme}.png`),
        fullPage: true,
      });
      expect(categoryRequests).toEqual([]);
      expect(errors).toEqual([]);
    });
  });
}

test('fordert bei gespeicherten Damenschuhen als Oberkategorie eine konkrete Schuhart @marketplace-preview', async ({
  page,
}) => {
  const state = await mockPublication(page);
  await mockShoeCategories(page);
  let categoryUnavailable = true;
  await page.route('**/rest/v1/vinted_listing_categories?*', (route) =>
    categoryUnavailable
      ? route.fulfill({ status: 503, json: { message: 'Kategorien nicht erreichbar' } })
      : route.fallback(),
  );
  state.draft().content = {
    ...state.draft().content,
    categoryId: 2,
    categoryLabel: 'Damen > Schuhe',
    sizeId: null,
    sizeLabel: '',
  };
  await page.goto('/marketplaces/vinted/listing-drafts/9007199254740999');
  const editor = page.locator('app-vinted-listing-editor');
  const retry = editor.getByRole('button', { name: 'Kategorien erneut laden', exact: true });
  await expect(retry).toBeVisible({ timeout: 20000 });
  await editor.getByRole('button', { name: 'Jetzt veröffentlichen', exact: true }).click();
  await expect(page.locator('app-vinted-listing-publication-preview')).toHaveCount(0);
  categoryUnavailable = false;
  await retry.click();
  await expect(retry).toHaveCount(0);
  await expect(editor.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
    'Meine Jako-Jacke',
  );
  await editor.getByRole('button', { name: 'Jetzt veröffentlichen', exact: true }).click();
  await expect(
    editor
      .locator('[data-publication-correction]')
      .getByText('Wähle unter „Schuhe“ eine passende Unterkategorie aus.', { exact: true }),
  ).toBeVisible();
  await expect(page.locator('app-vinted-listing-publication-preview')).toHaveCount(0);
  await editor
    .locator('[data-publication-correction]')
    .getByRole('button', { name: 'Kategorie ändern', exact: true })
    .click();
  await page.getByRole('combobox', { name: 'Kategorie suchen', exact: true }).fill('Schuhe');
  await expect(page.getByRole('option', { name: 'Schuhe', exact: true })).toHaveCount(0);
  await page.getByRole('option', { name: /Sneaker/ }).click();
  await expect(
    editor.getByText('Wähle unter „Schuhe“ eine passende Unterkategorie aus.', { exact: true }),
  ).toHaveCount(0);
  const size = editor.getByRole('combobox', { name: 'Größe', exact: true });
  await size.click();
  await page.getByRole('option', { name: '44,5', exact: true }).click();
  await expect(size).toHaveValue('44,5');
  expect(state.enqueues).toEqual([]);
  expect(state.draft().content.categoryId).toBe(2);
});

test('selects current scarf categories and an explicit target group in the listing editor', async ({
  page,
}) => {
  const state = await mockPublication(page);
  const providerSearches: string[] = [];
  const categoryRefreshes: unknown[] = [];
  const rejectedRequests: Record<string, unknown>[] = [];
  const packageError = 'Wähle im Entwurf einen gültigen Wert für „Paketgröße“.';
  const accountTreeRequests: string[] = [];
  await page.route('**/marketplace-browser/connections/sync/start', (route) => {
    categoryRefreshes.push(route.request().postDataJSON());
    return route.fulfill({ status: 500, json: { error: 'Unerwarteter Kontoabgleich' } });
  });
  await page.route('**/rest/v1/vinted_selling_category_snapshots*', (route) => {
    accountTreeRequests.push(route.request().url());
    return route.fulfill({ status: 503, json: { message: 'Keine Baumkopie für dieses Konto' } });
  });
  await page.route('**/rest/v1/rpc/marketplace_enqueue_listing', (route) => {
    if (rejectedRequests.length) return route.fallback();
    rejectedRequests.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ status: 400, json: { code: 'PV001', message: packageError } });
  });
  page.on('request', (request) => {
    if (request.url().includes('/marketplace-browser/listings/category/search'))
      providerSearches.push(request.url());
  });
  state.draft().content = {
    ...state.draft().content,
    categoryId: 89,
    categoryLabel: 'Damen > Accessoires > Tücher & Schals',
    sizeId: null,
    sizeLabel: '',
  };
  await mockCategoryCatalog(page, [
    {
      id: 5496,
      parentId: null,
      title: 'Modeaccessoires',
      path: 'Modeaccessoires',
    },
    {
      id: 5555,
      parentId: 5496,
      title: 'Tücher & Schals',
      path: 'Modeaccessoires > Tücher & Schals',
    },
    { id: 1, parentId: null, title: 'Damen', path: 'Damen' },
    { id: 1400, parentId: 1, title: 'Activewear', path: 'Damen > Activewear' },
    {
      id: 1440,
      parentId: 1400,
      title: 'Schals',
      path: 'Damen > Activewear > Schals',
    },
    { id: 5, parentId: null, title: 'Herren', path: 'Herren' },
    {
      id: 1460,
      parentId: 5,
      title: 'Sportartikel',
      path: 'Herren > Sportartikel',
    },
    {
      id: 1470,
      parentId: 1460,
      title: 'Schals',
      path: 'Herren > Sportartikel > Schals',
    },
  ]);
  await page.goto('/marketplaces/vinted/listing-drafts/9007199254740999');
  const editor = page.locator('app-vinted-listing-editor');
  const categoryTrigger = editor.getByRole('button', { name: /^Kategorie (?!entfernen)/ });
  await categoryTrigger.click();
  const search = page.getByRole('combobox', { name: 'Kategorie suchen', exact: true });
  const categoryPanel = editor.locator('app-category-picker').getByRole('dialog');
  await expect
    .poll(async () => {
      const trigger = await categoryTrigger.boundingBox();
      const panel = await categoryPanel.boundingBox();
      if (!trigger || !panel) return false;
      return panel.y >= trigger.y + trigger.height || panel.y + panel.height <= trigger.y;
    })
    .toBe(true);
  await search.fill('Schals');
  await expect(page.getByRole('option', { name: /Damen.*Tücher/ })).toHaveCount(0);
  await expect(page.getByRole('option', { name: /Damen.*Activewear.*Schals/ })).toBeVisible();
  await expect(page.getByRole('option', { name: /Herren.*Sportartikel.*Schals/ })).toBeVisible();
  await expect(
    editor.getByRole('button', { name: 'Kategorien für dieses Konto aktualisieren', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('option', { name: /Modeaccessoires.*Tücher/ }).click();
  await editor.getByRole('combobox', { name: 'Zielgruppe', exact: true }).click();
  await page.getByRole('option', { name: 'Herren', exact: true }).click();
  await editor.getByRole('combobox', { name: 'Paketgröße', exact: true }).click();
  await page.getByRole('option', { name: 'Mittel', exact: true }).click();
  await editor.getByRole('combobox', { name: 'Marke', exact: true }).fill('Jak');
  await page.getByRole('option', { name: 'Jako', exact: true }).click();
  await expect(editor.getByRole('combobox', { name: 'Marke', exact: true })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await saveDraft(page);
  expect(providerSearches).toEqual([]);
  expect(categoryRefreshes).toEqual([]);
  expect(accountTreeRequests).toEqual([]);
  expect(state.draft().content.categoryId).toBe(5555);
  expect(state.draft().content.attributes).toMatchObject({
    accessory_department: '575',
    accessory_department_label: 'Herren',
  });
  await editor.getByRole('button', { name: 'Jetzt veröffentlichen', exact: true }).click();
  const correction = editor.locator('[data-publication-correction]');
  await expect(correction).toContainText(packageError);
  await expect(editor.locator('[data-publication-review]')).toHaveCount(0);
  expect(
    await correction.evaluate((notice) => {
      const field = document.querySelector('#vinted-choice-package');
      return field
        ? !!(notice.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING)
        : false;
    }),
  ).toBe(true);
  await expect(editor.getByRole('textbox', { name: 'Titel', exact: true })).toBeEditable();
  await correction.getByRole('button', { name: 'Zur Angabe', exact: true }).click();
  const parcel = editor.getByRole('combobox', { name: 'Paketgröße', exact: true });
  await expect(parcel).toBeFocused();
  await parcel.click();
  await page.getByRole('option', { name: 'Klein', exact: true }).click();
  await editor.getByRole('button', { name: 'Jetzt veröffentlichen', exact: true }).click();
  await expect.poll(() => state.enqueues.length).toBe(1);
  expect(rejectedRequests).toHaveLength(1);
  expect(state.enqueues[0]['p_request_id']).not.toBe(rejectedRequests[0]['p_request_id']);
  expect(state.draft().content.packageSizeId).toBe(1);
});

test('bietet bei einem bereits veröffentlichten Entwurf eine Kopie statt erneuter Veröffentlichung an @marketplace-preview', async ({
  page,
}) => {
  const state = await mockPublication(page);
  state.jobs.push({
    id: '7',
    workspaceId,
    connectionId: accountIds[0],
    draftId: state.draft().id,
    draftRevision: 1,
    executionMode: 'cloud',
    externalAccountId: '100',
    action: 'publish',
    state: 'confirmed',
    version: 3,
    scheduledAt: null,
    timeZone: null,
    latePolicy: 'pause_after_30_minutes',
    errorCode: null,
    externalId: '46609',
    providerState: 'active',
    verifiedAt: '2026-10-10T00:00:00Z',
    createdAt: state.draft().createdAt,
    updatedAt: state.draft().updatedAt,
    replacesJobId: null,
  } as unknown as (typeof state.jobs)[number]);
  await page.goto('/marketplaces/vinted/listing-drafts/9007199254740999');
  const editor = page.locator('app-vinted-listing-editor');
  await expect(editor.getByRole('textbox', { name: 'Titel', exact: true })).toHaveValue(
    'Meine Jako-Jacke',
  );
  await editor.getByRole('button', { name: 'Jetzt veröffentlichen', exact: true }).click();
  const review = page.locator('[data-publication-review]');
  await expect(review).toContainText(
    'Für diesen Entwurf besteht bereits ein Auftrag: Veröffentlicht.',
  );
  await expect(review).not.toContainText('Laufende Aktionen');
  expect(state.enqueues).toEqual([]);
  await review.getByRole('button', { name: 'Als neuen Entwurf kopieren', exact: true }).click();
  await expect.poll(() => state.creates.length).toBe(1);
  expect(state.creates[0]).toMatchObject({
    p_workspace_id: workspaceId,
    p_content: expect.objectContaining({ title: 'Meine Jako-Jacke' }),
  });
  await expect.poll(() => state.uploads()).toBe(1);
  expect(state.enqueues).toEqual([]);
});

test('zeigt eine laufende Veröffentlichung in der Entwurfsübersicht bis zur Bestätigung @marketplace-preview', async ({
  page,
}) => {
  const state = await mockPublication(page);
  state.jobs.push({
    id: '8',
    workspaceId,
    connectionId: accountIds[0],
    draftId: state.draft().id,
    draftRevision: state.draft().revision,
    executionMode: 'cloud',
    externalAccountId: '100',
    action: 'publish',
    state: 'claimed',
    version: 2,
    scheduledAt: null,
    timeZone: null,
    latePolicy: 'pause_after_30_minutes',
    errorCode: null,
    externalId: null,
    providerState: null,
    verifiedAt: null,
    createdAt: state.draft().createdAt,
    updatedAt: state.draft().updatedAt,
    replacesJobId: null,
  } as unknown as (typeof state.jobs)[number]);
  // Ein zweiter, ungeklärter Auftrag muss auch im schmalen Raster lesbar bleiben.
  const unresolved = { ...state.draft(), id: '9007199254741000', images: [] };
  state.jobs.push(
    Object.assign(
      { ...state.jobs[0], id: '9', draftId: unresolved.id },
      {
        state: 'outcome_unknown',
        errorCode: 'provider_unconfirmed_saved_item_mismatch',
        stage: 'save_mismatch_photo_order',
        confirmationPending: false,
      },
    ),
  );
  state.setOverviewDrafts([state.draft(), unresolved]);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/marketplaces/vinted/listing-drafts');
  const overview = page.locator('app-vinted-listing-drafts');
  const card = overview.locator(`[data-draft-id="${state.draft().id}"]`);
  const status = card.locator('[data-draft-publication="claimed"]');
  await expect(status).toContainText('Wird vorbereitet');
  await expect(status).toHaveCSS('text-align', 'center');
  await expect(card.locator('app-product-thumbnail')).toHaveCSS('opacity', '0.6');
  await expect(status.locator('app-loading-indicator')).toBeVisible();
  await expect(card.getByRole('button', { name: /löschen$/ })).toBeDisabled();
  const mismatch = overview.locator('[data-draft-publication="outcome_unknown"]');
  const message = 'Die Reihenfolge der Fotos weicht bei Vinted ab';
  await expect(mismatch).toHaveText(message);
  expect(
    await mismatch.evaluate((badge) => {
      const box = badge.getBoundingClientRect();
      const image = badge.parentElement!.getBoundingClientRect();
      return (
        box.left >= image.left &&
        box.right <= image.right &&
        box.bottom <= image.bottom &&
        box.top >= image.top &&
        badge.scrollWidth <= badge.clientWidth &&
        badge.scrollHeight <= badge.clientHeight
      );
    }),
  ).toBe(true);
  await checkListingSurface(page, 'app-vinted-listing-drafts');
  // Der Server blendet den Entwurf nach der Bestätigung aus; die Übersicht folgt ohne Neuladen.
  state.setOverviewDrafts([unresolved]);
  await expect(card).toHaveCount(0, { timeout: 15_000 });
  await overview.getByRole('button', { name: 'Listenansicht', exact: true }).click();
  await expect(mismatch.locator('[title]')).toHaveAttribute('title', message);
  await checkListingSurface(page, 'app-vinted-listing-drafts');
});

test('ergänzt ein neues Vinted-Inserat aus Originalfotos nach KI-Vorschau @marketplace-preview', async ({
  page,
}) => {
  const state = await mockDrafts(page, true);
  await page.route('**/functions/v1/vinted-brand-search', (route) =>
    route.fulfill({ json: { brands: [{ id: 254956, name: 'Jako' }] } }),
  );
  await mockCategoryCatalog(page, [
    { id: 1, parentId: null, title: 'Kleidung', path: 'Kleidung' },
    { id: 2, parentId: 1, title: 'Jacken', path: 'Kleidung > Jacken' },
    { id: 3, parentId: 1, title: 'Daunenjacken', path: 'Kleidung > Daunenjacken' },
  ]);
  let requests = 0;
  await page.route('**/functions/v1/vinted-listing-ai', (route) => {
    const body = route.request().postDataJSON();
    if (body.action === 'usage')
      return route.fulfill({
        json: {
          used: 2,
          limit: 1000,
          unknown: 0,
          estimatedUsd: 0.0004,
          prices: { rewrite: 1, details: 2, 'generate-background': 25 },
          recent: [],
        },
      });
    expect(body.photos[0]).toMatch(/^data:image\/jpeg;base64,/);
    requests++;
    if (requests === 2) {
      expect(body.action).toBe('optimize');
      expect(body.reviewDetails).toBe(true);
      expect(body.articleNotes).toBe('Weiße Daunenjacke, nicht blau.');
      expect(body.categoryChoices).toContain('Kleidung > Daunenjacken');
      expect(body.facts).toMatchObject({
        category: 'Kleidung > Jacken',
        color: 'Blau',
        material: 'Baumwolle',
      });
      return route.fulfill({
        json: {
          suggestion: {
            title: 'Weiße Daunenjacke',
            description: 'Ich verkaufe eine weiße Daunenjacke.',
            category: 'Kleidung > Daunenjacken',
            brand: 'Jako',
            size: 'M',
            condition: 'Sehr gut',
            color: 'Weiß',
            material: 'Baumwolle',
          },
        },
      });
    }
    expect(body.action).toBe('complete');
    return route.fulfill({
      json: {
        suggestion: {
          title: 'Jeansjacke',
          description: 'Blauer Denim mit Knöpfen.',
          category: 'Jacken',
          brand: 'Jako',
          size: 'M',
          condition: 'Gut',
          color: 'Blau',
          material: 'Baumwolle',
        },
      },
    });
  });
  await page.goto('/marketplaces/vinted/listings/new');
  const editor = page.locator('app-vinted-listing-editor');
  const generate = editor.getByRole('button', { name: 'Inserat mit KI vervollständigen' });
  await expect(generate).toBeDisabled();
  await editor
    .locator('input[type=file]')
    .setInputFiles({ name: 'jacke.png', mimeType: 'image/png', buffer: state.pixel });
  // Das einzige Konto ist das Ziel, eine Auswahl entfällt.
  await expect(editor.getByRole('combobox', { name: 'Zielkonto für diesen Entwurf' })).toHaveCount(
    0,
  );
  await generate.click();
  const dialog = page.getByRole('dialog', { name: 'Inserat mit KI vervollständigen' });
  await expect(dialog.getByText('Jeansjacke')).toBeVisible();
  await expect(dialog.getByText('Kleidung > Jacken')).toBeVisible();
  await expect(dialog.getByText('M', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Jako', { exact: true })).toBeVisible();
  await page.evaluate(axe.source);
  expect(
    (
      await page.evaluate(() =>
        (window as unknown as { axe: typeof axe }).axe.run('app-vinted-listing-ai'),
      )
    ).violations,
  ).toEqual([]);
  expect(requests).toBe(1);
  await dialog.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(editor.getByRole('textbox', { name: 'Titel', exact: false }).first()).toHaveValue(
    'Jeansjacke',
  );
  await expect(
    editor.getByRole('textbox', { name: 'Beschreibung', exact: false }).first(),
  ).toHaveValue('Blauer Denim mit Knöpfen.');
  await editor.getByRole('button', { name: 'Inserat mit KI optimieren' }).click();
  const review = page.getByRole('dialog', { name: 'Inserat mit KI optimieren' });
  await review
    .getByRole('textbox', { name: 'Artikelhinweis (optional)' })
    .fill('Weiße Daunenjacke, nicht blau.');
  await review.getByRole('button', { name: 'Optimieren', exact: true }).click();
  await expect(review.getByText('Bisher Blau')).toBeVisible();
  await expect(review.getByText('Vorschlag Weiß')).toBeVisible();
  await expect(review.getByRole('checkbox', { name: 'Material' })).toHaveCount(0);
  await review.getByRole('checkbox', { name: 'Zustand' }).click();
  await expect(review.getByRole('checkbox', { name: 'Zustand' })).not.toBeChecked();
  const category = review.getByRole('checkbox', { name: 'Kategorie' });
  await category.click();
  await expect(review.getByRole('checkbox', { name: 'Farbe' })).toBeChecked();
  await category.click();
  await page.evaluate(axe.source);
  expect(
    await review.evaluate(async (dialog) =>
      (await (window as unknown as { axe: typeof axe }).axe.run(dialog)).violations.map(
        ({ id }) => id,
      ),
    ),
  ).toEqual([]);
  await review.getByRole('button', { name: 'Übernehmen' }).click();
  expect(requests).toBe(2);
  await saveDraft(page);
  expect(state.draft().content).toMatchObject({
    title: 'Weiße Daunenjacke',
    categoryId: 3,
    brandId: 254956,
    sizeLabel: 'M',
    conditionLabel: 'Gut',
    colorLabels: ['Weiß'],
    materialLabels: ['Baumwolle'],
  });
  await editor.getByRole('button', { name: 'KI-Verbrauch' }).click();
  await expect(page.getByText('2 von 1000 Credits')).toBeVisible();
});
