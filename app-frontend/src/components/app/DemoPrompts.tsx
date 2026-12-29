"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/i18n/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { api } from "web-shared/lib/api";
import { track, trackOutcome } from "web-shared/lib/analytics";
import { saveIdentity } from "@/lib/identity";
import { lobbyPath, officePath } from "@/lib/links";
import { openOfficeAhead } from "@/lib/officeAhead";
import { renameOnFloor } from "@/lib/floor";
import { busyNow, whenFree } from "@/lib/attention";
import { makeOfficeHref } from "@/lib/pendingOffice";
import { useErrorMessage } from "@/lib/useErrorMessage";
import { CLIENT_ID, GoogleButton, googleAvailable, loadGoogle } from "web-shared/components/auth/GoogleButton";
import { isDesktopApp } from "web-shared/lib/desktop";
import { Modal } from "@/components/ui/Modal";
import { OfficeMark } from "./OfficeMark";
import { EntryHeader, inputClass } from "@/components/entry/EntryShell";
import { ActionButton } from "@/components/ui/Action";
import { QuietChoice, StepError } from "@/components/entry/DoorSteps";
import { cn } from "web-shared/lib/utils";

/** How long someone has looked around the demo office before Google offers to make them an account. */
const ONE_TAP_AFTER_MS = 45_000;
/** And before they're asked to make an office of their own. */
const OFFICE_AFTER_MS = 150_000;
/** Once asked, not again from this browser for a week. */
const OFFICE_KEY = "tinyfloorOfficePrompt";
const OFFICE_QUIET_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Time spent on the demo office's floor, counted only while the page is in
 * view: `due` is called once, when `ms` of it has passed. One timer a second,
 * nothing else.
 */
function useFloorTime(active: boolean, ms: number, due: () => void) {
  const fire = useEffectEvent(due);
  useEffect(() => {
    if (!active) return;
    let spent = 0;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      spent += 1000;
      if (spent < ms) return;
      window.clearInterval(timer);
      fire();
    }, 1000);
    return () => window.clearInterval(timer);
  }, [active, ms]);
}

/**
 * What the demo office asks of someone who has looked around (docs/analytics.md):
 * after a while, Google's One Tap offers a guest an account, one tap and
 * they're a member where they stand, the same character, their Google name on
 * their tag, no reload; and a while later, a door of its own asks them to name
 * their team's office.
 */
export function DemoPrompts() {
  const { user, signInWithGoogle } = useAuth();
  const guest = !!user?.guest;

  // One Tap, for a guest: Google decides whether to show it, and stays quiet once it's closed. Not in the desktop app, where Google won't sign in.
  const cancel = useRef<(() => void) | null>(null);
  useFloorTime(guest && googleAvailable, ONE_TAP_AFTER_MS, () => {
    const clientId = CLIENT_ID;
    if (!clientId || busyNow() || isDesktopApp()) return;
    loadGoogle().then(
      (google) => {
        google.id.initialize({
          client_id: clientId,
          callback: ({ credential }) => {
            if (!credential || !user) return;
            const before = user.id;
            signInWithGoogle({ credential }, "google_one_tap").then(
              ({ user: next, created }) => {
                saveIdentity({ name: next.displayName, character: next.character });
                // The guest became the account, the same person on the floor: only the name on their tag changes.
                // Signing in to another account instead walks the floor in again as that one (LobbyShell).
                if (created && next.id === before) renameOnFloor(next.displayName);
              },
              () => {},
            );
          },
          auto_select: false,
          cancel_on_tap_outside: true,
          context: "signup",
          itp_support: true,
          use_fedcm_for_prompt: true,
        });
        google.id.prompt();
        cancel.current = () => google.id.cancel();
      },
      () => {},
    );
  });
  useEffect(() => () => cancel.current?.(), []);

  // The office prompt, for a guest, or someone who became an account here: the
  // same id, so the time they've spent looking around keeps counting.
  const [guestId, setGuestId] = useState<string | null>(null);
  if (user?.guest && guestId !== user.id) setGuestId(user.id);
  const [asking, setAsking] = useState(false);
  const eligible = !!user && user.id === guestId;
  const waiting = useRef<(() => void) | null>(null);
  useFloorTime(eligible, OFFICE_AFTER_MS, () => {
    try {
      const last = Number(localStorage.getItem(OFFICE_KEY) ?? 0);
      if (Date.now() - last < OFFICE_QUIET_MS) return;
    } catch {}
    // Not over something else they're doing (a desk being decorated, a call, a dialog): once they're done.
    waiting.current = whenFree(() => {
      waiting.current = null;
      if (!window.location.pathname.endsWith(lobbyPath)) return;
      try {
        localStorage.setItem(OFFICE_KEY, String(Date.now()));
      } catch {}
      cancel.current?.();
      track("office_prompt_shown");
      setAsking(true);
    });
  });
  useEffect(() => () => waiting.current?.(), []);

  return <OfficePrompt open={asking} onClose={() => setAsking(false)} />;
}

/**
 * A door to the team's own office, over the demo floor: its name first, its
 * mark taking the name's colour as it's typed; then, for a guest, an account
 * to own it (Google keeps them where they are; email goes by the sign-up page
 * and comes back to finish). Made, they walk into it.
 */
function OfficePrompt({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations("lobby.yourOffice");
  const tp = useTranslations("lobby.officePrompt");
  const tAuth = useTranslations("auth");
  const tInvite = useTranslations("office.invite");
  const tc = useTranslations("common");
  const router = useRouter();
  const explain = useErrorMessage();
  const { user, signInWithGoogle } = useAuth();
  const [name, setName] = useState("");
  const [step, setStep] = useState<"name" | "account">("name");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Until it turns out Google can't be reached from here.
  const [google, setGoogle] = useState(googleAvailable);
  const typed = name.trim();

  const make = async () => {
    setBusy(true);
    setError("");
    try {
      const { office } = await api.createOffice(typed);
      trackOutcome("office_created", { from: "demo_prompt" }, { office_id: office.id });
      openOfficeAhead(office.id);
      router.push(officePath(office.id));
    } catch (err) {
      setError(explain(err));
      setBusy(false);
    }
  };

  const withGoogle = async (code: string) => {
    setBusy(true);
    setError("");
    try {
      const before = user?.id;
      const { user: next, created } = await signInWithGoogle({ code });
      saveIdentity({ name: next.displayName, character: next.character });
      if (created && next.id === before) renameOnFloor(next.displayName);
      await make();
    } catch {
      setError(tAuth("errors.google_failed"));
      setBusy(false);
    }
  };

  const submit = () => {
    if (!typed || busy) return;
    track("office_create_started", { from: "demo_prompt", account: !!user && !user.guest });
    if (user && !user.guest) void make();
    else setStep("account");
  };

  // Put away without an office made, and how far it got.
  const dismiss = () => {
    if (!busy) track("office_prompt_closed", { step, named: !!typed });
    onClose();
  };

  const byEmail = () => {
    // /create makes it as soon as there is an account to own it.
    track("office_prompt_email_chosen");
    router.push(makeOfficeHref({ account: false, name: typed, fromDemo: true, byEmail: true }));
  };

  return (
    <Modal open={open} onClose={dismiss} label={t("title")} closeLabel={tc("close")} className="squircle sm:max-w-[26rem] sm:rounded-[36px]">
      <div className="p-6 sm:p-7">
        <EntryHeader
          mark={
            <span key={typed ? "named" : "unnamed"} className="persona-pop flex">
              <OfficeMark name={typed} size={56} />
            </span>
          }
          title={step === "account" ? tp("accountTitle") : typed || t("title")}
          subtitle={step === "account" ? tp("accountBody") : t("body")}
          align="center"
        />
        <div aria-hidden className="-mx-6 my-6 h-px bg-border sm:-mx-7" />
        <div>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <div key={step} className="entry-step">
              {step === "name" ? (
                <>
                  <label htmlFor="prompt-office-name" className="mb-2 block text-[12.5px] font-medium text-muted-foreground">
                    {t("nameLabel")}
                  </label>
                  <input
                    id="prompt-office-name"
                    value={name}
                    maxLength={64}
                    autoComplete="off"
                    autoFocus
                    onChange={(event) => setName(event.target.value)}
                    placeholder={t("namePlaceholder")}
                    className={cn(inputClass, "font-medium placeholder:font-normal")}
                  />
                  <ActionButton type="submit" disabled={!typed} busy={busy} className="mt-5" shine>
                    {t("create")}
                  </ActionButton>
                  <p className="mt-3 text-center text-[12.5px] text-muted-foreground">{t("free")}</p>
                </>
              ) : (
                <>
                  {google ? (
                    <GoogleButton
                      label={tAuth("continueWithGoogle")}
                      busy={busy}
                      onCode={withGoogle}
                      onError={() => setError(tAuth("errors.google_failed"))}
                      onUnavailable={() => setGoogle(false)}
                    />
                  ) : (
                    <ActionButton onClick={byEmail}>{tInvite("createAccount")}</ActionButton>
                  )}
                  {google && (
                    <div className="mt-2 flex justify-center">
                      <QuietChoice onClick={byEmail}>{tInvite("useEmail")}</QuietChoice>
                    </div>
                  )}
                </>
              )}
              {error && <StepError>{error}</StepError>}
            </div>
          </form>
        </div>
      </div>
    </Modal>
  );
}
