import { useId } from "react";
import { cn } from "../../lib/utils";

/** The tile's outline: a squircle (a superellipse, n = 5) in a 100 by 100 box. */
const TILE = "M100.0 50.0L100.0 66.8L99.8 72.1L99.6 76.0L99.3 79.1L98.9 81.8L98.4 84.0L97.9 86.1L97.2 87.9L96.4 89.5L95.6 91.0L94.6 92.3L93.5 93.5L92.3 94.6L91.0 95.6L89.5 96.4L87.9 97.2L86.1 97.9L84.0 98.4L81.8 98.9L79.1 99.3L76.0 99.6L72.1 99.8L66.8 100.0L50.0 100.0L33.2 100.0L27.9 99.8L24.0 99.6L20.9 99.3L18.2 98.9L16.0 98.4L13.9 97.9L12.1 97.2L10.5 96.4L9.0 95.6L7.7 94.6L6.5 93.5L5.4 92.3L4.4 91.0L3.6 89.5L2.8 87.9L2.1 86.1L1.6 84.0L1.1 81.8L0.7 79.1L0.4 76.0L0.2 72.1L0.0 66.8L0.0 50.0L0.0 33.2L0.2 27.9L0.4 24.0L0.7 20.9L1.1 18.2L1.6 16.0L2.1 13.9L2.8 12.1L3.6 10.5L4.4 9.0L5.4 7.7L6.5 6.5L7.7 5.4L9.0 4.4L10.5 3.6L12.1 2.8L13.9 2.1L16.0 1.6L18.2 1.1L20.9 0.7L24.0 0.4L27.9 0.2L33.2 0.0L50.0 0.0L66.8 0.0L72.1 0.2L76.0 0.4L79.1 0.7L81.8 1.1L84.0 1.6L86.1 2.1L87.9 2.8L89.5 3.6L91.0 4.4L92.3 5.4L93.5 6.5L94.6 7.7L95.6 9.0L96.4 10.5L97.2 12.1L97.9 13.9L98.4 16.0L98.9 18.2L99.3 20.9L99.6 24.0L99.8 27.9L100.0 33.2Z";
/** The two diamonds: 46 across, 25 apart, corners of 12, turned 45 degrees. */
const diamond = (cx: number) => ({ x: cx - 23, y: 27, width: 46, height: 46, rx: 12, transform: `rotate(45 ${cx} 50)` });
const LEFT = diamond(37.5);
const RIGHT = diamond(62.5);
/** The pale fold on the mint diamond: the white diamond's shape turned a further 45 degrees about the mint one's centre, so it sits across the mint diamond's upper half. */
const FOLD = { ...LEFT, transform: "rotate(45 62.5 50) rotate(45 37.5 50)" };

/**
 * TinyFloor's mark: two diamonds side by side and overlapping, white and
 * mint, on a cobalt tile, with a pale mint fold across the mint one's top. Drawn
 * here so it is sharp at any size; the icons and favicons in each app's
 * public folder are the same drawing, made by web-shared/scripts/make-icons.mjs.
 */
export function Logo({ size = 36, className }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className={cn("inline-block shrink-0", className)} aria-hidden>
      <defs>
        <linearGradient id={`${id}t`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3d8bff" />
          <stop offset="1" stopColor="#0b34e6" />
        </linearGradient>
        <radialGradient id={`${id}r`} cx=".3" cy=".15" r=".9">
          <stop offset="0" stopColor="#fff" stopOpacity=".25" />
          <stop offset=".6" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".38" />
          <stop offset=".45" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5effc4" />
          <stop offset="1" stopColor="#14eaa0" />
        </linearGradient>
        <linearGradient id={`${id}s`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".3" />
          <stop offset=".5" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`${id}c`}>
          <rect {...FOLD} />
        </clipPath>
      </defs>
      <path d={TILE} fill={`url(#${id}t)`} />
      <path d={TILE} fill={`url(#${id}r)`} />
      <path d={TILE} fill={`url(#${id}g)`} />
      {/* At 86% of the tile, an even margin all round. */}
      <g transform="translate(7 7) scale(0.86)">
        <rect {...LEFT} fill="#fff" />
        <rect {...RIGHT} fill={`url(#${id}b)`} />
        <g clipPath={`url(#${id}c)`}>
          <rect {...RIGHT} fill="#c4ffea" />
        </g>
        <rect {...LEFT} fill={`url(#${id}s)`} />
        <rect {...RIGHT} fill={`url(#${id}s)`} />
      </g>
    </svg>
  );
}
