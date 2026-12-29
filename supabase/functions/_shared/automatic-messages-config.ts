export type AutomaticMessageTrigger =
  'sold' | 'shipment_sent' | 'order_completed' | 'feedback_received';

export type AutomaticMessageAbsenceMode = 'message' | 'pause' | 'delay';

export interface AutomaticMessageStep {
  readonly delaySeconds: number;
  readonly templates: readonly string[];
}

export interface AutomaticMessageTimeRule {
  readonly name: string;
  readonly days: readonly number[];
  readonly startHour: number | null;
  readonly endHour: number | null;
  readonly templates: readonly string[];
}

export interface AutomaticMessageTriggerConfig {
  readonly enabled: boolean;
  readonly steps: readonly AutomaticMessageStep[];
  readonly timeRules: readonly AutomaticMessageTimeRule[];
}

export interface AutomaticMessageAbsenceConfig {
  readonly enabled: boolean;
  readonly startsAt: string | null;
  readonly endsAt: string | null;
  readonly mode: AutomaticMessageAbsenceMode;
  readonly templates: readonly string[];
}

export interface VintedAutomaticMessagesConfig {
  readonly timezone: 'Europe/Berlin';
  readonly excludedConnectionIds?: readonly string[];
  readonly absence: AutomaticMessageAbsenceConfig;
  readonly triggers: Readonly<Record<AutomaticMessageTrigger, AutomaticMessageTriggerConfig>>;
}

export const AUTOMATIC_MESSAGE_TRIGGERS: readonly AutomaticMessageTrigger[] = [
  'sold',
  'shipment_sent',
  'order_completed',
  'feedback_received',
];

export const AUTOMATIC_MESSAGE_ABSENCE_MODES: readonly AutomaticMessageAbsenceMode[] = [
  'message',
  'pause',
  'delay',
];

export const MAX_AUTOMATIC_MESSAGE_DELAY_SECONDS = 604_800;

export function createDefaultAutomaticMessagesConfig(): VintedAutomaticMessagesConfig {
  return {
    timezone: 'Europe/Berlin',
    absence: {
      enabled: false,
      startsAt: null,
      endsAt: null,
      mode: 'message',
      templates: [],
    },
    triggers: {
      sold: { enabled: false, steps: [], timeRules: [] },
      shipment_sent: { enabled: false, steps: [], timeRules: [] },
      order_completed: { enabled: false, steps: [], timeRules: [] },
      feedback_received: { enabled: false, steps: [], timeRules: [] },
    },
  };
}

function isRecord(candidate: unknown): candidate is Record<string, unknown> {
  return typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate);
}

function hasExactKeys(candidate: Record<string, unknown>, expected: readonly string[]): boolean {
  const fields = Object.keys(candidate);
  return fields.length === expected.length && fields.every((field) => expected.includes(field));
}

function hasAllowedKeys(
  candidate: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  const fields = Object.keys(candidate);
  return (
    required.every((field) => Object.hasOwn(candidate, field)) &&
    fields.every((field) => required.includes(field) || optional.includes(field))
  );
}

function isValidTemplate(candidate: unknown): candidate is string {
  if (typeof candidate !== 'string') return false;
  const trimmed = candidate.trim();
  if (trimmed.length < 1 || candidate.length > 2000) return false;
  for (const character of candidate) {
    const code = character.charCodeAt(0);
    if (code < 32 && character !== '\t' && character !== '\n' && character !== '\r') return false;
  }
  return true;
}

function isTemplateList(candidate: unknown, minCount: number, maxCount = 10): boolean {
  return (
    Array.isArray(candidate) &&
    candidate.length >= minCount &&
    candidate.length <= maxCount &&
    candidate.every(isValidTemplate)
  );
}

function isDelaySeconds(candidate: unknown): candidate is number {
  return (
    typeof candidate === 'number' &&
    Number.isInteger(candidate) &&
    candidate >= 0 &&
    candidate <= MAX_AUTOMATIC_MESSAGE_DELAY_SECONDS
  );
}

/** Lokale Datum-/Zeitangabe im Format YYYY-MM-DDTHH:mm (Europe/Berlin). */
export function isAutomaticMessageLocalDateTime(candidate: unknown): candidate is string {
  if (typeof candidate !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(candidate);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || hour > 23 || minute > 59)
    return false;
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day >= 1 && day <= maxDay;
}

function isHour(candidate: unknown): candidate is number {
  return (
    typeof candidate === 'number' &&
    Number.isInteger(candidate) &&
    candidate >= 0 &&
    candidate <= 23
  );
}

function isUuid(candidate: unknown): candidate is string {
  return (
    typeof candidate === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(candidate)
  );
}

function isTimeRule(candidate: unknown): candidate is AutomaticMessageTimeRule {
  if (
    !isRecord(candidate) ||
    !hasExactKeys(candidate, ['name', 'days', 'startHour', 'endHour', 'templates'])
  )
    return false;
  const name = candidate['name'];
  if (typeof name !== 'string' || name.trim().length < 1 || name.length > 80) return false;
  const days = candidate['days'];
  if (
    !Array.isArray(days) ||
    days.length > 7 ||
    new Set(days).size !== days.length ||
    !days.every((day) => typeof day === 'number' && Number.isInteger(day) && day >= 1 && day <= 7)
  )
    return false;
  const startHour = candidate['startHour'];
  const endHour = candidate['endHour'];
  const validHours =
    (startHour === null && endHour === null) ||
    (isHour(startHour) && isHour(endHour) && startHour !== endHour);
  if (!validHours) return false;
  return isTemplateList(candidate['templates'], 1);
}

function isStep(candidate: unknown): candidate is AutomaticMessageStep {
  return (
    isRecord(candidate) &&
    hasExactKeys(candidate, ['delaySeconds', 'templates']) &&
    isDelaySeconds(candidate['delaySeconds']) &&
    isTemplateList(candidate['templates'], 1)
  );
}

function isTriggerConfig(candidate: unknown): candidate is AutomaticMessageTriggerConfig {
  if (!isRecord(candidate) || !hasExactKeys(candidate, ['enabled', 'steps', 'timeRules']))
    return false;
  if (typeof candidate['enabled'] !== 'boolean') return false;
  const steps = candidate['steps'];
  const timeRules = candidate['timeRules'];
  return (
    Array.isArray(steps) &&
    steps.length <= 5 &&
    steps.every(isStep) &&
    Array.isArray(timeRules) &&
    timeRules.length <= 20 &&
    timeRules.every(isTimeRule)
  );
}

function isAbsenceConfig(candidate: unknown): candidate is AutomaticMessageAbsenceConfig {
  if (
    !isRecord(candidate) ||
    !hasExactKeys(candidate, ['enabled', 'startsAt', 'endsAt', 'mode', 'templates'])
  )
    return false;
  const enabled = candidate['enabled'];
  const startsAt = candidate['startsAt'];
  const endsAt = candidate['endsAt'];
  const mode = candidate['mode'];
  if (typeof enabled !== 'boolean') return false;
  if (
    typeof mode !== 'string' ||
    !AUTOMATIC_MESSAGE_ABSENCE_MODES.includes(mode as AutomaticMessageAbsenceMode)
  )
    return false;
  if (startsAt !== null && !isAutomaticMessageLocalDateTime(startsAt)) return false;
  if (endsAt !== null && !isAutomaticMessageLocalDateTime(endsAt)) return false;
  if (startsAt !== null && endsAt !== null && startsAt >= endsAt) return false;
  if (enabled && mode === 'delay' && endsAt === null) return false;
  const minTemplates = enabled && mode === 'message' ? 1 : 0;
  return isTemplateList(candidate['templates'], minTemplates);
}

export function isAutomaticMessagesConfig(
  candidate: unknown,
): candidate is VintedAutomaticMessagesConfig {
  if (
    !isRecord(candidate) ||
    !hasAllowedKeys(candidate, ['timezone', 'absence', 'triggers'], ['excludedConnectionIds'])
  )
    return false;
  if (candidate['timezone'] !== 'Europe/Berlin') return false;
  if (Object.hasOwn(candidate, 'excludedConnectionIds')) {
    const excluded = candidate['excludedConnectionIds'];
    if (
      !Array.isArray(excluded) ||
      excluded.length > 100 ||
      new Set(excluded).size !== excluded.length ||
      !excluded.every(isUuid)
    )
      return false;
  }
  if (!isAbsenceConfig(candidate['absence'])) return false;
  const triggers = candidate['triggers'];
  if (!isRecord(triggers) || !hasExactKeys(triggers, AUTOMATIC_MESSAGE_TRIGGERS)) return false;
  return AUTOMATIC_MESSAGE_TRIGGERS.every((trigger) => isTriggerConfig(triggers[trigger]));
}

export function hasEnabledAutomaticMessageTrigger(config: VintedAutomaticMessagesConfig): boolean {
  return AUTOMATIC_MESSAGE_TRIGGERS.some((trigger) => config.triggers[trigger].enabled);
}
