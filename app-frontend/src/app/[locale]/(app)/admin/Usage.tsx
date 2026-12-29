"use client";

import { useEffect, useState } from "react";
import { Loader } from "@/components/motion/loader";
import { api, type AdminUsage } from "web-shared/lib/api";
import { cn } from "web-shared/lib/utils";
import { CALLS_SINCE, change, FLOOR_SINCE, RANGES, sum, time, timeParts, type Change, type Range } from "./days";
import { Graph, type Line } from "./Graph";
import { CARD, Section, Tab } from "./pieces";
import { Calendar } from "./Squares";

/** Offices and the lobby, each its own colour, clear of each other to every eye and on both themes. */
export const BLUE = "#3b86ea";
export const ORANGE = "#e8692c";

/** Something picked, kept while the admin is open: opening an office and coming back finds the page as it was. */
const picks = new Map<string, unknown>();
export function useKept<T>(name: string, first: T) {
  const [value, setValue] = useState<T>(() => (picks.has(name) ? (picks.get(name) as T) : first));
  return [
    value,
    (to: T) => {
      picks.set(name, to);
      setValue(to);
    },
  ] as const;
}

/** How far back, the same from one page to the next. */
export const useRange = () => useKept<Range>("range", 30);

export function Ranges({ range, onChange, className }: { range: Range; onChange: (range: Range) => void; className?: string }) {
  return (
    <div role="tablist" aria-label="How far back" className={cn("flex rounded-full bg-muted p-1", className)}>
      {RANGES.map((days) => (
        <Tab key={days} active={days === range} onClick={() => onChange(days)}>
          {days} days
        </Tab>
      ))}
    </div>
  );
}

export interface Measure {
  key: string;
  label: string;
  /** Minutes, or a count of something. */
  unit: "time" | "count";
  value: number;
  note: React.ReactNode;
  /** Every day there is, however many are shown. */
  lines: Line[];
  /** The days before can be drawn behind: they were all counted. */
  comparable: boolean;
}

/**
 * The numbers for the days picked, each the tab of its own graph under them.
 * With two lines each can be put away; a line on its own has the days before
 * behind it.
 */
export function UsageCard({ name, days, range, measures }: { name: string; days: string[]; range: Range; measures: Measure[] }) {
  const [key, setKey] = useKept(`measure ${name}`, measures[0].key);
  const [away, setAway] = useState<string | null>(null);
  const measure = measures.find((one) => one.key === key) ?? measures[0];
  const { lines, unit } = measure;
  const say = (value: number) => (unit === "time" ? time(value * 60) : value.toLocaleString("en-US"));
  const scale = (values: number[]) => (unit === "time" ? values.map((minutes) => minutes / 60) : values);
  const shown = lines.length > 1 ? lines.filter((line) => line.key !== away) : lines;
  const behind = shown.length === 1 && measure.comparable && days.length >= 2 * range;
  // One line and nothing behind it needs no key; but a card that has one keeps its place for it, so it never jumps.
  const legend = measures.some((one) => one.lines.length > 1 || (one.comparable && days.length >= 2 * range));

  return (
    <section className={cn(CARD, "@container overflow-hidden")}>
      <div role="tablist" aria-label="What to show" className={cn("grid border-b border-border", measures.length === 3 ? "grid-cols-3" : "grid-cols-2 @2xl:grid-cols-4")}>
        {measures.map((one, index) => (
          <MeasureTab
            key={one.key}
            measure={one}
            active={one === measure}
            onClick={() => setKey(one.key)}
            className={measures.length === 3 ? (index < 2 ? "border-e" : "") : cn(index % 2 === 0 && "border-e", index === 1 && "@2xl:border-e", index < 2 && "border-b @2xl:border-b-0")}
          />
        ))}
      </div>
      <div className="bg-card p-4 sm:p-5">
        {legend && (
          <ul className="mb-5 flex min-h-[30px] flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
            {lines.map((line) => {
              const on = line.key !== away;
              const mark = <span className={cn("h-0.5 w-3 rounded-full transition-opacity", !on && "opacity-30")} style={{ background: line.color }} />;
              return (
                <li key={line.key}>
                  {lines.length > 1 ? (
                    <button
                      type="button"
                      aria-pressed={on}
                      title={on ? `Hide ${line.label.toLowerCase()}` : `Show ${line.label.toLowerCase()}`}
                      onClick={() => setAway(on ? line.key : null)}
                      className={cn("flex h-[30px] cursor-pointer items-center gap-2 rounded-full border border-border px-3 transition-colors hover:border-border-strong", !on && "text-faint")}
                    >
                      {mark}
                      {line.label}
                      <span className={cn("font-medium tabular-nums", on ? "text-foreground" : "")}>{unit === "time" ? time(sum(line.days.slice(-range))) : sum(line.days.slice(-range)).toLocaleString("en-US")}</span>
                    </button>
                  ) : (
                    <span className="flex items-center gap-2 pe-3">
                      {mark}
                      {line.label}
                    </span>
                  )}
                </li>
              );
            })}
            {behind && (
              <li className="flex items-center gap-2 px-1">
                <span className="w-3.5 border-t-[1.5px] border-dashed border-faint" />
                The {range} days before
              </li>
            )}
          </ul>
        )}
        {/* A new graph for other days; the same one, sliding, for another number. */}
        <Graph
          key={range}
          label={measure.label}
          dates={days.slice(-range)}
          lines={shown.map((line) => ({ ...line, days: scale(line.days.slice(-range)) }))}
          before={behind ? { dates: days.slice(-2 * range, -range), days: scale(shown[0].days.slice(-2 * range, -range)) } : null}
          whole={unit === "count"}
          say={say}
        />
      </div>
    </section>
  );
}

function MeasureTab({ measure, active, onClick, className }: { measure: Measure; active: boolean; onClick: () => void; className?: string }) {
  const [value, unit] = measure.unit === "time" ? timeParts(measure.value) : [measure.value.toLocaleString("en-US"), ""];
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "@container relative flex min-w-0 cursor-pointer flex-col justify-start border-border px-3.5 py-4 text-start outline-none transition-colors focus-visible:shadow-[inset_0_0_0_2px_var(--ui-ring)] sm:px-5",
        active ? "bg-card" : "hover:bg-foreground/[0.025]",
        className,
      )}
    >
      <span className={cn("block truncate text-[12.5px]", active ? "font-medium" : "text-muted-foreground")}>{measure.label}</span>
      <span className="mt-2.5 block whitespace-nowrap text-[22px] font-semibold leading-none tracking-tight sm:text-[26px]">
        {value}
        {unit && <span className="ms-1 text-[14px] font-medium tracking-normal text-muted-foreground">{unit}</span>}
      </span>
      <span className="mt-2.5 line-clamp-2 text-[12px] leading-4 text-muted-foreground">{measure.note}</span>
      {active && <span className="absolute inset-x-0 -bottom-px h-0.5 bg-foreground" />}
    </button>
  );
}

/** Against as many days before: by how much, or from what, where that was next to nothing and a percentage says little. */
export function Against({ change, range, say, otherwise }: { change: Change | null; range: Range; say: (value: number) => string; otherwise: string }) {
  if (!change) return otherwise;
  const { now, before } = change;
  const than = `the ${range} days before`;
  if (!before) return now ? "None before" : "None before either";
  const times = now / before;
  if (times > 10)
    return (
      <>
        <span className="font-medium text-ok">Up</span> from {say(before)}
      </>
    );
  const percent = Math.round((times - 1) * 100);
  return (
    <>
      <span className={cn("font-medium tabular-nums", percent > 0 ? "text-ok" : percent < 0 ? "text-destructive" : "")}>
        {times > 4 ? `${times.toFixed(0)}×` : `${percent > 0 ? "+" : percent < 0 ? "−" : ""}${Math.abs(percent)}%`}
      </span>{" "}
      vs <span className="hidden @min-[161px]:inline">{than}</span>
      <span className="@min-[161px]:hidden">before</span>
    </>
  );
}

/** What a floor is used for on its own page: an office (`made` when it was made), or the lobby. */
export function FloorUsage({ office, made }: { office?: string; made?: number }) {
  const [usage, setUsage] = useState<AdminUsage | "failed" | null>(null);
  const [range, setRange] = useRange();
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

  return (
    <Section title="Usage" aside={<Ranges range={range} onChange={setRange} />}>
      {usage === null || usage === "failed" ? (
        <div className={cn(CARD, "flex h-[438px] items-center justify-center text-[13px] text-muted-foreground")}>
          {usage ? "Couldn't read how it's used." : <Loader variant="dots" size={18} />}
        </div>
      ) : (
        <Floor usage={usage} range={range} office={!!office} made={made} />
      )}
    </Section>
  );
}

function Floor({ usage, range, office, made }: { usage: AdminUsage; range: Range; office: boolean; made?: number }) {
  const { days } = usage;
  const floor = office ? usage.offices : usage.lobby;
  const color = office ? BLUE : ORANGE;
  const madeOn = made ? new Date(made).toISOString().slice(0, 10) : "";
  const since = (counted: string) => (madeOn > counted ? madeOn : counted);
  const line = (label: string, values: number[]): Line[] => [{ key: "floor", label, color, days: values }];
  const timed = (key: string, label: string, values: number[], counted: string): Measure => {
    const total = sum(values.slice(-range));
    const used = values.slice(-range).filter(Boolean).length;
    const against = change(days, values, range, since(counted));
    return {
      key,
      label,
      unit: "time",
      value: total,
      note: <Against change={against} range={range} say={time} otherwise={used ? `${time(total / used)} on a day ${key === "here" ? "it's used" : "with calls"}` : "None yet"} />,
      lines: line(label, values),
      comparable: !!against,
    };
  };
  const peaks = floor.peak.slice(-range).filter(Boolean).sort((a, b) => a - b);
  return (
    <div className="flex flex-col gap-4">
      <UsageCard
        name={office ? "office" : "lobby"}
        days={days}
        range={range}
        measures={[
          timed("here", "On the floor", floor.here, FLOOR_SINCE),
          timed("talking", "In calls", floor.talking, CALLS_SINCE),
          {
            key: "peak",
            label: "Most at once",
            unit: "count",
            value: peaks.at(-1) ?? 0,
            note: peaks.length ? `Usually ${peaks[Math.floor(peaks.length / 2)]}` : "Nobody yet",
            lines: line("Most at once", floor.peak),
            comparable: days[days.length - 2 * range] >= since(FLOOR_SINCE),
          },
        ]}
      />
      <Calendar days={days} made={Math.max(0, days.findIndex((day) => day >= since(FLOOR_SINCE)))} {...floor} color={color} />
    </div>
  );
}
