import type { IncomingMessage } from 'node:http';
import type { BrowserDragPoint } from './cloud-browser-contracts.ts';
import type { BrowserSessionScope } from './marketplace-browser-session-broker.ts';
import { parseBuyerRequest } from '../../../supabase/functions/_shared/vinted-buyer.mts';

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const bodyLimit = 16 * 1024;
export class RequestError extends Error {
  readonly status: number;

  constructor(status: number) {
    super('Ungültige Browseranfrage');
    this.status = status;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function readBody(
  request: IncomingMessage,
  limit = bodyLimit,
): Promise<Record<string, unknown>> {
  const declaredSize = Number(request.headers['content-length']);
  if (Number.isFinite(declaredSize) && declaredSize > limit) throw new RequestError(413);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) throw new RequestError(413);
    chunks.push(buffer);
  }
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (isRecord(value)) return value;
  } catch {
    // Öffentliche Antworten enthalten weder Nutzereingaben noch Parserdetails.
  }
  throw new RequestError(400);
}

export function scopeOf(
  body: Record<string, unknown>,
  userId: string,
  token: string,
): BrowserSessionScope {
  if (
    typeof body['workspaceId'] !== 'string' ||
    !uuidPattern.test(body['workspaceId']) ||
    typeof body['connectionId'] !== 'string' ||
    !uuidPattern.test(body['connectionId'])
  )
    throw new RequestError(400);
  return {
    workspaceId: body['workspaceId'],
    connectionId: body['connectionId'],
    userId,
    userAccessToken: token,
  };
}

export function inputOf(
  body: Record<string, unknown>,
):
  | { kind: 'click'; x: number; y: number }
  | { kind: 'drag'; points: BrowserDragPoint[] }
  | { kind: 'type'; value: string }
  | { kind: 'press'; key: 'Enter' | 'Tab' | 'Escape' | 'Backspace' } {
  const input = body['input'];
  if (!isRecord(input)) throw new RequestError(400);
  if (input['kind'] === 'drag') {
    const suppliedPoints = input['points'];
    if (!Array.isArray(suppliedPoints) || suppliedPoints.length < 2 || suppliedPoints.length > 128)
      throw new RequestError(400);
    const points: BrowserDragPoint[] = [];
    let previousElapsedMs = -1;
    for (const point of suppliedPoints) {
      if (
        !isRecord(point) ||
        typeof point['x'] !== 'number' ||
        typeof point['y'] !== 'number' ||
        !Number.isFinite(point['x']) ||
        !Number.isFinite(point['y']) ||
        point['x'] < 0 ||
        point['x'] >= 1 ||
        point['y'] < 0 ||
        point['y'] >= 1 ||
        typeof point['elapsedMs'] !== 'number' ||
        !Number.isInteger(point['elapsedMs']) ||
        point['elapsedMs'] < 0 ||
        point['elapsedMs'] > 15_000 ||
        (points.length === 0 && point['elapsedMs'] !== 0) ||
        point['elapsedMs'] <= previousElapsedMs
      )
        throw new RequestError(400);
      points.push({ x: point['x'], y: point['y'], elapsedMs: point['elapsedMs'] });
      previousElapsedMs = point['elapsedMs'];
    }
    return { kind: 'drag', points };
  }
  if (
    input['kind'] === 'click' &&
    typeof input['x'] === 'number' &&
    typeof input['y'] === 'number' &&
    Number.isFinite(input['x']) &&
    Number.isFinite(input['y']) &&
    input['x'] >= 0 &&
    input['x'] < 1 &&
    input['y'] >= 0 &&
    input['y'] < 1
  )
    return { kind: 'click', x: input['x'], y: input['y'] };
  if (
    input['kind'] === 'type' &&
    typeof input['value'] === 'string' &&
    input['value'].length > 0 &&
    input['value'].length <= 256
  )
    return { kind: 'type', value: input['value'] };
  if (
    input['kind'] === 'press' &&
    (input['key'] === 'Enter' ||
      input['key'] === 'Tab' ||
      input['key'] === 'Escape' ||
      input['key'] === 'Backspace')
  )
    return { kind: 'press', key: input['key'] };
  throw new RequestError(400);
}

export function buyerQuery(body: Record<string, unknown>) {
  try {
    if (Object.keys(body).length !== 4) throw new RequestError(400);
    return parseBuyerRequest(body['query']);
  } catch {
    throw new RequestError(400);
  }
}
