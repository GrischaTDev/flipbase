import '@angular/compiler';
import { describe, it, expect, beforeEach } from 'vitest';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { TaxEngineService } from './tax-engine.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { SalesService } from '../../../core/services/sales.service';
import { InventoryService } from '../../../core/services/inventory.service';
import { TaxCalculationResult } from '../../../core/models/flipbase.models';

interface DatevShippingBasis {
  shipping_revenue: number;
  shipping_cost: number;
}

/**
 * Prüft den DATEV-Buchungsstapel und die Steuerberechnung.
 *
 * Diese Zahlen gehen an die Steuerkanzlei und ans Finanzamt. Die Befunde
 * 4.3 bis 4.7 aus dem Projekt-Audit werden hier festgehalten, damit sie
 * nicht zurückkehren.
 */
describe('DATEV-Buchungsstapel & Steuerberechnung', () => {
  let engine: TaxEngineService;

  beforeEach(() => {
    // Der TaxEngineService zieht Workspace, Verkäufe und Inventar heran. Für
    // die geprüften Funktionen werden diese Daten nicht gebraucht, deshalb
    // genügen schlanke Attrappen.
    const injector = Injector.create({
      providers: [
        { provide: WorkspaceService, useValue: { currentWorkspace: signal(null) } },
        { provide: SalesService, useValue: { sales: signal([]) } },
        { provide: InventoryService, useValue: { items: signal([]) } },
      ],
    });
    engine = runInInjectionContext(injector, () => new TaxEngineService());
  });

  const result = (
    overrides: Partial<TaxCalculationResult & DatevShippingBasis> = {},
  ): TaxCalculationResult & DatevShippingBasis => ({
    calculation_status: 'complete',
    tax_purchase_cost: 230,
    tax_margin: 120,
    sale_id: 'a1b2c3d4-e5f6-0000-0000-000000000001',
    item_title: 'Sony PlayStation 5',
    sale_date: '2026-08-17',
    tax_mode: 'diff_25a',
    gross_revenue: 350,
    total_purchase_cost: 230,
    gross_margin: 120,
    tax_base: 100.84,
    vat_amount: 19.16,
    input_tax_deductible: 0,
    net_tax_liability: 19.16,
    net_profit_after_tax: 90.84,
    invoice_clause: '',
    shipping_revenue: 0,
    shipping_cost: 0,
    ...overrides,
  });

  /** Zerlegt den erzeugten Stapel in Kopfzeile, Spaltenüberschriften und Buchungen. */
  const splitLine = (csv: string) => {
    const lines = csv.split('\r\n');
    return {
      header: lines[0].split(';'),
      columns: lines[1].split(';'),
      bookings: lines.slice(2),
    };
  };

  describe('Belegdatum (Audit 4.3)', () => {
    it('schreibt das Datum als TTMM, nicht als MMTT', () => {
      // 2026-08-17 muss als "1708" erscheinen (17. August).
      // Zuvor stand dort "0817" - das liest DATEV als Tag 08, Monat 17.
      const { bookings } = splitLine(
        engine.generateDatevCsv([result({ sale_date: '2026-08-17' })]),
      );
      const fields = bookings[0].split(';');
      const belegdatum = fields[engine.datevColumns.indexOf('Belegdatum')];

      expect(belegdatum).toBe('1708');
    });

    it('füllt einstellige Tage und Monate auf zwei Stellen auf', () => {
      const { bookings } = splitLine(
        engine.generateDatevCsv([result({ sale_date: '2026-03-05' })]),
      );
      const fields = bookings[0].split(';');

      expect(fields[engine.datevColumns.indexOf('Belegdatum')]).toBe('0503');
    });
  });

  describe('Buchungsrichtung (Audit 4.4)', () => {
    it('bucht Bank an Erlöse, nicht umgekehrt', () => {
      // Ein Verkauf ist: Bank (1200) an Erlöse (8200).
      // Zuvor stand das Erlöskonto im Feld "Konto" mit Kennzeichen S -
      // damit landete der Umsatz auf der falschen Seite.
      const { bookings } = splitLine(engine.generateDatevCsv([result()]));
      const fields = bookings[0].split(';');

      expect(fields[engine.datevColumns.indexOf('Konto')]).toBe('1200');
      expect(fields[engine.datevColumns.indexOf('Gegenkonto (ohne BU-Schlüssel)')]).toBe('8200');
      expect(fields[engine.datevColumns.indexOf('Soll/Haben-Kennzeichen')]).toBe('"S"');
    });

    it('nutzt je Steuermodus das richtige Erlöskonto', () => {
      const cases: readonly [TaxCalculationResult['tax_mode'], string][] = [
        ['diff_25a', '8200'],
        ['kleinunternehmer_19', '8195'],
        ['regular_19', '8400'],
      ];

      for (const [modus, account] of cases) {
        const { bookings } = splitLine(engine.generateDatevCsv([result({ tax_mode: modus })]));
        const fields = bookings[0].split(';');
        expect(fields[engine.datevColumns.indexOf('Gegenkonto (ohne BU-Schlüssel)')]).toBe(account);
      }
    });
  });

  describe('EXTF-Kopfzeile (Audit 4.5)', () => {
    it('hat die von DATEV geforderten 31 Felder', () => {
      // Zuvor waren es 10 - DATEV kann die Datei damit nicht einlesen.
      const { header } = splitLine(engine.generateDatevCsv([result()]));

      expect(header.length).toBe(31);
    });

    it('beginnt mit Kennung, Version und Formatkategorie', () => {
      const { header } = splitLine(engine.generateDatevCsv([result()]));

      expect(header[0]).toBe('"EXTF"');
      expect(header[1]).toBe('700');
      expect(header[2]).toBe('21'); // Buchungsstapel
      expect(header[3]).toBe('"Buchungsstapel"');
      expect(header[4]).toBe('13'); // Formatversion
    });

    it('enthält Wirtschaftsjahresbeginn und Zeitraum im DATEV-Datumsformat', () => {
      const { header } = splitLine(engine.generateDatevCsv([result({ sale_date: '2026-08-17' })]));

      expect(header[12]).toBe('20260101'); // Wirtschaftsjahresbeginn
      expect(header[13]).toBe('4'); // Sachkontenlaenge
      expect(header[14]).toBe('20260817'); // Datum von
      expect(header[15]).toBe('20260817'); // Datum bis
    });

    it('übernimmt Kanzleidaten und schreibt die EXTF-Felder der Version 13', () => {
      const { header } = splitLine(
        engine.generateDatevCsv([result()], {
          advisorNumber: '20941',
          clientNumber: '10854',
          skrStandard: 'SKR04',
          description: 'Juni 2026',
        }),
      );
      expect(header[5]).toMatch(/^\d{17}$/);
      expect(header.slice(10, 12)).toEqual(['20941', '10854']);
      expect(header[16]).toBe('"Juni 2026"');
      expect(header.slice(19, 22)).toEqual(['0', '1', '"EUR"']);
      expect(header[26]).toBe('"04"');
    });
    it('ersetzt ungültige Daten nicht durch den Jahresanfang', () => {
      expect(() => engine.generateDatevCsv([result({ sale_date: '2026-02-30' })])).toThrow(
        'Verkaufsdatum',
      );
    });

    it('kommt ohne Buchungen zurecht', () => {
      const csv = engine.generateDatevCsv([]);
      const { header, bookings } = splitLine(csv);

      expect(header.length).toBe(31);
      expect(bookings.filter((z) => z.trim().length > 0).length).toBe(0);
    });
  });

  it('schreibt im Abschluss das gesamte Schema und erhält Belegreferenz und Umlaute', () => {
    const row = {
      date: '2026-03-15',
      id: 'gs-25',
      amount: 125,
      debit: '5100',
      credit: '1900',
      text: 'Rückgabe; März',
    };
    const options = {
      advisorNumber: '12345',
      clientNumber: '12',
      skrStandard: 'SKR04' as const,
    };
    const [head, names, posting] = engine.closeCsv([row], options).split('\r\n');
    expect(head.split(';')[26]).toBe('"04"');
    expect(names.split(';')).toHaveLength(125);
    expect(names.split(';')[113]).toBe('Festschreibung');
    expect(posting.split(';')).toHaveLength(125);
    expect(posting.split(';').slice(9, 14)).toEqual([
      '1503',
      '"gs-25"',
      '',
      '',
      '"Rückgabe  März"',
    ]);
    expect(() => engine.closeCsv([{ ...row, credit: row.debit }], options)).toThrow('Konto');
  });
  describe('Spaltenüberschriften', () => {
    it('führt die Pflichtspalten in der von DATEV erwarteten Reihenfolge', () => {
      const { columns } = splitLine(engine.generateDatevCsv([result()]));

      expect(columns[0]).toBe('Umsatz (ohne Soll/Haben-Kz)');
      expect(columns[1]).toBe('Soll/Haben-Kennzeichen');
      expect(columns[2]).toBe('WKZ Umsatz');
      expect(columns[6]).toBe('Konto');
      expect(columns[7]).toBe('Gegenkonto (ohne BU-Schlüssel)');
    });
  });

  describe('Beträge', () => {
    it('schreibt Beträge mit Komma als Dezimaltrenner und ohne Vorzeichen', () => {
      const { bookings } = splitLine(engine.generateDatevCsv([result({ gross_revenue: 1234.5 })]));
      const fields = bookings[0].split(';');

      expect(fields[0]).toBe('1234,50');
    });

    it('stoppt widersprüchliche Versandbeträge vor der Sollbuchung', () => {
      expect(() =>
        engine.generateDatevCsv([result({ gross_revenue: 5, shipping_revenue: 10 })]),
      ).toThrow('Versandbeträge');
    });
    it('bucht den Brutto-Verkaufserlös einschließlich Käufer-Versand', () => {
      const { bookings } = splitLine(engine.generateDatevCsv([result({ gross_revenue: 42.98 })]));

      expect(bookings[0].split(';')[0]).toBe('42,98');
    });

    it.each([
      {
        skrStandard: 'SKR03' as const,
        bankAccount: '1200',
        shippingAccount: '4730',
        revenueAccount: '8200',
      },
      {
        skrStandard: 'SKR04' as const,
        bankAccount: '1800',
        shippingAccount: '6740',
        revenueAccount: '4200',
      },
    ])(
      'trennt Warenumsatz, Käufer-Versand und Ausgangsfracht für $skrStandard',
      ({ skrStandard, bankAccount, shippingAccount, revenueAccount }) => {
        const { bookings } = splitLine(
          engine.generateDatevCsv(
            [result({ gross_revenue: 42.98, shipping_revenue: 2.99, shipping_cost: 5.19 })],
            { skrStandard },
          ),
        );
        const account = engine.datevColumns.indexOf('Konto');
        const contraAccount = engine.datevColumns.indexOf('Gegenkonto (ohne BU-Schlüssel)');
        const debitCreditFlag = engine.datevColumns.indexOf('Soll/Haben-Kennzeichen');
        const date = engine.datevColumns.indexOf('Belegdatum');
        const documentField = engine.datevColumns.indexOf('Belegfeld 1');
        const text = engine.datevColumns.indexOf('Buchungstext');
        const rows = bookings.map((booking) => booking.split(';'));

        expect(rows).toHaveLength(3);
        expect(rows.map((row) => row[0])).toEqual(['39,99', '2,99', '5,19']);
        expect(rows.map((row) => row[account])).toEqual([
          bankAccount,
          bankAccount,
          shippingAccount,
        ]);
        expect(rows.map((row) => row[contraAccount])).toEqual([
          revenueAccount,
          revenueAccount,
          bankAccount,
        ]);
        expect(rows.map((row) => row[debitCreditFlag])).toEqual(['"S"', '"S"', '"S"']);
        expect(rows.map((row) => row[date])).toEqual(['1708', '1708', '1708']);
        expect(new Set(rows.map((row) => row[documentField]))).toEqual(
          new Set(['"a1b2c3d4-e5f6-0000-0000-000000000001"']),
        );
        expect(rows.map((row) => row[text])).toEqual([
          '"Verkauf Sony PlayStation 5"',
          '"Käufer-Versand Sony PlayStation 5"',
          '"Ausgangsfracht Sony PlayStation 5"',
        ]);
      },
    );
  });

  describe('Reingewinn nach Steuern (Audit 4.6)', () => {
    it('zieht ohne Steuerbeleg keine geschätzte Vorsteuer ab', () => {
      // Marge 120 €, Betriebskosten 10 €, USt 19,16 €; ohne belegte Vorsteuer bleibt 90,84 €.
      const res = engine.calculateSaleTax(
        {
          id: 's-1',
          workspace_id: 'ws',
          inventory_item_id: 'i-1',
          platform: 'ebay',
          sale_price: 350,
          sale_date: '2026-08-17',
          platform_fee: 10,
          shipping_cost: 0,
          packaging_cost: 0,
          other_costs: 0,
        },
        {
          id: 'i-1',
          workspace_id: 'ws',
          title: 'Sony PlayStation 5',
          condition: 'used',
          status: 'sold',
          allocated_purchase_cost: 230,
          tax_purchase_cost: 230,
        },
        'diff_25a',
      );

      expect(res.input_tax_deductible).toBe(0);
      expect(res.net_profit_after_tax).toBe(90.84);
      expect(res.net_profit_after_tax).toBeCloseTo(
        res.gross_margin - 10 - res.net_tax_liability,
        2,
      );
    });
  });

  describe('Schutz vor Formeln in CSV-Dateien (Audit 4.7)', () => {
    it('entschärft einen Artikeltitel, der als Formel gelesen würde', () => {
      const csv = engine.generateEurCsv([
        result({ item_title: '=HYPERLINK("http://boese.example")' }),
      ]);

      expect(csv).not.toMatch(/;"?=HYPERLINK/);
      expect(csv).toContain("'=HYPERLINK");
    });

    it('entschärft auch +, - und @ am Zeilenanfang', () => {
      for (const character of ['+', '-', '@']) {
        const csv = engine.generateEurCsv([result({ item_title: `${character}1+1` })]);
        expect(csv).toContain(`'${character}1+1`);
      }
    });

    it('lässt harmlose Titel unverändert', () => {
      const csv = engine.generateEurCsv([result({ item_title: 'Sony PlayStation 5' })]);

      expect(csv).toContain('Sony PlayStation 5');
      expect(csv).not.toContain("'Sony");
    });

    it('schützt auch den DATEV-Buchungstext', () => {
      const { bookings } = splitLine(
        engine.generateDatevCsv([result({ item_title: '=SUM(A1:A9)' })]),
      );

      expect(bookings[0]).not.toMatch(/;"?=SUM/);
    });
  });
});
