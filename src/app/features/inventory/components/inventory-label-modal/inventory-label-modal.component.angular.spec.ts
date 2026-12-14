import { registerLocaleData } from '@angular/common';
import localeDe from '@angular/common/locales/de';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../e2e/support/marketplace-rendering';
import type { InventoryItem } from '../../../../core/models/flipbase.models';
import { BarcodeComponent } from '../barcode/barcode.component';
import { InventoryLabelModalComponent } from './inventory-label-modal.component';

let restore: () => void;
beforeAll(async () => {
  registerLocaleData(localeDe);
  restore = await prepareMarketplaceRendering([
    {
      type: InventoryLabelModalComponent,
      path: 'src/app/features/inventory/components/inventory-label-modal/inventory-label-modal.component.ts',
    },
  ]);
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
});
afterAll(() => restore?.());

const item: InventoryItem = {
  id: 'a1b2c3d4-1234-4321-8765-123456789abc',
  workspace_id: 'test',
  title: 'Jacke',
  condition: 'used',
  status: 'ready',
  allocated_purchase_cost: 5,
  expected_value: 27,
  created_at: '2026-10-12',
};

function renderLabels() {
  TestBed.configureTestingModule({ imports: [InventoryLabelModalComponent] });
  const fixture = TestBed.createComponent(InventoryLabelModalComponent);
  fixture.componentRef.setInput('items', [
    { ...item, id: 'other', sku: 'JK-123', condition: 'heavily_used' },
    item,
  ]);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const preview = host.querySelector(
    'app-modal-shell[data-printable] .printable-labels-container',
  )!;
  const codes = (format: 'qr' | 'code128') =>
    fixture.debugElement
      .queryAll(By.directive(BarcodeComponent))
      .map((element) => element.injector.get(BarcodeComponent))
      .filter((code) => code.format() === format)
      .map((code) => code.value());
  function click(selector: string) {
    host.querySelector<HTMLButtonElement>(selector)!.click();
    fixture.detectChanges();
  }
  const formats = host.querySelectorAll<HTMLButtonElement>('app-segmented-choice button');
  function select(index: number) {
    formats[index].click();
    fixture.detectChanges();
    expect(formats[index].getAttribute('aria-pressed')).toBe('true');
  }
  return { codes, select, click, preview, fixture, host };
}

describe('Etiketten drucken', () => {
  it('übergibt je Artikel dieselbe SKU oder Ersatznummer an alle sichtbaren Codes', () => {
    const { codes, select, preview, host } = renderLabels();
    const hasOption = (label: string) => !!host.querySelector(`[aria-label="${label}"]`);
    expect(hasOption('Datum')).toBe(false);
    expect(hasOption('QR-Code')).toBe(true);
    const expected = ['JK-123', 'FB-A1B2C3D4'];
    expect(codes('code128')).toEqual(expected);
    expect(codes('qr')).toEqual(expected);
    expect(preview.textContent).toContain('Stark gebraucht');
    expect(preview.textContent).toContain('Gebraucht');
    select(0);
    expect(hasOption('Datum')).toBe(true);
    expect(hasOption('QR-Code')).toBe(false);
    expect(codes('code128')).toEqual(expected);
    expect(codes('qr')).toEqual([]);
    select(2);
    expect(hasOption('Datum')).toBe(false);
    expect(hasOption('QR-Code')).toBe(true);
    expect(codes('code128')).toEqual(expected);
    expect(codes('qr')).toEqual(expected);
  });

  it('übernimmt die Druckoptionen beim Formatwechsel und druckt nur eine Auswahl', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const { click, select, codes, preview, fixture, host } = renderLabels();
    click('[aria-label="QR-Code"]');
    expect(codes('qr')).toEqual([]);
    expect(preview.textContent).toContain('27,00');
    click('[aria-label="Zielpreis (€)"]');
    expect(preview.textContent).not.toContain('27,00');
    select(2);
    expect(codes('qr')).toEqual([]);
    expect(codes('code128')).toHaveLength(2);
    click('[aria-label="Barcode / SKU"]');
    expect(codes('code128')).toEqual([]);
    select(0);
    expect(preview.textContent).toContain('12.10.26');
    click('[aria-label="Datum"]');
    expect(preview.textContent).not.toContain('12.10.26');
    select(1);
    expect(codes('qr')).toEqual([]);
    select(0);
    expect(preview.textContent).not.toContain('12.10.26');
    click('footer button');
    expect(print).toHaveBeenCalledOnce();
    fixture.componentRef.setInput('items', []);
    fixture.detectChanges();
    expect(host.querySelector<HTMLButtonElement>('footer button')?.disabled).toBe(true);
  });
});
