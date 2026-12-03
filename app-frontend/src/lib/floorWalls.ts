import atlas from "shared-protocol/catalog/atlas.json";
import { paintShell } from "shared-protocol/shell";
import { FLOOR } from "shared-protocol/map";

/** The floor sheet the walls and floors are painted from: the room builder's, and more floors, at an address naming its hash (lab/build.mjs). */
const SHEET = `/${atlas.sheet}`;

type Walls = HTMLCanvasElement;
type Painted = { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> };

let painting: Promise<Walls> | null = null;
let painted: Walls | null = null;

/**
 * The floor's walls and floors as one picture (shared-protocol shell.ts),
 * painted once a page: started with the floor's other files (floorWarmup),
 * while the office is still being read, so the scene finds it ready. Painted
 * in a worker where the browser has one that can draw, so the page isn't
 * held up starting the floor meanwhile; on the page itself otherwise. Either
 * way it ends up on a canvas on the page, which every browser draws from.
 */
export function floorWalls(): Promise<Walls> {
  painting ??= (canPaintAway() ? paintAway().catch(paintHere) : paintHere()).then(
    (walls) => (painted = walls),
    (error) => {
      painting = null;
      throw error;
    },
  );
  return painting;
}

/** The picture, if it's painted by now. */
export const floorWallsNow = (): Walls | null => painted;

const canPaintAway = () => typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined" && typeof createImageBitmap !== "undefined";

function paintAway(): Promise<Walls> {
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
    worker.postMessage({ sheet: SHEET, shell: FLOOR.shell });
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

async function paintHere(): Promise<Walls> {
  const sheet = new Image();
  sheet.src = SHEET;
  await sheet.decode();
  const source = document.createElement("canvas");
  [source.width, source.height] = [sheet.width, sheet.height];
  const context = source.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(sheet, 0, 0);
  const pixels = paintShell(FLOOR.shell, { width: sheet.width, height: sheet.height, data: context.getImageData(0, 0, sheet.width, sheet.height).data });
  return onCanvas(pixels as Painted);
}
