import { useSyncExternalStore } from "react";
import { FRAME_W, drawFrame, frameOf } from "./characterSheet";

/**
 * A character standing still, facing you, as one small picture made once and
 * shared by every circle that shows them: no canvas or drawing per avatar, so
 * a list of a hundred people costs a hundred backgrounds of a handful of
 * pictures. Only the head and shoulders are kept (from row `STILL_TOP` of the
 * 64-row frame), and drawn SCALE times over in hard pixels, so the browser
 * shrinks it to any size with clean edges rather than blurring the art up.
 */
export const STILL_TOP = 8;
const STILL_ROWS = 56;
const SCALE = 4;

const made = new Map<string, string>();
const making = new Set<string>();
const listeners = new Set<() => void>();

function make(character: string) {
  if (made.has(character) || making.has(character) || typeof document === "undefined") return;
  making.add(character);
  const frame = document.createElement("canvas");
  frame.width = FRAME_W;
  frame.height = 64;
  const context = frame.getContext("2d");
  if (!context) return;
  drawFrame(context, character, frameOf("idle", "down"))
    .then(() => {
      const big = document.createElement("canvas");
      big.width = FRAME_W * SCALE;
      big.height = STILL_ROWS * SCALE;
      const drawn = big.getContext("2d")!;
      drawn.imageSmoothingEnabled = false;
      drawn.drawImage(frame, 0, STILL_TOP, FRAME_W, STILL_ROWS, 0, 0, big.width, big.height);
      big.toBlob((blob) => {
        making.delete(character);
        if (!blob) return;
        made.set(character, URL.createObjectURL(blob));
        listeners.forEach((listener) => listener());
      });
    })
    .catch(() => making.delete(character));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The picture of a character standing still, once it's made (at once, after the first time). */
export function useCharacterStill(character: string): string | undefined {
  const url = useSyncExternalStore(
    subscribe,
    () => made.get(character),
    () => undefined,
  );
  if (!url) make(character);
  return url;
}

/** Where the still sits in a box `size` wide, its frame drawn `zoom` times the art and row `center` in the middle. */
export function stillPlacement(size: number, zoom: number, center: number) {
  return {
    backgroundSize: `${FRAME_W * zoom}px ${STILL_ROWS * zoom}px`,
    backgroundPosition: `${size / 2 - (FRAME_W / 2) * zoom}px ${size / 2 - (center - STILL_TOP) * zoom}px`,
  };
}
