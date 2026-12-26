import { LucideMoon, LucideSun } from '@lucide/angular';
import {
  ChangeDetectionStrategy,
  computed,
  Component,
  ElementRef,
  inject,
  PLATFORM_ID,
  effect,
  signal,
  viewChild,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { DatePipe, isPlatformBrowser, NgOptimizedImage } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { AuthService } from '../../core/services/auth.service';
import { flipbaseLegalDocuments } from '../../core/models/flipbase-legal-documents';
import { LegalDocumentComponent } from '../legal/legal-document.component';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ThemeService } from '../../core/services/theme.service';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { CardComponent } from '../../shared/components/card/card.component';
import { DatePickerComponent } from '../../shared/components/date-picker/date-picker.component';
import { FormFieldComponent } from '../../shared/components/form-field/form-field.component';
import { TextFieldComponent } from '../../shared/components/text-field/text-field.component';
import {
  PublicContractRequestService,
  type CancellationDeclaration,
} from './public-contract-request.service';

@Component({
  selector: 'app-public-contract-request',
  imports: [
    ReactiveFormsModule,
    LegalDocumentComponent,
    RouterLink,
    NgOptimizedImage,
    ButtonComponent,
    CardComponent,
    DatePipe,
    DatePickerComponent,
    FormFieldComponent,
    TextFieldComponent,
  ],
  templateUrl: './public-contract-request.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block fb-admin min-h-dvh bg-fb-bg' },
})
export class PublicContractRequestComponent {
  private readonly requests = inject(PublicContractRequestService);
  readonly withdrawal = inject(ActivatedRoute).snapshot.data['action'] === 'withdraw';
  readonly actionName = this.withdrawal ? 'Widerruf' : 'Kündigung';
  private readonly status = viewChild.required<ElementRef<HTMLElement>>('status');
  private lastSubmission?: { contents: string; requestId: string };

  readonly documents = flipbaseLegalDocuments;
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap);
  readonly selected = computed(() =>
    this.documents.find((item) => item.slug === this.params()?.get('document')),
  );
  // Nur aus der geöffneten App zurück in die geschützten Einstellungen verlinken.
  private readonly fromSettings =
    inject(Router)
      .currentNavigation()
      ?.previousNavigation?.finalUrl?.toString()
      .split(/[?#]/u, 1)[0] === '/settings/legal';
  private readonly auth = isPlatformBrowser(inject(PLATFORM_ID)) ? inject(AuthService) : null;
  readonly theme = inject(ThemeService);
  readonly sunIcon = LucideSun;
  readonly moonIcon = LucideMoon;
  readonly inApp = computed(() => this.fromSettings && this.auth?.canAccessApp());
  constructor() {
    const auth = this.auth;
    if (!auth) return;
    effect(() => {
      const { email, fullName } = this.form.controls;
      if (this.pending() || this.receipt()) return;
      if (email.pristine && auth.userEmail()) email.setValue(auth.userEmail());
      const name = auth.profile()?.full_name ?? auth.currentUser()?.user_metadata?.['full_name'];
      if (fullName.pristine && typeof name === 'string') fullName.setValue(name);
    });
  }

  readonly form = new FormGroup({
    fullName: new FormControl('', {
      nonNullable: true,
      validators: this.withdrawal
        ? [Validators.required, Validators.pattern(/\S/u), Validators.maxLength(200)]
        : [Validators.maxLength(200)],
    }),
    email: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.email,
        Validators.pattern(/@[^@]+\.[^.@]+$/u),
        Validators.maxLength(254),
      ],
    }),
    kind: new FormControl<CancellationDeclaration['kind']>('ordinary', { nonNullable: true }),
    contractDetails: new FormControl('', {
      nonNullable: true,
      validators: Validators.maxLength(300),
    }),
    reason: new FormControl('', { nonNullable: true, validators: Validators.maxLength(500) }),
    requestedEnd: new FormControl<string | null>(null),
  });
  readonly values = toSignal(this.form.valueChanges, { initialValue: this.form.value });
  readonly kinds = [
    {
      value: 'ordinary',
      label: 'Ordentliche Kündigung',
      detail: 'Zum Ende des Abrechnungszeitraums.',
    },
    { value: 'extraordinary', label: 'Außerordentliche Kündigung', detail: 'Aus wichtigem Grund.' },
  ];
  readonly pending = signal(false);
  readonly failed = signal(false);
  readonly receipt = signal('');

  async submit(): Promise<void> {
    if (this.form.invalid || this.pending() || this.receipt()) return;
    const value = this.form.getRawValue();
    const contact = {
      fullName: value.fullName.trim(),
      email: value.email.trim(),
      contractDetails: value.contractDetails.trim(),
    };
    const declaration = this.withdrawal
      ? contact
      : {
          ...contact,
          kind: value.kind,
          reason: value.kind === 'extraordinary' ? value.reason.trim() : '',
          requestedEnd: value.requestedEnd ?? '',
        };
    const contents = JSON.stringify(declaration);
    if (this.lastSubmission?.contents !== contents)
      this.lastSubmission = { contents, requestId: crypto.randomUUID() };

    this.pending.set(true);
    this.failed.set(false);
    this.form.disable();
    try {
      this.receipt.set(
        await this.requests.submit({
          ...declaration,
          requestId: this.lastSubmission.requestId,
        }),
      );
    } catch {
      this.failed.set(true);
      this.form.enable();
    } finally {
      this.pending.set(false);
      this.status().nativeElement.focus({ preventScroll: true });
    }
  }

  downloadReceipt(): void {
    const url = URL.createObjectURL(
      new Blob([this.receipt()], { type: 'text/plain;charset=utf-8' }),
    );
    const download = document.createElement('a');
    download.href = url;
    download.download = this.withdrawal ? 'flipbase-widerruf.txt' : 'flipbase-kuendigung.txt';
    download.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
