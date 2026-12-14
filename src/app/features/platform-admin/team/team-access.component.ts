import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CardComponent } from '../../../shared/components/card/card.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { CommunityApiService, type CommunityOverview } from '../../community/community-api.service';
import { permissionLabels, type Invitation } from './team-roles';

@Component({
  selector: 'app-team-access',
  templateUrl: './team-access.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, DatePipe],
  host: { class: 'grid min-h-dvh place-items-center bg-fb-bg p-4 text-fb-text-primary' },
})
export class TeamAccessComponent {
  private readonly api = inject(CommunityApiService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  protected readonly invitation = signal<Invitation | null>(null);
  protected readonly overview = signal<CommunityOverview | null>(null);
  protected readonly labels = permissionLabels;
  protected readonly busy = signal(false);
  protected readonly failed = signal(false);
  private seq = 0;
  constructor() {
    const account = computed(() => this.auth.currentUser()?.id);
    effect(() => {
      account();
      this.invitation.set(null);
      this.overview.set(null);
      this.seq++;
    });
    effect(() => {
      this.api.revision();
      if (account()) untracked(() => void this.reload());
    });
  }
  protected async reload() {
    const seq = ++this.seq;
    try {
      const [overview, invitation] = await Promise.all([
        this.api.request<CommunityOverview>('overview'),
        this.api.request<Invitation | null>('team_invitation'),
      ]);
      if (this.destroy.destroyed || this.seq !== seq) return;
      this.invitation.set(invitation);
      this.overview.set(overview);
      this.failed.set(false);
    } catch {
      if (this.seq === seq) this.failed.set(true);
    }
  }
  protected async answer(accept: boolean) {
    const invite = this.invitation();
    if (!invite || this.busy()) return;
    this.busy.set(true);
    try {
      await this.api.request(accept ? 'team_accept' : 'team_decline', { id: invite.id });
      this.invitation.set(null);
      await this.api.reload();
      await this.router.navigateByUrl(
        accept ? (invite.admin ? '/admin/team/members' : '/team/community/home') : '/dashboard',
      );
    } catch (error) {
      this.toast.error(
        error instanceof Error ? error.message : 'Die Einladung konnte nicht beantwortet werden.',
      );
      await this.reload();
    } finally {
      this.busy.set(false);
    }
  }
}
