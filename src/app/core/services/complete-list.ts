import { computed, DestroyRef, inject, signal } from '@angular/core';

/** PostgREST liefert höchstens 1000 Zeilen je Antwort; kleinere Blöcke halten jede Antwort kurz. */
export const LIST_BLOCK_SIZE = 500;
const MAX_LOAD_ATTEMPTS = 3;

interface ListBlock {
  readonly data: readonly unknown[] | null;
  readonly error: unknown;
  /** Anzahl der Zeilen ab diesem Block, nicht nur die der Antwort. */
  readonly count: number | null;
}

/** Liest den Block nach `last`; ohne `last` beginnt die Liste von vorn. */
export type ListBlockReader<T> = (last: T | undefined) => PromiseLike<ListBlock>;

type ListBlockReaders<Lists extends readonly unknown[]> = {
  readonly [Index in keyof Lists]: ListBlockReader<Lists[Index]>;
};
type CompleteLists<Lists extends readonly unknown[]> = {
  [Index in keyof Lists]: Lists[Index][];
};

interface CompleteListRead<Lists extends readonly unknown[]> {
  readonly lists: ListBlockReaders<Lists>;
  /** Prüfwert, der sich mit jeder Änderung an den Listen ändert. */
  readonly readRevision: () => PromiseLike<{
    readonly data: string | null;
    readonly error: unknown;
  }>;
  /** `false`, sobald Konto oder Rechte gewechselt haben. */
  readonly isCurrent: () => boolean;
}

async function readBlock<T>(
  read: ListBlockReader<T>,
  last: T | undefined,
): Promise<{ readonly rows: readonly T[]; readonly remaining: number }> {
  const { data, error, count } = await read(last);
  if (error) throw error;
  if (!data || count === null || (data.length === 0 && count > 0))
    throw new Error('Die Daten konnten nicht vollständig geladen werden.');
  return { rows: data as readonly T[], remaining: count - data.length };
}

async function readAllBlocks<T>(read: ListBlockReader<T>, isCurrent: () => boolean): Promise<T[]> {
  const rows: T[] = [];
  let remaining: number;
  do {
    const block = await readBlock(read, rows.at(-1));
    rows.push(...block.rows);
    remaining = block.remaining;
  } while (remaining > 0 && isCurrent());
  return rows;
}

/**
 * Liest Listen vollständig und in sich stimmig. `null`, wenn Konto oder Rechte während des
 * Ladens gewechselt haben; bei einem Fehler entsteht kein Teilergebnis.
 */
export async function readCompleteLists<const Lists extends readonly unknown[]>({
  lists,
  readRevision,
  isCurrent,
}: CompleteListRead<Lists>): Promise<CompleteLists<Lists> | null> {
  const readers = lists as readonly ListBlockReader<unknown>[];
  const firstBlocks = await Promise.all(readers.map((read) => readBlock(read, undefined)));
  if (!isCurrent()) return null;
  if (firstBlocks.every((block) => block.remaining === 0))
    return firstBlocks.map((block) => [...block.rows]) as CompleteLists<Lists>;

  const revision = async (): Promise<string> => {
    const { data, error } = await readRevision();
    if (error || !data) throw error ?? new Error('Der Prüfwert der Daten fehlt.');
    return data;
  };
  let before = await revision();
  for (let attempt = 1; attempt <= MAX_LOAD_ATTEMPTS && isCurrent(); attempt++) {
    const rows = await Promise.all(readers.map((read) => readAllBlocks(read, isCurrent)));
    if (!isCurrent()) return null;
    const after = await revision();
    if (after === before) return isCurrent() ? (rows as CompleteLists<Lists>) : null;
    before = after;
  }
  if (!isCurrent()) return null;
  throw new Error('Die Daten haben sich beim Laden mehrfach geändert. Bitte neu laden.');
}

/** Zählt die geöffneten Ansichten, die mit einer vollständigen Liste rechnen. */
export class CompleteListDemand {
  private readonly users = signal<readonly (() => boolean)[]>([]);
  readonly needed = computed(() => this.users().some((isActive) => isActive()));

  /** Meldet den Aufrufer an, solange er lebt und `isActive` zutrifft. */
  keepWhileAlive(isActive: () => boolean = () => true): void {
    const user = () => isActive();
    this.users.update((users) => [...users, user]);
    inject(DestroyRef).onDestroy(() =>
      this.users.update((users) => users.filter((entry) => entry !== user)),
    );
  }
}
