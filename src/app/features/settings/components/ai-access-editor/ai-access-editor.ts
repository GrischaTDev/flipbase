import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  signal,
  untracked,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { CustomCheckboxComponent } from '../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import type { AiConnection, AiConnectionAccount } from '../../services/ai-connection.service';

type Level = 'allow' | 'confirm';
type Rules = Record<string, Level>;
export interface AiPermissions {
  workspace: Rules;
  accounts: Record<string, Rules>;
}
type Profile = 'read' | 'drafts' | 'edit';
interface Permission {
  key: string;
  label: string;
  kind: 'read' | 'draft' | 'write' | 'confirm';
  privileged?: boolean;
}

const sections: { name: string; rules: Permission[] }[] = [
  {
    name: 'Einkauf und Bestand',
    rules: [
      { key: 'purchases', label: 'Einkäufe und Lieferanten lesen', kind: 'read' },
      { key: 'inventory', label: 'Artikel und Katalog lesen', kind: 'read' },
      { key: 'purchase_drafts', label: 'Einkaufsentwürfe anlegen und bearbeiten', kind: 'draft' },
      { key: 'update_inventory_item', label: 'Artikeldaten ändern', kind: 'write' },
      { key: 'finalize_purchase', label: 'Einkäufe abschließen', kind: 'confirm' },
      { key: 'receive_purchase_lines', label: 'Wareneingänge buchen', kind: 'confirm' },
    ],
  },
  {
    name: 'Verkäufe',
    rules: [
      { key: 'sales', label: 'Verkäufe, Entwürfe und Shopaufträge lesen', kind: 'read' },
      { key: 'save_sale_draft', label: 'Verkaufsentwürfe speichern', kind: 'draft' },
      { key: 'record_sale', label: 'Verkäufe buchen und Bestand ändern', kind: 'confirm' },
    ],
  },
  {
    name: 'Buchhaltung und Bank',
    rules: [
      { key: 'invoices', label: 'Rechnungen lesen', kind: 'read' },
      { key: 'expenses', label: 'Ausgaben lesen', kind: 'read' },
      { key: 'documents', label: 'Einkaufs- und Ausgabenbelege abrufen', kind: 'read' },
      { key: 'bank', label: 'Bankbewegungen lesen', kind: 'read' },
      {
        key: 'export_audit_snapshot',
        label: 'Prüfarchiv mit Finanzdaten abrufen',
        kind: 'read',
        privileged: true,
      },
      { key: 'create_invoice', label: 'Rechnungen erstellen', kind: 'confirm' },
      { key: 'create_expense', label: 'Ausgaben erfassen', kind: 'confirm' },
      {
        key: 'assign_bank_transaction',
        label: 'Bankbewegungen zuordnen',
        kind: 'confirm',
        privileged: true,
      },
      {
        key: 'book_bank_transaction',
        label: 'Bankbewegungen buchen',
        kind: 'confirm',
        privileged: true,
      },
    ],
  },
  {
    name: 'Vinted',
    rules: [
      {
        key: 'unassigned',
        label: 'Nicht zugeordnete Entwürfe lesen',
        kind: 'read',
        privileged: true,
      },
    ],
  },
];
const accountRules: Permission[] = [
  { key: 'listings', label: 'Profil und Inserate lesen', kind: 'read' },
  { key: 'messages', label: 'Private Nachrichten, Gespräche und Aktivitäten lesen', kind: 'read' },
  { key: 'vinted_sales', label: 'Vinted-Verkäufe lesen', kind: 'read' },
  { key: 'sync', label: 'Abruf- und Auftragsstatus lesen', kind: 'read' },
  { key: 'drafts', label: 'Lokale Entwürfe lesen', kind: 'read' },
  { key: 'edit_drafts', label: 'Entwürfe und Relists vorbereiten', kind: 'draft' },
  { key: 'photos', label: 'Fotos abrufen, hochladen und importieren', kind: 'write' },
  { key: 'vinted_draft', label: 'Als Entwurf bei Vinted speichern', kind: 'confirm' },
  { key: 'publish', label: 'Inserate veröffentlichen', kind: 'confirm' },
  { key: 'relist', label: 'Relisten und bisheriges Inserat entfernen', kind: 'confirm' },
  { key: 'set_vinted_price', label: 'Preise ändern', kind: 'confirm' },
];
export const actionLabels = Object.fromEntries(
  [...sections.flatMap((s) => s.rules), ...accountRules].map((r) => [r.key, r.label]),
);
const defaults: Rules = { inventory: 'allow', purchases: 'allow', sales: 'allow' };
const accountDefaults: Rules = { listings: 'allow', drafts: 'allow', sync: 'allow' };
function preset(items: Permission[], base: Rules, profile: Profile, legacy: boolean): Rules {
  return Object.fromEntries(
    items
      .filter((r) =>
        legacy
          ? profile === 'edit' || r.kind === 'read'
          : base[r.key] || (profile === 'drafts' && r.kind === 'draft'),
      )
      .map((r) => [r.key, 'allow']),
  );
}

export class AiAccessSelection {
  readonly form = new FormGroup({ mode: new FormControl<Profile>('read', { nonNullable: true }) });
  readonly selectedAccounts = signal<readonly string[]>([]);
  private readonly overrides = signal<Record<string, Rules>>({});
  private initial: AiConnection | null = null;
  private baseline = '';
  private canonical(policy: AiPermissions) {
    const rules = (values: Rules) => Object.entries(values).sort(([a], [b]) => a.localeCompare(b));
    return JSON.stringify([
      rules(policy.workspace),
      Object.keys(policy.accounts)
        .sort()
        .map((id) => [id, rules(policy.accounts[id])]),
    ]);
  }
  readonly mode = signal<Profile>('read');
  constructor() {
    this.form.controls.mode.valueChanges.subscribe((value) => {
      this.mode.set(value);
      this.overrides.set({});
    });
  }
  reset(connection: AiConnection | null = null) {
    this.initial = connection;
    this.form.controls.mode.setValue(connection?.access_mode ?? 'read');
    this.selectedAccounts.set(connection?.accounts.map((a) => a.id) ?? []);
    this.baseline = untracked(() => this.canonical(this.policy()));
  }
  selectAccount(id: string, selected: boolean) {
    this.selectedAccounts.update((ids) =>
      selected ? [...new Set([...ids, id])] : ids.filter((i) => i !== id),
    );
  }
  rules(id = 'workspace'): Rules {
    const custom = this.overrides()[id];
    if (custom) return custom;
    const isWorkspace = id === 'workspace';
    const existing = this.initial;
    if (
      existing?.access_mode === this.mode() &&
      (isWorkspace || existing.accounts.some((a) => a.id === id))
    ) {
      if (existing.permissions)
        return isWorkspace
          ? existing.permissions.workspace
          : (existing.permissions.accounts[id] ?? {});
      return preset(
        isWorkspace ? sections.flatMap((s) => s.rules) : accountRules,
        {},
        this.mode(),
        true,
      );
    }
    return preset(
      isWorkspace ? sections.flatMap((s) => s.rules) : accountRules,
      isWorkspace ? defaults : accountDefaults,
      this.mode(),
      false,
    );
  }
  set(id: string, key: string, value: string | null) {
    const rules = { ...this.rules(id) };
    if (value === 'allow' || value === 'confirm') rules[key] = value;
    else delete rules[key];
    this.overrides.update((all) => ({ ...all, [id]: rules }));
  }
  readonly policy = computed<AiPermissions>(() => ({
    workspace: this.rules(),
    accounts: Object.fromEntries(this.selectedAccounts().map((id) => [id, this.rules(id)])),
  }));
  readonly count = computed(() =>
    Object.values(this.policy().accounts).reduce(
      (n, r) => n + Object.keys(r).length,
      Object.keys(this.policy().workspace).length,
    ),
  );
  get accessMode() {
    return this.mode() === 'read' ? 'read' : 'edit';
  }
  get changed() {
    const initial = this.initial;
    if (!initial) return true;
    return (
      this.accessMode !== initial.access_mode || this.canonical(this.policy()) !== this.baseline
    );
  }
}

@Component({
  selector: 'app-ai-access-editor',
  imports: [ReactiveFormsModule, CustomSelectComponent, CustomCheckboxComponent],
  templateUrl: './ai-access-editor.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AiAccessEditorComponent {
  readonly selection = input.required<AiAccessSelection>();
  readonly accounts = input.required<readonly AiConnectionAccount[]>();
  readonly role = input.required<string | null>();
  readonly disabled = input(false);
  readonly profiles = [
    { value: 'read', label: 'Nur lesen' },
    { value: 'drafts', label: 'Entwürfe vorbereiten' },
    { value: 'edit', label: 'Individuell' },
  ] as const;
  readonly levels = [
    { value: 'deny', label: 'Nicht erlaubt' },
    { value: 'confirm', label: 'Nach Bestätigung' },
    { value: 'allow', label: 'Automatisch erlaubt' },
  ] as const;
  readonly groups = computed(() => {
    const role = this.role(),
      admin = role === 'owner' || role === 'admin';
    const profile = this.selection().mode();
    const visible = (r: Permission) =>
      (!r.privileged || admin || (role === 'accountant' && r.key === 'export_audit_snapshot')) &&
      (r.kind === 'read' || (profile === 'drafts' && r.kind === 'draft') || profile === 'edit');
    return [
      ...sections
        .map((s) => ({ id: 'workspace', name: s.name, rules: s.rules.filter(visible) }))
        .filter((s) => s.rules.length),
      ...this.accounts()
        .filter((a) => this.selection().selectedAccounts().includes(a.id))
        .map((a) => ({ id: a.id, name: a.display_name, rules: accountRules.filter(visible) })),
    ];
  });
  enabled(id: string, rules: Permission[]) {
    return rules.filter((r) => this.selection().rules(id)[r.key]).length;
  }
}
