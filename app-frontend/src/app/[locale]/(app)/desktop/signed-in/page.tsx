"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/i18n/navigation";
import { api } from "web-shared/lib/api";
import { track } from "web-shared/lib/analytics";
import { takeBrowserSignIn } from "web-shared/lib/desktop";
import { CenteredAuthLayout } from "@/components/auth/AuthLayout";
import { EntryHeader, doorButtonClass } from "@/components/entry/EntryShell";
import { ActionButton } from "@/components/ui/Action";

/**
 * In the desktop app, back from signing in in the browser: the app opened
 * this page with the code the browser made (docs/desktop.md). The code and
 * the secret this window kept become the window's own session, and the page
 * goes back to where sign-in started.
 */
function DesktopSignedIn() {
  const t = useTranslations("desktop");
  const router = useRouter();
  const code = useSearchParams().get("code") ?? "";
  const [failed, setFailed] = useState(false);

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const kept = takeBrowserSignIn();
    if (!kept || !code) {
      // A second link for a sign-in that already finished: nothing to do if this window is signed in.
      api.session().then(
        ({ user }) => (user && !user.guest ? window.location.replace("/") : setFailed(true)),
        () => setFailed(true),
      );
      return;
    }
    api.signInFromBrowser(code, kept.secret).then(
      () => {
        track("account_signed_in", { sign_in_method: "desktop_browser" });
        // A whole load, so everything starts again as the account.
        window.location.replace(kept.returnTo);
      },
      () => setFailed(true),
    );
  }, [code]);

  return (
    <CenteredAuthLayout
      header={<EntryHeader title={failed ? t("failedTitle") : t("signingIn")} subtitle={failed ? t("failedSubtitle") : undefined} />}
    >
      <div>
        {failed && (
          <ActionButton onClick={() => router.replace("/auth")} className={doorButtonClass}>
            {t("backToSignIn")}
          </ActionButton>
        )}
      </div>
    </CenteredAuthLayout>
  );
}

export default function DesktopSignedInPage() {
  return (
    <Suspense fallback={null}>
      <DesktopSignedIn />
    </Suspense>
  );
}
