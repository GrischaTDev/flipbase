import type {
  VintedLoginDiagnosticContext,
  VintedLoginDiagnosticEvent,
} from './vinted-browser-login.ts';

export const vintedLoginDiagnosticLimit = 16;

const attemptIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function diagnosticRecord(input: unknown): Record<string, unknown> | undefined {
  return input && typeof input === 'object' && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : undefined;
}

export function parseVintedLoginDiagnosticContext(
  input: unknown,
): VintedLoginDiagnosticContext | undefined {
  const value = diagnosticRecord(input);
  if (
    !value ||
    Object.keys(value).some((key) => !['attemptId', 'elapsedMs'].includes(key)) ||
    typeof value.attemptId !== 'string' ||
    !attemptIdPattern.test(value.attemptId) ||
    typeof value.elapsedMs !== 'number' ||
    !Number.isSafeInteger(value.elapsedMs) ||
    value.elapsedMs < 0
  )
    return undefined;
  return { attemptId: value.attemptId, elapsedMs: value.elapsedMs };
}

/** Nur feste, datenfreie Diagnosefelder dürfen die Prozessgrenze überschreiten. */
export function parseVintedLoginDiagnostic(input: unknown): VintedLoginDiagnosticEvent | undefined {
  const value = diagnosticRecord(input);
  if (
    !value ||
    Object.keys(value).some(
      (key) =>
        ![
          'event',
          'attemptId',
          'elapsedMs',
          'phase',
          'submissionAttempts',
          'submissionStarted',
          'responseConfirmed',
          'challengeDetected',
          'outcome',
          'abortKind',
          'detail',
        ].includes(key),
    ) ||
    value.event !== 'marketplace_login_diagnostic' ||
    typeof value.attemptId !== 'string' ||
    !attemptIdPattern.test(value.attemptId) ||
    typeof value.elapsedMs !== 'number' ||
    !Number.isSafeInteger(value.elapsedMs) ||
    value.elapsedMs < 0 ||
    (value.submissionAttempts !== 0 && value.submissionAttempts !== 1) ||
    typeof value.submissionStarted !== 'boolean' ||
    value.submissionStarted !== (value.submissionAttempts === 1) ||
    typeof value.responseConfirmed !== 'boolean' ||
    typeof value.challengeDetected !== 'boolean'
  )
    return undefined;
  const phase = (
    [
      'precheck',
      'authorize_init',
      'goto_login',
      'authorize_page',
      'dismiss_cookies',
      'wait_controls',
      'fill_username',
      'fill_password',
      'submit_started',
      'post_submit',
      'session_refresh_retry',
      'form_login',
      'post_submit_identify',
      'session_close',
    ] as const
  ).find((phase) => phase === value.phase);
  const outcome = (
    [
      'already_authenticated',
      'submitted',
      'verification_required',
      'interaction_required',
      'form_unavailable',
      'login_pending',
      'login_rejected',
      'authenticated',
      'unknown',
    ] as const
  ).find((outcome) => outcome === value.outcome);
  const abortKind = (
    [
      'none',
      'interaction_required',
      'user_close',
      'session_ended',
      'unexpected_page',
      'error',
    ] as const
  ).find((abortKind) => abortKind === value.abortKind);
  const detail =
    value.detail === undefined
      ? undefined
      : (
          [
            'not_reachable',
            'not_ready',
            'scale_invalid',
            'pointer_missed',
            'pointer_moved',
            'mouse_timeout',
            'focus_lost',
            'credentials_changed',
            'desktop_unavailable',
            'desktop_failed',
            'timeout',
            'other',
          ] as const
        ).find((candidate) => candidate === value.detail);
  if (!phase || !outcome || !abortKind || (value.detail !== undefined && !detail)) return undefined;
  return {
    event: 'marketplace_login_diagnostic',
    attemptId: value.attemptId,
    elapsedMs: value.elapsedMs,
    phase,
    submissionAttempts: value.submissionAttempts,
    submissionStarted: value.submissionStarted,
    responseConfirmed: value.responseConfirmed,
    challengeDetected: value.challengeDetected,
    outcome,
    abortKind,
    ...(detail ? { detail } : {}),
  };
}
