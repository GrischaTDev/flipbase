import assert from 'node:assert/strict';
import { handleWebhook, type WebhookPorts } from './handler.ts';
import { defaultSettings, publicSettings, settingsPatch } from './webhook-settings.ts';

const workspaceId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const saleId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const secret = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz';
function fixture() {
  const calls: string[] = [];
  const row = { ...defaultSettings, discord_enabled: true, discord_webhook_url: secret };
  const ports: WebhookPorts = {
    authorize: async () => true,
    administer: async () => true,
    read: async () => {
      calls.push('read');
      return row;
    },
    save: async (_workspaceId, patch) => {
      calls.push('save');
      return Object.assign(row, patch);
    },
    claim: async () => {
      calls.push('claim');
      return true;
    },
    complete: async () => undefined,
    sale: async () => ({ price: 21.98, platform: 'Vinted', title: 'Artikel', profit: 5, roi: 50 }),
    fetch: async (target, options) => {
      calls.push(String(target));
      assert.equal(options?.redirect, 'error');
      return new Response(null, { status: 204 });
    },
  };
  return { ports, calls, row };
}
Deno.test('Prüft den Kontozugriff vor dem Lesen, Speichern und Versenden', async () => {
  for (const action of ['read', 'save', 'test', 'sale']) {
    const { ports, calls } = fixture();
    ports.authorize = async () => false;
    await assert.rejects(
      handleWebhook({ action, workspaceId, channel: 'discord', saleId, settings: {} }, ports),
      { message: 'Du hast keinen Zugriff auf dieses Flipbase-Konto.' },
    );
    assert.deepEqual(calls, []);
  }
});
Deno.test('Browser erhält weder gespeicherte noch frisch übermittelte Zugangsdaten', async () => {
  const { ports, row } = fixture();
  for (const action of ['read', 'save']) {
    const result = await handleWebhook(
      { action, workspaceId, settings: { discordWebhookUrl: secret } },
      ports,
    );
    assert.equal(JSON.stringify(result).includes(secret), false);
    assert.deepEqual(result, publicSettings(row));
  }
});
Deno.test('Leere Eingaben behalten Zugangsdaten; explizites Löschen entfernt sie', () => {
  assert.deepEqual(
    settingsPatch({ discordWebhookUrl: '', telegramBotToken: '  ', soundEnabled: false }),
    { sound_enabled: false },
  );
  assert.deepEqual(settingsPatch({ clearCredentials: ['telegram'] }), {
    telegram_bot_token: null,
    telegram_chat_id: null,
  });
  assert.throws(() => settingsPatch({ clearCredentials: ['discord'], discordWebhookUrl: secret }));
});
Deno.test('Neue und bestehende Konfigurationen erben den bisherigen Tonstatus', async () => {
  const { ports, row } = fixture();
  ports.read = async () => null;
  const blank = (await handleWebhook({ action: 'read', workspaceId }, ports)) as ReturnType<
    typeof publicSettings
  >;
  assert.equal(blank.soundEnabled, true);
  assert.equal(blank.saleSoundEnabled, true);
  row.sound_enabled = false;
  ports.read = async () => row;
  const legacy = (await handleWebhook({ action: 'read', workspaceId }, ports)) as ReturnType<
    typeof publicSettings
  >;
  assert.equal(legacy.soundEnabled, false);
  assert.equal(legacy.saleSoundEnabled, false);
});
Deno.test(
  'Allgemeine und Verkaufstöne werden in allen Kombinationen getrennt gespeichert',
  async () => {
    for (const soundEnabled of [false, true]) {
      for (const saleSoundEnabled of [false, true]) {
        const { ports, row } = fixture();
        const result = (await handleWebhook(
          { action: 'save', workspaceId, settings: { soundEnabled, saleSoundEnabled } },
          ports,
        )) as ReturnType<typeof publicSettings>;
        assert.equal(row.sound_enabled, soundEnabled);
        assert.equal(row.sale_sound_enabled, saleSoundEnabled);
        assert.equal(result.soundEnabled, soundEnabled);
        assert.equal(result.saleSoundEnabled, saleSoundEnabled);
        const read = await handleWebhook({ action: 'read', workspaceId }, ports);
        assert.deepEqual(read, result);
        assert.equal(row.discord_webhook_url, secret);
      }
    }
  },
);
Deno.test('Teiländerungen erhalten den jeweils anderen Tonstatus', async () => {
  const { ports, row } = fixture();
  await handleWebhook(
    { action: 'save', workspaceId, settings: { saleSoundEnabled: false } },
    ports,
  );
  assert.equal(row.sound_enabled, true);
  assert.equal(row.sale_sound_enabled, false);
  await handleWebhook({ action: 'save', workspaceId, settings: { soundEnabled: false } }, ports);
  assert.equal(row.sale_sound_enabled, false);
});
Deno.test('Beide Tonschalter akzeptieren ausschließlich boolesche Werte', async () => {
  for (const key of ['soundEnabled', 'saleSoundEnabled']) {
    for (const value of [null, 'true', 'false', 0, 1, [], {}]) {
      const { ports, calls } = fixture();
      await assert.rejects(
        handleWebhook({ action: 'save', workspaceId, settings: { [key]: value } }, ports),
      );
      assert.equal(calls.includes('save'), false);
    }
  }
});
Deno.test('Discord- und Telegram-Adressen können nicht auf beliebige Server zeigen', async () => {
  for (const discordWebhookUrl of [
    'http://discord.com/api/webhooks/1/x',
    secret.replace('discord.com', 'discord.com.evil.test'),
    secret + '?redirect=http://127.0.0.1',
    'https://127.0.0.1/',
  ])
    assert.throws(() => settingsPatch({ discordWebhookUrl }));
  assert.throws(() => settingsPatch({ telegramBotToken: '12345:foo/../../evil' }));
  const { ports, row, calls } = fixture();
  row.discord_webhook_url = 'https://127.0.0.1/old-secret';
  await assert.rejects(handleWebhook({ action: 'test', workspaceId, channel: 'discord' }, ports));
  assert.equal(
    calls.some((call) => call.startsWith('https://')),
    false,
  );
});
Deno.test('Testversand prüft Anbieterantwort und Versandlimit', async () => {
  const { ports, calls } = fixture();
  assert.deepEqual(
    await handleWebhook({ action: 'test', workspaceId, channel: 'discord' }, ports),
    { success: true, sent: 1 },
  );
  assert.equal(calls.at(-1), secret);
  ports.claim = async () => false;
  await assert.rejects(handleWebhook({ action: 'test', workspaceId, channel: 'discord' }, ports));
  ports.claim = async () => true;
  ports.fetch = async () => new Response(null, { status: 429 });
  await assert.rejects(handleWebhook({ action: 'test', workspaceId, channel: 'discord' }, ports));
});
Deno.test(
  'Verkäufe stammen aus dem freigegebenen Konto und werden bei Wiederholung nicht erneut versendet',
  async () => {
    const { ports, calls } = fixture();
    let claimed = false;
    ports.claim = async () => {
      const previous = claimed;
      claimed = true;
      return !previous;
    };
    for (let attempt = 0; attempt < 2; attempt++)
      await handleWebhook({ action: 'sale', workspaceId, saleId, message: 'injected' }, ports);
    assert.equal(calls.filter((call) => call === secret).length, 1);
    ports.sale = async () => null;
    await assert.rejects(handleWebhook({ action: 'sale', workspaceId, saleId }, ports));
  },
);
Deno.test(
  'Ausfall von Discord verhindert Telegram nicht und bestätigt nur erfolgreiche Kanäle',
  async () => {
    const { ports, row, calls } = fixture();
    row.telegram_enabled = true;
    row.telegram_bot_token = '123456:abcdefghijklmnopqrstuvwxyz';
    row.telegram_chat_id = '1234';
    const completed: string[] = [];
    ports.complete = async (_workspaceId, _event, channel) => {
      completed.push(channel);
    };
    ports.fetch = async (target, options) => {
      calls.push(String(target));
      if (String(target).includes('discord.com')) return new Response(null, { status: 429 });
      const body = JSON.parse(String(options?.body));
      assert.match(body.text, /Artikel/);
      assert.match(body.text, /Reingewinn: 5,00/);
      assert.match(body.text, /ROI: 50%/);
      return Response.json({ ok: true });
    };
    await assert.rejects(handleWebhook({ action: 'sale', workspaceId, saleId }, ports));
    assert.equal(
      calls.some((call) => call.includes('api.telegram.org')),
      true,
    );
    assert.deepEqual(completed, ['telegram']);
  },
);

Deno.test(
  'Mitglieder dürfen lesen und Verkaufsmeldungen senden, aber keine Ziele ändern oder testen',
  async () => {
    for (const action of ['save', 'test']) {
      const { ports, calls } = fixture();
      ports.administer = async () => false;
      await assert.rejects(
        handleWebhook({ action, workspaceId, channel: 'discord', settings: {} }, ports),
      );
      assert.deepEqual(calls, []);
    }
    for (const action of ['read', 'sale']) {
      const { ports, calls } = fixture();
      ports.administer = async () => false;
      await handleWebhook({ action, workspaceId, saleId }, ports);
      assert.ok(calls.includes('read'));
    }
  },
);
