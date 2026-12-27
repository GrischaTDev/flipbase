import { Injectable, signal } from '@angular/core';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastMessage {
  readonly id: number;
  readonly type: ToastType;
  readonly title: string;
  readonly description?: string;
  readonly persistent: boolean;
}

const DISPLAY_DURATION: Record<ToastType, number> = {
  success: 4000,
  info: 4000,
  warning: 6000,
  error: 8000,
};

@Injectable({ providedIn: 'root' })
export class ToastService {
  private nextId = 1;
  private readonly timer = new Map<number, ReturnType<typeof setTimeout>>();

  readonly toasts = signal<ToastMessage[]>([]);

  success(title: string, description?: string): number {
    return this.show('success', title, description, false);
  }

  error(title: string, description?: string): number {
    return this.show('error', title, description, true);
  }

  warning(title: string, description?: string): number {
    return this.show('warning', title, description, false);
  }

  info(title: string, description?: string): number {
    return this.show('info', title, description, false);
  }

  dismiss(id: number): void {
    this.clearTimer(id);
    this.toasts.update((list) => list.filter((toast) => toast.id !== id));
  }

  private show(
    type: ToastType,
    title: string,
    description: string | undefined,
    persistent: boolean,
  ): number {
    const toast: ToastMessage = {
      id: this.nextId++,
      type,
      title: title.trim(),
      description,
      persistent,
    };

    let discardedIds: readonly number[] = [];
    this.toasts.update((list) => {
      const extended = [...list, toast];
      const temporaryIds = new Set(
        extended
          .filter((message) => !message.persistent)
          .slice(-4)
          .map((message) => message.id),
      );
      const limited = extended.filter(
        (message) => message.persistent || temporaryIds.has(message.id),
      );
      const containedIds = new Set(limited.map((message) => message.id));
      discardedIds = list
        .filter((message) => !containedIds.has(message.id))
        .map((message) => message.id);
      return limited;
    });
    discardedIds.forEach((id) => this.clearTimer(id));

    if (!persistent) {
      this.timer.set(
        toast.id,
        setTimeout(() => this.dismiss(toast.id), DISPLAY_DURATION[type]),
      );
    }

    return toast.id;
  }

  private clearTimer(id: number): void {
    const runningTimer = this.timer.get(id);
    if (runningTimer !== undefined) clearTimeout(runningTimer);
    this.timer.delete(id);
  }
}
