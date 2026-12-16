import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { LucideCircle, LucideCircleCheck, LucideUserMinus } from '@lucide/angular';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomCheckboxComponent } from '../../../shared/components/custom-checkbox/custom-checkbox.component';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { DataTableComponent } from '../../../shared/components/data-table/data-table.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { CommunityApiService } from '../../community/community-api.service';
import {
  permissions,
  permissionLabels,
  type Permission,
  type TeamAccount,
  type TeamDialog,
  type TeamDirectory,
} from './team-roles';

type InviteCandidate = TeamAccount & { total: number };

@Component({
  selector: 'app-team-dialog',
  templateUrl: './team-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    ReactiveFormsModule,
    ButtonComponent,
    CustomCheckboxComponent,
    CustomSelectComponent,
    DataTableComponent,
    ModalShellComponent,
    TextFieldComponent,
  ],
})
export class TeamDialogComponent {
  readonly dialog = input.required<TeamDialog>();
  readonly team = input.required<TeamDirectory>();
  readonly owner = input.required<boolean>();
  readonly closed = output<void>();
  readonly saved = output<number | null>();
  private readonly api = inject(CommunityApiService);
  private readonly toast = inject(ToastService);
  protected readonly busy = signal(false);
  protected readonly removeIcon = LucideUserMinus;
  protected readonly removing = signal(false);
  protected readonly role = computed(() => {
    const d = this.dialog();
    return d.kind === 'role' ? d.role : undefined;
  });
  protected readonly member = computed(() => {
    const d = this.dialog();
    return 'member' in d ? d.member : null;
  });
  protected readonly roleId = linkedSignal<number | null>(() => this.member()?.roleId ?? null);
  protected readonly roleOptions = computed(() =>
    this.team()
      .roles.filter((r) => this.owner() || r.code !== 'admin')
      .map((r) => ({ value: r.id, label: r.name })),
  );
  protected readonly name = new FormControl('', { nonNullable: true });
  private readonly rawName = toSignal(this.name.valueChanges, { initialValue: '' });
  protected readonly permissions = permissions;
  protected readonly labels = permissionLabels;
  protected readonly checked = linkedSignal<Permission[]>(() => this.role()?.permissions ?? []);
  protected readonly query = signal('');
  protected readonly page = linkedSignal({ source: this.query, computation: () => 1 });
  protected readonly pageSize = 4;
  protected readonly results = signal<InviteCandidate[]>([]);
  protected readonly selectedIcon = LucideCircleCheck;
  protected readonly unselectedIcon = LucideCircle;
  protected readonly account = signal<string | null>(null);
  protected readonly searching = signal(false);
  protected readonly searchError = signal<string | null>(null);
  protected readonly retry = signal(0);
  protected readonly kind = computed(() => (this.removing() ? 'remove' : this.dialog().kind));
  protected readonly titles = {
    invite: 'Mitglied einladen',
    member: 'Mitglied bearbeiten',
    cancel: 'Einladung zurückziehen',
    remove: 'Teamzugang entfernen',
    role: 'Rolle erstellen',
  };
  protected readonly actions = {
    invite: 'Einladen',
    member: 'Speichern',
    cancel: 'Zurückziehen',
    remove: 'Entfernen',
    role: 'Erstellen',
  };
  protected readonly valid = computed(() => {
    switch (this.kind()) {
      case 'member':
        return !!this.roleId() && this.roleId() !== this.member()?.roleId;
      case 'invite':
        return (
          this.roleOptions().some((role) => role.value === this.roleId()) &&
          this.results().some((person) => person.userId === this.account()) &&
          !this.team().members.some((member) => member.userId === this.account())
        );
      case 'role': {
        const name = this.rawName().trim();
        const role = this.role();
        return (
          name.length >= 2 &&
          name.length <= 40 &&
          ![
            'admin',
            'administrator',
            'hauptadmin',
            'superadmin',
            'flipbase',
            'support',
            'moderation',
            'moderator',
          ].includes(name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')) &&
          !this.team().roles.some(
            (r) => r.id !== role?.id && r.name.toLowerCase() === name.toLowerCase(),
          ) &&
          this.checked().length > 0 &&
          (name !== role?.name ||
            permissions.some(
              (key) => role.permissions.includes(key) !== this.checked().includes(key),
            ))
        );
      }
      default:
        return true;
    }
  });
  constructor() {
    effect(() => this.name.setValue(this.role()?.name ?? ''));
    effect((cleanup) => {
      if (this.kind() !== 'invite') return;
      const query = this.query().trim();
      const offset = (this.page() - 1) * this.pageSize;
      this.retry();
      this.account.set(null);
      this.results.set([]);
      this.searchError.set(null);
      this.searching.set(true);
      let active = true;
      const timer = setTimeout(
        async () => {
          try {
            const results = await this.api.request<InviteCandidate[]>('team_search', {
              query,
              offset,
              limit: this.pageSize,
            });
            if (!active) return;
            if (!results.length && offset) this.page.set(1);
            else this.results.set(results);
          } catch {
            if (active) this.searchError.set('Konten konnten nicht geladen werden.');
          } finally {
            if (active) this.searching.set(false);
          }
        },
        query && !offset ? 300 : 0,
      );
      cleanup(() => {
        active = false;
        clearTimeout(timer);
      });
    });
  }
  protected toggle(key: Permission, value: boolean) {
    this.checked.update((items) =>
      value ? [...items, key] : items.filter((item) => item !== key),
    );
  }
  protected async save() {
    if (this.busy() || !this.valid()) return;
    this.busy.set(true);
    const member = this.member();
    const kind = this.kind();
    const operation = {
      invite: 'team_invite',
      member: 'team_change',
      remove: 'team_remove',
      cancel: 'team_cancel',
      role: 'team_save_role',
    }[kind];
    const payload =
      kind === 'role'
        ? { id: this.role()?.id, name: this.rawName().trim(), permissions: this.checked() }
        : {
            userId: member?.userId ?? this.account(),
            roleId: this.roleId(),
            previousId: member?.roleId,
            id: member?.invitationId,
          };
    try {
      await this.api.request(operation, payload);
      this.toast.success(
        {
          invite: 'Einladung gesendet.',
          member: 'Rolle geändert.',
          remove: 'Teamzugang entfernt.',
          cancel: 'Einladung zurückgezogen.',
          role: 'Rolle gespeichert.',
        }[kind],
      );
      this.saved.emit(this.role()?.id ?? null);
    } catch (error) {
      this.toast.error(error instanceof Error ? error.message : 'Änderung fehlgeschlagen.');
    } finally {
      this.busy.set(false);
    }
  }
}
