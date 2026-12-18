"use client";

import { clock, useElapsed } from "./hooks";

/** How long something has been going (4:07), ticking on its own: what it sits in doesn't draw again every second. */
export function Clock({ since }: { since: number | null }) {
  return <>{clock(useElapsed(since))}</>;
}
