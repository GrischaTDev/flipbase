import { ChangeDetectionStrategy, Component, DestroyRef, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { PushNavigationService } from '../../../../core/services/push-navigation.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { LoadingIndicatorComponent } from '../../../../shared/components/loading-indicator/loading-indicator.component';

/** Einstieg bei geschlossener App: führt direkt zum Ziel und zeigt nur im Fehlerfall Inhalt. */
@Component({
  selector: 'app-push-entry',
  imports: [ButtonComponent, LoadingIndicatorComponent],
  templateUrl: './push-entry.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PushEntryComponent {
  readonly navigation = inject(PushNavigationService);
  constructor() {
    const router = inject(Router);
    this.navigation.entryPageOpen.set(true);
    inject(DestroyRef).onDestroy(() => this.navigation.entryPageOpen.set(false));
    const serialized = inject(ActivatedRoute).snapshot.queryParamMap.get('context');
    if (serialized && serialized.length <= 4096) {
      try {
        this.navigation.enqueue(JSON.parse(serialized));
      } catch {
        this.navigation.message.set('Diese Benachrichtigung konnte nicht gelesen werden.');
      }
    } else this.navigation.restore();
    if (this.navigation.pending()) void this.navigation.openPending();
    else if (!this.navigation.message())
      void router.navigateByUrl('/dashboard', { replaceUrl: true });
  }
}
