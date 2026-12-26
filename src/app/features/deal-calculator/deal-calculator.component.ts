import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { CurrencyPipe } from '@angular/common';
import { TranslatePipe } from '@ngx-translate/core';
import {
  LucideDynamicIcon,
  LucideCalculator as Calculator,
  LucideSparkles as Sparkles,
  LucideCamera as Camera,
} from '@lucide/angular';
import {
  ProfitEngineService,
  DealEvaluationResult,
} from '../../core/services/profit-engine.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { BarcodeLookupService } from '../../core/services/barcode-lookup.service';
import { BarcodeScannerComponent } from '../../shared/components/barcode-scanner/barcode-scanner.component';
import {
  CustomSelectComponent,
  SelectOption,
} from '../../shared/components/custom-select/custom-select.component';
import { NumberInputComponent } from '../../shared/components/number-input/number-input.component';
import { TextFieldComponent } from '../../shared/components/text-field/text-field.component';

import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';
import { BadgeComponent } from '../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../shared/components/button/button.component';
@Component({
  selector: 'app-deal-calculator',
  imports: [
    BadgeComponent,
    PageHeaderComponent,
    ButtonComponent,
    ReactiveFormsModule,
    CurrencyPipe,
    TranslatePipe,
    LucideDynamicIcon,
    BarcodeScannerComponent,
    CustomSelectComponent,
    NumberInputComponent,
    TextFieldComponent,
  ],
  templateUrl: './deal-calculator.component.html',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DealCalculatorComponent {
  readonly verdictLabels: Record<DealEvaluationResult['verdict'], string> = {
    very_attractive: 'Sehr attraktiv',
    good: 'Gut',
    acceptable: 'Akzeptabel',
    weak: 'Schwach',
    bad: 'Schlecht',
  };

  /**
   * Vorgaben fuer die eigenen Auswahlfelder.
   *
   * Ein natives Auswahlfeld klappt eine Liste auf, die das Betriebssystem
   * zeichnet - hell, mit fremder Schrift. Deshalb uebernimmt
   * `app-custom-select`, und die Eintraege stehen hier.
   */
  readonly zustandsOptionen: SelectOption<string>[] = [
    { value: 'new', label: 'Neu / OVP' },
    { value: 'like_new', label: 'Wie neu' },
    { value: 'very_good', label: 'Sehr gut' },
    { value: 'used', label: 'Gebraucht' },
    { value: 'heavily_used', label: 'Stark gebraucht' },
    { value: 'defective', label: 'Defekt / Bastler' },
  ];

  private readonly profitEngine = inject(ProfitEngineService);
  private readonly workspaceService = inject(WorkspaceService);
  private readonly barcodeLookup = inject(BarcodeLookupService);

  readonly calcIcon = Calculator;
  readonly sparklesIcon = Sparkles;
  readonly cameraIcon = Camera;

  readonly isScanningBarcode = signal<boolean>(false);

  readonly form = new FormGroup({
    productTitle: new FormControl('Cube Acid Mountainbike 29"', { nonNullable: true }),
    askingPrice: new FormControl<number>(25, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(0)],
    }),
    fairMarketValue: new FormControl<number>(70, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(0)],
    }),
    estimatedCosts: new FormControl<number>(8, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(0)],
    }),
    condition: new FormControl('used', { nonNullable: true }),
  });

  // State triggered calculation
  readonly evaluation = signal<DealEvaluationResult | null>(null);

  constructor() {
    this.runCalculation();
  }

  async onBarcodeScanned(ean: string): Promise<void> {
    this.isScanningBarcode.set(false);
    const info = await this.barcodeLookup.lookupByEan(ean);
    if (info) {
      this.form.patchValue({
        productTitle: info.title,
        fairMarketValue: info.estimatedPrice || this.form.get('fairMarketValue')?.value,
      });
      this.runCalculation();
    }
  }

  runCalculation(): void {
    const raw = this.form.getRawValue();
    const ws = this.workspaceService.currentWorkspace();
    const minRoi = ws?.min_roi_percent ?? 30;
    const minProfit = ws?.min_profit_amount ?? 15;

    const result = this.profitEngine.evaluateDeal(
      raw.askingPrice,
      raw.fairMarketValue,
      raw.estimatedCosts,
      minRoi,
      minProfit,
      88,
    );

    this.evaluation.set(result);
  }

  getScoreColorClass(score: number): string {
    if (score >= 86)
      return 'text-fb-success-strong bg-fb-success-strong/10 border-fb-success-strong/30';
    if (score >= 71) return 'text-fb-success bg-fb-success-strong/10 border-fb-success-strong/20';
    if (score >= 51) return 'text-fb-brand-strong bg-fb-brand-strong/10 border-fb-brand-strong/20';
    if (score >= 31) return 'text-fb-warning bg-fb-brand-strong/10 border-fb-brand-strong/20';
    return 'text-fb-critical-strong bg-fb-critical-strong/10 border-fb-critical-strong/20';
  }
}
