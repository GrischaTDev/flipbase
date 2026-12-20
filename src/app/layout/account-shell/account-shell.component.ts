import { PageLayoutService } from '../../core/services/page-layout.service';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { HeaderComponent } from '../header/header.component';

@Component({
  selector: 'app-account-shell',
  imports: [HeaderComponent, RouterOutlet],
  templateUrl: './account-shell.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.new-design]': 'newDesign()',
    class: 'fb-admin flex h-dvh flex-col bg-fb-bg text-fb-text-primary',
  },
})
export class AccountShellComponent {
  protected readonly newDesign = inject(PageLayoutService).newDesign;
}
