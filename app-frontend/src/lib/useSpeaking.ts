"use client";

import { useEffect, useState } from "react";
import { VoiceActivity } from "./voiceActivity";

/** Held this long after the voice stops, so the outline doesn't flicker between words. */
const HOLD_MS = 400;

/** True while a stream carries voice (SpeechDetector), held briefly between words. */
export function useSpeaking(stream: MediaStream | null, enabled: boolean) {
  const [speaking, setSpeaking] = useState(false);
  const track = (enabled && stream?.getAudioTracks()[0]) || null;

  useEffect(() => {
    if (!track) return;
    const voice = new VoiceActivity(setSpeaking, { stopAfterMs: HOLD_MS });
    voice.listen(track);
    return () => voice.stop();
  }, [track]);

  return speaking && !!track;
}
