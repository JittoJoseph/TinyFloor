"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { ArrowUpRight, Check, Copy, Loader2, Mail, MessageSquare, Share } from "web-shared/components/ui/icons";
import { Modal } from "@/components/ui/Modal";
import { useOpenPlans } from "@/components/billing/openPlans";
import { usePlanChange } from "@/components/billing/usePlanChange";
import { api, type SizeQuote } from "web-shared/lib/api";
import { dollars, usePlans } from "web-shared/lib/billing";
import { track, withPostHog } from "web-shared/lib/analytics";
import { did } from "@/lib/settle";
import { resetInviteLink, useInviteLink } from "@/lib/inviteLink";
import { shareUrl } from "@/lib/links";
import { copyText } from "@/lib/share";
import { cn } from "web-shared/lib/utils";
import { useOfficeMaybe } from "./OfficeShell";

/**
 * Bringing people in (docs/product.md). One dialog, opened from wherever someone
 * invites: the floor, People, the office menu. The link first, with one
 * button to copy it; then the other ways people actually send it, as plain
 * rows: a message to paste into the team's chat, an email from their own
 * address, the phone's share sheet. An office with no room says so above
 * them, since whoever joins now waits for a seat (waiting.ts), with the way
 * to more: for a paying office's admin, 5 more seats right here, on the card
 * on file, once they've seen what it costs.
 */
/** Where the invite dialog was opened from, for invite_opened. */
export type InviteFrom = "office_menu" | "people" | "meetings" | "dock";

const Context = createContext<((from: InviteFrom) => void) | null>(null);

/** Opens the invite dialog; null outside an office, and for members where only admins invite. */
export function useInvite(): ((from: InviteFrom) => void) | null {
  return useContext(Context);
}

export function InviteProvider({ children }: { children: ReactNode }) {
  const context = useOfficeMaybe();
  const [open, setOpen] = useState(false);
  // Opened, against invite_sent: whether the dialog brings the team or loses them.
  const show = useCallback((from: InviteFrom) => {
    setOpen(true);
    track("invite_opened", { from });
    did("invite");
  }, []);
  // Every way to invite (the office menu, People, the chip on an empty floor) goes through here.
  const allowed = !!context && (context.office.invitePolicy !== "admins" || context.office.role === "admin");
  return (
    <Context.Provider value={allowed ? show : null}>
      {children}
      {allowed && <InviteDialog open={open} onClose={() => setOpen(false)} />}
    </Context.Provider>
  );
}

function InviteDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations("invite");
  const tc = useTranslations("common");
  const context = useOfficeMaybe();
  const plans = useOpenPlans();
  if (!context) return null;
  const { office, overview } = context;
  const admin = office.role === "admin";
  const used = overview.members.length;
  const full = used >= office.seats;
  const waiting = overview.waiting?.length ?? 0;
  // A paid plan (not a trial, not Free) has a next size to grow to.
  const paid = admin && office.plan !== "free" && !office.trialEndsAt;

  return (
    <Modal open={open} onClose={onClose} label={t("title", { office: office.name })} closeLabel={tc("close")} className="sm:max-w-[27rem]">
      <div className="px-5 pb-5 pt-6 sm:px-6">
        <h2 className="pe-10 text-[18px] font-semibold leading-snug tracking-tight text-foreground">{t("title", { office: office.name })}</h2>
        {!full && <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{t("body")}</p>}

        {full && (
          // No room: whoever joins waits for a seat, so the way to more comes first.
          <div className="mt-5 rounded-xl bg-muted/70 p-4">
            <p className="flex items-baseline justify-between gap-3 text-[13.5px] font-semibold tabular-nums text-foreground">
              {t("seats", { used, seats: office.seats })}
              {admin && waiting > 0 && <span className="text-[12.5px] font-normal text-muted-foreground">{t("waitingCount", { count: waiting })}</span>}
            </p>
            <p className="mt-0.5 text-[13px] leading-relaxed text-foreground">{t("fullWait")}</p>
            {!admin ? null : paid && open ? (
              <MoreSeats officeId={office.id} seats={office.seats} onAdded={() => context.refresh()} fallback={plans} />
            ) : plans ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  plans(office.plan === "free" && used > office.seats ? "over" : "full");
                }}
                className="mt-3 h-9 cursor-pointer rounded-full bg-foreground px-4 text-[13px] font-medium text-background transition-colors hover:bg-foreground/85"
              >
                {office.plan === "free" ? t("keepPro") : t("moreSeats")}
              </button>
            ) : null}
          </div>
        )}

        <InviteActions officeId={office.id} officeName={office.name} className="mt-5" />
        <LinkFooter officeId={office.id} admin={admin} />
      </div>
    </Modal>
  );
}

/**
 * The next size up for a paying office, offered where its admin finds the
 * office full: the price a month on the button, then what's charged today,
 * asked once before the card on file pays it. Where there's no size to grow
 * to (the biggest, or a plan given by hand), the plan page instead.
 */
export function MoreSeats({
  officeId,
  seats,
  onAdded,
  fallback,
}: {
  officeId: string;
  seats: number;
  onAdded: () => Promise<void> | void;
  fallback: ((reason: string) => void) | null;
}) {
  const t = useTranslations("invite");
  const tp = useTranslations("billing.page");
  const format = useFormatter();
  const sizes = usePlans()?.sizes ?? [];
  const next = sizes.find((size) => size.seats > seats) ?? null;
  const now = sizes.find((size) => size.seats === seats) ?? null;
  const nextSeats = next?.seats;
  const [quote, setQuote] = useState<SizeQuote | null | undefined>(undefined);
  const [asking, setAsking] = useState(false);
  const change = usePlanChange(officeId, onAdded, "invite");

  useEffect(() => {
    if (!nextSeats) return;
    let cancelled = false;
    api.sizeQuote(officeId, nextSeats).then(
      (found) => !cancelled && setQuote(found),
      () => !cancelled && setQuote(null),
    );
    return () => {
      cancelled = true;
    };
  }, [officeId, nextSeats]);

  if (!next || !now || quote === null) {
    return fallback ? (
      <button
        type="button"
        onClick={() => fallback("full")}
        className="mt-3 h-9 cursor-pointer rounded-full bg-foreground px-4 text-[13px] font-medium text-background transition-colors hover:bg-foreground/85"
      >
        {t("moreSeats")}
      </button>
    ) : null;
  }
  const step = next.seats - seats;
  const button = "inline-flex h-9 cursor-pointer items-center gap-2 rounded-full px-4 text-[13px] font-medium transition-colors disabled:opacity-50";
  if (!asking || !quote) {
    return (
      <button
        type="button"
        disabled={!quote}
        onClick={() => setAsking(true)}
        className={cn(button, "mt-3 bg-foreground text-background hover:bg-foreground/85")}
      >
        {t("addSeats", { count: step, price: dollars(next.price - now.price) })}
      </button>
    );
  }
  return (
    <div className="mt-3 border-t border-border pt-3">
      <p className="text-[13px] leading-relaxed text-foreground">
        {tp("growBody", { seats: next.seats, price: dollars(quote.price) })}{" "}
        {quote.today > 0
          ? tp("growToday", { amount: format.number(quote.today / 100, { style: "currency", currency: quote.currency }) })
          : tp("growPaid")}
      </p>
      {change.error && <p className="mt-2 text-[12.5px] text-destructive">{change.error}</p>}
      <div className="mt-3 flex items-center gap-1">
        <button
          type="button"
          disabled={!!change.busy}
          onClick={() => change.resize(next.seats)}
          className={cn(button, "bg-foreground text-background hover:bg-foreground/85")}
        >
          {change.busy && <Loader2 className="size-4 animate-spin" />}
          {tp("addSeats")}
        </button>
        <button
          type="button"
          disabled={!!change.busy}
          onClick={() => setAsking(false)}
          className={cn(button, "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground")}
        >
          {tp("notNow")}
        </button>
      </div>
    </div>
  );
}

type Sent = "link" | "message" | null;

/**
 * The link and the ways to send it. Also the invite step when an office is
 * made, so the two never drift apart.
 */
export function InviteActions({
  officeId,
  officeName,
  compact = false,
  className,
}: {
  officeId: string;
  officeName: string;
  /** The other ways to send it in one row of short buttons, where there's no room for a line on each (making an office). */
  compact?: boolean;
  className?: string;
}) {
  const t = useTranslations("invite");
  const path = useInviteLink(officeId);
  const url = path ? shareUrl(path) : null;
  const [sent, setSent] = useState<Sent>(null);
  const message = url ? t("message", { office: officeName, url }) : "";
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const tell = (channel: string) => withPostHog((posthog) => posthog.capture("invite_sent", { channel }));
  const copy = async (what: Exclude<Sent, null>) => {
    if (!url || !(await copyText(what === "link" ? url : message))) return;
    tell(what);
    setSent(what);
    setTimeout(() => setSent((now) => (now === what ? null : now)), 2000);
  };
  const share = async () => {
    if (!url) return;
    try {
      await navigator.share({ title: t("emailSubject", { office: officeName }), text: message.replace(url, "").trim(), url });
      tell("share");
    } catch {
      // Closing the sheet isn't a failure.
    }
  };
  const email = url
    ? `mailto:?${new URLSearchParams({ subject: t("emailSubject", { office: officeName }), body: message }).toString().replace(/\+/g, "%20")}`
    : undefined;

  return (
    <div className={className}>
      {/* Short, the field says what it is: it's the link. */}
      {compact ? <span className="sr-only">{t("linkLabel")}</span> : <p className="text-[12px] font-medium text-muted-foreground">{t("linkLabel")}</p>}
      <div className={cn("flex gap-2", !compact && "mt-1.5")}>
        <span
          data-ph-mask
          dir="ltr"
          className="flex h-10 min-w-0 flex-1 items-center rounded-xl border border-border bg-background px-3 text-[13px] text-foreground"
        >
          {url ? (
            <span className="truncate">{url.replace(/^https?:\/\//, "")}</span>
          ) : (
            <span className="inline-block h-3 w-40 animate-pulse rounded-full bg-muted" />
          )}
        </span>
        <button
          type="button"
          disabled={!url}
          onClick={() => copy("link")}
          className="flex h-10 w-[7.5rem] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-foreground text-[13px] font-medium text-background transition-colors hover:bg-foreground/85 disabled:opacity-50"
        >
          {sent === "link" && <Check className="size-4" />}
          {sent === "link" ? t("copied") : t("copyLink")}
        </button>
      </div>

      {compact ? (
        <div className={cn("mt-2 grid gap-2", canShare ? "grid-cols-3" : "grid-cols-2")}>
          <ShortWay icon={sent === "message" ? <Check className="text-ok" /> : <MessageSquare />} title={t("copyMessage")} onClick={() => copy("message")} disabled={!url}>
            {sent === "message" ? t("copied") : t("ways.message")}
          </ShortWay>
          <ShortWay icon={<Mail />} title={t("email")} href={email} onClick={() => tell("email")} disabled={!url}>
            {t("ways.email")}
          </ShortWay>
          {canShare && (
            <ShortWay icon={<Share />} title={t("share")} onClick={share} disabled={!url}>
              {t("share")}
            </ShortWay>
          )}
        </div>
      ) : (
        <div className="mt-4 divide-y divide-border overflow-hidden rounded-xl border border-border">
          <Way
            icon={<MessageSquare />}
            title={t("copyMessage")}
            note={t("messageNote")}
            onClick={() => copy("message")}
            disabled={!url}
            end={sent === "message" ? <Check className="size-4 shrink-0 text-ok" /> : <Copy className="size-4 shrink-0 text-faint transition-colors group-hover:text-foreground" />}
          />
          <Way icon={<Mail />} title={t("email")} note={t("emailNote")} href={email} onClick={() => tell("email")} disabled={!url} />
          {canShare && <Way icon={<Share />} title={t("share")} note={t("shareNote")} onClick={share} disabled={!url} />}
        </div>
      )}
    </div>
  );
}

/** A way to send it, short: its icon and a word, the full name for whoever reads it out or points at it. */
function ShortWay({ icon, title, href, onClick, disabled, children }: { icon: ReactNode; title: string; href?: string; onClick?: () => void; disabled?: boolean; children: ReactNode }) {
  const style = cn(
    "flex h-10 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-border px-2 text-[12.5px] font-medium text-foreground transition-colors hover:bg-muted/60 [&_svg]:size-4 [&_svg]:shrink-0",
    disabled && "pointer-events-none opacity-50",
  );
  const body = (
    <>
      {icon}
      <span className="truncate">{children}</span>
    </>
  );
  return href ? (
    <a href={href} onClick={onClick} title={title} aria-label={title} className={style}>
      {body}
    </a>
  ) : (
    <button type="button" onClick={onClick} disabled={disabled} title={title} aria-label={title} className={style}>
      {body}
    </button>
  );
}

/** One way to send it: what it is, and a line on what it does. */
function Way({
  icon,
  title,
  note,
  href,
  onClick,
  disabled,
  end,
}: {
  icon: ReactNode;
  title: string;
  note: string;
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
  end?: ReactNode;
}) {
  const body = (
    <>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground [&_svg]:size-4">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium text-foreground">{title}</span>
        <span className="block truncate text-[12px] text-muted-foreground">{note}</span>
      </span>
      {end ?? <ArrowUpRight className="size-4 shrink-0 text-faint transition-colors group-hover:text-foreground" />}
    </>
  );
  const style = cn(
    "group flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-start transition-colors hover:bg-muted/60",
    disabled && "pointer-events-none opacity-50",
  );
  return href ? (
    <a href={href} onClick={onClick} className={style}>
      {body}
    </a>
  ) : (
    <button type="button" onClick={onClick} disabled={disabled} className={style}>
      {body}
    </button>
  );
}

/** What the link is, and for an admin the way to stop it working: asked first, in place. */
function LinkFooter({ officeId, admin }: { officeId: string; admin: boolean }) {
  const t = useTranslations("invite");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const reset = async () => {
    setBusy(true);
    try {
      await resetInviteLink(officeId);
      setAsking(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 flex min-h-8 items-center justify-between gap-3 text-[12px] text-muted-foreground">
      <span className="min-w-0">{asking ? t("resetAsk") : t("linkNote")}</span>
      {admin &&
        (asking ? (
          <span className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setAsking(false)}
              className="h-8 cursor-pointer rounded-full px-3 font-medium text-foreground transition-colors hover:bg-muted"
            >
              {t("keep")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={reset}
              className="h-8 cursor-pointer rounded-full bg-destructive/10 px-3 font-medium text-destructive transition-colors hover:bg-destructive/15 disabled:opacity-50"
            >
              {t("resetConfirm")}
            </button>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setAsking(true)}
            className="h-8 shrink-0 cursor-pointer rounded-full px-2.5 font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {t("reset")}
          </button>
        ))}
    </div>
  );
}
