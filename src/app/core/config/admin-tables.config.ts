import type {
  SortValueKind,
  TableConfig,
  TableSortState,
} from '../models/table-preferences.models';

interface AdminColumn {
  id: string;
  label: string;
  kind?: SortValueKind;
  locked?: boolean;
}

function adminTable(defaultSort: TableSortState, columns: AdminColumn[]): TableConfig {
  return {
    defaultSort,
    defaultColumns: columns.map(({ id, label, locked }, order) => ({
      id,
      label,
      order,
      visible: true,
      locked,
    })),
    sortOptions: columns.flatMap(({ id, label, kind }) =>
      kind ? [{ value: id, label, kind }] : [],
    ),
  };
}

export const ADMIN_TABLE_CONFIGS = {
  admin_subscribers: adminTable({ field: 'name', direction: 'asc' }, [
    { id: 'name', label: 'Name', kind: 'text', locked: true },
    { id: 'plan', label: 'Tarif', kind: 'text' },
    { id: 'status', label: 'Status', kind: 'text' },
  ]),
  admin_beta: adminTable({ field: 'name', direction: 'asc' }, [
    { id: 'name', label: 'Name', kind: 'text', locked: true },
    { id: 'betaEnd', label: 'Beta-Ende', kind: 'date' },
    { id: 'status', label: 'Status', kind: 'text' },
    { id: 'actions', label: 'Beta-Zugang', locked: true },
  ]),
  admin_without_plan: adminTable({ field: 'name', direction: 'asc' }, [
    { id: 'name', label: 'Name', kind: 'text', locked: true },
    { id: 'status', label: 'Status', kind: 'text' },
  ]),
  admin_cloud_accounts: adminTable({ field: 'name', direction: 'asc' }, [
    { id: 'name', label: 'Name', kind: 'text', locked: true },
    { id: 'activeAccounts', label: 'Aktive Konten', kind: 'number' },
    { id: 'status', label: 'Status', kind: 'text' },
  ]),
  admin_partners: adminTable({ field: 'name', direction: 'asc' }, [
    { id: 'name', label: 'Partner', kind: 'text', locked: true },
    { id: 'count', label: 'Neukunden', kind: 'number' },
    { id: 'reward', label: 'Provision', kind: 'number' },
    { id: 'days', label: 'Wartefrist', kind: 'number' },
    { id: 'amount', label: 'Fällig', kind: 'number' },
    { id: 'actions', label: 'Aktionen', locked: true },
  ]),
  admin_codes: adminTable({ field: 'code', direction: 'asc' }, [
    { id: 'code', label: 'Rabattcode', kind: 'text', locked: true },
    { id: 'partner', label: 'Partner', kind: 'text' },
    { id: 'discount', label: 'Rabatt' },
    { id: 'plans', label: 'Tarife', kind: 'text' },
    { id: 'expires', label: 'Gültigkeit', kind: 'date' },
    { id: 'actions', label: 'Aktionen', locked: true },
  ]),
  admin_referrals: adminTable({ field: 'purchase', direction: 'desc' }, [
    { id: 'partner', label: 'Partner', kind: 'text', locked: true },
    { id: 'code', label: 'Code', kind: 'text' },
    { id: 'purchase', label: 'Kauf', kind: 'date' },
    { id: 'reward', label: 'Provision', kind: 'number' },
    { id: 'available', label: 'Fällig ab', kind: 'date' },
    { id: 'status', label: 'Status', kind: 'text' },
    { id: 'customer', label: 'Kunde', locked: true },
  ]),
  admin_payouts: adminTable({ field: 'paidAt', direction: 'desc' }, [
    { id: 'paidAt', label: 'Ausgezahlt am', kind: 'date' },
    { id: 'partner', label: 'Partner', kind: 'text', locked: true },
    { id: 'receipts', label: 'Provisionen', kind: 'number' },
    { id: 'corrections', label: 'Korrekturen', kind: 'number' },
    { id: 'amount', label: 'Ausgezahlt', kind: 'number' },
  ]),
};
