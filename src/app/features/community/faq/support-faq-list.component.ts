import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  resource,
  signal,
  type ResourceStreamItem,
} from '@angular/core';
import { LucideChevronDown, LucideDynamicIcon, LucidePencil } from '@lucide/angular';
import { PreparedReadService } from '../../../core/services/prepared-read.service';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomSearchInputComponent } from '../../../shared/components/custom-search-input/custom-search-input.component';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { LoadingIndicatorComponent } from '../../../shared/components/loading-indicator/loading-indicator.component';
import { SUPPORT_FAQ_KEY, SupportFaqService, type SupportFaq } from './support-faq.service';

@Component({
  selector: 'app-support-faq-list',
  imports: [
    ButtonComponent,
    CustomSearchInputComponent,
    CustomSelectComponent,
    LoadingIndicatorComponent,
    LucideDynamicIcon,
  ],
  templateUrl: './support-faq-list.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0 @container' },
})
export class SupportFaqListComponent {
  private readonly service = inject(SupportFaqService);
  private readonly prepared = inject(PreparedReadService);
  readonly management = input(false);
  readonly edit = output<SupportFaq>();
  protected readonly expandIcon = LucideChevronDown;
  protected readonly editIcon = LucidePencil;
  protected readonly query = signal('');
  readonly category = signal<string | null>('');
  protected readonly entries = resource({
    stream: () => {
      const shown = (value: SupportFaq[]) => signal<ResourceStreamItem<SupportFaq[]>>({ value });
      const prepared = this.prepared.take<SupportFaq[]>(SUPPORT_FAQ_KEY);
      return prepared
        ? shown(prepared.value)
        : this.prepared.read(SUPPORT_FAQ_KEY, () => this.service.list()).then(shown);
    },
  });
  readonly ready = computed(() => this.entries.hasValue());
  protected readonly items = computed(() => (this.entries.hasValue() ? this.entries.value() : []));
  readonly categories = computed(() =>
    [...new Set(this.items().map((item) => item.category))].sort((a, b) =>
      a.localeCompare(b, 'de'),
    ),
  );
  protected readonly filters = computed(() => [
    { value: '', label: 'Alle Kategorien' },
    ...this.categories().map((value) => ({ value, label: value })),
  ]);
  protected readonly groups = computed(() => {
    const words = this.query().trim().toLocaleLowerCase('de').split(/\s+/);
    const category = this.category();
    const matches = this.items()
      .filter((item) => {
        if (category && item.category !== category) return false;
        const text = [item.category, item.question, item.answer].join(' ').toLocaleLowerCase('de');
        return words.every((word) => text.includes(word));
      })
      .sort((a, b) => a.position - b.position || a.question.localeCompare(b.question, 'de'));
    return this.categories()
      .map((name) => ({ name, entries: matches.filter((item) => item.category === name) }))
      .filter((group) => group.entries.length);
  });

  saved(item: SupportFaq) {
    this.entries.update((items) => [...(items ?? []).filter((row) => row.id !== item.id), item]);
    this.query.set('');
    if (this.category()) this.category.set(item.category);
  }
}
