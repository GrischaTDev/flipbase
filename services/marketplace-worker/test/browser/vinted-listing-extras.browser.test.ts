import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import {
  fillVintedListingExtras,
  readVintedListingMeasurements,
  readVintedListingTextAttributes,
  vintedListingFormExtrasMatch,
  vintedListingExtraAttributes,
} from '../../src/vinted-browser-listing-extras.ts';

// Aufbau wie am 06.11.2026 bei „Rocklänge“ und „Maße (empfohlen)“ beobachtet.
const form = `<main id="content">
  <input id="skirt_length" data-testid="category-skirt_length-single-list-input" readonly>
  <div id="skirt_length-options" hidden>
    ${[
      [392, 'Mini'],
      [649, 'Knielänge'],
      [391, 'Midi'],
    ]
      .map(
        ([id, label]) =>
          `<div role="radio" id="skirt_length-${id}" aria-checked="${id === 649}">${label}</div>`,
      )
      .join('')}
  </div>
  <input id="shoulder_width" name="shoulder_width" data-testid="measurement-width--input" type="text">
</main>
<script>
  let clicks = 0;
  const options = document.querySelector('#skirt_length-options');
  document.querySelector('#skirt_length').onclick = () => { options.hidden = false; };
  options.querySelectorAll('[role=radio]').forEach((radio) => radio.onclick = () => {
    clicks++;
    options.querySelectorAll('[role=radio]').forEach((other) => other.setAttribute('aria-checked', String(other === radio)));
    document.querySelector('#skirt_length').value = radio.textContent;
    options.hidden = true;
  });
  window.radioClicks = () => clicks;
</script>`;

test('liest Zusatzmerkmale aus dem Inseratinhalt getrennt nach Auswahl und Text', () => {
  assert.deepEqual(
    vintedListingExtraAttributes({
      accessory_department: '576',
      accessory_department_label: 'Damen',
      skirt_length: '392',
      computer_ram: '3445,3446',
      text_shoulder_width: '45',
    }),
    {
      choices: { skirt_length: [392], computer_ram: [3445, 3446] },
      texts: { shoulder_width: '45' },
    },
  );
});

test('setzt nur geänderte Zusatzmerkmale und prüft die Übernahme', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(form);
    let checks = 0;
    const check = async () => {
      checks++;
    };
    await fillVintedListingExtras(
      page,
      { skirt_length: '392', text_shoulder_width: '45' },
      { skirt_length: '649' },
      check,
    );
    assert.equal(await page.getAttribute('#skirt_length-392', 'aria-checked'), 'true');
    assert.equal(await page.getAttribute('#skirt_length-649', 'aria-checked'), 'false');
    assert.equal(await page.inputValue('#shoulder_width'), '45');
    assert.equal(
      await page.evaluate(() => (window as unknown as { radioClicks(): number }).radioClicks()),
      1,
    );
    assert.ok(checks >= 2);
    // Unveränderte Angaben öffnen keine Auswahl.
    await fillVintedListingExtras(
      page,
      { skirt_length: '392', text_shoulder_width: '45' },
      { skirt_length: '392', text_shoulder_width: '45' },
      check,
    );
    assert.equal(
      await page.evaluate(() => (window as unknown as { radioClicks(): number }).radioClicks()),
      1,
    );
    await assert.rejects(
      fillVintedListingExtras(page, { skirt_length: '999' }, {}, check),
      /nicht verfügbar/,
    );
    await assert.rejects(
      fillVintedListingExtras(page, { video_game_platform: '1259' }, {}, check),
      /fehlt/,
    );
  } finally {
    await browser.close();
  }
});

test('liest ISBN und leert optionale Text- und Mehrfachwerte ausdrücklich', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<main id="content">
      <input name="isbn" value="9781234567897"><input id="shoulder_width" type="number" value="45">
      <input id="computer_ram" readonly onclick="document.querySelector('#ram-list').hidden=false">
      <div id="ram-list" hidden>
        <button role="checkbox" id="computer_ram-8" aria-checked="false" disabled onclick="this.setAttribute('aria-checked', String(this.getAttribute('aria-checked') !== 'true'))">8 GB</button>
        <button role="checkbox" id="computer_ram-4" aria-checked="true" onclick="this.setAttribute('aria-checked','false'); document.querySelector('#computer_ram-8').disabled=false">4 GB</button>
      </div>
      </main>`);
    const check = () => Promise.resolve();
    const before = { text_shoulder_width: '45', text_isbn: '9781234567897', computer_ram: '4' };
    assert.equal(await vintedListingFormExtrasMatch(page, before, check), true);
    const replaced = { ...before, computer_ram: '8' };
    await fillVintedListingExtras(page, replaced, before, check);
    assert.equal(await vintedListingFormExtrasMatch(page, replaced, check), true);
    await fillVintedListingExtras(page, {}, replaced, check);
    assert.deepEqual(await readVintedListingTextAttributes(page), {});
    assert.equal(await page.getAttribute('#computer_ram-4', 'aria-checked'), 'false');
    assert.equal(await vintedListingFormExtrasMatch(page, before, check), false);
    assert.equal(await vintedListingFormExtrasMatch(page, {}, check, before), true);
    // Getrimmte Texte und in der Zielkategorie fehlende Altfelder bestehen den Kategoriewechsel-Abgleich.
    await fillVintedListingExtras(
      page,
      { text_shoulder_width: ' 45 ' },
      { ...before, skirt_length: '392' },
      check,
      true,
    );
    assert.equal(
      await vintedListingFormExtrasMatch(
        page,
        { text_shoulder_width: ' 45 ' },
        check,
        { ...before, skirt_length: '392' },
        true,
      ),
      true,
    );
  } finally {
    await browser.close();
  }
});

test('ordnet alte und neue Maßfelder eindeutig zu und erhält gespeicherte Maße', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    for (const [width, length] of [
      ['shoulder_width', 'height'],
      ['measurement_width', 'measurement_length'],
    ]) {
      await page.setContent(
        `<main id="content"><input id="${width}" type="number"><input name="${length}" aria-required="true"></main>`,
      );
      await assert.rejects(
        fillVintedListingExtras(page, {}, {}, async () => undefined),
        /erforderliches Vinted-Maß/,
      );
      const attributes = { text_shoulder_width: '46', text_height: '65' };
      await fillVintedListingExtras(page, attributes, {}, async () => undefined);
      assert.deepEqual(await readVintedListingMeasurements(page), attributes);
    }
    await page.setContent(
      '<main id="content"><input name="measurement_width" type="number" max="200"></main>',
    );
    await assert.rejects(
      fillVintedListingExtras(page, { text_shoulder_width: '250' }, {}, async () => undefined),
      /ungültig/,
    );
    await page.setContent(
      '<main id="content"><input id="shoulder_width"><input name="measurement_width"></main>',
    );
    await assert.rejects(
      fillVintedListingExtras(page, { text_shoulder_width: '46' }, {}, async () => undefined),
      /nicht eindeutig/,
    );
    await page.setContent(
      '<main id="content"><input type="checkbox" id="measurement_width"></main>',
    );
    await assert.rejects(readVintedListingMeasurements(page), /nicht eindeutig/);
  } finally {
    await browser.close();
  }
});
