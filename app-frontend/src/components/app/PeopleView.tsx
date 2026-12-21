"use client";

import { PlansSoon } from "@/components/ui/PlansSoon";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowRight, Check, MoreHorizontal, Search, Shield, ShieldOff, UserMinus, UserPlus } from "web-shared/components/ui/icons";
import { dmChannelId } from "shared-protocol/chat";
import { useRouter } from "@/lib/i18n/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { api, ApiError } from "web-shared/lib/api";
import { leftPath, lobbyPath, officeChatPath, openSettings, shareUrl } from "@/lib/links";
import { MoreSeats, useInvite } from "./Invite";
import { shareLink } from "@/lib/share";
import { useFloor, useFloorStatus, useMyNote } from "@/lib/floor";
import { Button } from "@/components/motion/button/base";
import { IconButton } from "@/components/ui/IconButton";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/Menu";
import { Dialog } from "@/components/ui/Dialog";
import { cn } from "web-shared/lib/utils";
import { track } from "web-shared/lib/analytics";
import { Chip, Empty } from "@/components/ui/Empty";
import { useOffice } from "./OfficeShell";
import { usePlace, useWalkTo } from "./place";
import { MemberRow, PRESENCE_ORDER } from "./MemberRow";
import { Agents } from "./Agents";
import { Link } from "@/lib/i18n/navigation";
import { useOpenPlans } from "@/components/billing/openPlans";
import { dollars, usePlans } from "web-shared/lib/billing";
import { PLAN_NAMES, paidPlan } from "@/components/billing/PlanCards";
import { AvatarOf } from "@/components/character/Avatar";
import { askToNotify, useNotifyPermission } from "@/lib/notify";

/** Past this many people, the list gets a search box. */
const SEARCH_FROM = 8;

/** People: an office's members and who can come in, or who is in the lobby now. */
export function PeopleView() {
  const place = usePlace();
  return place.kind === "office" ? <OfficePeople /> : <LobbyPeople />;
}

/**
 * Who is in the office, as one list (docs/pricing.md): you first, then whoever is on the
 * floor, then everyone else; searchable once it's long. Above it, the one link
 * that brings more people in, and how many seats are left.
 */
function OfficePeople() {
  const t = useTranslations("office.people");
  const tSettings = useTranslations("office.settings");
  const tc = useTranslations("common");
  const router = useRouter();
  const { user } = useAuth();
  const walkTo = useWalkTo();
  const { office, overview: data, readAt, refresh } = useOffice();
  // Taking someone out of the office (or yourself) asks first: keeping them is the easy answer.
  const [removing, setRemoving] = useState<{ id: string; name: string; isMe: boolean } | null>(null);
  const floor = useFloorStatus();
  // On the floor, the note as it is this second; otherwise as the office last read it.
  const floorPeople = useFloor();
  const liveNotes = new Map(floorPeople.map((one) => [one.id, one.note ?? null]));
  const myNote = useMyNote();
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [onlyHere, setOnlyHere] = useState(false);
  const invite = useInvite();
  const sizes = usePlans()?.sizes ?? [];

  // The shell read the office when it opened; coming back to People later reads it again.
  useEffect(() => {
    if (Date.now() - readAt > 30_000) void refresh().catch(() => {});
    // Only on arrival: after that, whatever changes here refreshes it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async (action: () => Promise<void>) => {
    setError(null);
    try {
      await action();
      await refresh();
    } catch (problem) {
      setError(problem instanceof ApiError ? problem.message : t("wrong"));
    }
  };

  const admin = office.role === "admin";
  const members = data.members;
  const used = data.members.length;
  const full = used >= office.seats;

  const here = members.filter((one) => floor.has(one.id)).length;
  const rank = (id: string) => (floor.has(id) ? (PRESENCE_ORDER[floor.get(id)!] ?? 0) : 9);
  const needle = query.trim().toLowerCase();
  const listed = members
    .filter((one) => !onlyHere || floor.has(one.id))
    .filter((one) => !needle || one.displayName.toLowerCase().includes(needle) || !!one.email?.toLowerCase().includes(needle))
    .sort(
      (a, b) =>
        Number(b.id === user?.id) - Number(a.id === user?.id) || rank(a.id) - rank(b.id) || a.displayName.localeCompare(b.displayName),
    );

  const waiting = admin ? (data.waiting ?? []) : [];
  // A paying office with a bigger size: seats are added right beside who's waiting for them.
  const paid = admin && office.plan !== "free" && !office.trialEndsAt;
  // On the trial too, so a new office sees the room it has for the whole team.
  const seatsShown = office.plan === "free" || !!office.trialEndsAt || used >= office.seats - 2 || waiting.length > 0;

  return (
    <div className="absolute inset-0 z-[60] overflow-y-auto bg-card">
      <div className="mx-auto w-full max-w-5xl px-4 pb-16 pt-6 sm:px-8 sm:pt-10">
        <header className="flex items-center justify-between gap-4">
          <h1 className="text-[24px] font-semibold tracking-tight text-foreground">{t("title")}</h1>
          {invite && (
            <Button size="md" onClick={() => invite("people")} className="h-10 gap-2 px-4 text-[13px]">
              <UserPlus className="size-4" />
              {t("invite")}
            </Button>
          )}
        </header>

        {/* Seats are counted where they matter: Free's 3, or a paid office close to full (docs/costs.md). */}
        {seatsShown && (
          <div className="mt-6 max-w-[24rem]">
            <Seats
              used={used}
              seats={office.seats}
              full={full}
              upgrade={admin && office.plan === "free"}
              grow={paid && !waiting.length && office.seats < (sizes[sizes.length - 1]?.seats ?? 0)}
            />
          </div>
        )}

        {error && <p className="mt-4 text-[13px] text-destructive">{error}</p>}

        {/* Colleagues who found the office by their work email and asked: the admins' to answer. */}
        {admin && !!data.requests?.length && (
          <section className="mt-10">
            <h2 className="mb-3 flex items-baseline gap-2 text-[15px] font-semibold text-foreground">
              {t("asking")}
              <span className="text-[13px] font-normal tabular-nums text-muted-foreground">{data.requests.length}</span>
            </h2>
            <ul className="divide-y divide-border squircle overflow-hidden rounded-[22px] border border-border bg-background">
              {data.requests.map((one) => (
                <li key={one.id} className="flex items-center gap-3 px-4 py-3">
                  <AvatarOf id={one.id} size={36} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-medium text-foreground">{one.displayName}</p>
                    <p data-ph-mask className="truncate text-[12.5px] text-muted-foreground">
                      {one.email}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      track("join_request_answered", { let_in: false });
                      void run(() => api.answerJoinRequest(office.id, one.id, false).then());
                    }}
                    className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-full px-3.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    {t("decline")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      track("join_request_answered", { let_in: true });
                      void run(() => api.answerJoinRequest(office.id, one.id, true).then());
                    }}
                    className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-full bg-foreground px-4 text-[13px] font-medium text-background transition-colors hover:bg-foreground/90"
                  >
                    {t("letIn")}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Came while it was full: they come in by themselves, oldest first, once there are seats. */}
        {waiting.length > 0 && (
          <section className="mt-10">
            <h2 className="flex items-baseline gap-2 text-[15px] font-semibold text-foreground">
              {t("waiting")}
              <span className="text-[13px] font-normal tabular-nums text-muted-foreground">{waiting.length}</span>
            </h2>
            <p className="mb-3 mt-1 text-[13px] text-muted-foreground">{t("waitingNote")}</p>
            <ul className="divide-y divide-border squircle overflow-hidden rounded-[22px] border border-border bg-background">
              {waiting.map((one) => (
                <li key={one.id} className="flex items-center gap-3 px-4 py-3">
                  <AvatarOf id={one.id} size={36} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-medium text-foreground">{one.displayName}</p>
                    <p data-ph-mask className="truncate text-[12.5px] text-muted-foreground">
                      {one.email}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      track("seat_wait_removed");
                      void run(() => api.removeWaiting(office.id, one.id).then());
                    }}
                    className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-full px-3.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    {t("removeWaiting")}
                  </button>
                </li>
              ))}
            </ul>
            {paid && <MoreSeats officeId={office.id} seats={office.seats} onAdded={() => refresh()} fallback={null} />}
            <NotifyWaiting />
          </section>
        )}

        <div className="mb-3 mt-10 flex flex-wrap items-center gap-x-4 gap-y-3">
          <h2 className="flex items-baseline gap-2 text-[15px] font-semibold text-foreground">
            {t("members")}
            <span className="text-[13px] font-normal tabular-nums text-muted-foreground">{members.length}</span>
          </h2>
          <div className="ms-auto flex flex-wrap items-center gap-2">
            <div role="group" className="flex h-9 items-center rounded-full bg-muted p-1 text-[12.5px] font-medium">
              {[
                { on: false, label: t("everyone"), count: members.length },
                { on: true, label: t("onFloor"), count: here },
              ].map((option) => (
                <button
                  key={option.label}
                  type="button"
                  aria-pressed={onlyHere === option.on}
                  onClick={() => setOnlyHere(option.on)}
                  className={cn(
                    "flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 transition-colors",
                    onlyHere === option.on ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {option.label}
                  <span className="tabular-nums text-muted-foreground">{option.count}</span>
                </button>
              ))}
            </div>
            {members.length >= SEARCH_FROM && (
              <label className="flex h-9 w-56 max-w-full items-center gap-2 rounded-full border border-border bg-background px-3 focus-within:border-border-strong">
                <Search className="size-4 shrink-0 text-muted-foreground" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t("search")}
                  aria-label={t("search")}
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-faint"
                />
              </label>
            )}
          </div>
        </div>

        <ul className="divide-y divide-border squircle overflow-hidden rounded-[22px] border border-border bg-background">
          {listed.map((member) => {
            const isMe = member.id === user?.id;
            const owner = member.id === office.owner;
            return (
              <MemberRow
                key={member.id}
                id={member.id}
                name={member.displayName}
                detail={member.email ?? t("noEmail")}
                presence={floor.get(member.id) ?? null}
                note={isMe ? (myNote ?? liveNotes.get(member.id) ?? null) : liveNotes.has(member.id) ? liveNotes.get(member.id) : (member.status ?? null)}
                role={owner ? t("owner") : t(member.role)}
                joinedAt={member.joinedAt}
                isMe={isMe}
                onProfile={() => openSettings("profile", "people")}
                onMessage={() => user && router.push(officeChatPath(office.id, dmChannelId(user.id, member.id)))}
                onWalk={() => walkTo(member.id)}
                menu={
                  admin && !owner ? (
                    <Menu align="end" width={208} trigger={<IconButton label={t("more")} size="sm" icon={<MoreHorizontal />} bare />}>
                      <MenuItem
                        icon={member.role === "admin" ? <ShieldOff /> : <Shield />}
                        onSelect={() => {
                          track("member_role_changed", { to: member.role === "admin" ? "member" : "admin" });
                          return run(() => api.setRole(office.id, member.id, member.role === "admin" ? "member" : "admin").then());
                        }}
                      >
                        {member.role === "admin" ? t("makeMember") : t("makeAdmin")}
                      </MenuItem>
                      <MenuSeparator />
                      <MenuItem danger icon={<UserMinus />} onSelect={() => setRemoving({ id: member.id, name: member.displayName, isMe })}>
                        {isMe ? t("leave") : t("remove")}
                      </MenuItem>
                    </Menu>
                  ) : undefined
                }
              />
            );
          })}
          {listed.length === 0 && <li className="px-4 py-10 text-center text-[13px] text-muted-foreground">{t("noMatch")}</li>}
        </ul>

        <Agents />

        {removing && (
          <Dialog
            open
            onClose={() => setRemoving(null)}
            title={removing.isMe ? tSettings("leaveTitle", { office: office.name }) : t("removeTitle", { name: removing.name })}
            description={removing.isMe ? tSettings("leaveSure") : t("removeSure", { name: removing.name })}
            closeLabel={tc("close")}
            footer={
              <>
                <button
                  type="button"
                  onClick={() => {
                    const { id, isMe } = removing;
                    setRemoving(null);
                    track(isMe ? "office_left" : "member_removed");
                    // Leaving yourself goes straight out: there is no office left to read again.
                    if (isMe) void api.removeMember(office.id, id).then(() => router.replace(leftPath(office.id)), () => setError(t("wrong")));
                    else void run(() => api.removeMember(office.id, id).then());
                  }}
                  className="me-auto inline-flex h-10 cursor-pointer items-center rounded-full px-3 text-[13px] font-medium text-muted-foreground transition-colors hover:text-destructive"
                >
                  {removing.isMe ? tSettings("leaveIt") : t("remove")}
                </button>
                <Button size="sm" className="h-10 px-5" onClick={() => setRemoving(null)}>
                  {removing.isMe ? tSettings("stay") : tc("cancel")}
                </Button>
              </>
            }
          />
        )}
      </div>
    </div>
  );
}

/**
 * Seats as a meter: how many are taken and how many are left. An admin of a
 * free office sees Pro under it where plans are sold: one quiet row while
 * there's room, the way to more once it's full.
 */
/**
 * Someone waiting is only heard about while the office is open, unless this
 * browser may show notifications: then they come as a push too. Offered here,
 * where it matters, once; never asked for unprompted.
 */
function NotifyWaiting() {
  const t = useTranslations("office.people");
  const permission = useNotifyPermission();
  if (permission !== "default") return null;
  return (
    <div className="mt-3 flex items-center gap-3 text-[13px] text-muted-foreground">
      <span className="min-w-0 flex-1">{t("notifyWaiting")}</span>
      <button
        type="button"
        onClick={() => {
          track("seat_wait_notify_asked");
          void askToNotify();
        }}
        className="inline-flex h-8 shrink-0 cursor-pointer items-center rounded-full border border-border px-3.5 text-[12.5px] font-medium text-foreground transition-colors hover:bg-muted"
      >
        {t("notifyOn")}
      </button>
    </div>
  );
}

function Seats({
  used,
  seats,
  full,
  upgrade,
  grow,
}: {
  used: number;
  seats: number;
  full: boolean;
  /** An admin of a free office: Pro is the way to more room. */
  upgrade: boolean;
  /** An admin of a paying office with a bigger size to move to, on the plan page. */
  grow?: boolean;
}) {
  const t = useTranslations("office.people");
  const tb = useTranslations("billing");
  const open = useOpenPlans();
  const pro = paidPlan(usePlans()?.plans ?? []);
  // A free office out of room, seen by whoever could add more: the limit that matters most for Pro.
  const limited = full && upgrade;
  useEffect(() => {
    if (limited) track("plan_limit_seen", { limit: "seats" });
  }, [limited]);
  return (
    <section className="squircle overflow-hidden rounded-[22px] border border-border bg-background p-4">
      <div className="flex items-baseline justify-between gap-2">
        {/* Past its seats (a trial that ended, a plan that did): how many are in it, and what the plan holds. */}
        <p className="text-[14px] font-semibold tabular-nums text-foreground">{used > seats ? t("seatsOver", { used, seats }) : t("seats", { used, seats })}</p>
        <p className="text-[12px] text-muted-foreground">{full ? t("seatsFull") : t("seatsOpen", { count: Math.max(0, seats - used) })}</p>
      </div>
      {/* One segment a seat while they are countable; a bar once they are not. */}
      {seats <= 25 ? (
        <div className="mt-3 flex gap-[3px]" aria-hidden>
          {Array.from({ length: seats }, (_, index) => (
            <span key={index} className={cn("h-1.5 flex-1 rounded-full", index < used ? "bg-foreground" : "bg-muted")} />
          ))}
        </div>
      ) : (
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div className="h-full rounded-full bg-foreground" style={{ width: `${Math.min(100, (used / seats) * 100)}%` }} />
        </div>
      )}
      {full && (upgrade || grow) && open && (
        // The plans, right here: the one with room for everyone already marked.
        <button
          type="button"
          onClick={() => open(used > seats ? "over" : "full")}
          className="mt-3 flex h-9 w-full cursor-pointer items-center justify-center rounded-full bg-foreground text-[13px] font-medium text-background transition-colors hover:bg-foreground/85"
        >
          {tb("moreSeats")}
        </button>
      )}
      {!full && upgrade && open && pro?.price && (
        <button
          type="button"
          onClick={() => open("plans")}
          className="group -mx-4 -mb-4 mt-4 flex w-[calc(100%+2rem)] cursor-pointer items-center gap-2.5 border-t border-border px-4 py-3 text-start transition-colors hover:bg-muted/60"
        >
          <span className="rounded-full bg-brand/15 px-2 py-0.5 text-[11.5px] font-semibold text-brand">{PLAN_NAMES[pro.id]}</span>
          <span className="min-w-0 flex-1 text-[12.5px] text-muted-foreground">{t("proRoom", { price: dollars(pro.price) })}</span>
          <ArrowRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 rtl:rotate-180" />
        </button>
      )}
      <PlansSoon className="mt-3" />
    </section>
  );
}

/**
 * The lobby's people: whoever is on this floor right now, as the same rows an
 * office has. Writing to someone needs an office; walking over does not.
 */
function LobbyPeople() {
  const t = useTranslations("office.people");
  const tl = useTranslations("lobby");
  const ts = useTranslations("shell");
  const tr = useTranslations("room");
  const router = useRouter();
  const { user } = useAuth();
  const place = usePlace();
  const walkTo = useWalkTo();
  const everyone = useFloor();
  const [copied, setCopied] = useState(false);
  const here = [...everyone.filter((one) => one.id === user?.id), ...everyone.filter((one) => one.id !== user?.id)];

  const shareLobby = async () => {
    const result = await shareLink(shareUrl(lobbyPath), tl("title"), tr("inviteText", { room: tl("title") }));
    if (result !== "copied") return;
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="absolute inset-0 z-[60] overflow-y-auto bg-card">
      <div className="mx-auto w-full max-w-5xl px-4 pb-16 pt-6 sm:px-8 sm:pt-10">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[24px] font-semibold tracking-tight text-foreground">{ts("hereNow")}</h1>
            <p className="mt-1 text-[14px] text-muted-foreground">{tl("peopleSubtitle")}</p>
          </div>
          <Button size="md" className="h-10 gap-2 px-4 text-[13px]" onClick={shareLobby}>
            {copied ? <Check className="size-4" /> : <UserPlus className="size-4" />}
            {copied ? tr("linkCopied") : tr("invite")}
          </Button>
        </header>

        {/* What the lobby is for: showing what your own office would be. */}
        {place.paths.yourOffice && (
          <Link
            href={place.paths.yourOffice}
            className="squircle group mt-6 flex items-center gap-4 rounded-[22px] border border-border bg-background p-4 transition-colors hover:border-border-strong [--face-ring:var(--ui-background)]"
          >
            <span className="flex">
              {here.slice(0, 3).map((one, index) => (
                <span
                  key={one.id}
                  style={{ marginInlineStart: index ? -12 : 0 }}
                  className="flex shrink-0 rounded-full ring-2 ring-background"
                >
                  <AvatarOf id={one.id} size={36} />
                </span>
              ))}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14.5px] font-semibold text-foreground">{t("ownOfficeTitle")}</span>
              <span className="block text-[13px] text-muted-foreground">{t("ownOfficeBody")}</span>
            </span>
            <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 rtl:rotate-180" />
          </Link>
        )}

        {here.length <= 1 ? (
          <Empty
            className="mt-6"
            art={
              <span className="flex items-center [--face-ring:var(--ui-card)]">
                {user && <AvatarOf id={user.id} size={44} presence="available" />}
                {[0, 1].map((one) => (
                  <span
                    key={one}
                    className="-ms-2.5 flex size-11 items-center justify-center rounded-full border-2 border-dashed border-border-strong bg-card text-faint"
                  >
                    <UserPlus className="size-4" />
                  </span>
                ))}
              </span>
            }
            title={tr("aloneTitle")}
            body={tr("aloneBody")}
            actions={
              <Chip solid icon={copied ? <Check /> : <UserPlus />} onClick={shareLobby}>
                {copied ? tr("linkCopied") : tr("inviteSomeone")}
              </Chip>
            }
          />
        ) : (
          <ul className="mt-6 divide-y divide-border squircle overflow-hidden rounded-[22px] border border-border bg-background">
            {here.map((one) => (
              <MemberRow
                key={one.id}
                id={one.id}
                name={one.name}
                presence={one.status}
                isMe={one.id === user?.id}
                onProfile={user?.guest ? undefined : () => router.push(`${place.paths.settings}#profile`)}
                onMessage={user && one.id !== user.id ? () => router.push(place.paths.chat(dmChannelId(user.id, one.id))) : undefined}
                onWalk={() => walkTo(one.id)}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
