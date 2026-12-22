import { Injectable, inject, linkedSignal } from '@angular/core';
import { PageLayoutService } from '../../../core/services/page-layout.service';
import { readContext, workspaceValue } from '../../../core/services/pending-read';
import { WorkspaceService } from '../../../core/services/workspace.service';
import type { OverviewMetric } from '../dashboard.component';

@Injectable({ providedIn: 'root' })
export class DashboardViewState {
  private readonly workspace = inject(WorkspaceService);
  private readonly layout = inject(PageLayoutService);
  readonly recentSalesPage = linkedSignal(() => {
    readContext(this.workspace);
    this.layout.newDesign();
    return 1;
  });
  readonly metric = workspaceValue<OverviewMetric['key']>(this.workspace, 'revenue');
}
