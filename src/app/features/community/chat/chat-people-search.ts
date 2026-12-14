import { computed, effect, inject, signal, untracked, type Signal } from '@angular/core';
import { CommunityApiService } from '../community-api.service';
import type { CommunityPerson } from '../community-contracts';
import { errorText } from './community-chat.models';

export function chatPeopleSearch(
  query: Signal<string | null>,
  initial: Signal<readonly CommunityPerson[]>,
) {
  const api = inject(CommunityApiService);
  const hits = signal<readonly CommunityPerson[]>([]);
  const pending = signal(false);
  const error = signal('');
  const people = computed(() => (query() === null ? [] : query() ? hits() : initial()));
  effect((onCleanup) => {
    const term = query();
    hits.set([]);
    pending.set(!!term);
    error.set('');
    if (!term) return;
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const result = await untracked(() =>
          api.request<{ people: CommunityPerson[] }>('chat_people', { query: term }),
        );
        if (!stale) hits.set(result.people);
      } catch (e) {
        if (!stale) error.set(errorText(e));
      } finally {
        if (!stale) pending.set(false);
      }
    }, 160);
    onCleanup(() => {
      stale = true;
      clearTimeout(timer);
    });
  });
  return { people, pending, error };
}
