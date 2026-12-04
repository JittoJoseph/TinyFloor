"use client";

import { useEffect } from "react";
import { help } from "@/lib/help";
import { usePlace } from "./place";

const BACKGROUND_EVERY_MS = 120_000;

/**
 * The conversation with the TinyFloor team, kept up to date wherever you are
 * in a place: read as you walk in, now and then, and on coming back to the
 * tab, for the count on the rail's help button.
 */
export function HelpSync() {
  const place = usePlace();
  const office = place.kind === "office" ? place.id : undefined;

  useEffect(() => help.attach(office), [office]);

  // Now and then, and on coming back to the tab, only while it's in view.
  useEffect(() => {
    const look = () => document.visibilityState === "visible" && void help.refresh();
    const timer = setInterval(look, BACKGROUND_EVERY_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, []);

  return null;
}
