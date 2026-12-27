import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import { VintedConversationOfferApiService } from './vinted-conversation-offer-api.service';

const scope = { workspaceId: 'workspace', connectionId: 'account', conversationId: 'chat' };
const context = {
  ok: true,
  ...scope,
  available: true,
  canSend: true,
  pending: false,
  itemId: '123',
  originalPriceCents: 5000,
  currency: 'EUR',
};
let rpc: ReturnType<typeof vi.fn>;
let api: VintedConversationOfferApiService;

beforeEach(() => {
  rpc = vi.fn().mockResolvedValue({ data: context, error: null });
  TestBed.configureTestingModule({
    providers: [{ provide: SupabaseService, useValue: { client: { rpc } } }],
  });
  api = TestBed.inject(VintedConversationOfferApiService);
});
afterEach(() => TestBed.resetTestingModule());

describe('Angebote in bestehenden Gesprächen', () => {
  it('liest nur den gespeicherten Kontext und übergibt das konkrete Gespräch', async () => {
    expect(await api.read(scope)).toMatchObject({ ...scope, available: true });
    expect(rpc).toHaveBeenCalledExactlyOnceWith('marketplace_read_conversation_offer', {
      p_workspace_id: 'workspace',
      p_connection_id: 'account',
      p_conversation_id: 'chat',
    });
  });

  it('bindet Auftrag und Centpreis an Artikel und gesehenen Originalpreis, ohne Zusatznachricht', async () => {
    rpc.mockResolvedValue({ data: { ok: true, id: 'job', state: 'queued' }, error: null });
    expect(await api.enqueue(context, 'request', 3500)).toEqual({ id: 'job', state: 'queued' });
    expect(rpc).toHaveBeenCalledExactlyOnceWith('marketplace_enqueue_conversation_offer', {
      p_workspace_id: 'workspace',
      p_connection_id: 'account',
      p_conversation_id: 'chat',
      p_request_id: 'request',
      p_item_id: '123',
      p_original_price_cents: 5000,
      p_price_cents: 3500,
    });
  });

  it('trennt eine bestätigte Ablehnung von einer unklaren Serverantwort', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '40001', message: 'internal secret' } });
    await expect(api.enqueue(context, 'request', 3500)).rejects.toMatchObject({
      code: '40001',
      definitive: true,
      message:
        'Der Artikel oder der Angebotsstatus hat sich geändert. Prüfe die laufenden Aktionen und öffne das Angebot erneut.',
    });
    rpc.mockResolvedValue({ data: null, error: { code: 'network', message: 'internal secret' } });
    await expect(api.enqueue(context, 'request', 3500)).rejects.toMatchObject({
      definitive: false,
      message: 'Die Anfrage konnte nicht bestätigt werden. Versuche dasselbe Angebot erneut.',
    });
    rpc.mockResolvedValue({ data: { ok: true, state: 'queued' }, error: null });
    await expect(api.enqueue(context, 'request', 3500)).rejects.toThrow();
  });
});
