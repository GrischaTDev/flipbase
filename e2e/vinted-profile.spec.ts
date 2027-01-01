import { expect, test, type Page } from '@playwright/test';
import axe from 'axe-core';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { accountIds, mockMarketplace, workspaceId } from './support/marketplace-account-fixture';

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });
// Eine Telefon- und eine Desktopvariante; das Farbschema wechselt zwischen beiden.
for (const [width, theme] of [
  [390, 'light'],
  [1440, 'dark'],
] as const) {
  const profileTest = test.extend({ hasTouch: width <= 834, isMobile: width <= 834 });
  profileTest(
    `bearbeitet Vinted-Profil mit echter Stadtauswahl ${width}px ${theme} @marketplace-preview @core-smoke`,
    async ({ page }) => {
      await page.setViewportSize({
        width,
        height: width === 390 ? 844 : 900,
      });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const original = {
        about:
          'Vintage aus Hannover. Hier findest du ausgesuchte Jeans, Strick und Jacken aus zweiter Hand.\nIch messe gern nach, wenn du Fragen zur Passform hast.',
        city: 'Hannover',
        showCity: true,
        language: 'de-DE',
        country: 'Deutschland',
        imageUrl: null,
        languages: [
          { id: 'de-DE', label: 'Deutsch (German)' },
          { id: 'en-DE', label: 'English (English)' },
        ],
        canUploadPhoto: true,
      };
      const importedProfile = {
        location: original.city,
        username: 'testprofil',
        bio: original.about,
        profileDetails: original,
      };
      await mockMarketplace(
        page,
        true,
        false,
        false,
        false,
        [
          {
            id: 'member-review',
            authorName: 'Lina',
            rating: 5,
            isAutomatic: false,
            text: 'Schneller Versand.',
          },
          {
            id: 'automatic-review',
            authorName: 'Vinted',
            rating: 5,
            isAutomatic: true,
            text: 'Verkauf abgeschlossen.',
          },
        ],
        { publicationsTotal: 1, profile: importedProfile },
      );
      await page.route('**/marketplace-browser/healthz', (route) =>
        route.fulfill({
          json: {
            ok: true,
            readOnly: false,
            apiVersion: 2,
            accountActionsEnabled: true,
            scheduledSync: { enabled: true, authorizationVersion: 1, allowedIntervals: [15] },
          },
        }),
      );
      await page.route('**/rest/v1/rpc/marketplace_read_wallet_balances', (route) =>
        route.fulfill({
          json: [
            {
              connection_id: accountIds[0],
              available_cents: 8450,
              pending_cents: 2600,
              currency: 'EUR',
              payout_allowed: true,
              observed_at: '2026-12-08T09:00:00Z',
            },
          ],
        }),
      );
      await page.addInitScript((theme) => localStorage.setItem('flipbase_theme', theme), theme);
      await page.route('**/rest/v1/rpc/marketplace_read_sync_schedule', (route) =>
        route.fulfill({
          json: {
            workspaceId,
            connectionId: route.request().postDataJSON().p_connection_id,
            enabled: true,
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
      const withPhoto = width === 1440;
      let writes = 0;
      let liveReads = 0;
      await page.route('**/marketplace-browser/profile/details/read', (route) => {
        liveReads++;
        return route.abort();
      });
      await page.route('**/marketplace-browser/profile/cities/read', (route) =>
        route.fulfill({ json: { cities: [{ id: '796', label: 'Hamburg' }] } }),
      );
      await page.route('**/marketplace-browser/profile/details/save', async (route) => {
        const body = route.request().postDataJSON();
        expect(body.expected).toEqual(original);
        expect(body.changes).toMatchObject({
          about: 'Vintage aus Hamburg',
          city: 'Hamburg',
          cityId: '796',
          showCity: false,
          language: withPhoto ? 'en-DE' : 'de-DE',
        });
        if (withPhoto) {
          expect(body.changes.photo.mimeType).toBe('image/jpeg');
          expect(Buffer.from(body.changes.photo.base64, 'base64').length).toBeLessThanOrEqual(
            256 * 1024,
          );
        }
        writes++;
        importedProfile.bio = body.changes.about;
        await route.fulfill({
          json: {
            status: 'confirmed',
            profile: {
              ...original,
              about: body.changes.about,
              city: 'Hamburg',
              showCity: false,
              language: body.changes.language,
              imageUrl: withPhoto ? 'https://images1.vinted.net/t/fixture/50x50/profile.jpg' : null,
            },
          },
        });
      });
      await page.route('**/rest/v1/rpc/marketplace_read_feedback_notifications', (route) =>
        route.fulfill({
          json: {
            workspaceId,
            unreadCount: 1,
            items: [
              {
                id: '31',
                connectionId: accountIds[0],
                accountName: 'Testkonto A',
                authorName: 'Lina',
                rating: 5,
                isAutomatic: false,
                feedbackId: 'member-review',
                observedAt: new Date().toISOString(),
                read: false,
              },
            ],
          },
        }),
      );
      await page.goto('/marketplaces/vinted/overview');
      const header = page.locator('app-vinted-account-header');
      const tabs = page.getByRole('navigation', { name: 'Kontobereiche' });
      await expect(header.getByRole('heading', { name: 'Profil Testkonto A' })).toBeVisible();
      await expect(header.getByRole('link', { name: 'Profil auf Vinted ansehen' })).toHaveAttribute(
        'href',
        'https://www.vinted.de/member/100',
      );
      await expect(page.getByRole('link', { name: 'Neues Inserat' })).toHaveAttribute(
        'href',
        '/marketplaces/vinted/listings/new',
      );
      await expect(header.locator('[data-wallet-available]')).toContainText(/84[,.]50/);
      if (width < 768) {
        const external = await header
          .getByRole('link', { name: 'Profil auf Vinted ansehen' })
          .boundingBox();
        const edit = await header
          .getByRole('button', { name: 'Profil bearbeiten', exact: true })
          .boundingBox();
        expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
        expect(edit?.height).toBeGreaterThanOrEqual(44);
        expect(edit?.y).toBe(external?.y);
        expect(edit?.height).toBe(external?.height);
      }
      await checkSurface(page, 'app-vinted-account-header');
      await page.evaluate(() => window.scrollTo(0, 0));
      await screenshot(page, `vinted-account-overview-${width}-${theme}`, 'app-vinted-workspace');
      const before = await header.boundingBox();
      if (width === 1440) {
        const overview = tabs.getByRole('link', { name: 'Übersicht' });
        await overview.focus();
        await overview.press('ArrowRight');
      } else {
        await tabs.getByRole('link', { name: /Bewertungen/ }).click();
      }
      await expect(tabs.getByRole('link', { name: /Bewertungen/ })).toHaveAttribute(
        'aria-current',
        'page',
      );
      expect((await header.boundingBox())?.height).toBe(before?.height);
      await expect(page.locator('app-vinted-profile app-vinted-rating')).toHaveCount(0);
      await expect(page.locator('app-vinted-profile app-summary-metric')).toHaveCount(3);
      const filter = page.getByRole('group', { name: 'Bewertungen filtern' });
      await filter.getByRole('button', { name: 'Automatisch' }).click();
      await expect(page.getByText('Verkauf abgeschlossen.', { exact: true })).toBeVisible();
      await expect(page.getByText('Schneller Versand.', { exact: true })).toHaveCount(0);
      await filter.getByRole('button', { name: 'Von Mitgliedern' }).click();
      await expect(page.getByText('Schneller Versand.', { exact: true })).toBeVisible();
      await filter.getByRole('button', { name: 'Alle', exact: true }).click();
      await filter.getByRole('button', { name: 'Automatisch' }).click();
      await page.getByRole('button', { name: 'Benachrichtigungen', exact: true }).click();
      await page
        .locator('#header-notification-menu')
        .getByRole('link')
        .filter({ hasText: 'Neue Bewertung' })
        .click();
      const review = page.locator('article[data-feedback-id="member-review"]');
      await expect(review).toBeFocused();
      await expect(review).toBeInViewport();
      await expect(review).toHaveClass(/ring-fb-brand-strong/);
      await expect(review.locator('svg.fill-current').first()).toHaveCSS(
        'fill',
        'rgb(252, 198, 1)',
      );
      expect(
        await review.evaluate(
          (el) =>
            getComputedStyle(el).backgroundColor !==
            getComputedStyle(el.parentElement!).backgroundColor,
        ),
      ).toBe(true);
      await expect(review).not.toHaveClass(/ring-fb-brand-strong/);
      await checkSurface(page, 'app-vinted-profile');
      await screenshot(page, `vinted-reviews-${width}-${theme}`, 'app-vinted-workspace');
      await page
        .getByRole('button', {
          name: withPhoto ? 'Profilbild ändern' : 'Profil bearbeiten',
          exact: true,
        })
        .click();
      const dialog = page.getByRole('dialog', { name: 'Profil bearbeiten', exact: true });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Profil speichern' })).toBeDisabled();
      if (withPhoto)
        await expect(dialog.getByRole('button', { name: 'Profilbild ändern' })).toBeFocused();
      await expect(
        dialog.getByRole('textbox', { name: 'Über dieses Konto', exact: true }),
      ).toHaveValue(original.about);
      const about = dialog.getByRole('textbox', { name: 'Über dieses Konto' });
      const language = dialog.getByRole('combobox', { name: 'Vinted-Sprache' });
      const city = dialog.getByRole('combobox', { name: 'Standort' });
      await expect(dialog.getByText('@testprofil', { exact: true })).toBeVisible();
      const editName = dialog.getByRole('button', { name: 'Benutzernamen ändern', exact: true });
      await expect(editName).toBeVisible();
      const [bioBox, languageBox, cityBox] = await Promise.all([
        about.boundingBox(),
        language.boundingBox(),
        city.boundingBox(),
      ]);
      await city.click();
      await expect(city).toHaveAttribute('aria-expanded', 'true');
      await dialog.locator('legend + div').click({ position: { x: 2, y: 1 } });
      await expect(city).toHaveAttribute('aria-expanded', 'false');
      await expect(city).toHaveValue(original.city);
      await expect(dialog.getByRole('button', { name: 'Profil speichern' })).toBeDisabled();
      expect(
        await about.evaluate((el: HTMLTextAreaElement) => el.scrollHeight - el.clientHeight),
      ).toBeLessThanOrEqual(1);
      expect(bioBox!.height).toBeGreaterThanOrEqual(70);
      expect(languageBox!.y).toBeGreaterThan(bioBox!.y + bioBox!.height);
      expect(cityBox!.y).toBeGreaterThan(languageBox!.y + languageBox!.height);
      expect(cityBox!.width).toBeCloseTo(languageBox!.width, 0);
      if (width <= 834) {
        for (const control of [
          language,
          city,
          dialog.getByRole('button', { name: 'Profil speichern' }),
        ]) {
          const size = await control.evaluate((el) => {
            const css = getComputedStyle(el);
            return {
              height: el.getBoundingClientRect().height,
              inset: parseFloat(css.borderTopWidth),
              clip: css.backgroundClip,
            };
          });
          expect(size).toEqual({ height: 44, inset: 2, clip: 'padding-box' });
        }
      }
      await checkSurface(page, 'app-vinted-profile-editor');
      await screenshot(page, `vinted-profile-editor-${width}-${theme}`);
      await about.fill(
        Array.from({ length: 12 }, (_, line) => 'Beschreibung, Zeile ' + (line + 1)).join('\n'),
      );
      await expect
        .poll(() => about.evaluate((el: HTMLTextAreaElement) => el.scrollHeight - el.clientHeight))
        .toBeLessThanOrEqual(1);
      await expect(dialog.getByRole('button', { name: 'Profil speichern' })).toBeVisible();
      await about.fill(original.about);
      if (width <= 834) {
        await language.tap({ position: { x: 16, y: 2 } });
        await dialog.getByRole('option', { name: 'Deutsch (German)', exact: true }).click();
        await expect(dialog.getByRole('button', { name: 'Profil speichern' })).toBeDisabled();
      }
      if (width === 390) {
        await about.fill('Entwurf vor der Namensänderung');
        const frame = await page.screenshot({
          type: 'jpeg',
          clip: { x: 0, y: 0, width: 96, height: 48 },
        });
        const opens: unknown[] = [];
        const inputs: unknown[] = [];
        let closes = 0;
        await page.route('**/marketplace-browser/sessions', (route) => {
          opens.push(route.request().postDataJSON());
          return route.fallback();
        });
        await page.route('**/marketplace-browser/sessions/*/frame', (route) =>
          route.fulfill({ contentType: 'image/jpeg', body: frame }),
        );
        await page.route('**/marketplace-browser/sessions/*/input', (route) => {
          const body = route.request().postDataJSON();
          inputs.push(body);
          if (body.input.kind === 'press' && body.input.key === 'Enter')
            importedProfile.username = 'neuer_testname';
          return route.fulfill({ status: 204 });
        });
        await page.route('**/marketplace-browser/sessions/*/close', (route) => {
          closes++;
          return route.fulfill({ status: 204 });
        });
        await editName.click();
        const nameDialog = page.getByRole('dialog', {
          name: 'Benutzernamen ändern',
          exact: true,
        });
        await expect(
          nameDialog.getByAltText('Aktuelles Browserbild der Vinted-Namensänderung'),
        ).toBeVisible();
        await nameDialog
          .getByRole('textbox', { name: 'Text in aktives Feld senden' })
          .fill('neuer_testname');
        await nameDialog.getByRole('button', { name: 'Senden', exact: true }).click();
        const scope = { workspaceId, connectionId: accountIds[0] };
        await expect
          .poll(() => inputs)
          .toEqual([
            expect.objectContaining({
              ...scope,
              input: { kind: 'type', value: 'neuer_testname' },
            }),
          ]);
        await nameDialog.getByRole('button', { name: 'Enter', exact: true }).click();
        await expect.poll(() => inputs.length).toBe(2);
        await expect(nameDialog.getByRole('button', { name: 'Fertig', exact: true })).toBeEnabled();
        await nameDialog.getByRole('button', { name: 'Fertig', exact: true }).click();
        await expect(about).toHaveValue('Entwurf vor der Namensänderung');
        await expect(editName).toBeFocused();
        await expect(dialog.getByText('@neuer_testname', { exact: true })).toBeVisible();
        expect(opens).toEqual([expect.objectContaining({ ...scope, target: 'username_change' })]);
        expect(closes).toBe(1);
      }
      if (withPhoto) {
        const image = await page.screenshot({
          type: 'jpeg',
          clip: { x: 0, y: 0, width: 40, height: 40 },
        });
        await dialog
          .locator('input[type="file"]')
          .setInputFiles({ name: 'profile.jpg', mimeType: 'image/jpeg', buffer: image });
        await expect(dialog.locator('img[src^="data:image/jpeg;base64,"]')).toBeVisible();
        await dialog.getByRole('combobox', { name: 'Vinted-Sprache', exact: true }).click();
        await dialog.getByRole('option', { name: 'English (English)', exact: true }).click();
      }
      await dialog
        .getByRole('textbox', { name: 'Über dieses Konto', exact: true })
        .fill('Vintage aus Hamburg');
      const location = dialog.getByRole('combobox', { name: 'Standort', exact: true });
      await expect(location).toHaveValue(original.city);
      await location.fill('Hamburg');
      await dialog.getByRole('option', { name: 'Hamburg', exact: true }).click();
      const visibility = dialog.getByRole('checkbox', {
        name: 'Stadt im Profil anzeigen',
        exact: true,
      });
      if (width <= 834) await visibility.tap();
      else await visibility.click();
      await expect(visibility).toHaveAttribute('aria-checked', 'false');
      await dialog.getByRole('button', { name: 'Profil speichern', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(
        page.getByText('Dein Profil wurde bei Vinted gespeichert.', { exact: true }),
      ).toBeVisible();
      await tabs.getByRole('link', { name: 'Übersicht' }).click();
      await expect(header).toContainText('Vintage aus Hamburg');
      await expect(page.locator('app-vinted-overview details')).toHaveCount(0);
      expect(liveReads).toBe(0);
      expect(writes).toBe(1);
    },
  );
  profileTest(
    `öffnet auch gesperrte Kontokarten aus der Gesamtübersicht ${width}px ${theme} @marketplace-preview @core-smoke`,
    async ({ page }) => {
      await page.setViewportSize({ width, height: width <= 390 ? 844 : 1000 });
      await page.emulateMedia({
        reducedMotion: 'reduce',
        colorScheme: theme as 'light' | 'dark',
      });
      const accounts = [
        {
          displayName: 'Juna Winter',
          accountBanned: false,
          lastSyncedAt: '2026-12-08T09:00:00Z',
        },
        {
          displayName: 'Studio Archiv',
          accountBanned: true,
          lastSyncedAt: '2026-12-08T08:00:00Z',
        },
      ].map((account, index) => ({
        ...account,
        workspaceId,
        connectionId: accountIds[index],
        marketplace: 'vinted',
        status: 'connected',
        executionMode: 'cloud',
        externalAccountId: String(100 + index),
        capabilities: {},
        allowedActions: [],
      }));
      const bio = 'Kuratiertes aus den Neunzigern.';
      await mockMarketplace(page, true, false, false, false, [
        { id: 'existing-review', authorName: 'Lina', rating: 5, text: 'Alles in Ordnung.' },
      ]);
      let phone = '';
      let rejectFirstSave = true;
      await page.route('**/rest/v1/vinted_account_phones*', async (route) => {
        const request = route.request();
        const params = new URL(request.url()).searchParams;
        const connection_id = accountIds[1];
        if (request.method() === 'GET')
          return route.fulfill({ json: phone ? [{ connection_id, phone_number: phone }] : [] });
        if (request.method() === 'POST') {
          expect(request.postDataJSON()).toMatchObject({
            connection_id,
            workspace_id: workspaceId,
          });
          if (rejectFirstSave) {
            rejectFirstSave = false;
            return route.fulfill({ status: 400, json: { message: 'Testfehler' } });
          }
        } else {
          expect(params.get('connection_id')).toBe('eq.' + connection_id);
        }
        phone = request.method() === 'DELETE' ? '' : request.postDataJSON().phone_number;
        return route.fulfill({ json: { connection_id } });
      });
      await page.addInitScript((theme) => localStorage.setItem('flipbase_theme', theme), theme);
      await page.route('**/rest/v1/rpc/marketplace_list_connections', (route) =>
        route.fulfill({ json: { canManage: true, connections: accounts } }),
      );
      await page.route('**/rest/v1/rpc/marketplace_read_snapshot', (route) => {
        const account = accounts.find(
          ({ connectionId }) => connectionId === route.request().postDataJSON().p_connection_id,
        )!;
        const empty = { items: [], total: 0, nextCursor: null };
        const scope = { workspaceId, connectionId: account.connectionId };
        return route.fulfill({
          json: {
            ...scope,
            profile: {
              ...scope,
              displayName: account.displayName,
              username: account.accountBanned ? 'studio.archiv' : 'juna.winter',
              bio,
              feedbackCount: 42,
              feedbackReputation: 0.96,
            },
            publications: empty,
            conversations: empty,
            sales: empty,
            activity: empty,
          },
        });
      });
      await page.route('**/rest/v1/marketplace_*account_entries*', (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (params.get('kind') === 'eq.profile')
          return route.fulfill({
            json: [
              {
                body: {
                  username:
                    params.get('connection_id') === 'eq.' + accountIds[1]
                      ? 'studio.archiv'
                      : 'juna.winter',
                  bio,
                  feedbackCount: 42,
                  feedbackReputation: 0.96,
                },
              },
            ],
          });
        return route.fulfill({
          status: 200,
          headers: {
            'content-range': '0-23/24',
            'access-control-expose-headers': 'content-range',
          },
          body: '',
        });
      });
      await page.route('**/rest/v1/rpc/marketplace_read_wallet_balances', (route) =>
        route.fulfill({
          json: accounts.map(({ connectionId }) => ({
            connection_id: connectionId,
            available_cents: 1890,
            pending_cents: 900,
            currency: 'EUR',
            payout_allowed: true,
            observed_at: '2026-12-08T08:00:00Z',
          })),
        }),
      );

      await page.route('**/rest/v1/rpc/marketplace_read_vinted_list', (route) => {
        const kind = route.request().postDataJSON().p_kind;
        const title =
          kind === 'publication'
            ? 'Vintage-Levis 501'
            : kind === 'conversation'
              ? 'Frage zur Bundweite'
              : 'Wollpullover';
        return route.fulfill({
          json: {
            items: [{ id: 'preview-' + kind, workspaceId, connectionId: accountIds[0], title }],
            total: kind === 'publication' ? 48 : kind === 'conversation' ? 13 : 24,
            nextCursor: null,
            filterCounts: {},
          },
        });
      });

      await page.goto('/marketplaces/vinted/overview');
      const view = page.getByRole('combobox', { name: 'Vinted-Konto auswählen' });
      await view.click();
      await page.getByRole('option', { name: 'Alle Konten', exact: true }).click();
      const cards = page.getByRole('list', { name: 'Vinted-Konten', exact: true });
      const card = cards
        .getByRole('listitem')
        .filter({ has: page.getByRole('heading', { name: 'Studio Archiv', exact: true }) });
      const status = card.locator('[data-account-preview-status]');
      const open = card.getByRole('link', { name: 'Kontoübersicht Studio Archiv öffnen' });
      await expect(cards.getByRole('listitem')).toHaveCount(2);
      await expect(status).toContainText('Bei Vinted gesperrt');
      await expect(status.getByText('Bei Vinted gesperrt')).toHaveClass(
        /text-fb-badge-on-critical/,
      );
      await expect(card).toContainText('42 Bewertungen');
      await expect(page.getByText('Vintage-Levis 501')).toBeVisible();
      await expect(card.locator('[data-wallet-available]')).toContainText('18,90');
      await expect(card.getByText(bio)).toHaveCount(0);
      await expect(cards.getByRole('link', { name: /Bewertungen ansehen/ })).toHaveCount(0);
      const titleBox = await card.getByRole('heading', { name: 'Studio Archiv' }).boundingBox();
      const statusBox = await status.boundingBox();
      expect(statusBox!.x).toBeGreaterThan(titleBox!.x);
      const listings = (await card.getByText('Inserate', { exact: true }).boundingBox())!;
      const walletLabel = (await card.getByText('Guthaben', { exact: true }).boundingBox())!;
      expect(walletLabel.y).toBeCloseTo(listings.y, 0);
      expect(walletLabel.x).toBeGreaterThan(listings.x + listings.width);
      const addPhone = card.getByRole('button', { name: /Telefonnummer hinzufügen/ });
      await addPhone.click();
      const dialog = page.getByRole('dialog', { name: /Telefonnummer/ });
      const field = dialog.getByRole('textbox', { name: 'Telefonnummer' });
      const save = dialog.getByRole('button', { name: 'Speichern' });
      await expect(save).toBeDisabled();
      await field.fill('12');
      await expect(save).toBeDisabled();
      await field.fill('0170 000-0001');
      await checkSurface(page, '[role="dialog"]');
      const position = await save.boundingBox();
      await save.click();
      await expect(dialog.getByRole('alert')).toContainText('Speichern fehlgeschlagen');
      await expect(field).toHaveValue('0170 000-0001');
      expect(await save.boundingBox()).toEqual(position);
      await save.click();
      await expect(card).toContainText('01700000001');
      await expect(cards.getByText('01700000001')).toHaveCount(1);
      await checkSurface(page, 'app-vinted-account-summaries');
      await screenshot(page, `vinted-alle-konten-${width}-${theme}`, 'app-vinted-workspace');
      await screenshot(
        page,
        `vinted-kontokarten-${width}-${theme}`,
        'app-vinted-account-summaries',
      );
      const amount = (await card.locator('[data-wallet-available]').boundingBox())!;
      if (width <= 834)
        await page.touchscreen.tap(amount.x + amount.width / 2, amount.y + amount.height / 2);
      else await page.mouse.click(amount.x + amount.width / 2, amount.y + amount.height / 2);
      const header = page.locator('app-vinted-account-header');
      await expect(header.getByRole('heading', { name: 'Studio Archiv' })).toBeVisible();
      await expect(view).toContainText('Studio Archiv');
      await expect(header).toContainText(bio);
      await expect(header).toContainText('01700000001');
      await header.getByRole('button', { name: /Telefonnummer bearbeiten/ }).click();
      await expect(field).toHaveValue('01700000001');
      await expect(save).toBeDisabled();
      await field.fill('+49 170 000 0002');
      await expect(save).toBeEnabled();
      await field.fill('01700000001');
      await expect(save).toBeDisabled();
      await field.fill('+49 170 000 0002');
      await save.click();
      await expect(header).toContainText('+491700000002');
      await expect(header.locator('[data-connection-status]')).toContainText('Bei Vinted gesperrt');
      await expect(header.getByRole('button', { name: 'Profil bearbeiten' })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Neues Inserat' })).toHaveCount(0);
      await page.goBack();
      await expect(view).toHaveText('Alle Konten');
      await expect(cards).toBeVisible();
      await card.getByRole('button', { name: /Telefonnummer bearbeiten/ }).click();
      await dialog.getByRole('button', { name: 'Eingabe leeren' }).click();
      await save.click();
      await expect(addPhone).toBeVisible();
      await open.press('Enter');
      await expect(header.getByRole('heading', { name: 'Studio Archiv' })).toBeVisible();
      await page.reload();
      await expect(header.getByRole('heading', { name: 'Studio Archiv' })).toBeVisible();
    },
  );
}

async function checkSurface(page: Page, selector: string) {
  await page.evaluate(axe.source);
  const violations = await page.evaluate(async (selector) => {
    const element = document.querySelector(selector);
    if (!element) throw new Error('Geprüfte Oberfläche fehlt');
    return (await (window as unknown as { axe: typeof axe }).axe.run(element)).violations;
  }, selector);
  expect(violations).toEqual([]);
  const overflow = await page.evaluate(() => {
    if (document.documentElement.scrollWidth <= innerWidth) return null;
    const offenders: string[] = [];
    for (const el of document.querySelectorAll('*')) {
      const rect = el.getBoundingClientRect();
      if (rect.right > innerWidth + 0.5) {
        offenders.push(
          `${el.tagName}.${el.className} [right=${rect.right.toFixed(1)}, width=${rect.width.toFixed(1)}]`,
        );
      }
    }
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth,
      offenders: offenders.slice(0, 15),
    };
  });
  expect(overflow).toBeNull();
}

async function screenshot(page: Page, name: string, selector = '[role="dialog"]') {
  const directory = process.env['MARKETPLACE_SCREENSHOT_DIR'];
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.locator(selector).screenshot({ path: join(directory, `${name}.png`) });
}
