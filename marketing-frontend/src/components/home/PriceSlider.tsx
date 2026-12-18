"use client";

import { useId, useState, type ReactNode } from "react";
import { cn } from "web-shared/lib/utils";
import { proPrice } from "@/lib/plans";

/**
 * What a team pays as it grows: drag the team's size, and see TinyFloor's
 * price for the whole office (Pro's, and $10 more for every 5 past 15)
 * beside what tools priced per person would come to (at $8 to $16 each,
 * docs/pricing.md). The words come from the page, in its language.
 */
export function PriceSlider({
  locale,
  free,
  covers,
  most,
  low,
  high,
  labels,
}: {
  locale: string;
  /** How many people the free plan holds. */
  free: number;
  /** How many people Pro's price covers, before every 5 more add to it. */
  covers: number;
  /** The most people an office holds. */
  most: number;
  /** Per-person tools' prices, a person a month. */
  low: number;
  high: number;
  labels: { team: string; people: string; ours: string; theirs: string; month: string; freeNote: string; stepNote: string };
}) {
  const [size, setSize] = useState(10);
  const id = useId();
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const ours = size <= free ? 0 : proPrice(size);
  const share = ((size - 2) / (most - 2)) * 100;

  return (
    <div className="font-(family-name:--font-app)">
      <div className="flex items-baseline justify-between gap-4">
        <label htmlFor={id} className="text-[13.5px] text-muted-foreground">
          {labels.team}
        </label>
        <span className="text-[15px] font-medium tabular-nums">{labels.people.replace("{count}", String(size))}</span>
      </div>
      <input
        id={id}
        type="range"
        min={2}
        max={most}
        value={size}
        onChange={(event) => setSize(Number(event.target.value))}
        className="mt-4 h-1.5 w-full cursor-pointer appearance-none rounded-full bg-foreground/10 accent-foreground [&::-moz-range-thumb]:size-5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-foreground [&::-webkit-slider-thumb]:size-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-foreground [&::-webkit-slider-thumb]:shadow-[0_0_0_6px_rgb(255_255_255/0.08)]"
        style={{ background: `linear-gradient(to right, var(--color-foreground) ${share}%, color-mix(in oklab, var(--color-foreground) 12%, transparent) ${share}%)` }}
      />
      <dl className="mt-8 border-t border-border sm:mt-10">
        <div className="flex items-end justify-between gap-6 border-b border-border py-6 max-[480px]:flex-col max-[480px]:items-start max-[480px]:gap-3 max-[480px]:py-5">
          <dt>
            <span className="block text-[14px] font-medium text-foreground">{labels.ours}</span>
            {/* Free's note while the team fits it; past what Pro's price covers, how it grows. */}
            <span className={cn("mt-1 block text-[12.5px] text-muted-foreground", size > free && size <= covers && "invisible")}>
              {size > covers ? labels.stepNote : labels.freeNote}
            </span>
          </dt>
          <dd className="flex shrink-0 items-baseline gap-1.5">
            <span className="text-[48px] font-normal leading-none tracking-[-0.045em] tabular-nums sm:text-[64px]">
              <Steady widest={money.format(proPrice(most))}>{money.format(ours)}</Steady>
            </span>
            <span className="text-[13px] text-muted-foreground">{labels.month}</span>
          </dd>
        </div>
        <div className="flex items-end justify-between gap-6 py-6 text-muted-foreground max-[480px]:flex-col max-[480px]:items-start max-[480px]:gap-2 max-[480px]:py-5">
          <dt className="max-w-[16rem] text-[13.5px] leading-snug">{labels.theirs.replace("{low}", money.format(low)).replace("{high}", money.format(high))}</dt>
          <dd className="flex shrink-0 items-baseline gap-1.5">
            <span className="whitespace-nowrap text-[26px] font-normal leading-none tracking-[-0.03em] tabular-nums sm:text-[32px]">
              <Steady widest={`${money.format(most * low)}–${money.format(most * high)}`}>
                {money.format(size * low)}–{money.format(size * high)}
              </Steady>
            </span>
            <span className="text-[13px]">{labels.month}</span>
          </dd>
        </div>
      </dl>
    </div>
  );
}

/**
 * A figure that changes as the slider moves, held at the width of the widest
 * it gets, so the words beside it never rewrap and nothing below it moves.
 */
function Steady({ widest, children }: { widest: string; children: ReactNode }) {
  return (
    <span className="inline-grid text-end max-[480px]:text-start">
      <span aria-hidden className="invisible col-start-1 row-start-1">
        {widest}
      </span>
      <span className="col-start-1 row-start-1">{children}</span>
    </span>
  );
}
