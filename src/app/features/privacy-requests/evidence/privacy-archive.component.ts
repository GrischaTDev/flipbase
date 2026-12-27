import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { LoadingIndicatorComponent } from '../../../shared/components/loading-indicator/loading-indicator.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { PrivacyListComponent } from '../privacy-list.component';
import { PrivacyPages } from '../privacy-pages';
import { PrivacyRequestService, privacyReadKey, requestError } from '../privacy-request.service';
import { recordKinds, type ArchiveDocument, type ArchivedEvidence } from '../privacy-contracts';
import { archiveLastDay, safeEvidenceImage } from '../privacy-dates';

@Component({
  selector: 'app-privacy-archive',
  imports: [
    DatePipe,
    BadgeComponent,
    ButtonComponent,
    LoadingIndicatorComponent,
    ModalShellComponent,
    PrivacyListComponent,
  ],
  templateUrl: './privacy-archive.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PrivacyArchiveComponent {
  private readonly api = inject(PrivacyRequestService);
  private readonly destroy = inject(DestroyRef);
  protected readonly kinds = recordKinds;
  protected readonly archiveLastDay = archiveLastDay;
  protected readonly list = new PrivacyPages<ArchivedEvidence>(
    (offset) => this.api.request('archives', { offset }),
    undefined,
    privacyReadKey('archives'),
  );
  protected readonly selected = signal<ArchivedEvidence | null>(null);
  protected readonly document = signal<ArchiveDocument | null>(null);
  protected readonly shown = signal(false);
  protected readonly error = signal<string | null>(null);
  protected async open(entry: ArchivedEvidence) {
    if (this.selected()) return;
    this.selected.set(entry);
    try {
      const result = await this.api.request('document', { id: entry.id });
      if (this.destroy.destroyed || this.selected() !== entry) return;
      if (result.id !== entry.id)
        throw new Error('Das Dokument stimmt nicht mit der Archivnummer überein.');
      this.document.set({
        ...result,
        image: result.image ? safeEvidenceImage(result.image) : null,
      });
    } catch (error) {
      if (this.selected() === entry) this.error.set(requestError(error));
    }
  }
  protected close() {
    this.selected.set(null);
    this.document.set(null);
    this.shown.set(false);
    this.error.set(null);
  }
}
