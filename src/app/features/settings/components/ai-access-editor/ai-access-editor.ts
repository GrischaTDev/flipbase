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
import type { AiConnection } from '../../services/ai-connection.service';

type Level = 'allow';
type Rules = Record<string, Level>;
export interface AiPermissions {
  workspace: Rules;
  vinted: Rules;
}
type Profile = 'read' | 'drafts' | 'edit';
interface Permission {
  key: string;
  label: string;
  kind: 'read' | 'draft' | 'write';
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
      { key: 'finalize_purchase', label: 'Einkäufe abschließen', kind: 'write' },
      { key: 'receive_purchase_lines', label: 'Wareneingänge buchen', kind: 'write' },
    ],
  },
  {
    name: 'Verkäufe',
    rules: [
      { key: 'sales', label: 'Verkäufe, Entwürfe und Shopaufträge lesen', kind: 'read' },
      { key: 'save_sale_draft', label: 'Verkaufsentwürfe speichern', kind: 'draft' },
      { key: 'record_sale', label: 'Verkäufe buchen und Bestand ändern', kind: 'write' },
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
      { key: 'create_invoice', label: 'Rechnungen erstellen', kind: 'write' },
      { key: 'create_expense', label: 'Ausgaben erfassen', kind: 'write' },
      {
        key: 'assign_bank_transaction',
        label: 'Bankbewegungen zuordnen',
        kind: 'write',
        privileged: true,
      },
      {
        key: 'book_bank_transaction',
        label: 'Bankbewegungen buchen',
        kind: 'write',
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
  { key: 'vinted_draft', label: 'Als Entwurf bei Vinted speichern', kind: 'write' },
  { key: 'publish', label: 'Inserate veröffentlichen', kind: 'write' },
  { key: 'relist', label: 'Relisten und bisheriges Inserat entfernen', kind: 'write' },
  { key: 'set_vinted_price', label: 'Preise ändern', kind: 'write' },
];

const vintedKeys = new Set(accountRules.map((rule) => rule.key));
const rules = [...sections.flatMap((section) => section.rules), ...accountRules];
const defaults = new Set(['inventory', 'purchases', 'sales', 'listings', 'drafts', 'sync']);
const canManage = (role: string | null) => role === 'owner' || role === 'admin';
function visible(rule: Permission, role: string | null, profile: Profile) {
  if (
    !canManage(role) &&
    (vintedKeys.has(rule.key) ||
      (rule.privileged && !(role === 'accountant' && rule.key === 'export_audit_snapshot')))
  )
    return false;
  return (
    rule.kind === 'read' ||
    (canManage(role) && (profile === 'edit' || (profile === 'drafts' && rule.kind === 'draft')))
  );
}
export function savedProfile(connection: AiConnection): Profile {
  if (connection.access_mode === 'read') return 'read';
  const policy = connection.permissions;
  if (!policy || !('vinted' in policy)) return 'edit';
  return rules.some(
    (r) => r.kind === 'draft' && (policy.workspace[r.key] || policy.vinted[r.key]),
  ) && !rules.some((r) => r.kind === 'write' && (policy.workspace[r.key] || policy.vinted[r.key]))
    ? 'drafts'
    : 'edit';
}
export const profiles = [
  { value: 'read', label: 'Nur lesen' },
  { value: 'drafts', label: 'Entwürfe vorbereiten' },
  { value: 'edit', label: 'Individuell' },
] as const;
export class AiAccessSelection {
  readonly form = new FormGroup({ mode: new FormControl<Profile>('read', { nonNullable: true }) });
  readonly mode = signal<Profile>('read');
  private readonly role = signal<string | null>(null);
  private readonly selected = signal<ReadonlySet<string>>(new Set());
  private initial: AiConnection | null = null;
  private baseline = '';
  get legacy() {
    const p = this.initial?.permissions;
    return !!this.initial && (!p || 'accounts' in p);
  }
  constructor() {
    this.form.controls.mode.valueChanges.subscribe((value) => {
      this.mode.set(value);
      this.selected.set(
        new Set(rules.filter((rule) => this.initiallyEnabled(rule, value)).map((rule) => rule.key)),
      );
    });
  }
  private initiallyEnabled(rule: Permission, profile: Profile) {
    if (!visible(rule, this.role(), profile)) return false;
    const c = this.initial;
    if (c) {
      const policy = c.permissions;
      // Eine alte Einzelbestätigung oder Kontenauswahl ist keine globale Erlaubnis.
      if (vintedKeys.has(rule.key)) {
        if (!policy || !('vinted' in policy)) return false;
        if (rule.kind !== 'draft' || profile !== 'drafts' || savedProfile(c) === profile)
          return policy.vinted[rule.key] === 'allow';
      } else if (rule.kind !== 'draft' || profile !== 'drafts' || savedProfile(c) === profile) {
        return policy
          ? policy.workspace[rule.key] === 'allow'
          : rule.kind === 'read' || c.access_mode === 'edit';
      }
    }
    return defaults.has(rule.key) || (profile === 'drafts' && rule.kind === 'draft');
  }
  reset(connection: AiConnection | null, role: string | null) {
    this.initial = connection;
    this.role.set(role);
    untracked(() => {
      this.form.controls.mode.setValue(connection ? savedProfile(connection) : 'read');
      this.baseline = JSON.stringify(this.policy());
    });
  }
  enabled(key: string) {
    return this.selected().has(key);
  }
  set(key: string, on: boolean) {
    const next = new Set(this.selected());
    if (on) next.add(key);
    else next.delete(key);
    this.selected.set(next);
  }
  readonly policy = computed<AiPermissions>(() => {
    const result: AiPermissions = { workspace: {}, vinted: {} };
    for (const rule of rules) {
      if (this.enabled(rule.key) && visible(rule, this.role(), this.mode()))
        result[vintedKeys.has(rule.key) ? 'vinted' : 'workspace'][rule.key] = 'allow';
    }
    return result;
  });
  readonly count = computed(
    () => Object.keys(this.policy().workspace).length + Object.keys(this.policy().vinted).length,
  );
  get accessMode() {
    return this.mode() === 'read' ? 'read' : 'edit';
  }
  get changed() {
    return (
      !!this.initial &&
      (this.initial.access_mode !== this.accessMode ||
        JSON.stringify(this.policy()) !== this.baseline)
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
  readonly role = input.required<string | null>();
  readonly disabled = input(false);
  readonly profiles = profiles;
  readonly groups = computed(() =>
    sections
      .map((group) => ({
        name: group.name,
        rules: (group.name === 'Vinted' ? [...group.rules, ...accountRules] : group.rules).filter(
          (rule) => visible(rule, this.role(), this.selection().mode()),
        ),
      }))
      .filter((group) => group.rules.length),
  );
  enabled(items: Permission[]) {
    return items.filter((rule) => this.selection().enabled(rule.key)).length;
  }
}
