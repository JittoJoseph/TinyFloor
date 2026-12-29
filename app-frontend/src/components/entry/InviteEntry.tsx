"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/i18n/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { api } from "web-shared/lib/api";
import { anyCharacter, character as cleanCharacter, saveIdentity } from "@/lib/identity";
import { homePath, invitePath, officePath } from "@/lib/links";
import { openOfficeAhead } from "@/lib/officeAhead";
import { warmFloor } from "@/lib/floorWarmup";
import { EntryHeader, EntryShell } from "@/components/entry/EntryShell";
import { DoorScene, LookPicker, OfficeTitle, StageCharacter } from "@/components/entry/DoorScene";
import { OfficeMark } from "@/components/app/OfficeMark";
import { Avatar, AvatarRow } from "web-shared/components/Avatar";
import { EntryProblem } from "@/components/entry/EntryProblem";
import { ActionButton, ActionLink } from "@/components/ui/Action";
import { NameField } from "@/components/entry/NameField";
import { QuietChoice, StepError } from "@/components/entry/DoorSteps";
import { GoogleButton, googleAvailable } from "web-shared/components/auth/GoogleButton";
import { Agree } from "@/components/legal/Agree";
import { useErrorMessage } from "@/lib/useErrorMessage";
import { posthogLog } from "@/lib/posthog-log";
import { track, withPostHog } from "web-shared/lib/analytics";

export interface InvitePreview {
  officeId: string;
  officeName: string;
  members: number;
  /** A few of the people in it, as their characters. */
  team?: { id: string; character: string }[];
  role: string;
  full?: boolean;
}

type Step = "account" | "you" | "join";

/**
 * An office's invite link (docs/product.md). An account first, with Google if they
 * like; then, for someone new, who they'll be on the floor and their name,
 * together; and then they are in, on the floor.
 * Someone who already has an account and a character joins with one press.
 */
export function InviteEntry({ token, initialPreview }: { token: string; initialPreview: InvitePreview | null }) {
  const t = useTranslations("office.invite");
  const tc = useTranslations("common");
  const tAuth = useTranslations("auth");
  const tEntry = useTranslations("entry");
  const router = useRouter();
  const explain = useErrorMessage();
  const { user, isLoading, updateProfile, signInWithGoogle, signOut } = useAuth();
  const [invite, setInvite] = useState(initialPreview);
  const [state, setState] = useState<"loading" | "ready" | "invalid">(initialPreview ? "ready" : "loading");
  const [typedName, setTypedName] = useState<string | null>(null);
  const [pickedCharacter, setPickedCharacter] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [googling, setGoogling] = useState(false);
  const [error, setError] = useState("");
  // Someone new is offered a character at random, so a team that presses straight through doesn't arrive as eight of one.
  const [anyone] = useState(anyCharacter);

  useEffect(() => {
    if (initialPreview) return;
    let cancelled = false;
    api
      .invitePreview(token)
      .then(({ invite: found }) => {
        if (cancelled) return;
        setInvite(found);
        setState("ready");
      })
      .catch(() => !cancelled && setState("invalid"));
    return () => {
      cancelled = true;
    };
  }, [initialPreview, token]);

  // While they read the invite and say who they are, the office's page and the floor's code and files load.
  const officeId = invite?.officeId;
  useEffect(() => {
    if (!officeId) return;
    warmFloor();
    router.prefetch(officePath(officeId));
  }, [officeId, router]);

  // Google offered first, unless it can't be reached from here: then making an account by email is.
  const [google, setGoogle] = useState(googleAvailable);
  const account = !!user && !user.guest;
  const introduced = account && user.introduced !== false;
  const step: Step = !account ? "account" : introduced ? "join" : "you";
  // Google's name to confirm, for a Google account; an email sign-up types it.
  const suggested = user?.google ? user.displayName : "";
  const name = (typedName ?? suggested).trim();
  const character = cleanCharacter(pickedCharacter ?? (introduced ? user.character : anyone));

  // The door, once it knows what it's showing: the funnel from an invite link to the floor (docs/analytics.md).
  const seen = useRef(false);
  useEffect(() => {
    if (seen.current || isLoading || state !== "ready") return;
    seen.current = true;
    track("door_viewed", { door: "invite", step, full: !!invite?.full, team: invite?.team?.length ?? 0 });
  }, [isLoading, state, step, invite]);

  /** Into the office, then home, where it is waiting with a way to walk in. */
  const join = async () => {
    setBusy(true);
    setError("");
    try {
      if (!introduced) {
        await updateProfile({ displayName: name, character, introduced: true });
        saveIdentity({ name, character });
      }
      const { officeId, waiting } = await api.acceptInvite(token);
      withPostHog((posthog) =>
        posthog.capture("office_invite_accepted", {
          office_id: officeId,
          character: introduced ? "account" : pickedCharacter === null ? "offered" : "chosen",
          waiting: !!waiting,
        }),
      );
      posthogLog.info("Office invitation acceptance completed");
      // A full office: its page is the waiting room until a seat comes free.
      if (waiting) track("seat_wait_started", { door: "invite" });
      else openOfficeAhead(officeId);
      router.replace(officePath(officeId));
    } catch (err) {
      setError(explain(err));
      setBusy(false);
    }
  };

  const withGoogle = async (code: string) => {
    setError("");
    setGoogling(true);
    try {
      await signInWithGoogle({ code });
    } catch {
      setError(tAuth("errors.google_failed"));
    } finally {
      setGoogling(false);
    }
  };

  if (state === "loading" || isLoading) {
    return (
      <EntryShell backHref={homePath}>
        <InviteSkeleton />
      </EntryShell>
    );
  }

  if (state === "invalid" || !invite) {
    return (
      <EntryProblem backHref={homePath} title={t("invalidTitle")} body={t("invalid")}>
        <ActionLink href={homePath}>{t("home")}</ActionLink>
        <ActionLink href="/create" tone="secondary" icon={null}>
          {tc("createOffice")}
        </ActionLink>
      </EntryProblem>
    );
  }

  const here = invitePath(token);
  const emailHref = `/auth?${new URLSearchParams({ mode: "signup", with: "email", redirect: here })}`;
  const full = !!invite.full;
  const team = invite.team ?? [];

  return (
    <EntryShell
      backHref={homePath}
      header={
        // The invitation: whose office, and the people already in it.
        <EntryHeader
          mark={<OfficeMark name={invite.officeName} size={48} />}
          title={invite.officeName}
          subtitle={step === "you" ? tEntry("introBody") : t("invited")}
          detail={step !== "you" && team.length > 0 ? <AvatarRow people={team} size={32} max={5} ring="var(--ui-card)" /> : undefined}
        />
      }
      scene={
        // The office's name until you've signed in; then you, choosing your look on the way in.
        step === "account" ? (
          <OfficeTitle name={invite.officeName} unnamed="" />
        ) : (
          <DoorScene below={step === "you" ? <LookPicker value={character} onChange={setPickedCharacter} /> : undefined}>
            <StageCharacter character={character} />
          </DoorScene>
        )
      }
      below={step === "account" ? <Agree className="mt-6 text-start" /> : undefined}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (step === "you" && name) {
            track("door_name_entered", { door: "invite", name: typedName === null && suggested ? "suggested" : "typed" });
            void join();
          } else if (step === "join") void join();
        }}
      >
        <div key={step} className="entry-step">
          {/* A full office says so first, before anything asks for an account or a name: joining now means waiting for a seat. */}
          {full && (
            <p className="squircle mb-5 rounded-[18px] bg-foreground/[0.04] px-4 py-3 text-[13px] leading-relaxed text-muted-foreground">
              {t("fullWait", { office: invite.officeName })}
            </p>
          )}
          {step === "account" && (
            <div className="flex flex-col items-center">
              {google ? (
                <GoogleButton
                  label={tAuth("continueWithGoogle")}
                  busy={googling}
                  onCode={withGoogle}
                  onError={() => setError(tAuth("errors.google_failed"))}
                  onUnavailable={() => setGoogle(false)}
                />
              ) : (
                <ActionLink href={emailHref}>{t("createAccount")}</ActionLink>
              )}
              <div className="mt-2">
                {google ? (
                  <QuietChoice href={emailHref}>{t("useEmail")}</QuietChoice>
                ) : (
                  <QuietChoice href={`/auth?${new URLSearchParams({ redirect: here })}`}>{t("signIn")}</QuietChoice>
                )}
              </div>
            </div>
          )}

          {step === "you" && (
            <>
              <NameField value={typedName ?? suggested} onChange={setTypedName} autoFocus={!suggested} />
            </>
          )}

          {step === "join" && user && (
            <div className="squircle flex items-center gap-3 rounded-[22px] bg-foreground/[0.04] py-2 pe-4 ps-2">
              <Avatar id={user.id} character={character} size={44} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-medium text-foreground">{user.displayName}</p>
                <p data-ph-mask className="truncate text-[12.5px] text-muted-foreground">
                  {user.email ?? t("joiningAs", { email: user.displayName })}
                </p>
              </div>
              {/* Another account: signed out, and back here once signed in as them. */}
              <button
                type="button"
                onClick={async () => {
                  await signOut();
                  router.replace(`/auth?${new URLSearchParams({ redirect: here })}`);
                }}
                className="shrink-0 cursor-pointer text-[12.5px] font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                {t("change")}
              </button>
            </div>
          )}

          {error && <StepError>{error}</StepError>}

          {step !== "account" && (
            <ActionButton type="submit" className="mt-5" disabled={step === "you" && !name} busy={busy} busyLabel={t("joining")} shine>
              {full ? t("waitForSeat") : t("join", { office: invite.officeName })}
            </ActionButton>
          )}
        </div>
      </form>
    </EntryShell>
  );
}

/** The invitation's shape while it looks itself up. */
function InviteSkeleton() {
  return (
    <>
      <DoorHeaderSkeleton />
      <div className="mt-8">
        <DoorSkeleton />
      </div>
    </>
  );
}

/** The door's own shape while it looks itself up: the place. */
export function DoorHeaderSkeleton() {
  return (
    <div aria-hidden className="flex flex-col items-start">
      <span className="squircle size-12 animate-pulse rounded-[15px] bg-foreground/[0.08]" />
      <span className="mt-5 block h-7 w-48 animate-pulse rounded-full bg-foreground/[0.08]" />
      <span className="mt-3 block h-4 w-64 animate-pulse rounded-full bg-foreground/[0.07]" />
    </div>
  );
}

/** And what it will ask. */
export function DoorSkeleton() {
  return (
    <div aria-hidden>
      <span className="block h-3 w-20 animate-pulse rounded-full bg-foreground/[0.07]" />
      <span className="squircle mt-2 block h-11 w-full animate-pulse rounded-[14px] bg-foreground/[0.06]" />
      <span className="mt-5 block h-11 w-full animate-pulse rounded-full bg-foreground/[0.07]" />
    </div>
  );
}
