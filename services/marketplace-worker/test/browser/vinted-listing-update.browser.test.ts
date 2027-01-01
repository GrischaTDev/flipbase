import assert from 'node:assert/strict';
import { renderVintedListingPhotoCrops } from '../../src/vinted-browser-listing-photo-crop.ts';
import { test } from 'node:test';
import { firefox, type Browser, type Page } from 'playwright';
import { updateVintedListingContent } from '../../src/vinted-browser-listing-update.ts';
import {
  createVintedListingEditFormFixture,
  editFormPhotoUrls,
} from '../fixtures/vinted-listing-edit-form.ts';
import {
  matchesCroppedVintedListingPhotos,
  parseVintedListingPhotoArrangement,
} from '../../src/vinted-browser-listing-photo-order.ts';
import { listingCurrentContentFixture } from '../fixtures/vinted-listing-current-content.ts';

const base = listingCurrentContentFixture().content;
const desired = {
  ...base,
  title: 'Fußballschuhe Jako',
  description: 'Kaum getragen.',
  priceCents: 1800,
  brandId: 317425,
  brandLabel: 'Jako-o',
  sizeId: 608,
  sizeLabel: '39',
  conditionId: 3,
  conditionLabel: 'Gut',
  colorIds: [3],
  colorLabels: ['Rot'],
  materialIds: [149, 150],
  materialLabels: ['Acryl', 'Wolle'],
  packageSizeId: 3,
};
const allow = () => Promise.resolve();

async function newListingPage(browser: Browser) {
  const context = await browser.newContext();
  return context.newPage();
}

test('writes only into an own fresh tab, saves once and confirms by reading the listing again', async () => {
  const browser = await firefox.launch();
  try {
    const page = await newListingPage(browser),
      f = await createVintedListingEditFormFixture(page);
    assert.equal(
      await updateVintedListingContent(page, '123', '98765', base, desired, allow),
      'confirmed',
    );
    assert.equal(page.isClosed(), true);
    assert.equal(f.saves(), 1);
    assert.equal(f.writes(), 1);
    assert.deepEqual(f.state(), {
      title: 'Fußballschuhe Jako',
      description: 'Kaum getragen.',
      price: '18,00 €',
      brand: 317425,
      size: 608,
      condition: 3,
      colors: [3],
      materials: [149, 150],
      packageSize: 3,
      photos: [editFormPhotoUrls[0]],
    });
  } finally {
    await browser.close();
  }
});

test('confirms through the Vinted save response without reloading the form while the save is running', async () => {
  const browser = await firefox.launch();
  try {
    const page = await newListingPage(browser),
      f = await createVintedListingEditFormFixture(page, {
        saveApi: 'saved',
        saveResponseDelayMs: 2500,
        staleItemReads: true,
        noSaveNavigation: true,
      });
    assert.equal(
      await updateVintedListingContent(page, '123', '98765', base, desired, allow, 20_000),
      'confirmed',
    );
    assert.equal(f.saves(), 1);
    assert.equal(f.writes(), 1);
    assert.equal(f.readsDuringSave(), 0);
    assert.equal(f.state().price, '18,00 €');
  } finally {
    await browser.close();
  }
});

test(
  'eine ausbleibende Antwort beim Schließen des Tabs erhält den bestätigten Speicherstand',
  { timeout: 25_000 },
  async () => {
    const browser = await firefox.launch();
    try {
      const page = await newListingPage(browser);
      const fixture = await createVintedListingEditFormFixture(page, {
        saveApi: 'saved',
        noSaveNavigation: true,
      });
      const close = page.close.bind(page);
      let closeCalls = 0;
      page.close = async () => {
        closeCalls++;
        await close();
        await new Promise<void>(() => undefined);
      };
      assert.equal(
        await updateVintedListingContent(
          page,
          '123',
          '98765',
          base,
          { ...base, priceCents: 1000 },
          allow,
        ),
        'confirmed',
      );
      assert.equal(fixture.saves(), 1);
      assert.equal(closeCalls, 1);
    } finally {
      await browser.close();
    }
  },
);

test('stops waiting at once when Vinted rejects the save and does not confirm it', async () => {
  const browser = await firefox.launch();
  try {
    const page = await newListingPage(browser),
      f = await createVintedListingEditFormFixture(page, {
        saveApi: 'rejected',
        noSaveNavigation: true,
      });
    const started = Date.now();
    assert.equal(
      await updateVintedListingContent(page, '123', '98765', base, desired, allow, 30_000),
      'unconfirmed',
    );
    assert.ok(Date.now() - started < 20_000);
    assert.equal(f.saves(), 1);
    assert.equal(f.state().price, '20,50 €');
  } finally {
    await browser.close();
  }
});

test('changes the brand to a searched brand that the form does not suggest', async () => {
  const browser = await firefox.launch();
  try {
    const page = await newListingPage(browser),
      f = await createVintedListingEditFormFixture(page, { brandSearch: true });
    assert.equal(
      await updateVintedListingContent(
        page,
        '123',
        '98765',
        base,
        { ...base, brandId: 4242, brandLabel: 'Levi’s' },
        allow,
      ),
      'confirmed',
    );
    assert.equal(f.writes(), 1);
    assert.equal(f.state().brand, 4242);
    assert.equal(f.state().size, base.sizeId);
  } finally {
    await browser.close();
  }
});

test('switches the size group to select a size that the form does not show first', async () => {
  const browser = await firefox.launch();
  try {
    const page = await newListingPage(browser),
      f = await createVintedListingEditFormFixture(page, { sizeGroups: true });
    assert.equal(
      await updateVintedListingContent(
        page,
        '123',
        '98765',
        base,
        { ...base, sizeId: 1944, sizeLabel: 'EU 38' },
        allow,
      ),
      'confirmed',
    );
    assert.equal(f.writes(), 1);
    assert.equal(f.state().size, 1944);
  } finally {
    await browser.close();
  }
});

test('saves a price that is the only change although the form reformats it on leaving the field', async () => {
  const browser = await firefox.launch();
  try {
    const page = await newListingPage(browser),
      f = await createVintedListingEditFormFixture(page);
    assert.equal(
      await updateVintedListingContent(
        page,
        '123',
        '98765',
        base,
        { ...base, priceCents: 1000 },
        allow,
      ),
      'confirmed',
    );
    assert.equal(f.saves(), 1);
    assert.equal(f.state().price, '10,00 €');
    assert.equal(f.state().title, 'Meine Schuhe');
    // Ohne geänderte Auswahl bleibt jede Auswahlliste geschlossen.
    assert.equal(f.listOpens(), 0);
  } finally {
    await browser.close();
  }
});

test('reads through the form when the item query is incomplete or its photos cannot be matched', async () => {
  const [first, second] = editFormPhotoUrls;
  const browser = await firefox.launch();
  try {
    // Ohne vollständige Abfrage bleibt es beim Lesen der Maske – mit demselben Ergebnis.
    const page = await newListingPage(browser),
      f = await createVintedListingEditFormFixture(page, { itemApi: 'reference' });
    assert.equal(
      await updateVintedListingContent(
        page,
        '123',
        '98765',
        base,
        { ...base, priceCents: 1000 },
        allow,
      ),
      'confirmed',
    );
    assert.equal(f.state().price, '10,00 €');
    assert.ok(f.listOpens() > 0);
    // Lassen sich die Fotos der Abfrage dem Raster nicht zuordnen, entscheidet die Maske über sie.
    const other = await newListingPage(browser),
      photos = await createVintedListingEditFormFixture(other, {
        state: { photos: [first, second] },
        itemApi: 'foreign-photo-urls',
      });
    assert.equal(
      await updateVintedListingContent(other, '123', '98765', base, base, allow, 20_000, {
        base: [first, second],
        desired: [second, first],
      }),
      'confirmed',
    );
    assert.deepEqual(photos.state().photos, [second, first]);
    assert.ok(photos.listOpens() > 0);
  } finally {
    await browser.close();
  }
});

test('same photo count alone cannot confirm a reorder when the item API photos are unknown', async () => {
  const [first, second] = editFormPhotoUrls;
  const browser = await firefox.launch();
  try {
    const page = await newListingPage(browser);
    const fixture = await createVintedListingEditFormFixture(page, {
      state: { photos: [first, second] },
      itemApi: 'foreign-photo-urls',
      ignoreSave: true,
      saveApi: 'acknowledged',
      noSaveNavigation: true,
    });
    assert.equal(
      await updateVintedListingContent(page, '123', '98765', base, base, allow, 2_000, {
        base: [first, second],
        desired: [second, first],
      }),
      'unconfirmed',
    );
    assert.equal(fixture.saves(), 1);
    assert.deepEqual(fixture.state().photos, [first, second]);
  } finally {
    await browser.close();
  }
});

test('leaves a change at Vinted to the full comparison instead of deciding it from the item query', async () => {
  const browser = await firefox.launch();
  try {
    // Die Maske zeigt einen anderen Preis als der Ausgangsstand: Konflikt, nichts geschrieben.
    const page = await newListingPage(browser),
      f = await createVintedListingEditFormFixture(page, { state: { price: '25,00 €' } });
    assert.equal(
      await updateVintedListingContent(
        page,
        '123',
        '98765',
        base,
        { ...base, title: 'Neu' },
        allow,
      ),
      'conflict',
    );
    assert.equal(f.writes(), 0);
  } finally {
    await browser.close();
  }
});

test('reports a conflict without writing when the listing changed at Vinted since it was read', async () => {
  const browser = await firefox.launch();
  try {
    const page = await newListingPage(browser),
      f = await createVintedListingEditFormFixture(page, { state: { price: '25,00 €' } });
    assert.equal(
      await updateVintedListingContent(page, '123', '98765', base, desired, allow),
      'conflict',
    );
    assert.equal(page.isClosed(), true);
    assert.equal(f.writes(), 0);
  } finally {
    await browser.close();
  }
});

test('does not save an unchanged listing and never reports an ignored save as confirmed', async () => {
  const browser = await firefox.launch();
  try {
    const unchanged = await newListingPage(browser),
      first = await createVintedListingEditFormFixture(unchanged);
    assert.equal(
      await updateVintedListingContent(unchanged, '123', '98765', base, base, allow),
      'confirmed',
    );
    assert.equal(first.writes(), 0);
    const ignored = await newListingPage(browser),
      second = await createVintedListingEditFormFixture(ignored, { ignoreSave: true });
    assert.equal(
      await updateVintedListingContent(ignored, '123', '98765', base, desired, allow, 1500),
      'unconfirmed',
    );
    assert.equal(second.saves(), 1);
    assert.equal(ignored.isClosed(), true);
  } finally {
    await browser.close();
  }
});

test('rejects locked choices, category changes, foreign accounts and revoked rights before saving', async () => {
  const browser = await firefox.launch();
  try {
    for (const [options, wanted, authorize] of [
      [{}, { ...desired, brandId: 1, brandLabel: 'Gesperrte Marke' }, allow],
      [{}, { ...desired, brandId: 99, brandLabel: 'Unbekannt' }, allow],
      [{}, { ...desired, categoryId: 1223, categoryLabel: 'Bomberjacken' }, allow],
      [{}, { ...desired, priceCents: 0 }, allow],
      [{}, { ...desired, colorIds: [1, 2, 3], colorLabels: ['Blau', 'Gelb', 'Rot'] }, allow],
      [{ foreign: true }, desired, allow],
    ] as const) {
      const page = await newListingPage(browser),
        f = await createVintedListingEditFormFixture(page, options);
      await assert.rejects(
        updateVintedListingContent(page, '123', '98765', base, wanted, authorize),
      );
      assert.equal(page.isClosed(), true);
      assert.equal(f.writes(), 0);
    }
    const revoked = await newListingPage(browser),
      f = await createVintedListingEditFormFixture(revoked);
    let checks = 0;
    await assert.rejects(
      updateVintedListingContent(revoked, '123', '98765', base, desired, async () => {
        if (++checks > 12) throw new Error('revoked');
      }),
      /^Error: Speichern abgebrochen bei berechtigung$/,
    );
    assert.equal(f.writes(), 0);
    const used = await newListingPage(browser),
      userWork = await createVintedListingEditFormFixture(used);
    await used.goto('https://www.vinted.de/items/98765/edit');
    await assert.rejects(updateVintedListingContent(used, '123', '98765', base, desired, allow));
    assert.equal(used.isClosed(), false);
    assert.equal(userWork.writes(), 0);
  } finally {
    await browser.close();
  }
});

test('removes and reorders photos before saving and confirms the new order after reading again', async () => {
  const [first, second, third] = editFormPhotoUrls;
  const browser = await firefox.launch();
  try {
    const page = await newListingPage(browser),
      f = await createVintedListingEditFormFixture(page, {
        state: { photos: [first, second, third] },
      });
    // Titelbild wird das dritte Foto, das zweite entfällt; die übrigen Angaben bleiben gleich.
    assert.equal(
      await updateVintedListingContent(page, '123', '98765', base, base, allow, 20_000, {
        base: [first, second, third],
        desired: [third, first],
      }),
      'confirmed',
    );
    assert.equal(f.saves(), 1);
    assert.deepEqual(f.state().photos, [third, first]);
    assert.equal(f.state().title, 'Meine Schuhe');
    // Fotos allein brauchen keine Auswahlliste; bestätigt wird über die Kennungen der Fotos.
    assert.equal(f.listOpens(), 0);
  } finally {
    await browser.close();
  }
});

test('confirms a photo deletion in a fresh tab when the save has no item body and the item query stays stale', async () => {
  const browser = await firefox.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const fixture = await createVintedListingEditFormFixture(context, {
      state: { photos: [...editFormPhotoUrls] },
      saveApi: 'acknowledged',
      staleItemReads: true,
      noSaveNavigation: true,
    });
    let originalFormLoads = 0;
    await page.route('https://www.vinted.de/items/98765/edit', async (route) => {
      if (++originalFormLoads === 1) return route.fallback();
      return route.fulfill({ contentType: 'text/html', body: '<h1>Alte Bearbeitungsseite</h1>' });
    });

    assert.equal(
      await updateVintedListingContent(page, '123', '98765', base, base, allow, 20_000, {
        base: editFormPhotoUrls,
        desired: editFormPhotoUrls.slice(1),
      }),
      'confirmed',
    );
    assert.equal(originalFormLoads, 1);
    assert.equal(fixture.formLoads(), 2);
    assert.ok(fixture.itemReads() < 12, 'Eine abgeschlossene Antwort darf das Nachlesen verkürzen');
    assert.equal(fixture.saves(), 1);
    assert.equal(fixture.writes(), 1);
    assert.deepEqual(fixture.state().photos, editFormPhotoUrls.slice(1));
    assert.equal(context.pages().length, 0);
  } finally {
    await browser.close();
  }
});

for (const itemApi of ['full', 'reference'] as const) {
  test(`removes only the selected photo when the edit grid supplies signed CDN variants with ${itemApi} initial item data`, async () => {
    const folders = Array.from({ length: 13 }, (_, index) =>
      `fixture-photo-${index}`.padEnd(33, 'a'),
    );
    const gridPhotos = folders.map(
      (folder) =>
        `https://images1.vinted.net/tc/${folder}/f800/1795851000.webp?s=${'a'.repeat(40)}`,
    );
    const storedPhotos = folders.map((folder, index) => {
      const filename = index.toString(16).padStart(8, '0') + '.jpeg';
      return `https://images1.vinted.net/t/${folder}/f800/${filename}?s=${'b'.repeat(40)}`;
    });
    const browser = await firefox.launch();
    try {
      const page = await newListingPage(browser);
      const fixture = await createVintedListingEditFormFixture(page, {
        itemApi,
        itemPhotoUrls: new Map(gridPhotos.map((url, index) => [url, storedPhotos[index]!])),
        saveApi: 'saved',
        staleItemReads: true,
        noSaveNavigation: true,
        state: { photos: gridPhotos },
      });
      const original = fixture.state();
      assert.equal(
        await updateVintedListingContent(page, '123', '98765', base, base, allow, 20_000, {
          base: storedPhotos,
          desired: storedPhotos.slice(1),
        }),
        'confirmed',
      );
      assert.equal(fixture.saves(), 1);
      assert.equal(fixture.writes(), 1);
      assert.equal(fixture.listOpens() === 0, itemApi === 'full');
      // Die lesende API kann den Zielstand nicht bestätigen. Der Beleg kommt aus der PUT-Antwort.
      assert.equal(fixture.formLoads(), 1);
      assert.deepEqual(fixture.state(), {
        ...original,
        photos: gridPhotos.slice(1),
      });
    } finally {
      await browser.close();
    }
  });
}

test('moves a photo to the front together with a content change', async () => {
  const [first, second, third] = editFormPhotoUrls;
  const browser = await firefox.launch();
  try {
    const page = await newListingPage(browser),
      f = await createVintedListingEditFormFixture(page, {
        state: { photos: [first, second, third] },
      });
    assert.equal(
      await updateVintedListingContent(
        page,
        '123',
        '98765',
        base,
        { ...base, title: 'Neuer Titel' },
        allow,
        20_000,
        { base: [first, second, third], desired: [second, third, first] },
      ),
      'confirmed',
    );
    assert.deepEqual(f.state().photos, [second, third, first]);
    assert.equal(f.state().title, 'Neuer Titel');
    assert.equal(f.saves(), 1);
  } finally {
    await browser.close();
  }
});

test('repeats a photo move that did not take and names the step when it never does', async () => {
  const [first, second, third] = editFormPhotoUrls;
  const browser = await firefox.launch();
  try {
    const page = await newListingPage(browser),
      f = await createVintedListingEditFormFixture(page, {
        state: { photos: [first, second, third] },
        ignoredPhotoDrops: 1,
      });
    assert.equal(
      await updateVintedListingContent(page, '123', '98765', base, base, allow, 20_000, {
        base: [first, second, third],
        desired: [third, first, second],
      }),
      'confirmed',
    );
    assert.deepEqual(f.state().photos, [third, first, second]);
    assert.equal(f.saves(), 1);
    const stuck = await newListingPage(browser),
      unchanged = await createVintedListingEditFormFixture(stuck, {
        state: { photos: [first, second, third] },
        ignoredPhotoDrops: 99,
      });
    // Der Abbruch nennt nur den festen Abschnitt; gespeichert wurde nichts.
    await assert.rejects(
      updateVintedListingContent(stuck, '123', '98765', base, base, allow, 20_000, {
        base: [first, second, third],
        desired: [third, first, second],
      }),
      /^Error: Speichern abgebrochen bei fotos verschieben$/,
    );
    assert.equal(stuck.isClosed(), true);
    assert.equal(unchanged.writes(), 0);
    assert.deepEqual(unchanged.state().photos, [first, second, third]);
  } finally {
    await browser.close();
  }
});

test('does not touch photos that changed at Vinted since they were read', async () => {
  const [first, second, third] = editFormPhotoUrls;
  const browser = await firefox.launch();
  try {
    for (const photos of [
      [first, third],
      [second, first, third],
      [first, second.replace('/fixtureB/', '/differentAsset/'), third],
      [first, second.replace('1788288107.webp', '1788288199.webp'), third],
    ]) {
      const page = await newListingPage(browser);
      const fixture = await createVintedListingEditFormFixture(page, { state: { photos } });
      assert.equal(
        await updateVintedListingContent(page, '123', '98765', base, base, allow, 20_000, {
          base: [first, second, third],
          desired: [third, first],
        }),
        'conflict',
      );
      assert.equal(fixture.writes(), 0);
      assert.deepEqual(fixture.state().photos, photos);
    }
  } finally {
    await browser.close();
  }
});

test('refuses to remove a photo when the CDN variants share a repeated folder', async () => {
  const folder = 'fixture-ambiguous-photo-folder'.padEnd(33, 'a');
  const signature = 'b'.repeat(40);
  const storedPhotos = ['00000000', '00000001'].map(
    (name) => `https://images1.vinted.net/t/${folder}/f800/${name}.jpeg`,
  );
  const gridPhotos = [1788288106, 1788288107].map(
    (name) => `https://images1.vinted.net/tc/${folder}/f800/${name}.webp?s=${signature}`,
  );
  const browser = await firefox.launch();
  try {
    const page = await newListingPage(browser);
    const fixture = await createVintedListingEditFormFixture(page, {
      state: { photos: gridPhotos },
    });
    assert.equal(
      await updateVintedListingContent(page, '123', '98765', base, base, allow, 20_000, {
        base: storedPhotos,
        desired: storedPhotos.slice(1),
      }),
      'conflict',
    );
    assert.equal(fixture.writes(), 0);
    assert.deepEqual(fixture.state().photos, gridPhotos);
  } finally {
    await browser.close();
  }
});

/** Ein echtes PNG mit 40 × 30 Pixeln als gespeicherte Vinted-Fassung. */
async function storedPhoto(page: Page) {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 40;
    canvas.height = 30;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#c00';
    context.fillRect(0, 0, 40, 30);
    return canvas.toDataURL('image/png');
  });
  return new Uint8Array(Buffer.from(dataUrl.split(',')[1]!, 'base64'));
}

for (const itemApi of ['full', 'reference'] as const) {
  test(`replaces a cropped photo by an uploaded copy at the same place with ${itemApi} item data`, async () => {
    const [first, second, third] = editFormPhotoUrls;
    const browser = await firefox.launch();
    try {
      const page = await newListingPage(browser);
      const bytes = await storedPhoto(page);
      const downloads: string[] = [];
      const f = await createVintedListingEditFormFixture(page, {
        state: { photos: [first, second, third] },
        ...(itemApi === 'reference' ? { itemApi } : {}),
      });
      const status = await updateVintedListingContent(
        page,
        '123',
        '98765',
        base,
        base,
        allow,
        20_000,
        {
          base: [first, second, third],
          desired: [third, second],
          crops: { [second]: { x: 0.25, y: 0, width: 0.5, height: 1, rotation: 90 } },
        },
        undefined,
        (url) => {
          downloads.push(url);
          return Promise.resolve({ bytes, mimeType: 'image/png' });
        },
      );
      assert.equal(status, 'confirmed');
      assert.deepEqual(downloads, [second]);
      assert.equal(f.saves(), 1);
      // Die Kopie ersetzt das zweite Foto; das erste Foto bleibt unverändert erhalten.
      assert.equal(f.state().photos.length, 2);
      assert.equal(f.state().photos[0], third);
      assert.match(f.state().photos[1]!, /\/tc\/upload1\//);
      assert.equal(f.state().title, 'Meine Schuhe');
    } finally {
      await browser.close();
    }
  });
}

const directPhotoFolders = ['a', 'b', 'c', 'd'].map((letter) => letter.repeat(33));

async function localPhotos(page: Page, count: number) {
  const bytes = Buffer.from(
    await page.evaluate(
      () => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]!,
    ),
    'base64',
  );
  return Array.from({ length: count }, (_, index) => ({
    index,
    bytes,
    fileName: 'photo' + index + '.jpg',
    mimeType: 'image/jpeg' as const,
  }));
}

test('bestätigt zwei vollständige Fotoersetzungen per direktem Fotoabruf ohne zweite Maske', async () => {
  const browser = await firefox.launch();
  try {
    const page = await newListingPage(browser);
    const photos = editFormPhotoUrls.slice(0, 2);
    const folders = directPhotoFolders.slice(0, 2);
    const fixture = await createVintedListingEditFormFixture(page, {
      state: { photos },
      saveApi: 'acknowledged',
      noSaveNavigation: true,
      directPhotoFolders: folders,
    });
    let reads = 0;
    const savedUrls = folders.map(
      (folder, i) =>
        `https://images2.vinted.net/t/${folder}/f800/1234567${i}.jpeg?s=${'d'.repeat(40)}`,
    );
    await page.route('**/api/v2/item_upload/items/98765', async (route) => {
      if (route.request().method() !== 'GET' || !fixture.saves()) return route.fallback();
      reads++;
      return route.fulfill({
        json: {
          item: {
            id: 98765,
            user_id: 123,
            photos: savedUrls.map((url, i) => ({ id: 9000 + i, url })),
          },
        },
      });
    });
    const prepared: string[][] = [],
      saved: string[][] = [];
    assert.equal(
      await updateVintedListingContent(
        page,
        '123',
        '98765',
        base,
        base,
        allow,
        1200,
        { base: photos, desired: photos, replacementIndexes: [0, 1] },
        undefined,
        undefined,
        await localPhotos(page, 2),
        (urls) => saved.push([...urls]),
        async (urls) => {
          assert.equal(fixture.saves(), 0);
          prepared.push([...urls]);
        },
      ),
      'confirmed',
    );
    assert.deepEqual(prepared, [folders.map((folder) => 'id:' + folder)]);
    assert.deepEqual(saved, [savedUrls]);
    assert.equal(fixture.uploads(), 2);
    assert.equal(fixture.saves(), 1);
    assert.equal(fixture.listOpens(), 0);
    assert.equal(fixture.formLoads(), 1);
    assert.equal(reads, 1);
  } finally {
    await browser.close();
  }
});

for (const mode of ['Antwort', 'frische Maske', 'vertauscht', 'auch Merkmale'] as const) {
  test(`vier direkte Fotouploads mit lokaler Vorschau und genau einem Speichern – ${mode}`, async () => {
    const browser = await firefox.launch();
    try {
      const page = await newListingPage(browser);
      const photos = [
        ...editFormPhotoUrls,
        'https://images1.vinted.net/tc/fixtureD/f800/1788288109.webp',
      ];
      const fixture = await createVintedListingEditFormFixture(page, {
        state: { photos },
        directPhotoFolders,
        noSaveNavigation: true,
        saveApi:
          mode === 'frische Maske'
            ? 'acknowledged'
            : mode === 'auch Merkmale'
              ? 'saved'
              : 'photos-only',
        staleItemReads: mode === 'frische Maske' || mode === 'Antwort',
      });
      if (mode === 'vertauscht') {
        await page.route('**/api/v2/item_upload/items/98765', async (route) => {
          if (route.request().method() !== 'PUT') return route.fallback();
          const item = route.request().postDataJSON();
          item.photos.reverse();
          return route.fallback({ postData: JSON.stringify(item) });
        });
      }
      const prepared: string[][] = [],
        saved: string[][] = [];
      const content =
        mode === 'auch Merkmale' ? { ...base, conditionId: 3, conditionLabel: 'Gut' } : base;
      const result = await updateVintedListingContent(
        page,
        '123',
        '98765',
        base,
        content,
        allow,
        1200,
        { base: photos, desired: photos, replacementIndexes: [0, 1, 2, 3] },
        undefined,
        undefined,
        await localPhotos(page, 4),
        (urls) => saved.push([...urls]),
        async (urls) => {
          prepared.push([...urls]);
        },
      );
      assert.equal(result, mode === 'vertauscht' ? 'unconfirmed' : 'confirmed');
      assert.equal(fixture.uploads(), 4);
      assert.equal(fixture.saves(), 1);
      assert.deepEqual(prepared, [directPhotoFolders.map((folder) => 'id:' + folder)]);
      assert.deepEqual(saved, mode === 'vertauscht' ? [] : [fixture.state().photos]);
      assert.ok(
        fixture.state().photos.every((url) => url.startsWith('https://images1.vinted.net/tc/')),
      );
      assert.equal(fixture.formLoads(), mode === 'frische Maske' || mode === 'vertauscht' ? 2 : 1);
      if (mode === 'auch Merkmale') assert.equal(fixture.state().condition, 3);
      else assert.equal(fixture.listOpens(), 0);
    } finally {
      await browser.close();
    }
  });
}

test('eine Blob-Vorschau ohne Uploadbeleg oder mit doppelter ID darf nicht zum Speichern führen', async () => {
  const browser = await firefox.launch();
  try {
    for (const folders of [[null], [directPhotoFolders[0]!, directPhotoFolders[0]!]]) {
      const page = await newListingPage(browser);
      const photos = editFormPhotoUrls.slice(0, folders.length);
      const fixture = await createVintedListingEditFormFixture(page, {
        state: { photos },
        directPhotoFolders: folders,
        saveApi: 'saved',
      });
      const files = await localPhotos(page, folders.length);
      let prepared = 0;
      await assert.rejects(
        updateVintedListingContent(
          page,
          '123',
          '98765',
          base,
          base,
          allow,
          800,
          { base: photos, desired: photos, replacementIndexes: files.map((file) => file.index) },
          undefined,
          undefined,
          files,
          undefined,
          async () => {
            prepared++;
          },
        ),
        folders[0] === null
          ? /Speichern abgebrochen bei fotos hochladen photo upload unverified/
          : /Speichern abgebrochen bei fotos hochladen photo preview confirm/,
      );
      assert.equal(fixture.uploads(), folders.length);
      assert.equal(fixture.saves(), 0);
      assert.equal(prepared, 0);
    }
  } finally {
    await browser.close();
  }
});

test('eine entfernte Original-ID zählt auch vor dem Speichern nicht als neuer Upload', async () => {
  const browser = await firefox.launch();
  try {
    const page = await newListingPage(browser);
    const [folder] = directPhotoFolders;
    const photos = [
      `https://images1.vinted.net/tc/${folder}/f800/1788288105.webp`,
      editFormPhotoUrls[1],
    ];
    const fixture = await createVintedListingEditFormFixture(page, {
      state: { photos },
      directPhotoFolders: [folder!],
      saveApi: 'saved',
    });
    await assert.rejects(
      updateVintedListingContent(
        page,
        '123',
        '98765',
        base,
        base,
        allow,
        800,
        { base: photos, desired: photos.slice(1), replacementIndexes: [0] },
        undefined,
        undefined,
        await localPhotos(page, 1),
      ),
      /Speichern abgebrochen bei gegenlesen fotos/,
    );
    assert.equal(fixture.uploads(), 1);
    assert.equal(fixture.saves(), 0);
  } finally {
    await browser.close();
  }
});

test('does not save when a cropped photo cannot be downloaded', async () => {
  const [first, second] = editFormPhotoUrls;
  const browser = await firefox.launch();
  try {
    const page = await newListingPage(browser),
      f = await createVintedListingEditFormFixture(page, { state: { photos: [first, second] } });
    await assert.rejects(
      updateVintedListingContent(
        page,
        '123',
        '98765',
        base,
        base,
        allow,
        20_000,
        {
          base: [first, second],
          desired: [first, second],
          crops: { [first]: { x: 0, y: 0, width: 0.5, height: 0.5, rotation: 0 } },
        },
        undefined,
        () => Promise.reject(new Error('offline')),
      ),
    );
    assert.equal(f.saves(), 0);
    assert.equal(f.writes(), 0);
  } finally {
    await browser.close();
  }
});

test('accepts crops only for desired photos and as a real cut-out', () => {
  const [first, second] = editFormPhotoUrls;
  const crop = { x: 0.1, y: 0.2, width: 0.5, height: 0.6, rotation: 180 };
  assert.deepEqual(
    parseVintedListingPhotoArrangement({
      base: [first, second],
      desired: [second, first],
      crops: { [first]: crop },
    }),
    { base: [first, second], desired: [second, first], crops: { [first]: crop } },
  );
  for (const crops of [
    {},
    { [second]: crop },
    { [first]: { ...crop, rotation: 45 } },
    { [first]: { ...crop, width: 0 } },
    { [first]: { ...crop, x: 0.6 } },
    { [first]: { ...crop, extra: 1 } },
    { [first]: { x: 0, y: 0, width: 1, height: 1, rotation: 0 } },
    { [first]: null },
  ])
    assert.throws(
      () => parseVintedListingPhotoArrangement({ base: [first, second], desired: [first], crops }),
      JSON.stringify(crops),
    );
});

test('erlaubt das vollständige Bild nur zusammen mit einer gültigen Optik', () => {
  const [first] = editFormPhotoUrls;
  const full = { x: 0, y: 0, width: 1, height: 1, rotation: 0 };
  const adjustments = {
    exposure: 4,
    contrast: 0,
    warmth: -8,
    tint: 3,
    saturation: 0,
    sharpness: 0,
    denoise: 0,
    straighten: 0.5,
    flipX: false,
  };
  const parse = (look: unknown) =>
    parseVintedListingPhotoArrangement({
      base: [first],
      desired: [first],
      crops: { [first]: { ...full, look } },
    }).crops?.[first]?.look;
  assert.deepEqual(parse({ resize: null, adjustments }), { resize: null, adjustments });
  const { tint, ...older } = adjustments;
  assert.equal(tint, 3);
  assert.deepEqual(parse({ resize: 1600, filter: 'soft', border: 'small', adjustments: older }), {
    resize: 1600,
    filter: 'soft',
    border: 'small',
    adjustments: older,
  });
  for (const look of [
    null,
    {},
    { resize: 1000 },
    { resize: null, filter: 'sepia' },
    { resize: null, extra: 1 },
    { resize: null, adjustments: { ...adjustments, warmth: 51 } },
    { resize: null, adjustments: { ...adjustments, tint: 1.5 } },
    { resize: null, adjustments: { ...adjustments, url: 'x' } },
    { resize: null, adjustments: { exposure: 1 } },
  ])
    assert.throws(() => parse(look), JSON.stringify(look));
});

test('bearbeitet ein importiertes Foto mit der gewählten Farbtemperatur und Tönung', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const source = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 40;
      const context = canvas.getContext('2d')!;
      context.fillStyle = 'rgb(120, 120, 120)';
      context.fillRect(0, 0, 40, 40);
      return canvas.toDataURL('image/png').split(',')[1]!;
    });
    const [first, second] = editFormPhotoUrls;
    const adjustment = (warmth: number, tint: number) => ({
      exposure: 0,
      contrast: 0,
      warmth,
      tint,
      saturation: 0,
      sharpness: 0,
      denoise: 0,
      straighten: 0,
      flipX: false,
    });
    const full = { x: 0, y: 0, width: 1, height: 1, rotation: 0 };
    const files = await renderVintedListingPhotoCrops(
      page,
      parseVintedListingPhotoArrangement({
        base: [first, second],
        desired: [second, first],
        crops: {
          [first]: { ...full, look: { resize: null, adjustments: adjustment(-30, 0) } },
          [second]: { ...full, look: { resize: null, adjustments: adjustment(0, 30) } },
        },
      }),
      async () => ({ bytes: Buffer.from(source, 'base64'), mimeType: 'image/png' }),
    );
    assert.deepEqual(
      files.map(({ index }) => index),
      [0, 1],
    );
    const pixels = await page.evaluate(
      (images) =>
        Promise.all(
          images.map(async (base64) => {
            const image = new Image();
            image.src = 'data:image/jpeg;base64,' + base64;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.naturalWidth;
            canvas.height = image.naturalHeight;
            const context = canvas.getContext('2d')!;
            context.drawImage(image, 0, 0);
            return [canvas.width, canvas.height, ...context.getImageData(20, 20, 1, 1).data];
          }),
        ),
      files.map(({ bytes }) => Buffer.from(bytes).toString('base64')),
    );
    const [magenta, cool] = pixels as [number[], number[]];
    assert.deepEqual([magenta[0], magenta[1], cool[0], cool[1]], [40, 40, 40, 40]);
    assert.ok(magenta[3]! < magenta[2]! && magenta[3]! < magenta[4]!, JSON.stringify(magenta));
    assert.ok(cool[2]! < cool[4]!, JSON.stringify(cool));
  } finally {
    await browser.close();
  }
});

test('confirms a cropped arrangement only with a new photo at the cropped place', () => {
  const [first, second, third] = editFormPhotoUrls;
  const photos = parseVintedListingPhotoArrangement({
    base: [first, second, third],
    desired: [third, first],
    crops: { [first]: { x: 0, y: 0, width: 0.5, height: 1, rotation: 0 } },
  });
  const upload = 'https://images1.vinted.net/tc/upload1/f800/1788289001.webp';
  assert.equal(matchesCroppedVintedListingPhotos([third, upload], photos), true);
  assert.equal(matchesCroppedVintedListingPhotos([third, first], photos), false);
  assert.equal(matchesCroppedVintedListingPhotos([third, second], photos), false);
  assert.equal(matchesCroppedVintedListingPhotos([upload, upload], photos), false);
  assert.equal(matchesCroppedVintedListingPhotos([third], photos), false);
});

test('accepts only an arrangement of the known photos', () => {
  const [first, second] = editFormPhotoUrls;
  assert.deepEqual(
    parseVintedListingPhotoArrangement({ base: [first, second], desired: [second] }),
    {
      base: [first, second],
      desired: [second],
    },
  );
  for (const input of [
    { base: [first], desired: [] },
    { base: [first], desired: [second] },
    { base: [first, first], desired: [first] },
    { base: [first], desired: [first, first] },
    { base: [first], desired: ['https://example.org/photo.webp'] },
    { base: ['https://example.org/photo.webp'], desired: ['https://example.org/photo.webp'] },
    { base: [first], desired: [first], extra: true },
    { base: [first] },
    null,
    'text',
  ])
    assert.throws(() => parseVintedListingPhotoArrangement(input), JSON.stringify(input));
});

test('speichert den neuen Preis im normalen Formular trotz erneuter Darstellung beim Fokussieren', async () => {
  const browser = await firefox.launch();
  try {
    for (const itemApi of ['full', 'reference'] as const) {
      const page = await newListingPage(browser);
      const form = await createVintedListingEditFormFixture(page, {
        formatPriceOnFocus: true,
        itemApi,
      });
      assert.equal(
        await updateVintedListingContent(
          page,
          '123',
          '98765',
          base,
          { ...base, priceCents: 1675 },
          allow,
        ),
        'confirmed',
      );
      assert.equal(form.saves(), 1);
      assert.equal(form.state().price, '16,75 €');
    }
  } finally {
    await browser.close();
  }
});

test('changes an explicitly chosen category and confirms the persisted category ID', async () => {
  const browser = await firefox.launch();
  try {
    const page = await newListingPage(browser);
    const fixture = await createVintedListingEditFormFixture(page, {
      modernControls: true,
      categoryChange: true,
      state: { shoulderWidth: '45' },
    });
    const measured = { ...base, attributes: { text_shoulder_width: '45' } };
    assert.equal(
      await updateVintedListingContent(
        page,
        '123',
        '98765',
        measured,
        { ...measured, categoryId: 2739, categoryLabel: 'Wanderschuhe' },
        allow,
      ),
      'confirmed',
    );
    assert.equal(fixture.saves(), 1);
    assert.equal(fixture.state().categoryId, 2739);
    assert.equal(fixture.state().shoulderWidth, '45');
  } finally {
    await browser.close();
  }
});

test('changes an explicitly chosen category through its catalog path and reports field failures precisely', async () => {
  const browser = await firefox.launch();
  try {
    const page = await newListingPage(browser);
    const fixture = await createVintedListingEditFormFixture(page, {
      modernControls: true,
      categoryChangeTree: true,
      state: { shoulderWidth: '45' },
    });
    const measured = { ...base, attributes: { text_shoulder_width: '45' } };
    assert.equal(
      await updateVintedListingContent(
        page,
        '123',
        '98765',
        measured,
        { ...measured, categoryId: 2739, categoryLabel: 'Kinder > Wanderschuhe' },
        allow,
        undefined,
        undefined,
        undefined,
        undefined,
        [],
        undefined,
        undefined,
        [1193],
      ),
      'confirmed',
    );
    assert.equal(fixture.saves(), 1);
    assert.equal(fixture.state().categoryId, 2739);
    assert.equal(fixture.state().shoulderWidth, '45');

    const failedPage = await newListingPage(browser);
    const failedFixture = await createVintedListingEditFormFixture(failedPage, {
      modernControls: true,
      categoryChangeTree: true,
    });
    await assert.rejects(
      () =>
        updateVintedListingContent(
          failedPage,
          '123',
          '98765',
          base,
          { ...base, categoryId: 2739, categoryLabel: 'Kinder > Wanderschuhe' },
          allow,
        ),
      /Speichern abgebrochen bei merkmale wählen category/,
    );
    assert.equal(failedFixture.saves(), 0);
  } finally {
    await browser.close();
  }
});

test('retries category fields once after a category-switch reload and names the blocking field on mismatch', async () => {
  const browser = await firefox.launch();
  try {
    const page = await newListingPage(browser);
    const fixture = await createVintedListingEditFormFixture(page, {
      modernControls: true,
      categoryChangeTree: true,
      categoryReloadDelayMs: 900,
    });
    assert.equal(
      await updateVintedListingContent(
        page,
        '123',
        '98765',
        base,
        { ...base, categoryId: 2739, categoryLabel: 'Kinder > Wanderschuhe' },
        allow,
        undefined,
        undefined,
        undefined,
        undefined,
        [],
        undefined,
        undefined,
        [1193],
      ),
      'confirmed',
    );
    assert.equal(fixture.saves(), 1);
    assert.equal(fixture.state().categoryId, 2739);

    const blockedPage = await newListingPage(browser);
    const blockedFixture = await createVintedListingEditFormFixture(blockedPage, {
      modernControls: true,
      categoryChangeTree: true,
    });
    await assert.rejects(
      () =>
        updateVintedListingContent(
          blockedPage,
          '123',
          '98765',
          base,
          {
            ...base,
            categoryId: 2739,
            categoryLabel: 'Kinder > Wanderschuhe',
            sizeId: 99999,
            sizeLabel: '9XL',
          },
          allow,
          undefined,
          undefined,
          undefined,
          undefined,
          [],
          undefined,
          undefined,
          [1193],
        ),
      /Speichern abgebrochen bei merkmale wählen verify size/,
    );
    assert.equal(blockedFixture.saves(), 0);
  } finally {
    await browser.close();
  }
});

test('bestätigt ein geleertes Maß erst nach dem Nachlesen am gespeicherten Inserat', async () => {
  const browser = await firefox.launch();
  try {
    for (const ignoreSave of [false, true]) {
      const page = await newListingPage(browser);
      const fixture = await createVintedListingEditFormFixture(page, {
        state: { shoulderWidth: '45' },
        ignoreSave,
      });
      const result = await updateVintedListingContent(
        page,
        '123',
        '98765',
        { ...base, attributes: { text_shoulder_width: '45' } },
        base,
        allow,
        600,
      );
      assert.equal(result, ignoreSave ? 'unconfirmed' : 'confirmed');
      assert.equal(fixture.state().shoulderWidth, ignoreSave ? '45' : '');
      assert.equal(fixture.saves(), 1);
    }
  } finally {
    await browser.close();
  }
});
