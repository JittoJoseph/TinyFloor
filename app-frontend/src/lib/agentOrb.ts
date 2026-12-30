/**
 * The orb an agent is shown by in chat: a hundred or so dots that change places
 * with what it's up to. Listening, a ball packed like a sunflower's seeds with
 * a light drifting over it; thinking, the ball turning; working, three
 * crossing orbits; asking, a ring round a centre; off, the ball with its light
 * out. One look melts into the next.
 */
export type OrbLook = "listening" | "thinking" | "working" | "asking" | "off";
export type OrbWeights = Record<OrbLook, number>;

const TURN = Math.PI * 2;
const GOLDEN = 2.39996;
const DOTS = 96;
/** The ring round what it asks; the rest are its centre. */
const RING = 48;

/** Where a dot is in a look, at a time: x, y and depth, each -1 to 1, how strong it is, and how much bigger than usual. */
type Place = readonly [x: number, y: number, z: number, strength: number, fat: number];

/** A dot's place in the ball seen head on, packed evenly from the middle out. */
const seed = (dot: number, turn: number) => {
  const r = Math.sqrt((dot + 0.5) / DOTS);
  return [Math.cos(dot * GOLDEN + turn) * r, Math.sin(dot * GOLDEN + turn) * r] as const;
};

const PLACES: Record<OrbLook, (dot: number, t: number) => Place> = {
  listening(dot, t) {
    const [x, y] = seed(dot, t * 0.08);
    const lit = Math.max(0, 1 - Math.hypot(x - Math.cos(t * 0.9) * 0.5, y + 0.34 - Math.sin(t * 0.9) * 0.3) / 1.4) ** 1.25;
    const breath = 1.03 + 0.03 * Math.sin(t * 1.6);
    return [x * breath, y * breath, -0.2 + 1.2 * lit, 1, 0.84 + 0.56 * lit];
  },
  thinking(dot, t) {
    const y = 1 - (2 * (dot + 0.5)) / DOTS;
    const r = Math.sqrt(1 - y * y);
    const a = dot * GOLDEN + t * 1.5;
    const breath = 0.94 + 0.1 * Math.sin(t * 3.2 + dot * 1.7);
    return [Math.cos(a) * r * breath, y * breath, Math.sin(a) * r * breath, 1, 1];
  },
  working(dot, t) {
    const orbit = dot % 3;
    const along = Math.floor(dot / 3) / (DOTS / 3);
    const a = along * TURN + t * 0.25;
    const tilt = (orbit * TURN) / 6 + 0.26;
    const x = Math.cos(a);
    const y = Math.sin(a) * 0.36;
    // A bright head going round each orbit, its tail behind it.
    const behind = (((t * 0.62 + orbit / 3 - along) % 1) + 1) % 1;
    return [x * Math.cos(tilt) - y * Math.sin(tilt), x * Math.sin(tilt) + y * Math.cos(tilt), 0.75 - behind * 0.9, 0.24 + 0.76 * (1 - behind) ** 3, 1];
  },
  asking(dot) {
    if (dot < RING) return [Math.cos((dot / RING) * TURN) * 0.96, Math.sin((dot / RING) * TURN) * 0.96, 1, 0.9, 0.9];
    const r = Math.sqrt((dot - RING + 0.5) / (DOTS - RING)) * 0.36;
    return [Math.cos((dot - RING) * GOLDEN) * r, Math.sin((dot - RING) * GOLDEN) * r, 1, 1, 1];
  },
  off(dot) {
    const [x, y] = seed(dot, 0);
    return [x, y, 0, 0.75, 0.9];
  },
};
const LOOKS = Object.keys(PLACES) as OrbLook[];

export const weightsFor = (look: OrbLook) => Object.fromEntries(LOOKS.map((one) => [one, one === look ? 1 : 0])) as OrbWeights;

/** Moves the weights towards a look, over about a third of a second; `dt` of Infinity is at once. */
export function leanTo(weights: OrbWeights, look: OrbLook, dt: number) {
  const by = 1 - Math.exp(-dt * 7);
  for (const one of LOOKS) {
    const to = one === look ? 1 : 0;
    weights[one] = Math.abs(to - weights[one]) < 0.004 ? to : weights[one] + (to - weights[one]) * by;
  }
}

/** Draws it, `size` CSS pixels across, on a canvas made to that size. */
export function paintOrb(canvas: HTMLCanvasElement, size: number, weights: OrbWeights, t: number, ink: string) {
  const px = Math.round(size * Math.max(2, window.devicePixelRatio || 1));
  if (canvas.width !== px) canvas.width = canvas.height = px;
  const context = canvas.getContext("2d");
  if (!context) return;
  const reach = px * 0.43;
  // Smaller, the dots are a little fatter for their orb, or they'd vanish.
  const dotSize = px * (0.028 - 0.004 * Math.min(1, Math.max(0, (size - 16) / 20)));
  const live = LOOKS.filter((look) => weights[look] > 0);
  const total = live.reduce((sum, look) => sum + weights[look], 0) || 1;
  context.clearRect(0, 0, px, px);
  context.fillStyle = ink;
  for (let dot = 0; dot < DOTS; dot++) {
    let x = 0;
    let y = 0;
    let z = 0;
    let strength = 0;
    let fat = 0;
    for (const look of live) {
      const share = weights[look] / total;
      const place = PLACES[look](dot, t);
      x += place[0] * share;
      y += place[1] * share;
      z += place[2] * share;
      strength += place[3] * share;
      fat += place[4] * share;
    }
    const front = Math.min(1, Math.max(0, (z + 1) / 2));
    context.globalAlpha = Math.min(1, Math.max(0, strength * (0.03 + 0.97 * front ** 1.6)));
    context.beginPath();
    context.arc(px / 2 + x * reach, px / 2 + y * reach, dotSize * fat * (0.72 + 0.42 * front), 0, TURN);
    context.fill();
  }
}

/** Frames for every orb on screen, from one loop, 30 a second; it runs only while there's one to draw. */
const FRAME_MS = 1000 / 30;
const drawing = new Set<(now: number, dt: number) => void>();
let frame = 0;
let lastFrame = 0;

function tick(now: number) {
  frame = drawing.size ? requestAnimationFrame(tick) : 0;
  if (now - lastFrame < FRAME_MS - 2) return;
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  for (const draw of drawing) draw(now, dt);
}

export function onOrbFrame(draw: (now: number, dt: number) => void) {
  drawing.add(draw);
  if (!frame) frame = requestAnimationFrame(tick);
  return () => {
    drawing.delete(draw);
  };
}
