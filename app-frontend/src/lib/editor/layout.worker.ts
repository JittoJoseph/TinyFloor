/// <reference lib="webworker" />
import { CAMPUS_LAYOUT, layoutPieces, layoutProblems, layoutShell, type OfficeLayout } from "shared-protocol/layout";
import { attach } from "shared-protocol/plan";
import { paintShell, type ShellMap } from "shared-protocol/shell";
import { addRoom, deleteRoom, MEETING, ROOM_PRESETS, TILE } from "./model";
import type { EditorPiece, RoomPreview, ToEditor, ToWorker } from "./protocol";

// The office editor's heavy work, away from the page so dragging stays
// smooth: working a layout out into its walls and everything on its floor
// (the generator, ~60 ms), painting those walls (~250 ms), and checking it the
// way publishing will (~600 ms). Each answer carries the id it was asked
// with; the page keeps only the latest.

let sheet: Promise<{ width: number; height: number; data: Uint8ClampedArray }> | null = null;

function loadSheet(url: string) {
  sheet ??= (async () => {
    const image = await createImageBitmap(await (await fetch(url)).blob());
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    context.drawImage(image, 0, 0);
    return { width: image.width, height: image.height, data: context.getImageData(0, 0, image.width, image.height).data };
  })().catch((error) => {
    sheet = null;
    throw error;
  });
  return sheet;
}

type Built = {
  key: string;
  item: { id: string; mount?: string; seats?: Array<{ x: number; y: number }>; colliders?: Array<[number, number, number, number]> };
  x: number;
  y: number;
  depth: number;
  entry?: { id: string };
  seat?: unknown;
  generated?: boolean;
};

/** Where something put down stands: its base (its colliders) and its seats, every 8 px, from its top left. */
function feet({ item }: Built): Array<[number, number]> {
  const spots: Array<[number, number]> = (item.seats ?? []).map((seat) => [seat.x, seat.y]);
  for (const [cx, cy, w, h] of item.colliders ?? []) for (let y = cy; y < cy + h; y += 8) for (let x = cx; x < cx + w; x += 8) spots.push([x, y]);
  return spots;
}

function build(layout: OfficeLayout) {
  const { shell } = layoutShell(layout);
  const pieces: EditorPiece[] = layoutPieces(layout, shell).map(
    (piece: Built) => ({
      key: piece.key,
      frame: piece.item.id,
      x: piece.x,
      y: piece.y,
      depth: piece.depth,
      ...(piece.entry ? { entry: piece.entry.id } : {}),
      ...(piece.seat ? { seat: true } : {}),
      ...(piece.generated ? { generated: true } : {}),
      ...(piece.entry && piece.item.mount !== "wall" ? { feet: feet(piece) } : {}),
      ...(piece.entry && piece.item.seats?.length ? { sits: piece.item.seats.map((seat): [number, number] => [seat.x, seat.y]) } : {}),
    }),
  );
  pieces.sort((a, b) => a.depth - b.depth);
  const map: ShellMap = { size: shell.size, legend: shell.legend, rows: shell.rows } as ShellMap;
  return { shell: map, pieces };
}

/**
 * Each room the panel offers, built onto a bare office the way it would be
 * onto yours, and cut out: its walls and floor painted, and what the office
 * furnishes it with. Only the room's own few tiles are painted, not the floor.
 */
async function previews(sheetUrl: string): Promise<RoomPreview[]> {
  const source = await loadSheet(sheetUrl);
  let bare: OfficeLayout = CAMPUS_LAYOUT;
  for (const room of CAMPUS_LAYOUT.plan.rooms) if (room.id !== CAMPUS_LAYOUT.plan.main && room.id !== MEETING) bare = deleteRoom(bare, room.id);
  const main = bare.plan.rooms.find((room) => room.id === bare.plan.main)!;
  const [mx0, my0, mx1, my1] = main.rect;
  const middle = Math.floor((mx0 + mx1) / 2);
  const out: RoomPreview[] = [];
  for (const preset of ROOM_PRESETS) {
    const tries: Array<[number, number]> = [[middle, my1 + 6], [middle, my0 - 6], [mx0 - 6, Math.floor((my0 + my1) / 2)], [mx1 + 6, Math.floor((my0 + my1) / 2)]];
    let rect = null;
    for (const at of tries) if ((rect = attach(bare.plan, preset.size, at))) break;
    if (!rect) continue;
    const layout = addRoom(bare, preset, rect).layout;
    const { shell } = layoutShell(layout);
    // One tile round it, so its walls join up as they do on the floor; cut off after.
    const [x0, y0, x1, y1] = [rect[0] - 1, rect[1] - 1, rect[2] + 1, rect[3] + 1];
    const cut: ShellMap = { size: [x1 - x0 + 1, y1 - y0 + 1], legend: shell.legend, rows: shell.rows.slice(y0, y1 + 1).map((row: string) => row.slice(x0, x1 + 1)) } as ShellMap;
    const painted = paintShell(cut, source);
    const width = (rect[2] - rect[0] + 1) * TILE;
    const height = (rect[3] - rect[1] + 1) * TILE;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      const from = ((y + TILE) * painted.width + TILE) * 4;
      data.set(painted.data.subarray(from, from + width * 4), y * width * 4);
    }
    const [left, top, right, bottom] = [rect[0] * TILE, rect[1] * TILE, (rect[2] + 1) * TILE, (rect[3] + 1) * TILE];
    const pieces = (layoutPieces(layout, shell) as Array<{ item: { id: string }; x: number; y: number; depth: number }>)
      .filter((piece) => piece.x >= left - TILE && piece.y >= top - TILE && piece.x < right && piece.y < bottom)
      .sort((a, b) => a.depth - b.depth)
      .map((piece) => ({ frame: piece.item.id, x: piece.x - left, y: piece.y - top }));
    out.push({ key: preset.key, width, height, data, pieces });
  }
  return out;
}

const reply = (message: ToEditor, transfer: Transferable[] = []) => self.postMessage(message, transfer);

self.onmessage = async (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  try {
    if (message.t === "build") {
      const { shell, pieces } = build(message.layout);
      reply({ t: "build", id: message.id, shell, pieces });
    } else if (message.t === "paint") {
      const source = await loadSheet(message.sheet);
      const { width, height, data } = paintShell(message.shell, source);
      reply({ t: "paint", id: message.id, width, height, data: data as Uint8ClampedArray<ArrayBuffer> }, [data.buffer]);
    } else if (message.t === "preview") {
      const rooms = await previews(message.sheet);
      reply({ t: "preview", id: message.id, rooms }, rooms.map((room) => room.data.buffer));
    } else if (message.t === "check") {
      reply({ t: "check", id: message.id, problems: layoutProblems(message.layout) });
    }
  } catch (error) {
    reply({ t: "failed", id: message.id, of: message.t, error: String(error) });
  }
};
