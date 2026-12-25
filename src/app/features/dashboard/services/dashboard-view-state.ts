import { Injectable, inject, linkedSignal } from '@angular/core';
import { readContext, workspaceValue } from '../../../core/services/pending-read';
import { WorkspaceService } from '../../../core/services/workspace.service';
import type { OverviewMetric } from '../dashboard.component';

@Injectable({ providedIn: 'root' })
export class DashboardViewState {
  private readonly workspace = inject(WorkspaceService);
  readonly recentSalesPage = linkedSignal(() => {
    readContext(this.workspace);
    return 1;
  });
  readonly metric = workspaceValue<OverviewMetric['key']>(this.workspace, 'revenue');
}
