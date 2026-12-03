import { MOVEMENT_SPEED, RUN_SPEED, TILE_SIZE, tileToPixel } from "web-shared/lib/types";
import { advanceAlongPath, advanceHeading, type NavGrid, type Vec } from "./Navigation";
import type { RadarGesture } from "@/components/radar/RadarMap";

/** Within this of you, someone is near enough to talk to: the floor's own reach (ProximityManager). */
export const TALK_REACH = 2.5 * TILE_SIZE;

/** Someone's dot: where they are on the floor, in its pixels, and where they're going. */
interface Dot extends Vec {
  heading: number | null;
  run: boolean;
  path: Vec[];
}

/**
 * Where everyone is, for the radar (components/radar), kept from what the
 * room says rather than read off the floor: the floor draws on the page's
 * frames, which stop while the tab is hidden, and the radar is for exactly
 * then. Each dot walks the way the floor walks them (PlayerManager), on the
 * same grid, a step each time the radar draws.
 */
class RadarFloor {
  private dots = new Map<string, Dot>();
  private nav: NavGrid | null = null;
  private self: () => Vec | null = () => null;
  private last = 0;
  private waves: RadarGesture[] = [];
  /** Who you are on the floor. */
  selfId: string | null = null;

  /** The floor's grid and your own place on it, while the floor is up. */
  attach(nav: NavGrid, selfId: string, self: () => Vec | null) {
    this.nav = nav;
    this.selfId = selfId;
    this.self = self;
  }

  detach() {
    this.nav = null;
    this.selfId = null;
    this.self = () => null;
    this.dots.clear();
    this.waves = [];
  }

  /** A wave or a poke, anyone's, for the radar to play over their dots. */
  gesture(from: string, to: string, kind: RadarGesture["kind"]) {
    const at = Date.now();
    this.waves = [...this.waves.filter((one) => at - one.at < 3000), { from, to, kind, at }];
  }

  gestures(): readonly RadarGesture[] {
    return this.waves;
  }

  /** The room's word on everyone, on arriving or coming back: it replaces what we had. */
  reset() {
    this.dots.clear();
  }

  /** Someone here, standing at a tile. */
  place(id: string, tileX: number, tileY: number) {
    const at = tileToPixel(tileX, tileY);
    this.dots.set(id, { x: at.x, y: at.y, heading: null, run: false, path: [] });
  }

  /** Where they are, and the way they're walking on from there (as PlayerManager.updatePlayerPosition). */
  moved(id: string, tileX: number, tileY: number, heading?: number, run = false) {
    const dot = this.dots.get(id);
    if (!dot) return this.place(id, tileX, tileY);
    const at = tileToPixel(tileX, tileY);
    dot.heading = heading ?? null;
    dot.run = heading !== undefined && run;
    // Far off from where we had them (a dropped message, a long while unseen): there at once.
    if (Math.hypot(dot.x - at.x, dot.y - at.y) > TILE_SIZE * 3) {
      dot.x = at.x;
      dot.y = at.y;
      dot.path = [];
      return;
    }
    dot.path = [at];
  }

  /** Walking to a tile, by the way round the floor would take them. */
  walking(id: string, tileX: number, tileY: number, run = false) {
    const dot = this.dots.get(id);
    if (!dot) return this.place(id, tileX, tileY);
    dot.heading = null;
    dot.run = run;
    dot.path = this.nav?.buildPath(dot.x, dot.y, tileX, tileY) ?? [];
    if (!dot.path.length) {
      const at = tileToPixel(tileX, tileY);
      dot.x = at.x;
      dot.y = at.y;
    }
  }

  left(id: string) {
    this.dots.delete(id);
  }

  /** You, on the floor, in its pixels. */
  me(): Vec | null {
    return this.self();
  }

  /**
   * Everyone a step on, for the time since the last step. After a long gap
   * (nothing drew it) a walk is taken as done rather than replayed, and a
   * walk along a heading as stopped: they've said where they stopped since.
   */
  step(now: number): ReadonlyMap<string, Readonly<Vec>> {
    // Each window keeps its own clock: one going back (a new window) is no time at all.
    const gap = this.last ? Math.max(0, (now - this.last) / 1000) : 0;
    this.last = now;
    for (const dot of this.dots.values()) {
      if (gap > 2) {
        const end = dot.path[dot.path.length - 1];
        if (end) {
          dot.x = end.x;
          dot.y = end.y;
        }
        dot.path = [];
        continue;
      }
      let step = (dot.run ? RUN_SPEED : MOVEMENT_SPEED) * gap;
      if (dot.path.length) {
        advanceAlongPath(dot, dot.path, step);
        step = 0;
      }
      if (step > 0 && dot.heading !== null && this.nav && !advanceHeading(dot, dot.heading, step, this.nav)) dot.heading = null;
    }
    return this.dots;
  }
}

export const radarFloor = new RadarFloor();
