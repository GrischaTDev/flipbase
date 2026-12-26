interface ListAnswer {
  readonly data: readonly unknown[] | null;
  readonly error: unknown;
}

/** Eine Listenabfrage, die in einem einzigen Block mit `answer` antwortet. */
export function listQuery(answer: (workspaceId: string) => ListAnswer | Promise<ListAnswer>) {
  let workspaceId = '';
  const query = {
    select: () => query,
    eq: (column: string, value: string) => {
      if (column === 'workspace_id') workspaceId = value;
      return query;
    },
    gt: () => query,
    order: () => query,
    limit: async () => {
      const { data, error } = await answer(workspaceId);
      return { data, error, count: data?.length ?? null };
    },
  };
  return query;
}
