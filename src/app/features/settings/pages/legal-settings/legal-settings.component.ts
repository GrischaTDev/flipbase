import { ChangeDetectionStrategy, Component } from '@angular/core';
import {
  LucideBuilding2,
  LucideCalendarOff,
  LucideCookie,
  LucideFileText,
  LucideShieldCheck,
  LucideUndo2,
} from '@lucide/angular';
import { flipbaseLegalDocuments } from '../../../../core/models/flipbase-legal-documents';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';

@Component({
  selector: 'app-legal-settings',
  imports: [ButtonComponent, CardComponent],
  templateUrl: './legal-settings.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LegalSettingsComponent {
  readonly documents = [
    { ...flipbaseLegalDocuments[0], icon: LucideBuilding2 },
    { ...flipbaseLegalDocuments[1], icon: LucideShieldCheck },
    { ...flipbaseLegalDocuments[2], icon: LucideFileText },
    { ...flipbaseLegalDocuments[3], icon: LucideFileText },
    {
      label: 'Cookie-Einstellungen',
      url: 'https://flipbase.de/#analyse-einstellungen',
      icon: LucideCookie,
    },
  ];
  readonly cancelIcon = LucideCalendarOff;
  readonly withdrawIcon = LucideUndo2;
}
