import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { workspaceId } from './support/marketplace-account-fixture';
import { settingsBackend } from './support/settings-backend-fixture';

// Schutzliste: Abo, Credits und Bezahlung (Stripe). Stripe selbst ist simuliert;
// geprüft werden Buchung, Rückkehr, Verwaltung, Paketwechsel, Credits und Kündigung.
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });

for (const width of [390, 1440]) {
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
      await page.route('**/functions/v1/cloud-billing', (route) => {
        actions.push(route.request().postDataJSON().action);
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
      expect(new Set(rects.map((r) => Math.round(r.top))).size).toBe(width <= 390 ? 4 : 1);
      if (width === 1440) expect(new Set(rects.map((r) => Math.round(r.height))).size).toBe(1);
      const beta = cards.first();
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
        const spark = tariffLink.locator('.tariff-spark').first();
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
        await expect(beta.locator('.particle').first()).toHaveCSS('animation-play-state', 'paused');
        await expect(spark).toHaveCSS('animation-play-state', 'paused');
        await page.reload();
        await expect(
          page.getByRole('button', { name: 'Tarifanimationen abspielen' }),
        ).toBeVisible();
        const header = await beta.boundingBox();
        await studio.hover();
        await expect(page.locator('#feature-details h2')).toHaveText(
          'Aus deinem Artikelfoto ein Modelbild erstellen',
        );
        expect((await beta.boundingBox())?.height).toBe(header?.height);
        await page.keyboard.press('Escape');
        await expect(page.locator('.bubble')).toHaveCount(0);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await expect(beta.locator('.particle').first()).toHaveCSS('animation-name', 'none');
        await expect(spark).toHaveCSS('animation-name', 'none');
      }
      await studio.scrollIntoViewIfNeeded();
      const panelVisible = await page.locator('#feature-details').evaluate((el) => {
        const r = el.getBoundingClientRect();
        return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight;
      });
      await studio.click();
      const detail = page.getByRole('dialog', {
        name: 'Aus deinem Artikelfoto ein Modelbild erstellen',
      });
      if (!panelVisible) {
        await expect(detail).toBeVisible();
        await expect(
          detail.getByText('Das Original bleibt erhalten.', { exact: false }),
        ).toBeVisible();
        await page.keyboard.press('Escape');
      } else {
        await expect(page.locator('#feature-details h2')).toHaveText(
          'Aus deinem Artikelfoto ein Modelbild erstellen',
        );
      }
      const qty = beta.getByRole('spinbutton', { name: 'Cloud-Konten insgesamt' });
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
        const issues = await grid.evaluate(async (el) =>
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
      await booking
        .getByRole('button', { name: 'Zusätzliche Vinted-Cloud-Konten erhöhen' })
        .click();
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
      await expect(booking.getByRole('button', { name: 'Zur Kasse' })).toBeDisabled();
      await page.screenshot({ path: testInfo.outputPath('buchung.png'), animations: 'disabled' });
      await page.keyboard.press('Escape');
      await expect(beta.getByRole('button', { name: 'Beta auswählen' })).toBeFocused();
      expect(actions).not.toContain('checkout');
    });
  });
}

test('Bestehender Tester bucht die Cloud-Beta vom Arbeitsplatz und verwaltet das Abo @pwa-layout', async ({
  page,
}) => {
  await settingsBackend(page);
  let paid = false;
  const actions: string[] = [];
  await page.route('**/functions/v1/cloud-billing', async (route) => {
    const { action, workspaceId: requestedId } = route.request().postDataJSON();
    if (action === 'credit_status') return route.fulfill({ json: { packs: [] } });
    if (action === 'account_status')
      return route.fulfill({ json: { canBook: false, capacity: 0 } });
    expect(requestedId).toBe(workspaceId);
    actions.push(action);
    if (action === 'status')
      return route.fulfill({
        json: {
          owner: true,
          eligible: true,
          canBook: true,
          capacity: true,
          paid,
          used: paid ? 1 : 0,
          accountName: paid ? 'Mein Betakonto' : null,
          status: paid ? 'active' : null,
          paidUntil: paid ? '2027-01-07T12:00:00Z' : null,
          cancelsAt: null,
          hasCustomer: paid,
        },
      });
    return route.fulfill({
      json: {
        url:
          action === 'checkout'
            ? 'https://checkout.stripe.com/c/test-beta'
            : 'https://billing.stripe.com/p/session/test-beta',
      },
    });
  });
  await page.route('https://checkout.stripe.com/c/test-beta', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Test-Checkout</h1>' }),
  );
  await page.route('https://billing.stripe.com/p/session/test-beta', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Test-Kundenportal</h1>' }),
  );
  await page.goto('/settings/subscription');
  await page.getByRole('link', { name: 'Pilotangebot ansehen' }).click();
  await expect(page.getByRole('heading', { name: 'Flipbase Cloud-Beta' })).toBeVisible();
  await page.getByRole('button', { name: 'Cloud-Abo buchen' }).click();
  await expect(page.getByRole('heading', { name: 'Test-Checkout' })).toBeVisible();
  paid = true;
  await page.goto('/settings/cloud-subscription?checkout=success');
  await expect(page.getByText('1 von 1 belegt')).toBeVisible();
  await expect(page.getByText('Mein Betakonto')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Abo und Rechnungen verwalten' })).toBeVisible();
  await page.goto('/settings/subscription');
  await expect(page.getByRole('heading', { name: /Cloud-Beta ·/ })).toBeVisible();
  await page.getByRole('button', { name: 'Abo und Rechnungen verwalten' }).click();
  await expect(page.getByRole('heading', { name: 'Test-Kundenportal' })).toBeVisible();
  expect(actions).toContain('checkout');
  expect(actions).toContain('portal');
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
  await expect(dialog.getByRole('button', { name: 'Zur Kasse' })).toBeDisabled();
  await dialog.getByRole('spinbutton').fill('2');
  await expect(dialog).toContainText(/29,97\s*€/);
  await dialog.getByRole('button', { name: 'Zur Kasse' }).click();
  await expect(dialog.getByRole('status')).toContainText(
    'Die Buchung konnte nicht gestartet werden.',
  );
  await dialog.getByRole('button', { name: 'Zur Kasse' }).click();
  await expect(page).toHaveURL('https://checkout.stripe.com/c/account-test');
  await page.goto('/settings/subscription?checkout=success');
  await expect(page.getByText('Zahlungsbestätigung steht aus.', { exact: false })).toBeVisible();
  paid = true;
  await page.getByRole('button', { name: 'Status aktualisieren' }).click();
  await expect(page.getByText('1 von 1 Inklusivplätzen belegt · 0 frei')).toBeVisible();
  await expect(page.getByText('1 von 2 separat gebuchten Cloud-Plätzen belegt')).toBeVisible();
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
  await page.getByRole('button', { name: 'Abo kündigen', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Stripe-Testkündigung' })).toBeVisible();
  await page.goto('/settings/subscription?cancellation=returned');
  await expect(page.getByText('Kündigungsstatus wird bei Stripe abgeglichen.')).toBeVisible();
  cancelsAt = '2027-01-08T12:00:00Z';
  await expect(page.getByText('Kündigung bestätigt.', { exact: true })).toBeVisible();
  await expect(page.getByText('Läuft aus')).toBeVisible();
  await expect(page.getByText(/Nutzbar bis 08\.01\.2027/u)).toBeVisible();
  await page.goto('/plans');
  await expect(beta.getByRole('link', { name: 'Abo verwalten' })).toBeVisible();
});

test('Paketwechsel zeigt die Stripe-Verrechnung und merkt einen Downgrade erst zum Periodenende vor @pwa-layout', async ({
  page,
}) => {
  await settingsBackend(page);
  let planKey: 'beta' | 'pro' = 'beta';
  let pendingChange: { planKey: string; effectiveAt: string } | null = null;
  let pendingChangeId: string | null = null;
  let pendingChangeStatus: 'pending_payment' | 'scheduled' | null = null;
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
          pendingChangeId,
          pendingChangeStatus,
        },
      });
    if (body.action === 'account_change_preview') {
      const upgrade = body.planKey === 'pro';
      return route.fulfill({
        json: {
          quote: {
            id: upgrade ? 'quote-upgrade' : 'quote-downgrade',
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
      if (body.quoteId === 'quote-upgrade') {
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
    expect(body.action).toBe('account_change_cancel');
    pendingChange = null;
    pendingChangeId = null;
    pendingChangeStatus = null;
    return route.fulfill({ json: { status: 'cancelled' } });
  });
  await page.goto('/plans');
  await page.getByRole('button', { name: 'Zu Pro wechseln', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Paketwechsel prüfen' });
  await expect(dialog.getByText('−9,65 €', { exact: true })).toBeVisible();
  await expect(dialog.getByText('34,79 €', { exact: true })).toBeVisible();
  await expect(dialog.getByText('25,14 €', { exact: true })).toBeVisible();
  await expect(dialog.getByText('09.01.2027', { exact: true })).toBeVisible();
  await expect(dialog.getByText('1 von 3 belegt · 2 frei')).toBeVisible();
  await expect(dialog.getByText('1 von 2 belegt', { exact: true })).toBeVisible();
  await expect(dialog.getByText('+1.209', { exact: true })).toBeVisible();
  await expect(dialog.getByText('1.399', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '25,14 € bezahlen und wechseln' }).click();
  await expect(dialog).toHaveCount(0);
  await page.goto('/settings/subscription');
  await expect(page.getByRole('heading', { name: 'Beta · Mein Flipbase-Konto' })).toBeVisible();
  await page.route('https://invoice.stripe.com/i/upgrade-test', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<main>Stripe-Zahlungsbestätigung</main>' }),
  );
  await page.getByRole('button', { name: 'Zahlung fortsetzen' }).click();
  await expect(page).toHaveURL('https://invoice.stripe.com/i/upgrade-test');
  planKey = 'pro';
  pendingChangeId = null;
  pendingChangeStatus = null;
  await page.goto('/settings/subscription');
  await expect(page.getByRole('heading', { name: 'Pro · Mein Flipbase-Konto' })).toBeVisible();
  await expect(page.getByText('1 von 3 Inklusivplätzen belegt · 2 frei')).toBeVisible();
  await expect(page.getByText('1 von 2 separat gebuchten Cloud-Plätzen belegt')).toBeVisible();
  await page.goto('/plans');
  await page.getByRole('button', { name: 'Zu Beta wechseln', exact: true }).click();
  await expect(dialog.getByText('Wechsel zum nächsten Abrechnungszeitraum')).toBeVisible();
  await expect(dialog.getByText('0,00 €', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Wechsel vormerken' }).click();
  await page.goto('/settings/subscription');
  await expect(page.getByRole('heading', { name: 'Pro · Mein Flipbase-Konto' })).toBeVisible();
  await expect(page.getByText('1 von 3 Inklusivplätzen belegt · 2 frei')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Wechsel zu Beta vorgemerkt' })).toBeVisible();
  await page.getByRole('button', { name: 'Geplanten Wechsel aufheben' }).click();
  await expect(page.getByRole('heading', { name: 'Wechsel zu Beta vorgemerkt' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Pro · Mein Flipbase-Konto' })).toBeVisible();
  expect(actions.filter((action) => action === 'account_change_confirm')).toHaveLength(3);
  expect(actions).not.toContain('account_checkout');
});

for (const { width, theme, touch } of [
  { width: 1280, theme: 'light', touch: false },
  { width: 390, theme: 'dark', touch: true },
] as const) {
  test.describe(`Credit-Pakete ${width}px ${theme}`, () => {
    test.use({ viewport: { width, height: 900 }, hasTouch: touch, isMobile: touch });
    test('Credit-Pakete zeigen den Einmalpreis und warten auf die tatsächliche Gutschrift @pwa-layout', async ({
      page,
    }) => {
      await settingsBackend(page);
      let purchased = 0;
      await page.route('**/functions/v1/cloud-billing', (route) => {
        const body = route.request().postDataJSON();
        if (body.action === 'credit_checkout') {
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
      await expect(navigation.getByRole('link')).toHaveCount(3);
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
        const particle = header.locator('.particle').first();
        await expect(particle).not.toHaveCSS('animation-name', 'none');
        await expect(particle).toHaveCSS('animation-iteration-count', 'infinite');
        await expect(particle).toHaveCSS('animation-play-state', 'running');
      }
      const creditParticle = creditHeaders.first().locator('.particle').first();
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
        await expect(header.locator('.particle').first()).toHaveCSS(
          'animation-play-state',
          'paused',
        );
      await offers.getByRole('button', { name: 'Creditanimationen abspielen' }).click();
      for (const header of await creditHeaders.all())
        await expect(header.locator('.particle').first()).toHaveCSS(
          'animation-play-state',
          'running',
        );
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const header of await creditHeaders.all())
        await expect(header.locator('.particle').first()).toHaveCSS('animation-name', 'none');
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
  await expect(page.getByRole('heading', { name: 'Abo kündigen' })).toBeVisible();
  const submit = page.getByRole('button', { name: 'Jetzt kündigen' });
  await expect(submit).toBeDisabled();
  await page
    .getByRole('textbox', { name: 'E-Mail-Adresse deines Flipbase-Kontos' })
    .fill('kunde@example.test');
  await expect(submit).toBeEnabled();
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
    contractDetails: '',
    reason: '',
    requestedEnd: '',
  });
  expect(await submit.boundingBox()).toEqual(before);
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
