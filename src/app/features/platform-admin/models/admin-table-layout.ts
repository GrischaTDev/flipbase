import { computed, inject } from '@angular/core';
import {
  tableStateDiffersFromDefaults,
  type TableSortState,
  type TableId,
} from '../../../core/models/table-preferences.models';
import { TablePreferencesService } from '../../../core/services/table-preferences.service';

const collator = new Intl.Collator('de', { numeric: true });
type SortValue = string | number | undefined | null;

export class AdminTableLayout {
  private readonly preferences = inject(TablePreferencesService);
  readonly config = computed(() => this.preferences.getTableConfig(this.id()));
  readonly state = computed(() => this.preferences.getTablePreferences(this.id())());
  readonly visible = computed(() => this.state().columns.filter((c) => c.visible));
  readonly modified = computed(() => tableStateDiffersFromDefaults(this.state(), this.config()));

  constructor(private readonly id: () => TableId) {}

  toggle(column: string) {
    this.preferences.toggleColumnVisibility(this.id(), column);
  }
  move(event: { previousIndex: number; currentIndex: number }) {
    this.preferences.reorderColumns(this.id(), event.previousIndex, event.currentIndex);
  }
  setSort(sort: TableSortState) {
    this.preferences.setSort(this.id(), sort);
  }
  reset() {
    this.preferences.resetToDefaults(this.id());
  }

  sortable(field: string) {
    return this.config().sortOptions.some((s) => s.value === field);
  }
  ariaSort(field: string) {
    const sort = this.state().sort;
    if (sort.field !== field) return null;
    return sort.direction === 'asc' ? 'ascending' : 'descending';
  }

  sorted<T>(rows: readonly T[], fields: Record<string, (row: T) => SortValue>) {
    const { field, direction } = this.state().sort;
    const value = fields[field];
    if (!value) return rows;
    return [...rows].sort((a, b) => {
      const left = value(a);
      const right = value(b);
      if (left == null) return right == null ? 0 : 1;
      if (right == null) return -1;
      const diff =
        typeof left === 'number' && typeof right === 'number'
          ? left - right
          : collator.compare(String(left), String(right));
      return direction === 'asc' ? diff : -diff;
    });
  }
}
