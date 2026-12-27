import posthog from "posthog-js/dist/module.slim";
import type { CaptureResult } from "posthog-js";
import { AnalyticsExtensions, ErrorTrackingExtensions, SessionReplayExtensions } from "posthog-js/dist/extension-bundles";
import { RELAY_PATH } from "web-shared/lib/relay";

const urlProperties = ["$current_url", "$pathname", "$referrer", "$initial_current_url", "$initial_pathname", "$prev_pageview_pathname"];

export function init(token: string, host: string) {
  const here = location.hostname;
  const environment = /^(www\.)?tinyfloor\.com$/.test(here) ? "production" : here.endsWith(".tinyfloor.com") ? "preview" : "development";
  posthog.init(token, {
    api_host: environment === "development" ? host : location.origin + RELAY_PATH,
    ui_host: "https://us.posthog.com",
    defaults: "2026-01-30",
    __extensionClasses: { ...AnalyticsExtensions, ...ErrorTrackingExtensions, ...SessionReplayExtensions },
    disable_surveys: true,
    capture_exceptions: environment !== "development",
    before_send(event: CaptureResult | null) {
      if (!event?.properties) return event;
      event.properties.environment = environment;
      for (const key of urlProperties) {
        const value = event.properties[key];
        if (typeof value === "string") event.properties[key] = value.replace(/(\/invite\/|%2Finvite%2F)[^/?#&%]+/gi, "$1:code");
      }
      return event;
    },
    disable_session_recording: true,
    session_recording: { maskAllInputs: true, maskTextSelector: "[data-ph-mask], [data-ph-mask] *" },
  });
  posthog.register({ environment });

  // Start only after the reader engages. Let the SDK honour project sampling
  // and consent. Never force recording or replay a previous page's inputs.
  const events = ["pointerdown", "keydown", "wheel", "touchstart"];
  const controller = new AbortController();
  const engage = () => {
    controller.abort();
    if (!posthog.has_opted_out_capturing()) posthog.startSessionRecording();
  };
  for (const type of events) addEventListener(type, engage, { passive: true, signal: controller.signal });
  return posthog;
}
