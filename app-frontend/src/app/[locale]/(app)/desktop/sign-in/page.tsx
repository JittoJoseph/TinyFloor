"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/i18n/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { api } from "web-shared/lib/api";
import { track } from "web-shared/lib/analytics";
import { CenteredAuthLayout } from "@/components/auth/AuthLayout";
import { EntryHeader, doorButtonClass } from "@/components/entry/EntryShell";
import { ActionButton } from "@/components/ui/Action";
import { ErrorNote } from "@/components/entry/ErrorNote";

/** The challenge the app sent: the shape of a SHA-256 in base64url. */
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

/**
 * In the browser, signing in for the desktop app (docs/desktop.md): the usual
 * sign-in first if needed, then a one-time code for the app, handed over by
 * opening `tinyfloor://auth`. The browser asks before it opens the app.
 */
function DesktopSignIn() {
  const t = useTranslations("desktop");
  const tAuth = useTranslations("auth");
  const router = useRouter();
  const challenge = useSearchParams().get("challenge") ?? "";
  const valid = CHALLENGE.test(challenge);
  const { user, isLoading, hasAccount, signOut } = useAuth();
  const [state, setState] = useState<"idle" | "opening" | "opened" | "failed">("idle");
  const here = `/desktop/sign-in?challenge=${challenge}`;

  // Not signed in here yet: the usual sign-in, then back to this page.
  useEffect(() => {
    if (valid && !isLoading && !hasAccount) router.replace(`/auth?redirect=${encodeURIComponent(here)}`);
  }, [valid, isLoading, hasAccount, here, router]);

  const open = useCallback(async () => {
    setState("opening");
    try {
      const { code } = await api.desktopCode(challenge);
      track("desktop_sign_in_handed", {});
      window.location.href = `tinyfloor://auth?code=${code}`;
      setState("opened");
    } catch {
      setState("failed");
    }
  }, [challenge]);

  // Signed in: straight on to the app, once. The button is there to try again.
  const started = useRef(false);
  useEffect(() => {
    if (!valid || !hasAccount || started.current) return;
    started.current = true;
    void open();
  }, [valid, hasAccount, open]);

  const otherAccount = async () => {
    await signOut().catch(() => {});
    router.replace(`/auth?redirect=${encodeURIComponent(here)}`);
  };

  if (!valid) {
    return (
      <CenteredAuthLayout header={<EntryHeader title={t("badLinkTitle")} subtitle={t("badLinkSubtitle")} />}>
        <div />
      </CenteredAuthLayout>
    );
  }
  if (!hasAccount || !user) return null;

  return (
    <CenteredAuthLayout
      header={
        <EntryHeader
          title={t("openTitle")}
          subtitle={state === "opened" ? t("openedSubtitle") : t("openSubtitle", { name: user.displayName })}
        />
      }
      footer={
        <button
          type="button"
          onClick={otherAccount}
          className="cursor-pointer text-[12.5px] text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline"
        >
          {t("otherAccount")}
        </button>
      }
    >
      <div>
        {state === "failed" && (
          <div className="mb-4">
            <ErrorNote>{tAuth("errors.generic")}</ErrorNote>
          </div>
        )}
        <ActionButton busy={state === "opening"} onClick={open} className={doorButtonClass}>
          {t("openButton")}
        </ActionButton>
      </div>
    </CenteredAuthLayout>
  );
}

export default function DesktopSignInPage() {
  return (
    <Suspense fallback={null}>
      <DesktopSignIn />
    </Suspense>
  );
}
