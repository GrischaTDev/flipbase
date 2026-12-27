import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  output,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormRecord, ReactiveFormsModule } from '@angular/forms';
import { AttributePickerComponent } from '../../../../../../shared/components/attribute-picker/attribute-picker.component';
import {
  CustomSelectComponent,
  type SelectOption,
} from '../../../../../../shared/components/custom-select/custom-select.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import type { VintedListingExtraField } from '../../models/vinted-listing-catalog-fields';

type ChoiceField = Extract<VintedListingExtraField, { kind: 'choice' }>;
type TextField = Extract<VintedListingExtraField, { kind: 'text' }>;
const separator = ' · ';

/**
 * Zusatzfelder einer Vinted-Kategorie wie Rocklänge, Plattform oder Maße. Auswahlfelder liefern
 * Vinteds Kennungen, freie Felder Text; Pflicht ist nur, was Vinted verlangt.
 */
@Component({
  selector: 'app-vinted-listing-extra-fields',
  templateUrl: './vinted-listing-extra-fields.component.html',
  imports: [
    ReactiveFormsModule,
    CustomSelectComponent,
    AttributePickerComponent,
    TextFieldComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
})
export class VintedListingExtraFieldsComponent {
  readonly fields = input.required<readonly VintedListingExtraField[]>();
  /** Aktuelle Inseratangaben (`attributes`). */
  readonly attributes = input.required<Readonly<Record<string, string>>>();
  readonly errors = input<Readonly<Record<string, string>>>({});
  readonly disabled = input(false);
  /** Alle Zusatzangaben dieser Kategorie; leere Werte heißen „nicht angegeben“. */
  readonly changed = output<Readonly<Record<string, string>>>();
  readonly form = new FormRecord<FormControl<string>>({});
  readonly choiceFields = computed(() =>
    this.fields().filter((field): field is ChoiceField => field.kind === 'choice'),
  );
  readonly textFields = computed(() =>
    this.fields().filter((field): field is TextField => field.kind === 'text'),
  );

  constructor() {
    effect(() => {
      const fields = this.fields();
      const attributes = this.attributes();
      untracked(() => this.sync(fields, attributes));
    });
    effect(() => {
      if (this.disabled()) this.form.disable({ emitEvent: false });
      else this.form.enable({ emitEvent: false });
    });
    this.form.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.changed.emit(this.values()));
  }

  control(key: string): FormControl<string> {
    return this.form.controls[key] ?? new FormControl('', { nonNullable: true });
  }

  options(field: ChoiceField): readonly SelectOption<string>[] {
    const labels = this.choiceLabels(field);
    const options = field.options.map((option) => ({
      value: String(option.id),
      label: labels.get(String(option.id))!,
    }));
    const stored = this.attributes()[field.key] ?? '';
    if (stored && !field.options.some((option) => String(option.id) === stored)) {
      options.unshift({
        value: stored,
        label: labels.get(stored) ?? `Nicht mehr verfügbar (${stored})`,
      });
    }
    return field.required ? options : [{ value: '', label: 'Nicht angegeben' }, ...options];
  }

  labels(field: ChoiceField): readonly string[] {
    const choices = this.choiceLabels(field);
    return field.options.map((option) => choices.get(String(option.id))!);
  }

  /** Auch gleich benannte Treffer und ältere, inzwischen entfallene Kennungen bleiben unterscheidbar. */
  private choiceLabels(field: ChoiceField): Map<string, string> {
    const labels = new Map<string, string>();
    const names = new Set<string>();
    const duplicates = new Set<string>();
    for (const { label } of field.options) {
      if (names.has(label)) duplicates.add(label);
      names.add(label);
    }
    for (const option of field.options) {
      // Innerhalb eines Namens bleibt der Mittelpunkt sichtbar, ohne zwei Chips zu erzeugen.
      const label = option.label.replaceAll(separator, '\u202f·\u202f');
      labels.set(
        String(option.id),
        duplicates.has(option.label) ? `${label} (${option.id})` : label,
      );
    }
    for (const id of (this.attributes()[field.key] ?? '').split(',').filter(Boolean))
      if (!labels.has(id)) labels.set(id, `Nicht mehr verfügbar (${id})`);
    return labels;
  }

  private sync(
    fields: readonly VintedListingExtraField[],
    attributes: Readonly<Record<string, string>>,
  ): void {
    for (const key of Object.keys(this.form.controls))
      if (!fields.some((field) => field.key === key))
        this.form.removeControl(key, { emitEvent: false });
    for (const field of fields) {
      const value = this.display(field, attributes[field.key] ?? '');
      const control = this.form.controls[field.key];
      if (!control)
        this.form.addControl(
          field.key,
          new FormControl({ value, disabled: this.disabled() }, { nonNullable: true }),
          {
            emitEvent: false,
          },
        );
      else if (
        control.value !== value &&
        !(field.kind === 'text' && control.value.trim() === value)
      )
        control.setValue(value, { emitEvent: false });
    }
  }

  /** Gespeicherter Wert → Anzeige: Mehrfachauswahl als Bezeichnungen, sonst unverändert. */
  private display(field: VintedListingExtraField, stored: string): string {
    if (field.kind !== 'choice' || !field.multiple) return stored;
    const labels = this.choiceLabels(field);
    return stored
      .split(',')
      .filter(Boolean)
      .map((id) => labels.get(id))
      .join(separator);
  }

  private values(): Readonly<Record<string, string>> {
    const values: Record<string, string> = {};
    for (const field of this.fields()) {
      const raw = this.control(field.key).value ?? '';
      if (field.kind === 'text') values[field.key] = raw.trim();
      else if (!field.multiple) values[field.key] = raw;
      else {
        const ids = new Map([...this.choiceLabels(field)].map(([id, label]) => [label, id]));
        values[field.key] = raw
          .split(separator)
          .flatMap((label) => ids.get(label) ?? [])
          .join(',');
      }
    }
    return values;
  }
}
