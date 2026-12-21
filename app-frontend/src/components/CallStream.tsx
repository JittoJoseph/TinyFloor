"use client";

import { useEffect, useRef, useState } from "react";
import { faceBackground } from "web-shared/components/ui/Face";
import { lookStyle, useVideoLook } from "@/lib/videoLook";

function FaceFill({ seed }: { seed: string }) {
  return (
    <span
      className="block aspect-square h-[42cqh] max-h-[80px] rounded-full shadow-[inset_-3px_-4px_10px_rgb(0_0_0/0.22),inset_2px_3px_7px_rgb(255_255_255/0.28)]"
      style={{ backgroundImage: faceBackground(seed) }}
    />
  );
}

export function CallStream({
  stream,
  muted,
  hidden,
  seed,
  mirror = false,
  fit = "cover",
}: {
  stream: MediaStream | null;
  muted: boolean;
  hidden?: boolean;
  /** Whose face stands in when the camera is off. */
  seed: string;
  mirror?: boolean;
  /** A shared screen is letterboxed so nothing on it is cropped away. */
  fit?: "cover" | "contain";
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hasVideo = !hidden && !!stream && stream.getVideoTracks().length > 0;
  // Judged once a frame is in: a camera still coming isn't a frozen one.
  const [ready, setReady] = useState(false);
  const look = useVideoLook(videoRef, { active: hasVideo && ready, fit, freeze: fit === "cover" && !mirror });

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.srcObject !== stream) {
      video.srcObject = stream;
      setReady(false);
    }
    const shown = () => setReady(!!video.videoWidth);
    shown();
    video.addEventListener("loadeddata", shown);
    return () => video.removeEventListener("loadeddata", shown);
  }, [stream]);

  return (
    <>
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={muted}
        style={lookStyle(look)}
        className={`w-full h-full transition-[filter,transform] duration-[400ms] ease-out ${fit === "contain" ? "object-contain" : "object-cover"} ${mirror ? "-scale-x-100" : ""} ${hasVideo ? "" : "invisible"}`}
      />
      {/* Their picture stopped moving: their face over it until it moves again. */}
      {hasVideo && (
        <div
          aria-hidden
          className={`pointer-events-none absolute inset-0 flex items-center justify-center transition-opacity duration-[400ms] [container-type:size] ${look.frozen ? "opacity-100" : "opacity-0"}`}
        >
          <FaceFill seed={seed} />
        </div>
      )}
      {!hasVideo && (
        <div className="absolute inset-0 bg-card flex items-center justify-center [container-type:size]">
          <FaceFill seed={seed} />
        </div>
      )}
    </>
  );
}
