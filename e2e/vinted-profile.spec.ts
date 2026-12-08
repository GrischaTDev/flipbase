import { expect, test, type Page } from '@playwright/test';
import axe from 'axe-core';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { accountIds, mockMarketplace, workspaceId } from './support/marketplace-account-fixture';

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });
for (const width of [1440, 834, 390, 320]) {
  const profileTest = test.extend({ hasTouch: width <= 834, isMobile: width <= 834 });
  for (const theme of ['light', 'dark']) {
    profileTest(
      `bearbeitet Vinted-Profil mit echter Stadtauswahl ${width}px ${theme} @marketplace-preview @core-smoke`,
      async ({ page }) => {
        await page.setViewportSize({
          width,
          height: width === 320 ? 568 : width === 390 ? 844 : width === 834 ? 1112 : 900,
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
        await page.route('**/rest/v1/marketplace_wallet_balances?**', (route) =>
          route.fulfill({
            json: [
              {
                connection_id: accountIds[0],
                available_cents: 8450,
                pending_cents: 2600,
                currency: 'EUR',
                has_bank_account: true,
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
        const withPhoto = width === 1440 && theme === 'light';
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
                imageUrl: withPhoto
                  ? 'https://images1.vinted.net/t/fixture/50x50/profile.jpg'
                  : null,
              },
            },
          });
        });
        await page.goto('/marketplaces/vinted/overview');
        const header = page.locator('app-vinted-account-header');
        const tabs = page.getByRole('navigation', { name: 'Kontobereiche' });
        await expect(header.getByRole('heading', { name: 'Profil Testkonto A' })).toBeVisible();
        await expect(
          header.getByRole('link', { name: 'Profil auf Vinted ansehen' }),
        ).toHaveAttribute('href', 'https://www.vinted.de/member/100');
        await expect(page.getByRole('link', { name: 'Neues Inserat' })).toHaveAttribute(
          'href',
          /connectionId=/,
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
            expect(size).toEqual({ height: 44, inset: 5, clip: 'padding-box' });
          }
        }
        await checkSurface(page, 'app-vinted-profile-editor');
        await screenshot(page, `vinted-profile-editor-${width}-${theme}`);
        await about.fill(
          Array.from({ length: 12 }, (_, line) => 'Beschreibung, Zeile ' + (line + 1)).join('\n'),
        );
        await expect
          .poll(() =>
            about.evaluate((el: HTMLTextAreaElement) => el.scrollHeight - el.clientHeight),
          )
          .toBeLessThanOrEqual(1);
        await expect(dialog.getByRole('button', { name: 'Profil speichern' })).toBeVisible();
        await about.fill(original.about);
        if (width <= 834) {
          await language.tap({ position: { x: 16, y: 2 } });
          await dialog.getByRole('option', { name: 'Deutsch (German)', exact: true }).click();
          await expect(dialog.getByRole('button', { name: 'Profil speichern' })).toBeDisabled();
        }
        if ((width === 390 && theme === 'light') || (width === 834 && theme === 'dark')) {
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
          await expect(
            nameDialog.getByRole('button', { name: 'Fertig', exact: true }),
          ).toBeEnabled();
          if (width === 834)
            await nameDialog.getByRole('button', { name: 'Dialog schließen', exact: true }).click();
          else await nameDialog.getByRole('button', { name: 'Fertig', exact: true }).click();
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
  }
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
