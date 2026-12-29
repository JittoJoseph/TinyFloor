"use client";

import { useEffect, useId, useState } from "react";
import { useLocale } from "next-intl";
import { AlertCircle, ChevronRight, DoorOpen, Inbox as InboxIcon, Refresh, TimerOff } from "web-shared/components/ui/icons";
import { IconButton } from "@/components/ui/IconButton";
import { Loader } from "@/components/motion/loader";
import { api, type AdminLive, type AdminSummary } from "web-shared/lib/api";
import { cn } from "web-shared/lib/utils";
import { CARD, Flag, hours, Live, OfficeTile, Pic, Pics, PlanBadge, Short, useCountryName } from "./pieces";
import { UsageChart } from "./UsageChart";
import type { View } from "./views";

/**
 * The team's home: who is around right now (each office with someone on its
 * floor, who, and the lobby), read again every 20 seconds while it's on
 * screen; then the numbers that say how it's going, each against the week
 * before where there's one to compare; sign-ups over a month; what needs
 * someone; how offices split across plans; the floors day by day; the offices used the most;
 * the newest people; and where people come from. Every office and person in
 * it opens their page. Revenue, refunds and history are in Creem's own dashboard.
 */
export function Overview({ summary, recount, open }: { summary: AdminSummary; recount: () => void; open: (view: View, id: string) => void }) {
  const locale = useLocale();
  const { counts, plans, signups } = summary;
  const [spinning, setSpinning] = useState(false);
  const [round, setRound] = useState(0);
  const live = useLive(round);
  const thisWeek = sum(signups.slice(-7));
  const lastWeek = sum(signups.slice(-14, -7));
  const paying = summary.standings.paying;

  return (
    <div className="absolute inset-0 z-[60] overflow-y-auto bg-card">
      <div className="mx-auto w-full max-w-6xl px-4 pb-16 pt-6 sm:px-8 sm:pt-10">
        <header className="flex items-center gap-3">
          <div className="me-auto">
            <h1 className="text-[24px] font-semibold tracking-tight">Home</h1>
            <p className="mt-0.5 text-[13px] text-muted-foreground">{new Date().toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" })}</p>
          </div>
          <IconButton
            label="Refresh"
            tone="soft"
            size="sm"
            icon={<Refresh className={cn(spinning && "animate-spin")} />}
            onClick={() => {
              setSpinning(true);
              recount();
              setRound((n) => n + 1);
              setTimeout(() => setSpinning(false), 700);
            }}
          />
        </header>

        <RightNow live={live} open={open} />

        {/* The headline numbers, in one band. */}
        <div className={cn(CARD, "mt-4 grid grid-cols-2 overflow-hidden md:grid-cols-5 [&>*]:border-border max-md:[&>*:nth-child(odd)]:border-e max-md:[&>*:nth-child(-n+4)]:border-b md:[&>*:not(:last-child)]:border-e")}>
          <Headline label="Accounts" value={counts.accounts} note={<Change up={counts.newWeek}>this week</Change>} />
          <Headline label="Sign-ups this week" value={thisWeek} note={<Versus now={thisWeek} before={lastWeek} />} />
          <Headline label="Around today" value={counts.activeDay} note={`${share(counts.activeDay, counts.accounts)} of accounts`} />
          <Headline label="Around this week" value={counts.activeWeek} note={`${share(counts.activeWeek, counts.accounts)} of accounts`} />
          <Headline label="Paying offices" value={paying} note={`of ${counts.offices.toLocaleString()} offices`} className="max-md:col-span-2" />
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <Card title="Sign-ups" note="Accounts made each day, the last 30 days" className="lg:col-span-2">
            <SignupChart days={signups} dates={summary.signupDays} />
          </Card>

          {/* Beside the chart: what needs someone, and how offices split across plans. */}
          <div className="flex flex-col gap-4">
            <Card title="Needs you">
              <Attention
                rows={[
                  { icon: <InboxIcon />, label: "Unread in the Inbox", count: counts.helpUnread, onClick: () => open("inbox", "") },
                  { icon: <AlertCircle />, label: "Card payments failed", count: plans.pastDue, tone: "danger", onClick: () => open("offices", "") },
                  { icon: <TimerOff />, label: "Plans ending", count: plans.ending, onClick: () => open("offices", "") },
                ]}
              />
            </Card>

            <Card title="Plans" note={`${counts.offices.toLocaleString()} offices`}>
              <Plans offices={counts.offices} standings={summary.standings} />
            </Card>
          </div>

          <Card title="Day by day" note="Hours are added up across everyone. Days are in UTC." className="lg:col-span-3">
            <UsageChart />
          </Card>

          <Card title="Most used offices" note="The last 30 days, hours added up across everyone" className="lg:col-span-2">
            <Busiest offices={summary.busiest} open={(id) => open("offices", id)} />
          </Card>

          <Card title="Newest people">
            <ul className="-mx-2 flex flex-col">
              {summary.newest.map((person) => (
                <li key={person.id}>
                  <button
                    type="button"
                    onClick={() => open("people", person.id)}
                    className="squircle flex w-full cursor-pointer items-center gap-3 rounded-[14px] px-2 py-2 text-start transition-colors hover:bg-foreground/[0.035]"
                  >
                    <Pic id={person.id} name={person.displayName} face={person.face} size={32} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-medium">{person.displayName}</span>
                      <span className="block truncate text-[12px] text-muted-foreground">{person.email}</span>
                    </span>
                    {person.country && <Flag code={person.country} />}
                    <span className="w-10 text-end text-[11.5px] text-faint">
                      <Short at={person.createdAt} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>

          <Card title="Where people come from" note="By the country of their last sign-in, accounts and guests" className="lg:col-span-3">
            <Countries countries={summary.countries} total={counts.accounts + counts.guests} />
          </Card>
        </div>
      </div>
    </div>
  );
}

/** Who's around now, read when asked (`round`) and every 20 seconds while the page is on screen. */
function useLive(round: number) {
  const [live, setLive] = useState<AdminLive | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    const read = () =>
      api.adminLive().then(
        (found) => {
          if (!current) return;
          setLive(found);
          setFailed(false);
        },
        () => current && setFailed(true),
      );
    void read();
    const timer = setInterval(() => document.visibilityState === "visible" && void read(), LIVE_EVERY_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [round]);
  return failed && !live ? ("failed" as const) : live;
}

const LIVE_EVERY_MS = 20_000;

/**
 * Right now, at the top: how many are on a floor and in how many offices,
 * then each of those offices as a card with who's there, the busiest first;
 * the lobby last, with whoever is trying TinyFloor.
 */
function RightNow({ live, open }: { live: AdminLive | "failed" | null; open: (view: View, id: string) => void }) {
  if (live === null) {
    return (
      <section className={cn(CARD, "mt-6 flex h-40 items-center justify-center text-muted-foreground")}>
        <Loader variant="dots" size={18} />
      </section>
    );
  }
  if (live === "failed") {
    return <section className={cn(CARD, "mt-6 px-5 py-8 text-center text-[13px] text-muted-foreground")}>Couldn&apos;t read who&apos;s around.</section>;
  }
  const onFloors = sum(live.offices.map((office) => office.here));
  const lobby = live.lobby;
  const shown = live.offices.slice(0, 11);

  return (
    <section className={cn(CARD, "mt-6 p-4 sm:p-5")}>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2 px-1">
        <div className="me-auto">
          <h2 className="text-[15px] font-semibold">Right now</h2>
          <p className="mt-2 flex items-baseline gap-2">
            <span className="text-[32px] font-semibold leading-none tabular-nums tracking-tight">{onFloors + lobby.here}</span>
            <span className="text-[14px] text-muted-foreground">{onFloors + lobby.here === 1 ? "person around" : "people around"}</span>
          </p>
        </div>
        <dl className="grid w-full grid-cols-2 gap-x-6 gap-y-3 text-[13px] sm:flex sm:w-auto">
          <Stat label="Offices" value={live.offices.length} />
          <Stat label="On floors" value={onFloors} />
          <Stat label="In the lobby" value={lobby.here} />
          <Stat label="Agents working" value={live.agentsWorking} />
        </dl>
      </div>

      {live.offices.length === 0 && lobby.here === 0 ? (
        <p className="mt-5 squircle rounded-[16px] bg-foreground/[0.03] px-4 py-6 text-center text-[13px] text-muted-foreground">Nobody is on a floor right now.</p>
      ) : (
        <ul className="mt-5 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((office) => (
            <li key={office.id}>
              <button
                type="button"
                onClick={() => open("offices", office.id)}
                className="squircle flex h-full w-full cursor-pointer flex-col gap-3 rounded-[18px] bg-foreground/[0.03] p-3.5 text-start transition-colors hover:bg-foreground/[0.055]"
              >
                <span className="flex w-full items-center gap-3">
                  <OfficeTile name={office.name} size={34} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{office.name}</span>
                      <PlanBadge office={office} />
                    </span>
                    <span className="mt-0.5 block truncate whitespace-nowrap text-[12px] text-muted-foreground">
                      <Live>{office.here} here</Live>
                      <span className="text-faint"> · {office.members === 1 ? "1 member" : `${office.members} members`}</span>
                    </span>
                  </span>
                </span>
                <People people={office.people.map((one) => ({ id: one.id, name: one.name, face: one.face ?? null }))} count={office.here} />
              </button>
            </li>
          ))}
          {live.offices.length > shown.length && (
            <li className="squircle flex items-center justify-center rounded-[18px] border border-dashed border-border p-3.5 text-[13px] text-muted-foreground">
              {live.offices.length - shown.length} more offices
            </li>
          )}
          {lobby.here > 0 && (
            <li className="squircle flex flex-col gap-3 rounded-[18px] border border-border p-3.5">
              <span className="flex w-full items-center gap-3">
                <span className="squircle flex size-[34px] shrink-0 items-center justify-center rounded-[10px] bg-foreground/[0.07] text-muted-foreground [&_svg]:size-4">
                  <DoorOpen />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium">Lobby</span>
                  <span className="mt-0.5 block text-[12px] text-muted-foreground">
                    <Live>{lobby.here} here</Live>
                    <span className="text-faint"> · trying TinyFloor</span>
                  </span>
                </span>
              </span>
              <People people={lobby.people} count={lobby.here} />
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <dt className="whitespace-nowrap text-[12px] text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-[17px] font-semibold tabular-nums">{value.toLocaleString()}</dd>
    </div>
  );
}

/** Who's on a floor: their pictures and, while there are only a few, their first names. */
function People({ people, count }: { people: Array<{ id: string; name: string; face: string | null }>; count: number }) {
  if (people.length === 0) return null;
  const names = people.slice(0, 3).map((one) => one.name.split(" ")[0]);
  const rest = count - names.length;
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <Pics people={people} count={count} size={26} max={6} ring="var(--ui-card)" />
      {people.length <= 3 && <span className="min-w-0 truncate text-[12.5px] text-muted-foreground">{names.join(", ")}{rest > 0 ? ` and ${rest} more` : ""}</span>}
    </span>
  );
}

const sum = (numbers: number[]) => numbers.reduce((total, one) => total + one, 0);
const share = (part: number, whole: number) => `${whole ? Math.round((part / whole) * 100) : 0}%`;

// ---------- pieces of the dashboard ----------

function Headline({ label, value, note, className }: { label: string; value: number; note: React.ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0 px-4 py-4 sm:px-5", className)}>
      <p className="truncate text-[12.5px] text-muted-foreground">{label}</p>
      <p className="mt-2 text-[26px] font-semibold leading-none tabular-nums tracking-tight">{value.toLocaleString()}</p>
      <p className="mt-2 truncate text-[12px] text-faint">{note}</p>
    </div>
  );
}

/** A number gained, in green with its sign. */
function Change({ up, children }: { up: number; children: React.ReactNode }) {
  return (
    <>
      <span className={cn("font-medium tabular-nums", up > 0 ? "text-ok" : "text-muted-foreground")}>+{up.toLocaleString()}</span> {children}
    </>
  );
}

/** This week against the last: up in green, down in red, by how much. */
function Versus({ now, before }: { now: number; before: number }) {
  if (!before) return <>{now ? "none the week before" : "none either week"}</>;
  const change = Math.round(((now - before) / before) * 100);
  return (
    <>
      <span className={cn("font-medium tabular-nums", change > 0 ? "text-ok" : change < 0 ? "text-destructive" : "text-muted-foreground")}>
        {change > 0 ? "+" : ""}
        {change}%
      </span>{" "}
      on last week
    </>
  );
}

function Card({ title, note, className, children }: { title: string; note?: string; className?: string; children: React.ReactNode }) {
  return (
    <section className={cn(CARD, "flex min-w-0 flex-col p-4 sm:p-5", className)}>
      <h2 className="text-[15px] font-semibold">{title}</h2>
      {note && <p className="mt-0.5 text-[12.5px] text-muted-foreground">{note}</p>}
      <div className="mt-4 flex flex-1 flex-col">{children}</div>
    </section>
  );
}

/**
 * Sign-ups a day as a line over the month, the area under it shaded: where
 * the pointer is, that day and its count. Grid lines at a third and two
 * thirds of the busiest day.
 */
function SignupChart({ days, dates }: { days: number[]; dates: string[] }) {
  const locale = useLocale();
  const gradient = useId();
  const [hover, setHover] = useState<number | null>(null);
  const top = Math.max(3, ...days);
  const [w, h] = [600, 180];
  const x = (index: number) => (index / Math.max(1, days.length - 1)) * w;
  const y = (count: number) => h - (count / top) * (h - 12) - 2;
  const points = days.map((count, index) => [x(index), y(count)] as const);
  // A gentle curve through the days: each corner rounded at the midpoints between them.
  const line = points.reduce((path, [px, py], index) => {
    if (index === 0) return `M${px},${py}`;
    const [qx, qy] = points[index - 1];
    return `${path} Q${qx},${qy} ${(qx + px) / 2},${(qy + py) / 2}`;
  }, "") + ` L${points.at(-1)![0]},${points.at(-1)![1]}`;
  const label = (index: number) => new Date(`${dates[index]}T12:00:00Z`).toLocaleDateString(locale, { month: "short", day: "numeric", timeZone: "UTC" });
  const total = sum(days);

  return (
    <div className="flex flex-1 flex-col">
      <p className="mb-3 flex items-baseline gap-2">
        <span className="text-[24px] font-semibold tabular-nums tracking-tight">{hover === null ? total : days[hover]}</span>
        <span className="text-[12.5px] text-muted-foreground">{hover === null ? "in 30 days" : label(hover)}</span>
      </p>
      {/* As tall as the card beside it lets it be. */}
      <div className="relative min-h-44 flex-1" onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden>
          <defs>
            <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--ui-foreground)" stopOpacity="0.16" />
              <stop offset="100%" stopColor="var(--ui-foreground)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[1 / 3, 2 / 3, 1].map((part) => (
            <line key={part} x1="0" x2={w} y1={y(top * part)} y2={y(top * part)} stroke="var(--ui-border)" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
          ))}
          <line x1="0" x2={w} y1={y(0)} y2={y(0)} stroke="var(--ui-border-strong)" vectorEffect="non-scaling-stroke" />
          <path d={`${line} L${w},${h} L0,${h} Z`} fill={`url(#${gradient})`} />
          <path d={line} fill="none" stroke="var(--ui-foreground)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1="0" y2={h} stroke="var(--ui-border-strong)" vectorEffect="non-scaling-stroke" />}
        </svg>
        {hover !== null && (
          <span
            className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-foreground"
            style={{ left: `${(x(hover) / w) * 100}%`, top: `${(y(days[hover]) / h) * 100}%` }}
          />
        )}
        {/* A strip a day, for the pointer to find. */}
        <div className="absolute inset-0 flex">
          {days.map((count, index) => (
            <div key={index} className="h-full flex-1" onMouseEnter={() => setHover(index)} title={`${label(index)}: ${count}`} />
          ))}
        </div>
        <span className="absolute end-0 top-0 -translate-y-1/2 text-[10.5px] tabular-nums text-faint">{top}</span>
      </div>
      <div className="mt-2 flex justify-between text-[11.5px] tabular-nums text-faint">
        <span>{label(0)}</span>
        <span>{label(Math.floor(days.length / 2))}</span>
        <span>{label(days.length - 1)}</span>
      </div>
    </div>
  );
}

/** What needs someone: each a count and the way to it; quiet when it's nothing. */
function Attention({ rows }: { rows: Array<{ icon: React.ReactNode; label: string; count: number; tone?: "danger"; onClick: () => void }> }) {
  const any = rows.some((row) => row.count > 0);
  return (
    <div className="flex h-full flex-col">
      <ul className="-mx-2 flex flex-col gap-0.5">
        {rows.map((row) => (
          <li key={row.label}>
            <button
              type="button"
              onClick={row.onClick}
              className="squircle flex w-full cursor-pointer items-center gap-3 rounded-[14px] px-2 py-2.5 text-start transition-colors hover:bg-foreground/[0.035]"
            >
              <span
                className={cn(
                  "squircle flex size-8 shrink-0 items-center justify-center rounded-[10px] [&_svg]:size-4",
                  row.count > 0 ? (row.tone === "danger" ? "bg-destructive/10 text-destructive" : "bg-foreground text-background") : "bg-muted text-faint",
                )}
              >
                {row.icon}
              </span>
              <span className={cn("flex-1 text-[13px]", row.count > 0 ? "font-medium" : "text-muted-foreground")}>{row.label}</span>
              <span className={cn("text-[14px] font-semibold tabular-nums", row.count > 0 ? "" : "text-faint")}>{row.count}</span>
              <ChevronRight className="size-3.5 text-faint rtl:rotate-180" />
            </button>
          </li>
        ))}
      </ul>
      {!any && <p className="mt-auto pt-4 text-[12.5px] text-muted-foreground">Nothing waiting. All caught up.</p>}
    </div>
  );
}

/** The offices used the most over the last 30 days: hours on the floor, the darker part of the bar in calls and meetings. */
function Busiest({ offices, open }: { offices: AdminSummary["busiest"]; open: (id: string) => void }) {
  if (offices.length === 0) return <p className="py-8 text-center text-[13px] text-muted-foreground">No office used in the last 30 days.</p>;
  const top = Math.max(1, ...offices.map((one) => one.here));
  return (
    <ul className="-mx-2 flex flex-col">
      {offices.map((office) => (
        <li key={office.id}>
          <button
            type="button"
            onClick={() => open(office.id)}
            className="squircle grid w-full cursor-pointer grid-cols-[auto_minmax(0,1fr)_5.5rem] sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.2fr)_5.5rem] items-center gap-3 rounded-[14px] px-2 py-2 text-start transition-colors hover:bg-foreground/[0.035]"
          >
            <OfficeTile name={office.name} size={32} />
            <span className="min-w-0">
              <span className="flex items-center gap-1.5">
                <span className="truncate text-[13px] font-medium">{office.name}</span>
                <PlanBadge office={office} />
              </span>
              <span className="block text-[12px] text-muted-foreground">{office.members === 1 ? "1 person" : `${office.members} people`}, used {office.days === 1 ? "1 day" : `${office.days} days`}</span>
            </span>
            <span className="relative hidden h-1.5 overflow-hidden rounded-full bg-muted sm:block">
              <span className="absolute inset-y-0 start-0 rounded-full bg-foreground/30" style={{ width: `${(office.here / top) * 100}%` }} />
              <span className="absolute inset-y-0 start-0 rounded-full bg-foreground/80" style={{ width: `${(Math.min(office.talking, office.here) / top) * 100}%` }} />
            </span>
            <span className="text-end">
              <span className="block text-[13px] font-medium tabular-nums">{hours(office.here * 60)} h</span>
              <span className="block whitespace-nowrap text-[11.5px] tabular-nums text-muted-foreground">{hours(office.talking * 60)} h in calls</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Offices by how they have their plan: paying, on the trial, given one by hand, or free, as one bar and a legend. */
function Plans({ offices, standings }: { offices: number; standings: AdminSummary["standings"] }) {
  // Given Pro only while some office has it.
  const parts = [
    { label: "Paying", count: standings.paying, color: "bg-foreground" },
    { label: "On the trial", count: standings.trial, color: "bg-warn" },
    ...(standings.given ? [{ label: "Given Pro", count: standings.given, color: "bg-ok" }] : []),
    { label: "Free", count: standings.free, color: "bg-foreground/15" },
  ];
  return (
    <div>
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full">
        {parts.map((part) => part.count > 0 && <span key={part.label} className={part.color} style={{ flexGrow: part.count }} />)}
      </div>
      <ul className="mt-4 flex flex-col gap-2.5">
        {parts.map((part) => (
          <li key={part.label} className="flex items-center gap-2.5 text-[13px]">
            <span className={cn("size-2.5 rounded-[3px]", part.color)} />
            <span className="flex-1">{part.label}</span>
            <span className="font-medium tabular-nums">{part.count.toLocaleString()}</span>
            <span className="w-10 text-end tabular-nums text-faint">{share(part.count, offices)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The top countries, in columns on a wide screen: a flag, a name, a bar against the first, a count and its share. */
function Countries({ countries, total }: { countries: AdminSummary["countries"]; total: number }) {
  if (countries.length === 0) return <p className="py-8 text-center text-[13px] text-muted-foreground">No countries yet.</p>;
  const top = Math.max(1, ...countries.map((one) => one.people));
  return (
    <ul className="grid gap-x-8 gap-y-2.5 sm:grid-cols-2 xl:grid-cols-3">
      {countries.slice(0, 12).map((one) => (
        <CountryRow key={one.country} code={one.country} people={one.people} bar={one.people / top} share={share(one.people, total)} />
      ))}
    </ul>
  );
}

function CountryRow({ code, people, bar, share: part }: { code: string; people: number; bar: number; share: string }) {
  const name = useCountryName(code);
  return (
    <li className="grid grid-cols-[1.25rem_minmax(0,1fr)_minmax(0,0.8fr)_2.25rem_2.5rem] items-center gap-2.5 text-[13px]">
      <Flag code={code} />
      <span className="truncate">{name}</span>
      <span className="h-1.5 rounded-full bg-muted">
        <span className="block h-full rounded-full bg-foreground/60" style={{ width: `${bar * 100}%` }} />
      </span>
      <span className="text-end font-medium tabular-nums">{people}</span>
      <span className="text-end tabular-nums text-faint">{part}</span>
    </li>
  );
}
