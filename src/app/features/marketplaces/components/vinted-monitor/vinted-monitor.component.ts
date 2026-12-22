import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { LucideUsers, LucideDynamicIcon } from '@lucide/angular';
import { AuthService } from '../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { VintedMonitorService } from '../../services/vinted-monitor.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { PageHeaderComponent } from '../../../../shared/components/page-header/page-header.component';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { VintedModerationComponent } from './vinted-moderation.component';
import { categories, continuousDays, date, feedback } from './vinted-monitor';
import { snapshot } from './vinted-dsa-snapshot';

@Component({
  selector: 'app-vinted-monitor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './vinted-monitor.component.html',
  imports: [
    PageHeaderComponent,
    LucideDynamicIcon,
    ButtonComponent,
    CardComponent,
    CustomSelectComponent,
    VintedModerationComponent,
  ],
})
export class VintedMonitorComponent {
  private readonly monitor = inject(VintedMonitorService);
  private readonly workspace = inject(WorkspaceService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  private readonly scope = computed(() => {
    const user = this.auth.currentUser()?.id;
    const workspace = this.workspace.currentWorkspace();
    return user && workspace && !workspace.archived_at ? { user, id: workspace.id } : undefined;
  });
  readonly categories = categories;
  readonly date = date;
  readonly users = LucideUsers;
  readonly reports = resource({
    params: this.scope,
    loader: ({ params, abortSignal }) => this.monitor.feedback(params.id, undefined, abortSignal),
  });
  readonly summary = computed(() => feedback(this.reports.hasValue() ? this.reports.value() : []));
  readonly selected = linkedSignal({
    source: () => this.summary().mine,
    computation: (mine) => mine ?? null,
  });
  readonly saving = signal(false);
  readonly archive = resource({
    loader: ({ abortSignal }) => this.monitor.archive(abortSignal),
  });
  readonly days = computed(() =>
    continuousDays([...snapshot, ...(this.archive.hasValue() ? this.archive.value() : [])]),
  );
  readonly latest = computed(() => this.days()[this.days().length - 1]);
  readonly issues = computed(() => this.summary().issues.filter((issue) => issue.count));
  readonly canSend = computed(
    () =>
      !!this.scope() &&
      !!this.selected() &&
      this.selected() !== this.summary().mine &&
      !this.saving() &&
      !this.reports.isLoading(),
  );

  constructor() {
    const timer = setInterval(() => {
      if (!document.hidden && !this.saving() && this.selected() === (this.summary().mine ?? null))
        this.reports.reload();
    }, 60000);
    this.destroy.onDestroy(() => clearInterval(timer));
  }

  async submit() {
    const scope = this.scope(),
      category = this.selected();
    if (!scope || !category || !this.canSend()) return;
    this.saving.set(true);
    try {
      const data = await this.monitor.feedback(scope.id, category);
      if (this.destroy.destroyed || this.scope() !== scope) return;
      this.reports.set(data);
      this.toast.success('Deine Rückmeldung wurde gespeichert.');
    } catch {
      if (!this.destroy.destroyed && this.scope() === scope)
        this.toast.error('Rückmeldung konnte nicht gespeichert werden.');
    } finally {
      this.saving.set(false);
    }
  }
}
