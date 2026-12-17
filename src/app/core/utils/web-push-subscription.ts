import {
  WebPushLocalBinding,
  WebPushSubscription,
  isPushIdentifier,
} from '../models/web-push.models';

export function subscriptionFields(subscription: PushSubscription): WebPushSubscription {
  const serialized = subscription.toJSON();
  const p256dh = serialized.keys?.['p256dh'];
  const auth = serialized.keys?.['auth'];
  if (!serialized.endpoint || !p256dh || !auth)
    throw new Error('Das Browserabonnement ist unvollständig.');
  return { endpoint: serialized.endpoint, p256dh, auth };
}

export function applicationServerKey(publicKey: string): Uint8Array<ArrayBuffer> {
  const bytes = Uint8Array.from(
    atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')),
    (character) => character.charCodeAt(0),
  );
  if (bytes.length !== 65) throw new Error('Der öffentliche Push-Schlüssel ist ungültig.');
  return bytes;
}

export function matchesSubscription(
  binding: WebPushLocalBinding,
  subscription: PushSubscription,
): boolean {
  const fields = subscriptionFields(subscription);
  return (
    fields.endpoint === binding.subscription.endpoint &&
    fields.auth === binding.subscription.auth &&
    fields.p256dh === binding.subscription.p256dh
  );
}

export function pushSessionId(accessToken: () => string | null | undefined): string | null {
  try {
    const token = accessToken();
    if (!token) return null;
    const claims = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as {
      session_id?: unknown;
    };
    return isPushIdentifier(claims.session_id) ? claims.session_id : null;
  } catch {
    return null;
  }
}

export function pushCapability(
  isStandalone: () => boolean,
): 'supported' | 'unsupported' | 'home_app_required' | 'denied' {
  const isAppleMobile =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isAppleMobile && !isStandalone()) return 'home_app_required';
  if (
    !window.isSecureContext ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window) ||
    !navigator.locks
  )
    return 'unsupported';
  return Notification.permission === 'denied' ? 'denied' : 'supported';
}
