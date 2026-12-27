import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { LucideChartNoAxesCombined as ChartNoAxesCombined } from '@lucide/angular';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { PageHeaderComponent } from '../../../../shared/components/page-header/page-header.component';
import {
  PlatformUser,
  PlatformUserActionType,
  PlatformUserRecentAction,
} from '../../models/platform-user.model';
import { loadUserUsage, userUsageKey, type UserUsage } from '../../services/platform-page-reads';
import { PlatformUserService } from '../../services/platform-user.service';

@Component({
  selector: 'app-platform-user-usage',
  imports: [CardComponent, DatePipe, PageHeaderComponent],
  templateUrl: './platform-user-usage.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformUserUsageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly service = inject(PlatformUserService);
  private readonly prepared = inject(PreparedReadService);

  readonly usageIcon = ChartNoAxesCombined;
  readonly user = signal<PlatformUser | null>(null);
  readonly actions = signal<readonly PlatformUserRecentAction[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);

  ngOnInit(): void {
    void this.load();
  }

  actionLabel(eventType: PlatformUserActionType): string {
    switch (eventType) {
      case 'purchase_draft_created':
        return 'Einkaufsentwurf angelegt';
      case 'purchase_finalized':
        return 'Einkauf abgeschlossen';
      case 'sale_recorded':
        return 'Verkauf erfasst';
    }
  }

  private async load(): Promise<void> {
    const userId = this.route.snapshot.paramMap.get('userId');
    if (!userId) {
      this.error.set('Nutzer nicht gefunden.');
      this.loading.set(false);
      return;
    }

    const key = userUsageKey(userId);
    const prepared = this.prepared.take<UserUsage | null>(key);
    if (prepared) {
      this.show(prepared.value);
      this.loading.set(false);
      return;
    }
    try {
      this.show(await this.prepared.read(key, () => loadUserUsage(this.service, userId)));
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.loading.set(false);
    }
  }

  private show(usage: UserUsage | null): void {
    if (!usage) {
      this.error.set('Nutzer nicht gefunden.');
      return;
    }
    this.user.set(usage.user);
    this.actions.set(usage.actions);
  }
}
