import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  input,
  resource,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { LucideCookie } from '@lucide/angular';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { readLegalDocument } from './models/legal-document';
import { flipbaseLegalDocuments } from '../../core/models/flipbase-legal-documents';

@Component({
  selector: 'app-legal-document',
  imports: [ButtonComponent, RouterLink],
  templateUrl: './legal-document.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LegalDocumentComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly fragment = toSignal(inject(ActivatedRoute).fragment);
  readonly document = input.required<(typeof flipbaseLegalDocuments)[number]>();
  readonly cookieIcon = LucideCookie;
  readonly documentText = resource({
    params: this.document,
    loader: async ({ params, abortSignal }) => {
      const response = await fetch(`/legal/${params.slug}/index.html`, {
        signal: abortSignal,
        redirect: 'error',
      });
      if (!response.ok) throw new Error('Dokument nicht verfügbar.');
      return readLegalDocument(await response.text(), params.url);
    },
  });

  constructor() {
    afterRenderEffect(() => {
      if (!this.documentText.hasValue()) return;
      const fragment = this.fragment();
      const container = this.host.nativeElement;
      const heading = Array.from(container.querySelectorAll('h4')).find(
        (item) => item.id === fragment,
      );
      const target = heading ?? container.querySelector('h3');
      if (heading || !document.activeElement?.matches('[aria-expanded="true"]')) {
        target?.focus({ preventScroll: true });
      }
      target?.scrollIntoView({ block: heading ? 'start' : 'nearest' });
    });
  }
}
