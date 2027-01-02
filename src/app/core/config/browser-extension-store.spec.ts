import { describe, expect, it } from 'vitest';
import { canInstallBrowserExtension } from './browser-extension-store';

describe('Installation der Browser-Erweiterung', () => {
  it.each([
    [
      'Chrome am Computer',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
      true,
    ],
    [
      'Edge am Computer',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
      true,
    ],
    [
      'Chrome auf Android',
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
      false,
    ],
    [
      'Chrome auf dem iPhone',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.0.0 Mobile/15E148 Safari/604.1',
      false,
    ],
    [
      'Firefox',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0',
      false,
    ],
  ])('erkennt %s', (_name, userAgent, expected) => {
    expect(canInstallBrowserExtension(userAgent)).toBe(expected);
  });
});
