import { expect, test, type Locator } from '@playwright/test';
import axe from 'axe-core';
import { workspaceId } from './support/marketplace-account-fixture';
import { settingsBackend } from './support/settings-backend-fixture';

// Die Tests laden axe vor der Prüfung im Browser über page.evaluate(axe.source).
declare const window: typeof globalThis.window & { axe: typeof axe };

// Schutzliste: Abo, Credits und Bezahlung (Stripe). Stripe selbst ist simuliert;
// geprüft werden Buchung, Rückkehr, Verwaltung, Paketwechsel, Credits sowie Kündigung und Widerruf.
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });

async function expectSeatControlAlignment(container: Locator) {
  const group = container.locator('app-cloud-seat-count');
  await expect(group).toBeVisible();
  const touch = await group.evaluate(() => matchMedia('(pointer: coarse)').matches);
  const bounds = await group.evaluate((element) =>
    Array.from(element.querySelectorAll<HTMLElement>('button, input'), (control) => {
      const style = getComputedStyle(control);
      const inset = style.backgroundClip === 'padding-box';
      const top = inset ? parseFloat(style.borderTopWidth) : 0;
      const bottom = inset ? parseFloat(style.borderBottomWidth) : 0;
      const rect = control.getBoundingClientRect();
      return {
        target: control.offsetHeight,
        visible: control.offsetHeight - top - bottom,
        center: rect.top + rect.height / 2,
      };
    }),
  );
  expect(bounds).toHaveLength(3);
  const [minus, field, plus] = bounds;
  expect(field.target).toBe(touch ? 44 : 28);
  expect(field.visible).toBe(touch ? 34 : 28);
  expect(minus).toEqual(field);
  expect(plus).toEqual(field);
}

for (const width of [320, 390, 1024, 1440]) {
  test.describe(`Tarifauswahl ${width}px`, () => {
    test.use({
      viewport: { width, height: 950 },
      hasTouch: width <= 390,
      isMobile: width <= 390,
    });
    test('vergleicht Tarife und prüft den kontoweiten Monatspreis @pwa-layout', async ({
      page,
    }, testInfo) => {
      await settingsBackend(page);
      const actions: string[] = [];
      let releasePlanStatus!: () => void;
      const planStatus = new Promise<void>((resolve) => {
        releasePlanStatus = resolve;
      });
      await page.route('**/functions/v1/cloud-billing', async (route) => {
        const action = route.request().postDataJSON().action;
        actions.push(action);
        if (action === 'account_status' && new URL(page.url()).pathname === '/plans')
          await planStatus;
        return route.fulfill({
          json: {
            canBook: true,
            capacity: 3,
            owner: true,
            hasCustomer: false,
            paid: false,
            availablePlans: ['beta', 'standard', 'pro', 'ultra'],
            availableAddonPlans: ['beta', 'standard', 'pro', 'ultra'],
            additionalSeatPriceCents: 999,
          },
        });
      });
      await page.goto('/settings/subscription');
      await page
        .getByRole('region', { name: 'Mein Flipbase-Konto' })
        .getByRole('link', { name: 'Tarife entdecken' })
        .click();
      const grid = page.getByRole('region', { name: 'Tarife im Vergleich' });
      const cards = grid.getByRole('article');
      await expect(cards).toHaveCount(4);
      const motionButton = page.getByRole('button', { name: 'Tarifanimationen pausieren' });
      await expect(page.getByText('Tarifverfügbarkeit wird geprüft …')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const loadingPosition = await motionButton.boundingBox();
      releasePlanStatus();
      await expect(page.getByText('Wähle eine Leistung für mehr Details.')).toBeVisible();
      expect(await motionButton.boundingBox()).toEqual(loadingPosition);
      for (const name of ['Beta', 'Standard', 'Pro', 'Ultra'])
        await expect(
          grid.getByRole('button', { name: `${name} auswählen`, exact: true }),
        ).toBeEnabled();
      const rects = await cards.evaluateAll((els) =>
        els.map((el) => ({
          top: el.getBoundingClientRect().top,
          height: el.getBoundingClientRect().height,
        })),
      );
      expect(new Set(rects.map((r) => Math.round(r.top))).size).toBe(
        width <= 390 ? 4 : width === 1024 ? 2 : 1,
      );
      if (width === 1440) expect(new Set(rects.map((r) => Math.round(r.height))).size).toBe(1);
      const beta = cards.first();
      const colors = await grid.getByRole('button', { name: /auswählen$/ }).evaluateAll((buttons) =>
        buttons.map((item) => ({
          height: item.getBoundingClientRect().height,
          background: getComputedStyle(item).backgroundColor,
        })),
      );
      expect(colors).toHaveLength(4);
      expect(colors.every((item) => item.height >= 44)).toBe(true);
      expect(new Set(colors.map((item) => item.background)).size).toBe(4);
      for (const card of await cards.all()) {
        await expect(card).toContainText(/je weiteres\s*9,99\s*€\s*pro Monat/);
        await expect(card).not.toContainText(/9,99\s*€\s*separat/);
      }
      await page.screenshot({
        path: testInfo.outputPath('tarife.png'),
        animations: 'disabled',
        fullPage: true,
      });
      const studio = beta.getByRole('button', { name: 'KI-Fotostudio – in Beta enthalten' });
      await expect(studio).toHaveText('KI-Fotostudio');
      await expect(
        cards
          .nth(1)
          .getByRole('button', { name: 'Vinted-Live-Feed – im Tarif Standard nicht enthalten' }),
      ).toContainText('–');
      if (width === 1440) {
        const tariffLink = page
          .locator('app-sidebar')
          .getByRole('link', { name: 'Tarife entdecken' });
        const spark = tariffLink.locator('.premium-sparkle').first();
        await expect(spark).not.toHaveCSS('animation-name', 'none');
        await expect(spark).toHaveCSS('animation-iteration-count', 'infinite');
        await expect
          .poll(() =>
            spark.evaluate(async (element) => {
              const before = getComputedStyle(element).transform;
              await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
              return getComputedStyle(element).transform !== before;
            }),
          )
          .toBe(true);
        await page.getByRole('button', { name: 'Tarifanimationen pausieren' }).click();
        await expect(beta.locator('.premium-sparkle').first()).toHaveCSS(
          'animation-play-state',
          'paused',
        );
        await expect(spark).toHaveCSS('animation-play-state', 'paused');
        await page.reload();
        await expect(
          page.getByRole('button', { name: 'Tarifanimationen abspielen' }),
        ).toBeVisible();
        const header = await beta.boundingBox();
        await studio.hover();
        await expect(page.locator('#feature-details, .bubble')).toHaveCount(0);
        await expect(page.getByRole('dialog')).toHaveCount(0);
        expect((await beta.boundingBox())?.height).toBe(header?.height);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await expect(beta.locator('.premium-sparkle').first()).toHaveCSS('animation-name', 'none');
        await expect(spark).toHaveCSS('animation-name', 'none');
      }
      await studio.scrollIntoViewIfNeeded();
      await expect(studio).toHaveAttribute('aria-haspopup', 'dialog');
      if (width <= 390) await studio.tap();
      else await studio.click();
      const detail = page.getByRole('dialog', {
        name: 'Aus deinem Artikelfoto ein Modelbild erstellen',
      });
      await expect(detail).toBeVisible();
      await expect(
        detail.getByText('Das Original bleibt erhalten.', { exact: false }),
      ).toBeVisible();
      await expect(detail).toContainText('Beta · inklusive');
      await page.evaluate(axe.source);
      expect(
        await detail.evaluate(async (el) =>
          (
            await window.axe.run(el, {
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
            })
          ).violations.map((v) => v.id),
        ),
      ).toEqual([]);
      await page.screenshot({
        path: testInfo.outputPath('tariff-detail.png'),
        animations: 'disabled',
      });
      await page.keyboard.press('Escape');
      await expect(detail).toHaveCount(0);
      if (width > 390) {
        await expect(studio).toBeFocused();
        const feed = cards
          .nth(1)
          .getByRole('button', { name: 'Vinted-Live-Feed – im Tarif Standard nicht enthalten' });
        await feed.press('Enter');
        await expect(page.getByRole('dialog')).toContainText('In Beta, Pro und Ultra');
        await page.getByRole('button', { name: 'Dialog schließen' }).click();
        await expect(feed).toBeFocused();
      }
      const notes = page.locator('footer[aria-label="Hinweise zu den Tarifen"]');
      await expect(notes).toHaveCSS('text-align', 'center');
      await expect(notes).not.toContainText('Vinted');
      const methods = notes.getByRole('list', { name: 'Mögliche Zahlungsarten' });
      await methods.scrollIntoViewIfNeeded();
      for (const name of ['Apple Pay', 'PayPal', 'Visa', 'Mastercard', 'Amazon Pay', 'Klarna']) {
        const logo = methods.getByRole('img', { name, exact: true });
        await expect(logo).toBeVisible();
        await expect
          .poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth))
          .toBeGreaterThan(0);
      }
      await expect(notes).toContainText('Zahlung über Stripe');
      await expect(notes).toContainText('Ende jedes Abrechnungsmonats');
      await expect(
        notes.getByRole('link', { name: width <= 390 ? 'Abo verwalten' : 'Abonnement verwalten' }),
      ).toHaveAttribute('href', '/settings/subscription');
      for (const [name, slug] of [
        ['AGB', 'agb'],
        ['Datenschutz', 'datenschutz'],
        ['Widerrufsbelehrung', 'widerrufsbelehrung'],
      ]) {
        await expect(notes.getByRole('link', { name })).toHaveAttribute(
          'href',
          '/settings/legal?document=' + slug,
        );
      }
      await expect(notes.getByRole('link', { name: /Credits kaufen|Impressum/ })).toHaveCount(0);
      const qty = beta.getByRole('spinbutton', { name: 'Cloud-Konten insgesamt' });
      await expectSeatControlAlignment(beta);
      await qty.fill('0');
      await expect(beta.getByRole('button', { name: 'Beta auswählen' })).toBeDisabled();
      await qty.fill('3');
      await expect(beta).toContainText(/29,97\s*€/);
      for (const theme of ['light', 'dark']) {
        await page.evaluate((value) => {
          document.documentElement.classList.toggle('dark', value === 'dark');
          document.documentElement.setAttribute('data-theme', value);
        }, theme);
        // Buttons blenden Farben 160 ms über; axe darf erst die Endfarben messen.
        await page.evaluate(() =>
          Promise.all(
            document
              .getAnimations()
              .filter((animation) => animation instanceof CSSTransition)
              .map((animation) => animation.finished),
          ),
        );
        if (width > 390) {
          const tariffLink = page
            .locator('app-sidebar')
            .getByRole('link', { name: 'Tarife entdecken' });
          await expect(tariffLink).toHaveAttribute('aria-current', 'page');
          await expect(tariffLink).toHaveCSS('background-color', 'rgb(252, 198, 1)');
          await expect(tariffLink).toHaveCSS('color', 'rgb(26, 26, 26)');
        }
        await page.evaluate(axe.source);
        await notes.scrollIntoViewIfNeeded();
        await page.screenshot({
          path: testInfo.outputPath('plan-notes-' + theme + '.jpg'),
          quality: 85,
          animations: 'disabled',
        });
        const issues = await page.locator('app-subscription-plan-selection').evaluate(async (el) =>
          (
            await window.axe.run(el, {
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
            })
          ).violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) })),
        );
        expect(issues, theme).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
      }
      await page.evaluate(() => {
        document.documentElement.classList.remove('dark');
        document.documentElement.setAttribute('data-theme', 'light');
      });
      await beta.getByRole('button', { name: 'Beta auswählen' }).click();
      const booking = page.getByRole('dialog', { name: 'Buchung prüfen' });
      await expect(booking.getByRole('spinbutton')).toHaveValue('2');
      await expectSeatControlAlignment(booking);
      await page.screenshot({ path: testInfo.outputPath('buchung.png'), animations: 'disabled' });
      const increase = booking.getByRole('button', { name: 'Weitere Cloud-Konten erhöhen' });
      if (width <= 390) await increase.tap();
      else await increase.click();
      await expect(booking).toContainText(/39,96\s*€/);
      await page.evaluate(axe.source);
      const dialogViolations = await booking.evaluate(async (el) =>
        (
          await window.axe.run(el, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
          })
        ).violations.map((v) => v.id),
      );
      expect(dialogViolations).toEqual([]);
      await expect(booking.getByRole('button', { name: 'Weiter zur Zahlung' })).toBeDisabled();
      await booking
        .getByRole('region', { name: 'Sofort starten' })
        .getByRole('checkbox')
        .scrollIntoViewIfNeeded();
      await expect(booking).not.toContainText('Vinted beschränkt');
      await expect(booking.getByRole('checkbox')).toHaveCount(1);
      await booking.getByRole('spinbutton').fill('2');
      await expect(booking.getByRole('status')).not.toContainText('Verfügbare Cloud-Konten');
      const consent = booking.getByRole('checkbox');
      const text = consent.getByText(/Ich verlange ausdrücklich/);
      const box = consent.locator(':scope > [aria-hidden="true"]');
      await text.scrollIntoViewIfNeeded();
      await expect(text).toHaveCSS('text-box-trim', 'trim-start');
      await expect(text).toHaveCSS('text-box-edge', 'cap alphabetic');
      expect(Math.abs((await box.boundingBox())!.y - (await text.boundingBox())!.y)).toBeLessThan(
        1,
      );
      if (width <= 390) await text.tap();
      else await text.click();
      await expect(consent).toBeChecked();
      await expect(booking.getByRole('button', { name: 'Weiter zur Zahlung' })).toBeEnabled();
      await booking.getByRole('spinbutton').fill('1');
      await expect(booking.getByRole('checkbox')).not.toBeChecked();
      await expect(booking.getByRole('button', { name: 'Weiter zur Zahlung' })).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(beta.getByRole('button', { name: 'Beta auswählen' })).toBeFocused();
      if (width === 1440) {
        await notes.getByRole('link', { name: 'Widerrufsbelehrung' }).click();
        await expect(page.getByRole('heading', { name: 'Dein Widerrufsrecht' })).toBeVisible();
        await page.goBack();
        await expect(grid).toBeVisible();
      }
      expect(actions).not.toContain('checkout');
    });
  });
}

test('bucht nach Beta-Ende und öffnet die App erst nach bestätigtem Zugang @pwa-layout', async ({
  page,
}) => {
  await settingsBackend(page);
  let status = 'expired';
  let paid = false;
  let accessChecks = 0;
  let eligible = true;
  await page.route('**/rest/v1/rpc/list_my_workspace_access', (route) => {
    accessChecks++;
    return route.fulfill({
      json: [
        {
          workspace_id: workspaceId,
          access_status: status,
          ends_at: null,
          server_time: new Date().toISOString(),
        },
      ],
    });
  });
  await page.route('**/functions/v1/cloud-billing', (route) => {
    const body = route.request().postDataJSON();
    if (body.action === 'account_status')
      return route.fulfill({
        json: {
          eligible,
          canBook: eligible && !paid,
          capacity: 3,
          paid,
          hasCustomer: paid,
          seats: paid ? 1 : 0,
          status: paid ? 'active' : null,
          planKey: paid ? 'standard' : null,
          availablePlans: ['standard', 'pro', 'ultra'],
          availableAddonPlans: [],
          additionalSeatPriceCents: null,
          includedSeats: paid ? 1 : 0,
        },
      });
    if (body.action === 'account_checkout') {
      expect(body).toMatchObject({ planKey: 'standard', additionalSeats: 0, immediateStart: true });
      return route.fulfill({ json: { url: 'https://checkout.stripe.com/c/renewal-test' } });
    }
    return route.fallback();
  });
  await page.route('https://checkout.stripe.com/c/renewal-test', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<main>Stripe-Testseite</main>' }),
  );
  await page.goto('/dashboard?checkout=success');
  await expect(page).toHaveURL(/\/beta-ended$/u);
  const plans = page.getByRole('link', { name: 'Tarife ansehen' });
  await expect(plans).toHaveAttribute('href', '/plans');
  await plans.click();
  const renewal = page.locator('app-expired-subscription');
  await expect(renewal).toBeVisible();
  await expect(page.locator('app-shell')).toHaveCount(0);
  await expect(renewal.getByRole('button', { name: 'Beta auswählen' })).toBeDisabled();
  await renewal.getByRole('button', { name: 'Standard auswählen' }).click();
  const booking = page.getByRole('dialog', { name: 'Buchung prüfen' });
  await booking.getByRole('checkbox', { name: /Ich verlange ausdrücklich/ }).click();
  await booking.getByRole('button', { name: 'Weiter zur Zahlung' }).click();
  await expect(page).toHaveURL('https://checkout.stripe.com/c/renewal-test');
  status = 'ended';
  await page.goto('/settings/subscription?checkout=success');
  await expect(renewal.getByText('Zahlungsbestätigung steht aus.', { exact: false })).toBeVisible();
  await expect(page.locator('app-shell, app-account-credit-purchases')).toHaveCount(0);
  const dashboard = renewal.getByRole('link', { name: 'Zur Übersicht' });
  await expect(dashboard).toHaveCount(0);
  const before = accessChecks;
  paid = true;
  status = 'active';
  await renewal.getByRole('button', { name: 'Status aktualisieren' }).click();
  await expect(dashboard).toHaveAttribute('href', '/dashboard');
  expect(accessChecks).toBeGreaterThan(before);
  await page.goto('/plans');
  await expect(page.locator('app-shell app-subscription-plan-selection')).toBeVisible();
  await expect(renewal).toHaveCount(0);

  status = 'expired';
  eligible = false;
  await page.goto('/plans');
  await expect(page).toHaveURL(/\/beta-ended$/u);
  await expect(plans).toHaveCount(0);
  status = 'revoked';
  eligible = true;
  await page.goto('/settings/subscription?checkout=success');
  await expect(page).toHaveURL(/\/beta-ended$/u);
  await expect(renewal).toHaveCount(0);
});

test('Tarifauswahl bucht drei kontoweite Plätze und zeigt den bestätigten Vertrag @pwa-layout', async ({
  page,
}) => {
  await settingsBackend(page);
  let paid = false;
  let attempts = 0;
  let cancelsAt: string | null = null;
  await page.route('**/functions/v1/cloud-billing', (route) => {
    const body = route.request().postDataJSON();
    if (body.action === 'credit_status') return route.fulfill({ json: { packs: [] } });
    if (body.action === 'status')
      return route.fulfill({ json: { owner: true, hasCustomer: false, canBook: false } });
    expect(body.workspaceId).toBeUndefined();
    if (body.action === 'account_status')
      return route.fulfill({
        json: {
          canBook: !paid,
          eligible: true,
          capacity: 3,
          seats: paid ? 3 : 0,
          used: paid ? 2 : 0,
          paid,
          hasCustomer: paid,
          status: paid ? 'active' : null,
          paidUntil: paid ? '2027-01-08T12:00:00Z' : null,
          cancelsAt,
          planKey: paid ? 'beta' : null,
          monthlyCredits: paid ? 250 : 0,
          includedSeats: paid ? 1 : 0,
          includedUsed: paid ? 1 : 0,
          includedFree: 0,
          addonSeats: paid ? 2 : 0,
          addonUsed: paid ? 1 : 0,
          availablePlans: ['beta', 'standard', 'pro', 'ultra'],
          availableAddonPlans: ['beta', 'standard', 'pro', 'ultra'],
          additionalSeatPriceCents: 999,
          pendingChange: null,
        },
      });
    if (body.action === 'account_checkout') {
      expect(body.planKey).toBe('beta');
      expect(body).not.toHaveProperty('termsAccepted');
      expect(body).toMatchObject({
        termsNotice: 'subscription-checkout-v1',
        immediateStart: true,
        legalVersion: '2026-12-12',
      });
      expect(body.additionalSeats).toBe(2);
      if (++attempts === 1) return route.fulfill({ status: 409, json: { error: 'unavailable' } });
      return route.fulfill({ json: { url: 'https://checkout.stripe.com/c/account-test' } });
    }
    if (body.action === 'account_cancel') {
      expect(body).toEqual({ action: 'account_cancel' });
      return route.fulfill({
        json: { url: 'https://billing.stripe.com/p/session/account-cancel-test' },
      });
    }
    expect(body.action).toBe('account_portal');
    return route.fulfill({ json: { url: 'https://billing.stripe.com/p/session/account-test' } });
  });
  for (const url of [
    'https://checkout.stripe.com/c/account-test',
    'https://billing.stripe.com/p/session/account-test',
  ]) {
    await page.route(url, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<main>Stripe-Testseite</main>' }),
    );
  }
  await page.goto('/plans');
  const beta = page.getByRole('article').first();
  await beta.getByRole('spinbutton').fill('4');
  await beta.getByRole('button', { name: 'Beta auswählen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Buchung prüfen' });
  await expect(dialog.getByRole('checkbox')).toHaveCount(1);
  await expect(dialog.getByRole('link')).toHaveCount(2);
  for (const [label, url] of [
    ['AGB von Flipbase', 'agb'],
    ['Widerrufsbelehrung', 'widerrufsbelehrung'],
  ]) {
    await expect(dialog.getByRole('link', { name: label, exact: true })).toHaveAttribute(
      'href',
      `https://flipbase.de/${url}/`,
    );
  }
  await expect(dialog.getByRole('button', { name: 'Weiter zur Zahlung' })).toBeDisabled();
  await dialog.getByRole('spinbutton').fill('2');
  await expect(dialog).toContainText(/29,97\s*€/);
  await expect(
    dialog.getByRole('link', { name: /Verträge hier kündigen|Vertrag widerrufen/ }),
  ).toHaveCount(0);
  const start = dialog.getByRole('region', { name: 'Sofort starten' });
  const request = start.getByRole('checkbox', { name: /Ich verlange ausdrücklich/ });
  const proceed = dialog.getByRole('button', { name: 'Weiter zur Zahlung' });
  await expect(start.getByRole('link', { name: 'Widerrufsbelehrung' })).toBeVisible();
  await expect(request).not.toBeChecked();
  await expect(proceed).toBeDisabled();
  await page
    .context()
    .route('https://flipbase.de/widerrufsbelehrung/', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<h1>Widerrufsbelehrung</h1>' }),
    );
  const opened = page.waitForEvent('popup');
  await start.getByRole('link', { name: 'Widerrufsbelehrung' }).click();
  await (await opened).close();
  await expect(request).not.toBeChecked();
  await request.click({ position: { x: 10, y: 10 } });
  await expect(proceed).toBeEnabled();
  await request.getByText(/Ich verlange ausdrücklich/).click();
  await expect(proceed).toBeDisabled();
  await request.press('Space');
  await page.setViewportSize({ width: 390, height: 600 });
  await request.scrollIntoViewIfNeeded();
  await dialog.getByRole('button', { name: 'Weiter zur Zahlung' }).click();
  await expect(dialog.getByRole('status')).toContainText(
    'Die Buchung konnte nicht gestartet werden.',
  );
  await expect(dialog.getByRole('status')).toBeInViewport({ ratio: 1 });
  await dialog.getByRole('button', { name: 'Weiter zur Zahlung' }).click();
  await expect(page).toHaveURL('https://checkout.stripe.com/c/account-test');
  await page.setViewportSize({ width: 1280, height: 950 });
  await page.goto('/settings/subscription?checkout=success');
  await expect(page.getByText('Zahlungsbestätigung steht aus.', { exact: false })).toBeVisible();
  await expect(page.getByText('Kein Abonnement', { exact: true })).toBeVisible();
  paid = true;
  await page.getByRole('button', { name: 'Status aktualisieren' }).click();
  await expect(page.getByText('Cloud-Konten im Tarif · 1 von 1 genutzt · 0 frei')).toBeVisible();
  await expect(page.getByText('Dazugebucht · 1 von 2 genutzt')).toBeVisible();
  await expect(page.getByText('250 KI-Credits pro Monat')).toBeVisible();
  await page.getByRole('button', { name: 'Abonnement verwalten' }).click();
  await expect(page).toHaveURL('https://billing.stripe.com/p/session/account-test');
  await page.route('https://billing.stripe.com/p/session/account-cancel-test', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<h1>Stripe-Testkündigung</h1>',
    }),
  );
  await page.goto('/settings/subscription');
  await expect(
    page.getByText(
      'Mit deinem Abo enden automatisch alle zusätzlich gebuchten Cloud-Konten und Extras.',
    ),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Abo kündigen', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Stripe-Testkündigung' })).toBeVisible();
  await page.goto('/settings/subscription?cancellation=returned');
  await expect(page.getByText('Deine Kündigung wird geprüft.')).toBeVisible();
  cancelsAt = '2027-01-08T12:00:00Z';
  await expect(page.getByText('Kündigung bestätigt.', { exact: true })).toBeVisible();
  await expect(page.getByText('Läuft aus')).toBeVisible();
  await expect(page.getByText(/Nutzbar bis 08\.01\.2027/u)).toBeVisible();
  await page.goto('/plans');
  await expect(beta.getByRole('link', { name: 'Abo verwalten' })).toBeVisible();
  await page.getByRole('button', { name: 'Kündigung zurücknehmen' }).click();
  await expect(page).toHaveURL('https://billing.stripe.com/p/session/account-test');
  cancelsAt = null;
  await page.goto('/settings/subscription');
  await expect(page.getByText('Dazugebucht · 1 von 2 genutzt')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Abo kündigen', exact: true })).toBeVisible();
});

test('Paketwechsel zeigt die Stripe-Verrechnung und merkt einen Downgrade erst zum Periodenende vor @pwa-layout', async ({
  page,
}) => {
  await page.clock.install();
  await settingsBackend(page);
  let upgradeId = 'expired-upgrade';
  let planKey: 'beta' | 'pro' = 'beta';
  let pendingChange: { planKey: string; effectiveAt: string } | null = null;
  let pendingChangeId: string | null = 'quote-standard';
  let pendingChangeStatus: 'pending_payment' | 'scheduled' | null = 'pending_payment';
  let cancellationAttempts = 0;
  const periodEnd = '2027-01-09T12:00:00Z';
  const actions: string[] = [];
  await page.route('**/functions/v1/cloud-billing', (route) => {
    const body = route.request().postDataJSON();
    actions.push(body.action);
    if (body.action === 'status')
      return route.fulfill({ json: { owner: true, hasCustomer: false, canBook: false } });
    if (body.action === 'credit_status')
      return route.fulfill({
        json: {
          packs: [],
          planLimit: planKey === 'beta' ? 250 : 1500,
          planAvailable: 190,
          personalLimit: 0,
          personalAvailable: 0,
          purchasedAvailable: 500,
          receiptCredits: null,
        },
      });
    if (body.action === 'account_status')
      return route.fulfill({
        json: {
          paid: true,
          canBook: false,
          eligible: true,
          capacity: 10,
          seats: planKey === 'beta' ? 3 : 5,
          used: 2,
          status: 'active',
          hasCustomer: true,
          cancelsAt: null,
          paidUntil: periodEnd,
          planKey,
          monthlyCredits: planKey === 'beta' ? 250 : 1500,
          includedSeats: planKey === 'beta' ? 1 : 3,
          includedUsed: 1,
          includedFree: planKey === 'beta' ? 0 : 2,
          addonSeats: 2,
          addonUsed: 1,
          availablePlans: ['beta', 'standard', 'pro', 'ultra'],
          availableAddonPlans: ['beta', 'standard', 'pro', 'ultra'],
          additionalSeatPriceCents: 999,
          pendingChange,
          pendingChangeKind: pendingChange ? 'downgrade' : pendingChangeId ? 'upgrade' : null,
          pendingChangeId,
          pendingChangeStatus,
          pendingPayment:
            pendingChangeStatus !== 'pending_payment'
              ? null
              : pendingChangeId === 'quote-standard'
                ? { amountDueCents: 878, targetPlanKey: 'standard' }
                : { amountDueCents: 2514, targetPlanKey: 'pro' },
        },
      });
    if (body.action === 'account_change_preview') {
      const upgrade = body.planKey === 'pro';
      return route.fulfill({
        json: {
          quote: {
            id: upgrade ? upgradeId : 'quote-downgrade',
            kind: upgrade ? 'upgrade' : 'downgrade',
            fromPlanKey: planKey,
            toPlanKey: body.planKey,
            periodStart: '2026-12-09T12:00:00Z',
            periodEnd,
            prorationDate: 1796904000,
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
            currency: 'eur',
            creditAmountCents: upgrade ? 965 : 0,
            chargeAmountCents: upgrade ? 3479 : 0,
            amountDueCents: upgrade ? 2514 : 0,
            nextAmountCents: upgrade ? 3599 : 999,
            creditGrant: upgrade ? 1209 : 0,
            creditsAvailableBefore: 190,
            creditsAvailableAfter: upgrade ? 1399 : 250,
            includedSeats: upgrade ? 3 : 1,
            includedUsed: 1,
            includedFree: upgrade ? 2 : 0,
            addonSeats: 2,
            addonUsed: 1,
            canConfirm: true,
            lines: [],
            effectiveAt: upgrade ? '2026-12-10T12:00:00Z' : periodEnd,
          },
        },
      });
    }
    if (body.action === 'account_change_confirm') {
      if (body.quoteId === upgradeId) {
        const resume = pendingChangeId === body.quoteId;
        pendingChangeId = body.quoteId;
        pendingChangeStatus = 'pending_payment';
        return route.fulfill({
          json: {
            status: 'pending_payment',
            effectiveAt: '2026-12-10T12:00:00Z',
            ...(resume ? { url: 'https://invoice.stripe.com/i/upgrade-test' } : {}),
          },
        });
      }
      expect(body.quoteId).toBe('quote-downgrade');
      pendingChange = { planKey: 'beta', effectiveAt: periodEnd };
      pendingChangeId = body.quoteId;
      pendingChangeStatus = 'scheduled';
      return route.fulfill({ json: { status: 'scheduled', effectiveAt: periodEnd } });
    }
    if (body.action === 'account_payment_cancel') {
      expect(body).toEqual({ action: 'account_payment_cancel', quoteId: 'quote-standard' });
      expect(pendingChangeId).toBe(body.quoteId);
      if (++cancellationAttempts === 1)
        return route.fulfill({
          status: 409,
          json: {
            error: 'subscription_change_unavailable',
            message: 'Der Zahlungsstatus wird noch geprüft.',
          },
        });
    } else {
      expect(body).toEqual({ action: 'account_change_cancel' });
      expect(pendingChangeStatus).toBe('scheduled');
    }
    pendingChange = null;
    pendingChangeId = null;
    pendingChangeStatus = null;
    return route.fulfill({ json: { status: 'cancelled' } });
  });
  await page.goto('/plans');
  const upgrade = page.getByRole('button', { name: 'Zu Pro wechseln', exact: true });
  const cancel = page.getByRole('button', { name: 'Wechsel abbrechen', exact: true });
  const confirmation = page.getByRole('dialog', { name: 'Wechsel abbrechen?' });
  const confirmCancellation = confirmation.getByRole('button', { name: 'Wechsel abbrechen' });
  await expect(page.getByText(/Wechsel zu Standard · 8,78\s*€/u)).toBeVisible();
  await expect(upgrade).toBeDisabled();
  await cancel.click();
  await expect(confirmation).toContainText(/Wechsel zu Standard · 8,78\s*€/u);
  await expect(confirmCancellation).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(confirmation).toHaveCount(0);
  expect(cancellationAttempts).toBe(0);
  await cancel.click();
  await confirmCancellation.click();
  const failure = page
    .getByRole('alert')
    .filter({ hasText: 'Der Zahlungsstatus wird noch geprüft.' });
  await expect(failure).toBeVisible();
  await failure.getByRole('button', { name: /Meldung schließen/ }).click();
  await expect(page.getByRole('button', { name: 'Zahlung fortsetzen' })).toBeEnabled();
  await expect(upgrade).toBeDisabled();
  await cancel.click();
  await confirmCancellation.click();
  await expect(upgrade).toBeEnabled();
  await expect(cancel).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Zahlung fortsetzen' })).toHaveCount(0);
  expect(cancellationAttempts).toBe(2);
  await upgrade.click();
  const dialog = page.getByRole('dialog', { name: 'Paketwechsel prüfen' });
  await expect(dialog.getByText('−9,65 €', { exact: true })).toBeVisible();
  await expect(dialog.getByText('34,79 €', { exact: true })).toBeVisible();
  await expect(dialog.getByText('25,14 €', { exact: true })).toBeVisible();
  await expect(dialog.getByText('09.01.2027', { exact: true })).toBeVisible();
  await expect(dialog.getByText('1 von 3 belegt · 2 frei')).toBeVisible();
  await expect(dialog.getByText('1 von 2 belegt', { exact: true })).toBeVisible();
  await expect(dialog.getByText('+1.209', { exact: true })).toBeVisible();
  await expect(dialog.getByText('1.399', { exact: true })).toBeVisible();
  const submitUpgrade = async () => {
    await dialog.getByRole('checkbox', { name: /Ich akzeptiere die Allgemeinen/ }).click();
    await dialog.getByRole('checkbox', { name: /Ich verlange ausdrücklich/ }).click();
    await dialog.getByRole('button', { name: '25,14 € bezahlen und wechseln' }).click();
    await expect(dialog).toHaveCount(0);
  };
  await submitUpgrade();
  await cancel.click();
  await expect(confirmation).toBeVisible();
  // Der Server hat die Zahlung inzwischen abgebrochen. Der Tab liest nur den Status.
  pendingChangeId = null;
  pendingChangeStatus = null;
  await page.clock.fastForward(60_000);
  await expect(confirmation).toHaveCount(0);
  await expect(upgrade).toBeEnabled();
  await expect(cancel).toHaveCount(0);
  await expect(
    page.getByText(/Zahlungsbestätigung für den Paketwechsel|Deine Zahlung ist noch offen/),
  ).toHaveCount(0);
  expect(cancellationAttempts).toBe(2);
  upgradeId = 'quote-upgrade';
  await upgrade.click();
  await submitUpgrade();
  await expect(cancel).toBeEnabled();
  await page.goto('/settings/subscription');
  await expect(page.getByRole('heading', { name: 'Beta · Mein Flipbase-Konto' })).toBeVisible();
  await expect(page.getByText(/Wechsel zu Pro · 25,14\s*€/u)).toBeVisible();
  await cancel.click();
  await confirmation.getByRole('button', { name: 'Zurück' }).click();
  await expect(confirmation).toHaveCount(0);
  await page.route('https://invoice.stripe.com/i/upgrade-test', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<main>Stripe-Zahlungsbestätigung</main>' }),
  );
  await page.getByRole('button', { name: 'Zahlung fortsetzen' }).click();
  await expect(page).toHaveURL('https://invoice.stripe.com/i/upgrade-test');
  expect(cancellationAttempts).toBe(2);
  planKey = 'pro';
  pendingChangeId = null;
  pendingChangeStatus = null;
  await page.goto('/settings/subscription');
  await expect(page.getByRole('heading', { name: 'Pro · Mein Flipbase-Konto' })).toBeVisible();
  await expect(page.getByText('Cloud-Konten im Tarif · 1 von 3 genutzt · 2 frei')).toBeVisible();
  await expect(page.getByText('Dazugebucht · 1 von 2 genutzt')).toBeVisible();
  await page.goto('/plans');
  await page.getByRole('button', { name: 'Zu Beta wechseln', exact: true }).click();
  await expect(dialog.getByRole('region', { name: 'Team nach dem Wechsel' })).toHaveCount(0);
  await expect(dialog.getByText('Wechsel zum nächsten Abrechnungszeitraum')).toBeVisible();
  await expect(dialog.getByText('0,00 €', { exact: true })).toBeVisible();
  await dialog.getByRole('checkbox', { name: /Ich akzeptiere die Allgemeinen/ }).click();
  await dialog.getByRole('button', { name: 'Zahlungspflichtig wechseln' }).click();
  await page.goto('/settings/subscription');
  await expect(page.getByRole('heading', { name: 'Pro · Mein Flipbase-Konto' })).toBeVisible();
  await expect(page.getByText('Cloud-Konten im Tarif · 1 von 3 genutzt · 2 frei')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Wechsel zu Beta vorgemerkt' })).toBeVisible();
  await expect(cancel).toHaveCount(0);
  await page.getByRole('button', { name: 'Geplanten Wechsel aufheben' }).click();
  await expect(page.getByRole('heading', { name: 'Wechsel zu Beta vorgemerkt' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Pro · Mein Flipbase-Konto' })).toBeVisible();
  expect(actions.filter((action) => action === 'account_change_confirm')).toHaveLength(4);
  expect(actions).not.toContain('account_checkout');
});

for (const { width, theme, touch } of [
  { width: 1280, theme: 'light', touch: false },
  { width: 390, theme: 'dark', touch: true },
] as const) {
  test.describe(`Teamwechsel ${width}px ${theme}`, () => {
    test.use({ viewport: { width, height: 900 }, hasTouch: touch, isMobile: touch });
    test('bestätigt die Teamauswahl erst für den geplanten Tarifwechsel und verwirft sie beim Aufheben @pwa-layout', async ({
      page,
    }, testInfo) => {
      await settingsBackend(page);
      const members = [
        {
          id: 'member:25000000-0000-4000-8000-000000000001',
          name: 'Mara',
          email: 'mara@example.test',
          role: 'owner',
          invitation: false,
        },
        {
          id: 'member:25000000-0000-4000-8000-000000000002',
          name: 'Tom',
          email: 'tom@example.test',
          role: 'admin',
          invitation: false,
        },
        {
          id: 'member:25000000-0000-4000-8000-000000000003',
          name: 'Ana',
          email: 'ana@example.test',
          role: 'member',
          invitation: false,
        },
        {
          id: 'member:25000000-0000-4000-8000-000000000004',
          name: 'Kim',
          email: 'kim@example.test',
          role: 'accountant',
          invitation: false,
        },
        {
          id: 'invitation:17',
          name: '',
          email: 'mia@example.test',
          role: 'member',
          invitation: true,
        },
      ];
      const periodEnd = '2027-01-09T12:00:00Z';
      let planned = false;
      const previews: string[][] = [];
      await page.route('**/functions/v1/cloud-billing', (route) => {
        const body = route.request().postDataJSON();
        if (body.action === 'credit_status') return route.fulfill({ json: { packs: [] } });
        if (body.action === 'account_status')
          return route.fulfill({
            json: {
              eligible: true,
              canBook: false,
              paid: true,
              hasCustomer: true,
              planKey: 'ultra',
              seats: 6,
              capacity: 10,
              status: 'active',
              paidUntil: periodEnd,
              includedSeats: 6,
              includedUsed: 1,
              team: { members },
              availablePlans: ['standard', 'pro', 'ultra'],
              availableAddonPlans: [],
              pendingChangeId: planned ? 'quote-pro' : null,
              pendingChangeKind: planned ? 'downgrade' : null,
              pendingChangeStatus: planned ? 'scheduled' : null,
              pendingChange: planned
                ? { planKey: 'pro', effectiveAt: periodEnd, teamRemovalIds: ['invitation:17'] }
                : null,
            },
          });
        if (body.action === 'account_change_preview') {
          previews.push(body.teamRemovalIds);
          const pro = body.planKey === 'pro';
          return route.fulfill({
            json: {
              quote: {
                id: pro ? 'quote-pro' : 'quote-standard',
                kind: 'downgrade',
                fromPlanKey: 'ultra',
                toPlanKey: body.planKey,
                teamRemovalIds: body.teamRemovalIds,
                periodEnd,
                expiresAt: new Date(Date.now() + 300000).toISOString(),
                effectiveAt: periodEnd,
                amountDueCents: 0,
                nextAmountCents: pro ? 3599 : 1999,
                creditsAvailableAfter: pro ? 1500 : 500,
                includedSeats: pro ? 3 : 1,
                includedUsed: 1,
                includedFree: pro ? 2 : 0,
                addonSeats: 0,
                addonUsed: 0,
                lines: [],
                canConfirm: true,
              },
            },
          });
        }
        if (body.action === 'account_change_confirm') {
          expect(body).toMatchObject({
            quoteId: 'quote-pro',
            termsAccepted: true,
            immediateStart: false,
          });
          expect(body).not.toHaveProperty('teamRemovalIds');
          planned = true;
          return route.fulfill({ json: { status: 'scheduled', effectiveAt: periodEnd } });
        }
        if (body.action === 'account_change_cancel') {
          planned = false;
          return route.fulfill({ json: { status: 'cancelled' } });
        }
        return route.fallback();
      });
      await page.goto('/plans');
      if (theme === 'dark')
        await page.getByRole('button', { name: 'Dunkles Design aktivieren' }).click();
      await expect(page.locator('html')).toHaveClass(
        theme === 'dark' ? /\bdark\b/ : /^((?!dark).)*$/,
      );
      await page.evaluate(axe.source);
      const dialog = page.getByRole('dialog', { name: 'Paketwechsel prüfen' });
      const team = dialog.getByRole('region', { name: 'Team nach dem Wechsel' });
      const confirm = dialog.getByRole('button', { name: 'Zahlungspflichtig wechseln' });
      await page.getByRole('button', { name: 'Zu Standard wechseln' }).click();
      const checkTeam = async (target: string) => {
        await team.scrollIntoViewIfNeeded();
        await expect
          .poll(() => team.evaluate((element) => element.scrollWidth <= element.clientWidth))
          .toBe(true);
        await testInfo.attach('Teamauswahl ' + target, {
          contentType: 'image/png',
          body: await team.screenshot({ animations: 'disabled' }),
        });
        const violations = await team.evaluate(async (element) =>
          (
            await window.axe.run(element, {
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
            })
          ).violations.map(({ id, nodes }) => [id, nodes[0].target, nodes[0].failureSummary]),
        );
        expect(violations).toEqual([]);
      };
      const all = team.getByRole('checkbox', { name: 'Alle beim Wechsel entfernen' });
      await expect(all).not.toBeChecked();
      await expect(team).not.toContainText('kim@example.test');
      await expect(team).not.toContainText('mara@example.test');
      await expect(dialog.getByRole('button', { name: 'Paketwechsel bestätigen' })).toBeDisabled();
      expect(previews).toEqual([]);
      await checkTeam('Standard');
      if (touch) await all.tap();
      else await all.click();
      await expect(confirm).toBeDisabled();
      expect(previews.at(-1)?.slice().sort()).toEqual(
        [members[1].id, members[2].id, members[4].id].sort(),
      );
      await dialog.getByRole('button', { name: 'Abbrechen' }).click();

      await page.getByRole('button', { name: 'Zu Pro wechseln' }).click();
      await expect(team.getByRole('checkbox')).toHaveCount(3);
      const invitation = team.getByRole('checkbox', {
        name: 'Einladung an mia@example.test zurückziehen',
      });
      await expect(invitation).not.toBeChecked();
      if (touch) await invitation.tap();
      else await invitation.click();
      await expect(invitation).toBeChecked();
      const terms = dialog.getByRole('checkbox', { name: /Ich akzeptiere die Allgemeinen/ });
      await expect(terms).toBeVisible();
      await expect(team.getByText('Bleibt', { exact: true })).toHaveCount(2);
      await checkTeam('Pro');
      await terms.click();
      expect(previews.at(-1)).toEqual(['invitation:17']);
      await expect(confirm).toBeEnabled();
      await confirm.click();
      await expect(dialog).toHaveCount(0);
      await page.goto('/settings/subscription');
      const scheduled = page.getByText(/Beim Wechsel entfällt.*mia@example\.test/);
      await expect(scheduled).toBeVisible();
      await page.getByRole('button', { name: 'Geplanten Wechsel aufheben' }).click();
      await expect(scheduled).toHaveCount(0);
      await page.goto('/plans');
      await page.getByRole('button', { name: 'Zu Pro wechseln' }).click();
      await expect(invitation).not.toBeChecked();
    });
  });
  test.describe(`Credit-Pakete ${width}px ${theme}`, () => {
    test.use({ viewport: { width, height: 900 }, hasTouch: touch, isMobile: touch });
    test('Cloud-Konten am aktiven Abo nachbuchen und Preis bestätigen @pwa-layout', async ({
      page,
    }, testInfo) => {
      await settingsBackend(page);
      let active = false;
      let addons = 1;
      let confirmations = 0;
      let pendingAddonId: string | null = null;
      let blocked = false;
      await page.route('**/functions/v1/cloud-billing', (route) => {
        const body = route.request().postDataJSON();
        if (body.action === 'account_addon_preview') {
          expect(body).toEqual({ action: 'account_addon_preview', additionalSeats: 2 });
          if (blocked)
            return route.fulfill({
              status: 409,
              json: {
                error: 'subscription_change_unavailable',
                message: 'Bitte bezahle zuerst die offene Aborechnung.',
              },
            });
          return route.fulfill({
            json: {
              quote: {
                id: 'quote-addon',
                kind: 'addon',
                fromPlanKey: 'beta',
                toPlanKey: 'beta',
                additionalSeats: 2,
                addonSeats: 3,
                includedSeats: 1,
                currency: 'eur',
                canConfirm: true,
                amountDueCents: 1998,
                nextAmountCents: 1998,
                nextBillingAt: '2027-02-07T12:00:00Z',
                periodEnd: '2027-01-08T12:00:00Z',
                expiresAt: new Date(Date.now() + 600000).toISOString(),
              },
            },
          });
        }
        if (body.action === 'account_payment_cancel') {
          expect(body).toEqual({ action: 'account_payment_cancel', quoteId: 'previous-addon' });
          expect(pendingAddonId).toBe(body.quoteId);
          pendingAddonId = null;
          return route.fulfill({ json: { status: 'cancelled' } });
        }
        if (body.action === 'account_change_confirm') {
          expect(body.quoteId).toBe('quote-addon');
          if (confirmations === 0)
            expect(body).toMatchObject({
              termsAccepted: true,
              immediateStart: true,
              legalVersion: '2026-12-12',
            });
          else expect(body).not.toHaveProperty('termsAccepted');
          confirmations++;
          if (touch && confirmations === 1) {
            pendingAddonId = body.quoteId;
            return route.fulfill({ json: { status: 'pending_payment' } });
          }
          pendingAddonId = null;
          addons += 2;
          return route.fulfill({ json: { status: 'applied' } });
        }
        if (body.action === 'account_status')
          return route.fulfill({
            json: {
              paid: active,
              canBook: !active,
              status: active ? 'active' : null,
              capacity: 5,
              planKey: active ? 'beta' : null,
              seats: active ? 1 + addons : 0,
              used: 1,
              includedSeats: 1,
              addonSeats: addons,
              cloudAccountBookings:
                addons === 3
                  ? [{ quantity: 2, paidUntil: '2027-02-07T12:00:00Z', cancelsAt: null }]
                  : [],
              hasCustomer: active,
              pendingChangeKind: pendingAddonId ? 'addon' : null,
              pendingChangeId: pendingAddonId,
              pendingChangeStatus: pendingAddonId ? 'pending_payment' : null,
              pendingPayment: pendingAddonId
                ? { amountDueCents: 1998, targetPlanKey: 'beta', additionalSeats: 2 }
                : null,
              canBuyAdditionalSeats: active && !pendingAddonId,
              additionalSeatPriceCents: 999,
              availablePlans: ['beta'],
            },
          });
        return route.fulfill({ json: { packs: [], owner: true } });
      });
      await page.goto('/plans/cloud-accounts');
      await expect(page.getByRole('link', { name: 'Tarif wählen' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Preis prüfen' })).toHaveCount(0);
      active = true;
      pendingAddonId = 'previous-addon';
      await page.goto('/plans');
      if (theme === 'dark')
        await page.getByRole('button', { name: 'Dunkles Design aktivieren' }).click();
      const tab = page
        .getByRole('navigation', { name: 'Tarifangebote' })
        .getByRole('link', { name: 'Cloud-Konten' });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-current', 'page');
      const area = page.getByRole('region', { name: 'Vinted-Cloud-Konten' });
      await expect(area.getByText('1 von 2')).toBeVisible();
      await expect(area).not.toContainText(/Proxy|Stripe|Zusatzplätze|Paketwechsel/);
      await expect(area.getByText('9,99 €', { exact: true })).toBeVisible();
      const count = area.getByRole('spinbutton', { name: 'Weitere Cloud-Konten' });
      const preview = area.getByRole('button', { name: 'Preis prüfen' });
      const cancel = area.getByRole('button', { name: 'Nachbuchung abbrechen' });
      await expect(area.getByText(/2 weitere Cloud-Konten · 19,98\s*€/u)).toBeVisible();
      await expect(preview).toHaveCount(0);
      await expect(area.getByRole('button', { name: 'Zahlung fortsetzen' })).toBeEnabled();
      const refresh = page.waitForResponse(
        (response) =>
          response.url().endsWith('/functions/v1/cloud-billing') &&
          response.request().method() === 'POST' &&
          response.request().postDataJSON()?.action === 'account_status',
      );
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await refresh;
      await expect(cancel).toBeEnabled();
      await expect(preview).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.evaluate(axe.source);
      const accessibilityIssues = () =>
        page.locator('app-subscription-products').evaluate(async (element) =>
          (
            await window.axe.run(element, {
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
            })
          ).violations.map(({ id }) => id),
        );
      expect(await accessibilityIssues()).toEqual([]);
      if (touch) await cancel.tap();
      else await cancel.click();
      const confirmation = page.getByRole('dialog', { name: 'Nachbuchung abbrechen?' });
      await expect(confirmation).toContainText(/2 weitere Cloud-Konten · 19,98\s*€/u);
      await confirmation.getByRole('button', { name: 'Nachbuchung abbrechen' }).click();
      await expect(preview).toBeEnabled();
      await expect(cancel).toHaveCount(0);
      await expect(area.getByText('1 von 2')).toBeVisible();
      expect(confirmations).toBe(0);
      await expectSeatControlAlignment(area);
      const position = await preview.boundingBox();
      await count.fill('4');
      await expect(preview).toBeDisabled();
      await count.fill('1');
      await area.getByRole('button', { name: 'Weitere Cloud-Konten erhöhen' }).click();
      blocked = true;
      await preview.click();
      await expect(area.getByRole('status')).toContainText('offene Aborechnung');
      expect(await preview.boundingBox()).toEqual(position);
      blocked = false;
      expect(await accessibilityIssues()).toEqual([]);
      await preview.click();
      const dialog = page.getByRole('dialog', { name: 'Buchung prüfen' });
      await expect(dialog.getByText('19,98 € / Monat', { exact: true })).toBeVisible();
      await expect(dialog.locator('dl')).not.toContainText(
        /Proxy|Stripe|Zusatzplätze|Paketwechsel|anteilig|08.01.2027/,
      );
      await expect(dialog.getByText('Heute fällig')).toBeVisible();
      await expect(dialog).toContainText(
        'jederzeit zum Ende ihres laufenden Abrechnungsmonats kündigen',
      );
      await expect(dialog.locator('footer')).toContainText('hinterlegte Zahlungsmittel');
      await expect(dialog.locator('footer')).toContainText(/07\.02\.2027 monatlich 19,98\s*€/u);
      await expect(
        dialog.getByText('Voraussichtlich ab 07.02.2027', { exact: true }),
      ).toBeVisible();
      await expect(dialog.getByText('19,98 €', { exact: true })).toBeVisible();
      expect(confirmations).toBe(0);
      await page.screenshot({
        path: testInfo.outputPath('addon-dialog.png'),
        animations: 'disabled',
      });
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(preview).toBeFocused();
      await preview.press('Enter');
      const buy = dialog.getByRole('button', { name: 'Zahlungspflichtig buchen' });
      await expect(buy).toBeDisabled();
      await expect(dialog).toContainText('dauerhaft sperrt');
      await dialog.getByRole('checkbox', { name: /Ich akzeptiere die Allgemeinen/ }).click();
      await expect(buy).toBeDisabled();
      await dialog.getByRole('checkbox', { name: /Ich verlange ausdrücklich/ }).click();
      await buy.click();
      if (touch) {
        const resume = area.getByRole('button', { name: 'Zahlung fortsetzen' });
        await expect(resume).toBeVisible();
        await expect(area.getByRole('status')).toContainText('Deine Zahlung ist noch offen.');
        await expect(area.getByText('1 von 2')).toBeVisible();
        await expect(preview).toHaveCount(0);
        await resume.click();
      }
      await expect(area.getByText('1 von 4')).toBeVisible();
      await expect(area.getByText('Nächste Zahlung am 07.02.2027')).toBeVisible();
      await expect(count).toHaveValue('1');
      await expect(
        area.getByRole('button', { name: 'Weitere Cloud-Konten erhöhen' }),
      ).toBeDisabled();
      await expect(preview).toBeEnabled();
      expect(confirmations).toBe(touch ? 2 : 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({ path: testInfo.outputPath('addon.png'), animations: 'disabled' });
    });

    test('Credit-Pakete zeigen den Einmalpreis und warten auf die tatsächliche Gutschrift @pwa-layout', async ({
      page,
    }) => {
      await settingsBackend(page);
      let purchased = 0;
      await page.route('**/functions/v1/cloud-billing', (route) => {
        const body = route.request().postDataJSON();
        if (body.action === 'credit_checkout') {
          expect(body).toMatchObject({
            termsAccepted: true,
            immediateStart: false,
            legalVersion: '2026-12-12',
          });
          expect(body.credits).toBe(500);
          expect(body.attempt).toMatch(/^[a-f0-9-]{36}$/);
          return route.fulfill({ json: { url: 'https://checkout.stripe.com/c/credits-test' } });
        }
        if (body.action === 'credit_status') {
          return route.fulfill({
            json: {
              packs: [
                { credits: 500, cents: 990, available: true },
                { credits: 1200, cents: 1990, available: true },
                { credits: 3000, cents: 3990, available: true },
              ],
              purchaseBlockedReason: null,
              planLimit: 250,
              planAvailable: 160,
              personalLimit: 1000,
              personalAvailable: 1000,
              purchasedAvailable: purchased,
              receiptCredits: body.sessionId === 'cs_test_creditpurchase' && purchased ? 500 : null,
            },
          });
        }
        return route.fulfill({
          json: { canBook: false, capacity: 0, owner: true, hasCustomer: false },
        });
      });
      await page.route('https://checkout.stripe.com/c/credits-test', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<main>Stripe-Testseite</main>' }),
      );
      await page.goto('/settings/subscription');
      if (theme === 'dark')
        await page.getByRole('button', { name: 'Dunkles Design aktivieren' }).click();
      await expect(page.locator('html')).toHaveClass(
        theme === 'dark' ? /\bdark\b/ : /^((?!dark).)*$/,
      );
      const credits = page.getByRole('region', { name: 'KI-Credits' });
      await expect(credits).toContainText('160 von 250 übrig');
      await expect(credits.getByRole('link', { name: 'Credits kaufen' })).toHaveCount(0);
      await page.getByRole('button', { name: 'Benutzermenü öffnen' }).click();
      const profileMenu = page.locator('#header-user-menu');
      const buyCredits = profileMenu.getByRole('link', { name: 'Credits kaufen' });
      await expect(buyCredits).toBeVisible();
      await expect(buyCredits).toHaveAttribute('href', '/plans/credits');
      await buyCredits.press('Enter');
      await expect(page).toHaveURL(/\/plans\/credits$/);
      await expect(profileMenu).toHaveCount(0);
      const offers = page.getByRole('region', { name: 'Credit-Pakete' });
      await expect(offers.getByRole('article')).toHaveCount(3);
      await offers
        .getByRole('article', { name: '500 KI-Credits', exact: true })
        .getByRole('button', { name: 'Paket auswählen' })
        .click();
      const dialog = page.getByRole('dialog', { name: 'Credits kaufen' });
      await expect(dialog.getByRole('radio')).toHaveCount(3);
      await dialog.getByRole('radio', { name: /1\.200 KI-Credits/ }).check();
      await expect(dialog.getByRole('radio', { name: /1\.200 KI-Credits/ })).toBeChecked();
      await dialog.getByRole('radio', { name: /500 KI-Credits/ }).check();
      await expect(dialog).toContainText(/9,90\s*€/);
      await expect(dialog).toContainText('50 Tragebilder oder 25 Hintergrundwechsel');
      await page.evaluate(axe.source);
      const issues = await dialog.evaluate(async (element) =>
        (
          await window.axe.run(element, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
          })
        ).violations.map(({ id }) => id),
      );
      expect(issues).toEqual([]);
      await dialog.getByRole('checkbox', { name: /Ich akzeptiere die Allgemeinen/ }).click();
      await dialog.getByRole('button', { name: 'Zur Kasse' }).click();
      await expect(page).toHaveURL('https://checkout.stripe.com/c/credits-test');
      await page.goto('/plans/credits?credit_checkout=cs_test_creditpurchase');
      if (theme === 'dark')
        await page.getByRole('button', { name: 'Dunkles Design aktivieren' }).click();
      await expect(credits.getByRole('status')).toContainText('Zahlungsbestätigung steht aus.');
      await expect(credits.getByRole('button', { name: 'Aktualisieren' })).toBeVisible();
      // Die Seite fragt bei ausstehender Zahlung alle 2 s selbst nach. Ein Klick auf
      // „Aktualisieren“ liefe mit dieser Abfrage um die Wette, weil der Knopf mit der
      // Gutschrift verschwindet; geprüft wird deshalb die selbstständige Aktualisierung.
      purchased = 500;
      await expect(credits.getByRole('status')).toContainText('500 KI-Credits gutgeschrieben.', {
        timeout: 10_000,
      });
      await expect(credits.getByRole('button', { name: 'Aktualisieren' })).toHaveCount(0);
      await expect(credits).toContainText('500 übrig');
    });

    test('Tarifbereiche zeigen Credit-Angebote und den gesperrten Sniper-Teaser @pwa-layout', async ({
      page,
    }, testInfo) => {
      await settingsBackend(page);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      const actions: string[] = [];
      await page.route('**/functions/v1/cloud-billing', (route) => {
        const { action } = route.request().postDataJSON();
        actions.push(action);
        if (action === 'credit_status')
          return route.fulfill({
            json: {
              packs: [
                { credits: 500, cents: 990, available: false },
                { credits: 1200, cents: 1990, available: false },
                { credits: 3000, cents: 3990, available: false },
              ],
              purchaseBlockedReason: 'admin_live',
              planLimit: 0,
              planAvailable: 0,
              personalLimit: 1000,
              personalAvailable: 1000,
              purchasedAvailable: 0,
              receiptCredits: null,
            },
          });
        return route.fulfill({
          json: {
            canBook: false,
            capacity: 0,
            owner: true,
            hasCustomer: false,
            availablePlans: [],
          },
        });
      });
      await page.goto('/plans/credits');
      if (theme === 'dark')
        await page.getByRole('button', { name: 'Dunkles Design aktivieren' }).click();
      await expect(page.locator('html')).toHaveClass(
        theme === 'dark' ? /\bdark\b/ : /^((?!dark).)*$/,
      );
      const navigation = page.getByRole('navigation', { name: 'Tarifangebote' });
      await expect(navigation.getByRole('link')).toHaveCount(4);
      await expect(navigation.getByRole('link', { name: 'KI-Credits' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      const offers = page.getByRole('region', { name: 'Credit-Pakete' });
      await expect(offers.getByRole('article')).toHaveCount(3);
      const blockedPurchases = offers.getByRole('button', { name: 'Derzeit nicht verfügbar' });
      await expect(blockedPurchases).toHaveCount(3);
      for (const button of await blockedPurchases.all()) await expect(button).toBeDisabled();
      await expect(
        page.getByText('Für Administratorkonten sind Käufe im Livebetrieb deaktiviert.'),
      ).toBeVisible();
      const headerAppearance = (element: HTMLElement) => ({
        background: getComputedStyle(element).backgroundImage,
        color: getComputedStyle(element.querySelector('h2, h3')!).color,
      });
      const creditHeaders = offers.locator('app-offer-header');
      await expect(creditHeaders).toHaveCount(3);
      const creditAppearances = await Promise.all(
        (await creditHeaders.all()).map((header) => header.evaluate(headerAppearance)),
      );
      expect(new Set(creditAppearances.map(({ background }) => background)).size).toBe(3);
      for (const [index, header] of (await creditHeaders.all()).entries()) {
        await expect(header).toHaveAttribute('data-tone', ['blue', 'green', 'purple'][index]);
        expect(creditAppearances[index].background).toContain('linear-gradient');
        await expect(header.getByRole('heading', { level: 3 })).toBeVisible();
        expect(
          await header.evaluate((element) => {
            const title = element.querySelector('h3')!.getBoundingClientRect();
            const tile = element.querySelector('.tilefront')!.getBoundingClientRect();
            return (
              title.right <= tile.left && title.bottom <= element.getBoundingClientRect().bottom
            );
          }),
        ).toBe(true);
        const particle = header.locator('.premium-sparkle').first();
        await expect(particle).not.toHaveCSS('animation-name', 'none');
        await expect(particle).toHaveCSS('animation-iteration-count', 'infinite');
        await expect(particle).toHaveCSS('animation-play-state', 'running');
      }
      const creditParticle = creditHeaders.first().locator('.premium-sparkle').first();
      await expect
        .poll(() =>
          creditParticle.evaluate(async (element) => {
            const before = getComputedStyle(element).transform;
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
            return getComputedStyle(element).transform !== before;
          }),
        )
        .toBe(true);
      await offers.getByRole('button', { name: 'Creditanimationen pausieren' }).click();
      for (const header of await creditHeaders.all())
        await expect(header.locator('.premium-sparkle').first()).toHaveCSS(
          'animation-play-state',
          'paused',
        );
      await offers.getByRole('button', { name: 'Creditanimationen abspielen' }).click();
      for (const header of await creditHeaders.all())
        await expect(header.locator('.premium-sparkle').first()).toHaveCSS(
          'animation-play-state',
          'running',
        );
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const header of await creditHeaders.all())
        await expect(header.locator('.premium-sparkle').first()).toHaveCSS(
          'animation-name',
          'none',
        );
      await expect(
        offers.getByRole('button', { name: 'Creditanimationen pausieren' }),
      ).toBeHidden();
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await expect(creditParticle).toHaveCSS('animation-play-state', 'running');
      await page.evaluate(axe.source);
      const creditIssues = await offers.evaluate(async (element) =>
        (
          await window.axe.run(element, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
          })
        ).violations.map(({ id }) => id),
      );
      expect(creditIssues).toEqual([]);
      await page.screenshot({
        path: testInfo.outputPath('credit-offers.png'),
        animations: 'disabled',
        fullPage: true,
      });
      await navigation.getByRole('link', { name: 'KI-Credits' }).focus();
      await page.keyboard.press('ArrowRight');
      await expect(page).toHaveURL(/\/plans\/sniper$/);
      await expect(navigation.getByRole('link', { name: 'Vinted Sniper' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      const teaser = page.locator('app-sniper-offer');
      await expect(page.locator('html')).toHaveClass(
        theme === 'dark' ? /\bdark\b/ : /^((?!dark).)*$/,
      );
      const preview = teaser.getByRole('figure', { name: 'Vorschau des Vinted-Feeds' });
      await expect(preview).toBeVisible();
      await expect(preview.getByText('Dein Vinted Feed', { exact: true })).toBeVisible();
      await expect(teaser.getByText('Beispieldaten', { exact: true })).toBeVisible();
      await expect(teaser).not.toContainText(/geplant|künftig|Vintage-Feed/i);
      const previewCards = preview.getByRole('article');
      await expect(previewCards).toHaveCount(3);
      const previewPositions = await previewCards.evaluateAll((elements) =>
        elements.map((element) => ({
          top: Math.round(element.getBoundingClientRect().top),
          left: Math.round(element.getBoundingClientRect().left),
        })),
      );
      expect(previewPositions[0].top).toBe(previewPositions[1].top);
      expect(previewPositions[0].left).toBeLessThan(previewPositions[1].left);
      expect(new Set(previewPositions.map(({ top }) => top)).size).toBe(width === 390 ? 2 : 1);
      for (const card of await previewCards.all()) {
        await expect(card.locator('app-product-thumbnail > span')).toHaveCSS(
          'aspect-ratio',
          '3 / 4',
        );
        await expect(
          card.getByRole('button', { name: /auf Vinted ansehen \(Beispiel\)/ }),
        ).toBeDisabled();
      }
      await expect(teaser.locator('app-card')).toHaveCount(4);
      const sniperHeader = teaser.locator('app-offer-header');
      await expect(
        sniperHeader.getByRole('heading', { name: 'Sniper-Einzelabo', level: 3 }),
      ).toBeVisible();
      const sniperAppearance = await sniperHeader.evaluate(headerAppearance);
      await expect(sniperHeader).toHaveAttribute('data-tone', 'sniper');
      expect(sniperAppearance.background).toContain('linear-gradient');
      expect(creditAppearances.map(({ background }) => background)).not.toContain(
        sniperAppearance.background,
      );
      const radar = sniperHeader.locator('.radar-sweep');
      const radarEffects = sniperHeader.locator('.radar-sweep, .radar-ping');
      await expect(radarEffects).toHaveCount(3);
      for (const effect of await radarEffects.all()) {
        await expect(effect).not.toHaveCSS('animation-name', 'none');
        await expect(effect).toHaveCSS('animation-iteration-count', 'infinite');
        await expect(effect).toHaveCSS('animation-play-state', 'running');
      }
      await expect
        .poll(() =>
          radar.evaluate(async (element) => {
            const before = getComputedStyle(element).transform;
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
            return getComputedStyle(element).transform !== before;
          }),
        )
        .toBe(true);
      await teaser.getByRole('button', { name: 'Sniperanimationen pausieren' }).click();
      for (const effect of await radarEffects.all())
        await expect(effect).toHaveCSS('animation-play-state', 'paused');
      await teaser.getByRole('button', { name: 'Sniperanimationen abspielen' }).click();
      for (const effect of await radarEffects.all())
        await expect(effect).toHaveCSS('animation-play-state', 'running');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const effect of await radarEffects.all())
        await expect(effect).toHaveCSS('animation-name', 'none');
      await expect(
        teaser.getByRole('button', { name: 'Sniperanimationen pausieren' }),
      ).toBeHidden();
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await expect(radar).toHaveCSS('animation-play-state', 'running');
      await expect(teaser).toContainText(/9,99\s*€/);
      await expect(teaser.getByRole('button', { name: 'Bald einzeln buchbar' })).toBeDisabled();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.evaluate(axe.source);
      const issues = await page.locator('app-subscription-products').evaluate(async (element) =>
        (
          await window.axe.run(element, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
          })
        ).violations.map(({ id }) => id),
      );
      expect(issues).toEqual([]);
      await page.screenshot({
        path: testInfo.outputPath('sniper-teaser.png'),
        animations: 'disabled',
        fullPage: true,
      });
      await page.goBack();
      await expect(page).toHaveURL(/\/plans\/credits$/);
      await expect(navigation.getByRole('link', { name: 'KI-Credits' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await navigation.getByRole('link', { name: 'FlipBase-Tarife' }).click();
      await expect(page).toHaveURL(/\/plans$/);
      await expect(page.getByRole('region', { name: 'Tarife im Vergleich' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Tarife', exact: true })).toHaveCount(1);
      await expect(page.locator('app-plan-card app-offer-header')).toHaveCount(4);
      for (const [index, plan] of ['Standard', 'Pro', 'Ultra'].entries()) {
        expect(
          await page
            .getByRole('article', { name: plan, exact: true })
            .locator('app-offer-header')
            .evaluate(headerAppearance),
        ).toEqual(creditAppearances[index]);
      }
      await page.screenshot({
        path: testInfo.outputPath('application-plans.png'),
        animations: 'disabled',
        fullPage: true,
      });
      expect(actions).not.toContain('credit_checkout');
      expect(actions).not.toContain('account_checkout');
    });
  });
}

test('Öffentliche Kündigung funktioniert mit E-Mail und bietet einen Nachweis @pwa-layout', async ({
  page,
}) => {
  const submitted: unknown[] = [];
  await page.route('**/functions/v1/cloud-billing/cancel', (route) => {
    expect(route.request().headers()['authorization']).toBeUndefined();
    submitted.push(route.request().postDataJSON());
    return submitted.length === 1
      ? route.fulfill({ status: 503, json: { error: 'unavailable' } })
      : route.fulfill({
          status: 202,
          json: { receipt: 'Kündigung über „Jetzt kündigen“ eingereicht' },
        });
  });
  await page.goto('/kuendigen');
  await expect(page.getByRole('heading', { name: 'Vertrag kündigen' })).toBeVisible();
  await expect(
    page.getByText(
      'Mit deinem Abo enden automatisch alle zusätzlich gebuchten Cloud-Konten und Extras.',
    ),
  ).toBeVisible();
  const submit = page.getByRole('button', { name: 'jetzt kündigen' });
  await expect(submit).toBeDisabled();
  await page
    .getByRole('textbox', { name: 'E-Mail-Adresse deines Flipbase-Kontos' })
    .fill('kunde@test');
  await expect(submit).toBeDisabled();
  await page
    .getByRole('textbox', { name: 'E-Mail-Adresse deines Flipbase-Kontos' })
    .fill('kunde@example.test');
  await expect(submit).toBeEnabled();
  await submit.evaluate((button) =>
    button.scrollIntoView({ block: 'center', behavior: 'instant' }),
  );
  const before = await submit.boundingBox();
  await submit.click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Senden ist fehlgeschlagen' }),
  ).toBeVisible();
  expect(await submit.boundingBox()).toEqual(before);
  await submit.click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Kündigung eingegangen.' }),
  ).toBeVisible();
  expect(submitted).toHaveLength(2);
  expect(submitted[1]).toEqual(submitted[0]);
  expect(submitted[0]).toMatchObject({
    email: 'kunde@example.test',
    kind: 'ordinary',
    fullName: '',
    contractDetails: '',
    reason: '',
    requestedEnd: '',
  });
  expect(await submit.boundingBox()).toEqual(before);
  const imprint = page
    .getByRole('navigation', { name: 'Rechtstexte' })
    .getByRole('link', { name: 'Impressum' });
  await imprint.click();
  await expect(page.getByRole('heading', { name: 'Anbieter gemäß § 5 DDG' })).toBeVisible();
  await imprint.click();
  await expect(page).toHaveURL(/\/kuendigen$/u);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Bestätigung speichern' }).click();
  expect((await download).suggestedFilename()).toBe('flipbase-kuendigung.txt');
  await page.addScriptTag({ content: axe.source });
  const result = await page.evaluate(() =>
    (
      window as unknown as {
        axe: { run: () => Promise<{ violations: { id: string }[] }> };
      }
    ).axe.run(),
  );
  expect(result.violations.map(({ id }) => id)).toEqual([]);
});

test('Öffentlicher Widerruf benötigt nur Name und E-Mail und bietet einen Nachweis @pwa-layout', async ({
  page,
}) => {
  await page.route('**/functions/v1/cloud-billing/withdraw', (route) => {
    expect(route.request().headers()['authorization']).toBeUndefined();
    expect(route.request().postDataJSON()).toEqual({
      fullName: 'Anna Beispiel',
      email: 'kunde@example.test',
      contractDetails: '',
      requestId: expect.any(String),
    });
    return route.fulfill({ status: 202, json: { receipt: 'Widerruf von Anna Beispiel' } });
  });
  await page.goto('/widerrufen');
  const submit = page.getByRole('button', { name: 'Widerruf bestätigen' });
  await expect(submit).toBeDisabled();
  await page.getByRole('textbox', { name: 'E-Mail-Adresse' }).fill('kunde@example.test');
  await expect(submit).toBeDisabled();
  await page.getByRole('textbox', { name: 'Vor- und Nachname' }).fill('Anna Beispiel');
  await expect(submit).toBeEnabled();
  await submit.evaluate((button) =>
    button.scrollIntoView({ block: 'center', behavior: 'instant' }),
  );
  const before = await submit.boundingBox();
  await submit.click();
  await expect(page.getByRole('status')).toContainText('Widerruf eingegangen.');
  expect(await submit.boundingBox()).toEqual(before);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Bestätigung speichern' }).click();
  expect((await download).suggestedFilename()).toBe('flipbase-widerruf.txt');
});
