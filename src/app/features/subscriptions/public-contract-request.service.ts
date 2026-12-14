import { Injectable } from '@angular/core';
import { environment } from '../../../environments/environment';

interface ContractDeclaration {
  requestId: string;
  email: string;
  contractDetails: string;
}

export interface CancellationDeclaration extends ContractDeclaration {
  fullName: string;
  kind: 'ordinary' | 'extraordinary';
  reason: string;
  requestedEnd: string;
}

export interface WithdrawalDeclaration extends ContractDeclaration {
  fullName: string;
}

@Injectable({ providedIn: 'root' })
export class PublicContractRequestService {
  async submit(declaration: CancellationDeclaration | WithdrawalDeclaration): Promise<string> {
    const action = 'kind' in declaration ? 'cancel' : 'withdraw';
    const response = await fetch(
      environment.supabaseUrl + '/functions/v1/cloud-billing/' + action,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'omit',
        body: JSON.stringify(declaration),
        signal: AbortSignal.timeout(12_000),
      },
    );
    if (!response.ok) throw new Error('Erklärung konnte nicht gesendet werden.');
    const result = (await response.json()) as { receipt?: unknown };
    if (typeof result.receipt !== 'string' || !result.receipt)
      throw new Error('Eingangsbestätigung fehlt.');
    return result.receipt;
  }
}
