import { randomUUID } from 'node:crypto';
import type { Session } from '@supabase/supabase-js';
import { createAnonClient, createLocalAdminClient, supabaseUrl } from './local-supabase';

/** Laufzeit-Sitzung des Testkontos. Der Ordner e2e/.auth/ steht in .gitignore. */
export const AUTH_STATE_PATH = 'e2e/.auth/session.json';
export const APP_ORIGIN = 'http://127.0.0.1:4200';
/** Derselbe Schlüssel, unter dem supabase-js im Browser die Sitzung ablegt. */
export const AUTH_STORAGE_KEY = `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;

const MIN_SESSION_SECONDS_REMAINING = 120;

function remainingSeconds(session: Session): number {
  const expiresAt = session.expires_at;
  if (expiresAt === undefined || !Number.isFinite(expiresAt)) {
    throw new Error('Die Sitzung des Testkontos enthält kein Ablaufdatum (expires_at).');
  }
  return expiresAt - Math.floor(Date.now() / 1000);
}

export interface LocalTestAccount {
  readonly session: Session;
  readonly workspaceId: string;
}

/**
 * Die lokale Admin-API erzeugt ausschließlich den neuen Testnutzer und bereitet
 * sein automatisch angelegtes Konto vor. Anmeldung und Fachaktionen laufen
 * mit den Rechten dieses Nutzers. Sein Passwort bleibt in diesem Aufruf.
 */
export async function createLocalTestAccount(): Promise<LocalTestAccount> {
  const email = `e2e-${randomUUID()}@flipbase.local`;
  const password = randomUUID();
  const admin = createLocalAdminClient();
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (createError || !created.user) {
    throw new Error(
      `Testkonto konnte nicht angelegt werden: ${createError?.message ?? 'kein Nutzer'}`,
    );
  }
  const { data: membership, error: membershipError } = await admin
    .from('workspace_members')
    .select('workspace_id,role')
    .eq('user_id', created.user.id)
    .single();
  if (membershipError || membership?.role !== 'owner' || !membership.workspace_id) {
    throw new Error(
      `Eindeutige Inhaberschaft des Testkontos fehlt: ${membershipError?.message ?? 'ungültige Zuordnung'}`,
    );
  }
  const { data: prepared, error: setupError } = await admin
    .from('workspaces')
    .update({ setup_completed_at: new Date().toISOString() })
    .eq('id', membership.workspace_id)
    .select('id')
    .single();
  if (setupError || prepared?.id !== membership.workspace_id) {
    throw new Error(
      `Testkonto konnte nicht vorbereitet werden: ${setupError?.message ?? 'keine Aktualisierung'}`,
    );
  }

  const { data, error } = await createAnonClient().auth.signInWithPassword({ email, password });
  if (error || !data.session) {
    throw new Error(
      `Testkonto konnte nicht angemeldet werden: ${error?.message ?? 'keine Sitzung'}`,
    );
  }
  if (data.session.user.id !== created.user.id) {
    throw new Error('Die Testsitzung gehört nicht zum neu angelegten Konto.');
  }
  if (remainingSeconds(data.session) < MIN_SESSION_SECONDS_REMAINING) {
    throw new Error('Die neue Testsitzung muss noch mindestens 120 Sekunden gültig sein.');
  }
  return { session: data.session, workspaceId: prepared.id };
}

export function sessionStorageState(session: Session) {
  return {
    cookies: [],
    origins: [
      {
        origin: APP_ORIGIN,
        localStorage: [{ name: AUTH_STORAGE_KEY, value: JSON.stringify(session) }],
      },
    ],
  };
}
