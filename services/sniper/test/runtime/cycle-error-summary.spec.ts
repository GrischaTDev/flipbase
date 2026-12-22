import { describe, expect, it } from 'vitest';
import { formatCycleFailureSummary } from '../../src/runtime/cycle-error-summary.js';

describe('formatCycleFailureSummary', () => {
  it('returns null when no non-rate-limit failures occurred', () => {
    expect(formatCycleFailureSummary({ failed: 0 })).toBeNull();
    expect(formatCycleFailureSummary({ failed: 2, rateLimitedFailures: 2 })).toBeNull();
  });

  it('lists distinct technical failure kinds in stable German order without jittery counts', () => {
    expect(
      formatCycleFailureSummary({
        failed: 1,
        failureKinds: { timeout: 1 },
      }),
    ).toBe('Sammeldurchlauf fehlgeschlagen: Zeitüberschreitung.');

    expect(
      formatCycleFailureSummary({
        failed: 4,
        failureKinds: { timeout: 2, server_error: 1, network: 1 },
      }),
    ).toBe(
      'Sammeldurchlauf fehlgeschlagen: Netzwerkfehler, Vinted-Serverfehler (5xx), Zeitüberschreitung.',
    );
  });

  it('falls back to the generic message when failure kinds are unavailable', () => {
    expect(formatCycleFailureSummary({ failed: 1 })).toBe(
      'Der Sammeldurchlauf enthält Fehler. Bitte das Dienstprotokoll prüfen.',
    );
  });
});
