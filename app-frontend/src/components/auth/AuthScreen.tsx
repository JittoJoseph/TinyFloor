"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { api, ApiError } from "web-shared/lib/api";
import { track } from "web-shared/lib/analytics";
import { homePath, lobbyPath } from "@/lib/links";
import { EntryHeader, Field, doorButtonClass, inputClass } from "@/components/entry/EntryShell";
import { OfficeTitle } from "@/components/entry/DoorScene";
import { pendingOffice } from "@/lib/pendingOffice";
import { ActionButton } from "@/components/ui/Action";
import { CenteredAuthLayout } from "./AuthLayout";
import { ErrorNote } from "@/components/entry/ErrorNote";
import { Turnstile, useTurnstileToken } from "./Turnstile";
import { GoogleButton, googleAvailable } from "web-shared/components/auth/GoogleButton";
import { CodeField, CODE_LENGTH } from "./CodeField";
import { Agree } from "@/components/legal/Agree";

export type AuthMode = "signin" | "signup";

/** How long after a code is sent before another can be asked for: the API sends nothing new sooner. */
const RESEND_AFTER_MS = 60_000;

/** Only paths on this site, so a crafted link can't bounce someone elsewhere after signing in. */
export function safeRedirect(value: string | null): string {
  return value && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\") ? value : homePath;
}

/**
 * Signing in and up are the same: Google, or an email and the code sent to it,
 * which makes the account the first time (docs/product.md). The mode only
 * changes the words, for people who came to make an account. `byEmail`: they
 * asked for email on the way here, so its form is open. It opens by itself
 * too where Google can't be reached, in place of a button that can't work.
 */
export function AuthScreen({ initialMode, redirect, byEmail = false }: { initialMode: AuthMode; redirect: string; byEmail?: boolean }) {
  const t = useTranslations("auth");
  const tCreate = useTranslations("create");
  const tPrompt = useTranslations("lobby.officePrompt");
  const router = useRouter();
  const { isLoading, hasAccount, signInWithCode, signInWithGoogle } = useAuth();
  const ids = useId();

  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [emailError, setEmailError] = useState("");
  const [codeWrong, setCodeWrong] = useState(false);
  const [formError, setFormError] = useState<React.ReactNode>(null);
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [googling, setGoogling] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  // Google is the way in we'd like most people to take (docs/product.md): the email form waits behind a button.
  const [emailAsked, setEmailAsked] = useState(byEmail);
  const [googleDown, setGoogleDown] = useState(!googleAvailable);
  const withEmail = emailAsked || googleDown;
  // Email can't go out today (the sending allowance is used up): the page offers Google alone, and says so.
  const [emailOff, setEmailOff] = useState(false);
  // With email off too, Google's button stays: pressing it tries again.
  const withGoogleButton = googleAvailable && (!googleDown || emailOff);
  const turnstile = useTurnstileToken();
  const codeRef = useRef<HTMLInputElement>(null);

  const signingUp = mode === "signup";
  const onCode = step === "code";
  // On the way to making an office with a name already given (in the demo office): that office, waiting on the blue half.
  const [office, setOffice] = useState("");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (redirect.startsWith("/create")) setOffice(pendingOffice());
  }, [redirect]);

  // The sign-in page seen by someone without an account yet: the top of its funnel.
  const viewed = useRef(false);
  useEffect(() => {
    if (isLoading || hasAccount || viewed.current) return;
    viewed.current = true;
    track("sign_in_viewed", { mode, google: googleAvailable });
  }, [isLoading, hasAccount, mode]);

  // Already signed in with an account (or just did): carry on.
  useEffect(() => {
    if (!isLoading && hasAccount) router.replace(redirect);
  }, [isLoading, hasAccount, redirect, router]);

  useEffect(() => {
    let live = true;
    api
      .authMethods()
      .then((methods) => live && !methods.email && setEmailOff(true))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  // The countdown to sending another code, while there is one.
  useEffect(() => {
    if (!onCode || resendAt <= Date.now()) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [onCode, resendAt]);

  useEffect(() => {
    if (onCode) codeRef.current?.focus();
  }, [onCode]);

  const switchMode = (next: AuthMode) => {
    if (next === mode) return;
    track("sign_in_mode_switched", { to: next });
    setMode(next);
    setEmailError("");
    setFormError(null);
    const params = new URLSearchParams(window.location.search);
    if (next === "signup") params.set("mode", "signup");
    else params.delete("mode");
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  };

  const explain = (error: unknown, at: "email" | "code" | "google" = step) => {
    const code = error instanceof ApiError ? error.code : "generic";
    // The error's code only, never what was typed: where sign-in trips people up.
    track("sign_in_failed", { reason: code.startsWith("turnstile") ? "turnstile" : code, step: at, mode });
    // Email ran out while they were using it: back to the start, where Google is the way in.
    if (code === "email_unavailable") {
      setEmailOff(true);
      setStep("email");
      setFormError(null);
      setNotice("");
      return;
    }
    const messages: Record<string, string> = {
      wrong_code: t("errors.wrong_code"),
      code_expired: t("errors.code_expired"),
      too_many_codes: t("errors.too_many_codes"),
      email_failed: t("errors.email_failed"),
      too_many_attempts: t("errors.too_many_attempts"),
      slow_down: t("errors.too_many_attempts"),
      bad_email: t("errors.bad_email"),
      email_required: t("errors.email_required"),
      google_failed: t("errors.google_failed"),
      google_unverified: t("errors.google_unverified"),
      google_mismatch: t("errors.google_mismatch"),
      network: t("errors.network"),
    };
    const message = code.startsWith("turnstile") ? t("errors.turnstile") : (messages[code] ?? t("errors.generic"));
    if (code === "bad_email" || code === "email_required") {
      setEmailError(message);
      document.getElementById(`${ids}-email`)?.focus();
      return;
    }
    if (code === "wrong_code" || code === "code_expired") {
      setCodeWrong(true);
      setCode("");
      codeRef.current?.focus();
    }
    setFormError(message);
  };

  /** Asks for a code to the address: the first, or another. Turnstile's token is used once, so a new one is made after. */
  const sendCode = async () => {
    const token = await turnstile.waitForToken();
    if (!token) throw new ApiError(0, "turnstile_failed", "");
    try {
      await api.sendCode({ email: email.trim(), turnstileToken: token });
    } finally {
      turnstile.reset();
    }
    setResendAt(Date.now() + RESEND_AFTER_MS);
    setNow(Date.now());
  };

  const submitEmail = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setFormError(null);
    const address = email.trim();
    const problem = !address ? t("errors.email_required") : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? t("errors.bad_email") : "";
    setEmailError(problem);
    if (problem) {
      track("sign_in_failed", { reason: address ? "bad_email" : "email_required", step: "email", mode });
      document.getElementById(`${ids}-email`)?.focus();
      return;
    }
    setSubmitting(true);
    try {
      await sendCode();
      track("sign_in_code_sent", { again: false, mode });
      setCode("");
      setCodeWrong(false);
      setNotice("");
      setStep("code");
    } catch (error) {
      explain(error);
    } finally {
      setSubmitting(false);
    }
  };

  const submitCode = async (value = code) => {
    if (submitting) return;
    setFormError(null);
    setNotice("");
    if (value.length !== CODE_LENGTH) {
      setCodeWrong(true);
      setFormError(t("errors.code_required"));
      codeRef.current?.focus();
      return;
    }
    setSubmitting(true);
    try {
      await signInWithCode(email.trim(), value);
      // The effect above moves on once the session is in place.
    } catch (error) {
      explain(error);
    } finally {
      setSubmitting(false);
    }
  };

  const resend = async () => {
    if (submitting || now < resendAt) return;
    setFormError(null);
    setNotice("");
    setSubmitting(true);
    try {
      await sendCode();
      track("sign_in_code_sent", { again: true, mode });
      setCode("");
      setCodeWrong(false);
      setNotice(t("codeSentAgain"));
      codeRef.current?.focus();
    } catch (error) {
      explain(error);
    } finally {
      setSubmitting(false);
    }
  };

  const changeEmail = () => {
    track("sign_in_email_changed");
    setStep("email");
    setCode("");
    setCodeWrong(false);
    setFormError(null);
    setNotice("");
    window.setTimeout(() => document.getElementById(`${ids}-email`)?.focus());
  };

  /** Google's popup came back with a code: the API signs in, links or makes the account, and the effect above moves on. */
  const withGoogle = async (googleCode: string) => {
    setFormError(null);
    setGoogling(true);
    try {
      await signInWithGoogle({ code: googleCode });
    } catch (error) {
      explain(error, "google");
    } finally {
      setGoogling(false);
    }
  };

  const waitSeconds = Math.max(0, Math.ceil((resendAt - now) / 1000));

  return (
    <CenteredAuthLayout
      header={
        <EntryHeader
          title={onCode ? t("codeTitle") : signingUp ? t("signUpTitle") : t("signInTitle")}
          subtitle={
            // "Google is quickest, or use your email" says nothing true while email is off.
            signingUp && emailOff && !onCode
              ? undefined
              : onCode
                ? t.rich("codeSubtitle", { email: email.trim(), strong: (chunks) => <span className="font-medium text-foreground">{chunks}</span> })
                : signingUp && office
                  ? tPrompt("accountBody")
                  : signingUp
                  ? googleDown
                    ? undefined
                    : t("signUpSubtitle")
                  : t("signInSubtitle")
          }
        />
      }
      // The code step goes back to the address it was sent to; otherwise Back leaves, to the demo office if that's where this started.
      onBack={onCode ? changeEmail : undefined}
      backHref={redirect.includes("from=demo") ? lobbyPath : undefined}
      scene={
        office ? (
          <OfficeTitle name={office} unnamed={tCreate("untitled")} />
        ) : undefined
      }
      below={!onCode && <Agree className="mt-5 text-start text-[12.5px]" />}
      footer={
        !onCode && (
          <div className="space-y-1.5 text-[12.5px] leading-relaxed">
            <p className="text-muted-foreground">
              {signingUp ? t("haveAccount") : t("noAccount")}{" "}
              <button
                type="button"
                onClick={() => switchMode(signingUp ? "signin" : "signup")}
                className="cursor-pointer font-medium text-foreground underline-offset-2 hover:underline"
              >
                {signingUp ? t("signInInstead") : t("createOne")}
              </button>
            </p>
            {/* Anyone without an account, a guest back from the demo office too (the app opens here every time). */}
            {!hasAccount && (
              <Link href="/lobby" className="block text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline">
                {t("continueGuest")}
              </Link>
            )}
          </div>
        )
      }
    >
      <div>
        {emailOff && !onCode && (
          <p role="status" className="squircle mb-4 rounded-[17px] bg-foreground/[0.04] px-4 py-3 text-start text-[13px] leading-relaxed text-muted-foreground">
            {t("emailUnavailable")}
          </p>
        )}
        {withGoogleButton && !onCode && (
          <>
            <GoogleButton
              label={t("continueWithGoogle")}
              className={doorButtonClass}
              busy={googling}
              onCode={withGoogle}
              onError={() => {
                track("sign_in_failed", { reason: "google_popup", step: "google", mode });
                setFormError(t("errors.google_failed"));
              }}
              onUnavailable={() => {
                track("sign_in_google_unavailable", { mode });
                setGoogleDown(true);
              }}
            />
            {withEmail && !emailOff && (
              <p className="my-5 flex items-center gap-3 text-[12px] text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
                {t("or")}
              </p>
            )}
            {!withEmail && !emailOff && (
              <ActionButton tone="secondary" icon={null} onClick={() => {
                track("sign_in_email_opened", { mode });
                setEmailAsked(true);
              }} className={`mt-3 ${doorButtonClass}`}>
                {t("continueWithEmail")}
              </ActionButton>
            )}
          </>
        )}

        {/* With the email form gone, what went wrong with Google still shows. */}
        {emailOff && formError && !onCode && (
          <div className="mt-4">
            <ErrorNote>{formError}</ErrorNote>
          </div>
        )}

        {withEmail && !emailOff && !onCode && (
          <form onSubmit={submitEmail} noValidate className="space-y-4">
            <Field label={t("email")} htmlFor={`${ids}-email`}>
              <input
                id={`${ids}-email`}
                type="email"
                inputMode="email"
                autoFocus={emailAsked}
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setEmailError("");
                }}
                placeholder={t("emailPlaceholder")}
                aria-invalid={!!emailError}
                aria-describedby={emailError ? `${ids}-email-error` : undefined}
                className={`${inputClass} ${emailError ? "!border-destructive/50 focus:!ring-destructive/15" : ""}`}
              />
              {emailError && (
                <p id={`${ids}-email-error`} className="mt-2 text-[12px] text-destructive">
                  {emailError}
                </p>
              )}
            </Field>

            {formError && <ErrorNote>{formError}</ErrorNote>}

            <ActionButton type="submit" busy={submitting} busyLabel={t("sendingCode")} className={`!mt-5 ${doorButtonClass}`}>
              {t("continue")}
            </ActionButton>
          </form>
        )}

        {onCode && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submitCode();
            }}
            noValidate
            className="space-y-4"
          >
            <Field label={t("code")} htmlFor={`${ids}-code`}>
              <CodeField
                ref={codeRef}
                id={`${ids}-code`}
                value={code}
                onChange={(next) => {
                  setCode(next);
                  setCodeWrong(false);
                }}
                onComplete={(complete) => void submitCode(complete)}
                invalid={codeWrong}
              />
              <p className="mt-2 text-[12px] text-muted-foreground">{t("codeHint")}</p>
            </Field>

            {formError && <ErrorNote>{formError}</ErrorNote>}
            {notice && !formError && (
              <p className="text-center text-[12.5px] text-ok" role="status">
                {notice}
              </p>
            )}

            <ActionButton type="submit" busy={submitting} busyLabel={t("signingIn")} className={`!mt-5 ${doorButtonClass}`}>
              {t("continue")}
            </ActionButton>

            <div className="flex flex-col items-start gap-1.5 pt-1 text-[13px]">
              <button
                type="button"
                onClick={resend}
                disabled={submitting || waitSeconds > 0}
                className="cursor-pointer font-medium text-foreground underline-offset-2 hover:underline disabled:cursor-default disabled:text-muted-foreground disabled:no-underline"
              >
                {waitSeconds > 0 ? t("resendIn", { seconds: waitSeconds }) : t("resend")}
              </button>
              <button
                type="button"
                onClick={changeEmail}
                className="cursor-pointer text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline"
              >
                {t("differentEmail")}
              </button>
            </div>
          </form>
        )}

        {/* Kept across both steps: sending another code needs a token too. */}
        {withEmail && !emailOff && <Turnstile controller={turnstile} action="code" className="mt-4 flex justify-center" />}
      </div>
    </CenteredAuthLayout>
  );
}
