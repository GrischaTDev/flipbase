import { computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { positiveId } from './privacy-contracts';
import { PrivacyRequestService } from './privacy-request.service';

/** Kontodaten ausschließlich aus dem für das Team abrufbaren Vorgang übernehmen. */
export class PrivacyCaseLink {
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap, { requireSync: true });
  private readonly api = inject(PrivacyRequestService);
  readonly id = computed(() => positiveId(this.params().get('request')));
  readonly linked = computed(() => this.params().has('request'));
  async load() {
    const request = this.params().get('request');
    if (request === null) return null;
    const id = positiveId(request);
    if (!id) throw new Error('Ungültige Nummer der Datenschutzanfrage.');
    const row = await this.api.request('get', { admin: true, id });
    if (!row.subjectId || row.id !== id)
      throw new Error('Die Anfrage ist keinem Konto zugeordnet.');
    return row;
  }
}
