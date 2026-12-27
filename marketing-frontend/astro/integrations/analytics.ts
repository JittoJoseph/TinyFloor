import type { PostHog } from "posthog-js/dist/module.slim";

const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
const host = process.env.NEXT_PUBLIC_POSTHOG_HOST;
export const analyticsConfigured = Boolean(token && host) &&
  !(typeof window !== "undefined" && (window as Window & { tinyfloorDesktop?: { analytics?: boolean } }).tinyfloorDesktop?.analytics === false);

let instance: PostHog | undefined;
let loading: Promise<PostHog | undefined> | undefined;

function load() {
  if (!analyticsConfigured) return Promise.resolve(undefined);
  return (loading ??= import("./posthog").then(({ init }) => {
    instance = init(token!, host!);
    return instance;
  }).catch(() => undefined));
}

export function startAnalytics() {
  if (!analyticsConfigured || typeof window === "undefined") return;
  const idle = () => {
    if ("requestIdleCallback" in window) requestIdleCallback(() => void load(), { timeout: 4000 });
    else setTimeout(load, 1500);
  };
  if (document.readyState === "complete") idle();
  else addEventListener("load", idle, { once: true });
}

export function withPostHog(callback: (client: PostHog) => void) {
  if (instance) callback(instance);
  else void load().then((client) => { if (client) callback(client); });
}

// A visitor can leave for the app or installer immediately. Don't hold a
// conversion in the periodic batch. Keep all SDK consent and privacy checks.
export function track(event: string, properties?: Record<string, string | number | boolean | null>) {
  withPostHog((client) => client.capture(event, properties, { send_instantly: true }));
}

export function trackLeaving(event: string, props: Record<string, string>, go: () => void) {
  if (!analyticsConfigured) return false;
  const send = (client: PostHog) => client.capture(event, props, { send_instantly: true, transport: "sendBeacon" });
  if (instance) {
    send(instance);
    return false;
  }
  let gone = false;
  const leave = () => {
    if (gone) return;
    gone = true;
    go();
  };
  const fallback = setTimeout(leave, 500);
  void load().then((client) => {
    try {
      if (client) send(client);
    } finally {
      clearTimeout(fallback);
      leave();
    }
  });
  return true;
}
