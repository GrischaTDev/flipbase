import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import {
  BROWSER_POOL_LIMITS,
  type BrowserPoolMetrics,
  parseBrowserPoolMetrics,
} from '../models/browser-pool';

@Injectable({ providedIn: 'root' })
export class BrowserPoolService {
  private readonly supabase = inject(SupabaseService);

  async readPoolLimit(): Promise<number> {
    const { data, error } = await this.supabase.client
      .from('marketplace_browser_pool_settings')
      .select('max_browsers')
      .eq('id', 1)
      .single();
    if (error) throw new Error('Das aktive Browserlimit konnte nicht geladen werden.');
    const value = data?.max_browsers;
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value < BROWSER_POOL_LIMITS.min ||
      value > BROWSER_POOL_LIMITS.max
    )
      throw new Error('Ungültige Browserkapazität.');
    return value;
  }

  async setPoolLimit(maxBrowsers: number): Promise<number> {
    if (
      !Number.isInteger(maxBrowsers) ||
      maxBrowsers < BROWSER_POOL_LIMITS.min ||
      maxBrowsers > BROWSER_POOL_LIMITS.max
    )
      throw new Error('Ungültige Browserkapazität.');
    const { data, error } = await this.supabase.client.rpc('marketplace_set_browser_pool_size', {
      p_max_browsers: maxBrowsers,
    });
    if (error) throw new Error('Die Browserplätze konnten nicht gespeichert werden.');
    const saved =
      data && typeof data === 'object' && !Array.isArray(data) && 'maxBrowsers' in data
        ? (data as { maxBrowsers: unknown }).maxBrowsers
        : null;
    if (
      typeof saved !== 'number' ||
      !Number.isInteger(saved) ||
      saved < BROWSER_POOL_LIMITS.min ||
      saved > BROWSER_POOL_LIMITS.max
    )
      throw new Error('Die gespeicherten Browserplätze konnten nicht bestätigt werden.');
    return saved;
  }

  async readMetrics(): Promise<BrowserPoolMetrics> {
    const {
      data: { session },
    } = await this.supabase.client.auth.getSession();
    const token = session?.access_token;
    if (!token) throw new Error('Anmeldung für die Browser-Leistungsmessung fehlt.');
    const response = await fetch('/marketplace-browser/admin/browser-pool', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!response.ok) throw new Error('Die Browser-Leistungsdaten sind derzeit nicht erreichbar.');
    return parseBrowserPoolMetrics(await response.json());
  }
}
