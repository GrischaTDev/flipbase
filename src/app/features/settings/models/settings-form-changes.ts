import type { FormControl } from '@angular/forms';

// Angular behält „dirty“ auch dann bei, wenn der geladene Wert wiederhergestellt wurde.
export function hasSettingsChanges(controls: Record<string, FormControl<unknown>>): boolean {
  return Object.values(controls).some((control) => {
    const value = control.value;
    return typeof value === 'string'
      ? value.trim() !== String(control.defaultValue ?? '').trim()
      : value !== control.defaultValue;
  });
}
