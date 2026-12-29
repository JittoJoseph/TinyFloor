"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/utils";
import { isDesktopApp, signInThroughBrowser } from "../../lib/desktop";
import { Loader2 } from "../ui/icons";

/*
 * "Continue with Google", with Google Identity Services' popup code flow:
 * Google's consent popup hands back a one-time code, and the API trades it for
 * the person's identity with the client secret. A popup code flow always uses
 * the redirect URI "postmessage", so there are no callback pages to register
 * for each language. Shown only when a client ID is configured.
 *
 * In the desktop app Google won't sign in, so signing in opens the browser
 * (lib/desktop.ts), and connecting Google to an account isn't offered there.
 */

export const CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
const SCRIPT = "https://accounts.google.com/gsi/client";

type CodeClient = { requestCode: () => void };
type OAuth2 = {
  initCodeClient: (config: {
    client_id: string;
    scope: string;
    include_granted_scopes?: boolean;
    ux_mode: "popup";
    callback: (response: { code?: string; error?: string }) => void;
    error_callback?: (error: { type: string }) => void;
  }) => CodeClient;
};
/** One Tap: the account chooser Google shows over the page, answering with a signed ID token. */
type GoogleId = {
  initialize: (config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    context?: "signin" | "signup" | "use";
    itp_support?: boolean;
    use_fedcm_for_prompt?: boolean;
  }) => void;
  prompt: () => void;
  cancel: () => void;
};
type GoogleAccounts = { oauth2: OAuth2; id: GoogleId };

declare global {
  interface Window {
    google?: { accounts?: GoogleAccounts };
  }
}

let loading: Promise<GoogleAccounts> | null = null;

/** How long Google's script gets to load. Where Google is blocked it can hang rather than fail. */
const SCRIPT_WAIT_MS = 10_000;

/** Loads Google's script once, the first time a button or One Tap needs it. */
export function loadGoogle(): Promise<GoogleAccounts> {
  // It came after all, once the wait for it was over.
  if (!loading && window.google?.accounts?.oauth2) return Promise.resolve(window.google.accounts);
  loading ??= new Promise<GoogleAccounts>((resolve, reject) => {
    const waited = setTimeout(() => {
      if (window.google?.accounts?.oauth2) return;
      loading = null; // the next button can try again
      reject(new Error("gsi"));
    }, SCRIPT_WAIT_MS);
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => (window.google?.accounts?.oauth2 ? resolve(window.google.accounts) : reject(new Error("gsi")));
    script.onerror = () => {
      clearTimeout(waited);
      loading = null; // the next button can try again
      reject(new Error("gsi"));
    };
    document.head.appendChild(script);
  });
  return loading;
}

export const googleAvailable = Boolean(CLIENT_ID);

/** What signing in asks Google for: who they are, nothing more. */
const SIGN_IN = "openid email profile";

/**
 * Google's popup code flow, for a button of any look: `request` opens the
 * popup (on a click, so it isn't blocked), and the one-time code comes back
 * to `onCode`. `ready` once it can be pressed. Where Google can't be reached
 * (blocked by a country or a network), `onUnavailable` says so without an
 * error, since nobody asked for Google yet; pressing the button tries again,
 * and only then is failing an error.
 */
export function useGoogleCode({
  clientId = CLIENT_ID,
  scope = SIGN_IN,
  onCode,
  onError,
  onUnavailable,
}: {
  clientId?: string;
  scope?: string;
  onCode: (code: string) => void;
  onError: () => void;
  onUnavailable?: () => void;
}): { ready: boolean; request: () => void } {
  const client = useRef<CodeClient | null>(null);
  const [ready, setReady] = useState(false);
  /** Presses with no Google to open: each tries loading it again. */
  const [tries, setTries] = useState(0);
  // The latest handlers, without making a new client each render.
  const handlers = useRef({ onCode, onError, onUnavailable });
  useEffect(() => {
    handlers.current = { onCode, onError, onUnavailable };
  });

  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    loadGoogle().then(
      ({ oauth2 }) => {
        if (cancelled) return;
        client.current = oauth2.initCodeClient({
          client_id: clientId,
          scope,
          // Only what this asks for, never what the person once granted this client besides: a sensitive
          // scope granted to sign-in's client in the past (calendar, 14 November) would otherwise come
          // along on every sign-in and turn it into Google's "unverified app" screen. Sign-in and the
          // calendar each ask for their own, through their own clients.
          include_granted_scopes: false,
          ux_mode: "popup",
          callback: (response) => (response.code ? handlers.current.onCode(response.code) : handlers.current.onError()),
          error_callback: (error) => {
            if (error.type !== "popup_closed") handlers.current.onError();
          },
        });
        setReady(true);
      },
      () => {
        if (cancelled) return;
        setReady(true);
        if (tries) handlers.current.onError();
        else handlers.current.onUnavailable?.();
      },
    );
    return () => {
      cancelled = true;
    };
  }, [scope, clientId, tries]);

  const request = () => {
    if (client.current) return client.current.requestCode();
    setReady(false);
    setTries((count) => count + 1);
  };
  return { ready, request };
}

export function GoogleButton({
  label,
  onCode,
  onError,
  onUnavailable,
  busy,
  scope = SIGN_IN,
  compact = false,
  connect = false,
  className,
}: {
  label: string;
  /** Connects Google to the signed-in account, rather than signing in: not in the desktop app. */
  connect?: boolean;
  /** Its shape where it stands, for the big one: a door's squircle in place of the pill. */
  className?: string;
  /** A small pill, for a settings row, in place of the full-width button. */
  compact?: boolean;
  /** What to ask Google for: signing in by default. */
  scope?: string;
  /** The one-time code, once the person has picked their account and agreed. */
  onCode: (code: string) => void;
  /** The popup failed, or Google couldn't be reached when pressed. Closing it isn't an error. */
  onError: () => void;
  /** Google can't be reached from here, known before anyone pressed: a place to offer another way in. */
  onUnavailable?: () => void;
  busy: boolean;
}) {
  const { ready, request } = useGoogleCode({ scope, onCode, onError, onUnavailable: () => !isDesktopApp() && onUnavailable?.() });
  // Known only in the browser, after the first render, so the server's HTML and the first render agree.
  const [desktop, setDesktop] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setDesktop(isDesktopApp()), []);
  if (!CLIENT_ID || (desktop && connect)) return null;
  return (
    <button
      type="button"
      onClick={desktop ? () => void signInThroughBrowser().catch(onError) : request}
      disabled={(!ready && !desktop) || busy}
      className={
        compact
          ? "flex h-8 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full border border-border-strong bg-card px-3.5 text-[13px] font-medium text-foreground transition-[background-color,transform] hover:bg-muted active:scale-[0.99] disabled:cursor-default disabled:opacity-60 [&_svg]:size-4"
          : cn(
              "flex h-11 w-full cursor-pointer items-center justify-center gap-2.5 rounded-full border border-border bg-card text-[14px] font-medium text-foreground transition-[background-color,transform] hover:bg-muted active:scale-[0.99] disabled:cursor-default disabled:opacity-60",
              className,
            )
      }
    >
      {busy ? <Loader2 className="size-4 animate-spin" /> : <GoogleMark />}
      {label}
    </button>
  );
}

/** Google's "G", in its own colours, as Google's guidelines ask. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="size-[18px]" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
