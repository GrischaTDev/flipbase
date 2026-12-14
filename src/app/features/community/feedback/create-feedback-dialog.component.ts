import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { CommunityApiService } from '../community-api.service';
import type { CommunityPage, FeedbackKind, FeedbackPost } from '../community-contracts';

@Component({
  selector: 'app-create-feedback-dialog',
  imports: [
    ButtonComponent,
    CustomSelectComponent,
    ModalShellComponent,
    ReactiveFormsModule,
    TextFieldComponent,
  ],
  templateUrl: './create-feedback-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CreateFeedbackDialogComponent {
  private readonly api = inject(CommunityApiService);
  private readonly toast = inject(ToastService);
  readonly initialKind = input.required<FeedbackKind>();
  readonly closed = output<void>();
  readonly created = output<number>();
  readonly similar = output<number>();
  protected readonly busy = signal(false);
  protected readonly kinds = [
    { value: 'idea', label: 'Idee' },
    { value: 'bug', label: 'Bug' },
  ];
  protected readonly suggestions = signal<FeedbackPost[]>([]);
  protected readonly showSuggestions = signal(true);
  private readonly builder = inject(FormBuilder).nonNullable;
  protected readonly form = this.builder.group({
    title: ['', [Validators.required, Validators.maxLength(100), Validators.pattern(/\S/)]],
    kind: this.builder.control<FeedbackKind>('idea', Validators.required),
    body: ['', [Validators.required, Validators.maxLength(2000), Validators.pattern(/\S/)]],
  });
  private readonly title = toSignal(this.form.controls.title.valueChanges, { initialValue: '' });
  private readonly kind = toSignal(this.form.controls.kind.valueChanges, { initialValue: 'idea' });

  constructor() {
    effect(() => this.form.controls.kind.setValue(this.initialKind()));
    effect((cleanup) => {
      const title = this.title().trim();
      const kind = this.kind();
      const query = title
        .split(/\s+/)
        .filter((word) => word.length >= 4)
        .sort((a, b) => b.length - a.length)[0];
      this.suggestions.set([]);
      if (!query) return;
      this.showSuggestions.set(true);
      let stale = false;
      const timer = setTimeout(async () => {
        try {
          const result = await this.api.request<CommunityPage<FeedbackPost>>('feedback_list', {
            admin: false,
            query,
            kind,
            sort: 'votes',
            offset: 0,
          });
          if (!stale) this.suggestions.set(result.items.slice(0, 3));
        } catch {
          // Die optionale Ähnlichkeitssuche darf einen neuen Beitrag nicht verhindern.
        }
      }, 220);
      cleanup(() => {
        stale = true;
        clearTimeout(timer);
      });
    });
  }
  protected dismissSuggestions(event: Event) {
    if (!this.showSuggestions() || !this.suggestions().length) return;
    event.stopPropagation();
    event.preventDefault();
    this.showSuggestions.set(false);
  }
  protected async submit() {
    if (this.busy() || this.form.invalid) return;
    const { title, kind, body } = this.form.getRawValue();
    this.busy.set(true);
    try {
      const id = await this.api.request<number>('feedback_create', {
        admin: false,
        title: title.trim(),
        kind,
        body: body.trim(),
      });
      this.toast.success('Beitrag veröffentlicht.');
      this.created.emit(id);
    } catch (error) {
      this.toast.error(
        'Beitrag konnte nicht veröffentlicht werden.',
        error instanceof Error ? error.message : 'Bitte versuche es erneut.',
      );
    } finally {
      this.busy.set(false);
    }
  }
}
