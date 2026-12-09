"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { Download, Loader2 } from "../components/ui/icons";
import { shell } from "../lib/desktop";
import { useWindowTitle } from "../lib/window-title";
import { cn } from "../lib/utils";

const WINDOW = { label: "main" };

/**
 * The desktop app's title bar. The window has no frame, so the page draws
 * one, the same on every page and in Windows' own measures: 32 tall and
 * the office (and in chat the conversation) in the middle, 46-wide buttons
 * on the right, no logo (the page's own sits just below), red behind close,
 * the theme's colours, quieter while another window has focus. A green arrow
 * shows once an update has downloaded and restarts into it: it turns while
 * the update installs, until the installer closes the window. Dragging the bar
 * moves the window; a double click fills the screen (data-tauri-drag-region).
 * Only in an app new enough to have no frame (0.1.2).
 */
export function TitleBar() {
  // Its own element beside <body>, above everything the page draws.
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!document.documentElement.hasAttribute("data-titlebar")) return;
    const element = document.createElement("div");
    document.documentElement.append(element);
    setHost(element);
    return () => element.remove();
  }, []);
  return host ? createPortal(<Bar />, host) : null;
}

function Bar() {
  const t = useTranslations("titleBar");
  const title = useWindowTitle();
  const [maximized, setMaximized] = useState(false);
  const [focused, setFocused] = useState(true);
  const [update, setUpdate] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    const size = () => void shell<boolean>("plugin:window|is_maximized", WINDOW).then((value) => setMaximized(Boolean(value)));
    const focus = () => setFocused(document.hasFocus());
    // Also how the shell says an install didn't go ahead: the arrow goes (or stays) and stops turning.
    const ready = () =>
      void shell<string | null>("update_version").then((value) => {
        setUpdate(value ?? null);
        setInstalling(false);
      });
    size();
    focus();
    ready();
    window.addEventListener("resize", size);
    window.addEventListener("focus", focus);
    window.addEventListener("blur", focus);
    window.addEventListener("tinyfloor:update", ready);
    return () => {
      window.removeEventListener("resize", size);
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", focus);
      window.removeEventListener("tinyfloor:update", ready);
    };
  }, []);

  return (
    <header
      dir="ltr"
      data-tauri-drag-region="deep"
      className={cn(
        "fixed inset-x-0 top-0 z-[2147483000] grid h-(--titlebar) select-none grid-cols-[1fr_minmax(0,auto)_1fr] items-center bg-rail transition-colors",
        focused ? "text-foreground" : "text-foreground/45",
      )}
    >
      <span aria-hidden />
      <span dir="auto" className={cn("pointer-events-none truncate px-4 text-center text-[12px] font-medium", focused && "text-foreground/75")}>
        {title}
      </span>

      <div className="flex h-full items-center justify-self-end">
        {update && (
          <button
            type="button"
            title={t("update")}
            aria-label={`${t("update")} (${update})`}
            disabled={installing}
            onClick={() => {
              setInstalling(true);
              void shell("install_update");
            }}
            className="me-1 grid size-7 place-items-center rounded-md text-emerald-500 transition-colors hover:bg-foreground/[0.06] active:bg-foreground/[0.04] disabled:hover:bg-transparent [&_svg]:size-[18px]"
          >
            {installing ? <Loader2 className="animate-spin" /> : <Download />}
          </button>
        )}
        <Control label={t("minimise")} onClick={() => void shell("plugin:window|minimize", WINDOW)}>
          <path d="M0 5.5h10" />
        </Control>
        <Control label={maximized ? t("restore") : t("maximise")} onClick={() => void shell("plugin:window|toggle_maximize", WINDOW)}>
          {maximized ? (
            <>
              <path d="M2.5 2.5v-2h7v7h-2" />
              <rect x="0.5" y="2.5" width="7" height="7" />
            </>
          ) : (
            <rect x="0.5" y="0.5" width="9" height="9" />
          )}
        </Control>
        <Control label={t("close")} close onClick={() => void shell("plugin:window|close", WINDOW)}>
          <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" />
        </Control>
      </div>
    </header>
  );
}

/** A caption button: Windows' hover and pressed fills, and its red for close. */
function Control({ label, close, onClick, children }: { label: string; close?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={cn(
        "grid h-full w-[46px] place-items-center transition-colors",
        close ? "hover:bg-[#c42b1c] hover:text-white active:bg-[#c42b1c]/90" : "hover:bg-foreground/[0.06] active:bg-foreground/[0.04]",
      )}
    >
      <svg viewBox="0 0 10 10" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="1" shapeRendering="crispEdges" aria-hidden>
        {children}
      </svg>
    </button>
  );
}
