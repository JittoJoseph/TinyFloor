import type { VideoQuality } from "shared-protocol/messages";

/**
 * Whether a received camera is more than the connection can carry, and so
 * stepped down a layer for a while. The SFU is told to keep forwarding the
 * layer asked for (`priorityOrdering: "none"`): its own estimate held people
 * who send a camera themselves at 360p on links with room to spare. So the
 * viewer judges from what actually arrives, once a second: packets lost, the
 * picture frozen, or packets arriving with no new picture. STRAINED_OF such
 * seconds within the last WINDOW step that camera down one layer.
 *
 * Lost packets say the connection is short, so then no camera is asked for
 * above that layer for HOLD_MS (twice as long each time it strains again soon
 * after). A picture that only froze may be the sender's doing or this
 * computer's decoding, so then only that camera is held down.
 */
const WINDOW_MS = 5000;
const STRAINED_OF = 3;
/** Frozen this long within a second, or this share of its packets lost (out of at least MIN_PACKETS). */
const FROZEN_S = 0.25;
const LOST_SHARE = 0.04;
const MIN_PACKETS = 20;
/** After a change of layer or a new subscription, the picture takes a moment to settle (a new keyframe): those seconds aren't judged. */
const SETTLE_MS = 4000;
const HOLD_MS = 20_000;
const HOLD_MOST_MS = 160_000;
/** Strained again within this long of the last time, it is held longer. */
const STRIKES_FOR_MS = 120_000;

const LOWER: Record<VideoQuality, VideoQuality | null> = { high: "medium", medium: "low", low: null };
const SHARPNESS: Record<VideoQuality, number> = { low: 0, medium: 1, high: 2 };

/** One second of a received camera. */
export interface StrainSample {
  /** Seconds of freezing added this second. */
  frozenS: number;
  lost: number;
  received: number;
  /** Whether new pictures were decoded. */
  decoded: boolean;
}

/** What went wrong in a second: packets lost, the picture stuck, or nothing. */
export function strained(sample: StrainSample): "lost" | "stuck" | null {
  const total = sample.lost + sample.received;
  if (total >= MIN_PACKETS && sample.lost / total > LOST_SHARE) return "lost";
  if (sample.frozenS >= FROZEN_S || (!sample.decoded && sample.received > 0)) return "stuck";
  return null;
}

interface Hold {
  ceiling: VideoQuality;
  until: number;
  strikes: number;
  at: number;
}

interface Watch {
  recent: { at: number; lost: boolean }[];
  settleUntil: number;
  hold: Hold | null;
}

/** A hold at `lower` from now, stricter and longer if the last one was recent. */
function holdAt(previous: Hold | null, lower: VideoQuality, now: number): Hold {
  const strikes = previous && now - previous.at < STRIKES_FOR_MS ? previous.strikes + 1 : 0;
  const ceiling = previous && now < previous.until && SHARPNESS[previous.ceiling] < SHARPNESS[lower] ? previous.ceiling : lower;
  return { ceiling, until: now + Math.min(HOLD_MS * 2 ** strikes, HOLD_MOST_MS), strikes, at: now };
}

const below = (wanted: VideoQuality, hold: Hold | null, now: number) =>
  hold && now < hold.until && SHARPNESS[wanted] > SHARPNESS[hold.ceiling] ? hold.ceiling : wanted;

export class VideoStrain {
  private readonly watches = new Map<string, Watch>();
  /** Held for the whole connection (packets lost). */
  private hold: Hold | null = null;

  private watch(mid: string, now: number): Watch {
    let watch = this.watches.get(mid);
    if (!watch) {
      watch = { recent: [], settleUntil: now + SETTLE_MS, hold: null };
      this.watches.set(mid, watch);
    }
    return watch;
  }

  /** The camera changed layer: what came before says nothing about the new one. */
  changed(mid: string, now: number) {
    const watch = this.watch(mid, now);
    watch.recent = [];
    watch.settleUntil = now + SETTLE_MS;
  }

  /**
   * A second of the camera at the layer it is on. Returns the layer to step
   * down to when it has been strained, else null.
   */
  sample(mid: string, quality: VideoQuality, sample: StrainSample, now: number): VideoQuality | null {
    const watch = this.watch(mid, now);
    if (now < watch.settleUntil) return null;
    watch.recent = watch.recent.filter((second) => now - second.at < WINDOW_MS);
    const kind = strained(sample);
    if (kind) watch.recent.push({ at: now, lost: kind === "lost" });
    const lower = LOWER[quality];
    if (!lower || watch.recent.length < STRAINED_OF) return null;
    if (watch.recent.some((second) => second.lost)) this.hold = holdAt(this.hold, lower, now);
    else watch.hold = holdAt(watch.hold, lower, now);
    this.changed(mid, now);
    return lower;
  }

  /** The sharpest the camera may be asked for now: the quality wanted, or less while held down. */
  allowed(mid: string, wanted: VideoQuality, now: number): VideoQuality {
    return below(below(wanted, this.hold, now), this.watches.get(mid)?.hold ?? null, now);
  }

  forget(mid: string) {
    this.watches.delete(mid);
  }

  mids(): string[] {
    return [...this.watches.keys()];
  }
}
