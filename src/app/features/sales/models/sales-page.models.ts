import type { SalesSortField } from '../../../core/config/sales-table.config';
import type { TableSortState } from '../../../core/models/table-preferences.models';
import type { DashboardRange } from '../../../core/models/flipbase.models';

/** Auswahl der Verkaufsliste. Die Datenbank filtert, sortiert und summiert damit alle Verkäufe. */
export interface SalesListCriteria {
  readonly search: string;
  readonly platform: string | null;
  readonly platformGroup: readonly string[] | null;
  readonly returnedOnly: boolean;
  readonly range: DashboardRange | null;
  readonly sort: TableSortState<SalesSortField>;
  /** Verlinkter Verkauf, dessen Seite zuerst erscheint. */
  readonly saleId: string | null;
}

export interface SalesListRow {
  readonly id: string;
  readonly recordNumber: string | null;
  readonly saleDate: string;
  readonly platform: string;
  readonly title: string;
  readonly quantity: number;
  readonly lines: readonly {
    readonly id: string;
    readonly title: string;
    readonly imagePath: string | null;
  }[];
  readonly imagePath: string | null;
  readonly revenue: number;
  readonly costOfGoodsSold: number | null;
  readonly sellingCosts: number;
  readonly result: number | null;
  readonly marginPercent: number | null;
  readonly holdingDays: number | null;
  readonly voided: boolean;
  readonly returned: boolean;
  readonly hasReturn: boolean;
  readonly correctable: boolean;
  readonly hasCorrectionDocument: boolean;
  readonly hasInvoice: boolean;
  readonly creditNotes: readonly { readonly id: string; readonly number: string }[];
}

/** Eine Seite; Trefferzahl und Summen gelten für alle Treffer. */
export interface SalesPage {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly revenue: number;
  /** `null`, solange Kosten mindestens eines Treffers offen sind. */
  readonly result: number | null;
  readonly returnCount: number;
  readonly rows: readonly SalesListRow[];
}
