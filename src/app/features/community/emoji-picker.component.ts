import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { LucideSmile, LucideArrowLeft, LucideArrowRight } from '@lucide/angular';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { CustomSearchInputComponent } from '../../shared/components/custom-search-input/custom-search-input.component';
import {
  CustomSelectComponent,
  type SelectOption,
} from '../../shared/components/custom-select/custom-select.component';
import { ModalShellComponent } from '../../shared/components/modal-shell/modal-shell.component';

interface Glyph {
  emoji: string;
  label: string;
}
interface Entry extends Glyph {
  group?: number;
  tags?: string[];
  skins?: readonly Glyph[];
}
export function findEmojis(data: readonly Entry[], query: string, category: number | null) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return data.filter((item) => {
    // Einzeln kodierte Regionalzeichen gehören in der Auswahl zu den Flaggen.
    if (!terms.length) return (item.group ?? 9) === (category ?? 0);
    const text = [item.label, item.emoji, ...(item.tags ?? [])].join(' ').toLowerCase();
    return terms.every((word) => text.includes(word));
  });
}

@Component({
  selector: 'app-emoji-picker',
  imports: [
    ButtonComponent,
    CustomSearchInputComponent,
    CustomSelectComponent,
    ModalShellComponent,
  ],
  templateUrl: './emoji-picker.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EmojiPickerComponent {
  readonly disabled = input(false);
  readonly picked = output<string>();
  protected readonly smile = LucideSmile;
  protected readonly previous = LucideArrowLeft;
  protected readonly next = LucideArrowRight;
  protected readonly visible = signal(false);
  protected readonly error = signal(false);
  protected readonly groups = signal<SelectOption<number>[]>([]);
  private readonly entries = signal<readonly Entry[]>([]);
  protected readonly category = signal<number | null>(0);
  protected readonly query = signal('');
  protected readonly page = signal(0);
  protected readonly variants = signal<readonly Glyph[] | null>(null);
  private readonly limit = 48;
  protected readonly results = computed(
    () => this.variants() ?? findEmojis(this.entries(), this.query(), this.category()),
  );
  protected readonly pages = computed(() => Math.ceil(this.results().length / this.limit));
  protected readonly shown = computed(() =>
    this.results().slice(this.limit * this.page(), this.limit * (this.page() + 1)),
  );
  protected async open() {
    this.query.set('');
    this.reset();
    this.error.set(false);
    this.visible.set(true);
    if (this.entries().length) return;
    try {
      const [data, messages] = await Promise.all([
        import('emojibase-data/de/data.json'),
        import('emojibase-data/de/messages.json'),
      ]);
      this.entries.set(data.default);
      this.groups.set(
        messages.default.groups.map((group) => ({ value: group.order, label: group.message })),
      );
    } catch {
      this.error.set(true);
    }
  }
  protected reset() {
    this.page.set(0);
    this.variants.set(null);
  }
  protected select(item: Entry) {
    if (item.skins?.length && !this.variants()) {
      this.variants.set([item, ...item.skins]);
      this.page.set(0);
      return;
    }
    this.visible.set(false);
    this.picked.emit(item.emoji);
  }
}
