import '@angular/compiler';
import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import axe from 'axe-core';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../e2e/support/marketplace-rendering';
import { AuthService } from '../../../core/services/auth.service';
import { PlatformOperatorService } from '../../../core/services/platform-operator.service';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { CommunityApiService } from '../community-api.service';
import type { SupportTicket, TicketDetail } from '../community-contracts';
import { EmojiPickerComponent } from '../emoji-picker.component';
import { SupportFaqService } from '../faq/support-faq.service';
import { preloadCommunity } from '../preload-community-page';
import { CommunityTicketsComponent } from './community-tickets.component';
import { TicketConversationComponent } from './ticket-conversation.component';
import { TicketMessageService } from './ticket-message.service';
import { screenshotError } from './ticket-screenshot.component';

const ticket = (id: number): SupportTicket => ({
  id,
  title: 'Testanfrage ' + id,
  category: 'Zahlung',
  author: 'Romy',
  assigned: null,
  mine: false,
  unread: true,
  status: 'new',
  updatedAt: '2026-12-13T10:00:00Z',
});
const detail = (id: number): TicketDetail => ({
  ticket: ticket(id),
  messages: [
    {
      id,
      author: 'Romy',
      body: 'Frage zu Konto ' + id,
      staff: false,
      createdAt: ticket(id).updatedAt,
      path: null,
    },
  ],
  more: false,
});

describe('Private Support-Tickets', () => {
  let restoreBindings: (() => void) | undefined;
  beforeAll(async () => {
    restoreBindings = await prepareMarketplaceRendering([
      {
        type: CommunityTicketsComponent,
        path: 'src/app/features/community/tickets/community-tickets.component.ts',
      },
    ]);
  });
  afterAll(() => restoreBindings?.());
  afterEach(() => TestBed.resetTestingModule());

  async function render(
    admin = false,
    getTicket: (id: number, before?: number) => Promise<TicketDetail> = (id) =>
      Promise.resolve(detail(id)),
    prepared = false,
  ) {
    const solved = new Set<number>();
    const request = vi.fn(
      (action: string, payload: { id: number; action?: string; before?: number }) => {
        if (action === 'ticket_list')
          return Promise.resolve({ items: [ticket(1), ticket(2)], more: false });
        if (action === 'ticket_state') {
          if (payload.action === 'solve') solved.add(payload.id);
          if (payload.action === 'reopen') solved.delete(payload.id);
        }
        if (action === 'ticket_get') {
          if (!solved.has(payload.id)) return getTicket(payload.id, payload.before);
          return Promise.resolve({
            ...detail(payload.id),
            ticket: { ...ticket(payload.id), status: 'solved' },
          });
        }
        if (action === 'ticket_send') return Promise.resolve(22);
        if (action === 'ticket_create') return Promise.resolve(3);
        return Promise.resolve();
      },
    );
    const markRead = vi.fn(async () => undefined);
    const revision = signal(0);
    await TestBed.configureTestingModule({
      imports: [CommunityTicketsComponent],
      providers: [
        provideRouter([]),
        { provide: SupportFaqService, useValue: { list: async () => [] } },
        { provide: AuthService, useValue: { currentUser: signal({ id: 'ticket-user' }) } },
        { provide: CommunityApiService, useValue: { request, markRead, revision } },
        { provide: PlatformOperatorService, useValue: { operator: signal(true) } },
        { provide: ToastService, useValue: { success: vi.fn(), error: vi.fn() } },
      ],
    }).compileComponents();
    if (prepared)
      await preloadCommunity('/admin/community')(TestBed.inject(Injector), {
        withImages: true,
        isCurrent: () => true,
        params: { area: 'tickets' },
      });
    const fixture = TestBed.createComponent(CommunityTicketsComponent);
    fixture.componentRef.setInput('admin', admin);
    fixture.componentRef.setInput('target', prepared ? '' : '2');
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    if (prepared) fixture.detectChanges();
    else await settle();
    const element = fixture.nativeElement as HTMLElement;
    const button = (label: string) =>
      Array.from(element.querySelectorAll<HTMLButtonElement>('button')).find((button) =>
        button.textContent?.includes(label),
      );
    return { fixture, element, settle, request, markRead, button, revision };
  }

  it('zeigt vorbereitete Tickets sofort und gleicht sie ohne Ladekreis ab', async () => {
    const { element, request, markRead, revision, settle } = await render(
      true,
      (id) => Promise.resolve(detail(id)),
      true,
    );
    // Noch vor jeder Antwort: Liste und erstes Ticket stehen, nichts wurde doppelt gelesen.
    expect(element.textContent).toContain('Testanfrage 2');
    expect(element.querySelector('[role=log]')?.textContent).toContain('Frage zu Konto 1');
    expect(element.querySelector('app-loading-indicator')).toBeNull();
    expect(request.mock.calls.map(([action]) => action).sort()).toEqual([
      'overview',
      'ticket_get',
      'ticket_list',
    ]);
    expect(markRead).toHaveBeenCalledExactlyOnceWith('team', '1');
    await settle();

    revision.set(1);
    await settle();
    expect(request.mock.calls.filter(([action]) => action === 'ticket_list')).toHaveLength(2);
    expect(element.querySelector('[aria-busy=true]')).toBeNull();
    expect(element.querySelector('app-loading-indicator')).toBeNull();
  });

  it('zeigt ohne Ziel die Hilfe und öffnet ein Ticket erst nach Auswahl', async () => {
    const { fixture, element, settle, button } = await render();
    const selected = vi.fn();
    fixture.componentInstance.ticketSelected.subscribe(selected);
    fixture.componentRef.setInput('target', '');
    await settle();
    expect(element.querySelector('[role=log]')).toBeNull();
    expect(element.querySelector('[data-support-home]')?.textContent).toContain('Häufige Fragen');
    expect(button('Ticket erstellen')).toBeDefined();
    expect(
      element.querySelector('[data-support-home] [aria-label="Tickets suchen"]'),
    ).not.toBeNull();
    button('Testanfrage 1')!.click();
    await settle();
    expect(selected).toHaveBeenCalledWith(1);
    expect(element.querySelector('[role=log]')?.textContent).toContain('Frage zu Konto 1');
  });

  it('öffnet die verlinkte Unterhaltung und löst den Fall ohne weiteres Menü', async () => {
    const { element, request, markRead, button, settle } = await render();
    expect(element.querySelector('[role=log]')?.textContent).toContain('Frage zu Konto 2');
    expect(markRead).toHaveBeenCalledWith('tickets', '2');
    expect(button('Übernehmen')).toBeUndefined();
    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
    button('Als gelöst markieren')!.click();
    await settle();
    expect(request).toHaveBeenCalledWith('ticket_state', { id: 2, admin: false, action: 'solve' });
  });

  it('lädt eine verlinkte ältere Antwort nach und wechselt im selben Ticket das Ziel', async () => {
    const { fixture, settle, element, request } = await render(true, async (id, before) => ({
      ...detail(id),
      messages: detail(before ? 1 : 51).messages,
      more: !before,
    }));
    const conversation = fixture.debugElement.query(
      By.directive(TicketConversationComponent),
    ).componentInstance;
    Object.defineProperty(conversation, 'log', {
      value: signal({ nativeElement: element.querySelector('[role=log]') }),
    });
    fixture.componentRef.setInput('messageId', 1);
    await settle();
    expect(request).toHaveBeenCalledWith('ticket_get', { id: 2, admin: true, before: 51 });
    const highlighted = () =>
      element
        .querySelector('.bg-fb-well[data-ticket-message-id]')
        ?.getAttribute('data-ticket-message-id');
    expect(highlighted()).toBe('1');
    fixture.componentRef.setInput('messageId', 51);
    await settle();
    expect(highlighted()).toBe('51');
  });

  it('erstellt ein privates Ticket im Dialog und öffnet die neue Fallnummer', async () => {
    const { fixture, element, request, settle } = await render();
    fixture.componentRef.setInput('create', 1);
    await settle();
    const save = document.querySelector<HTMLButtonElement>('button[form="create-support-ticket"]')!;
    expect(save.disabled).toBe(true);
    const form = document.querySelector('#create-support-ticket')!;
    const fill = (selector: string, value: string) => {
      const field = form.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    fill('app-text-field input', 'Doppelte Abbuchung');
    fill('textarea', '   ');
    await settle();
    expect(save.disabled).toBe(true);
    fill('textarea', 'Meine Zahlung wurde zweimal abgebucht.');
    await settle();
    expect(save.disabled).toBe(false);
    save.click();
    await settle();
    await settle();
    expect(request).toHaveBeenCalledWith('ticket_create', {
      admin: false,
      category: 'Zahlung & Abo',
      title: 'Doppelte Abbuchung',
      body: 'Meine Zahlung wurde zweimal abgebucht.',
      path: null,
      requestId: expect.any(String),
    });
    expect(element.querySelector('app-ticket-conversation header')?.textContent).toContain('FB-3');
  });

  it.each([true, false])(
    'behält beim Lösen und Wiederöffnen den gesamten Verlauf (Teamansicht %s)',
    async (admin) => {
      const { element, button, request, settle } = await render(admin);
      expect(element.querySelector('app-ticket-reply textarea')).not.toBeNull();
      button('Als gelöst markieren')!.click();
      await settle();
      await settle();
      expect(request).toHaveBeenCalledWith('ticket_state', { admin, id: 2, action: 'solve' });
      expect(element.querySelector('app-ticket-reply')).toBeNull();
      expect(element.querySelector('[role=log]')?.textContent).toContain('Frage zu Konto 2');
      button('Wieder öffnen')!.click();
      await settle();
      await settle();
      expect(request).toHaveBeenCalledWith('ticket_state', { admin, id: 2, action: 'reopen' });
      expect(element.querySelector('app-ticket-reply textarea')).not.toBeNull();
      expect(element.querySelector('[role=log]')?.textContent).toContain('Frage zu Konto 2');
      expect(button('Als gelöst markieren')).toBeDefined();
    },
  );

  it('ersetzt die Textauswahl durch ein Emoji und sendet erst nach Bestätigung', async () => {
    const { fixture, element, request, settle } = await render();
    const input = element.querySelector<HTMLTextAreaElement>('app-ticket-reply textarea')!;
    input.value = 'Hallo :) Team';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.setSelectionRange(6, 8);
    await settle();
    const picker = fixture.debugElement
      .query(By.directive(EmojiPickerComponent))
      .injector.get(EmojiPickerComponent);
    picker.picked.emit('👋');
    await settle();
    expect(input.value).toBe('Hallo 👋 Team');
    expect(request.mock.calls.some(([action]) => action === 'ticket_send')).toBe(false);
    input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
    await settle();
    expect(request).toHaveBeenCalledWith(
      'ticket_send',
      expect.objectContaining({ admin: false, id: 2, body: 'Hallo 👋 Team' }),
    );
  });

  it('trennt Teamantworten, Zwischenstände und Entwürfe nach Ticket', async () => {
    const { element, request, markRead, button, settle } = await render(true);
    expect(markRead).toHaveBeenCalledWith('team', '2');
    expect(button('Übernehmen')).toBeDefined();
    const reply = () => element.querySelector('app-ticket-reply textarea') as HTMLTextAreaElement;
    reply().value = 'Ich prüfe das.';
    reply().dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    button('Testanfrage 1')!.click();
    await settle();
    expect(reply().value).toBe('');
    button('Testanfrage 2')!.click();
    await settle();
    expect(reply().value).toBe('Ich prüfe das.');
    element.querySelector<HTMLButtonElement>('app-ticket-reply [role="checkbox"]')!.click();
    await settle();
    (element.querySelector('button[aria-label="Nachricht senden"]') as HTMLButtonElement).click();
    await settle();
    expect(request).toHaveBeenCalledWith('ticket_send', {
      id: 2,
      admin: true,
      waiting: false,
      body: 'Ich prüfe das.',
      requestId: expect.any(String),
      path: null,
    });
  });

  it('ignoriert verspätete Nachrichten beim Wechsel des Tickets', async () => {
    let resolve!: (value: TicketDetail) => void;
    const delayed = new Promise<TicketDetail>((done) => (resolve = done));
    const { fixture, settle, markRead, element } = await render(false, (id) =>
      id === 2 ? delayed : Promise.resolve(detail(id)),
    );
    fixture.componentRef.setInput('target', '1');
    await settle();
    resolve(detail(2));
    await settle();
    expect(element.querySelector('[role=log]')?.textContent).toContain('Frage zu Konto 1');
    expect(markRead).not.toHaveBeenCalledWith('tickets', '2');
  });

  it('wiederholt einen fehlgeschlagenen Versand mit derselben ID und räumt überzählige Uploads auf', async () => {
    const request = vi
      .fn()
      .mockRejectedValueOnce(new Error('Verbindung getrennt'))
      .mockResolvedValue(45);
    const upload = vi.fn().mockResolvedValueOnce('a.webp').mockResolvedValueOnce('b.webp');
    const discard = vi.fn(async () => undefined);
    TestBed.configureTestingModule({
      providers: [
        TicketMessageService,
        { provide: CommunityApiService, useValue: { request, upload, discard } },
      ],
    });
    const service = TestBed.inject(TicketMessageService);
    const reply = { id: 1, admin: true, waiting: true };
    const file = new File(['a'], 'screenshot.png', { type: 'image/png' });
    await expect(service.submit(reply, 'Antwort', file)).rejects.toThrow('Verbindung getrennt');
    expect(service.sending().size).toBe(0);
    await service.submit(reply, 'Antwort', file);
    expect(request.mock.calls[0][1].requestId).toBeTruthy();
    expect(request.mock.calls[1][1].requestId).toEqual(request.mock.calls[0][1].requestId);
    expect(discard.mock.calls).toEqual([['a.webp'], ['b.webp']]);
    await service.submit(reply, 'Antwort', null);
    expect(request.mock.calls[2][1].requestId).not.toBe(request.mock.calls[0][1].requestId);
  });

  it('blockiert leere Bilder, fremde Dateitypen und Dateien über 5 MB', () => {
    expect(screenshotError(null)).toBeNull();
    expect(screenshotError(new File(['x'], 'a.png', { type: 'image/png' }))).toBeNull();
    expect(screenshotError(new File([], 'a.webp', { type: 'image/webp' }))).toBeTruthy();
    expect(screenshotError(new File(['x'], 'a.pdf', { type: 'application/pdf' }))).toBeTruthy();
    expect(
      screenshotError(
        new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'a.jpg', { type: 'image/jpeg' }),
      ),
    ).toBeTruthy();
  });
});
