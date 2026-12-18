"use client";

import { begin, end, note } from "./usage";

/**
 * A small window of the office's own that stays on top of everything
 * (Chrome's Document Picture-in-Picture). It holds the call, the way Meet
 * keeps a meeting with you while you work in another tab or app: that opens
 * by itself when you leave the tab during a call or a meeting (the media
 * session's "enterpictureinpicture", which Chrome offers to pages using the
 * camera or microphone), unless your settings say not to, closes when you
 * come back, and when the call ends. Or it holds the office from above
 * (components/radar), opened from the floor's corner (radar/PopOutKey):
 * that stays till you close it, coming back to the tab or not, and holds a
 * call while there is one. Elsewhere (Firefox, Safari) there is none.
 *
 * The desktop app has no picture-in-picture: there the page opens a popup,
 * which the app makes a small window that stays on top (desktop/src-tauri,
 * `pop_out`), and draws into it the same way. Leaving during a call there is
 * hiding or minimising the app (components/calls/PipHost).
 */

interface DocumentPip {
  requestWindow(options?: { width?: number; height?: number; disallowReturnToOpener?: boolean; preferInitialWindowPlacement?: boolean }): Promise<Window>;
  window: Window | null;
}

declare global {
  interface Window {
    documentPictureInPicture?: DocumentPip;
  }
}

/** The window's size when it first opens: a small card, about a phone's width. */
const SIZE = { width: 320, height: 264 };

/** In the desktop app, from 0.1.3: a popup is the window that stays on top. */
export function desktopPopOut(): boolean {
  return typeof window !== "undefined" && !!window.tinyfloorDesktop?.popOut;
}

type Listener = () => void;

class Pip {
  private win: Window | null = null;
  /** A window being asked for, so two asks share it; and a count that closing moves on, calling off an ask under way. */
  private pending: Promise<boolean> | null = null;
  private attempt = 0;
  private host: HTMLElement | null = null;
  private listeners = new Set<Listener>();
  /** Opened because you left the tab, so it goes again when you come back. */
  private byItself = false;
  /** Opened for the office from above, which stays till it's closed. */
  private radar = false;
  private themeWatch: MutationObserver | null = null;

  get supported(): boolean {
    if (typeof window === "undefined") return false;
    // An app before 0.1.3 has the API but no window for it.
    if (window.tinyfloorDesktop) return desktopPopOut();
    return !!window.documentPictureInPicture && window.isSecureContext;
  }

  get container(): HTMLElement | null {
    return this.host;
  }

  subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.host;
  getServerSnapshot = () => null;
  isRadar = () => this.radar;
  isRadarOnServer = () => false;

  /** The office from above, from a press: it stays till it's closed. An open window becomes it. */
  async openRadar(): Promise<boolean> {
    if (!(await this.open(false))) return false;
    this.byItself = false;
    this.radar = true;
    note("pop_out", "kind", "office");
    this.emit();
    return true;
  }

  /** Opens the window as you leave the tab; `byItself` closes it again when you come back. */
  open(byItself = true): Promise<boolean> {
    if (!this.supported) return Promise.resolve(false);
    if (this.win) return Promise.resolve(true);
    this.pending ??= this.request(byItself).finally(() => (this.pending = null));
    return this.pending;
  }

  private async request(byItself: boolean): Promise<boolean> {
    // Set before the window comes, so coming back to the tab meanwhile calls off one opening by itself.
    this.byItself = byItself;
    const attempt = ++this.attempt;
    let win: Window;
    try {
      win = desktopPopOut() ? openPopup() : await window.documentPictureInPicture!.requestWindow(SIZE);
    } catch {
      if (attempt === this.attempt) this.byItself = false;
      return false;
    }
    // Closed while it opened (the call ended, or you came back): it goes at once.
    if (attempt !== this.attempt) {
      win.close();
      return false;
    }
    this.win = win;
    // How long it stays out, and whether it opened itself (leaving the tab on a call) or was asked for.
    begin("pop_out", { kind: "call", by_itself: byItself });
    copyLook(win.document);
    this.themeWatch = new MutationObserver(() => copyTheme(win.document));
    this.themeWatch.observe(document.documentElement, { attributes: true });
    this.themeWatch.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    const host = win.document.createElement("div");
    host.className = "h-full";
    win.document.body.append(host);
    this.host = host;
    win.addEventListener("pagehide", () => this.forget(win), { once: true });
    // The app's window, closed from its own frame, may go without a pagehide.
    if (desktopPopOut()) {
      const watch = setInterval(() => {
        if (!win.closed) return;
        clearInterval(watch);
        this.forget(win);
      }, 500);
    }
    this.emit();
    return true;
  }

  close() {
    this.attempt++;
    const win = this.win;
    if (!win) return;
    this.forget(win);
    win.close();
  }

  /** Back to the tab: a window that opened by itself goes, or stops opening. */
  returned() {
    if (this.byItself && !this.radar) {
      this.byItself = false;
      this.close();
    }
  }

  private forget(win: Window) {
    if (this.win !== win) return;
    end("pop_out");
    this.themeWatch?.disconnect();
    this.themeWatch = null;
    this.win = null;
    this.host = null;
    this.byItself = false;
    this.radar = false;
    this.emit();
  }

  private emit() {
    this.listeners.forEach((listener) => listener());
  }
}

/** The desktop app's window that stays on top: a popup the app opens on top of everything. */
function openPopup(): Window {
  const win = window.open("about:blank", "tinyfloor-pop-out", `popup,width=${SIZE.width},height=${SIZE.height}`);
  if (!win) throw new Error("no window");
  return win;
}

/**
 * The page's styles, theme and fonts, into the window's document, so what's
 * drawn there looks as it does in the page. Stylesheets are linked again by
 * address (their fonts and images then load relative to them), and styles
 * written into the page are copied rule by rule.
 */
function copyLook(target: Document) {
  for (const sheet of Array.from(document.styleSheets)) {
    if (sheet.href) {
      const link = target.createElement("link");
      link.rel = "stylesheet";
      link.href = sheet.href;
      target.head.append(link);
      continue;
    }
    try {
      const style = target.createElement("style");
      style.textContent = Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n");
      target.head.append(style);
    } catch {
      // A sheet the page may not read: left out.
    }
  }
  copyTheme(target);
  target.title = document.title;
}

function copyTheme(target: Document) {
  target.documentElement.className = document.documentElement.className;
  for (const { name, value } of Array.from(document.documentElement.attributes)) {
    // Not the desktop app's title bar: the small window has its own frame.
    if (name !== "class" && name !== "style" && name !== "data-titlebar") target.documentElement.setAttribute(name, value);
  }
  target.documentElement.style.cssText = document.documentElement.style.cssText;
  target.body.className = document.body.className;
  target.documentElement.style.height = "100%";
  target.body.style.height = "100%";
  target.body.style.margin = "0";
}

export const pip = new Pip();
