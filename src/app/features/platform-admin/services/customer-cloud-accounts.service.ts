import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';

interface CloudOverview {
  id: string;
  accounts: number;
}

export interface CustomerCloudDetails {
  accounts: number;
  activeIps: number;
  totalIps: number;
  addresses: {
    ip: string | null;
    status: 'active' | 'reserved' | 'free' | 'inactive' | 'retired';
    accounts: { name: string; status: 'connected' | 'banned' | 'pending' | 'removing' }[];
  }[];
}

@Injectable()
export class CustomerCloudAccountsService {
  private readonly client = inject(SupabaseService).client;

  async list(signal: AbortSignal) {
    const result = await this.request<{ customers: CloudOverview[] }>({}, signal);
    return new Map(result.customers.map((customer) => [customer.id, customer.accounts]));
  }

  details(accountId: string, signal: AbortSignal) {
    return this.request<CustomerCloudDetails>({ accountId }, signal);
  }

  async proxy<T>(body: Record<string, unknown>, signal: AbortSignal) {
    return this.request<T>(body, signal, 'proxy-ips');
  }
  private async request<T>(
    body: Record<string, unknown>,
    signal: AbortSignal,
    path = 'cloud-accounts',
  ): Promise<T> {
    const token = (await this.client.auth.getSession()).data.session?.access_token;
    if (!token) throw new Error('Anmeldung erforderlich');
    const response = await fetch('/marketplace-browser/admin/' + path, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(path === 'proxy-ips' ? 90000 : 20000)]),
    });
    if (!response.ok) throw new Error('Cloud-Konten konnten nicht geladen werden.');
    return response.json();
  }
}
