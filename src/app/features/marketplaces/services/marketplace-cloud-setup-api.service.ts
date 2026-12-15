import { Injectable } from '@angular/core';
import {
  parseCloudSetupResult,
  parseCloudSetupResumeResult,
  parseCloudSetupView,
  type CloudSetupRequest,
  type CloudSetupView,
  type CloudSetupResult,
  type CloudSetupResumeRequest,
  type CloudSetupResumeResult,
} from '../models/marketplace-cloud-setup';

export const CLOUD_CAPACITY_MESSAGE = 'Aktuell ist keine weitere Cloud-Verbindung verfügbar.';
export const CLOUD_CHECK_MESSAGE =
  'Die Cloud-Verfügbarkeit konnte nicht geprüft werden. Bitte versuche es erneut.';
export const CLOUD_RESUME_PENDING_MESSAGE =
  'Die Cloud-Verbindung ist noch beschäftigt. Versuche die Anmeldung in Kürze erneut.';
export const CLOUD_RESUME_UNAVAILABLE_MESSAGE =
  'Die vorhandene Cloud-Verbindung kann gerade nicht wiederhergestellt werden. Bitte wende Dich an den Support.';
export const CLOUD_SWITCH_BLOCKED_MESSAGE =
  'Für dieses Konto läuft noch eine Aktion. Warte kurz oder beende sie und versuche den Wechsel erneut.';
export const CLOUD_SUBSCRIPTION_CHANGE_MESSAGE =
  'Der geplante Paketwechsel erlaubt keine weiteren Cloud-Konten. Hebe den Wechsel in den Aboeinstellungen auf, um die freien Plätze Deines aktuellen Pakets zu nutzen.';
export const CLOUD_PURCHASE_PENDING_MESSAGE =
  'Dein Cloud-Konto wird noch eingerichtet. Bitte versuche es in Kürze erneut.';
export const CLOUD_PURCHASE_FAILED_MESSAGE =
  'Die Cloud-Verbindung konnte nicht eingerichtet werden. Bitte wende Dich an den Support.';
export const CLOUD_IP_LIMIT_MESSAGE = 'Alle verfügbaren Cloud-Plätze sind belegt.';
export const CLOUD_PRICE_LIMIT_MESSAGE =
  'Die Einrichtung ist derzeit nicht möglich. Bitte wende dich an den Support.';

@Injectable({ providedIn: 'root' })
export class MarketplaceCloudSetupApiService {
  async available(workspaceId: string, token: string): Promise<boolean> {
    const response = await this.post('availability', { workspaceId }, token);
    if (!response.ok) throw new Error(CLOUD_CHECK_MESSAGE);
    const body: unknown = await response.json();
    if (
      !body ||
      typeof body !== 'object' ||
      !('canSetup' in body) ||
      typeof body.canSetup !== 'boolean' ||
      Object.keys(body).length !== 1
    )
      throw new Error(CLOUD_CHECK_MESSAGE);
    return body.canSetup;
  }

  async begin(request: CloudSetupRequest, token: string): Promise<CloudSetupResult> {
    let message = CLOUD_CHECK_MESSAGE;
    try {
      for (let attempt = 0; attempt < 100; attempt++) {
        const response = await this.post('begin', request, token);
        if (response.status === 409) {
          // Eine laufende Aktion des Kontos ist kein IP-Prüffehler.
          const failure: unknown = await response.json().catch(() => null);
          if (failure && typeof failure === 'object' && 'code' in failure) {
            if (failure.code === 'cloud_switch_blocked') message = CLOUD_SWITCH_BLOCKED_MESSAGE;
            else if (failure.code === 'subscription_change_blocks_setup')
              message = CLOUD_SUBSCRIPTION_CHANGE_MESSAGE;
          }
        }
        if (!response.ok) throw new Error(CLOUD_CHECK_MESSAGE);
        const result = parseCloudSetupResult(await response.json(), request);
        if (result.status !== 'purchase_pending' || attempt === 99) return result;
        await new Promise<void>((resolve) => setTimeout(resolve, 2000));
      }
      throw new Error(CLOUD_CHECK_MESSAGE);
    } catch {
      throw new Error(message);
    }
  }

  /** Bestehende Kontoverbindung prüfen; dieser Endpunkt bestellt keine neue IP. */
  async resume(request: CloudSetupResumeRequest, token: string): Promise<CloudSetupResumeResult> {
    let message = CLOUD_CHECK_MESSAGE;
    try {
      const response = await this.post('resume', request, token);
      // Ältere Worker prüfen die bestehende Cloud-Bindung beim normalen Browserstart.
      if (response.status === 404) return { status: 'normal' };
      if (response.status === 409) {
        const failure: unknown = await response.json().catch(() => null);
        if (failure && typeof failure === 'object' && 'code' in failure) {
          if (failure.code === 'cloud_switch_blocked') message = CLOUD_SWITCH_BLOCKED_MESSAGE;
          else if (failure.code === 'subscription_change_blocks_setup')
            message = CLOUD_SUBSCRIPTION_CHANGE_MESSAGE;
        }
      }
      if (!response.ok) throw new Error(message);
      return parseCloudSetupResumeResult(await response.json(), request);
    } catch {
      throw new Error(message);
    }
  }

  async action(
    setup: Pick<CloudSetupView, 'workspaceId' | 'connectionId' | 'setupId'>,
    action: 'read' | 'cancel' | 'complete',
    token: string,
  ): Promise<CloudSetupView> {
    const response = await this.post(
      `${setup.setupId}/${action}`,
      { workspaceId: setup.workspaceId, connectionId: setup.connectionId },
      token,
    );
    if (!response.ok)
      throw new Error(
        action === 'complete'
          ? 'Cloud konnte noch nicht aktiviert werden. Beende laufende lokale Aktionen und versuche den Abschluss erneut.'
          : 'Der Cloud-Einrichtungsstatus konnte nicht bestätigt werden.',
      );
    return parseCloudSetupView(await response.json(), setup);
  }

  private post(path: string, body: unknown, token: string): Promise<Response> {
    return fetch(`/marketplace-browser/cloud-setups/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      credentials: 'same-origin',
      signal: AbortSignal.timeout(90_000),
    });
  }
}
