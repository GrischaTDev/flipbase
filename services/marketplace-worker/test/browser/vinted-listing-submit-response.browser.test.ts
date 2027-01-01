import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firefox, type Page } from 'playwright';
import { submitVintedListing } from '../../src/vinted-browser-listing-submit.ts';
import type { VintedListingSaveDiagnostic } from '../../src/vinted-browser-listing-save.ts';
import { createVintedListingFormFixture } from '../fixtures/vinted-listing-form.ts';
import { listingClaimFixture } from '../fixtures/marketplace-listing-claim.ts';
import { sweaterPhotoLoader, sweaterSnapshot } from '../fixtures/vinted-listing-submit.ts';
import { VintedListingReadError } from '../../src/vinted-listing-read-error.ts';

const submitJacket = (
  page: Page,
  saveTimeoutMs: number,
  diagnostics: VintedListingSaveDiagnostic[],
) =>
  submitVintedListing(
    page,
    '123',
    'publish',
    listingClaimFixture.snapshot,
    async () => undefined,
    async () => undefined,
    async (id) => ({
      id,
      fileName: 'jacke.jpg',
      mimeType: 'image/jpeg',
      bytes: new Uint8Array(123),
    }),
    [5],
    { saveTimeoutMs, onSaveDiagnostic: (value) => diagnostics.push(value) },
  );

test('Ein stehen gebliebener Versuch endet mit seinem Schritt und schreibt danach nichts mehr', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const form = await createVintedListingFormFixture(page, { publishing: true });
    await page.goto('about:blank');
    await assert.rejects(
      submitVintedListing(
        page,
        '123',
        'publish',
        listingClaimFixture.snapshot,
        async () => undefined,
        async () => undefined,
        () => new Promise<never>(() => undefined),
        [5],
        { stallLimitMs: 3_000 },
      ),
      (error: unknown) =>
        error instanceof VintedListingReadError && error.step === 'photo_download',
    );
    assert.equal(form.uploads(), 0);
    assert.equal(form.saves(), 0);
  } finally {
    await browser.close();
  }
});

test('Bestätigt den Nike-Wollpullover mit drei Fotos und den aktuellen Maßfeldern', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const form = await createVintedListingFormFixture(page, {
      publishing: true,
      measuredSweater: true,
    });
    await page.goto('about:blank');
    const result = await submitVintedListing(
      page,
      '123',
      'publish',
      { ...sweaterSnapshot, relistStage: 'publish' },
      async () => undefined,
      async () => undefined,
      await sweaterPhotoLoader(page),
      [5],
      { saveTimeoutMs: 500 },
    );
    assert.equal(result.outcome, 'confirmed', JSON.stringify(result));
    if (result.outcome === 'confirmed') {
      assert.equal(result.externalId, '456');
      assert.equal(result.externalAccountId, '123');
      assert.equal(result.providerState, 'active');
    }
    assert.equal(form.saves(), 1);
    assert.equal(form.uploads(), 3);
  } finally {
    await browser.close();
  }
});

test('Bestätigt eingetragene Pullovermaße nur bei Übereinstimmung im gespeicherten Inserat', async () => {
  const browser = await firefox.launch();
  try {
    for (const changed of [false, true]) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, {
        publishing: true,
        measuredSweater: true,
        noSaveNavigation: !changed,
      });
      if (changed) {
        await page.addInitScript(() =>
          document.addEventListener('DOMContentLoaded', () => {
            if (location.pathname === '/items/456/edit')
              document.querySelector<HTMLInputElement>('[name="measurement_length"]')!.value = '60';
          }),
        );
      }
      await page.goto('about:blank');
      const result = await submitVintedListing(
        page,
        '123',
        'publish',
        {
          ...sweaterSnapshot,
          content: {
            ...sweaterSnapshot.content,
            attributes: { text_shoulder_width: '46', text_height: '65' },
          },
          relistStage: 'publish',
        },
        async () => undefined,
        async () => undefined,
        await sweaterPhotoLoader(page),
        [5],
        { saveTimeoutMs: 500 },
      );
      assert.equal(
        result.outcome,
        changed ? 'outcome_unknown' : 'confirmed',
        JSON.stringify(result),
      );
      if (result.outcome === 'outcome_unknown')
        assert.equal(result.errorCode, 'provider_unconfirmed_saved_measurements');
      assert.equal(form.saves(), 1);
    }
  } finally {
    await browser.close();
  }
});

test('bestätigt eine ISBN erst bei Übereinstimmung im gespeicherten Formular', async () => {
  const browser = await firefox.launch();
  try {
    for (const persisted of ['', '9781234567897']) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, {
        publishing: true,
        measuredSweater: true,
      });
      await page.addInitScript((isbn) => {
        document.addEventListener('DOMContentLoaded', () => {
          const root = document.querySelector('#content');
          if (!root || !['/items/new', '/items/456/edit'].includes(location.pathname)) return;
          const field =
            document.querySelector<HTMLInputElement>('#isbn') ?? document.createElement('input');
          field.id = 'isbn';
          if (location.pathname === '/items/456/edit') field.value = isbn;
          if (!field.isConnected) root.append(field);
        });
      }, persisted);
      await page.goto('about:blank');
      const result = await submitVintedListing(
        page,
        '123',
        'publish',
        {
          ...sweaterSnapshot,
          content: {
            ...sweaterSnapshot.content,
            attributes: {
              text_shoulder_width: '46',
              text_height: '65',
              text_isbn: '9781234567897',
            },
          },
          relistStage: 'publish',
        },
        async () => undefined,
        async () => undefined,
        await sweaterPhotoLoader(page),
        [5],
        { saveTimeoutMs: 500 },
      );
      assert.equal(
        result.outcome,
        persisted ? 'confirmed' : 'outcome_unknown',
        JSON.stringify(result),
      );
      assert.equal(form.saves(), 1);
    }
  } finally {
    await browser.close();
  }
});

test('Die Speicherantwort zählt unabhängig von Dienst, Vorpfad und Veröffentlichungsweg', async () => {
  const browser = await firefox.launch();
  try {
    for (const saveAddress of [
      'https://core.vinted.de/api/v2/item_upload/items',
      '/api/v2/item_upload/items',
      '/web/gateway/item-upload/public/api/v2/items',
      'https://api.vinted.de/item-upload/public/api/v2/items',
      'https://api.edge.vinted.de/item-upload/public/api/v2/items',
      'https://core.vinted.de/api/v2/item_upload/drafts/456/completion',
    ]) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, {
        publishing: true,
        saveAddress,
        saveResponse: { item: { id: 456 }, url: '/member/123' },
      });
      await page.goto('about:blank');
      const diagnostics: VintedListingSaveDiagnostic[] = [];
      const result = await submitJacket(page, 1_500, diagnostics);
      assert.equal(result.outcome, 'confirmed', JSON.stringify({ saveAddress, diagnostics }));
      assert.equal('externalId' in result && result.externalId, '456', saveAddress);
      // Erkannte Antworten erzeugen keine Messzeile.
      assert.deepEqual(diagnostics, [], saveAddress);
      assert.equal(form.saves(), 1, saveAddress);
    }
  } finally {
    await browser.close();
  }
});

test('Eine abgelaufene Anmeldung ist keine Ablehnung; Vinteds eigene Wiederholung zählt', async () => {
  const browser = await firefox.launch();
  try {
    for (const retries of [true, false]) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, {
        publishing: true,
        saveResponse: { item: { id: 456 }, url: '/member/123' },
        noSaveNavigation: !retries,
      });
      let denied = 0;
      await page.route('**/api/v2/item_upload/items', (route) => {
        if (retries && denied) return route.fallback();
        denied++;
        return route.fulfill({
          status: 401,
          headers: { 'Access-Control-Allow-Origin': 'https://www.vinted.de' },
          json: { code: 100 },
        });
      });
      if (retries)
        await page.addInitScript(() => {
          const send = window.fetch.bind(window);
          window.fetch = async (...request) => {
            const response = await send(...request);
            if (response.status !== 401) return response;
            // Die Maske erneuert erst die Anmeldung und sendet danach selbst noch einmal.
            await new Promise((resolve) => setTimeout(resolve, 1_500));
            return send(...request);
          };
        });
      await page.goto('about:blank');
      const diagnostics: VintedListingSaveDiagnostic[] = [];
      const result = await submitJacket(page, retries ? 6_000 : 800, diagnostics);
      assert.equal(denied, 1);
      if (retries) {
        assert.equal(result.outcome, 'confirmed', JSON.stringify(diagnostics));
        assert.deepEqual(diagnostics, []);
        assert.equal(form.saves(), 1);
      } else {
        // "failed" gäbe den Entwurf zum erneuten Senden frei.
        assert.equal(result.outcome, 'outcome_unknown');
        assert.equal(diagnostics[0]?.response, 'other');
        assert.equal(diagnostics[0]?.status, 401);
      }
    }
  } finally {
    await browser.close();
  }
});

test('Neues Inserat bestätigt direkt über frische Formularquittung oder Artikeladresse ohne Umweg', async () => {
  const browser = await firefox.launch();
  try {
    const {
      relistExternalId: _relistExternalId,
      relistStage: _relistStage,
      ...newSweaterSnapshot
    } = sweaterSnapshot;
    const folders = ['a', 'b', 'c'].map((letter) => letter.repeat(33));
    for (const [mode, url, changeSavedPhoto, confirmed] of [
      ['fresh', '/member/123?promo_shown=true', false, true],
      ['fresh', '/items/456-pullover', false, true],
      ['stale', '/member/123', false, false],
      ['fresh', '/member/123', true, false],
    ] as const) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, {
        publishing: true,
        measuredSweater: true,
        uploadedPhotoFolders: folders,
        formReceipt: mode,
        saveContentType: 'text/plain',
        saveResponse: { item: { id: 456 }, url },
        changeSavedPhoto,
        saveStatus: 200,
      });
      await page.goto('about:blank');
      const result = await submitVintedListing(
        page,
        '123',
        'publish',
        newSweaterSnapshot,
        async () => undefined,
        async () => undefined,
        await sweaterPhotoLoader(page),
        [5],
        { saveTimeoutMs: 1200 },
      );
      assert.equal(
        result.outcome,
        confirmed ? 'confirmed' : 'outcome_unknown',
        JSON.stringify({ mode, url, changeSavedPhoto, result }),
      );
      if (result.outcome === 'confirmed') {
        assert.equal(result.externalId, '456');
        assert.equal(result.externalAccountId, '123');
        assert.equal(result.providerState, 'active');
      } else {
        assert.deepEqual(result, {
          outcome: 'outcome_unknown',
          errorCode: changeSavedPhoto
            ? 'provider_unconfirmed_saved_item_mismatch'
            : 'provider_unconfirmed_save_response',
          ...(changeSavedPhoto ? {} : { uploadedPhotoFolders: folders, externalAccountId: '123' }),
        });
      }
      assert.equal(form.saves(), 1);
      assert.equal(form.uploads(), 3);
    }
  } finally {
    await browser.close();
  }
});

test('Neues Inserat bleibt nur nach fehlender Speicherantwort offen, eine Ablehnung ist endgültig', async () => {
  const browser = await firefox.launch();
  try {
    const folders = ['a'.repeat(33)];
    for (const status of [200, 422]) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, {
        publishing: true,
        uploadedPhotoFolders: folders,
        lostSaveResponse: status === 200,
        saveStatus: status,
        noSaveNavigation: status === 422,
      });
      await page.goto('about:blank');
      const result = await submitVintedListing(
        page,
        '123',
        'publish',
        listingClaimFixture.snapshot,
        async () => undefined,
        async () => undefined,
        async (id) => ({
          id,
          fileName: 'jacke.jpg',
          mimeType: 'image/jpeg',
          bytes: new Uint8Array(123),
        }),
        [5],
        { saveTimeoutMs: 1200 },
      );
      assert.deepEqual(
        result,
        status === 422
          ? { outcome: 'failed', errorCode: 'provider_rejected' }
          : {
              outcome: 'outcome_unknown',
              errorCode: 'provider_unconfirmed_save_response',
              uploadedPhotoFolders: folders,
              externalAccountId: '123',
            },
      );
      assert.equal(form.saves(), 1);
      assert.equal(form.uploads(), 1);
    }
  } finally {
    await browser.close();
  }
});
