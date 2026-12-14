import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  resource,
  signal,
} from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Router } from '@angular/router';
import { SupabaseService } from '../../../core/services/supabase.service';
import { accountSubscriptionStatus } from '../../subscriptions/account-subscription-status';
import { AuthService } from '../../../core/services/auth.service';
import { WorkspaceAccessService } from '../../../core/services/workspace-access.service';
import { CommunityApiService } from '../../community/community-api.service';
import { ButtonComponent } from '../../../shared/components/button/button.component';

import {
  SegmentedChoiceComponent,
  type SegmentedChoiceOption,
} from '../../../shared/components/segmented-choice/segmented-choice.component';
@Component({
  selector: 'app-beta-ended',
  imports: [SegmentedChoiceComponent, ButtonComponent, TranslatePipe],
  templateUrl: './beta-ended.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BetaEndedComponent {
  readonly teamAccess = inject(CommunityApiService).teamAccess;
  readonly access = inject(WorkspaceAccessService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);
  readonly languageOptions: readonly SegmentedChoiceOption<string>[] = [
    { value: 'de', label: 'DE' },
    { value: 'en', label: 'EN' },
  ];
  readonly currentLanguage = signal(this.translate.currentLang() || 'de');
  readonly ended = computed(() =>
    this.access.access().some((row) => row.access_status === 'ended'),
  );
  private readonly client = inject(SupabaseService).client;
  readonly renewal = resource({
    params: () => (this.access.expired() ? this.auth.currentUser()?.id : undefined),
    loader: () => accountSubscriptionStatus(this.client),
  });
  readonly offer = computed(() => {
    const status = this.renewal.hasValue() ? this.renewal.value() : null;
    return status?.eligible === true ? status : null;
  });
  readonly loading = signal(false);
  readonly message = signal<string | null>(null);

  switchLanguage(language: string): void {
    this.currentLanguage.set(language);
    this.translate.use(language);
  }

  async retry(): Promise<void> {
    if (this.loading()) return;
    this.loading.set(true);
    this.message.set(null);
    try {
      const rows = await this.access.refresh();
      if (rows.some((row) => row.access_status === 'active'))
        await this.router.navigate(['/dashboard']);
      else {
        this.renewal.reload();
        this.message.set('BETA.NO_ACCESS');
      }
    } catch {
      this.message.set('BETA.CHECK_FAILED');
    } finally {
      this.loading.set(false);
    }
  }

  async logout(): Promise<void> {
    await this.auth.signOut();
    await this.router.navigate(['/auth/login']);
  }
}
