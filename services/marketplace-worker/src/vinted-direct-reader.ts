import type { VintedDirectReadSession } from './chromium-broker-client.ts';
import {
  buyerOptionsUrl,
  buyerPricingUrl,
  type BuyerOptionsRead,
  type VintedDirectResponse,
} from './vinted-direct-allowed-addresses.ts';

/** Warum ein direkter Abruf an den Browser übergeben wird. */
export type VintedDirectRejection =
  'blocked' | 'forbidden' | 'unauthorized' | 'token_short' | 'network' | 'profile_unavailable';

/** Vinted hat den direkten Weg abgelehnt. Der Browser übernimmt denselben Auftrag. */
export class VintedDirectReadRejectedError extends Error {
  readonly rejection: VintedDirectRejection;

  constructor(rejection: VintedDirectRejection) {
    super('Direkter Vinted-Abruf abgelehnt');
    this.rejection = rejection;
  }
}

export interface VintedDirectReadStep {
  readonly label: string;
  readonly status: number;
  readonly ms: number;
  readonly mitigated?: string;
}

function stepLabel(path: string): string {
  const page = /[?&]page=(\d+)/.exec(path)?.[1] ?? '1';
  if (path === '/api/v2/users/current') return 'konto';
  if (path === buyerOptionsUrl) return 'angebote';
  if (path === buyerPricingUrl) return 'kaeuferschutz';
  if (path.startsWith('/api/v2/users/')) return 'nutzer';
  if (path.startsWith('/api/v2/wardrobe/')) return 'schrank' + page;
  if (path.startsWith('/api/v2/item_upload/')) return 'inserat';
  if (path.startsWith('/items/')) return 'alter';
  if (path.includes('/messaging/main/inbox')) return 'chats';
  if (path.includes('/conversations/')) return 'chat';
  if (path.startsWith('/api/v2/transactions/')) return 'verkauf';
  if (path.startsWith('/api/v2/shipments/')) return 'versand';
  if (path.startsWith('/api/v2/feedbacks')) return 'bewertungen';
  if (path.startsWith('/api/v2/wallet/')) return 'geldbeutel';
  return 'favoriten';
}

/** Abrufquelle ohne Browser. Nach der ersten Ablehnung geht keine weitere Anfrage an Vinted. */
export class VintedDirectReader {
  readonly steps: VintedDirectReadStep[] = [];
  private rejected?: VintedDirectReadRejectedError;
  private limited = false;
  private readonly session: Pick<VintedDirectReadSession, 'read'>;

  constructor(session: Pick<VintedDirectReadSession, 'read'>) {
    this.session = session;
  }

  get rejection(): VintedDirectReadRejectedError | undefined {
    return this.rejected;
  }

  /** Vinted verlangt eine Pause. Der Zeitplan wartet deshalb auch mit dem Browserstart. */
  get isRateLimited(): boolean {
    return this.limited;
  }

  async read(
    path: string,
    options?: { readonly optional?: boolean; readonly offer?: BuyerOptionsRead },
  ): Promise<VintedDirectResponse> {
    if (this.rejected) throw this.rejected;
    const startedAt = performance.now();
    let response: VintedDirectResponse;
    try {
      response = await this.session.read(path, options?.offer);
    } catch {
      if (options?.optional)
        return {
          status: 0,
          isJson: false,
          isChallenge: false,
          retryAfter: null,
          failure: 'network',
          body: '',
        };
      throw this.reject('profile_unavailable');
    }
    if (this.steps.length < 80)
      this.steps.push({
        label: stepLabel(path),
        status: response.status,
        ms: Math.round(performance.now() - startedAt),
        ...(response.isChallenge ? { mitigated: 'challenge' } : {}),
      });
    if (response.status === 429) this.limited = true;
    if (response.isChallenge && response.status !== 429) throw this.reject('blocked');
    if (response.status === 401) throw this.reject('unauthorized');
    if (response.status === 403 && !options?.optional) throw this.reject('forbidden');
    // Ohne bestätigtes Konto sagt ein Verbindungsfehler nichts über die übrigen Daten.
    if (response.failure && path === '/api/v2/users/current') throw this.reject('network');
    return response;
  }

  private reject(rejection: VintedDirectRejection): VintedDirectReadRejectedError {
    this.rejected = new VintedDirectReadRejectedError(rejection);
    return this.rejected;
  }
}
