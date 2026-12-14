export interface WebPushSettings {
  enabled: boolean;
  notifyOnShopOrder: boolean;
  notifyOnFulfillment: boolean;
  notifyOnMarginAlert: boolean;
  soundEnabled: boolean;
}

export const STORAGE_KEY_PUSH_SETTINGS = 'flipbase_web_push_settings';

export function loadPushSettings(): WebPushSettings {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const stored = localStorage.getItem(STORAGE_KEY_PUSH_SETTINGS);
      if (stored) return JSON.parse(stored);
    }
  } catch {}

  return {
    enabled: true,
    notifyOnShopOrder: true,
    notifyOnFulfillment: true,
    notifyOnMarginAlert: true,
    soundEnabled: true,
  };
}
