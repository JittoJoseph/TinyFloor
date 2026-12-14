"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Accessibility, ArrowLeft, Bell, Building2, Calendar, ChevronRight, CreditCard, Headphones, KeyRound, Monitor, Moon, SlidersHorizontal, Sun, UserRound } from "web-shared/components/ui/icons";
import { motion, useReducedMotion } from "motion/react";
import { usePathname, useRouter } from "@/lib/i18n/navigation";
import { isChristmas } from "@/lib/christmas";
import { locales, type Locale } from "web-shared/lib/i18n/routing";
import { useAuth } from "@/contexts/AuthContext";
import { api, ApiError, type DomainAccess, type InvitePolicy } from "web-shared/lib/api";
import { savedDevices, saveDevices } from "@/lib/media";
import { setPref, usePrefs, type Prefs } from "@/lib/prefs";
import { askToNotify, useNotifyPermission } from "@/lib/notify";
import { setTheme, useTheme, type ThemeChoice } from "web-shared/lib/theme";
import { Switch } from "@/components/motion/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/motion/select";
import { Button } from "@/components/motion/button/base";
import { Dialog } from "@/components/ui/Dialog";
import { IconButton } from "@/components/ui/IconButton";
import { Modal } from "@/components/ui/Modal";
import { CloseButton } from "@/components/ui/CloseButton";
import { settingsDialog, useSettingsDialog, type SettingsSection } from "@/lib/settingsDialog";
import { SPRING_LAYOUT } from "@/lib/ease";
import { cn } from "web-shared/lib/utils";
import { usePlace } from "./place";
import { useOfficeMaybe } from "./OfficeShell";
import { PlanSection } from "./PlanSection";
import { CalendarSettings } from "./CalendarSettings";
import { Profile, SignIn } from "@/components/account/AccountView";
import { leftPath, officeEditPath } from "@/lib/links";
import { calendarAvailable } from "@/lib/calendar";
import { pip } from "@/lib/pip";
import { track } from "web-shared/lib/analytics";

type Section = SettingsSection;

const ICONS: Record<Section, ReactNode> = {
  profile: <UserRound />,
  signin: <KeyRound />,
  calendar: <Calendar />,
  general: <SlidersHorizontal />,
  media: <Headphones />,
  notifications: <Bell />,
  accessibility: <Accessibility />,
  office: <Building2 />,
  plan: <CreditCard />,
};

/**
 * Settings, in a window over wherever you are, so nothing behind it stops:
 * your account (who you are to everyone, how you sign in), your own
 * preferences, kept in this browser, and, in an office, the office's own.
 * Sections down the side, the one you picked beside them; on a phone, the
 * list first and a section a step in from it.
 */
export function SettingsDialog() {
  const t = useTranslations("settings");
  const ts = useTranslations("shell");
  const tp = useTranslations("office.profile");
  const place = usePlace();
  const { user } = useAuth();
  const dialog = useSettingsDialog();
  const account: Section[] = user && !user.guest ? ["profile", "signin", ...(calendarAvailable ? (["calendar"] as const) : [])] : [];
  const yours: Section[] = ["general", "media", "notifications", "accessibility"];
  const office: Section[] = place.kind === "office" ? ["office", "plan"] : [];
  const shown = [...account, ...yours, ...office];
  // Picked by hand, for this opening; a section asked for when it opened comes first otherwise.
  const [chosen, setChosen] = useState<{ one: Section; opened: number } | null>(null);
  // On a phone: whether a section is open, a step in from the list.
  const [stepped, setStepped] = useState<{ in: boolean; opened: number } | null>(null);
  const asked = dialog.section && shown.includes(dialog.section) ? dialog.section : null;
  const section = (chosen?.opened === dialog.opened ? chosen.one : asked) ?? "general";
  const inside = stepped?.opened === dialog.opened ? stepped.in : !!asked;
  const reduce = useReducedMotion();
  const label = (one: Section) => (one === "profile" || one === "signin" ? tp(`sections.${one}`) : t(`sections.${one}`));

  // Which sections get looked at: once per section shown, per opening. On a phone, only once one is open.
  useEffect(() => {
    if (!dialog.open) return;
    if (!inside && !window.matchMedia("(min-width: 768px)").matches) return;
    track("settings_section_viewed", { section });
  }, [dialog.open, dialog.opened, section, inside]);

  const choose = (one: Section) => {
    setChosen({ one, opened: dialog.opened });
    setStepped({ in: true, opened: dialog.opened });
  };

  const item = (one: Section) => (
    <button
      key={one}
      type="button"
      onClick={() => choose(one)}
      aria-current={section === one ? "page" : undefined}
      className={cn(
        "squircle relative flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-[11px] px-2.5 text-start text-[13.5px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-[17px]",
        // On a phone the list is a step out from every section, so none of it is marked as current.
        section === one ? "text-foreground md:font-medium" : "text-foreground hover:bg-foreground/[0.05] md:text-muted-foreground md:hover:text-foreground",
      )}
    >
      {section === one && (
        <motion.span
          layoutId="settings-row"
          transition={reduce ? { duration: 0 } : SPRING_LAYOUT}
          className="squircle absolute inset-0 rounded-[11px] bg-foreground/[0.06] max-md:hidden dark:bg-foreground/[0.08]"
        />
      )}
      <span className="relative">{ICONS[one]}</span>
      <span className="relative flex-1 truncate">{label(one)}</span>
      <ChevronRight className="relative size-3.5 text-faint md:hidden rtl:rotate-180" />
    </button>
  );

  const heading = (text: string, first = false) => <p className={cn("truncate px-2.5 pb-1.5 text-[12px] font-medium text-faint", first ? "pt-1" : "pt-5")}>{text}</p>;

  return (
    <Modal
      open={dialog.open}
      onClose={settingsDialog.close}
      label={ts("settings")}
      closeLabel={t("close")}
      closeButton={false}
      className="squircle flex h-[92dvh] flex-col overflow-hidden p-0 sm:h-[min(680px,calc(var(--app-height)-3rem))] sm:max-w-[920px] sm:flex-row sm:rounded-[24px]"
    >
      <nav className={cn("min-h-0 shrink-0 flex-col overflow-y-auto bg-card px-3 pb-4 sm:w-[232px] sm:border-e sm:border-border", inside ? "hidden md:flex" : "flex flex-1 sm:flex-none")}>
        <div className="flex items-center justify-between gap-2 pb-3 pt-1 sm:pt-5">
          <h2 className="px-2.5 text-[17px] font-semibold tracking-tight text-foreground">{ts("settings")}</h2>
          <span className="md:hidden">
            <CloseButton label={t("close")} onClick={settingsDialog.close} />
          </span>
        </div>
        {account.length > 0 && user && (
          <>
            {heading(user.displayName, true)}
            <div className="flex flex-col gap-0.5">{account.map(item)}</div>
          </>
        )}
        {heading(t("preferences"), account.length === 0)}
        <div className="flex flex-col gap-0.5">{yours.map(item)}</div>
        {office.length > 0 && (
          <>
            {heading(place.name)}
            <div className="flex flex-col gap-0.5">{office.map(item)}</div>
          </>
        )}
      </nav>
      <section className={cn("min-h-0 min-w-0 flex-1 flex-col bg-background", inside ? "flex" : "hidden md:flex")}>
        <header className="flex h-16 shrink-0 items-center gap-2 px-4 sm:px-8">
          <span className="md:hidden">
            <IconButton label={ts("back")} size="sm" onClick={() => setStepped({ in: false, opened: dialog.opened })} icon={<ArrowLeft className="rtl:rotate-180" />} />
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[17px] font-semibold tracking-tight text-foreground">{label(section)}</h1>
            {section === "office" && (
              <p className="truncate text-[12.5px] text-muted-foreground">
                <OfficeLine />
              </p>
            )}
          </div>
          <CloseButton label={t("close")} onClick={settingsDialog.close} />
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div key={section} className="w-full max-w-[680px] px-5 pb-12 pt-2 sm:px-8">
            {section === "profile" && <Profile />}
            {section === "signin" && <SignIn />}
            {section === "calendar" && <CalendarSettings />}
            {section === "general" && (
              <>
                <General />
                <PopOut />
              </>
            )}
            {section === "media" && <Media />}
            {section === "notifications" && <Notifications />}
            {section === "accessibility" && <AccessibilitySection />}
            {section === "office" && <OfficeSection />}
            {section === "plan" && <PlanSection />}
          </div>
        </div>
      </section>
    </Modal>
  );
}

/**
 * A group of settings: its name above, then its rows on a card of their own,
 * a hairline between each.
 */
export function Group({ title, note, action, children }: { title?: string; note?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-7 first:mt-0">
      {(title || note || action) && (
        <div className="mb-2 flex items-end justify-between gap-3 px-1">
          <div className="min-w-0">
            {title && <h3 className="text-[13px] font-semibold text-foreground">{title}</h3>}
            {note && <p className="mt-0.5 text-[12.5px] text-muted-foreground">{note}</p>}
          </div>
          {action}
        </div>
      )}
      <div className="flex flex-col divide-y divide-border overflow-hidden rounded-[14px] border border-border bg-card [--row-x:16px]">{children}</div>
    </section>
  );
}

export function Row({
  title,
  description,
  control,
  icon,
}: {
  title: string;
  description?: ReactNode;
  control: ReactNode;
  /** A mark for what the row is (another app's icon, say), before its title. */
  icon?: ReactNode;
}) {
  return (
    <div className="flex min-h-[56px] items-center gap-4 px-(--row-x) py-3">
      {icon && <span className="-me-1 flex size-8 shrink-0 items-center justify-center">{icon}</span>}
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-medium text-foreground">{title}</p>
        {description && <p className="mt-0.5 text-[12.5px] text-muted-foreground">{description}</p>}
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

function Toggle({
  pref,
  title,
  description,
}: {
  pref: keyof Prefs;
  title: string;
  description?: string;
}) {
  const prefs = usePrefs();
  return (
    <Row
      title={title}
      description={description}
      control={<Switch checked={prefs[pref]} onCheckedChange={(on) => setPref(pref, on)} ariaLabel={title} />}
    />
  );
}

/** Theme and language: the same in an office's settings and on your account. */
export function General() {
  const t = useTranslations("settings");
  const ts = useTranslations("shell");
  const theme = useTheme();
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const themes: Array<{ value: ThemeChoice; icon: ReactNode }> = [
    { value: "system", icon: <Monitor className="size-4" /> },
    { value: "light", icon: <Sun className="size-4" /> },
    { value: "dark", icon: <Moon className="size-4" /> },
  ];
  return (
    <Group>
      <div className="px-(--row-x) py-3.5">
        <p className="text-[13.5px] font-medium text-foreground">{ts("theme")}</p>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {themes.map((one) => (
            <button
              key={one.value}
              type="button"
              aria-pressed={theme === one.value}
              onClick={() => setTheme(one.value, "settings")}
              className={cn(
                "group overflow-hidden rounded-xl border text-start transition-colors",
                theme === one.value ? "border-foreground/40 ring-1 ring-foreground/20" : "border-border hover:border-border-strong",
              )}
            >
              <ThemePreview kind={one.value} />
              <span className="flex items-center gap-1.5 px-2.5 py-2 text-[12.5px] font-medium text-foreground">
                {one.icon}
                {ts(`themes.${one.value}`)}
              </span>
            </button>
          ))}
        </div>
      </div>
      <Row
        title={t("languageTitle")}
        control={
          <div className="w-44">
            <Select
              value={locale}
              onValueChange={(code) => {
                track("language_changed", { from: locale, to: code, where: "settings" });
                router.replace(`${pathname}${window.location.search}`, { locale: code as Locale });
              }}
            >
              <SelectTrigger className="h-9 bg-card text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {locales.map((one) => (
                  <SelectItem key={one.code} value={one.code}>
                    {one.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        }
      />
    </Group>
  );
}

/**
 * The window that stays on top: whether a call goes into it by itself when you
 * switch tabs. Only where the browser has one (Chrome on a computer).
 */
function PopOut() {
  const t = useTranslations("settings");
  const supported = useSyncExternalStore(noChange, () => pip.supported, () => false);
  if (!supported) return null;
  return (
    <Group>
      <Toggle pref="popOutInCalls" title={t("popOutInCalls")} description={t("popOutInCallsNote")} />
    </Group>
  );
}

const noChange = () => () => {};

/** A tiny sketch of the app in that theme. */
function ThemePreview({ kind }: { kind: ThemeChoice }) {
  const half = (dark: boolean) => (
    <span className={cn("flex h-full flex-1 gap-1 p-1.5", dark ? "bg-[#0f0f10]" : "bg-[#f0f0ec]")}>
      <span className={cn("w-2.5 rounded-sm", dark ? "bg-[#1e1e21]" : "bg-[#e2e2dc]")} />
      <span className={cn("flex flex-1 flex-col gap-1 rounded-sm p-1", dark ? "bg-[#161617]" : "bg-white")}>
        <span className={cn("h-1 w-3/4 rounded-full", dark ? "bg-[#3a3a3e]" : "bg-[#d6d6d0]")} />
        <span className={cn("h-1 w-1/2 rounded-full", dark ? "bg-[#2a2a2e]" : "bg-[#e6e6e0]")} />
      </span>
    </span>
  );
  return (
    <span className="flex h-14 border-b border-border">
      {kind === "system" ? (
        <>
          {half(false)}
          {half(true)}
        </>
      ) : (
        half(kind === "dark")
      )}
    </span>
  );
}

interface Device {
  deviceId: string;
  label: string;
}
const DEFAULT = "default";

function Media() {
  const t = useTranslations("settings");
  const [microphones, setMicrophones] = useState<Device[]>([]);
  const [cameras, setCameras] = useState<Device[]>([]);
  const [audio, setAudio] = useState(() => savedDevices().audio ?? DEFAULT);
  const [video, setVideo] = useState(() => savedDevices().video ?? DEFAULT);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.enumerateDevices) return;
        let devices = await navigator.mediaDevices.enumerateDevices();
        if (devices.every((device) => !device.label)) {
          // Labels stay blank until the browser has granted the devices once.
          const probe = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
          devices = await navigator.mediaDevices.enumerateDevices();
          probe.getTracks().forEach((track) => track.stop());
        }
        if (cancelled) return;
        const of = (kind: MediaDeviceKind) =>
          devices
            .filter((device) => device.kind === kind && device.deviceId && device.deviceId !== DEFAULT)
            .map(({ deviceId, label }) => ({ deviceId, label }));
        setMicrophones(of("audioinput"));
        setCameras(of("videoinput"));
      } catch {
        // No permission or no devices: the default ones are used.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const pick = (kind: "audio" | "video", value: string) => {
    if (kind === "audio") setAudio(value);
    else setVideo(value);
    const next = { ...savedDevices(), [kind]: value === DEFAULT ? undefined : value };
    saveDevices(next);
    track("device_changed", { kind: kind === "audio" ? "microphone" : "camera", picked: value === DEFAULT ? "default" : "other" });
  };

  const device = (kind: "audio" | "video", value: string, list: Device[], label: string) => (
    <div className="w-56 max-w-[55vw]">
      <Select value={value} onValueChange={(next) => pick(kind, next)}>
        <SelectTrigger className="h-9 bg-card text-[13px]">
          <SelectValue className="truncate" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={DEFAULT}>{t("default")}</SelectItem>
          {list.map((one) => (
            <SelectItem key={one.deviceId} value={one.deviceId}>
              {one.label || `${label} ${one.deviceId.slice(0, 6)}`}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  return (
    <>
      <Group title={t("devices")}>
        <Row title={t("microphone")} control={device("audio", audio, microphones, t("microphone"))} />
        <Row title={t("camera")} control={device("video", video, cameras, t("camera"))} />
      </Group>
      <Group title={t("voice")}>
        <Toggle pref="noiseSuppression" title={t("noiseSuppression")} />
        <Toggle pref="echoCancellation" title={t("echoCancellation")} />
      </Group>
      <Group title={t("video")}>
        <Toggle pref="mirrorVideo" title={t("mirror")} description={t("mirrorNote")} />
      </Group>
    </>
  );
}

function Notifications() {
  const t = useTranslations("settings");
  return (
    <>
      <Desktop />
      <Group title={t("sounds")}>
        <Toggle pref="messageSound" title={t("messageSound")} />
        <Toggle pref="joinSound" title={t("joinSound")} />
      </Group>
      <Group title={t("onTheFloor")}>
        <Toggle pref="nudges" title={t("nudges")} description={t("nudgesNote")} />
        {isChristmas() && <Toggle pref="snow" title={t("snow")} />}
      </Group>
    </>
  );
}

/**
 * Desktop notifications: the browser asks once, from here or from Chat, and
 * after that only its own site settings can change its answer, so a blocked
 * browser gets told where that is rather than a switch that does nothing.
 */
function Desktop() {
  const t = useTranslations("settings");
  const permission = useNotifyPermission();
  const prefs = usePrefs();
  if (permission === "unsupported") return null;
  const title = t("desktopNotifications");
  return (
    <Group>
      <Row
        title={title}
        description={permission === "denied" ? t("desktopBlocked") : t("desktopNote")}
        control={
          permission === "granted" ? (
            <Switch checked={prefs.desktopNotifications} onCheckedChange={(on) => setPref("desktopNotifications", on)} ariaLabel={title} />
          ) : permission === "default" ? (
            <Button size="sm" variant="secondary" className="h-8 px-3.5 text-[12.5px]" onClick={() => void askToNotify()}>
              {t("turnOn")}
            </Button>
          ) : null
        }
      />
    </Group>
  );
}

function AccessibilitySection() {
  const t = useTranslations("settings");
  return (
    <>
      <Group>
        <Toggle pref="reduceMotion" title={t("reduceMotion")} />
        <Toggle pref="batterySaver" title={t("batterySaver")} description={t("batterySaverNote")} />
      </Group>
    </>
  );
}

/**
 * The office's own settings: its name, who can invite, and, last, who it
 * belongs to: handing it on (its owner), leaving or closing it. Each of those
 * asks first, with staying as the answer that's easiest to give.
 */
function OfficeSection() {
  const t = useTranslations("office.settings");
  const tc = useTranslations("common");
  const { user } = useAuth();
  const context = useOfficeMaybe();
  const [name, setName] = useState(context?.office.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  if (!context || !user) return null;
  const { office, overview, refresh } = context;
  const admin = office.role === "admin";
  const owner = user.id === office.owner;
  const others = overview.members.filter((member) => member.id !== user.id);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (problem) {
      setError(problem instanceof ApiError ? problem.message : t("wrong"));
    } finally {
      setBusy(false);
    }
  };

  const renamed = name.trim() && name.trim() !== office.name;

  return (
    <>
      <Group>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!admin || !renamed) return;
            run(async () => {
              await api.renameOffice(office.id, name.trim());
              track("office_renamed");
              await refresh();
            });
          }}
        >
          <div className="flex flex-col gap-2 px-(--row-x) py-3.5 sm:flex-row sm:items-center sm:gap-4">
            <div className="min-w-0 flex-1">
              <label htmlFor="office-name" className="text-[13.5px] font-medium text-foreground">
                {t("name")}
              </label>
              {!admin && <p className="mt-0.5 text-[12.5px] text-muted-foreground">{t("nameAdminsOnly")}</p>}
            </div>
            <input
              id="office-name"
              value={name}
              maxLength={64}
              disabled={!admin || busy}
              onChange={(event) => setName(event.target.value)}
              className="h-9 w-full rounded-lg border border-border bg-card px-3 text-[16px] text-foreground outline-none transition-[border-color,box-shadow] focus:border-foreground/35 focus:ring-4 focus:ring-foreground/[0.06] disabled:opacity-60 sm:w-64 sm:text-[13.5px]"
            />
          </div>
          {admin && (renamed || error) && (
            <div className="flex items-center justify-end gap-3 px-(--row-x) pb-3">
              {error && <p className="me-auto text-[12.5px] text-destructive">{error}</p>}
              <Button type="submit" size="sm" disabled={busy || !renamed} className="h-8 px-4 text-[13px]">
                {tc("save")}
              </Button>
            </div>
          )}
        </form>
      </Group>

      {admin && (
        <Group title={t("layout")}>
          <Row
            title={t("layoutRow")}
            description={t("layoutNote")}
            control={
              <Button
                variant="secondary"
                size="sm"
                className="h-8 px-4 text-[13px]"
                onClick={() => {
                  settingsDialog.close();
                  router.push(officeEditPath(office.id));
                }}
              >
                {t("layoutEdit")}
              </Button>
            }
          />
        </Group>
      )}

      {admin && (
        <InvitePolicyRow
          officeId={office.id}
          policy={office.invitePolicy ?? "everyone"}
          domain={office.joinDomain ?? null}
          domainJoin={office.domainJoin ?? "open"}
        />
      )}

      {/* Who it belongs to, and the way out: handing it on, then leaving or closing it, each asking first. */}
      <Group>
        {owner && others.length > 0 && <HandOver officeId={office.id} officeName={office.name} members={others} />}
        <LeaveOrClose officeId={office.id} officeName={office.name} owner={owner} userId={user.id} />
      </Group>
    </>
  );
}

/** The office at a glance, under its page's name: its plan, its seats, and who you are in it. */
function OfficeLine() {
  const t = useTranslations("office.settings");
  const tPeople = useTranslations("office.people");
  const tPlans = useTranslations("office.plans");
  const { user } = useAuth();
  const context = useOfficeMaybe();
  if (!context || !user) return null;
  const { office } = context;
  const plan = tPlans.has(office.plan as "free") ? tPlans(office.plan as "free") : office.plan;
  const role = user.id === office.owner ? tPeople("owner") : tPeople(office.role);
  return `${t("plan", { plan, used: office.members, seats: office.seats })} · ${role}`;
}

/**
 * The owner giving the office to someone in it: they become its owner (and an
 * admin), and you stay on as an admin. Without this, closing was the only way
 * for an owner to step back.
 */
function HandOver({
  officeId,
  officeName,
  members,
}: {
  officeId: string;
  officeName: string;
  members: Array<{ id: string; displayName: string }>;
}) {
  const t = useTranslations("office.settings");
  const tc = useTranslations("common");
  const { refresh } = useOfficeMaybe()!;
  const [to, setTo] = useState<string>("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picked = members.find((member) => member.id === to);

  const handOver = async () => {
    if (!picked) return;
    setBusy(true);
    setError(null);
    try {
      await api.handOver(officeId, picked.id);
      track("office_handed_over");
      await refresh();
      setAsking(false);
      setTo("");
    } catch (problem) {
      setError(problem instanceof ApiError ? problem.message : t("wrong"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex flex-col gap-3 px-(--row-x) py-3.5 sm:flex-row sm:items-center sm:gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-medium text-foreground">{t("handOver")}</p>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">{t("handOverNote")}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Select value={to} onValueChange={setTo}>
            <SelectTrigger className="h-8 w-40 bg-card text-[13px]" aria-label={t("handOverPick")}>
              <SelectValue placeholder={t("handOverPick")} />
            </SelectTrigger>
            <SelectContent>
              {members.map((member) => (
                <SelectItem key={member.id} value={member.id}>
                  {member.displayName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="secondary" size="sm" className="h-8 px-3.5 text-[13px]" disabled={!picked} onClick={() => setAsking(true)}>
            {t("handOverButton")}
          </Button>
        </div>
      </div>
      {picked && (
        <Dialog
          open={asking}
          onClose={() => setAsking(false)}
          title={t("handOverTitle", { office: officeName, name: picked.displayName })}
          description={t("handOverSure", { name: picked.displayName })}
          closeLabel={tc("close")}
          footer={
            <>
              <Button variant="ghost" size="sm" className="h-10 px-4" onClick={() => setAsking(false)}>
                {tc("cancel")}
              </Button>
              <Button size="sm" className="h-10 px-5" disabled={busy} onClick={handOver}>
                {t("handOverIt")}
              </Button>
            </>
          }
        >
          {error && <p className="text-[12.5px] text-destructive">{error}</p>}
        </Dialog>
      )}
    </>
  );
}

/**
 * The way out, the last row of the page: leaving for a member, closing for the
 * owner (who has to hand it over to leave). Either asks first. Staying is the
 * dialog's button; going is the plain words beside it, and closing for
 * everyone also wants the office's name typed out.
 */
function LeaveOrClose({ officeId, officeName, owner, userId }: { officeId: string; officeName: string; owner: boolean; userId: string }) {
  const t = useTranslations("office.settings");
  const tc = useTranslations("common");
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const named = typed.trim().toLowerCase() === officeName.trim().toLowerCase();

  const close = () => {
    setAsking(false);
    setTyped("");
    setError(null);
  };

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      if (owner) await api.closeOffice(officeId);
      else await api.removeMember(officeId, userId);
      track(owner ? "office_closed" : "office_left", { from: "settings" });
      router.replace(leftPath(officeId));
    } catch (problem) {
      // A paid plan is cancelled first, on purpose, from the plan section (docs/pricing.md).
      if (problem instanceof ApiError && problem.code === "cancel_plan_first") setError(t("cancelPlanFirst"));
      else setError(problem instanceof ApiError ? problem.message : t("wrong"));
      setBusy(false);
    }
  };

  return (
    <>
      <Row
        title={owner ? t("close") : t("leave")}
        control={
          <Button variant="secondary" size="sm" onClick={() => setAsking(true)} className="h-8 px-3.5 text-[13px] text-destructive">
            {owner ? tc("close") : t("leaveButton")}
          </Button>
        }
      />
      <Dialog
        open={asking}
        onClose={close}
        title={owner ? t("closeTitle", { office: officeName }) : t("leaveTitle", { office: officeName })}
        description={owner ? t("closeSure") : t("leaveSure")}
        closeLabel={tc("close")}
        footer={
          <>
            <button
              type="button"
              disabled={busy || (owner && !named)}
              onClick={go}
              className="me-auto inline-flex h-10 cursor-pointer items-center rounded-full px-3 text-[13px] font-medium text-muted-foreground transition-colors hover:text-destructive disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-muted-foreground"
            >
              {owner ? t("closeIt") : t("leaveIt")}
            </button>
            <Button size="sm" className="h-10 px-5" onClick={close}>
              {owner ? t("keepOffice") : t("stay")}
            </Button>
          </>
        }
      >
        {(owner || error) && (
          <>
            {owner && (
              <label className="block">
                <span className="text-[12.5px] text-muted-foreground">{t("closeType", { name: officeName })}</span>
                <input
                  value={typed}
                  autoComplete="off"
                  onChange={(event) => setTyped(event.target.value)}
                  className="mt-1.5 h-10 w-full rounded-xl border border-border bg-card px-3.5 text-[16px] text-foreground outline-none transition-colors focus:border-foreground/35 sm:text-[14px]"
                />
              </label>
            )}
            {error && <p className="mt-2 text-[12.5px] text-destructive">{error}</p>}
          </>
        )}
      </Dialog>
    </>
  );
}

/**
 * Who can share the office's invite link: everyone (the default, since a team
 * grows by its members bringing each other) or only admins, for an office that
 * wants to decide who comes in.
 */
function InvitePolicyRow({
  officeId,
  policy,
  domain,
  domainJoin,
}: {
  officeId: string;
  policy: InvitePolicy;
  /** The owner's company domain, when there is one to open the office to. */
  domain: string | null;
  domainJoin: DomainAccess;
}) {
  const t = useTranslations("office.settings");
  const { refresh } = useOfficeMaybe()!;
  const [value, setValue] = useState<InvitePolicy>(policy);
  const [access, setAccess] = useState<DomainAccess>(domainJoin);
  const [error, setError] = useState<string | null>(null);

  // Colleagues at the owner's company, finding the office by their email: they walk in unless an admin decides otherwise.
  const changeAccess = async (next: DomainAccess) => {
    const before = access;
    setAccess(next);
    setError(null);
    try {
      await api.updateOffice(officeId, { domainJoin: next });
      track("office_domain_join_changed", { to: next });
      await refresh();
    } catch (problem) {
      setAccess(before);
      setError(problem instanceof ApiError ? problem.message : t("wrong"));
    }
  };

  const change = async (next: InvitePolicy) => {
    const before = value;
    setValue(next);
    setError(null);
    try {
      await api.updateOffice(officeId, { invitePolicy: next });
      track("office_invite_policy_changed", { to: next });
      await refresh();
    } catch (problem) {
      setValue(before);
      setError(problem instanceof ApiError ? problem.message : t("wrong"));
    }
  };

  return (
    <Group title={t("inviting")}>
      <Row
        title={t("whoInvites")}
        control={
          <div className="w-44">
            <Select value={value} onValueChange={(next) => void change(next as InvitePolicy)}>
              <SelectTrigger className="h-9 bg-card text-[13px]" aria-label={t("whoInvites")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="everyone">{t("inviteEveryone")}</SelectItem>
                <SelectItem value="admins">{t("inviteAdmins")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        }
      />
      {domain && (
        <Row
          title={t("domainJoin", { domain })}
          control={
            <div className="w-44">
              <Select value={access} onValueChange={(next) => void changeAccess(next as DomainAccess)}>
                <SelectTrigger className="h-9 bg-card text-[13px]" aria-label={t("domainJoin", { domain })}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="open">{t("domainOpen")}</SelectItem>
                  <SelectItem value="ask">{t("domainAsk")}</SelectItem>
                  <SelectItem value="off">{t("domainOff")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          }
        />
      )}
      {error && <p className="px-(--row-x) pb-3 text-[12.5px] text-destructive">{error}</p>}
    </Group>
  );
}
