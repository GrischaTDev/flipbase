import { Injectable } from '@angular/core';
import { environment } from '../../../environments/environment';

export interface CancellationDeclaration {
  requestId: string;
  email: string;
  kind: 'ordinary' | 'extraordinary';
  contractDetails: string;
  reason: string;
  requestedEnd: string;
}

@Injectable({ providedIn: 'root' })
export class PublicCancellationService {
  async submit(declaration: CancellationDeclaration): Promise<string> {
    const response = await fetch(environment.supabaseUrl + '/functions/v1/cloud-billing/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify(declaration),
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) throw new Error('Kündigung konnte nicht gesendet werden.');
    const result = (await response.json()) as { receipt?: unknown };
    if (typeof result.receipt !== 'string' || !result.receipt)
      throw new Error('Eingangsbestätigung fehlt.');
    return result.receipt;
  }
}
