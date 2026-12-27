"use client";

import { useId, useMemo, useState, type CSSProperties } from "react";
import s from "./OfficePricing.module.css";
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
  const money = useMemo(() => new Intl.NumberFormat(locale, { style: "currency", currency: "USD", maximumFractionDigits: 0 }), [locale]);
  const ours = size <= free ? 0 : proPrice(size);
  const share = ((size - 2) / (most - 2)) * 100;

  const people = labels.people.replace("{count}", String(size));
  const estimate = labels.theirs.replace("{low}", money.format(low)).replace("{high}", money.format(high));

  return (
    <div className={s.calculator}>
      <div className={s.team}>
        <label htmlFor={id}>{labels.team}</label>
        <span>{people}</span>
      </div>
      <input
        id={id}
        aria-valuetext={people}
        type="range"
        data-pricing={JSON.stringify({ labels, free, covers, low, high })}
        min={2}
        max={most}
        value={size}
        onChange={(event) => setSize(Number(event.target.value))}
        className={s.slider}
        style={{ "--share": `${share}%` } as CSSProperties}
      />
      <dl aria-live="polite" aria-atomic="true">
        <div className={s.total}>
          <dt>
            {size <= free ? labels.freeNote : labels.ours}
            {size > covers && <small>{labels.stepNote}</small>}
          </dt>
          <dd>
            <bdi>{money.format(ours)}</bdi>
            <span className="sr-only"> {labels.month}</span>
          </dd>
        </div>
        <div className={s.estimate}>
          <dt>{estimate}</dt>
          <dd>
            <bdi>
              {money.format(size * low)}–{money.format(size * high)}
            </bdi>
            <span className="sr-only"> {labels.month}</span>
          </dd>
        </div>
      </dl>
    </div>
  );
}
