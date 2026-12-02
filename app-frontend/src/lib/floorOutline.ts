import type * as Phaser from "phaser";

/**
 * One outline for everything on the floor you can use: a chair to sit on, a
 * board to draw on, the presents. It comes up when you're near enough to use
 * the thing, or point at it, so what the floor offers is plain to see.
 */
export const OUTLINE = 0xff4e00;
/** A board someone else is drawing on: green, seen from across the room. */
export const IN_USE = 0x22c55e;

export interface FloorBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Draws the outline round a box, at a depth (just in front of the thing, or behind what stands before it). */
export function drawOutline(ring: Phaser.GameObjects.Graphics, box: FloorBox, depth: number, color = OUTLINE, alpha = 0.9) {
  ring.setDepth(depth);
  ring.lineStyle(2, color, alpha);
  ring.strokeRoundedRect(box.x - 1, box.y - 1, box.w + 2, box.h + 2, 6);
}

const boxes = new Map<string, FloorBox>();

/** Where a picture's own pixels are, from its top left: its art without the empty space round it. */
export function opaqueBox(scene: Phaser.Scene, texture: string, frame: string, width: number, height: number): FloorBox {
  const key = `${texture}/${frame}`;
  const known = boxes.get(key);
  if (known) return known;
  // Read once, whole: asking the texture pixel by pixel reads the picture back thousands of times.
  const source = scene.textures.getFrame(texture, frame);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(source.source.image as CanvasImageSource, source.cutX, source.cutY, width, height, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] <= 32) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  const box = maxX < 0 ? { x: 0, y: 0, w: width, h: height } : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  boxes.set(key, box);
  return box;
}
