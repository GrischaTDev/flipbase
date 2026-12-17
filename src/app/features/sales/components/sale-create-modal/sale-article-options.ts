import type { ArticlePickerEntry } from '../../../../shared/components/article-picker/article-picker.models';
import { Purchase, InventoryItem, StockPosition } from '../../../../core/models/flipbase.models';
import { SaleTarget } from '../../../../core/models/sale-target.models';
import { SelectOption } from '../../../../shared/components/custom-select/custom-select.component';
import type { ExternalSaleEntryDraft } from '../../models/external-sale-entry.models';
import { SaleLineForm, targetValue } from './sale-form-controls';

export function purchaseOptions(purchases: readonly Purchase[], workspaceId: string | undefined) {
  return [
    { value: '', label: 'Nicht zugeordnet' },
    ...purchases
      .filter(
        (purchase) =>
          purchase.entry_status === 'finalized' && purchase.workspace_id === workspaceId,
      )
      .map((purchase) => ({
        value: purchase.id,
        label: [
          purchase.record_number,
          purchase.notes?.trim() || purchase.purchase_lines?.[0]?.title_snapshot || purchase.title,
        ]
          .filter(Boolean)
          .join(' · '),
      })),
  ];
}

export function targetOptions(
  reconciliationTarget: SaleTarget | null,
  positions: readonly StockPosition[],
  items: readonly InventoryItem[],
): SelectOption<string>[] {
  if (reconciliationTarget) {
    return [
      {
        value: targetValue(reconciliationTarget),
        label: `${reconciliationTarget.title} · ungeklärter Verkaufsstatus`,
      },
    ];
  }
  return [
    { value: '', label: '-- Artikel auswählen --' },
    ...positions
      .filter((position) => position.available_quantity > 0 && !position.archived_at)
      .map((position) => ({
        value: targetValue({
          kind: 'catalog_product',
          catalogProductId: position.catalog_product_id,
          title: position.title,
          availableQuantity: position.available_quantity,
        }),
        label: `${position.title} · Mengenbestand: ${position.available_quantity}`,
      })),
    ...items.map((item) => ({
      value: targetValue({
        kind: 'inventory_item',
        inventoryItemId: item.id,
        title: item.title,
      }),
      label: `${item.title} · Einzelstück`,
    })),
  ];
}
export function articlePickerEntries(
  entries: readonly ArticlePickerEntry[],
  lines: readonly SaleLineForm[],
  replacing: number | null,
  draft: ExternalSaleEntryDraft | null,
) {
  const availableEntries = entries.filter(
    (entry) =>
      typeof entry.availableQuantity === 'number' &&
      Number.isSafeInteger(entry.availableQuantity) &&
      entry.availableQuantity > 0,
  );
  if (draft && replacing !== null) {
    const sourceLineId = draft.lines[replacing]?.sourceLineId;
    const required = draft.lines
      .filter((line) => line.sourceLineId === sourceLineId)
      .reduce((sum, line) => sum + line.quantity, 0);
    return availableEntries.map((entry) => {
      const used = lines.reduce(
        (sum, line, index) =>
          draft.lines[index]?.sourceLineId !== sourceLineId &&
          line.controls.target.value === entry.id
            ? sum + line.controls.quantity.value
            : sum,
        0,
      );
      return {
        ...entry,
        disabledReason:
          entry.disabledReason ??
          (typeof entry.availableQuantity !== 'number' || entry.availableQuantity - used < required
            ? 'Nicht genügend verfügbarer Bestand'
            : null),
      };
    });
  }
  const used = new Set(
    lines.filter((_line, index) => index !== replacing).map((line) => line.controls.target.value),
  );
  return availableEntries.map((entry) => ({
    ...entry,
    disabledReason:
      entry.disabledReason ?? (used.has(entry.id) ? 'Bereits im Verkauf enthalten' : null),
  }));
}
export function articleImageUrls(
  images: Readonly<Record<string, string>>,
  purchases: readonly Purchase[],
  items: readonly InventoryItem[],
) {
  const urls = { ...images };
  const lineProducts = new Map(
    purchases
      .flatMap((purchase) => purchase.purchase_lines ?? [])
      .map((line) => [line.id, line.catalog_product_id]),
  );
  for (const item of items) {
    const productId = item.purchase_line_id ? lineProducts.get(item.purchase_line_id) : null;
    if (productId && urls[productId]) urls[item.id] = urls[productId];
  }
  return urls;
}
