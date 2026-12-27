import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of, startWith, switchMap, timer } from 'rxjs';
import { ToastService } from '../../../../../../shared/components/toast/toast.service';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { ProductThumbnailComponent } from '../../../../../../shared/components/product-thumbnail/product-thumbnail.component';
import { LucideCamera, LucidePencil } from '@lucide/angular';
import type {
  VintedProfileDetails,
  VintedProfilePhoto,
  VintedProfileOption,
} from '../../models/vinted-profile-edit.models';
import { VintedCloudBrowserComponent } from '../vinted-cloud-browser/vinted-cloud-browser.component';
import { prepareVintedProfilePhoto } from '../../services/vinted-profile-photo';
import {
  VintedEditUnconfirmedError,
  VintedProfileConflictError,
} from '../../services/vinted-cloud-browser-api.service';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { parseVintedAccountAction } from '../../../actions/models/vinted-account-action';

@Component({
  selector: 'app-vinted-profile-editor',
  imports: [
    ReactiveFormsModule,
    ButtonComponent,
    NoticeBannerComponent,
    TextFieldComponent,
    CustomSelectComponent,
    CustomCheckboxComponent,
    ModalShellComponent,
    VintedCloudBrowserComponent,
    ProductThumbnailComponent,
  ],
  templateUrl: './vinted-profile-editor.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedProfileEditorComponent {
  readonly username = input<string | null>(null);
  readonly connectionId = input.required<string>();
  readonly store = inject(MarketplaceAccountStore);
  private readonly builder = inject(FormBuilder);
  readonly form = this.builder.nonNullable.group({
    about: ['', [Validators.maxLength(2000)]],
    showCity: [true],
    language: ['', Validators.required],
  });
  readonly currentProfile = computed(() => {
    const snapshot = this.store.snapshot();
    return snapshot?.connectionId === this.connectionId() ? snapshot.profile : null;
  });
  readonly original = signal<VintedProfileDetails | null>(null);
  readonly selectedCity = signal<VintedProfileOption | null>(null);
  readonly cityQuery = signal('');
  readonly photo = signal<VintedProfilePhoto | null>(null);
  readonly preview = signal<string | null>(null);
  readonly requiresReload = signal(false);
  readonly usernameDialogOpen = signal(false);
  private readonly usernameBrowser = viewChild<VintedCloudBrowserComponent>('usernameBrowser');
  readonly returnToUsername = signal(false);
  private readonly toast = inject(ToastService);
  readonly photoFocus = signal(false);
  readonly cameraIcon = LucideCamera;
  private readonly fields = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });
  readonly hasChanges = computed(() => {
    const original = this.original();
    const fields = this.fields();
    const city = this.selectedCity()?.label;
    return (
      !!original &&
      (!!this.photo() ||
        fields.about !== original.about ||
        fields.language !== original.language ||
        fields.showCity !== original.showCity ||
        (!!city && city !== original.city))
    );
  });
  readonly pencilIcon = LucidePencil;
  readonly languageOptions = computed(
    () =>
      this.original()?.languages.map((language) => ({
        value: language.id,
        label: language.label,
      })) ?? [],
  );
  readonly editing = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  private readonly cityRequest = computed(() => {
    const query = this.cityQuery().trim();
    return this.editing() && query.length >= 2 && query.length <= 80
      ? { query, connectionId: this.connectionId(), selection: this.store.selectionVersion() }
      : null;
  });
  private readonly cityResults = toSignal(
    toObservable(this.cityRequest).pipe(
      switchMap((request) =>
        request
          ? timer(350).pipe(
              switchMap(() => this.store.searchProfileCities(request.connectionId, request.query)),
              map((cities) => ({ request, cities, error: '' })),
              catchError(() =>
                of({ request, cities: [], error: 'Städte konnten nicht geladen werden.' }),
              ),
              startWith(null),
            )
          : of(null),
      ),
    ),
  );
  private readonly matchingCities = computed(() => {
    const result = this.cityResults();
    return result?.request === this.cityRequest() ? result : null;
  });
  readonly citySearchLabel = computed(() => {
    const term = this.cityQuery().trim();
    if (term.length < 2) return 'Mindestens zwei Zeichen eingeben';
    if (term.length > 80) return 'Höchstens 80 Zeichen eingeben';
    const result = this.matchingCities();
    return result ? result.error || 'Keine Stadt gefunden' : 'Städte werden gesucht …';
  });
  readonly cityOptions = computed(() => {
    const selected = this.selectedCity();
    const original = this.original()?.city;
    const matches = this.matchingCities();
    return [
      ...(original || selected ? [{ value: '', label: original || 'Kein Standort' }] : []),
      ...(selected ? [{ value: selected.id, label: selected.label }] : []),
      ...(matches?.cities ?? [])
        .filter((city) => city.id !== selected?.id && city.label !== original)
        .map((city) => ({
          value: city.id,
          label: city.label,
          searchText: matches?.request.query,
        })),
    ];
  });
  private revision = 0;
  private pendingSave: number | null = null;

  constructor() {
    effect(() => {
      this.connectionId();
      this.store.selectionVersion();
      untracked(() => {
        this.revision++;
        this.pendingSave = null;
        this.busy.set(false);
        this.editing.set(false);
        this.error.set(null);
        this.original.set(null);
        this.photo.set(null);
        this.preview.set(null);
        this.requiresReload.set(false);
      });
    });
    const accepted = (event: Event) => {
      if (!(event instanceof CustomEvent) || this.pendingSave !== this.revision) return;
      const connection = this.store.selectedConnection();
      if (!connection || !this.isCurrent(connection.connectionId)) return;
      try {
        const action = parseVintedAccountAction(event.detail, connection);
        if (action.kind !== 'profile_details_save') return;
        this.pendingSave = null;
        this.editing.set(false);
        this.busy.set(false);
      } catch {
        return;
      }
    };
    window.addEventListener('flipbase-account-action-accepted', accepted);
    inject(DestroyRef).onDestroy(() => {
      this.revision++;
      window.removeEventListener('flipbase-account-action-accepted', accepted);
    });
  }

  async open(photoFocus = false, force = false): Promise<void> {
    if (this.busy()) return;
    this.photoFocus.set(photoFocus);
    const revision = ++this.revision;
    const selection = this.store.selectionVersion();
    const connectionId = this.connectionId();
    const snapshot = this.currentProfile();
    this.error.set(null);
    const resetDraft = !force || !!this.original();
    this.original.set(null);
    if (resetDraft) this.form.reset({ about: snapshot?.bio ?? '', showCity: false, language: '' });
    this.cityQuery.set('');
    this.selectedCity.set(null);
    this.photo.set(null);
    this.preview.set(null);
    this.requiresReload.set(false);
    this.usernameDialogOpen.set(false);
    this.returnToUsername.set(false);
    this.editing.set(true);
    try {
      const profile = await this.store.readProfileDetails(connectionId, force);
      if (revision !== this.revision || !this.isCurrent(connectionId, selection)) return;
      this.original.set(profile);
      if (!this.form.controls.about.dirty) this.form.controls.about.setValue(profile.about);
      this.form.patchValue({ showCity: profile.showCity, language: profile.language });
      if (photoFocus && !profile.canUploadPhoto)
        this.toast.info('Vinted gibt den Profilbild-Upload für dieses Konto derzeit nicht frei.');
    } catch (error) {
      if (revision === this.revision && this.isCurrent(connectionId, selection)) {
        this.error.set(
          error instanceof Error ? error.message : 'Die Profildaten konnten nicht geladen werden.',
        );
      }
    } finally {
      if (revision === this.revision && !this.isCurrent(connectionId, selection)) this.close();
    }
  }

  async save(): Promise<void> {
    const original = this.original();
    if (
      !original ||
      !this.hasChanges() ||
      this.form.invalid ||
      this.busy() ||
      this.requiresReload()
    )
      return;
    const revision = ++this.revision;
    const selection = this.store.selectionVersion();
    this.pendingSave = revision;
    this.busy.set(true);
    this.error.set(null);
    const connectionId = this.connectionId();
    try {
      const fields = this.form.getRawValue();
      const city = this.selectedCity();
      const photo = this.photo();
      const result = await this.store.saveProfileDetails(
        connectionId,
        {
          about: fields.about,
          city: city?.label ?? original.city,
          ...(city ? { cityId: city.id } : {}),
          showCity: fields.showCity,
          language: fields.language,
          ...(photo ? { photo } : {}),
        },
        original,
      );
      if (revision !== this.revision || !this.isCurrent(connectionId, selection)) return;
      if (result.cachePending)
        this.toast.warning(
          'Bei Vinted gespeichert. Der lokale Profilstand konnte noch nicht gesichert werden.',
        );
      else this.toast.success('Dein Profil wurde bei Vinted gespeichert.');
      this.editing.set(false);
    } catch (error) {
      if (revision === this.revision && this.isCurrent(connectionId, selection)) {
        this.requiresReload.set(
          error instanceof VintedEditUnconfirmedError ||
            error instanceof VintedProfileConflictError,
        );
        this.error.set(
          error instanceof Error
            ? error.message
            : 'Die Profiländerung konnte nicht bestätigt werden.',
        );
      }
    } finally {
      if (revision === this.revision) {
        this.pendingSave = null;
        this.busy.set(false);
      }
    }
  }

  close(): void {
    if (!this.busy()) {
      this.revision++;
      this.pendingSave = null;
      this.editing.set(false);
    }
  }

  async reload(): Promise<void> {
    await this.open(false, true);
  }

  requestUsernameClose(): void {
    const browser = this.usernameBrowser();
    if (browser?.store.accountPage()) {
      if (!browser.store.busy()) void browser.finishAccountPage();
    } else {
      this.closeUsernameDialog();
    }
  }

  closeUsernameDialog(): void {
    this.returnToUsername.set(true);
    this.photoFocus.set(false);
    this.usernameDialogOpen.set(false);
  }

  chooseCity(id: string | null): void {
    if (!id) this.selectedCity.set(null);
    else if (id !== this.selectedCity()?.id) {
      const match = this.matchingCities()?.cities.find((city) => city.id === id);
      if (match) this.selectedCity.set(match);
    }
  }

  async selectPhoto(event: Event): Promise<void> {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || this.busy()) return;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const connectionId = this.connectionId();
    const selection = this.store.selectionVersion();
    const revision = this.revision;
    this.busy.set(true);
    this.error.set(null);
    try {
      const prepared = await prepareVintedProfilePhoto(file);
      if (revision !== this.revision || !this.isCurrent(connectionId, selection)) return;
      this.photo.set(prepared.photo);
      this.preview.set(prepared.preview);
    } catch (error) {
      if (revision === this.revision && this.isCurrent(connectionId, selection))
        this.error.set(
          error instanceof Error ? error.message : 'Das Profilbild konnte nicht geladen werden.',
        );
    } finally {
      if (revision === this.revision) this.busy.set(false);
    }
  }

  private isCurrent(connectionId: string, selection?: number): boolean {
    return (
      this.connectionId() === connectionId &&
      this.store.selectedConnection()?.connectionId === connectionId &&
      (selection === undefined || selection === this.store.selectionVersion())
    );
  }
}
