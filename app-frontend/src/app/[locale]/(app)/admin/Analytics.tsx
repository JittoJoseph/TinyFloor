"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown } from "web-shared/components/ui/icons";
import { Loader } from "@/components/motion/loader";
import { api, type AdminAnalytics } from "web-shared/lib/api";
import { cn } from "web-shared/lib/utils";
import { CALLS_SINCE, change, comingBack, dayName, FLOOR_SINCE, isQuiet, longDay, plural, shade, standingOf, sum, teamsOf, time, timeOrNone, type Range, type Team } from "./days";
import { Tell, Told } from "./Graph";
import { CARD, OfficeTile, Tab } from "./pieces";
import { Shades, Square, Telling } from "./Squares";
import { Against, BLUE, ORANGE, Ranges, UsageCard, useKept, useRange, type Measure } from "./Usage";
import type { View } from "./views";

/** What was read last and how far down the page was, so coming back from an office is where you left it. */
let kept: AdminAnalytics | null = null;
let keptAt = 0;

/**
 * How TinyFloor is used, over the last week, month or three months: time on
 * the floors and in calls, offices in use and accounts made, day by day; every
 * office with a square for each of its days, to see who comes every day and
 * who has gone quiet; whether new offices come back; and how far they get.
 * An office opens its page.
 */
export function Analytics({ open }: { open: (view: View, id: string) => void }) {
  const [data, setData] = useState(kept);
  const [failed, setFailed] = useState(false);
  const [range, setRange] = useRange();
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let current = true;
    api.adminAnalytics().then(
      (found) => {
        kept = found;
        if (current) setData(found);
      },
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, []);
  useLayoutEffect(() => {
    if (page.current) page.current.scrollTop = keptAt;
  }, []);
  const teams = useMemo(() => (data ? teamsOf(data) : []), [data]);

  return (
    <div ref={page} onScroll={(event) => (keptAt = event.currentTarget.scrollTop)} className="absolute inset-0 z-[60] overflow-y-auto bg-card">
      <div className="mx-auto w-full max-w-6xl px-4 pb-16 pt-6 sm:px-8 sm:pt-10">
        <header className="flex flex-wrap items-end gap-x-6 gap-y-4">
          <div className="me-auto">
            <h1 className="text-[24px] font-semibold tracking-tight">Analytics</h1>
            <p className="mt-0.5 text-[13px] text-muted-foreground">
              {data ? `${dayName(data.days[data.days.length - range])} to ${dayName(data.days[data.days.length - 1])}. ` : ""}Hours are added up across everyone, days are in UTC
            </p>
          </div>
          <Ranges range={range} onChange={setRange} className="max-sm:w-full" />
        </header>
        {data ? (
          <div className="mt-6 flex flex-col gap-4">
            <Totals data={data} teams={teams} range={range} />
            <Offices days={data.days} teams={teams} range={range} open={(id) => open("offices", id)} />
            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-stretch">
              <Returning days={data.days} teams={teams} />
              <Reached count={data.days.length} teams={teams} range={range} />
            </div>
          </div>
        ) : (
          <div className={cn(CARD, "mt-6 flex h-[470px] items-center justify-center text-[13px] text-muted-foreground")}>
            {failed ? "Couldn't read the numbers. Try again in a moment." : <Loader variant="dots" size={18} />}
          </div>
        )}
      </div>
    </div>
  );
}

function Totals({ data, teams, range }: { data: AdminAnalytics; teams: Team[]; range: Range }) {
  const { days, offices, lobby, accounts } = data;
  const timed = (key: "here" | "talking", label: string, counted: string): Measure => {
    const both = offices[key].map((minutes, day) => minutes + lobby[key][day]);
    const total = sum(both.slice(-range));
    const against = change(days, both, range, counted);
    return {
      key,
      label,
      unit: "time",
      value: total,
      note: <Against change={against} range={range} say={time} otherwise={`${time(total / range)} a day`} />,
      lines: [
        { key: "offices", label: "Offices", color: BLUE, days: offices[key] },
        { key: "lobby", label: "Lobby", color: ORANGE, days: lobby[key] },
      ],
      comparable: !!against,
    };
  };
  const usedIn = (from: number, to?: number) => teams.filter((team) => team.here.slice(from, to).some(Boolean)).length;
  const made = change(days, accounts, range);
  // Each office's own days go back three months, so there's a month before a month, but not three before three.
  const inUse = range === 90 ? null : { now: usedIn(-range - 1, -1), before: usedIn(-2 * range - 1, -range - 1) };
  const count = (value: number) => value.toLocaleString("en-US");
  return (
    <UsageCard
      name="all"
      days={days}
      range={range}
      measures={[
        timed("here", "On the floor", FLOOR_SINCE),
        timed("talking", "In calls", CALLS_SINCE),
        {
          key: "open",
          label: "Offices in use",
          unit: "count",
          value: usedIn(-range),
          note: <Against change={inUse} range={range} say={count} otherwise={`About ${Math.round(sum(offices.open.slice(-range)) / range)} on any day`} />,
          lines: [{ key: "open", label: "Offices in use", color: BLUE, days: offices.open }],
          comparable: range !== 90,
        },
        {
          key: "accounts",
          label: "New accounts",
          unit: "count",
          value: sum(accounts.slice(-range)),
          note: <Against change={made} range={range} say={count} otherwise="" />,
          lines: [{ key: "accounts", label: "New accounts", color: BLUE, days: accounts }],
          comparable: true,
        },
      ]}
    />
  );
}

// ---------- every office ----------

type Filter = "used" | "new" | "quiet";
type Sort = "days" | "here" | "talking";
const FEW = 10;

function Offices({ days, teams, range, open }: { days: string[]; teams: Team[]; range: Range; open: (id: string) => void }) {
  const [filter, setFilter] = useKept<Filter>("filter", "used");
  const [sort, setSort] = useKept<Sort>("sort", "here");
  const [all, setAll] = useKept("all offices", false);
  const count = days.length;
  const from = count - range;

  const lists = useMemo(() => {
    const rows = teams.map((team) => ({
      team,
      days: team.here.slice(from).filter(Boolean).length,
      here: sum(team.here.slice(from)),
      talking: sum(team.talking.slice(from)),
    }));
    const by = (list: typeof rows) => list.sort((a, b) => b[sort] - a[sort] || b.here - a.here || b.team.createdAt - a.team.createdAt);
    return { used: by(rows.filter((row) => row.here > 0)), new: by(rows.filter((row) => row.team.made >= from)), quiet: by(rows.filter((row) => isQuiet(row.team))) };
  }, [teams, from, sort]);
  const rows = lists[filter];

  // A square a day; over three months, a square a week, the last of them ending today.
  const weekly = range === 90;
  const squares = weekly
    ? Array.from({ length: 13 }, (_, week) => ({ from: Math.max(from, count - 91 + week * 7), to: count - 91 + week * 7 + 7 }))
    : Array.from({ length: range }, (_, day) => ({ from: from + day, to: from + day + 1 }));
  const named = squares.map((square, index) => (weekly ? index % 2 === 0 : range === 7 || (squares.length - 1 - index) % 7 === 0));

  const notes: Record<Filter, string> = {
    used: `A square for each ${weekly ? "week" : "day"}, darker the longer people were on the floor`,
    new: `Made in the last ${range} days`,
    quiet: "On the floor for less than half as long as the week before",
  };
  const columns = "md:grid-cols-[11rem_minmax(0,1fr)_3.5rem_4rem] lg:grid-cols-[13rem_minmax(0,1fr)_3rem_3.75rem_4rem]";
  const grid = { gridTemplateColumns: `repeat(${squares.length}, minmax(0, 1fr))` };

  return (
    <section className={cn(CARD, "p-4 sm:p-5")} style={{ "--c": BLUE } as React.CSSProperties}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div>
          <h2 className="text-[15px] font-semibold">Offices, {weekly ? "week by week" : "day by day"}</h2>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">{notes[filter]}</p>
        </div>
        <div role="tablist" aria-label="Which offices" className="flex rounded-full bg-muted p-1 max-sm:w-full">
          {(["used", "new", "quiet"] as const).map((one) => (
            <Tab key={one} active={one === filter} count={lists[one].length} onClick={() => setFilter(one)}>
              {{ used: "In use", new: "New", quiet: "Going quiet" }[one]}
            </Tab>
          ))}
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="py-14 text-center text-[13px] text-muted-foreground">{{ used: "No office was used.", new: "No office was made.", quiet: "None. Every office in use is keeping its pace." }[filter]}</p>
      ) : (
        <>
          <div className={cn("mt-5 hidden h-6 items-center gap-4 text-[11.5px] text-muted-foreground md:grid", columns)}>
            <span>Office</span>
            <span dir="ltr" className="grid gap-0.5" style={grid} aria-hidden>
              {squares.map((square, index) => (
                <span key={square.from} className={cn("flex w-full whitespace-nowrap", range !== 7 && index === squares.length - 1 && "justify-end", range !== 7 && index === squares.length - (weekly ? 3 : 8) && "max-lg:hidden")}>
                  {named[index] && dayName(days[square.from], range === 7 ? { weekday: "short" } : undefined)}
                </span>
              ))}
            </span>
            {([["days", "Days"], ["here", "Floor"], ["talking", "Calls"]] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={sort === key}
                onClick={() => setSort(key)}
                title={`Sort by ${{ days: "days used", here: "time on the floor", talking: "time in calls" }[key]}`}
                className={cn("flex cursor-pointer items-center justify-end gap-1 transition-colors hover:text-foreground", key === "days" && "max-lg:hidden", sort === key && "font-medium text-foreground")}
              >
                {sort === key && <ArrowDown className="size-3" />}
                {label}
              </button>
            ))}
          </div>
          <Telling
            opens
            className="-mx-2 max-md:mt-3"
            tell={(part) => {
              const team = teams.find((one) => one.id === part.closest<HTMLElement>("[data-office]")?.dataset.office);
              const square = squares[Number(part.dataset.at)];
              if (!team || !square) return null;
              const last = Math.min(square.to, count) - 1;
              return (
                <Told title={weekly ? `${dayName(days[square.from])} to ${dayName(days[last])}` : last === count - 1 ? `${longDay(days[last])}, so far` : longDay(days[last])}>
                  <Tell label="On the floor" value={timeOrNone(sum(team.here.slice(square.from, square.to)))} />
                  <Tell label="In calls" value={timeOrNone(sum(team.talking.slice(square.from, square.to)))} />
                  {weekly ? (
                    <Tell label="Days used" value={String(team.here.slice(square.from, square.to).filter(Boolean).length)} />
                  ) : team.people[last] > 0 ? (
                    <Tell label="People" value={String(team.people[last])} />
                  ) : (
                    team.peak[last] > 0 && <Tell label="Most at once" value={String(team.peak[last])} />
                  )}
                </Told>
              );
            }}
          >
            <ul>
              {rows.slice(0, all ? undefined : FEW).map(({ team, days: used, here, talking }) => {
                const standing = standingOf(team, days);
                return (
                  <li key={team.id}>
                    <button
                      type="button"
                      data-office={team.id}
                      onClick={() => open(team.id)}
                      aria-label={`${team.name}, ${standing.text}. Used on ${plural(used, "day")}, ${time(here)} on the floor, ${time(talking)} in calls`}
                      className={cn(
                        "squircle grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2.5 gap-y-2 rounded-[14px] px-2 py-2.5 text-start text-[13px] tabular-nums outline-none transition-colors hover:bg-foreground/[0.035] focus-visible:shadow-[inset_0_0_0_2px_var(--ui-ring)] md:gap-x-4 md:py-[7px]",
                        columns,
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <OfficeTile name={team.name} size={30} />
                        <span className="min-w-0">
                          <span className="block truncate text-[13.5px] font-medium leading-[1.3]">{team.name}</span>
                          <span className={cn("block truncate text-[11.5px] leading-[1.3]", standing.quiet ? "text-[color-mix(in_oklab,var(--ui-warn)_70%,var(--ui-foreground))]" : "text-muted-foreground")}>{standing.text}</span>
                        </span>
                      </span>
                      <span dir="ltr" className="grid gap-0.5 max-md:order-last max-md:col-span-3" style={grid}>
                        {squares.map((square, index) => (
                          <Square
                            key={square.from}
                            at={index}
                            // A week is as dark as its usual working day.
                            level={square.to - 1 < team.made ? null : shade(sum(team.here.slice(square.from, square.to)) / (weekly ? 5 : 1))}
                            className="h-[18px] md:h-[22px]"
                          />
                        ))}
                      </span>
                      <span className="hidden text-end lg:block">{used}</span>
                      <span className={cn("text-end", !talking && "max-md:col-span-2")}>{here ? time(here) : "–"}</span>
                      <span className={cn("text-end max-md:text-muted-foreground", !talking && "max-md:hidden")}>
                        {talking ? time(talking) : <span className="text-faint">–</span>}
                        {talking > 0 && <span className="md:hidden"> in calls</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Telling>
          <div className="mt-3 flex min-h-8 flex-wrap items-center justify-between gap-3">
            {rows.length > FEW ? (
              <button type="button" onClick={() => setAll(!all)} className="h-8 cursor-pointer rounded-full bg-muted px-3.5 text-[12.5px] font-medium transition-colors hover:bg-foreground/[0.08]">
                {all ? "Show fewer" : `Show all ${rows.length}`}
              </button>
            ) : (
              <span />
            )}
            <Shades />
          </div>
        </>
      )}
    </section>
  );
}

// ---------- new offices ----------

const WEEKS = 7;
const NTH = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh"];

/** Offices by the week they were made, and how many were used in each week of their life. */
function Returning({ days, teams }: { days: string[]; teams: Team[] }) {
  const { groups, old, back } = useMemo(() => comingBack(teams, days.length, 10, WEEKS), [teams, days.length]);
  // Coming back is rare, so the shades are spent on the small shares.
  const level = (part: number) => (part <= 0 ? 0 : 1 + [0.15, 0.3, 0.45].filter((step) => part >= step).length);
  return (
    <section className={cn(CARD, "flex flex-col p-4 sm:p-5")} style={{ "--c": BLUE } as React.CSSProperties}>
      <h2 className="text-[15px] font-semibold">Do new offices come back?</h2>
      <p className="mt-0.5 text-[12.5px] text-muted-foreground">
        {back} of {plural(old, "office")} were used again in their second week
      </p>
      <Telling
        className="-mx-[3px] mt-4 flex-1"
        tell={(part) => {
          const [row, week] = part.dataset.at!.split(":").map(Number);
          const { from, to, made, used } = groups[row];
          return (
            <Told title={`Made ${dayName(days[from])} to ${dayName(days[to])}`}>
              <Tell label={`Used in their ${NTH[week]} week${week === row ? ", so far" : ""}`} value={`${used[week]} of ${made}`} />
            </Told>
          );
        }}
      >
        <table className="w-full table-fixed border-separate border-spacing-[3px] text-[12px] tabular-nums">
          <thead className="text-muted-foreground">
            <tr>
              <th scope="col" className="w-[3.75rem] pb-1 text-start font-normal sm:w-[4.75rem]">Made</th>
              <th scope="col" className="w-11 pb-1 text-center font-normal sm:w-14">Offices</th>
              {NTH.map((nth, week) => (
                <th key={nth} scope="col" className="whitespace-nowrap pb-1 text-center font-normal">
                  <span className="max-sm:sr-only">Week </span>
                  {week + 1}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((group, row) => (
              <tr key={group.from}>
                <th scope="row" className="whitespace-nowrap text-start font-normal text-muted-foreground">{dayName(days[group.from])}</th>
                <td className="text-center">{group.made}</td>
                {group.used.map((used, week) =>
                  used === null || group.made === 0 ? (
                    <td key={week} />
                  ) : (
                    <td key={week} className="p-0">
                      {/* The first week is how it starts, so it stays plain; a week not over for all of them is dashed. */}
                      <span
                        data-at={`${row}:${week}`}
                        className={cn(
                          "flex h-7 items-center justify-center rounded-[6px]",
                          week === 0 ? "shadow-[inset_0_0_0_1px_var(--ui-border)]" : week === row ? "border border-dashed border-border-strong" : SHADED[level(used / group.made)],
                          used === 0 && "text-faint",
                        )}
                      >
                        {used}
                      </span>
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </Telling>
    </section>
  );
}

/** The squares' shades with ink that reads on each. */
const SHADED = [
  "bg-foreground/[0.055]",
  "bg-[color-mix(in_oklab,var(--c)_24%,var(--ui-background))]",
  "bg-[color-mix(in_oklab,var(--c)_48%,var(--ui-background))]",
  "bg-[color-mix(in_oklab,var(--c)_85%,black)] font-medium text-white",
  "bg-[color-mix(in_oklab,var(--c)_72%,black)] font-medium text-white",
];

/** Of the offices made in the days picked, how many did each of the things that make one stick. */
function Reached({ count, teams, range }: { count: number; teams: Team[]; range: Range }) {
  const made = teams.filter((team) => team.made >= count - range);
  const used = (team: Team) => team.here.filter(Boolean).length;
  const steps = [
    { label: "Used at all", count: made.filter((team) => used(team) > 0).length },
    { label: "Used on a second day", count: made.filter((team) => used(team) > 1).length },
    { label: "Someone else joined", count: made.filter((team) => team.members > 1).length },
    { label: "Had a call", count: made.filter((team) => team.talking.some(Boolean)).length },
    { label: "Used on five days or more", count: made.filter((team) => used(team) > 4).length },
    { label: "Paying", count: made.filter((team) => team.standing === "paying").length },
  ];
  return (
    <section className={cn(CARD, "flex flex-col p-4 sm:p-5")}>
      <h2 className="text-[15px] font-semibold">How far new offices get</h2>
      <p className="mt-0.5 text-[12.5px] text-muted-foreground">
        {plural(made.length, "office")} made in the last {range} days
      </p>
      <ul className="mt-5 flex flex-1 flex-col justify-between gap-4">
        {steps.map((step) => (
          <li key={step.label}>
            <p className="flex items-baseline gap-2 text-[13px]">
              <span className="me-auto">{step.label}</span>
              <span className="font-medium tabular-nums">{step.count}</span>
              <span className="w-9 text-end text-[12px] tabular-nums text-muted-foreground">{made.length ? Math.round((step.count / made.length) * 100) : 0}%</span>
            </p>
            <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-foreground/[0.055]">
              <span className="block h-full rounded-full transition-[width] duration-300 ease-out motion-reduce:transition-none" style={{ width: `${made.length ? (step.count / made.length) * 100 : 0}%`, background: BLUE }} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
