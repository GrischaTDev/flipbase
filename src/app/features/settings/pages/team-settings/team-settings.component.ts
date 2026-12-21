import { PageLayoutService } from '../../../../core/services/page-layout.service';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { EMPTY, Subject, catchError, map, switchMap, timer } from 'rxjs';
import {
  LucideSave,
  LucideDynamicIcon,
  LucideIdCard,
  LucideMail,
  LucideSend,
  LucideTrash2,
  LucideUser,
  LucideUserPlus,
  LucideUsers,
  LucideX,
} from '@lucide/angular';
import { SegmentedTabsComponent } from '../../../../shared/components/segmented-tabs/segmented-tabs.component';
import { SegmentedChoiceComponent } from '../../../../shared/components/segmented-choice/segmented-choice.component';
import { CustomCheckboxComponent } from '../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { TeamInvitationRole, WorkspaceTeamRole } from '../../../../core/models/flipbase.models';
import { NumberInputComponent } from '../../../../shared/components/number-input/number-input.component';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  MemberCommission,
  WorkspaceMemberService,
} from '../../../../core/services/workspace-member.service';
import { SyncStatusService } from '../../../../core/services/sync-status.service';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import {
  CustomSelectComponent,
  SelectOption,
} from '../../../../shared/components/custom-select/custom-select.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';

@Component({
  selector: 'app-team-settings',
  imports: [
    CardComponent,
    SegmentedTabsComponent,
    SegmentedChoiceComponent,
    CustomCheckboxComponent,
    NumberInputComponent,
    ReactiveFormsModule,
    LucideDynamicIcon,
    CustomSelectComponent,
    ButtonComponent,
    ModalShellComponent,
    TextFieldComponent,
  ],
  templateUrl: './team-settings.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class TeamSettingsComponent {
  readonly saveIcon = LucideSave;
  readonly memberService = inject(WorkspaceMemberService);
  private readonly dialog = inject(ConfirmDialogService);
  private readonly toast = inject(ToastService);
  private readonly syncStatus = inject(SyncStatusService);
  readonly newDesign = inject(PageLayoutService).newDesign;
  readonly usersIcon = LucideUsers;
  readonly userPlusIcon = LucideUserPlus;
  readonly mailIcon = LucideMail;
  readonly roleIcon = LucideIdCard;
  readonly sendIcon = LucideSend;
  readonly inviteMethods = [
    { value: 'internal', label: 'Flipbase-Nutzer', icon: LucideUser },
    { value: 'external', label: 'Extern', icon: LucideMail },
  ];
  readonly trashIcon = LucideTrash2;
  readonly closeIcon = LucideX;
  readonly tab = signal('members');
  readonly owner = computed(() => this.memberService.currentUserRole() === 'owner');
  readonly areas = [
    { value: 'vinted', label: 'Vinted' },
    { value: 'ebay', label: 'eBay' },
    { value: 'kleinanzeigen', label: 'Kleinanzeigen' },
    { value: 'inventory', label: 'Warenwirtschaft' },
    { value: 'finance', label: 'Finanzen und Steuern' },
  ];
  readonly roles = computed(() => [
    this.memberService.roles().find((r) => r.name === 'Mitarbeiter') ?? {
      id: 0,
      name: 'Mitarbeiter',
      permissions: ['vinted'],
    },
    ...this.memberService.roles().filter((r) => r.name !== 'Mitarbeiter'),
  ]);
  readonly roleOptions = computed<SelectOption<string>[]>(() => [
    ...(this.owner() ? [{ value: 'admin', label: 'Administrator' }] : []),
    ...this.roles().map((r) => ({
      value: r.name === 'Mitarbeiter' ? 'member' : String(r.id),
      label: r.name,
    })),
    { value: 'accountant', label: 'Steuerberater' },
  ]);
  readonly editing = signal<WorkspaceTeamRole | null>(null);
  readonly roleName = signal('');
  readonly permissions = signal<string[]>([]);
  readonly saving = signal(false);
  readonly canSaveRole = computed(() => {
    const role = this.editing();
    const name = this.roleName().trim();
    const areas = this.permissions();
    return (
      !!role &&
      !this.saving() &&
      areas.length > 0 &&
      name.length >= 2 &&
      name.length <= 48 &&
      !['inhaber', 'administrator', 'steuerberater'].includes(name.toLowerCase()) &&
      !this.roles().some((r) => r !== role && r.name.toLowerCase() === name.toLowerCase()) &&
      (name !== role.name ||
        areas.length !== role.permissions.length ||
        areas.some((a) => !role.permissions.includes(a)))
    );
  });
  editRole(role: WorkspaceTeamRole = { id: 0, name: '', permissions: [] }): void {
    this.editing.set(role);
    this.roleName.set(role.name);
    this.permissions.set(role.permissions);
  }
  toggleArea(area: string, enabled: boolean): void {
    this.permissions.update((list) => (enabled ? [...list, area] : list.filter((a) => a !== area)));
  }
  describeRole(role: WorkspaceTeamRole): string {
    return this.areas
      .filter((a) => role.permissions.includes(a.value))
      .map((a) => a.label)
      .join(' · ');
  }
  async saveRole(): Promise<void> {
    const role = this.editing();
    if (!role || !this.canSaveRole()) return;
    this.saving.set(true);
    try {
      if (await this.memberService.saveRole(role.id, this.roleName().trim(), this.permissions())) {
        this.editing.set(null);
        this.toast.success('Rolle gespeichert.');
      } else this.toast.error('Die Rolle konnte nicht gespeichert werden.');
    } finally {
      this.saving.set(false);
    }
  }
  readonly commissionRows = computed(() => {
    const summaries = this.memberService.commissions();
    const members = this.memberService.members();
    const rows = members
      .filter((m) => m.role === 'member')
      .map(
        (m) =>
          summaries.find((s) => s.member_id === m.id) ?? {
            member_id: m.id,
            member_name: m.full_name || m.email || 'Teammitglied',
            rate_bps: 0,
            listed: 0,
            sold: 0,
            paid_cents: 0,
            balance_cents: 0,
          },
      );
    return [...rows, ...summaries.filter((s) => !rows.some((r) => r.member_id === s.member_id))];
  });
  readonly commission = signal<MemberCommission | null>(null);
  readonly rate = signal<number | null>(null);
  readonly payout = signal<number | null>(0);
  readonly canSaveCommission = computed(() => {
    const row = this.commission();
    const rate = this.rate(),
      payout = this.payout();
    if (!row || this.saving() || rate === null || payout === null) return false;
    const bps = Math.round(rate * 100),
      cents = Math.round(payout * 100);
    return (
      rate === bps / 100 &&
      payout === cents / 100 &&
      bps >= 0 &&
      bps <= 10000 &&
      cents >= 0 &&
      cents <= Math.max(0, row.balance_cents) &&
      (bps !== row.rate_bps || cents > 0)
    );
  });
  private readonly euro = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
  money(cents: number): string {
    return this.euro.format(cents / 100);
  }
  isEmployee(id: string): boolean {
    return this.memberService.members().some((m) => m.id === id && m.role === 'member');
  }
  editCommission(row: MemberCommission): void {
    this.rate.set(row.rate_bps / 100);
    this.payout.set(0);
    this.commission.set(row);
  }
  async saveCommission(): Promise<void> {
    const row = this.commission();
    if (!row || !this.canSaveCommission()) return;
    this.saving.set(true);
    try {
      if (
        await this.memberService.saveCommission(
          row.member_id,
          Math.round(this.rate()! * 100),
          Math.round(this.payout()! * 100),
        )
      ) {
        this.commission.set(null);
        this.toast.success('Abrechnung gespeichert.');
      } else this.toast.error('Prüfe den Betrag und das verfügbare Guthaben.');
    } catch {
      this.toast.error('Die Abrechnung konnte nicht gespeichert werden.');
    } finally {
      this.saving.set(false);
    }
  }
  readonly internal = signal(true);
  readonly candidates = signal<SelectOption<string>[]>([]);
  readonly searchStatus = signal('');
  private readonly queries = new Subject<string>();
  readonly inviteForm = new FormGroup({
    recipient: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    role: new FormControl('member', { nonNullable: true, validators: [Validators.required] }),
  });
  readonly isInviteModalOpen = signal(false);
  readonly isSendingInvite = signal(false);
  constructor() {
    this.queries
      .pipe(
        switchMap((query) => {
          this.candidates.set([]);
          if (query.length < 3 || query.length > 254) {
            this.searchStatus.set(
              query.length > 254 ? 'Maximal 254 Zeichen' : 'Mindestens 3 Zeichen',
            );
            return EMPTY;
          }
          this.searchStatus.set('Suche …');
          return timer(350).pipe(
            switchMap(() => this.memberService.searchCandidate(query)),
            map((match) => ({ query, match })),
            catchError(() => {
              this.searchStatus.set('Die Suche ist gerade nicht verfügbar.');
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe(({ query, match }) => {
        if (!match) {
          this.searchStatus.set('Kein einladbares Konto gefunden.');
          return;
        }
        this.candidates.set([
          {
            value: match.user_id,
            label: match.handle ? `${match.display_name} (@${match.handle})` : match.display_name,
            searchText: query,
          },
        ]);
        this.searchStatus.set('');
      });
  }
  setMode(internal: boolean): void {
    this.internal.set(internal);
    const input = this.inviteForm.controls.recipient;
    input.setValidators(
      internal
        ? [Validators.required]
        : [Validators.required, Validators.email, Validators.maxLength(254)],
    );
    input.reset('');
    this.queries.next('');
  }
  search(query: string): void {
    // Nach der Auswahl leert das Suchfeld nur den Suchtext. Der Treffer bleibt ausgewählt.
    if (!query && this.inviteForm.controls.recipient.value) return;
    this.queries.next(query.trim());
  }
  openInviteModal(): void {
    this.inviteForm.reset();
    this.setMode(true);
    this.isInviteModalOpen.set(true);
  }
  closeInviteModal(): void {
    this.queries.next('');
    this.isInviteModalOpen.set(false);
  }
  private selection(value: string): [TeamInvitationRole, number?] {
    if (value === 'admin' || value === 'accountant' || value === 'member') return [value];
    return ['member', Number(value)];
  }
  async onSendInvite(): Promise<void> {
    if (this.inviteForm.invalid || this.isSendingInvite()) return;
    const { recipient, role } = this.inviteForm.getRawValue();
    const selected = this.internal()
      ? this.candidates().find((option) => option.value === recipient)
      : undefined;
    if (this.internal() && !selected) return;
    this.isSendingInvite.set(true);
    try {
      const [base, id] = this.selection(role);
      const { error } = await this.memberService.inviteMember(
        selected?.searchText ?? recipient,
        base,
        id,
        selected?.value,
      );
      if (error) {
        this.toast.error(error.message);
        return;
      }
      this.toast.success('Einladung wurde versendet.');
      this.closeInviteModal();
    } catch {
      this.toast.error('Die Einladung konnte gerade nicht versendet werden.');
    } finally {
      this.isSendingInvite.set(false);
    }
  }
  async onUpdateRole(memberId: string, value: string): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    try {
      const { error } = await this.memberService.updateMemberRole(
        memberId,
        ...this.selection(value),
      );
      if (error) {
        if (!this.syncStatus.istZentralGemeldet(error)) this.toast.error(error.message);
        return;
      }
      this.toast.success('Rolle wurde geändert.');
    } finally {
      this.saving.set(false);
    }
  }
  async onRemoveMember(memberId: string): Promise<void> {
    const confirmed = await this.dialog.frage({
      titel: 'Mitglied entfernen?',
      text: 'Die Person verliert damit den Zugriff auf dieses Konto.',
      bestaetigenText: 'Entfernen',
      gefahr: true,
    });
    if (!confirmed) return;
    const { error } = await this.memberService.removeMember(memberId);
    if (!error) this.toast.success('Mitglied wurde entfernt.');
  }
  async onCancelInvite(inviteId: number): Promise<void> {
    const { error } = await this.memberService.cancelInvite(inviteId);
    if (!error) this.toast.success('Einladung wurde zurückgezogen.');
  }
}
