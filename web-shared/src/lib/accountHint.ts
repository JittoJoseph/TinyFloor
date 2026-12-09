/**
 * Whether this browser has signed in to an account before, remembered here so
 * the site's own pages can tell without asking the API (which would be a
 * worker request on every visit). Only used to keep Google One Tap away from
 * people who already have an account, and to greet the desktop app's first
 * launch as someone new; it proves nothing and guards nothing.
 */
const KEY = "tinyfloorAccount";
/** Signed in here at least once, kept after signing out: the desktop app greets a first launch as new. */
const SEEN = "tinyfloorAccountSeen";

export function rememberAccount(signedIn: boolean) {
  try {
    if (signedIn) {
      localStorage.setItem(KEY, "1");
      localStorage.setItem(SEEN, "1");
    } else localStorage.removeItem(KEY);
  } catch {}
}

export function accountSeenHere(): boolean {
  try {
    return localStorage.getItem(SEEN) === "1";
  } catch {
    return false;
  }
}

export function hasAccountHint(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}
