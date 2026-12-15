import type { VideoQuality } from "shared-protocol/messages";
import type { VideoWant } from "./SfuMeeting";

/** Someone else in the meeting, as far as the stage cares: whether there's a camera or a screen to show. */
export interface StagePerson {
  id: string;
  cameraOn: boolean;
  screen: boolean;
}

/**
 * Where the meeting is being looked at, which decides how much of it is shown
 * (docs/calls.md):
 *
 * - `stage`: the Meetings page on a computer. Everyone in an even grid while
 *   there are few enough (GRID_MOST); past that, or with a screen shared or
 *   someone pinned, one big card and a column of three beside it (you are
 *   drawn there too, from your own camera).
 * - `phone`: the Meetings page on a phone. The same, with a smaller grid,
 *   and two under the big card.
 * - `board`: a board open with the meeting beside it (board/CallAside): the
 *   person talking at 360p and one or two others small, no grid and no
 *   screens, exactly the column's cards.
 * - `mini`: the card over the floor or another view. The big card's person, small.
 * - `hidden`: the tab isn't showing. Voices only.
 */
export type StageMode = "stage" | "phone" | "board" | "mini" | "hidden";

/** Someone, or someone's shared screen, kept big by your choice (yours alone: nobody else sees it). */
export interface Pin {
  id: string;
  kind: "camera" | "screen";
}

/** What fills the big card: someone (their camera or their circle), or a shared screen. */
export interface Focus {
  id: string;
  kind: "camera" | "screen";
}

export interface Stage {
  /** The big card. Null with nobody else here: then it's you. */
  focus: Focus | null;
  /** Since when the big card has shown who it shows, so it doesn't flick between two people. */
  focusSince: number;
  /** Who sits in the column beside it, besides you, in the order they took their places. */
  side: string[];
  /**
   * Everyone else, each in a card of the same size, in the order they came:
   * a small meeting, with nothing shared and nobody pinned. Null when the
   * stage is the big card and its column.
   */
  grid: string[] | null;
  /** How many more are in the meeting than the stage shows. */
  more: number;
  /** What you pinned, while it's still there to show. */
  pinned: Pin | null;
  /** What to receive, and how sharp: never more than the cards on screen. */
  videos: VideoWant[];
  /** When to look again: a change of speaker waiting out its pause. */
  recheckIn: number | null;
}

export const EMPTY_STAGE: Stage = { focus: null, focusSince: 0, side: [], grid: null, more: 0, pinned: null, videos: [], recheckIn: null };

/** Most others shown each in a card of their own (you make one more): a grid of nine on a computer, four on a phone. */
export const GRID_MOST: Record<StageMode, number> = { stage: 8, phone: 3, board: 0, mini: 0, hidden: 8 };
/** How sharp each camera in the grid is received: the fewer cards, the bigger each is. */
const gridQuality = (count: number): VideoQuality => (count <= 1 ? "high" : count <= 3 ? "medium" : "low");

/** Others in the column beside the big card, at most. One goes to "+n more" when there are more. */
const SIDE: Record<StageMode, number> = { stage: 3, phone: 2, board: 2, mini: 0, hidden: 3 };
/** The big card moves to a new speaker only once the one it shows has been quiet this long... */
const QUIET_MS = 1200;
/** ...and has been shown at least this long. */
const DWELL_MS = 2500;
/** Someone in the column gives up their place only to someone who has spoken this much more recently. */
const SWAP_MS = 3000;
/** Talked this recently, someone has a place in the column with or without a camera; after that, cameras come first. */
const TALKED_MS = 30_000;

const QUALITY: Record<StageMode, { focus: VideoQuality; screen: VideoQuality }> = {
  stage: { focus: "high", screen: "high" },
  phone: { focus: "medium", screen: "high" },
  board: { focus: "medium", screen: "low" },
  mini: { focus: "low", screen: "low" },
  hidden: { focus: "low", screen: "low" },
};

/**
 * Chooses what the stage shows, the way Meet's spotlight does, and so whose
 * video to receive: only what's on screen, which is a handful of streams
 * however big the meeting. The big card is, in order: what you pinned, a
 * shared screen, whoever is talking (once the one before has paused), or,
 * before anyone has spoken, the first on camera, else the first to arrive.
 * The column holds who talked in the last half minute, most recent first,
 * then cameras that are on, then everyone else; someone already there keeps
 * their place until a newcomer ranks higher or has clearly spoken since, so
 * nobody jumps about while two people trade words. People who spoke long ago
 * with their camera off don't hold the column against cameras. You are never received: your
 * card is your own camera.
 */
export function chooseStage({
  peers,
  speaking,
  spokeAt,
  mode,
  previous,
  pin = null,
  now = Date.now(),
}: {
  /** Everyone else in the meeting, in the order they came. */
  peers: StagePerson[];
  /** Who is talking right now. */
  speaking: ReadonlySet<string>;
  /** When each person last started or stopped talking. */
  spokeAt: ReadonlyMap<string, number>;
  mode: StageMode;
  previous: Stage;
  pin?: Pin | null;
  now?: number;
}): Stage {
  if (!peers.length) return { ...EMPTY_STAGE, pinned: null };
  const here = new Set(peers.map((peer) => peer.id));
  const heard = (id: string) => (speaking.has(id) ? now : (spokeAt.get(id) ?? 0));
  const order = new Map(peers.map((peer, index) => [peer.id, index]));
  const camera = new Set(peers.filter((peer) => peer.cameraOn).map((peer) => peer.id));
  // Beside a board, screens aren't shown: the column is people.
  const sharing = mode === "board" ? [] : peers.filter((peer) => peer.screen).map((peer) => peer.id);

  // A pin holds while there's something to pin: they're still here (and still sharing, for a screen).
  const pinned = pin && here.has(pin.id) && (pin.kind === "camera" || sharing.includes(pin.id)) ? pin : null;

  // A small meeting, nothing shared and nobody pinned: everyone, the same size. Who would be the big card
  // is still worked out below, for the card over the floor and for when the grid gives way.
  const grid = !pinned && !sharing.length && peers.length <= GRID_MOST[mode] && GRID_MOST[mode] > 0 ? peers.map((peer) => peer.id) : null;

  let recheckIn: number | null = null;
  let focus: Focus;
  if (pinned) {
    focus = pinned;
  } else if (sharing.length) {
    const kept = previous.focus?.kind === "screen" && sharing.includes(previous.focus.id) ? previous.focus.id : null;
    focus = { kind: "screen", id: kept ?? sharing[sharing.length - 1] };
  } else {
    const loudest = peers.reduce<string | null>((best, peer) => (heard(peer.id) > (best ? heard(best) : 0) ? peer.id : best), null);
    const shown = previous.focus?.kind === "camera" && here.has(previous.focus.id) ? previous.focus.id : null;
    const first = peers.find((peer) => camera.has(peer.id))?.id ?? peers[0].id;
    if (!shown) {
      focus = { kind: "camera", id: loudest ?? first };
    } else if (loudest && loudest !== shown && heard(loudest) > heard(shown)) {
      const quietFor = speaking.has(shown) ? 0 : now - heard(shown);
      const shownFor = now - previous.focusSince;
      if (quietFor >= QUIET_MS && shownFor >= DWELL_MS) focus = { kind: "camera", id: loudest };
      else {
        focus = { kind: "camera", id: shown };
        // Look again once the pause is long enough, unless they start talking again first.
        if (!speaking.has(shown)) recheckIn = Math.max(QUIET_MS - quietFor, DWELL_MS - shownFor, 50);
      }
    } else {
      focus = { kind: "camera", id: shown };
    }
  }
  const sameFocus = previous.focus?.id === focus.id && previous.focus?.kind === focus.kind;

  // The column: everyone but the person in the big card (a screen's sharer can sit here).
  const candidates = peers.map((peer) => peer.id).filter((id) => !(focus.kind === "camera" && id === focus.id));
  const room = SIDE[mode] && candidates.length > SIDE[mode] ? SIDE[mode] - 1 : SIDE[mode];
  const tier = (id: string) => (speaking.has(id) || now - heard(id) < TALKED_MS ? 2 : camera.has(id) ? 1 : 0);
  const ranked = [...candidates].sort(
    (a, b) => tier(b) - tier(a) || heard(b) - heard(a) || Number(camera.has(b)) - Number(camera.has(a)) || order.get(a)! - order.get(b)!,
  );
  let chosen = ranked.slice(0, room);
  // Whoever was already there stays, unless the one they'd replace ranks higher or has clearly spoken since.
  for (const kept of previous.side) {
    if (!candidates.includes(kept) || chosen.includes(kept) || chosen.length < room) continue;
    // Only a newcomer can be the one to make way: someone else already there isn't pushed out by this.
    const newcomers = chosen.filter((id) => !previous.side.includes(id));
    if (!newcomers.length) continue;
    const weakest = newcomers.reduce((low, id) => (tier(id) < tier(low) || (tier(id) === tier(low) && heard(id) < heard(low)) ? id : low), newcomers[0]);
    if (tier(kept) >= tier(weakest) && heard(weakest) - heard(kept) < SWAP_MS) chosen = chosen.map((id) => (id === weakest ? kept : id));
  }
  // Newcomers join at the end, so the ones already there don't move.
  const side = [...previous.side.filter((id) => chosen.includes(id)), ...chosen.filter((id) => !previous.side.includes(id))];
  const more = candidates.length - side.length;
  // Someone in the column only for having talked lately, with a camera left out: look again when that runs out.
  if (!grid && side.some((id) => !camera.has(id)) && candidates.some((id) => camera.has(id) && !side.includes(id))) {
    for (const id of side) {
      if (camera.has(id) || speaking.has(id) || now - heard(id) >= TALKED_MS) continue;
      const left = Math.max(TALKED_MS - (now - heard(id)), 50);
      recheckIn = recheckIn === null ? left : Math.min(recheckIn, left);
    }
  }

  const quality = QUALITY[mode];
  const videos: VideoWant[] = [];
  const since = sameFocus ? previous.focusSince : now;
  // Out of sight, the stage is still worked out, for coming back to; only the video stops.
  if (mode === "hidden") return { focus, focusSince: since, side, grid, more, pinned, videos, recheckIn };
  if (grid) {
    // Every camera in the grid, as sharp as its card is big.
    const sharp = gridQuality(grid.length);
    for (const id of grid) if (camera.has(id)) videos.push({ userId: id, kind: "camera", quality: sharp });
    return { focus, focusSince: since, side: [], grid, more: 0, pinned, videos, recheckIn };
  }
  if (focus.kind === "screen") videos.push({ userId: focus.id, kind: "screen", quality: quality.screen });
  else if (camera.has(focus.id)) videos.push({ userId: focus.id, kind: "camera", quality: quality.focus });
  for (const id of side) if (camera.has(id)) videos.push({ userId: id, kind: "camera", quality: "low" });

  return { focus, focusSince: since, side, grid: null, more, pinned, videos, recheckIn };
}

/** Whether two stages show the same thing, so nothing needs redrawing or asking for. */
export function sameStage(a: Stage, b: Stage): boolean {
  return (
    a.focus?.id === b.focus?.id &&
    a.focus?.kind === b.focus?.kind &&
    a.more === b.more &&
    (a.grid?.join() ?? "") === (b.grid?.join() ?? "") &&
    a.pinned?.id === b.pinned?.id &&
    a.pinned?.kind === b.pinned?.kind &&
    a.side.length === b.side.length &&
    a.side.every((id, index) => b.side[index] === id) &&
    a.videos.length === b.videos.length &&
    a.videos.every((video, index) => {
      const other = b.videos[index];
      return other.userId === video.userId && other.kind === video.kind && other.quality === video.quality;
    })
  );
}
