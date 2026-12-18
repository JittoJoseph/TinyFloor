"use client";

import { useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { desktopPopOut, pip } from "@/lib/pip";
import { useCall } from "@/lib/useCall";
import { usePrefs } from "@/lib/prefs";
import { RadarWindow } from "@/components/radar/RadarWindow";
import { CallWindow } from "./CallWindow";

/**
 * The small window that stays on top (lib/pip): drawn into it from here, so it
 * has the page's language and everything else. While a call or a meeting is
 * on, leaving the tab opens it by itself with the call, where the browser
 * allows (Chrome's automatic picture-in-picture for calls) and your settings
 * do, and coming back closes it again; the call ending closes it either way.
 * Opened for the office from above (radar/PopOutKey), it's that, with the call
 * in its place while there is one, and back to the office after.
 */
export function PipHost() {
  const container = useSyncExternalStore(pip.subscribe, pip.getSnapshot, pip.getServerSnapshot);
  const radar = useSyncExternalStore(pip.subscribe, pip.isRadar, pip.isRadarOnServer);
  const { meeting, peers } = useCall("meeting", "peers");
  const onCall = !!meeting || peers.length > 0;
  const { popOutInCalls } = usePrefs();

  useEffect(() => {
    if (!onCall || !popOutInCalls || !pip.supported || !("mediaSession" in navigator)) return;
    const action = "enterpictureinpicture" as MediaSessionAction;
    try {
      navigator.mediaSession.setActionHandler(action, () => void pip.open(true));
    } catch {
      // This browser can't open it by itself, and there's nothing else that opens it.
      return;
    }
    return () => {
      try {
        navigator.mediaSession.setActionHandler(action, null);
      } catch {
        // Already gone.
      }
    };
  }, [onCall, popOutInCalls]);

  // The desktop app: hiding it to the tray or minimising it is leaving.
  useEffect(() => {
    if (!onCall || !popOutInCalls || !desktopPopOut()) return;
    const left = () => {
      if (document.visibilityState === "hidden") void pip.open(true);
    };
    document.addEventListener("visibilitychange", left);
    return () => document.removeEventListener("visibilitychange", left);
  }, [onCall, popOutInCalls]);

  useEffect(() => {
    if (!onCall && !radar) pip.close();
  }, [onCall, radar]);

  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible") pip.returned();
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);

  if (!container) return null;
  return createPortal(onCall ? <CallWindow variant="window" /> : radar ? <RadarWindow /> : null, container);
}
