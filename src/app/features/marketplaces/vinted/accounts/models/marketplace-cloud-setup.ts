import type {
  CloudSetupState,
  CloudSetupView,
  CloudSetupResult,
  CloudSetupResumeResult,
} from '../../../../../../../supabase/functions/_shared/marketplace-cloud-setup-contracts';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const states: readonly CloudSetupState[] = [
  'reserved',
  'login',
  'verified',
  'finalizing',
  'completed',
  'cleanup_pending',
  'cancelled',
];

export function parseCloudSetupView(
  response: unknown,
  expected: { workspaceId: string; connectionId?: string; setupId?: string },
): CloudSetupView {
  if (!response || typeof response !== 'object' || Array.isArray(response))
    throw new Error('Ungültige Cloud-Einrichtungsantwort');
  const fields = response as Record<string, unknown>;
  const names = [
    'workspaceId',
    'connectionId',
    'setupId',
    'state',
    'sessionId',
    'startState',
    'startActionId',
    'waitReason',
    'version',
  ];
  if (
    Object.keys(fields).length !== names.length ||
    names.some((name) => !Object.hasOwn(fields, name)) ||
    ['workspaceId', 'connectionId', 'setupId'].some(
      (name) => typeof fields[name] !== 'string' || !uuidPattern.test(fields[name]),
    ) ||
    fields['workspaceId'] !== expected.workspaceId ||
    (expected.connectionId !== undefined && fields['connectionId'] !== expected.connectionId) ||
    (expected.setupId !== undefined && fields['setupId'] !== expected.setupId) ||
    !states.includes(fields['state'] as CloudSetupState) ||
    !['idle', 'queued', 'starting', 'running'].includes(String(fields['startState'])) ||
    (fields['startActionId'] !== null &&
      (typeof fields['startActionId'] !== 'string' ||
        !uuidPattern.test(fields['startActionId']))) ||
    ![null, 'account_busy', 'pool_busy'].includes(fields['waitReason'] as string | null) ||
    typeof fields['version'] !== 'number' ||
    !Number.isSafeInteger(fields['version']) ||
    fields['version'] < 0 ||
    (fields['sessionId'] !== null &&
      (typeof fields['sessionId'] !== 'string' || !uuidPattern.test(fields['sessionId'])))
  )
    throw new Error('Ungültige Cloud-Einrichtungsantwort');
  return fields as unknown as CloudSetupView;
}

export function parseCloudSetupResult(
  response: unknown,
  expected: { workspaceId: string; connectionId?: string },
): CloudSetupResult {
  if (!response || typeof response !== 'object' || Array.isArray(response))
    throw new Error('Ungültige Cloud-Einrichtungsantwort');
  const fields = response as Record<string, unknown>;
  if (
    [
      'no_capacity',
      'purchase_pending',
      'purchase_failed',
      'limit_reached',
      'price_limit_exceeded',
    ].includes(String(fields['status'])) &&
    Object.keys(fields).length === 1
  )
    return fields as unknown as CloudSetupResult;
  if (
    fields['status'] === 'ready' &&
    Object.keys(fields).length === 2 &&
    Object.hasOwn(fields, 'setup')
  )
    return { status: 'ready', setup: parseCloudSetupView(fields['setup'], expected) };
  throw new Error('Ungültige Cloud-Einrichtungsantwort');
}

export function parseCloudSetupResumeResult(
  response: unknown,
  expected: { workspaceId: string; connectionId: string },
): CloudSetupResumeResult {
  if (!response || typeof response !== 'object' || Array.isArray(response))
    throw new Error('Ungültige Cloud-Wiederaufnahme');
  const fields = response as Record<string, unknown>;
  if (typeof fields['status'] !== 'string') throw new Error('Ungültige Cloud-Wiederaufnahme');
  if (
    ['normal', 'pending', 'unavailable'].includes(fields['status']) &&
    Object.keys(fields).length === 1
  )
    return fields as unknown as CloudSetupResumeResult;
  if (
    fields['status'] === 'ready' &&
    Object.keys(fields).length === 2 &&
    Object.hasOwn(fields, 'setup')
  ) {
    const setup = parseCloudSetupView(fields['setup'], expected);
    if (['reserved', 'login', 'verified'].includes(setup.state)) return { status: 'ready', setup };
  }
  throw new Error('Ungültige Cloud-Wiederaufnahme');
}

export type {
  CloudSetupRequest,
  CloudSetupView,
  CloudSetupResult,
  CloudSetupResumeRequest,
  CloudSetupResumeResult,
} from '../../../../../../../supabase/functions/_shared/marketplace-cloud-setup-contracts';
