import '@angular/compiler';
import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import axe from 'axe-core';
import { prepareMarketplaceRendering } from '../../../../e2e/support/marketplace-rendering';
import { AuthService } from '../../core/services/auth.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { PlatformOperatorService } from '../../core/services/platform-operator.service';
import { ConfirmDialogService } from '../../shared/components/confirm-dialog/confirm-dialog.service';
import { CustomSelectComponent } from '../../shared/components/custom-select/custom-select.component';
import { ToastService } from '../../shared/components/toast/toast.service';
import { CommunityApiService, communityNotification } from '../community/community-api.service';
import { preloadPrivacyRequests } from './preload-privacy-requests';
import { PrivacyRequestsComponent } from './privacy-requests.component';
import { PrivacyRequestService } from './privacy-request.service';
import type { PrivacyCase, PrivacyActions, EvidenceMessage } from './privacy-contracts';
import { archiveYear } from './privacy-dates';

const sample: PrivacyCase = {
  id: 37,
  kind: 'erase',
  subjectId: '12345678-1234-1234-1234-123456789012',
  email: 'lea@example.invalid',
  body: 'Bitte meine Community-Daten löschen.',
  status: 'open',
  createdAt: '2026-12-10T12:15:00Z',
  dueAt: '2027-01-10T12:15:00Z',
  erasedAt: null,
  closedAt: null,
  answer: null,
};
const now = '2026-12-11T08:30:00Z';
type Action = keyof PrivacyActions;
interface Reply {
  data: unknown;
  error?: { code: string; message: string };
}

describe('Datenschutzanfragen', () => {
  let restore: (() => void) | undefined;
  beforeAll(async () => {
    restore = await prepareMarketplaceRendering([
      {
        type: PrivacyRequestsComponent,
        path: 'src/app/features/privacy-requests/privacy-requests.component.ts',
      },
    ]);
  });
  afterAll(() => restore?.());
  afterEach(() => TestBed.resetTestingModule());

  async function render({
    admin = false,
    operator = admin,
    section = 'inbox',
    target = '',
    record = {},
    evidence = {},
    confirmed = false,
    prepared = false,
    respond,
  }: {
    admin?: boolean;
    operator?: boolean;
    section?: string;
    target?: string;
    record?: Partial<PrivacyCase>;
    evidence?: Partial<EvidenceMessage>;
    confirmed?: boolean;
    prepared?: boolean;
    respond?: (action: Action) => Promise<Reply> | undefined;
  } = {}) {
    let entry = { ...sample, ...record };
    const query = new BehaviorSubject(convertToParamMap({ target }));
    const user = signal({ id: 'owner' });
    const rpc = vi.fn(
      async (
        _name: string,
        {
          p_action: action,
          p_payload: payload,
        }: { p_action: Action; p_payload: Record<string, unknown> },
      ) => {
        const custom = respond?.(action);
        if (custom) return custom;
        switch (action) {
          case 'list':
            return { data: { items: [entry], more: false } };
          case 'get':
            return { data: entry };
          case 'create':
            return { data: { id: 37 } };
          case 'process':
            entry = { ...entry, status: 'processing' };
            break;
          case 'close':
            entry = {
              ...entry,
              status: 'closed',
              answer: String(payload['answer']),
              closedAt: now,
            };
            break;
          case 'erase_community':
            entry = { ...entry, erasedAt: now };
            break;
          case 'tickets':
            return {
              data: {
                items: [
                  {
                    id: 15,
                    title: 'Erstattung',
                    email: entry.email,
                    updatedAt: now,
                    status: 'open',
                  },
                ],
                more: false,
              },
            };
          case 'evidence':
            return {
              data: {
                id: 15,
                version: 'v2',
                title: 'Erstattung',
                messages: [
                  {
                    id: 82,
                    createdAt: '2025-12-31T23:30:00Z',
                    imageId: 'img',
                    body: 'Erstattung zugesagt',
                    staff: true,
                    archived: false,
                    archiveKind: null,
                    archiveYear: null,
                    archivedImage: false,
                    ...evidence,
                  },
                ],
              },
            };
          case 'evidence_image':
            return { data: { image: 'data:image/webp;base64,QQ==' } };
          case 'archives':
            return {
              data: {
                items: [
                  {
                    id: 27,
                    ticketId: 15,
                    messageId: 82,
                    kind: 'business',
                    hasImage: true,
                    expiresAt: '2032-12-31T23:00:00Z',
                  },
                ],
                more: false,
              },
            };
          case 'document':
            return {
              data: {
                id: 27,
                body: 'Vertraulicher Nachweis',
                title: 'Erstattung',
                email: entry.email,
                createdAt: now,
                staff: true,
                image: 'data:image/webp;base64,QQ==',
              },
            };
          case 'holds':
            return {
              data: {
                items: [
                  { id: 3, kind: 'ticket', entity: '15', reason: 'dispute', untilAt: '2027-05-01' },
                ],
                more: false,
              },
            };
          case 'monitor':
            return {
              data: {
                lastRun: null,
                error: true,
                overdue: 4,
                unreviewed: 2,
                expiredInvites: 3,
                reviews: [
                  { id: 22, kind: 'open', dueAt: now },
                  { id: 23, kind: 'ban', dueAt: now },
                ],
              },
            };
        }
        return { data: { ok: true } };
      },
    );
    const markRead = vi.fn(async () => undefined);
    const toast = { error: vi.fn(), success: vi.fn() };
    const confirm = vi.fn(async () => confirmed);
    await TestBed.configureTestingModule({
      imports: [PrivacyRequestsComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { admin }, queryParamMap: query.value },
            paramMap: new BehaviorSubject(convertToParamMap({ section })),
            queryParamMap: query,
          },
        },
        { provide: AuthService, useValue: { currentUser: user } },
        { provide: PlatformOperatorService, useValue: { operator: signal(operator) } },
        { provide: SupabaseService, useValue: { client: { rpc } } },
        {
          provide: CommunityApiService,
          useValue: { markRead, reload: vi.fn(async () => undefined) },
        },
        { provide: ToastService, useValue: toast },
        { provide: ConfirmDialogService, useValue: { ask: confirm } },
      ],
    }).compileComponents();
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigate')
      .mockImplementation(async (_cmd, extras) => {
        query.next(convertToParamMap(extras?.queryParams ?? {}));
        return true;
      });
    if (prepared)
      await preloadPrivacyRequests(admin)(TestBed.inject(Injector), {
        withImages: true,
        isCurrent: () => true,
        params: { section },
      });
    const fixture = TestBed.createComponent(PrivacyRequestsComponent);
    const settle = async () => {
      fixture.detectChanges();
      // Zuerst die simulierte RPC und anschließend ggf. die nachgeladene Detailansicht abwarten.
      await new Promise((resolve) => setTimeout(resolve, 0));
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await fixture.whenStable();
      fixture.detectChanges();
    };
    if (prepared) fixture.detectChanges();
    else await settle();
    const page = fixture.nativeElement as HTMLElement;
    const button = (name: string) =>
      Array.from(page.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent?.trim() === name,
      );
    const enter = async (selector: string, value: string) => {
      const field = page.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    };
    const calls = (action: string) =>
      rpc.mock.calls
        .map(([, p]) => p)
        .filter((p) => p.p_action === action)
        .map((p) => p.p_payload);
    const click = async (label: string) => {
      button(label)!.click();
      await settle();
    };
    return {
      page,
      fixture,
      button,
      click,
      enter,
      calls,
      rpc,
      navigate,
      settle,
      user,
      markRead,
      toast,
      confirm,
    };
  }

  it.each([
    { section: 'inbox', action: 'list', text: sample.email },
    { section: 'evidence', action: 'tickets', text: 'Erstattung' },
    { section: 'archives', action: 'archives', text: '27' },
    { section: 'holds', action: 'holds', text: '15' },
    { section: 'monitor', action: 'monitor', text: '4' },
  ] as const)(
    'zeigt $section vorbereitet beim ersten Zeichnen und liest nur einmal',
    async ({ section, action, text }) => {
      const { page, rpc, settle } = await render({ admin: true, section, prepared: true });
      expect(page.querySelector('app-loading-indicator')).toBeNull();
      expect(page.textContent).toContain(text);
      await settle();
      expect(rpc.mock.calls.map(([, { p_action }]) => p_action)).toEqual([action]);
    },
  );

  it('zeigt ohne Betreiberrecht auch vorbereitet nichts', async () => {
    const { page, rpc } = await render({ admin: true, operator: false, prepared: true });
    expect(rpc).not.toHaveBeenCalled();
    expect(page.textContent).not.toContain(sample.email);
  });

  it('zeigt den Filter in der Tabellenleiste und blättert ohne bekannte Gesamtzahl', async () => {
    let response: Reply = {
      data: {
        items: Array.from({ length: 25 }, (_, id) => ({ ...sample, id: id + 1 })),
        more: true,
      },
    };
    const { page, calls, settle, click } = await render({
      respond: (action) => {
        if (action !== 'list') return;
        return Promise.resolve(response);
      },
    });
    expect(page.querySelector('[data-data-table-view] app-custom-select')).toBeTruthy();
    const next = () => page.querySelector<HTMLButtonElement>('button[aria-label="Nächste Seite"]')!;
    expect(page.querySelector('nav[aria-label="Seiten"]')?.textContent).toContain('1–25');
    response = { data: null, error: { code: 'P0001', message: 'Abruf fehlgeschlagen' } };
    next().click();
    await settle();
    expect(calls('list').at(-1)).toMatchObject({ offset: 25 });
    expect(page.querySelector('[data-data-table-error]')?.textContent).toContain(
      'Abruf fehlgeschlagen',
    );
    expect(
      page.querySelector<HTMLButtonElement>('button[aria-label="Vorherige Seite"]')?.disabled,
    ).toBe(false);
    response = { data: { items: [sample], more: false } };
    await click('Erneut versuchen');
    expect(calls('list').at(-1)).toMatchObject({ offset: 25 });
    expect(page.querySelector('nav[aria-label="Seiten"]')?.textContent).toContain('26–26');
    expect(page.querySelector('[data-data-table-content]')?.textContent).toContain('DS-37');
    expect(next().disabled).toBe(true);
  });

  it('schickt nur eine gültige Anfrage und öffnet die Fallnummer im eigenen Postfach', async () => {
    const { page, click, enter, button, calls, markRead, navigate } = await render();
    expect(calls('list')).toEqual([{ admin: false, offset: 0, closed: false }]);
    await click('Neue Anfrage');
    expect(button('Anfrage senden')!.disabled).toBe(true);
    await enter('#privacy-create textarea', '          abc');
    expect(button('Anfrage senden')!.disabled).toBe(true);
    await enter('#privacy-create textarea', ' Bitte um Auskunft. ');
    await click('Anfrage senden');
    expect(calls('create')).toEqual([{ kind: 'access', body: 'Bitte um Auskunft.' }]);
    expect(navigate).toHaveBeenCalledWith(
      [],
      expect.objectContaining({ queryParams: { target: 37 } }),
    );
    expect(markRead).toHaveBeenCalledWith('privacy', '37');
    expect(page.querySelector('app-privacy-case')?.textContent).toContain(sample.body);
    expect(button('Bearbeitung starten')).toBeUndefined();
  });

  it('öffnet die eigene Antwort per Direktlink und zeigt keine Teamaktionen', async () => {
    const { page, calls, button } = await render({
      target: '37',
      record: { status: 'closed', answer: 'Deine Anfrage wurde geprüft.', closedAt: now },
    });
    expect(calls('get')).toEqual([{ admin: false, id: 37 }]);
    expect(page.textContent).toContain('Deine Anfrage wurde geprüft.');
    expect(button('Community-Daten löschen …')).toBeUndefined();
    const result = await axe.run(page, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });

  it('verweigert ohne Betreiberrolle den Teamzugriff und die privilegierte RPC selbst', async () => {
    const { page, rpc, fixture } = await render({ admin: true, operator: false, target: '37' });
    expect(page.textContent).toContain('nicht verfügbar');
    const api = fixture.debugElement.injector.get(PrivacyRequestService);
    await expect(api.request('process', { id: 37 })).rejects.toThrow('Berechtigung');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('verwirft eine verspätete Antwort nach Kontowechsel', async () => {
    let resolve!: (value: Reply) => void;
    const delayed = new Promise<Reply>((done) => (resolve = done));
    const { page, user, markRead, settle } = await render({
      target: '37',
      respond: (action) => (action === 'get' ? delayed : undefined),
    });
    user.set({ id: 'other' });
    resolve({ data: sample });
    await settle();
    expect(page.textContent).not.toContain(sample.body);
    expect(markRead).not.toHaveBeenCalled();
  });

  it('beantwortet erst nach Beginn der Bearbeitung ohne automatische Löschung', async () => {
    const { click, button, enter, calls, markRead, page } = await render({
      admin: true,
      target: '37',
    });
    expect(markRead).toHaveBeenCalledWith('privacy_admin', '37');
    expect(button('Antworten und abschließen')).toBeUndefined();
    await click('Bearbeitung starten');
    expect(calls('process')).toEqual([{ id: 37 }]);
    expect(button('Antworten und abschließen')!.disabled).toBe(true);
    const answer = 'Wir haben die Rechnung getrennt gesichert.';
    await enter('app-privacy-case textarea', answer);
    await click('Antworten und abschließen');
    expect(calls('close')).toEqual([{ id: 37, answer }]);
    expect(calls('erase_community')).toHaveLength(0);
    expect(page.querySelector('app-privacy-case')?.textContent).toContain(answer);
  });

  it('verbietet die Bearbeitung einer eigenen Löschung durch den anfragenden Admin', async () => {
    const { button } = await render({
      admin: true,
      target: '37',
      record: { status: 'processing', subjectId: 'owner' },
    });
    expect(button('Community-Daten löschen …')).toBeUndefined();
  });

  it('verlangt alle Bestätigungen und sendet trotz Doppelklick nur einen Löschauftrag', async () => {
    const { click, button, enter, calls, page, settle } = await render({
      admin: true,
      target: '37',
      record: { status: 'processing' },
    });
    await click('Community-Daten löschen …');
    const remove = button('Endgültig löschen')!;
    await enter('app-erase-community input', 'LÖSCHEN 37');
    expect(remove.disabled).toBe(true);
    for (const checkbox of page.querySelectorAll<HTMLButtonElement>(
      'app-erase-community [role="checkbox"]',
    ))
      checkbox.click();
    await enter('app-erase-community input', 'LÖSCHEN 38');
    expect(remove.disabled).toBe(true);
    await enter('app-erase-community input', 'LÖSCHEN 37');
    expect(remove.disabled).toBe(false);
    remove.click();
    remove.click();
    await settle();
    expect(calls('erase_community')).toEqual([
      { id: 37, verified: true, confirmation: 'LÖSCHEN 37' },
    ]);
    expect(button('Community-Daten löschen …')).toBeUndefined();
    expect(calls('close')).toHaveLength(0);
  });

  it('meldet eine serverseitige Löschsperre und bestätigt keinen Erfolg', async () => {
    const { click, enter, page, settle, toast } = await render({
      admin: true,
      target: '37',
      record: { status: 'processing' },
      respond: (action) =>
        action === 'erase_community'
          ? Promise.resolve({
              data: null,
              error: { code: 'P0001', message: 'Bitte prüfe die Supportfälle zuerst.' },
            })
          : undefined,
    });
    await click('Community-Daten löschen …');
    for (const checkbox of page.querySelectorAll<HTMLButtonElement>(
      'app-erase-community [role="checkbox"]',
    ))
      checkbox.click();
    await enter('app-erase-community input', 'LÖSCHEN 37');
    await click('Endgültig löschen');
    await settle();
    expect(toast.error).toHaveBeenCalledWith(
      'Löschlauf nicht bestätigt.',
      'Bitte prüfe die Supportfälle zuerst.',
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(page.querySelector('app-erase-community')).not.toBeNull();
  });

  it('archiviert nur die ausgewählte Nachricht ohne automatischen Bildabruf und mit Berliner Jahr', async () => {
    const { page, fixture, calls, click, button, settle } = await render({
      admin: true,
      section: 'evidence',
    });
    page.querySelector<HTMLButtonElement>('app-privacy-list button')!.click();
    await settle();
    expect(button('Prüfung abschließen')!.disabled).toBe(true);
    await click('Nachweis auswählen');
    const select = fixture.debugElement
      .query(By.directive(CustomSelectComponent))
      .injector.get(CustomSelectComponent);
    select.value.set('business');
    await settle();
    await click('Im Archiv sichern');
    expect(calls('archive')).toEqual([
      {
        ticketId: 15,
        messageId: 82,
        version: 'v2',
        year: 2026,
        kind: 'business',
        includeImage: false,
      },
    ]);
    expect(calls('evidence_image')).toHaveLength(0);
    expect(calls('classify')).toHaveLength(0);
    page.querySelector<HTMLButtonElement>('app-ticket-evidence [role="checkbox"]')!.click();
    await settle();
    await click('Prüfung abschließen');
    expect(calls('classify')).toEqual([{ ticketId: 15, version: 'v2' }]);
  });

  it('lädt den protokollierten Archivbeleg erst bei Bedarf', async () => {
    const { page, calls, settle, click } = await render({ admin: true, section: 'archives' });
    expect(calls('document')).toHaveLength(0);
    expect(page.textContent).toContain('31.12.2032');
    page.querySelector<HTMLButtonElement>('app-privacy-list button')!.click();
    await settle();
    expect(calls('document')).toEqual([{ id: 27 }]);
    expect(page.textContent).toContain('Vertraulicher Nachweis');
    expect(page.querySelector('img')).toBeNull();
    await click('Anhang anzeigen');
    expect(page.querySelector('img')?.src).toBe('data:image/webp;base64,QQ==');
  });

  async function editEvidence(evidence: Partial<EvidenceMessage>) {
    const view = await render({
      admin: true,
      section: 'evidence',
      evidence: { archived: true, ...evidence },
    });
    view.page.querySelector<HTMLButtonElement>('app-privacy-list button')!.click();
    await view.settle();
    await view.click('Nachweis ergänzen');
    const select = view.fixture.debugElement
      .query(By.directive(CustomSelectComponent))
      .injector.get(CustomSelectComponent);
    return {
      ...view,
      select,
      save: view.button('Im Archiv sichern')!,
      setYear: (year: number) =>
        view.enter('app-ticket-evidence app-text-field input', String(year)),
    };
  }

  it('ergänzt ein fehlendes Bild erst nach erfolgreicher Vorschau und Bestätigung', async () => {
    const year = archiveYear() - 1;
    const { save, page, click, settle, calls } = await editEvidence({
      archiveKind: 'receipt',
      archiveYear: year,
    });
    expect(page.textContent).toContain('Ohne Anhang');
    expect(save.disabled).toBe(true);
    const checkbox = page.querySelector<HTMLButtonElement>(
      'app-ticket-evidence [role="checkbox"]',
    )!;
    expect(checkbox.disabled).toBe(true);
    await click('Anhang anzeigen');
    expect(calls('evidence_image')).toEqual([{ ticketId: 15, messageId: 82 }]);
    expect(checkbox.disabled).toBe(true);
    page.querySelector('app-ticket-evidence img')!.dispatchEvent(new Event('load'));
    await settle();
    expect(checkbox.disabled).toBe(false);
    checkbox.click();
    await settle();
    expect(save.disabled).toBe(false);
    checkbox.click();
    await settle();
    expect(save.disabled).toBe(true);
    checkbox.click();
    await settle();
    await click('Im Archiv sichern');
    expect(calls('archive')).toEqual([
      { ticketId: 15, version: 'v2', messageId: 82, kind: 'receipt', year, includeImage: true },
    ]);
  });

  it('wertet einen Geschäftsbrief ohne Fristverkürzung zum Buchungsbeleg auf', async () => {
    const year = archiveYear();
    const { select, save, setYear, settle, click, calls } = await editEvidence({
      archiveKind: 'business',
      archiveYear: year,
      createdAt: year + '-01-03T08:00:00Z',
    });
    expect(save.disabled).toBe(true);
    select.value.set('receipt');
    await settle();
    await setYear(year - 3);
    expect(save.disabled).toBe(true);
    await setYear(year - 2);
    expect(save.disabled).toBe(false);
    await click('Im Archiv sichern');
    expect(calls('archive')).toEqual([
      {
        ticketId: 15,
        version: 'v2',
        messageId: 82,
        kind: 'receipt',
        year: year - 2,
        includeImage: false,
      },
    ]);
  });

  it('behält gesicherte Anhänge bei und aktiviert Änderungen nur für spätere Belegjahre', async () => {
    const current = archiveYear();
    const { page, save, setYear, select, calls, click } = await editEvidence({
      archiveKind: 'receipt',
      archiveYear: current - 2,
      archivedImage: true,
    });
    expect(page.textContent).toContain('Mit Anhang');
    expect(page.querySelector('app-ticket-evidence [role="checkbox"]')).toBeNull();
    expect(select.options().map((option) => option.value)).toEqual(['receipt']);
    expect(save.disabled).toBe(true);
    await setYear(current + 1);
    expect(save.disabled).toBe(true);
    await setYear(current - 3);
    expect(save.disabled).toBe(true);
    await setYear(current);
    expect(save.disabled).toBe(false);
    await setYear(current - 2);
    expect(save.disabled).toBe(true);
    await setYear(current - 1);
    await click('Im Archiv sichern');
    expect(calls('archive')).toEqual([
      {
        ticketId: 15,
        version: 'v2',
        messageId: 82,
        kind: 'receipt',
        year: current - 1,
        includeImage: false,
      },
    ]);
  });

  it('hebt keine Löschsperre nach abgebrochener Bestätigung auf', async () => {
    const { click, calls, confirm } = await render({ admin: true, section: 'holds' });
    await click('Sperre aufheben');
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ destructive: true }));
    expect(calls('release')).toHaveLength(0);
  });

  it('zeigt einen ausgefallenen Lauf und dokumentiert die passende Prüfgrundlage', async () => {
    const { page, click, calls } = await render({
      admin: true,
      section: 'monitor',
      confirmed: true,
    });
    expect(page.textContent).toContain('Fehler oder überfällig');
    expect(page.querySelector('a[href="/admin/users/applications"]')?.textContent).toContain(
      '3 abgelaufene Einladungen prüfen',
    );
    await click('Fall weiterhin offen');
    await click('Sperre weiter nötig');
    expect(calls('review')).toEqual([
      { id: 22, basis: 'pending' },
      { id: 23, basis: 'necessary' },
    ]);
  });

  it.each([
    ['privacy_admin', 'privacy_request', '/admin/privacy', 'Neue Datenschutzanfrage'],
    ['privacy_admin', 'privacy_overdue', '/admin/privacy', 'Datenschutzanfrage überfällig'],
    ['privacy', 'privacy_reply', '/privacy-requests', 'Antwort auf deine Datenschutzanfrage'],
    ['tickets', 'ticket_reminder', '/community/tickets', 'Deine Antwort im Ticket steht aus'],
    ['team', 'ticket_overdue', '/admin/community/tickets', 'Ticket wartet auf das Support-Team'],
  ] as const)(
    'verlinkt %s / %s über die richtige Glocke ohne Textauszüge',
    (target, kind, path, title) => {
      const notification = communityNotification({
        target,
        kind,
        id: 1,
        timestamp: now,
        entity: '37',
        read: false,
      });
      expect(notification).toMatchObject({
        title,
        link: path + '?target=37',
        message: target.startsWith('privacy') ? 'DS-37' : 'FB-37',
      });
    },
  );
});
