import { describe, expect, it } from 'vitest';
import {
  kleinanzeigenRelistingError,
  parseKleinanzeigenRelistingResult,
} from './kleinanzeigen-relisting';
import { kleinanzeigenRelistingPaths } from './kleinanzeigen-relisting-paths';
import { validateKleinanzeigenHandoff } from './kleinanzeigen-listing-handoff';

describe('Kleinanzeigen-Formularweg und neue Anzeigenkennung', () => {
  it.each([
    'A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received',
    'The message port closed before a response was received.',
    'Could not establish connection. Receiving end does not exist.',
    'Extension context invalidated.',
  ])('übersetzt verlorene Browserkanäle ohne einen Erfolg zu behaupten: %s', (message) => {
    expect(kleinanzeigenRelistingError(new Error(message))).toBe(
      'Die Verbindung zur Erweiterung wurde unterbrochen. Prüfe den Status Deiner Anzeige bei Kleinanzeigen, bevor Du die Aktion erneut startest.',
    );
  });
  const content = {
    title: 'Jacke',
    description: 'Original',
    priceCents: 1200,
    currency: 'EUR' as const,
    priceType: 'NEGOTIABLE' as const,
    shippingType: 'both' as const,
    shippingPriceCents: null,
    postalCode: null,
    categoryId: null,
    categoryFields: {},
    schemaRevision: null,
  };
  it('erlaubt die Formularübergabe ohne Kategorie, Eigenschaften und Postleitzahl', () => {
    expect(validateKleinanzeigenHandoff(content, 1)).toEqual([]);
  });
  it('weist Centbeträge vor der Erweiterungsübergabe zurück statt sie still zu runden', () => {
    expect(validateKleinanzeigenHandoff({ ...content, priceCents: 1234 }, 1)[0].field).toBe(
      'priceCents',
    );
  });
  it('verwendet dieselben vollständigen Kategoriepfade wie der lokale Picker', () => {
    expect(kleinanzeigenRelistingPaths['Mode & Beauty > Herrenbekleidung > Hemden']).toBe(
      '153/160/hemden',
    );
    expect(kleinanzeigenRelistingPaths['Immobilien > Häuser zum Kauf']).toBe('195/208');
  });
  const result = {
    externalId: '11',
    newExternalId: '99',
    outcome: 'confirmed',
    url: 'https://www.kleinanzeigen.de/s-anzeige/jacke/99-1-2',
  };
  it('bestätigt nur eine neue passende Zielkennung', () => {
    expect(parseKleinanzeigenRelistingResult(result, '11')).toEqual(result);
  });
  it.each([
    { ...result, newExternalId: '11' },
    { ...result, externalId: '12' },
    { ...result, url: 'https://evil.test/s-anzeige/jacke/99-1-2' },
    { ...result, url: 'https://www.kleinanzeigen.de/s-anzeige/jacke/98-1-2' },
    { ...result, url: result.url + '?unrelated=1' },
  ])('meldet fremde oder widersprüchliche Ergebnisse nicht als Erfolg', (value) => {
    expect(parseKleinanzeigenRelistingResult(value, '11')).toBeNull();
  });
});
