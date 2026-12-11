"use client";

import React, { useCallback, useEffect, useEffectEvent, useRef } from "react";
import { preconnect } from "react-dom";

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "1x00000000000000000000AA";
const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

interface TurnstileApi {
  render: (element: HTMLElement, options: Record<string, unknown>) => string;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

/** How long a submit waits for the check. It can take 10 seconds or more on a slow connection or from far away. */
const TOKEN_WAIT_MS = 30_000;

/**
 * The latest token, and a way to wait for one: the check usually finishes before
 * anyone submits, but a quick submit waits for it (the button says it's busy)
 * rather than failing. Turnstile retries a failed check by itself, so only a
 * check that never finishes is an error.
 */
export function useTurnstileToken() {
  const resetWidget = useRef<(() => void) | null>(null);
  const token = useRef<string | null>(null);
  /** When the check started and when its first token came, for how long it took. */
  const timing = useRef<{ started: number | null; done: number | null }>({ started: null, done: null });
  const waiting = useRef<((token: string | null) => void) | null>(null);

  const onToken = useCallback((next: string | null) => {
    token.current = next;
    if (next && timing.current.done === null) timing.current.done = Date.now();
    if (next && waiting.current) {
      waiting.current(next);
      waiting.current = null;
    }
  }, []);

  const waitForToken = useCallback(
    () =>
      token.current
        ? Promise.resolve(token.current)
        : new Promise<string | null>((resolve) => {
            waiting.current = resolve;
            setTimeout(() => {
              if (waiting.current === resolve) {
                waiting.current = null;
                resolve(null);
              }
            }, TOKEN_WAIT_MS);
          }),
    [],
  );

  /** Tokens work once, so after using one, get the next. */
  const reset = useCallback(() => {
    token.current = null;
    resetWidget.current?.();
  }, []);

  const register = useCallback((resetFn: (() => void) | null) => {
    resetWidget.current = resetFn;
  }, []);

  const started = useCallback(() => {
    timing.current.started ??= Date.now();
  }, []);

  /** How long the first check took, once it's done. */
  const checkMs = useCallback(() => {
    const { started: from, done } = timing.current;
    return from !== null && done !== null ? done - from : null;
  }, []);

  return { onToken, waitForToken, reset, register, started, checkMs };
}

export type TurnstileController = ReturnType<typeof useTurnstileToken>;

let scriptLoading: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  scriptLoading ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile")));
    script.onerror = () => {
      scriptLoading = null;
      reject(new Error("turnstile"));
    };
    document.head.appendChild(script);
  });
  return scriptLoading;
}

/**
 * Cloudflare's bot check. In managed mode most people never see it; it only
 * shows a checkbox when Cloudflare isn't sure. The token arrives through onToken.
 * It takes seconds, so it starts as soon as the page runs; with `waitFor`, a
 * browser that's been signed in here (`known`, see session-hint) waits for that
 * to settle, since it usually goes past the form without a check.
 */
export function Turnstile({
  controller,
  action,
  waitFor = false,
  className,
}: {
  controller: TurnstileController;
  action?: string;
  waitFor?: boolean;
  className?: string;
}) {
  preconnect("https://challenges.cloudflare.com");
  const container = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const emitToken = useEffectEvent((token: string | null) => controller.onToken(token));
  const { register, started } = controller;
  // Only ever goes from held to not: a widget that started isn't started again.
  const held = waitFor && typeof document !== "undefined" && document.documentElement.classList.contains("known");

  useEffect(() => {
    register(() => {
      if (widget.current && window.turnstile) window.turnstile.reset(widget.current);
    });
    return () => register(null);
  }, [register]);

  useEffect(() => {
    if (held) return;
    let cancelled = false;
    started();
    loadTurnstile()
      .then((turnstile) => {
        if (cancelled || !container.current) return;
        widget.current = turnstile.render(container.current, {
          sitekey: SITE_KEY,
          action,
          appearance: "interaction-only",
          theme: "light",
          callback: (token: string) => emitToken(token),
          "expired-callback": () => emitToken(null),
          "error-callback": () => emitToken(null),
        });
      })
      .catch(() => emitToken(null));

    return () => {
      cancelled = true;
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
      widget.current = null;
    };
  }, [action, held, started]);

  return <div ref={container} className={className} />;
}
