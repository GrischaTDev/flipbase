import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import {
  LucideBot as Bot,
  LucideRotateCcw as RotateCcw,
  LucideSave as Save,
} from '@lucide/angular';
import { map } from 'rxjs';
import { aiSystemPromptPageBySlug } from '../../../../core/config/ai-system-prompt-pages';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { MobileSaveBarComponent } from '../../../../shared/components/mobile-save-bar/mobile-save-bar.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { PageHeaderComponent } from '../../../../shared/components/page-header/page-header.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import {
  AI_SYSTEM_PROMPT_MAX_LENGTH,
  AiSystemPrompt,
  AiSystemPromptService,
} from '../../services/ai-system-prompt.service';
import { SYSTEM_PROMPTS_KEY } from '../../services/platform-page-reads';

/** Bearbeitet einen KI-Systemprompt; ohne eigene Fassung gilt der Standard aus dem Code. */
@Component({
  selector: 'app-ai-system-prompt',
  imports: [
    DatePipe,
    BadgeComponent,
    ButtonComponent,
    MobileSaveBarComponent,
    CardComponent,
    PageHeaderComponent,
    TextFieldComponent,
  ],
  templateUrl: './ai-system-prompt.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AiSystemPromptComponent {
  private readonly prompts = inject(AiSystemPromptService);
  private readonly prepared = inject(PreparedReadService);
  private readonly toast = inject(ToastService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly slug = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((params) => params.get('prompt'))),
    { initialValue: null },
  );

  readonly botIcon = Bot;
  readonly saveIcon = Save;
  readonly resetIcon = RotateCcw;
  readonly maxLength = AI_SYSTEM_PROMPT_MAX_LENGTH;

  readonly page = computed(() => aiSystemPromptPageBySlug(this.slug()));
  readonly entries = signal<AiSystemPrompt[]>([]);
  readonly entry = computed(() => {
    const key = this.page()?.key;
    return this.entries().find((prompt) => prompt.key === key) ?? null;
  });
  readonly draft = signal('');
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);

  readonly storedText = computed(() => {
    const entry = this.entry();
    return entry ? (entry.customText ?? entry.defaultText) : '';
  });
  readonly customized = computed(() => this.entry()?.customText != null);
  readonly dirty = computed(() => this.entry() !== null && this.draft() !== this.storedText());
  readonly draftError = computed(() =>
    this.dirty() && !this.draft().trim() ? 'Der Prompt darf nicht leer sein.' : null,
  );

  constructor() {
    const prepared = this.prepared.take<AiSystemPrompt[]>(SYSTEM_PROMPTS_KEY);
    if (prepared) this.entries.set(prepared.value);
    else void this.load();
    // Beim Wechsel zwischen den Unterpunkten den Text des neuen Prompts zeigen.
    effect(() => this.draft.set(this.storedText()));
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      this.entries.set(await this.prepared.read(SYSTEM_PROMPTS_KEY, () => this.prompts.list()));
    } catch {
      this.error.set('Die Systemprompts konnten nicht geladen werden.');
    } finally {
      this.loading.set(false);
    }
  }

  async save(): Promise<void> {
    const entry = this.entry();
    const content = this.draft();
    if (!entry || !this.dirty() || this.draftError() || this.saving()) return;
    this.saving.set(true);
    try {
      await this.prompts.save(entry.key, content);
      this.entries.set(await this.prompts.list());
      this.toast.success('Systemprompt gespeichert');
    } catch {
      this.toast.error('Systemprompt nicht gespeichert');
    } finally {
      this.saving.set(false);
    }
  }

  async restoreDefault(): Promise<void> {
    const entry = this.entry();
    if (!entry || !this.customized() || this.saving()) return;
    const confirmed = await this.confirmDialog.ask({
      title: 'Standard wiederherstellen?',
      text: 'Deine eigene Fassung wird gelöscht. Danach nutzt die KI wieder den Standardtext.',
      confirmLabel: 'Standard wiederherstellen',
      destructive: true,
    });
    if (!confirmed) return;
    this.saving.set(true);
    try {
      await this.prompts.reset(entry.key);
      this.entries.set(await this.prompts.list());
      this.toast.success('Standard wiederhergestellt');
    } catch {
      this.toast.error('Standard nicht wiederhergestellt');
    } finally {
      this.saving.set(false);
    }
  }
}
