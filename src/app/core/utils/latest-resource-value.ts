import { linkedSignal, type Resource, type Signal } from '@angular/core';

/** Behält beim Neuladen den letzten Wert, solange `key` gleich bleibt; sonst `null`. */
export function latestResourceValue<T>(
  resource: Resource<T | undefined>,
  key: () => unknown,
): Signal<T | null> {
  return linkedSignal<{ key: unknown; value: T | undefined }, T | null>({
    source: () => ({ key: key(), value: resource.hasValue() ? resource.value() : undefined }),
    computation: (next, previous) =>
      next.value ?? (previous && previous.source.key === next.key ? previous.value : null),
  }).asReadonly();
}
