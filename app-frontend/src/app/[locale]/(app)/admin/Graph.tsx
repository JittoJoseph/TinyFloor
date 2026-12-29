"use client";

import { useId, useState } from "react";
import { cn } from "web-shared/lib/utils";
import { dayName, longDay, weekday } from "./days";

export interface Line {
  key: string;
  label: string;
  /** Any CSS colour. */
  color: string;
  /** One for each day shown. */
  days: number[];
}

/**
 * Days as lines, a point for each while there's room for points: the
 * weekends shaded, today hollow and dotted to, as it isn't over. `before` is
 * the stretch of days before these, faint behind a line on its own. The
 * pointer, or the arrow keys, read out a day.
 */
export function Graph({ label, dates, lines, before, whole, say }: {
  label: string;
  dates: string[];
  lines: Line[];
  before?: { dates: string[]; days: number[] } | null;
  /** Counts of things, which have no halves. */
  whole?: boolean;
  say: (value: number) => string;
}) {
  const gradient = useId();
  const [at, setAt] = useState<number | null>(null);
  const last = dates.length - 1;
  const most = Math.max(whole ? 2 : 0.5, ...lines.flatMap((line) => line.days), ...(before?.days ?? []));
  const step = niceStep(most / 4, whole);
  const top = step * Math.ceil(most / step - 1e-9);
  const nothing = !lines.some((line) => line.days.some(Boolean)) && !before?.days.some(Boolean);
  const ticks = nothing ? [0] : Array.from({ length: Math.round(top / step) + 1 }, (_, index) => index * step);
  const x = (index: number) => (index / Math.max(1, last)) * 100;
  const y = (value: number) => 100 - (value / top) * 100;
  const path = (values: number[]) => values.map((value, index) => `${index ? "L" : "M"}${x(index).toFixed(3)} ${y(value).toFixed(3)}`).join(" ");
  const few = dates.length <= 31;
  const points = few && !nothing;
  const every = dates.length <= 7 ? 1 : dates.length <= 31 ? 7 : 15;
  const named = dates.map((_, index) => index).filter((index) => (last - index) % every === 0);
  const move = (to: number) => setAt(Math.min(last, Math.max(0, to)));

  return (
    <div dir="ltr">
      <div className="flex">
        <div
          className="relative mx-1.5 h-52 min-w-0 flex-1 cursor-crosshair touch-pan-y rounded-[4px] outline-none focus-visible:ring-2 focus-visible:ring-foreground/20 focus-visible:ring-offset-8 focus-visible:ring-offset-card sm:h-64"
          tabIndex={0}
          role="img"
          aria-label={`${label}, ${dayName(dates[0])} to ${dayName(dates[last])}${at === null ? "" : `. ${longDay(dates[at])}: ${lines.map((line) => `${line.label} ${say(line.days[at])}`).join(", ")}`}`}
          onPointerMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            move(Math.round(((event.clientX - box.left) / box.width) * last));
          }}
          onPointerLeave={() => setAt(null)}
          onFocus={(event) => event.currentTarget.matches(":focus-visible") && setAt((now) => now ?? last)}
          onBlur={() => setAt(null)}
          onKeyDown={(event) => {
            const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
            if (!by) return;
            event.preventDefault();
            move((at ?? last) + by);
          }}
        >
          {few && (
            <div className="absolute inset-0 overflow-hidden" aria-hidden>
              {dates.map((date, index) => weekday(date) > 4 && <span key={date} className="absolute inset-y-0 bg-foreground/[0.03]" style={{ left: `${x(index - 0.5)}%`, width: `${x(1)}%` }} />)}
            </div>
          )}
          {ticks.map((value) => (
            <span key={value} className={cn("absolute -inset-x-1.5 h-px", value ? "bg-border" : "bg-border-strong")} style={{ top: `${y(value)}%` }} />
          ))}
          {nothing && <p className="absolute inset-0 flex items-center justify-center text-[13px] text-muted-foreground">Nothing in these {dates.length} days</p>}
          {at !== null && !nothing && <span className="absolute inset-y-0 w-px -translate-x-1/2 bg-foreground/25" style={{ left: `${x(at)}%` }} />}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden>
            <defs>
              {lines.map((line, index) => (
                <linearGradient key={line.key} id={`${gradient}${index}`} x1="0" y1="0" x2="0" y2="100" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor={line.color} stopOpacity={lines.length > 1 ? 0.16 : 0.24} />
                  <stop offset="100%" stopColor={line.color} stopOpacity="0" />
                </linearGradient>
              ))}
            </defs>
            {before && <Stroke d={path(before.days)} color="var(--ui-faint)" width={1.5} dash="3 4" />}
            {!nothing && lines.map((line, index) => (
              <g key={line.key}>
                <path d={`${path(line.days)} L100 100 L0 100 Z`} style={{ d: `path("${path(line.days)} L100 100 L0 100 Z")` }} className={MOVES} fill={`url(#${gradient}${index})`} />
                <Stroke d={path(line.days.slice(0, -1))} color={line.color} />
                <Stroke d={`M${x(last - 1).toFixed(3)} ${y(line.days[last - 1]).toFixed(3)} L100 ${y(line.days[last]).toFixed(3)}`} color={line.color} dash="0.5 5" />
              </g>
            ))}
          </svg>
          {!nothing && lines.map((line) =>
            line.days.map(
              (value, index) =>
                (points || index === at || index === last) && (
                  <span
                    key={`${line.key}${index}`}
                    aria-hidden
                    className={cn(
                      "absolute -translate-x-1/2 -translate-y-1/2 rounded-full transition-[top,width,height] duration-300 ease-out motion-reduce:transition-none",
                      index === at ? "z-[1] size-[11px] ring-2 ring-card" : index === last ? "size-2 bg-card shadow-[inset_0_0_0_2px_var(--dot)]" : "size-[7px] ring-[1.5px] ring-card sm:size-2 sm:ring-2",
                    )}
                    style={{ left: `${x(index)}%`, top: `${y(value)}%`, "--dot": line.color, ...(index !== last || index === at ? { background: line.color } : {}) } as React.CSSProperties}
                  />
                ),
            ),
          )}
          {at !== null && !nothing && (
            <div
              aria-hidden
              className={cn("pointer-events-none absolute top-1 z-10", x(at) > 50 ? "-translate-x-[calc(100%+14px)]" : "translate-x-3.5")}
              style={{ left: `${x(at)}%` }}
            >
              <Told title={at === last ? `${longDay(dates[at])}, so far` : longDay(dates[at])}>
                {lines.map((line) => (
                  <Tell key={line.key} color={line.color} label={line.label} value={say(line.days[at])} />
                ))}
                {before && <Tell color="var(--ui-faint)" label={dayName(before.dates[at])} value={say(before.days[at])} />}
              </Told>
            </div>
          )}
        </div>
        <div className="relative w-9 shrink-0 text-end text-[11px] tabular-nums text-muted-foreground" aria-hidden>
          {ticks.map((value) => (
            <span key={value} className="absolute end-0 -translate-y-1/2" style={{ top: `${y(value)}%` }}>
              {value.toLocaleString("en-US", { maximumFractionDigits: 1 })}
            </span>
          ))}
        </div>
      </div>
      <div className="relative me-[42px] ms-1.5 mt-3 h-4 text-[11.5px] tabular-nums text-muted-foreground" aria-hidden>
        {named.map((index) => (
          <span key={index} className={cn("absolute whitespace-nowrap", every === 15 && ((last - index) / every) % 2 === 1 && "max-sm:hidden", x(index) < 4 ? "" : index === last ? "-translate-x-full" : "-translate-x-1/2")} style={{ left: `${x(index)}%` }}>
            {every === 1 ? (
              <>
                {dayName(dates[index], { weekday: "short" })}
                <span className="max-sm:hidden"> {dayName(dates[index], { day: "numeric" })}</span>
              </>
            ) : (
              dayName(dates[index])
            )}
          </span>
        ))}
      </div>
      <table className="sr-only">
        <caption>{label}</caption>
        <thead>
          <tr>
            <th>Day</th>
            {lines.map((line) => (
              <th key={line.key}>{line.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {dates.map((date, index) => (
            <tr key={date}>
              <td>{dayName(date)}</td>
              {lines.map((line) => (
                <td key={line.key}>{say(line.days[index])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A line slides to its new shape when what's measured changes, where the browser can (`d` in CSS). */
const MOVES = "transition-[d] duration-300 ease-out motion-reduce:transition-none";

function Stroke({ d, color, width = 2, dash }: { d: string; color: string; width?: number; dash?: string }) {
  return (
    <path
      d={d}
      style={{ d: `path("${d}")` }}
      className={MOVES}
      fill="none"
      stroke={color}
      strokeWidth={width}
      strokeDasharray={dash}
      strokeLinejoin="round"
      strokeLinecap="round"
      vectorEffect="non-scaling-stroke"
    />
  );
}

/** What a day, a square or a week comes to, over the page. */
export function Told({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="ink squircle min-w-36 whitespace-nowrap rounded-[14px] bg-popover px-3 py-2.5 text-foreground shadow-lg">
      <p className="text-[12px] text-muted-foreground">{title}</p>
      <dl className="mt-1.5 flex flex-col gap-1 text-[12.5px]">{children}</dl>
    </div>
  );
}

export function Tell({ color, label, value }: { color?: string; label: string; value: string }) {
  return (
    <div className="flex items-center gap-2">
      {color && <span className="h-0.5 w-2.5 rounded-full" style={{ background: color }} />}
      <dt>{label}</dt>
      <dd className="ms-auto ps-4 font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

/** The round number (1, 2 or 5, times a power of ten) at or above this, for grid lines that read easily. */
function niceStep(rough: number, whole = false): number {
  const ten = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((by) => by * ten).find((one) => one >= rough - 1e-9) ?? 10 * ten;
  return whole ? Math.max(1, step) : step;
}
