import { describe, expect, it } from 'vitest';
import {
  parseCloudSetupResult,
  parseCloudSetupResumeResult,
  parseCloudSetupView,
} from './marketplace-cloud-setup';

const setup = {
  workspaceId: '25500000-0000-4000-8000-000000000011',
  connectionId: '25500000-0000-4000-8000-000000000021',
  setupId: '25500000-0000-4000-8000-000000000031',
  state: 'reserved',
  sessionId: null,
  startActionId: '70000000-0000-4000-8000-000000000001',
  startState: 'idle',
  waitReason: null,
  version: 1,
};
describe('Cloud-Einrichtungsantwort', () => {
  it('unterscheidet Wiederaufnahme und normalen Login ohne Kaufantworten', () => {
    for (const status of ['normal', 'pending', 'unavailable']) {
      expect(parseCloudSetupResumeResult({ status }, setup)).toEqual({ status });
      expect(() => parseCloudSetupResumeResult({ status, token: 'private' }, setup)).toThrow();
    }
    expect(parseCloudSetupResumeResult({ status: 'ready', setup }, setup)).toEqual({
      status: 'ready',
      setup,
    });
    expect(() => parseCloudSetupResumeResult({ status: 'purchase_pending' }, setup)).toThrow();
    expect(() => parseCloudSetupResumeResult({ status: ['normal'] }, setup)).toThrow();
    for (const state of ['cancelled', 'cleanup_pending', 'finalizing', 'completed'])
      expect(() =>
        parseCloudSetupResumeResult({ status: 'ready', setup: { ...setup, state } }, setup),
      ).toThrow();
    expect(() =>
      parseCloudSetupResumeResult(
        { status: 'ready', setup: { ...setup, connectionId: setup.setupId } },
        setup,
      ),
    ).toThrow();
  });
  it('unterscheidet Bereitstellung, abgewiesene Zahlung und Paketgrenze ohne Anbietertexte', () => {
    for (const status of [
      'purchase_pending',
      'purchase_failed',
      'limit_reached',
      'price_limit_exceeded',
    ]) {
      expect(parseCloudSetupResult({ status }, setup)).toEqual({ status });
      expect(() => parseCloudSetupResult({ status, token: 'private' }, setup)).toThrow();
    }
  });
  it('unterscheidet fehlenden Bestand vom reservierten Konto', () => {
    expect(parseCloudSetupResult({ status: 'no_capacity' }, setup)).toEqual({
      status: 'no_capacity',
    });
    expect(parseCloudSetupResult({ status: 'ready', setup }, setup)).toEqual({
      status: 'ready',
      setup,
    });
  });
  it('verwirft fremde Konten und geheime Zusatzfelder', () => {
    expect(() => parseCloudSetupView({ ...setup, connectionId: setup.setupId }, setup)).toThrow();
    expect(() => parseCloudSetupView({ ...setup, networkId: 'private' }, setup)).toThrow();
    expect(() =>
      parseCloudSetupResult({ status: 'no_capacity', password: 'private' }, setup),
    ).toThrow();
  });
});
