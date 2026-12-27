import { countDemoClicks } from "@/lib/demo-clicks";
import { startAnalytics } from "web-shared/lib/analytics";
import { API_URL, type Plans } from "web-shared/lib/api";

// The Astro document replaces the Next instrumentation hook. Shared analytics
// still masks sensitive fields and loads its vendors after the page settles.
countDemoClicks();
startAnalytics();

const measurementId = process.env.NEXT_PUBLIC_GA_ID;
if (measurementId) {
  const load = () => {
    const start = () => {
      const browser = window as Window & { dataLayer?: IArguments[]; gtag?: (...args: unknown[]) => void };
      const queue = (browser.dataLayer ??= []);
      browser.gtag ??= function () {
        // eslint-disable-next-line prefer-rest-params -- Google's dataLayer distinguishes gtag arguments from plain arrays.
        queue.push(arguments);
      };
      const scrub = (value: string) => value.replace(/(\/invite\/|%2Finvite%2F)[^/?#&%]+/gi, "$1:code");
      browser.gtag("js", new Date());
      browser.gtag("config", measurementId, {
        page_location: scrub(location.href),
        page_referrer: scrub(document.referrer),
      });
      const script = document.createElement("script");
      script.async = true;
      script.src = "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(measurementId);
      document.head.appendChild(script);
    };
    if ("requestIdleCallback" in window) requestIdleCallback(start, { timeout: 4000 });
    else setTimeout(start, 1500);
  };
  if (document.readyState === "complete") load();
  else addEventListener("load", load, { once: true });
}

// Keep the ordinary create-office link if the API is unavailable. The same
// request drives every Pro button on a page, using the locale of its href.
const plans = document.querySelectorAll<HTMLAnchorElement>("a[data-pro-choose]");
if (plans.length && (location.protocol !== "https:" || API_URL.startsWith("https://"))) {
  void fetch(API_URL + "/plans", { credentials: "include" })
    .then(async (response) => {
      if (!response.ok) return;
      const plan: Pick<Plans, "billing"> = await response.json();
      for (const link of plans) {
        if (plan.billing === null) {
          const soon = document.createElement("span");
          soon.className = link.dataset.proUnavailable!;
          soon.textContent = link.dataset.proSoon!;
          link.replaceWith(soon);
        } else if (plan.billing?.mode === "live" || plan.billing?.mode === "test") {
          const url = new URL(link.href);
          url.searchParams.set("plan", "pro");
          link.href = url.href;
          link.textContent = link.dataset.proChoose!;
        }
      }
    })
    .catch(() => {});
}

const download = document.querySelector<HTMLElement>("[data-download-mac]");
if (download) void import("./download").then(({ initDownload }) => initDownload(download));

const destination = document.querySelector<HTMLElement>("[data-one-tap]")?.dataset.oneTap;
if (destination && process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID) {
  void import("./one-tap").then(({ startOneTap }) => startOneTap(destination));
}
