import { describe, expect, it } from 'vitest';
import {
  createDefaultAutomaticMessagesConfig,
  hasEnabledAutomaticMessageTrigger,
  isAutomaticMessagesConfig,
  parseAutomaticMessageSettings,
} from './vinted-automatic-messages';

describe('Automatische Vinted-Nachrichten (Modell)', () => {
  it('akzeptiert eine gültige Serverantwort samt Verlauf', () => {
    const config = createDefaultAutomaticMessagesConfig();
    const parsed = parseAutomaticMessageSettings(
      {
        ok: true,
        workspaceId: 'ws-1',
        enabled: true,
        active: true,
        version: 3,
        config: {
          ...config,
          triggers: {
            ...config.triggers,
            sold: {
              enabled: true,
              steps: [{ delaySeconds: 60, templates: ['Danke für {article}!'] }],
              timeRules: [],
            },
          },
        },
        events: [
          {
            id: 'job-1',
            triggerEvent: 'sold',
            accountName: 'Shop A',
            itemTitle: 'Jacke',
            text: 'Danke für Jacke!',
            state: 'sent',
            errorCode: null,
            createdAt: '2026-12-29T12:00:00Z',
            dueAt: '2026-12-29T12:01:00Z',
          },
        ],
      },
      'ws-1',
    );

    expect(parsed.active).toBe(true);
    expect(parsed.events).toHaveLength(1);
    expect(hasEnabledAutomaticMessageTrigger(parsed.config)).toBe(true);
  });

  it('lehnt ungültige Abwesenheitszeiträume und fremde Arbeitsbereiche ab', () => {
    const base = createDefaultAutomaticMessagesConfig();
    expect(
      isAutomaticMessagesConfig({
        ...base,
        absence: {
          enabled: true,
          startsAt: '2026-12-31T10:00',
          endsAt: '2026-12-30T10:00',
          mode: 'pause',
          templates: [],
        },
      }),
    ).toBe(false);

    expect(() =>
      parseAutomaticMessageSettings(
        {
          ok: true,
          workspaceId: 'other',
          enabled: false,
          active: false,
          version: 0,
          config: base,
          events: [],
        },
        'ws-1',
      ),
    ).toThrow();
  });
});
