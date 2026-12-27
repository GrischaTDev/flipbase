import { Injectable, inject, signal } from '@angular/core';
import { PreparedReadService } from '../../../core/services/prepared-read.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import { ToastService } from '../../../shared/components/toast/toast.service';
import type { PartnerReport } from '../models/partner-report';
import { PARTNER_REPORT_KEY } from './platform-page-reads';

@Injectable()
export class PartnerManagementService {
  private readonly client = inject(SupabaseService).client;
  private readonly prepared = inject(PreparedReadService);
  private readonly toast = inject(ToastService);
  readonly report = signal<PartnerReport | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  private async request<T>(body: Record<string, unknown>) {
    const { data, error } = await this.client.functions.invoke<T>('cloud-billing/partners', {
      body,
    });
    if (error || !data) {
      if (error?.context instanceof Response) {
        switch (error.context.status) {
          case 401:
            throw new Error('Deine Anmeldung ist abgelaufen. Melde dich erneut an.');
          case 403:
            throw new Error('Dir fehlt der Zugriff auf die Kundenverwaltung.');
          case 429:
            throw new Error('Zu viele Anfragen. Versuche es in einer Minute erneut.');
        }
      }
      if (error?.context instanceof Response && error.context.status === 409) {
        const result = await error.context.json().catch(() => null);
        if (typeof result?.message === 'string') throw new Error(result.message);
      }
      throw new Error(
        body['operation'] === 'report'
          ? 'Kunden- und Partnerdaten sind derzeit nicht erreichbar.'
          : 'Die Änderung konnte nicht gespeichert werden.',
      );
    }
    return data;
  }
  loadReport() {
    return this.request<PartnerReport>({ operation: 'report' });
  }
  async reload() {
    if (this.busy()) return;
    const opening = !this.report();
    const prepared = opening ? this.prepared.take<PartnerReport>(PARTNER_REPORT_KEY) : null;
    if (prepared) {
      this.report.set(prepared.value);
      this.error.set('');
      return;
    }
    this.busy.set(true);
    try {
      const read = () => this.loadReport();
      this.report.set(await (opening ? this.prepared.read(PARTNER_REPORT_KEY, read) : read()));
      this.error.set('');
    } catch (error) {
      this.error.set(
        error instanceof Error
          ? error.message
          : 'Kunden- und Partnerdaten sind derzeit nicht erreichbar.',
      );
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
