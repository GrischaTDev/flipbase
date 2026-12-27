import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { LucideBookmarkPlus } from '@lucide/angular';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../../../../shared/components/toast/toast.service';
import type {
  RelistBackgroundTemplate,
  RelistBackgroundTemplateSettings,
} from '../../models/relist-photo-background-style';
import { VintedBackgroundTemplateService } from '../../services/vinted-background-template.service';

@Component({
  selector: 'app-vinted-background-templates',
  imports: [ButtonComponent, CustomSelectComponent, TextFieldComponent],
  templateUrl: './vinted-background-templates.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedBackgroundTemplatesComponent {
  readonly workspaceId = input<string | null>(null);
  readonly settings = input<RelistBackgroundTemplateSettings | null>(null);
  readonly locked = input(false);
  readonly templateSelected = output<RelistBackgroundTemplateSettings>();

  private readonly service = inject(VintedBackgroundTemplateService);
  private readonly toast = inject(ToastService);
  private readonly templates = signal<readonly RelistBackgroundTemplate[]>([]);
  private readonly selectedId = signal<number | null>(null);
  private readonly saveToggle = viewChild('saveToggle', { read: ElementRef<HTMLElement> });
  private scope: AbortSignal | undefined;

  protected readonly saveIcon = LucideBookmarkPlus;
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly saveOpen = signal(false);
  protected readonly name = signal('');
  protected readonly loadError = signal('');
  protected readonly saveError = signal('');
  protected readonly options = computed(() =>
    this.templates().map(({ id, name }) => ({ value: id, label: name })),
  );
  protected readonly selectedValue = computed(() => {
    const settings = this.settings();
    const selected = this.templates().find(({ id }) => id === this.selectedId());
    return settings &&
      selected &&
      settings.style === selected.style &&
      settings.pattern === selected.pattern &&
      settings.description.trim() === selected.description
      ? selected.id
      : null;
  });
  protected readonly canSave = computed(() => {
    const name = this.name().trim();
    return (
      !!this.settings() &&
      !!name &&
      name.length <= 80 &&
      !this.locked() &&
      !this.saving() &&
      !this.loading()
    );
  });

  constructor() {
    effect((onCleanup) => {
      const workspaceId = this.workspaceId();
      const controller = new AbortController();
      onCleanup(() => controller.abort());
      this.scope = controller.signal;
      this.templates.set([]);
      this.selectedId.set(null);
      this.saveOpen.set(false);
      this.name.set('');
      this.loading.set(false);
      this.saving.set(false);
      this.loadError.set('');
      this.saveError.set('');
      if (workspaceId) void this.load(workspaceId, controller.signal);
    });
  }

  protected selectTemplate(id: number | null): void {
    if (this.locked() || this.saving()) return;
    const template = this.templates().find((item) => item.id === id);
    if (!template) return;
    this.selectedId.set(template.id);
    this.templateSelected.emit({
      style: template.style,
      pattern: template.pattern,
      description: template.description,
    });
  }

  protected toggleSave(): void {
    if (this.saveOpen()) {
      this.closeSave();
    } else {
      this.saveOpen.set(true);
    }
  }

  protected closeSave(): void {
    this.saveOpen.set(false);
    this.name.set('');
    this.saveError.set('');
    this.saveToggle()?.nativeElement.querySelector('button')?.focus();
  }

  protected updateName(value: string): void {
    this.name.set(value);
    this.saveError.set('');
  }

  protected reload(): void {
    const workspaceId = this.workspaceId();
    if (workspaceId && this.scope && !this.loading() && !this.saving()) {
      void this.load(workspaceId, this.scope);
    }
  }

  protected async save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const workspaceId = this.workspaceId();
    const settings = this.settings();
    const scope = this.scope;
    if (!workspaceId || !settings || !scope || !this.canSave()) return;

    this.saving.set(true);
    this.saveError.set('');
    try {
      const template = await this.service.saveTemplate(workspaceId, {
        ...settings,
        name: this.name(),
      });
      if (scope.aborted) return;
      this.templates.update((templates) =>
        [...templates, template].sort((a, b) => a.name.localeCompare(b.name, 'de')),
      );
      this.selectedId.set(template.id);
      this.saving.set(false);
      this.closeSave();
      this.toast.success('Hintergrundvorlage gespeichert.');
    } catch (error) {
      if (!scope.aborted) {
        this.saveError.set(
          error instanceof Error
            ? error.message
            : 'Die Hintergrundvorlage konnte nicht gespeichert werden.',
        );
      }
    } finally {
      if (!scope.aborted) this.saving.set(false);
    }
  }

  private async load(workspaceId: string, scope: AbortSignal): Promise<void> {
    this.loading.set(true);
    this.loadError.set('');
    try {
      const templates = await this.service.listTemplates(workspaceId, scope);
      if (!scope.aborted) this.templates.set(templates);
    } catch {
      if (!scope.aborted)
        this.loadError.set('Die Hintergrundvorlagen konnten nicht geladen werden.');
    } finally {
      if (!scope.aborted) this.loading.set(false);
    }
  }
}
