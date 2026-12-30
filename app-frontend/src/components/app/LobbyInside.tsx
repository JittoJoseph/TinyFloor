"use client";

import { RailIcons } from "@/components/app/railIcons";
import { useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { DoorOpen, Hash, ImagePlus, MessagesSquare, Mic, MonitorDown, Plus, Users } from "web-shared/components/ui/icons";
import { useInstall } from "@/lib/install";
import { useRouter } from "@/lib/i18n/navigation";
import { api, type RoomTicket, type SessionUser } from "web-shared/lib/api";
import {
  goTo,
  lobbyChatPath,
  lobbyMeetingsPath,
  lobbyOfficePath,
  lobbyPath,
  lobbyPeoplePath,
  lobbySettingsPath,
  useSitePage,
} from "@/lib/links";
import { chat } from "@/lib/ChatSocket";
import { useChat } from "@/lib/useChat";
import { clearFloor, useFloor } from "@/lib/floor";
import { clearMeetings, usePeopleInMeetings } from "@/lib/meetings";
import { RoomView } from "@/components/room/RoomView";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/Menu";
import { Modal } from "@/components/ui/Modal";
import { ActionLink } from "@/components/ui/Action";
import { useWide } from "@/lib/hooks/use-wide";
import { AppShell, Logo, useShellFrame } from "./AppShell";
import { YouMenu } from "./YouMenu";
import { FloorNudges } from "./FloorNudges";
import { FloorTyping } from "@/components/room/FloorTyping";
import { LaunchPill } from "web-shared/components/LaunchPill";
import { DemoPrompts } from "./DemoPrompts";
import { MessageAlerts } from "./DesktopAlerts";
import { PlaceProvider, type OfficeFeature, type Place } from "./place";
import { useAppUpdates } from "@/lib/updates";
import { track } from "web-shared/lib/analytics";

/**
 * Inside the lobby, past its door (LobbyShell): the same shell an office has
 * (floor, chat, people, settings) with one more place, about getting an
 * office of your own, which is what the lobby is for. Its code is its own,
 * fetched while the door is open, so the door shows without waiting on it.
 */
export default function LobbyInside({
  user,
  ticketFor,
  children,
}: {
  user: SessionUser;
  ticketFor: () => Promise<RoomTicket>;
  children: React.ReactNode;
}) {
  const t = useTranslations("lobby");
  const ts = useTranslations("shell");
  const pathname = usePathname();
  const router = useRouter();
  const home = useSitePage();
  const [asked, setAsked] = useState<OfficeFeature | null>(null);
  const { unread } = useChat();
  // The ticket with the TinyFloor team lives in Chat, so what's new in it counts there too.
  const everyone = useFloor();
  const inMeetings = usePeopleInMeetings();

  // One chat for every copy of the lobby, open while you are in, as whoever you are.
  const me = user.id;
  useEffect(() => {
    chat.connect("lobby", api.lobbyChatTicket);
    return () => {
      chat.disconnect();
      clearFloor();
      clearMeetings();
    };
  }, [me]);


  // Left open, the lobby keeps up with deploys that change what its floor has to agree on.
  useAppUpdates();

  const people = useMemo(() => everyone.map((one) => ({ id: one.id, displayName: one.name, character: one.character, face: one.face })), [everyone]);

  const on = (path: string) => pathname.endsWith(path) || pathname.includes(`${path}/`);
  const onChat = on(lobbyChatPath());
  const onPeople = on(lobbyPeoplePath);
  const onMeetings = on(lobbyMeetingsPath);
  const onOffice = on(lobbyOfficePath);

  const place: Place = {
    kind: "lobby",
    id: "lobby",
    name: t("title"),
    role: "guest",
    people,
    paths: {
      floor: lobbyPath,
      chat: lobbyChatPath,
      people: lobbyPeoplePath,
      settings: lobbySettingsPath,
      meetings: lobbyMeetingsPath,
      yourOffice: lobbyOfficePath,
    },
    officesOnly: (feature: OfficeFeature) => {
      track("office_feature_gated", { feature });
      setAsked(feature);
    },
  };

  // Out of the demo office is the site's home page, for guests and accounts alike: most come from it, and the rest should see it.
  const leave = { href: home, label: ts("leaveLobby") };

  return (
    <PlaceProvider value={place}>
      <AppShell
        mark={<LobbyMark />}
        destinations={[
          {
            key: "floor",
            href: lobbyPath,
            label: ts("floor"),
            icon: RailIcons.floor,
            active: !onChat && !onPeople && !onMeetings && !onOffice,
          },
          { key: "chat", href: lobbyChatPath(), label: ts("chat"), icon: RailIcons.chat, active: onChat, badge: unread },
          {
            key: "meetings",
            href: lobbyMeetingsPath,
            label: ts("meetings"),
            icon: RailIcons.meetings,
            active: onMeetings,
            // Green while a meeting is on: how many are in them.
            live: inMeetings || undefined,
          },
          { key: "people", href: lobbyPeoplePath, label: ts("people"), icon: RailIcons.people, active: onPeople },
          { key: "office", href: lobbyOfficePath, label: ts("yourOffice"), icon: RailIcons.office, active: onOffice, dot: !onOffice },
        ]}
        settings={{ label: ts("settings"), icon: RailIcons.settings }}
        leave={leave}
        you={<YouMenu settingsHref={lobbySettingsPath} leave={leave} />}
        floor={
          <>
            {/* Signing in from the floor to an account of a different person (not a guest
                made into an account, which keeps its id) walks in again as them. */}
            <RoomView
              key={user.id}
              user={user}
              ticketFor={ticketFor}
              // A demo has no one to invite; it has an office of your own to make.
              demo
              leaveHref={leave.href}
            />
            {!onChat && <FloorNudges chatPath={lobbyChatPath} />}
            <FloorTyping chatPath={lobbyChatPath} />
            <MessageAlerts chatPath={lobbyChatPath} />
            <DemoPrompts />
            {/* The launch day's link, over the pop-out key on a wide screen and over the dock on a phone. */}
            <LaunchPill place="demo" className="absolute bottom-16 end-2 z-40 max-md:bottom-[4.5rem] max-md:end-3" />
          </>
        }
      >
        {children}
      </AppShell>

      <OfficesOnly
        feature={asked}
        onClose={() => setAsked(null)}
        onGo={() => {
          track("office_feature_gate_clicked", { feature: asked });
          setAsked(null);
          router.push(lobbyOfficePath);
        }}
      />
    </PlaceProvider>
  );
}

const FEATURE_ICON: Record<OfficeFeature, React.ReactNode> = {
  channels: <Hash className="size-5" />,
  directMessages: <MessagesSquare className="size-5" />,
  attachments: <ImagePlus className="size-5" />,
  voice: <Mic className="size-5" />,
  invites: <Users className="size-5" />,
};

/** What you just reached for is an office's: say so, and offer one. */
function OfficesOnly({ feature, onClose, onGo }: { feature: OfficeFeature | null; onClose: () => void; onGo: () => void }) {
  const t = useTranslations("lobby.officesOnly");
  const tc = useTranslations("common");
  const shown = feature ?? "channels";
  return (
    <Modal open={!!feature} onClose={onClose} label={t(`${shown}.title`)} closeLabel={tc("close")} closeButton={false} className="sm:max-w-[24rem]">
      <div className="p-6">
        <span aria-hidden className="flex size-11 items-center justify-center rounded-[12px] bg-foreground/[0.06] text-foreground">
          {FEATURE_ICON[shown]}
        </span>
        <h2 className="mt-4 text-[17px] font-semibold tracking-tight text-foreground">{t(`${shown}.title`)}</h2>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">{t(`${shown}.body`)}</p>
        <div className="mt-6 flex flex-col gap-2 sm:flex-row-reverse">
          <span className="sm:flex-1" onClickCapture={onGo}>
            <ActionLink href={lobbyOfficePath}>{t("go")}</ActionLink>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="h-11 cursor-pointer rounded-full px-5 text-[14px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {t("notNow")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** The top of the rail in the lobby: where you are, and the ways out. */
function LobbyMark() {
  const t = useTranslations("lobby");
  const ts = useTranslations("shell");
  const router = useRouter();
  const home = useSitePage();
  const wide = useWide();
  const frame = useShellFrame();
  const install = useInstall("lobby");
  return (
    <Menu
      align="start"
      within={wide ? frame : undefined}
      width={256}
      trigger={
        <button type="button" aria-label={t("title")} className="cursor-pointer rounded-[30%] transition-transform active:scale-95">
          <Logo size={40} />
        </button>
      }
    >
      <a
        href={home}
        className="flex cursor-pointer items-center gap-3 rounded-[6px] px-2 py-1.5 outline-none transition-colors hover:bg-muted focus-visible:bg-muted"
      >
        <Logo size={36} />
        <div className="min-w-0">
          <p className="truncate text-[14px] font-medium text-foreground">TinyFloor</p>
          <p className="truncate text-[12px] text-muted-foreground">tinyfloor.com</p>
        </div>
      </a>
      <MenuSeparator />
      <MenuItem icon={<Plus />} onSelect={() => router.push(lobbyOfficePath)}>
        {ts("yourOffice")}
      </MenuItem>
      {install && (
        <MenuItem icon={<MonitorDown />} onSelect={install}>
          {ts("installApp")}
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuItem icon={<DoorOpen className="rtl:-scale-x-100" />} onSelect={() => goTo(router, home)}>
        {ts("leaveLobby")}
      </MenuItem>
    </Menu>
  );
}
