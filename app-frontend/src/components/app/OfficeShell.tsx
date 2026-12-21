"use client";

import { RailIcons } from "@/components/app/railIcons";
import { calendarAvailable, syncCalendar } from "@/lib/calendar";
import { RAIL_APPS, useRailApps } from "@/lib/railApps";
import { AddAppsButton, AppsDialogHost } from "./AppsDialog";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { api, ApiError, type Office, type OfficeOverview, type SeatWait } from "web-shared/lib/api";
import { homePath, leftPath, officeChatPath, officeMeetingsPath, officeCalendarPath, officePath, officePeoplePath, officeSettingsPath } from "@/lib/links";
import { chat } from "@/lib/ChatSocket";
import { useChatUnread } from "@/lib/useChat";
import { useHelp } from "@/lib/help";
import { clearMeetings, usePeopleInMeetings } from "@/lib/meetings";
import { clearFloor } from "@/lib/floor";
import { InviteProvider } from "./Invite";
import { Introduce } from "@/components/entry/Introduce";
import { RoomView } from "@/components/room/RoomView";
import { AppShell } from "./AppShell";
import { WhatsNewOnArrival } from "./WhatsNew";
import { PlanBar } from "./PlanBar";
import { YouMenu } from "./YouMenu";
import { OfficeSwitcher } from "./OfficeSwitcher";
import { PlaceProvider, type Place } from "./place";
import { Entering } from "./Entering";
import { OpenInApp } from "./OpenInApp";
import { FloorNudges } from "./FloorNudges";
import { FloorTyping } from "@/components/room/FloorTyping";
import { DesktopAlerts } from "./DesktopAlerts";
import { WelcomeNote } from "./WelcomeNote";
import { WaitingRoom } from "./WaitingRoom";
import { onSeatWait } from "@/lib/seatWait";
import { dmMembers } from "shared-protocol/chat";
import { conversationToOpen } from "@/lib/chatMemory";
import { useWide } from "@/lib/hooks/use-wide";
import { forgetOffice, rememberOffice } from "@/lib/lastOffice";
import { clearOfficeAhead, officeAhead } from "@/lib/officeAhead";
import { useAppUpdates } from "@/lib/updates";
import { withPostHog } from "web-shared/lib/analytics";
import { earlyTicket, warmFloor } from "@/lib/floorWarmup";
import { warmPlans } from "web-shared/lib/billing";

interface OfficeContext {
  office: Office;
  /** The office as the People view shows it: its members and seats. */
  overview: OfficeOverview;
  /** When `overview` was read, so a view can tell whether it's worth reading again. */
  readAt: number;
  /** Re-reads the office after something changed it. */
  refresh: () => Promise<void>;
}

/** The office, where a screen is shared with the lobby and only sometimes has one. */
export function useOfficeMaybe(): OfficeContext | null {
  return useContext(Context);
}

const Context = createContext<OfficeContext | null>(null);

export function useOffice(): OfficeContext {
  const value = useContext(Context);
  if (!value) throw new Error("useOffice outside the shell");
  return value;
}

/**
 * An office: the shell with the floor inside it. Which office is read from the
 * address, since one page serves them all, and the shell is keyed by it, so
 * moving to another office starts at its door.
 */
export function OfficeShell({ children }: { children: React.ReactNode }) {
  const officeId = decodeURIComponent(usePathname().match(/\/office\/([^/]+)/)?.[1] ?? "");
  return (
    <OpenInApp officeId={officeId}>
      <Office key={officeId} officeId={officeId}>
        {children}
      </Office>
    </OpenInApp>
  );
}

/** Members walk straight in as the character on their account. */
function Office({ officeId, children }: { officeId: string; children: React.ReactNode }) {
  const t = useTranslations("office");
  const ts = useTranslations("shell");
  const router = useRouter();
  const pathname = usePathname();
  const { user, isLoading } = useAuth();
  // The office and everyone in it, read once here for every screen in the shell.
  const [read, setRead] = useState<{ overview: OfficeOverview; at: number } | null>(null);
  const [gone, setGone] = useState(false);
  // Not a member yet: waiting for a seat here (WaitingRoom).
  const [waitingFor, setWaitingFor] = useState<SeatWait | null>(null);
  // Inviting from the floor shares the office's one link.
  const unread = useChatUnread();
  // The ticket with the TinyFloor team lives in Chat, so what's new in it counts there too.
  const helpUnread = useHelp().ticket?.unread ?? 0;
  const inMeetings = usePeopleInMeetings();
  const wide = useWide();
  const apps = useRailApps();
  const overview = read?.overview ?? null;
  const office = overview?.office ?? null;
  const members = overview?.members ?? [];

  // Opened from the app's front door, the office and its ticket were asked for on the way here (lib/officeAhead).
  const [ahead] = useState(() => officeAhead(officeId));
  const firstRead = useRef(ahead?.overview ?? null);
  // The office is read on arrival, and again by any screen that changed it; both land here.
  const load = useCallback(() => {
    const reading = firstRead.current ?? api.overview(officeId);
    firstRead.current = null;
    return reading.then((found) => setRead({ overview: found, at: Date.now() }));
  }, [officeId]);
  // The office, and the floor's code, files and ticket, are all asked for at
  // once and alongside the session, not after it: the cookie is enough. Signed
  // out, they fail and the redirect below takes over.
  const [ticket] = useState(() => ahead?.ticket ?? earlyTicket(() => api.officeTicket(officeId)));
  const arriving = useRef<Promise<void> | null>(null);
  const arrive = useCallback(
    () =>
      (arriving.current ??= load().catch(async (error) => {
        arriving.current = null;
        if (!(error instanceof ApiError && error.status === 404)) return;
        // Not in it, but waiting for a seat: the waiting room, until one comes free.
        const wait = await api.seatWait(officeId).catch(() => null);
        if (wait?.waiting) {
          setWaitingFor(wait.waiting);
          return;
        }
        if (wait?.joined) {
          await load().catch(() => setGone(true));
          return;
        }
        // Gone to straight (the one you were last in, say) and it isn't yours any more: the front door reads which are.
        if (ahead) {
          forgetOffice(officeId);
          router.replace(homePath);
        } else setGone(true);
      })),
    [load, ahead, router, officeId],
  );
  // Left open for days, the office keeps up with deploys that change what its floor has to agree on.
  useAppUpdates();
  useEffect(() => {
    clearOfficeAhead();
    warmFloor();
    warmPlans();
    void arrive();
    ticket.start();
  }, [arrive, ticket]);
  const refresh = useCallback(async () => {
    await load();
  }, [load]);

  // A seat came free while waiting: in, onto the floor.
  const walkIn = useCallback(() => {
    setWaitingFor(null);
    void arrive();
  }, [arrive]);

  // Someone waiting for a seat, or the list changing: People is read again, for the admins who see it.
  const admin = office?.role === "admin";
  useEffect(() => (admin ? onSeatWait(() => void refresh().catch(() => {})) : undefined), [admin, refresh]);

  useEffect(() => {
    if (isLoading) return;
    if (!user || user.guest) {
      router.replace(`/auth?${new URLSearchParams({ redirect: officePath(officeId) })}`);
      return;
    }
    void arrive();
  }, [isLoading, user, arrive, officeId, router]);

  // Your calendar, read while you're in an office, so the floor knows when you're in a meeting (lib/calendar).
  const account = !!user && !user.guest;
  useEffect(() => (account ? syncCalendar() : undefined), [account]);

  // The tab says which office it is, and what's new in its chat, the way a
  // pinned work tab does: worth a glance from another window, no more (docs/product.md).
  // Moving to Chat or Settings has Next put its own <title> back in the head,
  // ahead of this one, so the head is watched and the office's name re-applied.
  // For an admin, people waiting for a seat count too: someone is outside.
  const seatWaits = office?.role === "admin" ? (read?.overview.waiting?.length ?? 0) : 0;
  const waiting = unread + helpUnread + seatWaits;
  useEffect(() => {
    if (!office?.name) return;
    const title = `${waiting ? `(${waiting}) ` : ""}${office.name} · TinyFloor`;
    const apply = () => {
      if (document.title !== title) document.title = title;
    };
    apply();
    const watch = new MutationObserver(apply);
    watch.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, [office?.name, waiting]);

  // Everything done in here carries which office it was, its plan, whether
  // that's the trial, how many are in it and whether you run it, so analytics
  // can ask about teams, not only people (docs/analytics.md).
  const memberCount = members.length;
  const trialEndsAt = office?.trialEndsAt ?? null;
  useEffect(() => {
    if (!office?.id) return;
    const trial = !!trialEndsAt && trialEndsAt > Date.now();
    withPostHog((posthog) =>
      posthog.register({
        place: "office",
        office_id: office.id,
        office_plan: office.plan,
        office_trial: trial,
        office_role: office.role,
        ...(memberCount ? { office_members: memberCount } : {}),
      }),
    );
    return () =>
      withPostHog((posthog) =>
        ["place", "office_id", "office_plan", "office_trial", "office_role", "office_members"].forEach((key) => posthog.unregister(key)),
      );
  }, [office?.id, office?.plan, office?.role, trialEndsAt, memberCount]);

  // Opening the app again brings you back here.
  useEffect(() => {
    if (office?.id) rememberOffice(office.id);
  }, [office?.id]);

  // One chat socket for the whole office, opened with the shell rather than
  // with the chat view, so unread counts work while you are on the floor.
  useEffect(() => {
    if (!office?.id) return;
    chat.connect(office.id, () => api.chatTicket(office.id));
    return () => {
      chat.disconnect();
      clearFloor();
      clearMeetings();
    };
  }, [office?.id]);

  // What the screens in the shell read about the office, and the place they're in: the same objects
  // until the office itself changes, so a re-render here (a presence or unread change) doesn't redraw them all.
  const officeValue = useMemo(
    () => (read && office ? { office, overview: read.overview, readAt: read.at, refresh } : null),
    [read, office, refresh],
  );
  const place = useMemo<Place | null>(
    () =>
      office && overview
        ? {
            kind: "office",
            id: office.id,
            name: office.name,
            role: office.role,
            // Agents are people here too: chat, mentions and avatars find them like anyone.
            people: [
              ...overview.members,
              ...(overview.agents ?? []).map((one) => ({ ...one, agent: { owner: one.owner.name, client: one.client ?? null } })),
            ],
            plan: office.plan,
            owner: office.owner,
            paths: {
              floor: officePath(office.id),
              chat: (channel) => officeChatPath(office.id, channel),
              people: officePeoplePath(office.id),
              settings: officeSettingsPath(office.id),
              meetings: officeMeetingsPath(office.id),
            },
          }
        : null,
    [office, overview],
  );

  if (gone) {
    return (
      <div className="flex min-h-(--app-height) items-center justify-center bg-background p-6">
        <div className="max-w-sm text-center">
          <h1 className="mb-2 text-xl font-semibold tracking-tight text-foreground">{t("goneTitle")}</h1>
          <p className="mb-6 text-[14px] text-muted-foreground">{t("gone")}</p>
          <Link href={homePath} className="inline-flex h-10 items-center rounded-full bg-foreground px-5 text-[13px] font-medium text-background">
            {t("backToOffices")}
          </Link>
        </div>
      </div>
    );
  }

  // A new account says who it is at its first door, before its office opens.
  if (!isLoading && user && user.introduced === false) return <Introduce />;

  if (waitingFor) return <WaitingRoom wait={waitingFor} onIn={walkIn} />;

  // officeValue holds refresh, whose load reads a ref only when it's called, never while drawing.
  // eslint-disable-next-line react-hooks/refs
  if (!read || !office || !user || !officeValue || !place) return <Entering />;

  const floor = officePath(office.id);
  const chatPath = officeChatPath(office.id);
  // Chat goes straight to the conversation you were last in (on a phone, to the list).
  const lastChat = wide
    ? conversationToOpen(office.id, (last) => dmMembers(last)?.every((id) => id === user.id || members.some((one) => one.id === id)) ?? true)
    : null;
  const people = officePeoplePath(office.id);
  const meetings = officeMeetingsPath(office.id);
  const calendar = officeCalendarPath(office.id);
  const settingsPath = officeSettingsPath(office.id);
  const on = (path: string) => pathname.endsWith(path) || pathname.includes(`${path}/`);
  const onChat = on(chatPath);
  const onPeople = on(people);
  const onMeetings = on(meetings);
  const onCalendar = on(calendar);

  // An office is home: there's no button out of it, only the switcher to another. Where the
  // room itself sends you out (open elsewhere, removed), it's on to another office, or to making one.
  const door = leftPath(office.id);

  return (
    <Context.Provider value={officeValue}>
      <InviteProvider>
        <PlaceProvider value={place}>
          <AppShell
            mark={<OfficeSwitcher office={office} />}
            destinations={[
              {
                key: "floor",
                href: floor,
                label: ts("floor"),
                icon: RailIcons.floor,
                active: !onChat && !onPeople && !onMeetings && !onCalendar,
              },
              { key: "chat", href: lastChat ? officeChatPath(office.id, lastChat) : chatPath, label: ts("chat"), icon: RailIcons.chat, active: onChat, badge: unread },
              {
                key: "meetings",
                href: meetings,
                label: ts("meetings"),
                icon: RailIcons.meetings,
                active: onMeetings,
                // Green while a meeting is on: how many are in them.
                live: inMeetings || undefined,
              },
              {
                key: "people",
                href: people,
                label: ts("people"),
                icon: RailIcons.people,
                active: onPeople,
                // Colleagues asking to join, and anyone waiting for a seat, for whoever can let them in.
                badge:
                  office.role === "admin"
                    ? (read.overview.requests?.length ?? 0) + (read.overview.waiting?.length ?? 0) || undefined
                    : undefined,
              },
              // Apps you added, after the places every office has; one you're on shows while you're there.
              ...(calendarAvailable && (apps.includes("calendar") || onCalendar)
                ? [{ key: "calendar", href: calendar, label: ts("calendar"), icon: RailIcons.calendar, active: onCalendar }]
                : []),
            ]}
            apps={RAIL_APPS.length > 0 && <AddAppsButton />}
            settings={{ label: ts("settings"), icon: RailIcons.settings }}
            whatsNew
            you={<YouMenu settingsHref={settingsPath} />}
            notice={<PlanBar />}
            floor={
              <>
                <RoomView
                  user={user}
                  ticketFor={ticket.ticketFor}
                  // Once someone else has joined, inviting lives in People and the office menu, not over the floor.
                  inviteChip={members.length <= 1}
                  leaveHref={door}
                  floor={{ office: office.id, version: office.layoutVersion ?? 0 }}
                />
                {!onChat && <FloorNudges chatPath={(channel) => officeChatPath(office.id, channel)} />}
                <FloorTyping chatPath={(channel) => officeChatPath(office.id, channel)} />
                <DesktopAlerts
                  chatPath={(channel) => officeChatPath(office.id, channel)}
                  waiting={waiting}
                  seatWaits={office.role === "admin" ? { people, office: office.name } : null}
                />
                <WelcomeNote />
                <WhatsNewOnArrival />
              </>
            }
          >
            {children}
          </AppShell>
          {RAIL_APPS.length > 0 && <AppsDialogHost />}
        </PlaceProvider>
      </InviteProvider>
    </Context.Provider>
  );
}
