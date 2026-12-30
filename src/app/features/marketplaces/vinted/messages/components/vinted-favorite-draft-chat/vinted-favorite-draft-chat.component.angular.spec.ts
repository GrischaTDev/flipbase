import { VintedRatingComponent } from '../../../accounts/components/vinted-rating/vinted-rating.component';
import { registerLocaleData } from '@angular/common';
import localeDe from '@angular/common/locales/de';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import type { FavoriteChatDraft } from '../../models/vinted-favorite-chat-draft';
import { VintedFavoriteChatDraftApiService } from '../../services/vinted-favorite-chat-draft-api.service';
import { VintedFavoriteDraftChatComponent } from './vinted-favorite-draft-chat.component';

const scope = {
  workspaceId: 'workspace-a',
  connectionId: 'account-a',
  notificationId: 'a43bc2e8-f2d5-4f2d-97d7-e0c82166d3a7',
};
const draft: FavoriteChatDraft = {
  ...scope,
  accountName: 'Konto A',
  itemId: '456',
  actorId: '789',
  actorName: 'anna_vintage',
  actorAvatarUrl: 'https://images.example.test/anna.jpg',
  actorLastActiveAt: '2026-12-09T09:55:00Z',
  actorFeedbackCount: 14,
  actorFeedbackReputation: 0.96,
  favoritedAt: '2026-12-09T10:00:00Z',
  entryId: 'c43bc2e8-f2d5-4f2d-97d7-e0c82166d3a8',
  title: 'Boots',
  imageUrl: null,
  priceCents: 2000,
  currency: 'EUR',
  available: true,
  canSend: true,
  canStart: true,
  conversationId: null,
  request: null,
};
const queued = (offerPriceCents: number | null, text: string): FavoriteChatDraft => ({
  ...draft,
  canStart: false,
  request: {
    origin: 'manual',
    state: 'queued',
    offerState: 'not_requested',
    text,
    offerPriceCents,
    originalPriceCents: offerPriceCents ? 2000 : null,
    errorCode: null,
    offerErrorCode: null,
    updatedAt: '2026-12-09T10:01:00Z',
  },
});

let restoreBindings: (() => void) | undefined;
let api: { read: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn> };
beforeEach(async () => {
  registerLocaleData(localeDe);
  restoreBindings = await prepareMarketplaceRendering([
    {
      type: VintedRatingComponent,
      path: 'src/app/features/marketplaces/vinted/accounts/components/vinted-rating/vinted-rating.component.ts',
    },
    {
      type: VintedFavoriteDraftChatComponent,
      path: 'src/app/features/marketplaces/vinted/messages/components/vinted-favorite-draft-chat/vinted-favorite-draft-chat.component.ts',
    },
  ]);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  api = { read: vi.fn().mockResolvedValue(draft), start: vi.fn() };
  TestBed.configureTestingModule({
    providers: [{ provide: VintedFavoriteChatDraftApiService, useValue: api }],
  });
});
afterEach(() => {
  TestBed.resetTestingModule();
  restoreBindings?.();
  restoreBindings = undefined;
  vi.useRealTimers();
});

async function render() {
  const fixture = TestBed.createComponent(VintedFavoriteDraftChatComponent);
  fixture.componentRef.setInput('scope', scope);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, element: fixture.nativeElement as HTMLElement };
}

describe('Chat-Entwurf zu einem Favoriten', () => {
  it('zeigt Nutzerdaten, Favoritenhinweis und Angebotsknopf direkt im Chat-Entwurf', async () => {
    const { element } = await render();
    expect(api.read).toHaveBeenCalledWith(scope);
    expect(element.querySelector('[data-conversation-heading]')?.textContent).toContain(
      'anna_vintage',
    );
    expect(element.querySelector('[data-partner-activity]')?.textContent).toContain(
      '14 Bewertungen',
    );
    expect(element.textContent).toContain('Hat deinen Artikel favorisiert');
    expect(element.querySelector('[data-favorite-offer-open]')?.textContent).toContain(
      'Angebot senden',
    );
    expect(element.querySelector('a[href="https://www.vinted.de/member/789"]')).not.toBeNull();
  });
  it('sendet die erste Nachricht erst als Auftrag und zeigt sie als laufend', async () => {
    api.start.mockResolvedValue(queued(null, 'Hallo!'));
    const { fixture, element } = await render();
    fixture.componentInstance.composer.setValue('Hallo!');
    await fixture.componentInstance.sendMessage();
    fixture.detectChanges();
    expect(api.start).toHaveBeenCalledWith(scope, expect.any(String), 'Hallo!', null);
    const bubble = element.querySelector('[data-favorite-draft-message]');
    expect(bubble?.textContent).toContain('Hallo!');
    expect(bubble?.textContent).toContain('Wird gesendet');
    expect(fixture.componentInstance.composer.disabled).toBe(true);
  });
  it('sendet ein Angebot mit Nachricht und zeigt beide Blasen', async () => {
    api.start.mockResolvedValue(queued(1700, 'Angebot für dich'));
    const { fixture, element } = await render();
    fixture.componentInstance.openOffer();
    fixture.detectChanges();
    await fixture.componentInstance.sendOffer({ priceCents: 1700, text: 'Angebot für dich' });
    fixture.detectChanges();
    expect(api.start).toHaveBeenCalledWith(scope, expect.any(String), 'Angebot für dich', 1700);
    expect(fixture.componentInstance.offerDialogOpen()).toBe(false);
    expect(element.querySelector('[data-favorite-draft-offer]')?.textContent).toContain('17,00');
  });
  it('fragt laufende Aufträge nach und wechselt in den echten Chat', async () => {
    api.start.mockResolvedValue(queued(null, 'Hallo!'));
    const { fixture } = await render();
    const ready = vi.fn();
    fixture.componentInstance.conversationReady.subscribe(ready);
    fixture.componentInstance.composer.setValue('Hallo!');
    await fixture.componentInstance.sendMessage();
    api.read.mockResolvedValue({
      ...draft,
      conversationId: 'd43bc2e8-f2d5-4f2d-97d7-e0c82166d3a9',
    });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(ready).toHaveBeenCalledWith('d43bc2e8-f2d5-4f2d-97d7-e0c82166d3a9');
  });
});
