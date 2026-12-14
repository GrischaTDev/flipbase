import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  AUTH_STATE_PATH,
  createLocalTestAccount,
  sessionStorageState,
} from './support/test-account';

/** Ausgangssitzung für Tests, die keine eigene Konto-Fixture verwenden. */
export default async function globalSetup(): Promise<void> {
  const { session } = await createLocalTestAccount();
  await mkdir(dirname(AUTH_STATE_PATH), { recursive: true });
  await writeFile(AUTH_STATE_PATH, JSON.stringify(sessionStorageState(session)), 'utf8');
}
