"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { callManager } from "@/lib/CallManager";
import { pokeAt, POKED_YOU_EVENT, TEAMMATE_ARRIVED_EVENT, useFloor, WAVED_AT_YOU_EVENT, waveAt } from "@/lib/floor";
import { radarFloor } from "@/lib/radar";
import { useCall } from "@/lib/useCall";
import { RadarView, type RadarActions, type RadarMoment } from "./RadarView";

/** How long a wave, a poke or someone walking in stays along the foot, for an answer. */
const NUDGE_MS = 12_000;

/**
 * The office from above in the window that stays on top (lib/pip), from the
 * floor as it is: where everyone is by what the room says (lib/radar), who
 * they are and how, and what wants you.
 */
export function RadarWindow() {
  const people = useFloor();
  const { incoming, outgoing, outcome } = useCall("incoming", "outgoing", "outcome");
  const [nudge, setNudge] = useNudge();
  const moment: RadarMoment = { incoming, outgoing, outcome, nudge };
  // Answering a wave, or how an ask went (a wave, a poke, or talking), answers it: it goes from the foot.
  const actions = useMemo<RadarActions>(
    () => ({
      wave: (id) => {
        waveAt(id, "pop_out");
        setNudge(null);
        callManager.dismissOutcome();
      },
      poke: (id) => {
        pokeAt(id, "pop_out");
        setNudge(null);
        callManager.dismissOutcome();
      },
      talk: (id, name) => {
        callManager.invite(id, name, "pop_out");
        setNudge(null);
      },
      dismiss: () => callManager.dismissOutcome(),
      accept: () => void callManager.accept(),
      decline: () => callManager.decline(),
      cancel: () => callManager.cancel(),
    }),
    [setNudge],
  );
  return <RadarView source={radarFloor} selfId={radarFloor.selfId} people={people} moment={moment} actions={actions} />;
}

/** The last wave or poke at you, or whoever just walked in, for a while. A wave isn't pushed aside by someone arriving. */
function useNudge() {
  const [nudge, setNudge] = useState<RadarMoment["nudge"]>(null);
  const shown = useRef(nudge);
  useEffect(() => {
    shown.current = nudge;
  }, [nudge]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const on = (kind: "wave" | "poke" | "arrived") => (event: Event) => {
      const { id, name } = (event as CustomEvent<{ id: string; name: string }>).detail;
      if (kind === "arrived" && shown.current && shown.current.kind !== "arrived") return;
      setNudge({ id, name, kind });
      clearTimeout(timer);
      timer = setTimeout(() => setNudge(null), NUDGE_MS);
    };
    const waved = on("wave");
    const poked = on("poke");
    const arrived = on("arrived");
    window.addEventListener(WAVED_AT_YOU_EVENT, waved);
    window.addEventListener(POKED_YOU_EVENT, poked);
    window.addEventListener(TEAMMATE_ARRIVED_EVENT, arrived);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(WAVED_AT_YOU_EVENT, waved);
      window.removeEventListener(POKED_YOU_EVENT, poked);
      window.removeEventListener(TEAMMATE_ARRIVED_EVENT, arrived);
    };
  }, []);
  return [nudge, setNudge] as const;
}
