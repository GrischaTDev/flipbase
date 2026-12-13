import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import {
  LucidePlus,
  LucideUserPlus,
  LucideLockKeyhole,
  LucideDynamicIcon,
  LucideCheck,
  LucideMinus,
} from '@lucide/angular';
import { AuthService } from '../../../core/services/auth.service';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CardComponent } from '../../../shared/components/card/card.component';
import { CustomSearchInputComponent } from '../../../shared/components/custom-search-input/custom-search-input.component';
import { PageHeaderComponent } from '../../../shared/components/page-header/page-header.component';
import { CommunityApiService } from '../../community/community-api.service';
import { CommunityRoleBadgeComponent } from '../../community/chat/community-role-badge.component';
import { TeamDialogComponent } from './team-dialog.component';
import {
  eventLabels,
  eventRole,
  permissionLabels,
  permissions,
  type TeamDialog,
  type TeamDirectory,
} from './team-roles';

@Component({
  selector: 'app-platform-team',
  templateUrl: './platform-team.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    LucideDynamicIcon,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    CustomSearchInputComponent,
    PageHeaderComponent,
    CommunityRoleBadgeComponent,
    TeamDialogComponent,
  ],
  host: { class: 'flex min-w-0 flex-col gap-4 text-fb-text-primary' },
})
export class PlatformTeamComponent {
  private readonly auth = inject(AuthService);
  private readonly api = inject(CommunityApiService);
  private readonly destroy = inject(DestroyRef);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap, { requireSync: true });
  protected readonly user = computed(() => this.auth.currentUser()?.id);
  protected readonly section = computed(() => this.params().get('section'));
  protected readonly title = computed(() =>
    this.section() === 'roles' ? 'Rollen' : this.section() === 'log' ? 'Protokoll' : 'Mitglieder',
  );
  protected readonly icons = {
    plus: LucidePlus,
    invite: LucideUserPlus,
    lock: LucideLockKeyhole,
    check: LucideCheck,
    minus: LucideMinus,
  };
  protected readonly eventLabels = eventLabels;
  protected readonly eventRole = eventRole;
  protected readonly permissions = permissions;
  protected readonly labels = permissionLabels;
  protected readonly directory = signal<TeamDirectory | null>(null);
  protected readonly owner = computed(() => this.directory()?.ownerId === this.user());
  protected readonly failed = signal(false);
  protected readonly query = signal('');
  protected readonly selected = signal<number | null>(null);
  protected readonly dialog = signal<TeamDialog | null>(null);
  private sequence = 0;
  protected readonly roles = computed(() => {
    const team = this.directory();
    if (!team) return [];
    const roles = team.roles.map((role) => ({
      ...role,
      protected: false,
      count: team.members.filter(
        (m) => m.roleId === role.id && !m.invitationId && m.userId !== team.ownerId,
      ).length,
    }));
    const admin = roles.find((role) => role.code === 'admin');
    // Die geschützte Eigentümerzuordnung ist keine vergebbare Rolle.
    return admin && team.ownerId
      ? [{ ...admin, id: 0, protected: true, name: 'Super-Admin', count: 1 }, ...roles]
      : roles;
  });
  protected readonly role = computed(
    () => this.roles().find((role) => role.id === this.selected()) ?? this.roles()[0],
  );
  protected readonly active = computed(
    () => this.directory()?.members.filter((m) => !m.invitationId).length ?? 0,
  );
  protected readonly members = computed(() => {
    const term = this.query().trim().toLowerCase();
    return (
      this.directory()
        ?.members.map((member) => {
          const role = this.roles().find((r) => r.id === member.roleId);
          const owner = this.directory()?.ownerId === member.userId;
          const editable =
            !!this.directory()?.ownerId &&
            !owner &&
            member.userId !== this.user() &&
            (role?.code !== 'admin' || this.owner());
          return { ...member, role, owner, editable };
        })
        .filter((m) =>
          [m.email, m.name, m.owner ? 'Super-Admin' : m.role?.name]
            .join(' ')
            .toLowerCase()
            .includes(term),
        ) ?? []
    );
  });
  constructor() {
    effect(() => {
      this.section();
      this.dialog.set(null);
      this.query.set('');
    });
    effect(() => {
      this.user();
      this.directory.set(null);
      this.dialog.set(null);
      this.sequence++;
    });
    effect(() => {
      this.api.revision();
      if (this.user()) untracked(() => void this.reload());
    });
  }
  protected async reload() {
    const seq = ++this.sequence;
    try {
      const next = await this.api.request<TeamDirectory>('team_directory');
      if (seq !== this.sequence || this.destroy.destroyed) return;
      this.directory.set(next);
      this.failed.set(false);
    } catch {
      if (seq !== this.sequence || this.destroy.destroyed) return;
      this.directory.set(null);
      this.dialog.set(null);
      this.failed.set(true);
    }
  }
  protected saved(roleId: number | null) {
    this.dialog.set(null);
    if (roleId) this.selected.set(roleId);
    void this.reload();
  }
}
