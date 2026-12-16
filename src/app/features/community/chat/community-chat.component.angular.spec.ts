import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ChatComposerComponent } from './chat-composer.component';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../e2e/support/marketplace-rendering';
import { CommunityApiService } from '../community-api.service';
import { CommunityChatComponent } from './community-chat.component';
import { CommunityModerationComponent } from './community-moderation.component';
import type { ChatMessage, ChatPage } from './community-chat.models';

const owner = { id: 'owner', name: 'Mara', handle: 'mara' };
const peer = { id: 'peer', name: 'Tom', handle: 'tom' };
const message: ChatMessage = {
  id: 42,
  author: peer,
  body: 'Ein Beitrag im Raum',
  createdAt: '2026-12-13T10:52:00Z',
  mentions: [],
  reply: null,
};
const page: ChatPage = {
  access: 'paid',
  people: [peer],
  peer: null,
  direct: null,
  messages: [message],
  chats: [],
  restriction: null,
  hasOlder: false,
  hasNewer: false,
};
let restore: (() => void) | undefined;
const request = vi.fn<(action: string, payload?: Record<string, unknown>) => Promise<unknown>>();
const markRead = vi.fn().mockResolvedValue(undefined);
const chatRevision = signal(0);

beforeAll(async () => {
  restore = await prepareMarketplaceRendering([
    {
      type: CommunityChatComponent,
      path: 'src/app/features/community/chat/community-chat.component.ts',
    },
    {
      type: CommunityModerationComponent,
      path: 'src/app/features/community/chat/community-moderation.component.ts',
    },
  ]);
});
beforeEach(() => {
  request.mockReset().mockResolvedValue(page);
  markRead.mockClear();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  TestBed.configureTestingModule({
    imports: [CommunityChatComponent, CommunityModerationComponent],
    providers: [
      {
        provide: CommunityApiService,
        useValue: { profile: signal(owner), revision: signal(0), chatRevision, request, markRead },
      },
    ],
    errorOnUnknownElements: true,
    errorOnUnknownProperties: true,
  });
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
});
afterAll(() => restore?.());

describe('Live-Chat und Moderation', () => {
  it('öffnet das Personenmenü auch am Nachrichtentext und übernimmt die Erwähnung', async () => {
    const fixture = TestBed.createComponent(CommunityChatComponent);
    const area: HTMLElement = fixture.nativeElement;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    // Der JIT-Testadapter bildet Signalein- und -ausgänge ab, aber keine viewChild-Abfragen.
    const composer = fixture.debugElement.query(
      By.directive(ChatComposerComponent),
    ).componentInstance;
    Object.defineProperty(fixture.componentInstance, 'composer', { value: signal(composer) });
    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 240,
      clientY: 120,
    });
    area.querySelector('article p')!.dispatchEvent(event);
    fixture.detectChanges();
    expect(event.defaultPrevented).toBe(true);
    const menu = area.querySelector('app-chat-actions')!;
    expect(menu.textContent).toContain('Privaten Chat starten');
    const option = Array.from(menu.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Erwähnen'),
    );
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    option!.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(option);
    option!.click();
    fixture.detectChanges();
    expect(area.querySelector('textarea')?.value).toBe('@tom ');
    area.querySelector<HTMLButtonElement>('[aria-label="Senden"]')!.click();
    await fixture.whenStable();
    expect(request).toHaveBeenCalledWith(
      'chat_send',
      expect.objectContaining({ body: '@tom', mentionIds: [peer.id] }),
    );
  });

  it('entfernt bei einer live eingehenden Chatsperre Nachrichten und Eingabe', async () => {
    const fixture = TestBed.createComponent(CommunityChatComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain(message.body);
    request.mockResolvedValue({ ...page, access: 'banned' });
    chatRevision.update((v) => v + 1);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Vom Chat ausgeschlossen');
    expect(fixture.nativeElement.textContent).not.toContain(message.body);
    expect(fixture.nativeElement.querySelector('textarea')).toBeNull();
  });
  it('erlaubt eine private Antwort erst nach Annahme der Anfrage', async () => {
    const incoming = {
      ...page,
      peer,
      direct: { peer, status: 'incoming', blocked: false, unread: false },
    };
    request
      .mockResolvedValueOnce(incoming)
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValue({ ...incoming, direct: { ...incoming.direct, status: 'active' } });
    const fixture = TestBed.createComponent(CommunityChatComponent);
    fixture.componentRef.setInput('direct', true);
    fixture.componentRef.setInput('target', peer.id);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const area: HTMLElement = fixture.nativeElement;
    expect(request).toHaveBeenCalledWith('chat_read', { peerId: peer.id });
    expect(area.querySelector('textarea')).toBeNull();
    Array.from(area.querySelectorAll('button'))
      .find((b) => b.textContent.includes('Annehmen'))!
      .click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(request).toHaveBeenCalledWith('chat_contact', { peerId: peer.id, action: 'accept' });
    expect(area.querySelector('textarea')?.placeholder).toContain(peer.name);
    expect(area.querySelector('[aria-label="Person erwähnen"]')).toBeNull();
  });
  it('zeigt bei einer privaten Meldung ausschließlich die ausgewählte Nachricht ohne Benutzerverlauf', async () => {
    const report = {
      id: 71,
      author: peer,
      status: 'new',
      reason: 'Spam',
      private: true,
      message,
      notes: [],
      createdAt: message.createdAt,
    };
    request.mockImplementation(async (action) =>
      action === 'chat_review'
        ? {
            report,
            messages: [message, { ...message, id: 40, body: 'Vertraulicher Kontext' }],
            hasOlder: false,
          }
        : { reports: [report], hasOlder: false, count: 1 },
    );
    const fixture = TestBed.createComponent(CommunityModerationComponent);
    fixture.componentRef.setInput('admin', true);
    fixture.componentRef.setInput('target', '71');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain(message.body);
    expect(fixture.nativeElement.textContent).not.toContain('Vertraulicher Kontext');
    expect(fixture.nativeElement.textContent).not.toContain('Verlauf von');
    expect(markRead).toHaveBeenCalledWith('reports', '71');
  });
});
