import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  resource,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { LucideCookie } from '@lucide/angular';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { LegalDocumentTextService } from './legal-document-text.service';
import { flipbaseLegalDocuments } from '../../core/models/flipbase-legal-documents';

@Component({
  selector: 'app-legal-document',
  imports: [ButtonComponent, RouterLink],
  templateUrl: './legal-document.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LegalDocumentComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly texts = inject(LegalDocumentTextService);
  private readonly fragment = toSignal(inject(ActivatedRoute).fragment);
  readonly document = input.required<(typeof flipbaseLegalDocuments)[number]>();
  readonly cookieIcon = LucideCookie;
  readonly documentText = resource({
    params: this.document,
    loader: ({ params, abortSignal }) => this.texts.load(params, abortSignal),
  });
  readonly blocks = computed(() =>
    this.documentText.hasValue()
      ? this.documentText.value()
      : this.texts.known(this.document().slug),
  );

  constructor() {
    afterRenderEffect(() => {
      if (!this.blocks()) return;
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
