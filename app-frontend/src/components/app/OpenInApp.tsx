"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Download } from "web-shared/components/ui/icons";
import { Logo } from "web-shared/components/app/Logo";
import { track } from "web-shared/lib/analytics";
import { isDesktopApp } from "web-shared/lib/desktop";
import { MICROSOFT_STORE } from "web-shared/lib/site";
import { warmFloor } from "@/lib/floorWarmup";
import { Entering } from "./Entering";

/** Been in an office in this browser before: the very first visit goes straight in. */
const BEEN = "tf_been_in";
/** "Don't show me this again". */
const OFF = "tf_app_prompt_off";
/** How many times this page was shown here; the way to turn it off shows from the third. */
const SEEN = "tf_app_prompt_seen";
/** This tab went on in the browser: a reload or a sign-in on the way doesn't stop again. */
const HERE = "tf_open_here";
/** On the browser link's address, so it also works opened in a new tab. */
const MARK = "in";
/** How long the browser has to hand over to the app before the page offers help. */
const WAIT_MS = 2000;

type Gate = "in" | "opening" | "trouble";

const store = {
  get: (key: string) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set: (key: string, value: string | null) => {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {}
  },
};

/**
 * Whether to stop at the door, read once a page: on Windows, outside the
 * app, when the page was opened at this office from outside (a link, a
 * bookmark, typed), and not on the first visit from this browser. Walking
 * over from the lobby, a tab that already went on in the browser, and every
 * other computer go straight in.
 */
function decide(officeId: string): Gate {
  try {
    if (isDesktopApp()) return "in";
    const data = (navigator as Navigator & { userAgentData?: { platform?: string; mobile?: boolean } }).userAgentData;
    const windows = data?.platform ? data.platform === "Windows" : /Windows NT/.test(navigator.userAgent);
    // An Xbox calls itself Windows but can't install the app.
    if (!windows || data?.mobile || /Xbox/.test(navigator.userAgent)) return "in";
    const been = store.get(BEEN);
    if (!been) store.set(BEEN, "1");
    const landing = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    // The page's own first address, not the address bar: moving inside the app draws the office before the bar changes.
    const landed = landing ? decodeURIComponent(new URL(landing.name).pathname) : "";
    if (!officeId || !landed.includes(`/office/${officeId}`)) return "in";
    if (new URLSearchParams(location.search).get(MARK) === "browser") {
      sessionStorage.setItem(HERE, "1");
      return "in";
    }
    if (sessionStorage.getItem(HERE) || store.get(OFF) || !been) return "in";
    return "opening";
  } catch {
    return "in";
  }
}

let decided: Gate | null = null;
const never = () => () => {};
// Built ahead of time, the page waits like the office does until the browser says where it is.
const serverSnapshot = () => null;

/** Hands the link to Windows. Firefox goes through a hidden frame, so a missing app doesn't leave an error page. */
function launch(link: string) {
  if (!/Firefox\//.test(navigator.userAgent)) {
    window.location.href = link;
    return;
  }
  let frame = document.getElementById("tf-launch") as HTMLIFrameElement | null;
  if (!frame) {
    frame = document.createElement("iframe");
    frame.id = "tf-launch";
    frame.hidden = true;
    document.body.appendChild(frame);
  }
  try {
    frame.contentWindow?.location.assign(link);
  } catch {}
}

/**
 * Before the office: on Windows, it opens in the desktop app, the way other
 * office apps hand over from a link. The app is asked to open with
 * `tinyfloor://office/<id>` (desktop/src-tauri lib.rs) as soon as the page
 * shows; after a moment the page offers to try again, to download the app,
 * or to go on in the browser. The office isn't started behind it, so no one
 * is on the floor twice; its code is fetched meanwhile, so going on in the
 * browser is as quick as before.
 */
export function OpenInApp({ officeId, children }: { officeId: string; children: ReactNode }) {
  const t = useTranslations("desktop.openIn");
  const first = useSyncExternalStore(never, () => (decided ??= decide(officeId)), serverSnapshot);
  const [gate, setGate] = useState<Gate | null>(null);
  const [seen, setSeen] = useState(0);
  const [off, setOff] = useState(false);
  const now = gate ?? first;
  const stop = useRef<() => void>(() => {});

  const open = useCallback(() => {
    stop.current();
    setGate("opening");
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const handedOver = () => {
      window.removeEventListener("blur", handedOver);
      if (!done) track("open_in_app", { step: "opened" });
      done = true;
    };
    const go = () => {
      window.removeEventListener("focus", go);
      window.addEventListener("blur", handedOver);
      timer = setTimeout(() => {
        window.removeEventListener("blur", handedOver);
        if (!done) track("open_in_app", { step: "missing" });
        done = true;
        setGate("trouble");
      }, WAIT_MS);
      launch(`tinyfloor://office/${encodeURIComponent(officeId)}`);
    };
    stop.current = () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("focus", go);
      window.removeEventListener("blur", handedOver);
    };
    // A tab opened in the background waits until it's looked at.
    if (document.hasFocus()) go();
    else window.addEventListener("focus", go);
  }, [officeId]);

  // Shown: count it, fetch the office's code, and hand over to the app straight away.
  const started = useRef(false);
  useEffect(() => {
    if (first !== "opening" || started.current) return;
    started.current = true;
    const count = Number(store.get(SEEN) ?? 0) + 1;
    store.set(SEEN, String(count));
    setSeen(count);
    track("open_in_app", { step: "shown", count });
    warmFloor();
    open();
  }, [first, open]);

  // Came in by the browser link: take its mark off the address.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(MARK)) return;
    url.searchParams.delete(MARK);
    window.history.replaceState(window.history.state, "", url);
  }, []);

  useEffect(() => () => stop.current(), []);

  const goOn = (event: MouseEvent<HTMLAnchorElement>) => {
    // A new tab or window follows the link's own address.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    stop.current();
    try {
      sessionStorage.setItem(HERE, "1");
    } catch {}
    track("open_in_app", { step: "browser" });
    decided = "in";
    setGate("in");
  };

  const turnOff = (checked: boolean) => {
    setOff(checked);
    store.set(OFF, checked ? "1" : null);
    track("open_in_app", { step: "dont_ask", checked });
  };

  if (now === null) return <Entering />;
  if (now === "in") return <>{children}</>;

  const trouble = now === "trouble";
  const here = new URL(window.location.href);
  here.searchParams.set(MARK, "browser");
  const browser = (chunks: ReactNode) => (
    <a
      href={here.pathname + here.search + here.hash}
      onClick={goOn}
      className="rounded-[4px] font-medium text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors hover:decoration-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {chunks}
    </a>
  );

  return (
    <main className="flex min-h-(--app-height) items-center justify-center bg-background px-6 py-10 text-foreground">
      <div className="flex w-full max-w-[400px] flex-col items-center text-center">
        <Logo size={72} />
        <div aria-live="polite" className="mt-5">
          <h1 className="text-balance text-[24px] font-semibold leading-tight tracking-[-0.02em]">
            {trouble ? t("missingTitle") : t("openingTitle")}
          </h1>
          <p className="mt-2 text-pretty text-[15px] leading-relaxed text-muted-foreground">
            {trouble ? t("missingLine") : t("openingLine")}
            <br />
            {t.rich("browser", { browser })}
          </p>
        </div>
        <div className="mt-8 flex w-full max-w-[300px] flex-col gap-5">
          <button
            type="button"
            onClick={() => {
              track("open_in_app", { step: "retry" });
              open();
            }}
            className="h-11 w-full cursor-pointer rounded-[12px] bg-foreground text-[15px] font-medium text-background transition-colors hover:bg-foreground/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("open")}
          </button>
          {trouble && (
            <>
              <div className="flex items-center gap-3 text-[13px] font-medium text-muted-foreground">
                <span className="h-px flex-1 bg-border" />
                {t("noApp")}
                <span className="h-px flex-1 bg-border" />
              </div>
              <a
                href={MICROSOFT_STORE.installer}
                onClick={() => track("open_in_app", { step: "download" })}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-[12px] border border-border bg-card text-[15px] font-medium transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <Download className="size-4" />
                {t("download")}
              </a>
            </>
          )}
        </div>
        {seen >= 3 && (
          <label className="mt-8 inline-flex cursor-pointer items-center gap-2 text-[13px] text-muted-foreground">
            <input type="checkbox" checked={off} onChange={(event) => turnOff(event.target.checked)} className="size-3.5 accent-foreground" />
            {t("dontAsk")}
          </label>
        )}
      </div>
    </main>
  );
}
