import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import {
  parseBundleScanResult,
  parseProbeResponse,
  type BundleScanResult,
  type InterfaceProbeResponse,
} from '../models/provider-interfaces';

@Injectable({ providedIn: 'root' })
export class ProviderInterfaceService {
  private readonly supabase = inject(SupabaseService);

  async probeEndpoints(endpointIds: readonly string[]): Promise<InterfaceProbeResponse> {
    const { data, error } = await this.supabase.client.functions.invoke(
      'provider-interface-probe',
      {
        body: { action: 'probe', endpointIds: [...endpointIds] },
      },
    );
    if (error) {
      throw new Error('Die Schnittstellenprüfung konnte nicht ausgeführt werden.');
    }
    return parseProbeResponse(data);
  }

  async scanWebBundles(): Promise<BundleScanResult> {
    const { data, error } = await this.supabase.client.functions.invoke(
      'provider-interface-probe',
      {
        body: { action: 'scan_web_bundles' },
      },
    );
    if (error) {
      throw new Error('Der Abgleich der öffentlichen Web-Skripte ist fehlgeschlagen.');
    }
    return parseBundleScanResult(data);
  }
}
