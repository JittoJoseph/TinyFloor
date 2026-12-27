import { analyticsConfigured, withPostHog } from "web-shared/lib/analytics";
import { hasAccountHint, rememberAccount } from "web-shared/lib/accountHint";
import { API_URL } from "web-shared/lib/api";

// Only the ID prompt is used here. The React OAuth popup controls remain
// in the app, so the marketing page does not need their runtime or icons.
interface GooglePrompt {
  initialize(options: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    auto_select: boolean;
    cancel_on_tap_outside: boolean;
    context: "signin";
    itp_support: boolean;
    use_fedcm_for_prompt: boolean;
  }): void;
  prompt(): void;
  cancel(): void;
}

function googlePrompt() {
  return (window as Window & { google?: { accounts?: { id?: GooglePrompt } } }).google?.accounts?.id;
}

/** Google One Tap runs on acquisition pages only. The account hint saves a
 * session lookup on every visit, but the API always verifies the credential. */
export function startOneTap(destination: string) {
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  if (!clientId || hasAccountHint()) return;
  // Never send a credential to the local development fallback from the live site.
  if (location.protocol === "https:" && !API_URL.startsWith("https://")) return;
  let stopped = false;
  let signingIn = false;

  async function signIn({ credential }: { credential?: string }) {
    if (stopped || !credential || signingIn) return;
    signingIn = true;
    try {
      const response = await fetch(API_URL + "/auth/google", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential }),
      });
      if (!response.ok) return;
      const { created } = await response.json();
      if (typeof created !== "boolean") return;
      rememberAccount(true);
      let gone = false;
      const go = () => {
        if (gone || stopped) return;
        gone = true;
        location.assign(destination);
      };
      // Even a blocked analytics script must never prevent a successful sign-in.
      window.setTimeout(go, analyticsConfigured ? 800 : 0);
      withPostHog((posthog) => {
        posthog.capture(
          created ? "account_signed_up" : "account_signed_in",
          { sign_in_method: "google_one_tap" },
          { send_instantly: true, transport: "sendBeacon" },
        );
        go();
      });
    } catch {
      // A failed prompt leaves the normal sign-in link available.
    } finally {
      signingIn = false;
    }
  }

  function prompt() {
    const id = googlePrompt();
    if (stopped || !id || !clientId || hasAccountHint()) return;
    id.initialize({
      client_id: clientId,
      callback: signIn,
      auto_select: false,
      cancel_on_tap_outside: true,
      context: "signin",
      itp_support: true,
      use_fedcm_for_prompt: true,
    });
    id.prompt();
  }

  function load() {
    if (stopped || hasAccountHint()) return;
    if (googlePrompt()) return prompt();
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://accounts.google.com/gsi/client";
    script.onload = prompt;
    document.head.appendChild(script);
  }
  const timer = window.setTimeout(() => {
    if ("requestIdleCallback" in window) requestIdleCallback(load, { timeout: 3000 });
    else load();
  }, 2500);
  const cancel = () => {
    stopped = true;
    clearTimeout(timer);
    googlePrompt()?.cancel();
    removeEventListener("pagehide", cancel);
  };
  addEventListener("pagehide", cancel);
  return cancel;
}
