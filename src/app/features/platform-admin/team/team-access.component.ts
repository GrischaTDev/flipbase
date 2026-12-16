import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { LucideUsers } from '@lucide/angular';
import { AuthService } from '../../../core/services/auth.service';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { CommunityApiService, type CommunityOverview } from '../../community/community-api.service';
import { permissionLabels, type Invitation } from './team-roles';

@Component({
  selector: 'app-team-access',
  templateUrl: './team-access.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, ModalShellComponent, DatePipe],
})
export class TeamAccessComponent {
  readonly inPlace = input(false);
  readonly closed = output<void>();
  protected readonly teamIcon = LucideUsers;
  private readonly api = inject(CommunityApiService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  protected readonly invitation = signal<Invitation | null>(null);
  protected readonly labels = permissionLabels;
  protected readonly answering = signal<'accept' | 'decline' | null>(null);
  protected readonly answerError = signal<string | null>(null);
  protected readonly failed = signal(false);
  private seq = 0;
  constructor() {
    const account = computed(() => this.auth.currentUser()?.id);
    effect(() => {
      account();
      this.invitation.set(null);
      this.answering.set(null);
      this.answerError.set(null);
      this.failed.set(false);
      this.seq++;
    });
    effect(() => {
      this.api.revision();
      if (account() && this.answering() === null) untracked(() => void this.reload());
    });
  }
  protected async reload() {
    const seq = ++this.seq;
    try {
      const [overview, invitation] = await Promise.all([
        this.inPlace() ? null : this.api.request<CommunityOverview>('overview'),
        this.api.request<Invitation | null>('team_invitation'),
      ]);
      if (this.destroy.destroyed || this.seq !== seq) return;
      if (!invitation) {
        this.api.invited.set(false);
        if (overview?.staff) {
          await this.router.navigateByUrl('/team/community/home', { replaceUrl: true });
        } else this.close();
        return;
      }
      this.invitation.set(invitation);
      this.failed.set(false);
    } catch {
      if (this.seq === seq) this.failed.set(true);
    }
  }
  protected close() {
    if (this.inPlace()) this.closed.emit();
    else void this.router.navigateByUrl('/dashboard', { replaceUrl: true });
  }
  protected async answer(accept: boolean) {
    const invite = this.invitation();
    if (!invite || this.answering() !== null) return;
    this.answerError.set(null);
    this.answering.set(accept ? 'accept' : 'decline');
    this.seq++;
    try {
      await this.api.request(accept ? 'team_accept' : 'team_decline', { id: invite.id });
      this.api.invited.set(false);
      await this.api.reload();
      if (this.destroy.destroyed || this.invitation() !== invite) return;
      if (!accept) return this.close();
      if (this.inPlace()) this.closed.emit();
      await this.router.navigateByUrl(
        invite.admin ? '/admin/team/members' : '/team/community/home',
        {
          replaceUrl: !this.inPlace(),
        },
      );
    } catch (error) {
      if (this.destroy.destroyed || this.invitation() !== invite) return;
      this.answerError.set(
        error instanceof Error ? error.message : 'Die Einladung konnte nicht beantwortet werden.',
      );
      this.answering.set(null);
    }
  }
}
