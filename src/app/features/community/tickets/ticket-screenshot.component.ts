import { ChangeDetectionStrategy, Component, inject, input, model } from '@angular/core';
import { LucidePaperclip, LucideX } from '@lucide/angular';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { ToastService } from '../../../shared/components/toast/toast.service';

export function screenshotError(file: File | null): string | null {
  if (!file) return null;
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    return 'Wähle ein Bild im Format PNG, JPEG oder WebP.';
  if (file.size === 0 || file.size > 5 * 1024 * 1024)
    return 'Das Bild muss zwischen einem Byte und 5 MB groß sein.';
  return null;
}

@Component({
  selector: 'app-ticket-screenshot',
  imports: [ButtonComponent],
  templateUrl: './ticket-screenshot.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class TicketScreenshotComponent {
  readonly compact = input(false);
  readonly disabled = input(false);
  readonly file = model<File | null>(null);
  private readonly toast = inject(ToastService);
  protected readonly attachIcon = LucidePaperclip;
  protected readonly removeIcon = LucideX;
  select(control: HTMLInputElement) {
    const file = control.files?.item(0);
    control.value = '';
    if (!file) return;
    const error = screenshotError(file);
    if (error) {
      this.file.set(null);
      this.toast.error('Screenshot nicht angehängt', error);
      return;
    }
    this.file.set(file);
  }
}
