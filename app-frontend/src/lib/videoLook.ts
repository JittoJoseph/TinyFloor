"use client";

import { useEffect, useState, type RefObject } from "react";

/**
 * How a received picture should look, beyond the picture itself.
 *
 * - `soft`: how much to soften a frame stretched well past its own size, as
 *   while a card waits for a sharper layer, in CSS pixels of blur (0: none).
 *   Blown-up blocks read as broken; a slightly soft picture reads as one
 *   still coming into focus. A block grows with the stretch, so the blur does.
 * - `frozen`: no new frame for a while. A face stuck mid-blink is the worst
 *   thing a call shows, so the card goes quiet over it until frames come back.
 *
 * Shared screens are never judged frozen: a still screen sends no new frames.
 */
export interface VideoLook {
  soft: number;
  frozen: boolean;
}

/** Stretched more than this many device pixels per frame pixel, the picture is softened. */
const SOFT_ABOVE = 2.6;
/** Blur per CSS pixel of stretch, and the most there is. */
const SOFT_PER_STRETCH = 0.3;
const SOFT_MOST = 2;
/** No new frame for this long, the picture counts as frozen. */
const FROZEN_AFTER_MS = 1200;
const LOOK_EVERY_MS = 300;

const STILL: VideoLook = { soft: 0, frozen: false };

export function useVideoLook(
  ref: RefObject<HTMLVideoElement | null>,
  { active, fit, freeze = true }: { active: boolean; fit: "cover" | "contain"; freeze?: boolean },
): VideoLook {
  const [look, setLook] = useState<VideoLook>(STILL);

  useEffect(() => {
    const video = ref.current;
    if (!active || !video) {
      setLook(STILL);
      return;
    }
    let lastFrame = performance.now();
    let frameHandle = 0;
    const canWatch = typeof video.requestVideoFrameCallback === "function";
    const onFrame = () => {
      lastFrame = performance.now();
      frameHandle = video.requestVideoFrameCallback(onFrame);
    };
    if (canWatch && freeze) frameHandle = video.requestVideoFrameCallback(onFrame);

    // Back from a hidden tab no frames were painted meanwhile: that isn't a freeze.
    const onVisible = () => {
      lastFrame = performance.now();
    };
    document.addEventListener("visibilitychange", onVisible);

    const judge = () => {
      const width = video.videoWidth;
      const height = video.videoHeight;
      const box = video.getBoundingClientRect();
      let soft = 0;
      if (width && height && box.width && box.height) {
        const scale = fit === "cover" ? Math.max(box.width / width, box.height / height) : Math.min(box.width / width, box.height / height);
        // In quarter pixels, so a card that's resized doesn't keep changing it.
        if (scale * (window.devicePixelRatio || 1) > SOFT_ABOVE) soft = Math.round(Math.min(SOFT_MOST, scale * SOFT_PER_STRETCH) * 4) / 4;
      }
      const frozen =
        freeze && canWatch && document.visibilityState === "visible" && !!width && performance.now() - lastFrame > FROZEN_AFTER_MS;
      setLook((was) => (was.soft === soft && was.frozen === frozen ? was : { soft, frozen }));
    };
    judge();
    const timer = setInterval(judge, LOOK_EVERY_MS);
    video.addEventListener("resize", judge);
    return () => {
      clearInterval(timer);
      video.removeEventListener("resize", judge);
      document.removeEventListener("visibilitychange", onVisible);
      if (frameHandle && canWatch) video.cancelVideoFrameCallback(frameHandle);
    };
  }, [ref, active, fit, freeze]);

  return look;
}

/**
 * The picture's filter for a look: softened, or blurred and dimmed under the
 * person's picture while frozen. Scaled a touch so a blur's edge never shows.
 */
export function lookStyle(look: VideoLook): { filter?: string; transform?: string } {
  if (look.frozen) return { filter: "blur(18px) brightness(0.7) saturate(0.8)", transform: "scale(1.1)" };
  if (look.soft) return { filter: `blur(${look.soft}px)`, transform: "scale(1.015)" };
  return {};
}
