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
 * - `stage`: the Meetings page on a computer. Everyone in an even grid of
 *   cards the same size, however many: past what fits (GRID_MOST), the last
 *   card is "+n more" and the rest go to who talked lately, then cameras.
 *   With a screen shared, the screen is the big card and a column runs
 *   beside it: any other screens shared, small, then people (you are drawn
 *   there too, from your own camera).
 * - `phone`: the Meetings page on a phone. The same, with a smaller grid,
 *   and two under the big card.
 * - `board`: a board open with the meeting beside it (board/CallAside): the
 *   person talking at 360p and one or two others small, no grid and no
 *   screens, exactly the column's cards.
 * - `boardChat`: the same with the meeting's chat open in the column: only
 *   the person talking (or the screen being shared), small.
 * - `mini`: the card over the floor or another view. The big card's person, small.
 * - `hidden`: the tab isn't showing. Voices only.
 */
export type StageMode = "stage" | "phone" | "board" | "boardChat" | "mini" | "hidden";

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
  /** Other screens being shared, small at the top of the column: whose, in the order they started. */
  screens: string[];
  /** Everyone sharing a screen, as of this stage: so the next one can tell a share that just started. */
  sharing: string[];
  /**
   * Others each in a card of the same size, in the order they took their
   * places: with nothing shared. Everyone, while they fit;
   * past that the grid's last card is "+n more" (`more`). Null when the stage
   * is the big card and its column.
   */
  grid: string[] | null;
  /** How many more are in the meeting than the stage shows: the "+n more" card. */
  more: number;
  /** What to receive, and how sharp: never more than the cards on screen. */
  videos: VideoWant[];
  /** When to look again: a change of speaker waiting out its pause. */
  recheckIn: number | null;
}

export const EMPTY_STAGE: Stage = { focus: null, focusSince: 0, side: [], screens: [], sharing: [], grid: null, more: 0, videos: [], recheckIn: null };

/**
 * Most others shown each in a card of their own (you make one more): a grid of
 * nine on a computer, four on a phone. Past it, one of those cards is "+n more".
 */
export const GRID_MOST: Record<StageMode, number> = { stage: 8, phone: 3, board: 0, boardChat: 0, mini: 0, hidden: 8 };
/** How sharp each camera in the grid is received: the fewer cards, the bigger each is. */
const gridQuality = (count: number): VideoQuality => (count <= 1 ? "high" : count <= 3 ? "medium" : "low");

/**
 * Cards in the column beside the big one, not counting yours: other screens
 * first, then people. One goes to "+n more" when there are more.
 */
const SIDE: Record<StageMode, number> = { stage: 3, phone: 2, board: 2, boardChat: 0, mini: 0, hidden: 3 };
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
  boardChat: { focus: "medium", screen: "low" },
  mini: { focus: "low", screen: "low" },
  hidden: { focus: "low", screen: "low" },
};

/**
 * Chooses what the stage shows, the way Meet's spotlight does, and so whose
 * video to receive: only what's on screen, which is a handful of streams
 * however big the meeting. The big card is a shared screen: the one you
 * picked, else the newest, so a share takes the stage the moment it starts.
 * With no screen it's whoever is talking (once the one before has paused), or,
 * before anyone has spoken, the first on camera, else the first to arrive:
 * that's for the floor's card and the board's column, the stage being a grid.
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
  screenPick = null,
  gridMost,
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
  /** The screen you chose to see big, of several being shared: whose. */
  screenPick?: string | null;
  /** Fewer cards than GRID_MOST, while something else takes room beside the grid (chat): never more. */
  gridMost?: number;
  now?: number;
}): Stage {
  if (!peers.length) return EMPTY_STAGE;
  const here = new Set(peers.map((peer) => peer.id));
  const heard = (id: string) => (speaking.has(id) ? now : (spokeAt.get(id) ?? 0));
  const order = new Map(peers.map((peer, index) => [peer.id, index]));
  const camera = new Set(peers.filter((peer) => peer.cameraOn).map((peer) => peer.id));
  // Beside a board, screens aren't shown: the column is people.
  const sharing = mode === "board" || mode === "boardChat" ? [] : peers.filter((peer) => peer.screen).map((peer) => peer.id);

  // Nothing shared: a grid, everyone the same size. Who would be the big card is still
  // worked out below, for the card over the floor and for when the grid gives way.
  const gridOn = !sharing.length && GRID_MOST[mode] > 0;
  const most = Math.max(2, Math.min(GRID_MOST[mode], gridMost ?? GRID_MOST[mode]));

  let recheckIn: number | null = null;
  let focus: Focus;
  if (sharing.length) {
    // The one you picked; else a share that just started; else the one already big; else the last.
    const started = sharing.filter((id) => !previous.sharing.includes(id));
    const kept = previous.focus?.kind === "screen" && sharing.includes(previous.focus.id) ? previous.focus.id : null;
    const picked = screenPick && sharing.includes(screenPick) ? screenPick : null;
    focus = { kind: "screen", id: picked ?? started[started.length - 1] ?? kept ?? sharing[sharing.length - 1] };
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

  const tier = (id: string) => (speaking.has(id) || now - heard(id) < TALKED_MS ? 2 : camera.has(id) ? 1 : 0);
  const quality = QUALITY[mode];
  const since = sameFocus ? previous.focusSince : now;

  if (gridOn) {
    let grid: string[];
    if (peers.length <= most) grid = peers.map((peer) => peer.id);
    else {
      // More than fit: the last card says how many more, and the rest go to who talked lately, then cameras.
      const places = most - 1;
      const chosen = keepPlaces({ candidates: peers.map((peer) => peer.id), room: places, previous: previous.grid ?? [], tier, heard, camera, order });
      if (previous.grid && previous.more > 0 && previous.grid.length === places) {
        // The same grid: someone who makes way leaves their card to whoever takes their place, so nobody else moves.
        const slots: (string | null)[] = previous.grid.map((id) => (chosen.includes(id) ? id : null));
        const newcomers = chosen.filter((id) => !slots.includes(id));
        for (let index = 0; index < slots.length && newcomers.length; index++) if (slots[index] === null) slots[index] = newcomers.shift()!;
        grid = [...slots.filter((id): id is string => id !== null), ...newcomers];
      } else {
        // A grid of another size (the chat opened or closed, more came): every card moves anyway, so in the order
        // people came, the same each time, and the grid comes back as it was.
        grid = [...chosen].sort((a, b) => order.get(a)! - order.get(b)!);
      }
      recheckIn = soonest(recheckIn, talkedRunsOut(grid, peers, { camera, speaking, heard, now }));
    }
    const videos: VideoWant[] = [];
    // As sharp as the cards are big, by how many would show with room for all: a grid made smaller for chat isn't made sharper.
    const sharp = gridQuality(Math.min(peers.length, GRID_MOST[mode]));
    if (mode !== "hidden") for (const id of grid) if (camera.has(id)) videos.push({ userId: id, kind: "camera", quality: sharp });
    return { focus, focusSince: since, side: [], screens: [], sharing, grid, more: peers.length - grid.length, videos, recheckIn };
  }

  // The column's top: the other screens, in the order they started (those already there first), leaving a card for people.
  const others = sharing.filter((id) => id !== focus.id);
  const screens = [...previous.screens.filter((id) => others.includes(id)), ...others.filter((id) => !previous.screens.includes(id))].slice(
    0,
    Math.max(0, SIDE[mode] - 1),
  );
  // Then people: everyone but the person in the big card (a screen's sharer can sit here).
  const candidates = peers.map((peer) => peer.id).filter((id) => !(focus.kind === "camera" && id === focus.id));
  const places = SIDE[mode] - screens.length;
  const room = places && candidates.length > places ? places - 1 : places;
  const chosen = keepPlaces({ candidates, room, previous: previous.side, tier, heard, camera, order });
  // Newcomers join at the end, so the ones already there don't move.
  const side = [...previous.side.filter((id) => chosen.includes(id)), ...chosen.filter((id) => !previous.side.includes(id))];
  const more = candidates.length - side.length;
  recheckIn = soonest(recheckIn, talkedRunsOut(side, peers.filter((peer) => candidates.includes(peer.id)), { camera, speaking, heard, now }));

  const videos: VideoWant[] = [];
  // Out of sight, the stage is still worked out, for coming back to; only the video stops.
  if (mode === "hidden") return { focus, focusSince: since, side, screens, sharing, grid: null, more, videos, recheckIn };
  if (focus.kind === "screen") videos.push({ userId: focus.id, kind: "screen", quality: quality.screen });
  else if (camera.has(focus.id)) videos.push({ userId: focus.id, kind: "camera", quality: quality.focus });
  // The other screens small: their low layer, a few frames a second, enough to see what each is.
  for (const id of screens) videos.push({ userId: id, kind: "screen", quality: "low" });
  for (const id of side) if (camera.has(id)) videos.push({ userId: id, kind: "camera", quality: "low" });

  return { focus, focusSince: since, side, screens, sharing, grid: null, more, videos, recheckIn };
}

/**
 * Who gets the places there are: who talked in the last half minute, most
 * recent first, then cameras that are on, then everyone else. Someone
 * already in a place keeps it until a newcomer ranks higher or has clearly
 * spoken since, so nobody jumps about while two people trade words.
 */
function keepPlaces({
  candidates,
  room,
  previous,
  tier,
  heard,
  camera,
  order,
}: {
  candidates: string[];
  room: number;
  previous: readonly string[];
  tier: (id: string) => number;
  heard: (id: string) => number;
  camera: ReadonlySet<string>;
  order: ReadonlyMap<string, number>;
}): string[] {
  const ranked = [...candidates].sort(
    (a, b) => tier(b) - tier(a) || heard(b) - heard(a) || Number(camera.has(b)) - Number(camera.has(a)) || order.get(a)! - order.get(b)!,
  );
  let chosen = ranked.slice(0, room);
  for (const kept of previous) {
    if (!candidates.includes(kept) || chosen.includes(kept) || chosen.length < room) continue;
    // Only a newcomer can be the one to make way: someone else already there isn't pushed out by this.
    const newcomers = chosen.filter((id) => !previous.includes(id));
    if (!newcomers.length) continue;
    const weakest = newcomers.reduce((low, id) => (tier(id) < tier(low) || (tier(id) === tier(low) && heard(id) < heard(low)) ? id : low), newcomers[0]);
    if (tier(kept) >= tier(weakest) && heard(weakest) - heard(kept) < SWAP_MS) chosen = chosen.map((id) => (id === weakest ? kept : id));
  }
  return chosen;
}

/**
 * Someone holding a place only for having talked lately, with a camera left
 * out: when that runs out, so the stage looks again then. Null for never.
 */
function talkedRunsOut(
  shown: readonly string[],
  everyone: readonly StagePerson[],
  { camera, speaking, heard, now }: { camera: ReadonlySet<string>; speaking: ReadonlySet<string>; heard: (id: string) => number; now: number },
): number | null {
  if (!everyone.some((peer) => camera.has(peer.id) && !shown.includes(peer.id))) return null;
  let soon: number | null = null;
  for (const id of shown) {
    if (camera.has(id) || speaking.has(id) || now - heard(id) >= TALKED_MS) continue;
    soon = soonest(soon, Math.max(TALKED_MS - (now - heard(id)), 50));
  }
  return soon;
}

const soonest = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.min(a, b));

/** Whether two stages show the same thing, so nothing needs redrawing or asking for. */
export function sameStage(a: Stage, b: Stage): boolean {
  return (
    a.focus?.id === b.focus?.id &&
    a.focus?.kind === b.focus?.kind &&
    a.more === b.more &&
    (a.grid?.join() ?? "") === (b.grid?.join() ?? "") &&
    a.screens.join() === b.screens.join() &&
    a.sharing.join() === b.sharing.join() &&
    a.side.length === b.side.length &&
    a.side.every((id, index) => b.side[index] === id) &&
    a.videos.length === b.videos.length &&
    a.videos.every((video, index) => {
      const other = b.videos[index];
      return other.userId === video.userId && other.kind === video.kind && other.quality === video.quality;
    })
  );
}
