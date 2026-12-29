"use client";

import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { Loader } from "@/components/motion/loader";
import { api, type AdminUsage } from "web-shared/lib/api";
import { cn } from "web-shared/lib/utils";
import { Tab } from "./pieces";

type Key = "talking" | "here" | "people" | "open" | "peak";
interface Measure {
  key: Key;
  label: string;
  /** What the days shown come to: hours added up, people and offices on a usual day, or the busiest day. */
  total: "sum" | "average" | "most";
  /** The first whole day it was counted, where that's recent. */
  from?: string;
}

const TALKING: Measure = { key: "talking", label: "Calls and meetings", total: "sum" };
const HERE: Measure = { key: "here", label: "On the floor", total: "sum" };
const PEOPLE: Measure = { key: "people", label: "People", total: "average", from: "2026-12-30" };
const OPEN: Measure = { key: "open", label: "Offices in use", total: "average" };
const PEAK: Measure = { key: "peak", label: "Peak", total: "most" };

const RANGES = [7, 30] as const;

/** Offices and the lobby, each its own colour in both themes. */
const SERIES = [
  { key: "offices", label: "Offices", color: "text-[#257de0] dark:text-[#338ced]" },
  { key: "lobby", label: "Lobby", color: "text-[#f47230] dark:text-[#e76624]" },
] as const;

/**
 * The floors day by day, a point for each day over the last week or month:
 * hours in calls and meetings, hours on the floor at all, and how many people
 * came. Every office against the lobby, with how many offices were in use;
 * or one floor alone (an `office`, or the lobby), with the most people at once.
 */
export function UsageChart({ office, lobby = false }: { office?: string; lobby?: boolean }) {
  const [usage, setUsage] = useState<AdminUsage | "failed" | null>(null);
  const [range, setRange] = useState<(typeof RANGES)[number]>(30);
  const [measure, setMeasure] = useState<Measure>(TALKING);
  useEffect(() => {
    let current = true;
    api.adminUsage(office).then(
      (found) => current && setUsage(found),
      () => current && setUsage("failed"),
    );
    return () => {
      current = false;
    };
  }, [office]);

  if (usage === "failed") return <p className="py-10 text-center text-[13px] text-muted-foreground">Couldn&apos;t read the days.</p>;
  if (!usage)
    return (
      <div className="flex h-64 items-center justify-center text-muted-foreground">
        <Loader variant="dots" size={18} />
      </div>
    );

  const alone = !!office || lobby;
  const measures = [TALKING, HERE, PEOPLE, alone ? PEAK : OPEN];
  const shown = SERIES.filter((one) => (one.key === "lobby" ? (lobby || !alone) && measure !== OPEN : !lobby));
  const series = shown.map((one) => {
    const all = usage[one.key][measure.key].map((value, index) =>
      measure.from && usage.days[index] < measure.from ? null : measure.total === "sum" ? value / 60 : value,
    );
    return { ...one, days: all.slice(-range), ...sumUp(all, range, measure) };
  });
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="What to show" className="flex max-w-full overflow-x-auto rounded-full bg-muted p-1 [scrollbar-width:none]">
          {measures.map((one) => (
            <Tab key={one.key} active={one === measure} onClick={() => setMeasure(one)}>
              {one.label}
            </Tab>
          ))}
        </div>
        <div role="tablist" aria-label="How far back" className="ms-auto flex rounded-full bg-muted p-1">
          {RANGES.map((days) => (
            <Tab key={days} active={days === range} onClick={() => setRange(days)}>
              {days} days
            </Tab>
          ))}
        </div>
      </div>
      <Days series={series} dates={usage.days.slice(-range)} measure={measure} />
    </div>
  );
}

type Line = (typeof SERIES)[number] & { days: Array<number | null>; total: number | null; now: number | null; before: number | null };

/**
 * What the days shown come to, and how that compares with as many days before
 * them. Today isn't over, so it's left out of the comparison and of a usual day.
 */
function sumUp(all: Array<number | null>, range: number, { total }: Measure): Pick<Line, "total" | "now" | "before"> {
  const come = (days: Array<number | null>) => {
    const counted = days.filter((value) => value !== null);
    if (counted.length === 0) return null;
    const sum = counted.reduce((so, value) => so + value, 0);
    return total === "sum" ? sum : total === "average" ? sum / counted.length : Math.max(...counted);
  };
  const full = all.slice(-range - 1, -1);
  const before = all.slice(-2 * range - 1, -range - 1);
  const now = come(full);
  return {
    total: total === "average" ? (now ?? come(all.slice(-1))) : come(all.slice(-range)),
    now,
    before: before.includes(null) ? null : come(before),
  };
}

function Days({ series, dates, measure }: { series: Line[]; dates: string[]; measure: Measure }) {
  const locale = useLocale();
  const [at, setAt] = useState<number | null>(null);
  const day = (index: number, weekday = false) =>
    new Date(`${dates[index]}T12:00:00Z`).toLocaleDateString(locale, { ...(weekday ? { weekday: "short" } : {}), month: "short", day: "numeric", timeZone: "UTC" });
  const say = (value: number | null) =>
    value === null ? "–" : `${value.toLocaleString(locale, { maximumFractionDigits: value < 10 ? 1 : 0 })}${measure.total === "sum" ? " h" : ""}`;
  const most = Math.max(1, ...series.flatMap((one) => one.days.map((value) => value ?? 0)));
  const step = niceStep(most / 3);
  const top = step * Math.ceil(most / step);
  const x = (index: number) => (index / Math.max(1, dates.length - 1)) * 100;
  const y = (value: number) => 100 - (value / top) * 100;
  const last = dates.length - 1;
  const labels = dates.length <= 7 ? dates.map((_, index) => index) : [0, 1, 2, 3, 4].map((part) => Math.round((part / 4) * last));
  const move = (to: number) => setAt(Math.min(last, Math.max(0, to)));

  return (
    <div>
      {/* The key to the lines, with what each one's days come to. */}
      <ul className="flex flex-wrap gap-x-8 gap-y-3">
        {series.map((one) => (
          <li key={one.key}>
            <p className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
              <span className={cn("h-0.5 w-3.5 rounded-full bg-current", one.color)} />
              {series.length > 1 ? `${one.label}, ${TOTALS[measure.total].toLowerCase()}` : TOTALS[measure.total]}
            </p>
            <p className="mt-1 flex items-baseline gap-2">
              <span className="text-[22px] font-semibold leading-none tabular-nums tracking-tight">{say(one.total)}</span>
              <Against now={one.now} before={one.before} days={dates.length} say={say} />
            </p>
          </li>
        ))}
      </ul>
      {measure.from && dates[0] < measure.from && (
        <p className="mt-2 text-[12px] text-muted-foreground">
          Counted since {new Date(`${measure.from}T12:00:00Z`).toLocaleDateString(locale, { month: "long", day: "numeric", timeZone: "UTC" })}.
        </p>
      )}

      <div className="mt-5 flex">
        <div
          className="relative h-52 min-w-0 flex-1 cursor-crosshair rounded-[6px] outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
          tabIndex={0}
          role="img"
          aria-label={`${measure.label}, ${day(0)} to ${day(last)}`}
          onPointerMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            move(Math.round(((event.clientX - box.left) / box.width) * last));
          }}
          onPointerLeave={() => setAt(null)}
          onFocus={() => setAt((now) => now ?? last)}
          onBlur={() => setAt(null)}
          onKeyDown={(event) => {
            const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
            if (!by) return;
            event.preventDefault();
            move((at ?? last) + by);
          }}
          dir="ltr"
        >
          {Array.from({ length: Math.round(top / step) + 1 }, (_, index) => index * step).map((value) => (
            <span key={value} className={cn("absolute inset-x-0 h-px", value ? "bg-border" : "bg-border-strong")} style={{ top: `${y(value)}%` }} />
          ))}
          {at !== null && <span className="absolute inset-y-0 w-px bg-border-strong" style={{ left: `${x(at)}%` }} />}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden>
            {/* Dotted to today, which isn't over. */}
            {series.flatMap((one) => {
              const points = one.days.map((value, index) => (value === null ? null : `${x(index)},${y(value)}`));
              return [points.slice(0, -1), points.slice(-2)].map((part, today) => (
                <polyline
                  key={`${one.key}${today}`}
                  points={part.filter(Boolean).join(" ")}
                  className={one.color}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeDasharray={today ? "1 5" : undefined}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              ));
            })}
          </svg>
          {/* A point for each day. */}
          {series.map((one) =>
            one.days.map(
              (value, index) =>
                value !== null && (
                  <span
                    key={`${one.key}${index}`}
                    className={cn("absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-current ring-2 ring-background", index === at ? "size-2.5" : "size-2", one.color)}
                    style={{ left: `${x(index)}%`, top: `${y(value)}%` }}
                  />
                ),
            ),
          )}
          {at !== null && (
            <div
              className={cn(
                "squircle pointer-events-none absolute top-0 z-10 min-w-36 rounded-[14px] border border-border bg-popover px-3 py-2.5 shadow-lg",
                x(at) > 50 ? "-translate-x-[calc(100%+12px)]" : "translate-x-3",
              )}
              style={{ left: `${x(at)}%` }}
            >
              <p className="text-[12px] text-muted-foreground">
                {day(at, true)}
                {at === last && ", so far"}
              </p>
              {series.map((one) => (
                <p key={one.key} className="mt-1.5 flex items-center gap-2 text-[13px]">
                  <span className={cn("h-0.5 w-3 rounded-full bg-current", one.color)} />
                  <span className="font-semibold tabular-nums">{say(one.days[at])}</span>
                  {series.length > 1 && <span className="text-muted-foreground">{one.label}</span>}
                </p>
              ))}
            </div>
          )}
        </div>
        <div className="relative w-9 shrink-0 text-end text-[11px] tabular-nums text-faint" aria-hidden>
          {Array.from({ length: Math.round(top / step) + 1 }, (_, index) => index * step).map((value) => (
            <span key={value} className="absolute end-0 -translate-y-1/2" style={{ top: `${y(value)}%` }}>
              {value.toLocaleString(locale)}
            </span>
          ))}
        </div>
      </div>
      <div className="relative me-9 mt-3 h-4 text-[11.5px] tabular-nums text-faint" dir="ltr" aria-hidden>
        {labels.map((index) => (
          <span
            key={index}
            className={cn("absolute whitespace-nowrap", index === 0 ? "" : index === last ? "-translate-x-full" : "-translate-x-1/2")}
            style={{ left: `${x(index)}%` }}
          >
            {day(index)}
          </span>
        ))}
      </div>

      <table className="sr-only">
        <caption>{measure.label}</caption>
        <thead>
          <tr>
            <th>Day</th>
            {series.map((one) => (
              <th key={one.key}>{one.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {dates.map((date, index) => (
            <tr key={date}>
              <td>{day(index)}</td>
              {series.map((one) => (
                <td key={one.key}>{say(one.days[index])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const TOTALS = { sum: "In all", average: "On a usual day", most: "On the busiest day" } as const;

/** Against the days before: by how much, or from what where that was next to nothing and a percentage says little. */
function Against({ now, before, days, say }: { now: number | null; before: number | null; days: number; say: (value: number) => string }) {
  if (now === null || before === null || (!now && !before)) return null;
  const change = before ? Math.round(((now - before) / before) * 100) : Infinity;
  return (
    <span className="text-[12px] text-faint">
      {change > 500 ? (
        <>
          <span className="font-medium text-ok">Up</span> from {say(before)}
        </>
      ) : (
        <span className={cn("font-medium tabular-nums", change > 0 ? "text-ok" : change < 0 ? "text-destructive" : "text-muted-foreground")}>
          {change > 0 ? "+" : ""}
          {change}%
        </span>
      )}{" "}
      {change > 500 ? "in" : "on"} the {days} days before
    </span>
  );
}

/** The round number (1, 2 or 5, times ten) at or above this, for grid lines that read easily. */
function niceStep(rough: number): number {
  const ten = 10 ** Math.floor(Math.log10(Math.max(1, rough)));
  return [1, 2, 5, 10].map((by) => by * ten).find((step) => step >= rough) ?? 10 * ten;
}
