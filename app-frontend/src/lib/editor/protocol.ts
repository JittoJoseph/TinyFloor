import type { LayoutProblem, OfficeLayout } from "shared-protocol/layout";
import type { ShellMap } from "shared-protocol/shell";

/** Something on the floor as the editor draws it: a frame of the atlas at its top left, in draw order. */
export interface EditorPiece {
  key: string;
  /** Its frame on the atlas. */
  frame: string;
  x: number;
  y: number;
  depth: number;
  /** What was put down that this is part of (a desk's chair and things are the desk's). */
  entry?: string;
  /** A chair. */
  seat?: true;
  /** The office filled it in by itself (along a wall, a sitting area): it can be taken away or moved, not changed. */
  generated?: true;
  /** Where something put down stands, from its top left: its base and its seats, every 8 px. None of it can be on a wall. */
  feet?: Array<[number, number]>;
  /** Where someone sits in it, from its top left: no two seats can share a tile. */
  sits?: Array<[number, number]>;
}

export type ToWorker =
  | { t: "build"; id: number; layout: OfficeLayout }
  | { t: "paint"; id: number; shell: ShellMap; sheet: string }
  | { t: "check"; id: number; layout: OfficeLayout }
  | { t: "preview"; id: number; sheet: string };

export type ToEditor =
  | { t: "build"; id: number; shell: ShellMap; pieces: EditorPiece[] }
  | { t: "paint"; id: number; width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> }
  | { t: "check"; id: number; problems: LayoutProblem[] }
  | { t: "preview"; id: number; rooms: RoomPreview[] }
  | { t: "failed"; id: number; of: ToWorker["t"]; error: string };

/** A room from the panel, as it comes out on a floor: its walls and floor painted, and what stands in it, from its top left. */
export interface RoomPreview {
  key: string;
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
  pieces: Array<{ frame: string; x: number; y: number }>;
}
