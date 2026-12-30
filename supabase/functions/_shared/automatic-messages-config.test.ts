import {
  createDefaultAutomaticMessagesConfig,
  hasEnabledAutomaticMessageTrigger,
  isAutomaticMessageLocalDateTime,
  isAutomaticMessagesConfig,
} from './automatic-messages-config.ts';

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

Deno.test('Standardkonfiguration für automatische Nachrichten ist gültig', () => {
  const config = createDefaultAutomaticMessagesConfig();
  assert(isAutomaticMessagesConfig(config), 'Standardkonfiguration muss gültig sein');
  assert(!hasEnabledAutomaticMessageTrigger(config), 'Standardmäßig ist kein Auslöser aktiv');
});

Deno.test('Auslöser mit Schritten, Zeitregeln und Konten-Ausschlüssen werden akzeptiert', () => {
  const base = createDefaultAutomaticMessagesConfig();
  const valid = {
    ...base,
    excludedConnectionIds: ['11111111-1111-4111-8111-111111111111'],
    absence: {
      enabled: true,
      startsAt: '2026-12-30T18:00',
      endsAt: '2027-01-05T09:00',
      mode: 'message' as const,
      templates: ['Danke für deinen Kauf von {article}! Versand ab dem 05.01.'],
    },
    triggers: {
      ...base.triggers,
      sold: {
        enabled: true,
        steps: [
          { delaySeconds: 60, templates: ['Danke für deinen Kauf von {article}!'] },
          { delaySeconds: 300, templates: ['Ich melde mich, sobald es unterwegs ist.'] },
        ],
        timeRules: [
          {
            name: 'Wochenende',
            days: [6, 7],
            startHour: null,
            endHour: null,
            templates: ['Danke! Dein Paket geht am Montag raus.'],
          },
          {
            name: 'Nacht',
            days: [],
            startHour: 22,
            endHour: 7,
            templates: ['Danke für deinen Kauf! Ich verpacke es morgen früh.'],
          },
        ],
      },
    },
  };
  assert(isAutomaticMessagesConfig(valid), 'Vollständige Konfiguration muss gültig sein');
  assert(hasEnabledAutomaticMessageTrigger(valid), 'Aktiver Auslöser muss erkannt werden');
});

Deno.test('Ungültige Abwesenheiten, Zeitregeln und Platzhalterdaten werden abgelehnt', () => {
  const base = createDefaultAutomaticMessagesConfig();

  assert(
    !isAutomaticMessagesConfig({
      ...base,
      absence: { ...base.absence, enabled: true, mode: 'message', templates: [] },
    }),
    'Abwesenheit mit Textmodus braucht mindestens eine Vorlage',
  );

  assert(
    !isAutomaticMessagesConfig({
      ...base,
      absence: { ...base.absence, enabled: true, mode: 'delay', startsAt: null, endsAt: null },
    }),
    'Verzögerte Abwesenheit braucht ein Enddatum',
  );

  assert(
    !isAutomaticMessagesConfig({
      ...base,
      absence: {
        ...base.absence,
        enabled: true,
        mode: 'pause',
        startsAt: '2026-12-31T10:00',
        endsAt: '2026-12-31T09:00',
      },
    }),
    'Endzeitpunkt vor Startzeitpunkt muss abgelehnt werden',
  );

  assert(
    !isAutomaticMessageLocalDateTime('2026-02-30T10:00'),
    'Ungültiges Kalenderdatum muss abgelehnt werden',
  );

  assert(
    !isAutomaticMessagesConfig({
      ...base,
      triggers: {
        ...base.triggers,
        sold: {
          enabled: true,
          steps: [],
          timeRules: [
            {
              name: 'Gleich',
              days: [1],
              startHour: 10,
              endHour: 10,
              templates: ['Hallo'],
            },
          ],
        },
      },
    }),
    'Gleiche Start- und Endstunde muss abgelehnt werden',
  );
});
