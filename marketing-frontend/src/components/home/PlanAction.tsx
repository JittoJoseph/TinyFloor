"use client";

import { usePlans } from "web-shared/lib/billing";
import { SiteLink as Link } from "@/lib/i18n/SiteLink";
import { cn } from "web-shared/lib/utils";

/**
 * Pro's button on the pricing page. The page is the same everywhere, but Pro
 * is only sold where Creem is set up (preview now, live once Creem has
 * reviewed the store), so the button asks the API: on, it starts an office
 * with Pro picked; off, it says Pro is coming. While availability is unknown, offer the standard office setup.
 */
export function PlanAction({
  fallback,
  choose,
  soon,
  className,
  soonClassName,
}: {
  fallback: string;
  choose: string;
  soon: string;
  className: string;
  soonClassName: string;
}) {
  const plans = usePlans();
  if (!plans)
    return (
      <Link
        href="/create"
        className={className}
        data-pro-choose={choose}
        data-pro-soon={soon}
        data-pro-unavailable={cn(soonClassName, "pointer-events-none")}
      >
        {fallback}
      </Link>
    );
  if (!plans.billing) return <span className={cn(soonClassName, "pointer-events-none")}>{soon}</span>;
  return (
    <Link href="/create?plan=pro" className={className}>
      {choose}
    </Link>
  );
}
