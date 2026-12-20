import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { LucideBookOpen, LucideList, LucidePlus } from '@lucide/angular';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { NumberInputComponent } from '../../../../shared/components/number-input/number-input.component';
import { PageHeaderComponent } from '../../../../shared/components/page-header/page-header.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { SupportFaqListComponent } from '../../../community/faq/support-faq-list.component';
import { SupportFaqService, type SupportFaq } from '../../../community/faq/support-faq.service';

@Component({
  selector: 'app-support-faq-admin',
  imports: [
    ButtonComponent,
    CardComponent,
    CustomSelectComponent,
    ModalShellComponent,
    NumberInputComponent,
    PageHeaderComponent,
    ReactiveFormsModule,
    SupportFaqListComponent,
    TextFieldComponent,
  ],
  templateUrl: './support-faq-admin.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SupportFaqAdminComponent {
  private readonly service = inject(SupportFaqService);
  private readonly toast = inject(ToastService);
  protected readonly bookIcon = LucideBookOpen;
  protected readonly plusIcon = LucidePlus;
  protected readonly listIcon = LucideList;
  protected readonly list = viewChild.required(SupportFaqListComponent);
  protected readonly categories = computed(() =>
    this.list()
      .categories()
      .map((value) => ({ value, label: value })),
  );
  protected readonly editing = signal<SupportFaq | null | undefined>(undefined);
  protected readonly newCategory = signal(false);
  protected readonly failed = signal(false);
  protected readonly busy = signal(false);
  protected readonly form = inject(FormBuilder).nonNullable.group({
    category: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(60)]],
    question: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(180)]],
    answer: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(4000)]],
    position: [
      1,
      [Validators.required, Validators.min(1), Validators.max(9999), Validators.pattern(/^\d+$/)],
    ],
  });

  protected open(item: SupportFaq | null) {
    const category = item?.category || this.list().category() || '';
    this.newCategory.set(this.categories().length === 0);
    this.form.reset({
      category,
      question: item?.question ?? '',
      answer: item?.answer ?? '',
      position: item?.position ?? 1,
    });
    this.failed.set(false);
    this.editing.set(item);
  }
  protected toggleCategory() {
    this.newCategory.update((value) => !value);
    this.form.controls.category.setValue(
      this.newCategory() ? '' : (this.editing()?.category ?? ''),
    );
  }
  private get fields() {
    const { category, question, answer, position } = this.form.getRawValue();
    const name = category.trim();
    const existing = this.list()
      .categories()
      .find((label) => label.localeCompare(name, 'de', { sensitivity: 'accent' }) === 0);
    return {
      category: existing ?? name,
      question: question.trim(),
      answer: answer.trim(),
      position,
    };
  }
  protected get disabled() {
    if (this.busy() || this.form.invalid) return true;
    const item = this.editing();
    if (!item) return false;
    const values = this.fields;
    return (
      item.category === values.category &&
      item.position === values.position &&
      item.question === values.question &&
      item.answer === values.answer
    );
  }
  protected async save() {
    if (this.disabled || this.editing() === undefined) return;
    this.failed.set(false);
    this.busy.set(true);
    try {
      const saved = await this.service.save(this.editing()?.id, this.fields);
      this.list().saved(saved);
      this.editing.set(undefined);
      this.toast.success('Frage gespeichert.');
    } catch {
      this.failed.set(true);
    } finally {
      this.busy.set(false);
    }
  }
}
