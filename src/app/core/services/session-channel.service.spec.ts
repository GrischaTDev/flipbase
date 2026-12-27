import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { SessionChannelService } from './session-channel.service';
import { SupabaseService } from './supabase.service';

function buildService() {
  const tokens: string[] = [];
  const channel = {
    on: () => channel,
    subscribe: () => channel,
  };

  const supabase = {
    client: {
      realtime: {
        setAuth: (token: string) => tokens.push(token),
      },
      channel: () => channel,
      removeChannel: async () => 'ok',
    },
  } as unknown as SupabaseService;

  const injector = Injector.create({
    providers: [{ provide: SupabaseService, useValue: supabase }],
  });

  return {
    service: runInInjectionContext(injector, () => new SessionChannelService()),
    tokens,
  };
}

describe('SessionChannelService: Token-Erneuerung', () => {
  it('gibt einem bestehenden Sitzungskanal den erneuerten Access-Token', () => {
    const { service, tokens } = buildService();

    service.connect('nutzer-1', 'token-alt', () => undefined);
    service.connect('nutzer-1', 'token-neu', () => undefined);

    expect(tokens).toEqual(['token-alt', 'token-neu']);
  });
});
