// HCS-D2: a one-time marker tied to the session user ID.
// Form login starts pending before signInWithPassword because the session can arrive first.
// Only the returned user ID can use the marker. The form marker lives in memory.
// Dev account switches use sessionStorage to survive the required full navigation.
// History state survives reloads, so it cannot represent fresh login.
const KEY = "hris.fresh-login";

let form: { userId: string | null } | null = null;

export function beginFormLogin(): void {
  form = { userId: null };
}

export function bindFormLogin(userId: string | undefined): void {
  if (!form) return;
  if (userId) form.userId = userId;
}

export function markDevLogin(userId: string | undefined): void {
  if (!userId) return;
  try {
    sessionStorage.setItem(KEY, userId);
  } catch {
    // Login can continue if sessionStorage is unavailable.
  }
}

/** Delay the redirect until the form sign-in result arrives. */
export function isFormLoginPending(): boolean {
  return form !== null && form.userId === null;
}

/** Check whether this tab just signed in as the given user, without consuming the marker. */
export function peekFreshLogin(userId: string | undefined): boolean {
  if (!userId) return false;
  if (form?.userId === userId) return true;
  try {
    return sessionStorage.getItem(KEY) === userId;
  } catch {
    return false;
  }
}

export function clearFreshLogin(): void {
  form = null;
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Storage may be unavailable.
  }
}
