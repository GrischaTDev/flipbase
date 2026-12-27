import { describe, it, expect, beforeEach } from 'vitest';
import { prepareBrowserStorage } from '../utils/browser-storage-initialization';
import { migrateOldBrowserStorage } from './storage-migration';

/**
 * Der Umzug laeuft genau einmal und im Hintergrund - wenn er etwas verliert,
 * merkt es niemand, bis die Daten gebraucht werden. Betroffen waeren unter
 * anderem die offline erfassten Flohmarkt-Eintraege, die es nur im Browser
 * gibt und sonst nirgends.
 */
describe('Umzug des Browser-Speichers auf das neue Praefix', () => {
  let content: Record<string, string>;
  let storage: Storage;

  beforeEach(() => {
    content = {};
    storage = {
      getItem: (k: string) => content[k] ?? null,
      setItem: (k: string, v: string) => {
        content[k] = v;
      },
      removeItem: (k: string) => {
        delete content[k];
      },
      key: (i: number) => Object.keys(content)[i] ?? null,
      clear: () => {
        content = {};
      },
      get length() {
        return Object.keys(content).length;
      },
    } as Storage;
  });

  it('uebernimmt alte Werte unter dem neuen Namen', () => {
    content['reflip_theme'] = 'dark';
    content['reflip_offline_purchase_entries'] = '[{"id":"1"}]';

    const count = migrateOldBrowserStorage(storage);

    expect(count).toBe(2);
    expect(content['flipbase_theme']).toBe('dark');
    expect(content['flipbase_offline_purchase_entries']).toBe('[{"id":"1"}]');
  });

  it('raeumt die alten Schluessel weg', () => {
    content['reflip_theme'] = 'dark';

    migrateOldBrowserStorage(storage);

    expect(content['reflip_theme']).toBeUndefined();
  });

  it('laesst fremde Schluessel unberuehrt', () => {
    content['irgendwas_anderes'] = 'bleibt';

    migrateOldBrowserStorage(storage);

    expect(content['irgendwas_anderes']).toBe('bleibt');
  });

  it('ueberschreibt einen bereits vorhandenen neuen Wert nicht', () => {
    // Der neue Wert ist der juengere - er darf nicht von einem Ueberbleibsel
    // aus der Zeit davor verdraengt werden.
    content['reflip_theme'] = 'dark';
    content['flipbase_theme'] = 'light';

    migrateOldBrowserStorage(storage);

    expect(content['flipbase_theme']).toBe('light');
    expect(content['reflip_theme']).toBeUndefined();
  });

  it('laeuft nur ein einziges Mal', () => {
    content['reflip_theme'] = 'dark';
    migrateOldBrowserStorage(storage);

    // Ein Ueberbleibsel, das spaeter auftaucht, wird nicht mehr angefasst -
    // sonst koennte ein zweiter Durchlauf neuere Daten verdraengen.
    content['reflip_theme'] = 'veraltet';
    const secondRun = migrateOldBrowserStorage(storage);

    expect(secondRun).toBe(0);
    expect(content['flipbase_theme']).toBe('dark');
  });

  it('erfasst alle Eintraege, auch wenn sich der Bestand dabei verkuerzt', () => {
    // Beim Umziehen faellt je ein alter Schluessel weg. Wer ueber den sich
    // veraendernden Bestand laeuft, ueberspringt jeden zweiten Eintrag.
    for (let i = 0; i < 10; i++) content['reflip_wert_' + i] = String(i);

    const count = migrateOldBrowserStorage(storage);

    expect(count).toBe(10);
    expect(Object.keys(content).filter((k) => k.startsWith('reflip_'))).toEqual([]);
  });

  it('entfernt globale Geschäftsdaten direkt nach der Präfix-Migration', () => {
    content['reflip_saved_returns'] = '[{"id":"return-a"}]';
    content['reflip_price_radar_items'] = '[{"id":"track-a"}]';
    content['reflip_generated_invoices'] = '[{"id":"invoice-a"}]';
    content['reflip_sent_emails'] = '[{"id":"email-a"}]';
    content['flipbase_shipping_orders'] = '[{"id":"shipping-a"}]';
    content['flipbase_carrier_config'] = '{"dhlEkp":"foreign-account"}';
    content['reflip_theme'] = 'dark';

    prepareBrowserStorage(storage);

    expect(content['reflip_saved_returns']).toBeUndefined();
    expect(content['reflip_price_radar_items']).toBeUndefined();
    expect(content['flipbase_saved_returns']).toBeUndefined();
    expect(content['flipbase_price_radar_items']).toBeUndefined();
    expect(content['flipbase_shipping_orders']).toBeUndefined();
    expect(content['flipbase_carrier_config']).toBeUndefined();
    for (const key of ['generated_invoices', 'sent_emails']) {
      expect(content['reflip_' + key]).toBeUndefined();
      expect(content['flipbase_' + key]).toBeUndefined();
    }
    expect(content['flipbase_theme']).toBe('dark');
  });
});
