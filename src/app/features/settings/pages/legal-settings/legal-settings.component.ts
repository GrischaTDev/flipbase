import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import {
  LucideBuilding2,
  LucideCalendarOff,
  LucideChevronDown,
  LucideChevronRight,
  LucideDynamicIcon,
  LucideFileText,
  LucideShieldCheck,
  LucideUndo2,
} from '@lucide/angular';
import { flipbaseLegalDocuments } from '../../../../core/models/flipbase-legal-documents';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { LegalDocumentComponent } from '../../../legal/legal-document.component';

@Component({
  selector: 'app-legal-settings',
  imports: [ButtonComponent, CardComponent, LucideDynamicIcon, LegalDocumentComponent],
  templateUrl: './legal-settings.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LegalSettingsComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly params = toSignal(this.route.queryParamMap);
  readonly documents = [
    { ...flipbaseLegalDocuments[0], icon: LucideBuilding2 },
    { ...flipbaseLegalDocuments[1], icon: LucideShieldCheck },
    { ...flipbaseLegalDocuments[2], icon: LucideFileText },
    { ...flipbaseLegalDocuments[3], icon: LucideFileText },
  ];
  readonly cancelIcon = LucideCalendarOff;
  readonly privacyIcon = LucideShieldCheck;
  readonly withdrawIcon = LucideUndo2;
  readonly expandIcon = LucideChevronRight;
  readonly collapseIcon = LucideChevronDown;
  readonly selected = computed(() =>
    this.documents.find((item) => item.slug === this.params()?.get('document')),
  );
  toggleDocument(slug: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { document: this.selected()?.slug === slug ? null : slug },
    });
  }
}
