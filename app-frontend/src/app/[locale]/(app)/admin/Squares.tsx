"use client";

import { useRef, useState } from "react";
import { cn } from "web-shared/lib/utils";
import { dayName, longDay, plural, shade, sum, time, timeOrNone, weekday } from "./days";
import { Tell, Told } from "./Graph";
import { CARD } from "./pieces";

/** Squares from none to the most time on the floor, in the colour set as --c around them. */
const SHADES = [
  "bg-foreground/[0.055]",
  "bg-[color-mix(in_oklab,var(--c)_24%,var(--ui-background))]",
  "bg-[color-mix(in_oklab,var(--c)_48%,var(--ui-background))]",
  "bg-[color-mix(in_oklab,var(--c)_74%,var(--ui-background))]",
  "bg-(--c)",
];

/** One day (or week) of a floor: `null` from before there was an office. */
export function Square({ level, at, className }: { level: number | null; at?: number; className?: string }) {
  if (level === null)
    return (
      <span className={cn("flex items-center justify-center", className)}>
        <span className="size-[3px] rounded-full bg-foreground/15" />
      </span>
    );
  return <span data-at={at} className={cn("rounded-[4px] transition-shadow data-[at]:hover:shadow-[0_0_0_1.5px_var(--ui-foreground)]", SHADES[level], className)} />;
}

/** What the shades mean. */
export function Shades() {
  return (
    <span className="inline-flex items-center gap-[3px] text-[12px] text-muted-foreground">
      <span className="me-1.5">Less</span>
      {SHADES.map((shade) => (
        <span key={shade} className={cn("size-3 rounded-[3px]", shade)} />
      ))}
      <span className="ms-1.5">More</span>
    </span>
  );
}

/**
 * Something whose parts say more when pointed at: `tell` is asked about the
 * part under the pointer (the nearest `data-at`), and what it answers shows
 * over it. On a phone a touch shows it, unless touching opens something.
 */
export function Telling({ tell, opens, className, children }: { tell: (part: HTMLElement) => React.ReactNode; opens?: boolean; className?: string; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<{ left: number; top: number; what: React.ReactNode } | null>(null);
  return (
    <div
      ref={box}
      className={cn("relative", className)}
      onPointerOver={(event) => {
        const part = (event.target as HTMLElement).closest<HTMLElement>("[data-at]");
        if (!part || !box.current || (opens && event.pointerType === "touch")) return setShown(null);
        const [around, on] = [box.current.getBoundingClientRect(), part.getBoundingClientRect()];
        // Kept inside, however near the edge the part is.
        const left = Math.min(around.width - 88, Math.max(88, on.left + on.width / 2 - around.left));
        setShown({ left, top: on.top - around.top, what: tell(part) });
      }}
      onPointerLeave={() => setShown(null)}
    >
      {children}
      {shown?.what && (
        <div aria-hidden className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-[calc(100%+8px)]" style={{ left: shown.left, top: shown.top }}>
          {shown.what}
        </div>
      )}
    </div>
  );
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const WEEKS = 13;

/** A floor's last three months as a calendar, a column a week, and what stands out in it. */
export function Calendar({ days, made, here, talking, peak, people, color }: { days: string[]; made: number } & Record<"here" | "talking" | "peak" | "people", number[]> & { color: string }) {
  const today = days.length - 1;
  const start = today - weekday(days[today]) - (WEEKS - 1) * 7;
  const first = Math.max(start, made);
  const shown = here.slice(first);
  const used = shown.filter(Boolean).length;
  const byWeekday = WEEKDAYS.map((_, day) => sum(shown.filter((_, index) => weekday(days[first + index]) === day)));
  const longest = first + shown.indexOf(Math.max(...shown));
  const month = (week: number) => dayName(days[start + week * 7], { month: "short" });
  return (
    <section className={cn(CARD, "@container p-4 sm:p-5")} style={{ "--c": color } as React.CSSProperties}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h4 className="text-[13.5px] font-medium">Every day for three months</h4>
        <Shades />
      </div>
      <div className="mt-5 flex flex-col gap-x-8 gap-y-5 @lg:flex-row @lg:items-center">
        <Telling
          className="min-w-0 flex-1"
          tell={(part) => {
            const at = Number(part.dataset.at);
            return (
              <Told title={at === today ? `${longDay(days[at])}, so far` : longDay(days[at])}>
                <Tell label="On the floor" value={timeOrNone(here[at])} />
                <Tell label="In calls" value={timeOrNone(talking[at])} />
                {people[at] > 0 ? <Tell label="People" value={String(people[at])} /> : peak[at] > 0 && <Tell label="Most at once" value={String(peak[at])} />}
              </Told>
            );
          }}
        >
          <div dir="ltr" className="grid gap-[3px] text-[11px] leading-none text-muted-foreground" style={{ gridTemplateColumns: `30px repeat(${WEEKS}, minmax(0, 1fr))` }}>
            <span />
            {Array.from({ length: WEEKS }, (_, week) => (
              <span key={week} className="h-4 whitespace-nowrap">
                {(week === 0 ? month(0) !== month(1) ? "" : month(0) : month(week) !== month(week - 1) && month(week)) || null}
              </span>
            ))}
            {WEEKDAYS.map((name, day) => (
              <Week key={name} name={day % 2 === 0 && day < 5 ? name.slice(0, 3) : ""}>
                {Array.from({ length: WEEKS }, (_, week) => {
                  const at = start + week * 7 + day;
                  return at > today ? <span key={week} /> : <Square key={week} at={at} level={at < made ? null : shade(here[at])} className="aspect-square max-h-7 w-full rounded-[5px]" />;
                })}
              </Week>
            ))}
          </div>
        </Telling>
        <dl className="grid shrink-0 grid-cols-3 gap-4 @lg:w-36 @lg:grid-cols-1">
          <Fact label="Used on" value={used} note={`of ${plural(today - first + 1, "day")}`} />
          <Fact label="Busiest" value={used ? WEEKDAYS[byWeekday.indexOf(Math.max(...byWeekday))] : "–"} />
          <Fact label="Longest day" value={used ? dayName(days[longest]) : "–"} note={used ? time(here[longest]) : undefined} />
        </dl>
      </div>
    </section>
  );
}

function Week({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <>
      <span className="self-center">{name}</span>
      {children}
    </>
  );
}

function Fact({ label, value, note }: { label: string; value: React.ReactNode; note?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12px] text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-[14px] font-semibold tabular-nums">
        {value}
        {note && <span className="whitespace-nowrap text-[12.5px] font-normal text-muted-foreground"> {note}</span>}
      </dd>
    </div>
  );
}
