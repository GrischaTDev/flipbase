import { inject, Injectable, signal } from '@angular/core';
import { CommunityApiService } from '../community-api.service';

interface NewTicket {
  title: string;
  category: string;
  admin: false;
}
interface Reply {
  id: number;
  admin: boolean;
  waiting?: boolean;
}

/** Je Entwurf eine Sende-ID, damit das Wiederholen nach einer verlorenen Antwort sicher ist. */
@Injectable()
export class TicketMessageService {
  private readonly api = inject(CommunityApiService);
  private readonly attempts = new Map<
    number,
    { key: string; file: File | null; requestId: string }
  >();
  readonly sending = signal<ReadonlySet<number>>(new Set());

  async submit(details: NewTicket | Reply, body: string, file: File | null): Promise<number> {
    const thread = 'id' in details ? details.id : 0;
    if (this.sending().has(thread)) throw new Error('Nachricht wird bereits gesendet.');
    this.sending.update((ids) => new Set(ids).add(thread));
    const key = JSON.stringify({ ...details, body });
    const previous = this.attempts.get(thread);
    const retry = previous?.key === key && previous.file === file;
    let path: string | null = null;
    try {
      const requestId = retry ? previous.requestId : crypto.randomUUID();
      this.attempts.set(thread, { key, file, requestId });
      path = file ? await this.api.upload(file) : null;
      const id = await this.api.request<number>('id' in details ? 'ticket_send' : 'ticket_create', {
        ...details,
        body,
        path,
        requestId,
      });
      this.attempts.delete(thread);
      return id;
    } finally {
      // Bei einer Wiederholung kann ein ungenutzter zweiter Upload zurückbleiben.
      // Auf dem Server dürfen nur ungebundene Bilder entfernt werden.
      if (path && (retry || this.attempts.has(thread)))
        void this.api.discard(path).catch(() => undefined);
      this.sending.update((ids) => {
        const next = new Set(ids);
        next.delete(thread);
        return next;
      });
    }
  }
}
