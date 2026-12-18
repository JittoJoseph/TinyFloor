"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Zap } from "web-shared/components/ui/icons";
import { useRouter } from "@/lib/i18n/navigation";
import { api, type Office, type PlanId } from "web-shared/lib/api";
import { dollars, usePlans } from "web-shared/lib/billing";
import { openCheckout, waitForPlan } from "@/lib/checkout";
import { lobbyPath, officePath, useSitePage } from "@/lib/links";
import { lastOffice } from "@/lib/lastOffice";
import { openOfficeAhead } from "@/lib/officeAhead";
import { warmFloor } from "@/lib/floorWarmup";
import { InviteActions } from "./Invite";
import { TeamOffices, useTeamOffices } from "./TeamOffices";
import { forgetPendingOffice, pendingOffice } from "@/lib/pendingOffice";
import { useErrorMessage } from "@/lib/useErrorMessage";
import { PlanIncludes, paidPlan } from "@/components/billing/PlanCards";
import { ActionButton } from "@/components/ui/Action";
import { EntryHeader, EntryShell, doorButtonClass, inputClass } from "@/components/entry/EntryShell";
import { OfficeTitle } from "@/components/entry/DoorScene";
import { DoorSteps, QuietChoice, StepError } from "@/components/entry/DoorSteps";
import { posthogLog } from "@/lib/posthog-log";
import { cn } from "web-shared/lib/utils";
import { withPostHog } from "web-shared/lib/analytics";

/** Plan names stay in English everywhere, like on the pricing page. */
const NAMES: Record<PlanId, string> = { free: "Free", pro: "Pro" };

type Step = "name" | "invite" | "plan";

/**
 * Making an office (docs/pricing.md): its name, then the link that brings the
 * team in, then the floor. No plan is asked for before anyone else has joined:
 * an office is worth paying for once a team is in it, and the team's first two
 * weeks are on Pro anyway. Someone who chose Pro on the pricing page
 * (/create?plan=pro) gets it right after the name instead. The office is made
 * as soon as it has a name, so leaving at any point still leaves an office.
 */
/**
 * Back out of making an office: to the demo office when that's where it was
 * started (/create?from=demo), else to the office you were last in, or, with
 * none, out to the site (the front door would only bring you back here).
 */
export function useCreateBack(): string {
  const site = useSitePage();
  const [back, setBack] = useState(site);
  useEffect(() => {
    const fromDemo = new URLSearchParams(window.location.search).get("from") === "demo";
    const last = lastOffice();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (fromDemo) setBack(lobbyPath);
    else if (last) setBack(officePath(last));
  }, []);
  return back;
}

export function CreateOfficeFlow() {
  const t = useTranslations("create");
  const tEntry = useTranslations("entry");
  const tOffer = useTranslations("billing.offer");
  const tLobby = useTranslations("lobby.yourOffice");
  const locale = useLocale();
  const router = useRouter();
  const explain = useErrorMessage();
  const catalog = usePlans();
  // Colleagues with an office already: joining it beats making a second one for the same team.
  const team = useTeamOffices();
  const tTeam = useTranslations("team");
  const back = useCreateBack();
  const selling = !!catalog?.billing;

  const [step, setStep] = useState<Step>("name");
  const [wentBack, setWentBack] = useState(false);
  const [name, setName] = useState("");
  const [office, setOffice] = useState<Office | null>(null);
  // Their floor loads while they name it and invite people, and once it's made, its page.
  useEffect(warmFloor, []);
  const officeId = office?.id;
  useEffect(() => {
    if (officeId) router.prefetch(officePath(officeId));
  }, [officeId, router]);
  // Chosen on the pricing page (/create?plan=pro): bought straight after the name. Old links said plus.
  const [asked] = useState(() => {
    if (typeof window === "undefined") return false;
    const asked = new URLSearchParams(window.location.search).get("plan");
    return asked === "pro" || asked === "plus";
  });
  const [busy, setBusy] = useState<"name" | "pay" | "free" | null>(null);
  const [error, setError] = useState("");

  // A name typed in the lobby before signing up waits here, read once the page is in the browser.
  // Named and asked for in the demo office (?from=demo), it isn't asked again: it's made as soon as
  // it's clear the team has no office already, and the door opens on inviting them.
  const [carried, setCarried] = useState(false);
  useEffect(() => {
    const waiting = pendingOffice();
    if (!waiting) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setName(waiting);
    setCarried(new URLSearchParams(window.location.search).get("from") === "demo");
  }, []);

  const typed = name.trim();
  const picked = paidPlan(catalog?.plans ?? []);
  const plan = "pro" as const;
  const free = catalog?.plans.find((one) => one.id === "free");

  const go = (next: Step, backwards = false) => {
    setWentBack(backwards);
    setError("");
    setStep(next);
  };

  const walkIn = (id: string) => {
    forgetPendingOffice();
    openOfficeAhead(id);
    router.replace(officePath(id));
  };

  /** The name: the office is made now, or renamed if they came back to change it. */
  const saveName = async () => {
    if (!typed || busy) return;
    setBusy("name");
    setError("");
    try {
      let made = office;
      if (!made) {
        made = (await api.createOffice(typed)).office;
        // Started from the demo office (its dock, its Your office page): where it came from, on the outcome.
        const fromDemo = new URLSearchParams(window.location.search).get("from") === "demo";
        withPostHog((posthog) => posthog.capture("office_created", { office_id: made!.id, ...(fromDemo ? { from: "demo" } : {}) }));
        posthogLog.info("Office creation completed");
        setOffice(made);
      } else if (made.name !== typed) {
        made = (await api.renameOffice(made.id, typed)).office;
        setOffice(made);
      }
      setBusy(null);
      go(selling && asked ? "plan" : "invite");
    } catch (err) {
      setError(explain(err));
      setBusy(null);
    }
  };

  // Carried from the demo office: made once, without asking its name again.
  const carriedOn = useRef(false);
  useEffect(() => {
    if (!carried || carriedOn.current || team === undefined || team) return;
    carriedOn.current = true;
    void saveName();
  });

  /** Creem's checkout over the door; paid, the plan lands and they walk in. */
  const pay = async () => {
    if (!office || busy) return;
    setBusy("pay");
    setError("");
    try {
      const { checkoutId, url } = await api.checkout(office.id, plan);
      const done = await openCheckout({ url, locale, dark: document.documentElement.classList.contains("dark"), from: "create" });
      if (!done) return setBusy(null);
      await waitForPlan(office.id, checkoutId, (now) => now === plan);
      walkIn(office.id);
    } catch (err) {
      setError(explain(err));
      setBusy(null);
    }
  };

  const stayFree = () => {
    if (!office) return;
    withPostHog((posthog) => posthog.capture("onboarding_stayed_free"));
    setBusy("free");
    walkIn(office.id);
  };

  const submit = () => {
    // Nothing typed yet: the button points at what's missing instead of sitting greyed out.
    if (step === "name" && !typed) document.getElementById("office-name")?.focus();
    else if (step === "name") void saveName();
    else if (step === "invite" && office) walkIn(office.id);
    else if (step === "plan") void pay();
  };

  const stepBack = step === "invite" || step === "plan" ? () => go("name", true) : undefined;

  return (
    <EntryShell
      backHref={back}
      onBack={stepBack}
      scene={
        // The office's name, large, as it's typed.
        <OfficeTitle name={typed} unnamed={t("untitled")} line={step === "invite" ? t("sceneInvite") : undefined} />
      }
      header={
        // Each step's own title, sliding in with what it asks.
        <EntryHeader
          key={step}
          className="entry-step"
          title={step === "invite" ? t("inviteTitle") : step === "plan" ? t("planTitle", { office: typed }) : tLobby("nameLabel")}
          subtitle={step === "invite" ? t("inviteBody", { office: typed }) : step === "name" ? t("nameBody") : undefined}
        />
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <DoorSteps
          step={step}
          back={wentBack}
          action={
            <ActionButton
              type="submit"
              className={doorButtonClass}
              disabled={(step === "plan" && !picked) || busy === "free"}
              busy={busy === "name" || busy === "pay"}
              busyLabel={step === "plan" ? t("openingCheckout") : t("creating")}
              shine={step !== "name"}
            >
              {step === "plan" && picked ? t("choose", { plan: NAMES[picked.id] }) : step === "invite" ? t("walkIn") : tEntry("continue")}
            </ActionButton>
          }
          secondary={
            step === "plan" && free ? (
              <QuietChoice onClick={stayFree}>{t("freeInstead", { count: free.seats })}</QuietChoice>
            ) : null
          }
        >
          {step === "name" && (
            <>
              {team && !office && <TeamOffices team={team} label={tTeam("alreadyHas", { domain: team.domain })} className="mb-4" />}
              <label htmlFor="office-name" className="mb-2 block text-[12.5px] font-medium text-muted-foreground">
                {t("nameLabel")}
              </label>
              <input
                id="office-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t("namePlaceholder")}
                maxLength={48}
                autoFocus
                autoComplete="organization"
                className={cn(inputClass, "font-medium placeholder:font-normal")}
              />
              <p className="mt-2 text-[12.5px] text-muted-foreground">{t("renameLater")}</p>
            </>
          )}

          {step === "invite" && (
            <>
              {/* The same ways to send it as the invite dialog: one place decides how inviting works. */}
              {office && <InviteActions officeId={office.id} officeName={typed} compact />}
              {selling && !!catalog?.trialDays ? (
                <p className="squircle mt-4 flex items-start gap-2.5 rounded-[18px] bg-foreground/[0.04] p-3.5 text-[12.5px] leading-relaxed text-foreground">
                  <Zap className="mt-0.5 size-4 shrink-0 text-brand" />
                  {t("trialNote", { plan: NAMES[catalog.trialPlan ?? "pro"], days: catalog.trialDays })}
                </p>
              ) : (
                <p className="mt-4 text-[12.5px] leading-relaxed text-muted-foreground">{t("inviteLater")}</p>
              )}
            </>
          )}

          {step === "plan" && picked && (
            <>
              {/*
                The price once, big, framed the way it's paid; three lines of
                what changes; the promise that makes yes safe. It fits the
                door, so the step never scrolls.
              */}
              <p className="flex items-baseline gap-2">
                <span className="text-[34px] font-semibold leading-none tracking-[-0.04em] text-foreground">
                  {dollars(picked.price ?? 0)}
                </span>
                <span className="text-[13px] text-muted-foreground">{tOffer("perMonth")}</span>
              </p>
              {/* The price is the team's; how far it goes, and what more people add, is the small print. */}
              <p className="mt-1.5 text-[12.5px] text-muted-foreground">
                {catalog?.sizes && catalog.sizes.length > 1
                  ? tOffer("sizes", { seats: picked.seats, price: dollars(catalog.sizes[1].price - catalog.sizes[0].price) })
                  : tOffer("daily", { price: dollars(Math.ceil((picked.price ?? 0) / 30 / 100) * 100) })}
              </p>
              <PlanIncludes plans={catalog?.plans ?? []} className="mt-4 border-t border-border pt-4" />
              <p className="mt-auto pt-3 text-[12px] text-faint">{tOffer("assurance")}</p>
            </>
          )}

          {error && <StepError>{error}</StepError>}
        </DoorSteps>
      </form>
    </EntryShell>
  );
}
