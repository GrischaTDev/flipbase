/** Antwort einer Tabelle samt Gesamtzahl, wie die App sie zum Vollständigkeitsabgleich liest. */
export function listTableResponse(rows: readonly unknown[]) {
  return {
    json: rows,
    headers: {
      'content-range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0',
      'access-control-expose-headers': 'content-range',
    },
  };
}
