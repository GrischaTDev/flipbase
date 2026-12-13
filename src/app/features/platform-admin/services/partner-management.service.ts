import { Injectable, inject, signal } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import { ToastService } from '../../../shared/components/toast/toast.service';
import type { PartnerReport } from '../models/partner-report';

@Injectable()
export class PartnerManagementService {
  private readonly client = inject(SupabaseService).client;
  private readonly toast = inject(ToastService);
  readonly report = signal<PartnerReport | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  private async request<T>(body: Record<string, unknown>) {
    const { data, error } = await this.client.functions.invoke<T>('cloud-billing/partners', {
      body,
    });
    if (error || !data) {
      if (error?.context instanceof Response && error.context.status === 409) {
        const result = await error.context.json().catch(() => null);
        if (typeof result?.message === 'string') throw new Error(result.message);
      }
      throw new Error(
        'Die Anfrage konnte nicht abgeschlossen werden. Bitte aktualisiere die Übersicht.',
      );
    }
    return data;
  }
  async reload() {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      this.report.set(await this.request<PartnerReport>({ operation: 'report' }));
      this.error.set('');
    } catch {
      this.error.set('Übersicht konnte nicht geladen werden.');
      this.report.set(null);
    } finally {
      this.busy.set(false);
    }
  }
  async save(body: Record<string, unknown>, message: string) {
    if (this.busy()) return false;
    this.busy.set(true);
    try {
      await this.request(body);
      this.toast.success(message);
    } catch (error) {
      this.toast.error(error instanceof Error ? error.message : 'Bitte versuche es erneut.');
      return false;
    } finally {
      this.busy.set(false);
    }
    await this.reload();
    return true;
  }
}
