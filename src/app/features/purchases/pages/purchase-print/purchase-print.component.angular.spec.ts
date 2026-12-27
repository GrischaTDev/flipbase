import '@angular/compiler';
import { Location } from '@angular/common';
import { Injector, signal, ɵresolveComponentResources } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { readFileSync } from 'node:fs';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Purchase, PurchaseLine } from '../../../../core/models/flipbase.models';
import { PurchaseDocument } from '../../../../core/models/purchase-document.models';
import { preloadPurchasePrintPage } from '../../preload-purchase-pages';
import { PurchaseDocumentService } from '../../services/purchase-document.service';
import { PurchaseService } from '../../../../core/services/purchase.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { PurchasePrintComponent } from './purchase-print.component';
import { readTestComponentResource } from '../../../../../test-support/test-component-resources';

const purchase = {
  id: 'purchase-1',
  workspace_id: 'workspace-1',
  record_number: 'EK-0042',
  type: 'single',
  title: 'Vinted-Jacke',
  purchase_date: '2026-09-18',
  purchase_price: 10,
  cost_allocation_mode: 'even',
} as Purchase;

const purchaseLines = signal<PurchaseLine[]>([]);
const documents = signal<readonly PurchaseDocument[]>([]);
const currentWorkspace = signal<{ id: string; name: string } | null>({
  id: 'workspace-1',
  name: 'Mein Laden',
});
const getPurchaseById = vi.fn(async (): Promise<Purchase | null> => purchase);
const loadForPurchase = vi.fn(async () => undefined);
const back = vi.fn();

beforeAll(async () => {
  await ɵresolveComponentResources(readTestComponentResource);
});

function createPage(id = 'purchase-1') {
  const component = TestBed.runInInjectionContext(() => new PurchasePrintComponent());
  Object.defineProperty(component, 'id', { value: () => id });
  return component;
}

function renderPage(id = 'purchase-1'): ComponentFixture<PurchasePrintComponent> {
  const fixture = TestBed.createComponent(PurchasePrintComponent);
  Object.defineProperty(fixture.componentInstance, 'id', { value: () => id });
  fixture.detectChanges();
  return fixture;
}

function readCssBlock(styles: string, opening: string): string {
  const start = styles.indexOf(opening);
  if (start === -1) throw new Error(`CSS-Block fehlt: ${opening}`);
  const bodyStart = styles.indexOf('{', start);
  let depth = 0;

  for (let index = bodyStart; index < styles.length; index += 1) {
    if (styles[index] === '{') depth += 1;
    if (styles[index] === '}') depth -= 1;
    if (depth === 0) return styles.slice(start, index + 1);
  }

  throw new Error(`CSS-Block ist nicht abgeschlossen: ${opening}`);
}

function readCssRuleBlock(styles: string, selectorStart: string): string {
  return readCssBlock(styles, selectorStart);
}

async function settle(): Promise<void> {
  TestBed.tick();
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  getPurchaseById.mockClear().mockResolvedValue(purchase);
  loadForPurchase.mockClear();
  back.mockClear();
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: PurchaseService, useValue: { getPurchaseById, purchaseLines } },
      {
        provide: PurchaseDocumentService,
        useValue: { documents, loadForPurchase, loadError: signal<string | null>(null) },
      },
      { provide: WorkspaceService, useValue: { currentWorkspace } },
      { provide: Location, useValue: { back } },
    ],
  });
});

describe('PurchasePrintComponent', () => {
  it('lädt Einkauf und Belege und baut daraus die Druckansicht', async () => {
    const page = createPage();
    await settle();

    expect(getPurchaseById).toHaveBeenCalledWith('purchase-1', expect.any(Promise));
    expect(loadForPurchase).toHaveBeenCalledWith('purchase-1', expect.any(Function));
    expect(page.model()?.heading).toBe('EK-0042');
    expect(page.model()?.total).toBe(10);
    expect(page.error()).toBeNull();
    expect(page.isLoading()).toBe(false);
  });

  it('meldet einen nicht gefundenen Einkauf statt eine leere Seite zu zeigen', async () => {
    getPurchaseById.mockResolvedValue(null);
    const page = createPage('missing');
    await settle();

    expect(page.model()).toBeNull();
    expect(page.error()).toBe('Der Einkauf wurde nicht gefunden.');
  });

  it('druckt über den Browserdialog und geht zurück zur vorherigen Seite', () => {
    const page = createPage();
    const print = vi.fn();
    vi.stubGlobal('print', print);
    try {
      page.print();
      page.back();
    } finally {
      vi.unstubAllGlobals();
    }

    expect(print).toHaveBeenCalledTimes(1);
    expect(back).toHaveBeenCalledTimes(1);
  });
});

describe('Einkauf-drucken-Vorlagen', () => {
  const globalStyles = readFileSync('src/styles/flipbase-print.css', 'utf8');
  const detailTemplate = readFileSync(
    'src/app/features/purchases/pages/purchase-detail/purchase-detail.component.html',
    'utf8',
  );

  it('zeigt den Browserhinweis in der nicht druckbaren Bedienleiste an', async () => {
    const fixture = renderPage();
    await fixture.whenStable();
    fixture.detectChanges();
    const page = fixture.nativeElement as HTMLElement;

    const actionBar = page.querySelector<HTMLElement>('.print\\:hidden');

    expect(actionBar).not.toBeNull();
    expect(actionBar?.textContent).toContain(
      'Falls dein Browser URL und Datum ergänzt, deaktiviere im Druckdialog Kopf- und Fußzeilen.',
    );
  });

  it('begrenzt die globalen Druckregeln auf die Einkaufsdruckseite', () => {
    const printRules = [...globalStyles.matchAll(/@media print\s*\{/g)]
      .map((match) => readCssBlock(globalStyles.slice(match.index), '@media print'))
      .join('\n');
    const pageRules = readCssBlock(globalStyles, '@page purchase-receipt');
    const documents = 'app-modal-shell[data-printable], app-purchase-print';
    const pageRule = readCssRuleBlock(printRules, `:is(html, body):has(${documents})`);
    const contentRule = readCssRuleBlock(printRules, `body :has(${documents})`);
    const frameRule = readCssRuleBlock(printRules, `:is(body, body *):has(${documents})`);
    const receiptRule = readCssRuleBlock(
      printRules,
      'body:has(app-purchase-print) app-purchase-print {',
    );
    const unbreakableRule = readCssRuleBlock(
      printRules,
      'body:has(app-purchase-print) app-purchase-print article > header,',
    );

    expect(pageRule).toContain('background: white;');
    expect(contentRule).toContain('display: contents;');
    // Nur Geschwister außerhalb des Druckpfades ausblenden, nie das Dokument selbst.
    const normalizedFrame = frameRule
      .replace(/\s+/g, ' ')
      .replace(/\( /g, '(')
      .replace(/ \)/g, ')');
    expect(normalizedFrame).toContain(`> :not(${documents}, :has(${documents}))`);
    expect(frameRule).toContain('display: none;');
    expect(receiptRule).toContain('page: purchase-receipt;');
    expect(unbreakableRule).toContain('break-inside: avoid;');
    expect(pageRules).toContain('size: A4;');
    expect(pageRules).toContain('margin: 12mm;');
  });

  it('verlinkt die Druckseite ohne den entfernten Prüfbeleg', () => {
    const printLink = detailTemplate.indexOf('data-purchase-print-link');
    const auditLink = detailTemplate.indexOf('data-purchase-audit-print-link');

    expect(printLink).toBeGreaterThan(-1);
    expect(auditLink).toBe(-1);
    expect(detailTemplate).toContain(`[link]="'/purchases/' + p.id + '/print'"`);
    expect(detailTemplate).toContain('Einkauf drucken');
  });

  it('zeigt einen vorbereiteten Einkauf mit Belegen ohne Ladezustand', async () => {
    const showPurchaseDetail = vi.fn(() => purchase);
    const showForPurchase = vi.fn();
    Object.assign(TestBed.inject(PurchaseService), {
      readPurchaseDetail: async () => ({ purchase }),
      showPurchaseDetail,
    });
    Object.assign(TestBed.inject(PurchaseDocumentService), {
      readForPurchase: async () => [],
      showForPurchase,
    });
    await preloadPurchasePrintPage(TestBed.inject(Injector), {
      params: { id: purchase.id },
      withImages: true,
      isCurrent: () => true,
    });

    const page = createPage();
    TestBed.tick();

    expect(page.model()?.heading).toBe('EK-0042');
    expect(page.isLoading()).toBe(false);
    expect(showForPurchase).toHaveBeenCalledWith(purchase.id, []);
    expect(getPurchaseById).not.toHaveBeenCalled();
  });

  it('liest nach einer gescheiterten Vorbereitung selbst', async () => {
    Object.assign(TestBed.inject(PurchaseService), {
      readPurchaseDetail: async () => Promise.reject(new Error('Offline')),
    });
    Object.assign(TestBed.inject(PurchaseDocumentService), {
      readForPurchase: async () => Promise.reject(new Error('Offline')),
    });
    await preloadPurchasePrintPage(TestBed.inject(Injector), {
      params: { id: purchase.id },
      withImages: true,
      isCurrent: () => true,
    });

    const page = createPage();
    await settle();

    expect(getPurchaseById).toHaveBeenCalledOnce();
    expect(page.model()?.heading).toBe('EK-0042');
  });
});
