import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { NgOptimizedImage } from '@angular/common';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  LucideArrowLeft as ArrowLeft,
  LucideMoon as Moon,
  LucideSun as Sun,
} from '@lucide/angular';
import { environment } from '../../../../../environments/environment';
import { ThemeService } from '../../../../core/services/theme.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import {
  SegmentedChoiceComponent,
  type SegmentedChoiceOption,
} from '../../../../shared/components/segmented-choice/segmented-choice.component';

/**
 * Rahmen der Seiten vor der App: Anmeldung, Registrierung und abgelaufener Zugang.
 * Die Überschrift im Inhalt trägt die ID `auth-page-title`. Aktionen mit dem Attribut
 * `auth-page-footer` ersetzen den Link zur Startseite.
 */
@Component({
  selector: 'app-auth-page-layout',
  imports: [NgOptimizedImage, TranslatePipe, ButtonComponent, SegmentedChoiceComponent],
  templateUrl: './auth-page-layout.component.html',
  host: { class: 'block fb-admin' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AuthPageLayoutComponent {
  private readonly translate = inject(TranslateService);
  readonly themeService = inject(ThemeService);
  readonly wide = input(false);

  readonly arrowLeftIcon = ArrowLeft;
  readonly sunIcon = Sun;
  readonly moonIcon = Moon;
  readonly landingUrl = environment.landingUrl;
  readonly languageOptions: readonly SegmentedChoiceOption<string>[] = [
    { value: 'de', label: 'DE' },
    { value: 'en', label: 'EN' },
  ];
  readonly currentLanguage = signal<string>(this.translate.currentLang() || 'de');

  switchLanguage(language: string): void {
    this.currentLanguage.set(language);
    this.translate.use(language);
  }
}
