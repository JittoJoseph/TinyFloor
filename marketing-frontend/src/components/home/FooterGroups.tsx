"use client";

import { type ReactNode, useEffect, useRef } from "react";

// Keep one server-rendered set of links. Only reset the native disclosures
// when crossing the breakpoint, never when a phone's address bar moves.
export function FooterGroups({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const wide = window.matchMedia("(min-width: 40rem)");
    const sync = () => {
      root.current?.querySelectorAll("details").forEach((group) => {
        group.open = wide.matches;
      });
    };
    sync();
    wide.addEventListener("change", sync);
    return () => wide.removeEventListener("change", sync);
  }, []);

  return (
    <div ref={root} className="gap-x-6 gap-y-10 [overflow-wrap:anywhere] sm:grid sm:grid-cols-3 sm:py-10 lg:grid-cols-6 lg:pt-12">
      {children}
    </div>
  );
}
