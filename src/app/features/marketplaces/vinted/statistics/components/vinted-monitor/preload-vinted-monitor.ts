import type { Injector } from '@angular/core';
import { PreparedReadService } from '../../../../../../core/services/prepared-read.service';
import type { PagePreparation } from '../../../../../../layout/page-preload.service';
import { VintedMonitorService } from '../../services/vinted-monitor.service';
import { vintedPreparedReadKeys } from '../../../services/vinted-prepared-read-keys';

/** Ohne die aktuellen Tageswerte spränge die Seite vom mitgelieferten Archivstand auf neue Zahlen. */
export async function preloadVintedMonitor(
  injector: Injector,
  { isCurrent }: PagePreparation,
): Promise<void> {
  await injector
    .get(PreparedReadService)
    .prepare(
      vintedPreparedReadKeys.moderationArchive(),
      () => injector.get(VintedMonitorService).archive(new AbortController().signal),
      isCurrent,
    );
}
