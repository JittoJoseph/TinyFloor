"use client";

/*
 * The desktop app (desktop/) is a window on this app. It marks the page with
 * `window.tinyfloorDesktop`; a browser never has it. Google won't sign in
 * inside an app, so there the Google button opens sign-in in the browser,
 * which hands back a one-time code (docs/desktop.md). The code is only good
 * with the secret this window keeps, in sessionStorage until it comes back.
 */

declare global {
  interface Window {
    /**
     * `analytics` is false when the installer was told not to send usage data.
     * `titlebar`: the window has no frame of its own, so the page draws the
     * title bar (shell/TitleBar.tsx). Apps from before 0.1.2 have a frame.
     * `popOut`: a popup becomes the small window that stays on top, in place
     * of Chrome's picture-in-picture (app-frontend lib/pip.ts). From 0.1.3.
     */
    tinyfloorDesktop?: { version: string; analytics: boolean; titlebar?: boolean; popOut?: boolean };
    /** The shell's bridge. Only the window, update and nothing else are open to the page (desktop/src-tauri/capabilities). */
    __TAURI_INTERNALS__?: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
  }
}

/** Asks the desktop app's shell to do something; a browser has no shell, so nothing happens. */
export function shell<T = unknown>(command: string, args?: Record<string, unknown>): Promise<T | undefined> {
  const bridge = typeof window !== "undefined" ? window.__TAURI_INTERNALS__ : undefined;
  return bridge ? (bridge.invoke(command, args) as Promise<T>).catch(() => undefined) : Promise.resolve(undefined);
}

/**
 * Links that open a new tab open in the person's browser. Apps up to 0.1.5
 * catch those clicks themselves and then may not open them, so the page takes
 * them first: on the document, after the page's own handlers and before the
 * app's on the window.
 */
export function openLinksInBrowser(): void {
  if (!isDesktopApp()) return;
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.altKey) return;
    const link = event.composedPath().find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement);
    if (!link || (link.target !== "_blank" && !event.ctrlKey && !event.shiftKey)) return;
    if (!["http:", "https:", "mailto:"].includes(link.protocol)) return;
    event.preventDefault();
    window.open(link.href, "_blank", "noopener");
  });
}

const SECRET = "tf_desktop_secret";
const RETURN = "tf_desktop_return";

export function isDesktopApp(): boolean {
  return typeof window !== "undefined" && Boolean(window.tinyfloorDesktop);
}

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Opens sign-in in the browser, for the app to finish. Back here, the page
 * that takes the code returns to where this was opened.
 */
export async function signInThroughBrowser(): Promise<void> {
  const secret = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret))));
  sessionStorage.setItem(SECRET, secret);
  sessionStorage.setItem(RETURN, window.location.pathname + window.location.search);
  // The app opens new windows in the browser.
  window.open(`${window.location.origin}/desktop/sign-in?challenge=${challenge}`, "_blank");
}

/** The secret and where to go next, once: a code can be traded only one time. */
export function takeBrowserSignIn(): { secret: string; returnTo: string } | null {
  const secret = sessionStorage.getItem(SECRET);
  const returnTo = sessionStorage.getItem(RETURN) ?? "/";
  sessionStorage.removeItem(SECRET);
  sessionStorage.removeItem(RETURN);
  return secret ? { secret, returnTo: returnTo.startsWith("/") && !returnTo.startsWith("//") ? returnTo : "/" } : null;
}
