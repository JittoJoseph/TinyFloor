"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { ChevronDown } from "web-shared/components/ui/icons";

export function Contents({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const desktop = matchMedia("(min-width: 64rem)");
    const reset = () => {
      if (ref.current) ref.current.open = desktop.matches;
    };
    reset();
    desktop.addEventListener("change", reset);
    return () => desktop.removeEventListener("change", reset);
  }, []);
  return (
    <details ref={ref} className="group mx-auto w-full max-w-[44rem] rounded-2xl bg-muted px-5">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-4 text-[15px] font-medium [&::-webkit-details-marker]:hidden lg:pt-1">
        {label}
        <ChevronDown aria-hidden className="size-4 group-open:rotate-180 motion-safe:transition-transform" />
      </summary>
      {children}
    </details>
  );
}
