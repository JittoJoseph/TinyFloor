import { CHARACTER_CATALOG, characterLayers, characterOrDefault } from "shared-protocol/character";

/**
 * Every character drawn anywhere (the floor, the doors, the creator, the
 * website's pictures) comes from here: its layers (shared-protocol
 * character.ts) stacked once into one sheet, kept for everyone who wears it.
 *
 * A sheet is frames of 32×64: idle (0 to 23) and walking (24 to 47), six a
 * direction (right, up, left, down), then seated, six a direction too (48 to
 * 71: down, left, right, up), as the floor counts them.
 */
export const [FRAME_W, FRAME_H] = CHARACTER_CATALOG.frame;
const MOVING = CHARACTER_CATALOG.frames;
export type Facing = "right" | "up" | "left" | "down";
const FACINGS: Facing[] = ["right", "up", "left", "down"];
export const SIT_ORDER: Facing[] = ["down", "left", "right", "up"];
/** Frames a pose loops through: the pack's idle, six a direction. */
const STEPS = 6;
export const SHEET_FRAMES = MOVING + SIT_ORDER.length * STEPS;
/**
 * Seated: the pack draws sitting only side on, and nobody sits sideways
 * here, so it's the standing idle for that direction, side views nudged to
 * lean towards the desk. The desk and the chair hide the legs, so what shows is
 * the idle's breathing and the turn of the head, and facing up, the shirt over
 * the chair's back: someone at their desk, not a picture of one.
 */
const SIT: Record<Facing, { frame: number; dx: number; dy: number }> = {
  down: { frame: 18, dx: 0, dy: 0 },
  left: { frame: 12, dx: -4, dy: 0 },
  right: { frame: 0, dx: 4, dy: 0 },
  up: { frame: 6, dx: 0, dy: 0 },
};

/**
 * Seated, the idle's breath at rest: the pack's idle (still, still, in, held,
 * out, settling) runs evenly, a breath every 0.6s, right for someone waiting
 * about; at a desk it's a long still, then the breath, about one every two
 * seconds. Each step of the idle (the first of its two still frames) and how
 * long it shows.
 */
export const SEATED_BREATH: ReadonlyArray<readonly [step: number, ms: number]> = [
  [0, 1400],
  [2, 100],
  [3, 200],
  [4, 100],
  [5, 100],
];
const BREATH_MS = SEATED_BREATH.reduce((total, [, ms]) => total + ms, 0);

/** Where in a seated breath a page's clock (lib's ten steps a second) is. */
export function seatedStep(step: number): number {
  let at = (step * 100) % BREATH_MS;
  for (const [frame, ms] of SEATED_BREATH) {
    if (at < ms) return frame;
    at -= ms;
  }
  return 0;
}

/** The frame to show: standing, walking or seated, facing a way, on the step of six it's at. */
export function frameOf(motion: "idle" | "walk" | "sit", facing: Facing, step = 0): number {
  if (motion === "sit") return MOVING + SIT_ORDER.indexOf(facing) * STEPS + (step % STEPS);
  return (motion === "walk" ? 24 : 0) + FACINGS.indexOf(facing) * STEPS + (step % STEPS);
}

const images = new Map<string, Promise<HTMLImageElement>>();
function image(url: string): Promise<HTMLImageElement> {
  let found = images.get(url);
  if (!found) {
    found = new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => {
        images.delete(url);
        reject(new Error(`${url} didn't load`));
      };
      element.src = url;
    });
    images.set(url, found);
  }
  return found;
}

/**
 * Sheets drawn, the most recently used last. A sheet is a few hundred
 * kilobytes, so only so many are kept: the floor's sprites keep their own
 * (Phaser holds the canvas), and a creator trying looks on draws stills
 * (drawFrame) rather than sheets.
 */
const SHEETS_KEPT = 40;
/** Starts loading what these characters are drawn from, so they draw at once when they're shown. */
export function preloadCharacters(characters: string[]) {
  for (const character of characters) for (const url of characterLayers(character)) void image(url).catch(() => {});
}

const sheets = new Map<string, Promise<HTMLCanvasElement>>();
const ready = new Map<string, HTMLCanvasElement>();

/** A character's sheet, drawn the first time anyone asks and kept while it's in use. */
export function characterSheet(character: string): Promise<HTMLCanvasElement> {
  const key = characterOrDefault(character);
  let sheet = sheets.get(key);
  if (sheet) {
    sheets.delete(key);
  } else {
    sheet = draw(characterLayers(key)).then((canvas) => {
      ready.set(key, canvas);
      return canvas;
    });
    sheet.catch(() => {
      sheets.delete(key);
      ready.delete(key);
    });
  }
  sheets.set(key, sheet);
  for (const old of sheets.keys()) {
    if (sheets.size <= SHEETS_KEPT) break;
    sheets.delete(old);
    ready.delete(old);
  }
  return sheet;
}

/** The sheet, if it's drawn already: for drawing without waiting a frame. */
export const drawnSheet = (character: string): HTMLCanvasElement | undefined => ready.get(characterOrDefault(character));

/**
 * One standing or walking frame of a character, drawn at the art's size onto
 * a context: from its sheet if it has one, otherwise straight from its
 * layers, without drawing a sheet. For still pictures of many characters.
 * `current` says whether it's still wanted once the layers have loaded.
 */
export async function drawFrame(context: CanvasRenderingContext2D, character: string, frame: number, current = () => true): Promise<void> {
  const sheet = drawnSheet(character);
  const sources = sheet ? [sheet] : await Promise.all(characterLayers(character).map(image));
  if (!current()) return;
  context.clearRect(0, 0, FRAME_W, FRAME_H);
  for (const source of sources) context.drawImage(source, frame * FRAME_W, 0, FRAME_W, FRAME_H, 0, 0, FRAME_W, FRAME_H);
}

async function draw(urls: string[]): Promise<HTMLCanvasElement> {
  const layers = await Promise.all(urls.map(image));
  const canvas = document.createElement("canvas");
  canvas.width = FRAME_W * SHEET_FRAMES;
  canvas.height = FRAME_H;
  // Kept in memory, not on the graphics card: a reset there wipes canvases kept on it, and the
  // floor (its characters' textures) and every picture of them draw from this one after.
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.imageSmoothingEnabled = false;
  for (const layer of layers) context.drawImage(layer, 0, 0, FRAME_W * MOVING, FRAME_H, 0, 0, FRAME_W * MOVING, FRAME_H);
  // The seated poses, each frame kept to its own as it's nudged.
  SIT_ORDER.forEach((facing, n) => {
    const { frame, dx, dy } = SIT[facing];
    const width = FRAME_W - Math.abs(dx);
    for (let step = 0; step < STEPS; step++) {
      const from = (frame + step) * FRAME_W + Math.max(0, -dx);
      context.drawImage(canvas, from, 0, width, FRAME_H - dy, (MOVING + n * STEPS + step) * FRAME_W + Math.max(0, dx), dy, width, FRAME_H - dy);
    }
  });
  return canvas;
}
