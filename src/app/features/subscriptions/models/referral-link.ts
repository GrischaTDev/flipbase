const key = 'flipbase-referral';
export function rememberReferral(code: string) {
  try {
    if (/^[a-z0-9-]{3,40}$/i.test(code)) sessionStorage.setItem(key, code.toUpperCase());
    else sessionStorage.removeItem(key);
  } catch {
    /* Manuelle Eingabe bleibt möglich. */
  }
}
export function referralCode() {
  try {
    return sessionStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}
