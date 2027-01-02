import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const profileId = 'chromium_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export async function profileRoot(expiresAt: number): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'flipbase-direct-'));
  const directory = join(root, profileId, 'camoucat');
  await mkdir(directory, { recursive: true });
  const database = new DatabaseSync(join(directory, 'cookies.sqlite'));
  try {
    database.exec('create table moz_cookies (host text, name text, value text)');
    const insert = database.prepare('insert into moz_cookies values (?, ?, ?)');
    const token = `h.${Buffer.from(JSON.stringify({ exp: expiresAt / 1000, scope: 'user' })).toString('base64url')}.s`;
    for (const [host, name, value] of [
      ['.vinted.de', 'access_token_web', token],
      ['.vinted.de', 'refresh_token_web', 'refresh-secret'],
      ['.vinted.de', 'cf_clearance', 'clearance-secret'],
      ['.vinted.de', 'datadome', 'datadome-secret'],
      ['.www.vinted.de', '__cf_bm', 'bm-secret'],
      ['www.vinted.de', 'anon_id', 'abc'],
      ['.example.com', 'foreign', 'foreign-secret'],
      ['.vinted.de', 'invalid', 'broken\nvalue'],
    ] as const)
      insert.run(host, name, value);
  } finally {
    database.close();
  }
  return root;
}
