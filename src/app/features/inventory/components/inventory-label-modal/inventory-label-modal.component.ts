import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { LucidePrinter, LucideTag } from '@lucide/angular';
import { InventoryItem } from '../../../../core/models/flipbase.models';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CustomCheckboxComponent } from '../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import {
  SegmentedChoiceComponent,
  type SegmentedChoiceOption,
} from '../../../../shared/components/segmented-choice/segmented-choice.component';
import { ItemConditionLabelPipe } from '../../../../shared/pipes/item-condition-label.pipe';
import { BarcodeComponent } from '../barcode/barcode.component';

export type LabelFormat = 'compact' | 'standard' | 'large';

@Component({
  selector: 'app-inventory-label-modal',
  imports: [
    ButtonComponent,
    BarcodeComponent,
    ModalShellComponent,
    SegmentedChoiceComponent,
    CurrencyPipe,
    DatePipe,
    ItemConditionLabelPipe,
    CustomCheckboxComponent,
  ],
  templateUrl: './inventory-label-modal.component.html',
  styleUrl: './inventory-label-modal.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InventoryLabelModalComponent {
  readonly items = input.required<InventoryItem[]>();
  readonly closed = output<void>();

  readonly printerIcon = LucidePrinter;
  readonly tagIcon = LucideTag;
  readonly formats: readonly SegmentedChoiceOption<LabelFormat>[] = [
    { value: 'compact', label: 'Kompakt (50×30 mm)' },
    { value: 'standard', label: 'Standard (70×36 mm)' },
    { value: 'large', label: 'Groß / Box (DIN-A6)' },
  ];

  readonly selectedFormat = signal<LabelFormat>('standard');
  readonly showQrCode = signal<boolean>(true);
  readonly showBarcode = signal<boolean>(true);
  readonly showPrice = signal<boolean>(true);
  readonly showDate = signal<boolean>(true);

  labelSku(item: InventoryItem): string {
    return item.sku || 'FB-' + item.id.substring(0, 8).toUpperCase();
  }

  printLabels(): void {
    window.print();
  }
}
