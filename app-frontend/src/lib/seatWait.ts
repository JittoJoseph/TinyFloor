"use client";

/**
 * Someone waiting for a seat in the office (docs/pricing.md), as the office's
 * chat socket hears it: the shell reads People again, and for someone new,
 * an admin's floor says so (FloorNudges).
 */
export type SeatWaitNews = { joined?: { id: string; name: string } };

const listeners = new Set<(news: SeatWaitNews) => void>();

export function seatWaitChanged(news: SeatWaitNews) {
  for (const listener of listeners) listener(news);
}

export function onSeatWait(listener: (news: SeatWaitNews) => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
