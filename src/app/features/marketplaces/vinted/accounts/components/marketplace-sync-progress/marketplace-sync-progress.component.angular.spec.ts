import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import axe from 'axe-core';
import { provideRouter } from '@angular/router';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { ModalDialogDirective } from '../../../../../../shared/directives/modal-dialog.directive';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { MarketplaceSyncProgressComponent } from './marketplace-sync-progress.component';

describe('MarketplaceSyncProgressComponent', () => {
  let fixture: ComponentFixture<MarketplaceSyncProgressComponent>;
  let component: MarketplaceSyncProgressComponent;
  let resetBindings: (() => void) | undefined;

  beforeAll(async () => {
    resetBindings = await prepareMarketplaceRendering([
      { type: ModalDialogDirective, path: 'src/app/shared/directives/modal-dialog.directive.ts' },
      {
        type: ModalShellComponent,
        path: 'src/app/shared/components/modal-shell/modal-shell.component.ts',
      },
      { type: ButtonComponent, path: 'src/app/shared/components/button/button.component.ts' },
      {
        type: NoticeBannerComponent,
        path: 'src/app/shared/components/notice-banner/notice-banner.component.ts',
      },
      {
        type: MarketplaceSyncProgressComponent,
        path: 'src/app/features/marketplaces/vinted/accounts/components/marketplace-sync-progress/marketplace-sync-progress.component.ts',
      },
    ]);
  });

  afterAll(() => resetBindings?.());

  beforeEach(async () => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [MarketplaceSyncProgressComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(MarketplaceSyncProgressComponent);
    component = fixture.componentInstance;
  });

  it.each([{ status: 'failed', failure: 'rate_limited' }, { status: 'failed' }])(
    'zeigt gescheiterte Bewertungen als Teilwarnung statt vollständig grünen Erfolg: %j',
    (feedback) => {
      fixture.componentRef.setInput('progress', {
        id: 'op-partial',
        state: 'succeeded',
        stage: 'cleanup',
        errorCode: null,
        sourceResults: {
          profile: { status: 'complete' },
          publications: { status: 'complete' },
          conversations: { status: 'complete' },
          messages: { status: 'complete' },
          sales: { status: 'complete' },
          feedback,
        },
      });
      fixture.detectChanges();

      const element = fixture.nativeElement as HTMLElement;
      expect(element.textContent).toContain('Die erfolgreichen Bereiche wurden gespeichert.');
      expect(element.textContent).toContain('Bewertungen');
      expect(element.textContent).toContain('nicht vollständig aktualisiert');
      expect(element.textContent).toContain('bisherige Daten bleiben erhalten');
      expect(component.completed(1)).toBe(true);
      expect(component.completed(4)).toBe(false);
    },
  );

  it('warnt bei teilweise gelesenen Daten nur mit tatsächlichem Abruffehler', () => {
    fixture.componentRef.setInput('progress', {
      id: 'op-partial-messages',
      state: 'succeeded',
      stage: 'cleanup',
      errorCode: null,
      sourceResults: {
        profile: { status: 'complete' },
        publications: { status: 'partial', failure: 'timeout' },
        conversations: { status: 'complete' },
        messages: { status: 'partial' },
        sales: { status: 'complete' },
        feedback: { status: 'complete' },
      },
    });
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const warning = element.querySelector('app-notice-banner');
    expect(warning?.textContent).toContain('Inserate');
    expect(warning?.textContent).not.toContain('Nachrichten');
    expect(component.completed(2)).toBe(false);
    expect(component.completed(3)).toBe(true);
    expect(component.completed(4)).toBe(true);
    const rows = element.querySelectorAll('ol > li');
    expect(rows[2].textContent).toContain('Nicht vollständig');
    expect(rows[3].textContent).toContain('Abgeschlossen');
    expect(rows[4].textContent).toContain('Abgeschlossen');
  });

  it('zeigt fehlerfrei geprüfte Teilbereiche als abgeschlossen ohne Abruffehler zu behaupten', () => {
    fixture.componentRef.setInput('progress', {
      id: 'op-unread',
      state: 'succeeded',
      stage: 'cleanup',
      errorCode: null,
      sourceResults: {
        profile: { status: 'complete' },
        publications: { status: 'complete' },
        conversations: { status: 'complete' },
        messages: { status: 'partial' },
        sales: { status: 'complete' },
        feedback: { status: 'complete' },
      },
    });
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('app-notice-banner')).toBeNull();
    expect(element.textContent).not.toContain('nicht vollständig aktualisiert');
    expect(component.completed(3)).toBe(true);
    expect(component.completed(4)).toBe(true);
    expect(element.querySelectorAll('ol > li')[3].textContent).toContain('Abgeschlossen');
  });

  it('behält bestätigte Schritte bei einem späteren Abbruch und kennzeichnet ausstehende Schritte', () => {
    fixture.componentRef.setInput('progress', {
      id: 'op-interrupted',
      state: 'failed',
      stage: 'sales',
      errorCode: 'sales',
    });
    fixture.detectChanges();
    const rows = (fixture.nativeElement as HTMLElement).querySelectorAll('ol > li');
    expect(rows[1].textContent).toContain('Abgeschlossen');
    expect(rows[4].textContent).toContain('Fehlgeschlagen');
    expect(rows[5].textContent).toContain('Nicht ausgeführt');
  });

  it('ordnet einen Lesefehler auch nach geschlossener Sitzung den Nachrichten zu', () => {
    fixture.componentRef.setInput('progress', {
      id: 'op-messages',
      state: 'failed',
      stage: 'cleanup',
      errorCode: 'messages',
    });
    fixture.detectChanges();
    const rows = (fixture.nativeElement as HTMLElement).querySelectorAll('ol > li');
    expect(rows[3].textContent).toContain('Fehlgeschlagen');
    expect(rows[5].textContent).toContain('Nicht ausgeführt');
    expect(rows[6].textContent).toContain('Abgeschlossen');
    expect(component.diagnosticInfo().stageLabel).toBe('Nachrichten laden');
  });

  it('bestätigt bei einem erfolgreichen Import keine noch offene Browserbereinigung', () => {
    fixture.componentRef.setInput('progress', {
      id: 'op-cleanup',
      state: 'succeeded',
      stage: 'cleanup',
      errorCode: 'cleanup',
    });
    fixture.detectChanges();
    const rows = (fixture.nativeElement as HTMLElement).querySelectorAll('ol > li');
    expect(rows[5].textContent).toContain('Abgeschlossen');
    expect(rows[6].textContent).toContain('Noch offen');
  });

  it('zeigt nach laufenden Schritten fehlerfreie Nachrichten und Verkäufe als abgeschlossen', () => {
    const progress = {
      id: 'op-transition',
      state: 'running',
      stage: 'conversations',
      errorCode: null,
    };
    fixture.componentRef.setInput('progress', progress);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelectorAll('ol > li')[3].textContent).toContain('Läuft');
    expect(element.querySelectorAll('ol > li')[4].textContent).toContain('Ausstehend');

    fixture.componentRef.setInput('progress', {
      ...progress,
      state: 'succeeded',
      stage: 'cleanup',
      sourceResults: {
        profile: { status: 'complete' },
        publications: { status: 'complete' },
        conversations: { status: 'complete' },
        messages: { status: 'partial' },
        sales: { status: 'partial' },
        feedback: { status: 'complete' },
      },
    });
    fixture.detectChanges();
    const rows = element.querySelectorAll('ol > li');
    expect(rows[3].textContent).toContain('Abgeschlossen');
    expect(rows[4].textContent).toContain('Abgeschlossen');
    expect(element.querySelector('[aria-label="Läuft"]')).toBeNull();
    expect(element.querySelector('app-notice-banner')).toBeNull();
  });

  it('zeigt keine Diagnose-Details im regulären fehlerfreien Zustand', () => {
    fixture.componentRef.setInput('progress', {
      id: 'op-1',
      state: 'running',
      stage: 'profile',
      errorCode: null,
    });
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Profil abrufen');
    expect(element.querySelector('button[aria-controls="sync-diagnostics-panel"]')).toBeNull();
  });

  it('zeigt den Diagnose-Umschalter bei aufgetretenem Fehler an und lässt sich öffnen', () => {
    fixture.componentRef.setInput('progress', {
      id: 'op-fail-1',
      state: 'failed',
      stage: 'profile',
      errorCode: 'identity',
    });
    fixture.componentRef.setInput('error', 'Vinted bestätigt Deine Anmeldung nicht mehr.');
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const toggleButton = element.querySelector<HTMLButtonElement>(
      'button[aria-controls="sync-diagnostics-panel"]',
    );
    expect(toggleButton).toBeTruthy();
    expect(toggleButton?.textContent).toContain('Diagnose-Details anzeigen');

    // Panel ist anfangs geschlossen
    expect(element.querySelector('#sync-diagnostics-panel')).toBeNull();

    // Klick zum Öffnen
    toggleButton?.click();
    fixture.detectChanges();

    const panel = element.querySelector('#sync-diagnostics-panel');
    expect(panel).toBeTruthy();
    expect(panel?.textContent).toContain('Abgebrochen bei:');
    expect(panel?.textContent).toContain('Profil abrufen');
    expect(panel?.textContent).toContain('identity');
    expect(panel?.textContent).toContain('Sitzung nicht mehr aktiv (HTTP 401)');
    expect(panel?.textContent).toContain('op-fail-1');
    expect(panel?.textContent).toContain('docker logs --tail 100 flipbase-marketplace-worker');
  });

  it('zeigt bei Fehlern außerhalb von identity einen Prüfungs-Button an', () => {
    fixture.componentRef.setInput('progress', {
      id: 'op-fail-2',
      state: 'failed',
      stage: 'publications',
      errorCode: 'publications',
    });
    fixture.componentRef.setInput('error', 'Inserate konnten nicht geladen werden.');
    fixture.componentRef.setInput('reconnectLink', '/marketplaces/vinted/connect/conn-1');
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const actionButton = element.querySelector<HTMLAnchorElement>('a');
    expect(actionButton).toBeTruthy();
    expect(actionButton?.textContent).toContain('Vinted-Zugriff prüfen');
    expect(actionButton?.getAttribute('href')).toBe('/marketplaces/vinted/connect/conn-1?reauth=1');
  });

  it('kopiert den Server-Logbefehl über den Button in die Zwischenablage', async () => {
    const writeTextSpy = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: { writeText: writeTextSpy },
    });

    fixture.componentRef.setInput('progress', {
      id: 'op-fail-3',
      state: 'failed',
      stage: 'browser',
      errorCode: 'browser',
    });
    fixture.componentRef.setInput('error', 'Browser konnte nicht gestartet werden.');
    fixture.detectChanges();

    component.toggleDiagnostics();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const copyButton = element.querySelector<HTMLButtonElement>('#sync-diagnostics-panel button');
    expect(copyButton).toBeTruthy();
    expect(copyButton?.textContent).toContain('Kopieren');

    await component.copyCommand();
    fixture.detectChanges();

    expect(writeTextSpy).toHaveBeenCalledWith('docker logs --tail 100 flipbase-marketplace-worker');
    expect(component.copiedCommand()).toBe(true);
  });

  it.each(['running', 'succeeded', 'failed'] as const)(
    'erfüllt die AXE-Prüfung für die Fortschrittsicons im Zustand %s',
    async (state) => {
      fixture.componentRef.setInput('progress', {
        id: 'op-icons',
        state,
        stage: 'profile',
        errorCode: state === 'failed' ? 'identity' : null,
      });
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('[role="img"]')).not.toBeNull();
      const results = await axe.run(fixture.nativeElement, {
        rules: { region: { enabled: false } },
      });
      expect(results.violations).toEqual([]);
    },
  );

  it('erfüllt Barrierefreiheitsanforderungen (axe)', async () => {
    fixture.componentRef.setInput('progress', {
      id: 'op-axe',
      state: 'failed',
      stage: 'profile',
      errorCode: 'identity',
    });
    fixture.componentRef.setInput('error', 'Vinted bestätigt Deine Anmeldung nicht mehr.');
    fixture.detectChanges();

    component.toggleDiagnostics();
    fixture.detectChanges();

    const results = await axe.run(fixture.nativeElement, {
      rules: {
        // Modal-Shell Renderings im Test ohne Document-Body ausklammern
        region: { enabled: false },
      },
    });
    expect(results.violations).toEqual([]);
  });
});
