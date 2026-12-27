// Schlüssel und Startauswahl teilen sich die Community-Seiten mit ihrer Vorbereitung.

/** Aktion und Angaben zusammen bestimmen die Antwort des Servers. */
export const communityReadKey = (action: string, payload: object = {}) =>
  `community:${action}:${JSON.stringify(payload)}`;

export const TICKET_START_FILTER = { query: '', filter: 'all' };
export const FEEDBACK_START_FILTER = { query: '', kind: 'all', status: 'all', sort: 'votes' };
export const FEEDBACK_DESK_START_FILTER = {
  view: 'active',
  status: 'all',
  kind: 'all',
  query: '',
  sort: 'new',
};

/** Trifft sie nicht zu, steht das erste Ticket gleich neben der Liste. */
export const compactTicketsViewport = () =>
  typeof matchMedia === 'function' ? matchMedia('(max-width: 1023px)') : null;
