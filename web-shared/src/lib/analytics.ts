import type { CaptureResult, PostHog } from "posthog-js";
import { RELAY_PATH } from "./relay";

const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
const host = process.env.NEXT_PUBLIC_POSTHOG_HOST;

/**
 * Whether PostHog is used here: it's set up for this build, and this isn't a
 * desktop app whose installer was told not to send usage data (the window's
 * `tinyfloorDesktop.analytics`, set before any of the page's scripts run).
 */
export const analyticsConfigured =
  Boolean(token && host) && !(typeof window !== "undefined" && (window as { tinyfloorDesktop?: { analytics?: boolean } }).tinyfloorDesktop?.analytics === false);

/**
 * Where an event comes from, on every event: the live sites, preview, or a
 * laptop. PostHog's "filter out test accounts" leaves out everything that
 * isn't production, so testing never reaches the numbers.
 */
function environment(): "production" | "preview" | "development" {
  const where = typeof window === "undefined" ? "" : window.location.hostname;
  if (/^(www\.|app\.)?tinyfloor\.com$/.test(where)) return "production";
  if (where.endsWith("tinyfloor.com")) return "preview";
  return "development";
}

/**
 * An invite link is a key to an office, so its code never leaves the browser:
 * in any URL PostHog keeps (the page, where they came from, a redirect back),
 * `/invite/<code>` becomes `/invite/:code`.
 */
const scrub = (value: unknown) => (typeof value === "string" ? value.replace(/(\/invite\/|%2Finvite%2F)[^/?#&%]+/gi, "$1:code") : value);

function scrubUrls(event: CaptureResult | null): CaptureResult | null {
  if (!event?.properties) return event;
  for (const key of ["$current_url", "$pathname", "$referrer", "$initial_current_url", "$initial_pathname", "$prev_pageview_pathname"]) {
    if (key in event.properties) event.properties[key] = scrub(event.properties[key]);
  }
  return event;
}

/**
 * The live and preview sites reach PostHog through their own address, which ad
 * blockers leave alone (lib/relay.ts); a laptop goes straight to PostHog.
 */
function apiHost(): string {
  return window.location.hostname.endsWith("tinyfloor.com") ? `${window.location.origin}${RELAY_PATH}` : host!;
}

let loaded: Promise<PostHog> | null = null;
// PostHog once it's set up, for what has to be sent before the page goes.
let instance: PostHog | null = null;

/**
 * PostHog, fetched and set up on first use. It is some 100KB of script, so no
 * page carries it up front: it arrives once the page has settled (see
 * startAnalytics), or sooner if something is tracked before then.
 */
function load() {
  // The recorder comes with it rather than as its own script: blockers stop
  // a file named posthog-recorder.js wherever it's served from.
  return (loaded ??= Promise.all([import("posthog-js"), import("posthog-js/dist/posthog-recorder")]).then(([{ default: posthog }]) => {
    const where = environment();
    posthog.init(token!, {
      api_host: apiHost(),
      ui_host: "https://us.posthog.com",
      // No surveys here, so their script isn't fetched.
      disable_surveys: true,
      defaults: "2026-01-30",
      // A laptop's errors are mid-edit noise, not something a user ran into.
      capture_exceptions: where !== "development",
      before_send: scrubUrls,
      // Recordings show the page as people see it, so we can see where they get
      // stuck. What's private stays hidden: everything typed (inputs are masked),
      // and what's marked: messages, emails, the invite link, help tickets, the
      // admin pages (`data-ph-mask` hides the words, `ph-no-capture` the whole
      // thing, for chat pictures and the whiteboard). The floor is a canvas, so
      // it's recorded as a few small frames a second; without them a recording
      // of the floor is a blank panel.
      session_recording: {
        maskTextSelector: "[data-ph-mask], [data-ph-mask] *",
        maskAllInputs: true,
        captureCanvas: { recordCanvas: true, canvasFps: 2, canvasQuality: "0.3" },
      },
      debug: false,
    });
    posthog.register({ environment: where });
    instance = posthog;
    return posthog;
  }));
}

/** Runs with PostHog once it's there, in the order asked. Nothing happens when it isn't set up. */
export function withPostHog(use: (posthog: PostHog) => void) {
  if (analyticsConfigured) void load().then(use);
}

/** Records something someone did, with what it was about (never what they wrote). */
export function track(event: string, properties?: Record<string, string | number | boolean | null>) {
  withPostHog((posthog) => posthog.capture(event, properties));
}

/** What Google Analytics calls each outcome; `sign_up` is its own name for one. */
const GOOGLE_NAMES = { account_signed_up: "sign_up", office_created: "office_created", plan_bought: "plan_bought" } as const;

/** Where this browser first came from: the link's utm_source, else the site that sent it, else "direct". */
function firstSource(posthog: PostHog): string {
  const first = posthog.persistence?.get_initial_props() ?? {};
  const source: unknown = first.$initial_utm_source || first.$initial_referring_domain;
  return typeof source === "string" && source !== "$direct" ? source : "direct";
}

/**
 * Records what a visit was for: an account, an office, a plan. PostHog gets it
 * with where they first came from, and Google Analytics gets it too, to set
 * against its own sources (key events there). `details` go to both, `ours`
 * (ids, say) to PostHog alone.
 */
export function trackOutcome(event: keyof typeof GOOGLE_NAMES, details: Record<string, string> = {}, ours: Record<string, string> = {}) {
  withPostHog((posthog) => posthog.capture(event, { ...details, ...ours, first_source: firstSource(posthog) }));
  if (typeof window === "undefined" || !analyticsConfigured) return;
  // Google's script comes late (components/GoogleAnalytics), and takes what's waiting here.
  type Waiting = Array<[name: string, details: Record<string, string>]>;
  const page = window as { googleEvents?: Pick<Waiting, "push"> };
  (page.googleEvents ??= [] as Waiting).push([GOOGLE_NAMES[event], details]);
}

/**
 * Records something as the page goes (a tab closed, a reload): sent there and
 * then, by beacon, rather than waiting in PostHog's queue, which has already
 * been sent by then. Only once PostHog is set up: a page leaving is no time to
 * fetch it.
 */
export function trackGoing(event: string, properties?: Record<string, string | number | boolean | null>) {
  instance?.capture(event, properties, { send_instantly: true, transport: "sendBeacon" });
}

/**
 * Records a click on a link that leaves for the other site (the marketing
 * site's way into the app). It joins PostHog's queue like any event, and
 * PostHog sends the queue as the page goes, with its $pageleave, which
 * arrives reliably (asking for it to be sent on its own, or by beacon, did
 * not). If PostHog isn't set up yet, the page waits for it, never more than
 * half a second: returns true then, and `go` follows the link.
 */
export function trackLeaving(event: string, properties: Record<string, string>, go: () => void): boolean {
  if (!analyticsConfigured) return false;
  if (instance) {
    instance.capture(event, properties);
    return false;
  }
  let gone = false;
  const leave = () => {
    if (gone) return;
    gone = true;
    go();
  };
  setTimeout(leave, 500);
  void load().then((posthog) => {
    posthog.capture(event, properties);
    leave();
  });
  return true;
}

/** Loads PostHog when the browser is idle after the page has loaded, so it never competes with the page. */
export function startAnalytics() {
  if (!analyticsConfigured || typeof window === "undefined") return;
  const start = () => {
    if ("requestIdleCallback" in window) requestIdleCallback(() => void load(), { timeout: 4000 });
    else setTimeout(() => void load(), 1500);
  };
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });
}
