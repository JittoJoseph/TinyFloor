/**
 * The two plans as the pricing page and llms-full.txt describe them (prices in
 * USD a month, for the whole office; docs/pricing.md). Pro's price covers up to
 * `people`, but it's sold as the whole team, not a headcount. `history` is the
 * days back the office's chat reads; Pro's is all of it.
 */
export const PLANS = [
  { key: "free", price: 0, people: 3, hours: 40, history: 90 },
  { key: "pro", price: 29, people: 15, hours: 80, history: null },
] as const;

/** A bigger team: every `people` more add `price` a month to Pro, up to `most` in one office (worker-api/src/billing.ts). */
export const MORE_SEATS = { people: 5, price: 10, most: 30 } as const;

/** Pro's price a month for a team of this size. */
export function proPrice(team: number): number {
  const pro = PLANS[1];
  return pro.price + Math.max(0, Math.ceil((team - pro.people) / MORE_SEATS.people)) * MORE_SEATS.price;
}
