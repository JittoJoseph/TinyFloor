import atlas from "shared-protocol/catalog/atlas.json";
import { paintShell } from "shared-protocol/shell";
import { FLOOR, type Floor } from "shared-protocol/map";

/** The floor sheet the walls and floors are painted from: the room builder's, and more floors, at an address naming its hash (lab/build.mjs). */
const SHEET = `/${atlas.sheet}`;

type Walls = HTMLCanvasElement;
type Painted = { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> };

/** Each floor's picture, painted once: Campus's, and an office's own (an admin can publish another while it's open). */
const painting = new Map<Floor, Promise<Walls>>();
const painted = new Map<Floor, Walls>();

/**
 * The floor's walls and floors as one picture (shared-protocol shell.ts),
 * painted once a page: started with the floor's other files (floorWarmup),
 * while the office is still being read, so the scene finds it ready. Painted
 * in a worker where the browser has one that can draw, so the page isn't
 * held up starting the floor meanwhile; on the page itself otherwise. Either
 * way it ends up on a canvas on the page, which every browser draws from.
 */
export function floorWalls(floor: Floor = FLOOR): Promise<Walls> {
  let started = painting.get(floor);
  if (!started) {
    started = (canPaintAway() ? paintAway(floor).catch(() => paintHere(floor)) : paintHere(floor)).then(
      (walls) => {
        painted.set(floor, walls);
        return walls;
      },
      (error) => {
        painting.delete(floor);
        throw error;
      },
    );
    painting.set(floor, started);
  }
  return started;
}

/** The picture, if it's painted by now. */
export const floorWallsNow = (floor: Floor = FLOOR): Walls | null => painted.get(floor) ?? null;

const canPaintAway = () => typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined" && typeof createImageBitmap !== "undefined";

function paintAway(floor: Floor): Promise<Walls> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./floorWalls.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<Painted | null>) => {
      worker.terminate();
      if (event.data) resolve(onCanvas(event.data));
      else reject(new Error("walls not painted"));
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(event);
    };
    worker.postMessage({ sheet: SHEET, shell: floor.shell });
  });
}

function onCanvas({ width, height, data }: Painted): Walls {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [width, height];
  // Kept in memory, not on the graphics card: a reset there (sleep and wake, a driver hiccup) wipes
  // canvases kept on it, and the floor reloads its picture from this one after (willReadFrequently says so).
  canvas.getContext("2d", { willReadFrequently: true })!.putImageData(new ImageData(data, width, height), 0, 0);
  return canvas;
}

async function paintHere(floor: Floor): Promise<Walls> {
  const sheet = new Image();
  sheet.src = SHEET;
  await sheet.decode();
  const source = document.createElement("canvas");
  [source.width, source.height] = [sheet.width, sheet.height];
  const context = source.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(sheet, 0, 0);
  const pixels = paintShell(floor.shell, { width: sheet.width, height: sheet.height, data: context.getImageData(0, 0, sheet.width, sheet.height).data });
  return onCanvas(pixels as Painted);
}
