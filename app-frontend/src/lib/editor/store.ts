import { useSyncExternalStore } from "react";
import atlas from "shared-protocol/catalog/atlas.json";
import type { LayoutProblem, OfficeLayout } from "shared-protocol/layout";
import { fitGrounds } from "shared-protocol/grounds";
import type { ShellMap } from "shared-protocol/shell";
import { api, ApiError } from "web-shared/lib/api";
import { track } from "web-shared/lib/analytics";
import type { EditorPiece, RoomPreview, ToEditor, ToWorker } from "./protocol";
import { deskKey, isDesk, ROOM_PRESETS, withAnchors, withoutGrowth, type DeskGroup, type DeskWood } from "./model";

/** What's selected: a room (its floor or walls), things put down (a desk is its chair and things too), or one the office filled in. */
export type Selection =
  | { kind: "room"; id: string }
  | { kind: "items"; ids: string[] }
  | { kind: "piece"; key: string }
  /** A carpet on a room's floor, by its place in the room's list. */
  | { kind: "carpet"; room: string; index: number }
  | null;

/** Putting something down: a room from the panel, desks, or a thing; it follows the pointer until it's put down or let go. */
export type Placing =
  | { kind: "room"; preset: string }
  | { kind: "area"; preset: string }
  | { kind: "desks"; wood: DeskWood; group: DeskGroup }
  | { kind: "item"; item: string }
  | null;

/** A short note at the foot of the map, about something just done: undoable when it says so. */
export interface Note {
  id: number;
  text: string;
  undo?: boolean;
}

export interface Claim {
  desk: string;
  userId: string;
  name: string;
}

export interface EditorState {
  status: "loading" | "ready" | "failed";
  /** The version the draft was made from, and that version's layout. */
  base: number;
  published: OfficeLayout | null;
  layout: OfficeLayout | null;
  past: OfficeLayout[];
  future: OfficeLayout[];
  selection: Selection;
  placing: Placing;
  /** The draft worked out: its walls' tiles, and everything on its floor. */
  built: { layout: OfficeLayout; shell: ShellMap; pieces: EditorPiece[] } | null;
  /** The walls painted, and the tiles they were painted from. */
  walls: { rows: string; canvas: HTMLCanvasElement } | null;
  /** Null while it's being checked. */
  problems: LayoutProblem[] | null;
  claims: Claim[];
  limits: { items: number };
  publishing: boolean;
  /** Someone published since the draft was started: the version it's at now. */
  conflict: number | null;
  /** A draft from before, kept on this device, made from an older version than the office is on now. */
  staleDraft: { base: number; layout: OfficeLayout } | null;
  /** Published just now: the version. */
  publishedAt: number | null;
  /** The panel's rooms as they come out on a floor, as pictures, by preset. */
  previews: Record<string, string>;
  note: Note | null;
}

const SHEET = `/${atlas.sheet}`;
const HISTORY = 100;
const draftKey = (officeId: string) => `tinyfloor:layout-draft:${officeId}`;

const initial: EditorState = {
  status: "loading",
  base: 0,
  published: null,
  layout: null,
  past: [],
  future: [],
  selection: null,
  placing: null,
  built: null,
  walls: null,
  problems: null,
  claims: [],
  limits: { items: 600 },
  publishing: false,
  conflict: null,
  staleDraft: null,
  publishedAt: null,
  previews: {},
  note: null,
};

let state = initial;
let office: string | null = null;
/** Opened by the team from the admin panel: the office is reached through the staff routes. */
let staff = false;
/** Only looked at (the admin panel's preview): the published layout, and nothing kept on this device. */
let viewing = false;
const listeners = new Set<() => void>();

function set(change: Partial<EditorState>) {
  state = { ...state, ...change };
  listeners.forEach((listener) => listener());
}

export const editor = {
  get: () => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};

export function useEditor<T>(pick: (state: EditorState) => T): T {
  return useSyncExternalStore(editor.subscribe, () => pick(state), () => pick(initial));
}

// ---------- the worker ----------

let worker: Worker | null = null;
let asked = 0;
const latest: Partial<Record<ToWorker["t"], number>> = {};

function ask(message: DistributiveOmit<ToWorker, "id">) {
  worker ??= startWorker();
  const id = ++asked;
  latest[message.t] = id;
  worker.postMessage({ ...message, id } as ToWorker);
}

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;

function startWorker() {
  const started = new Worker(new URL("./layout.worker.ts", import.meta.url), { type: "module" });
  started.onmessage = (event: MessageEvent<ToEditor>) => heard(event.data);
  return started;
}

function heard(message: ToEditor) {
  if (message.t === "failed") {
    if (latest[message.of] === message.id && message.of === "check") set({ problems: [{ code: "other" }] });
    return;
  }
  if (latest[message.t] !== message.id) return;
  if (message.t === "build") {
    const layout = pendingBuild.get(message.id);
    pendingBuild.clear();
    if (!layout) return;
    set({ built: { layout, shell: message.shell, pieces: message.pieces } });
    const rows = message.shell.rows.join("\n");
    if (state.walls?.rows !== rows && paintingRows !== rows) {
      paintingRows = rows;
      ask({ t: "paint", shell: message.shell, sheet: SHEET });
    }
  } else if (message.t === "paint") {
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [message.width, message.height];
    canvas.getContext("2d")!.putImageData(new ImageData(message.data, message.width, message.height), 0, 0);
    set({ walls: { rows: paintingRows ?? "", canvas } });
    paintingRows = null;
  } else if (message.t === "check") {
    set({ problems: message.problems });
  } else if (message.t === "preview") {
    void drawPreviews(message.rooms);
  }
}

// ---------- the panel's room pictures ----------

// Which rooms are offered is in the key too: a new one gets its picture drawn.
const PREVIEWS_KEY = `tinyfloor:room-previews:${atlas.image}:${atlas.sheet}:${ROOM_PRESETS.map((preset) => preset.key).join(",")}`;
let previewsAsked = false;

/** The panel's room pictures: kept on this device once drawn, drawn in the worker the first time. */
function askPreviews() {
  if (previewsAsked) return;
  previewsAsked = true;
  try {
    const kept = JSON.parse(localStorage.getItem(PREVIEWS_KEY) ?? "null") as Record<string, string> | null;
    if (kept && Object.keys(kept).length) {
      set({ previews: kept });
      return;
    }
  } catch {
    // Not kept: drawn again.
  }
  ask({ t: "preview", sheet: SHEET });
}

async function drawPreviews(rooms: RoomPreview[]) {
  const image = new Image();
  image.src = `/${atlas.image}`;
  try {
    await image.decode();
  } catch {
    previewsAsked = false;
    return;
  }
  const frames = atlas.frames as unknown as Record<string, [number, number, number, number]>;
  const previews: Record<string, string> = {};
  for (const room of rooms) {
    const full = document.createElement("canvas");
    [full.width, full.height] = [room.width, room.height];
    const context = full.getContext("2d")!;
    context.putImageData(new ImageData(room.data, room.width, room.height), 0, 0);
    for (const piece of room.pieces) {
      const f = frames[piece.frame];
      if (f) context.drawImage(image, f[0], f[1], f[2], f[3], piece.x, piece.y, f[2], f[3]);
    }
    // Half size: still crisp at the panel's size on a sharp screen, and small to keep.
    const small = document.createElement("canvas");
    [small.width, small.height] = [Math.round(room.width / 2), Math.round(room.height / 2)];
    const smallContext = small.getContext("2d")!;
    smallContext.imageSmoothingQuality = "high";
    smallContext.drawImage(full, 0, 0, small.width, small.height);
    previews[room.key] = small.toDataURL("image/webp", 0.9);
  }
  set({ previews });
  try {
    localStorage.setItem(PREVIEWS_KEY, JSON.stringify(previews));
  } catch {
    // Kept for this visit only.
  }
}

const pendingBuild = new Map<number, OfficeLayout>();
let paintingRows: string | null = null;
let checkTimer: ReturnType<typeof setTimeout> | undefined;
let draftTimer: ReturnType<typeof setTimeout> | undefined;

/** The draft changed: worked out again at once, checked once it's been still a moment, and kept on this device. */
function rebuild(layout: OfficeLayout) {
  ask({ t: "build", layout });
  pendingBuild.set(asked, layout);
  set({ problems: null });
  clearTimeout(checkTimer);
  checkTimer = setTimeout(() => ask({ t: "check", layout }), 450);
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => keepDraft(layout), 300);
}

function keepDraft(layout: OfficeLayout) {
  // Only once the office's layout is in: before then there's nothing to say what the draft was made from.
  if (!office || viewing || state.status !== "ready" || !state.published) return;
  try {
    if (same(layout, state.published)) {
      // A draft made from an older version is the person's to take back or let go (staleDraft), never cleared by opening.
      if (!state.staleDraft) localStorage.removeItem(draftKey(office));
    }
    else localStorage.setItem(draftKey(office), JSON.stringify({ base: state.base, layout }));
  } catch {
    // Storage full or off: the draft lives as long as the page.
  }
}

const same = (a: OfficeLayout | null, b: OfficeLayout | null) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);

// ---------- opening ----------

export async function openEditor(officeId: string, asStaff = false, view = false) {
  office = officeId;
  staff = asStaff;
  viewing = view;
  state = { ...initial, previews: state.previews };
  set({ status: "loading" });
  try {
    const answer = await api.officeLayout(officeId, staff);
    if (office !== officeId) return;
    // On the grounds it needs, as every change is: going back to it is then no change at all.
    const published = fitGrounds(withAnchors(withoutGrowth(answer.layout as OfficeLayout)));
    let layout = published;
    let staleDraft: EditorState["staleDraft"] = null;
    if (!view) try {
      const kept = JSON.parse(localStorage.getItem(draftKey(officeId)) ?? "null") as { base: number; layout: OfficeLayout } | null;
      if (kept?.layout && kept.base === answer.version) layout = fitGrounds(withoutGrowth(kept.layout));
      else if (kept?.layout) staleDraft = kept;
    } catch {
      // A draft that can't be read is put aside, not lost: the next change would write over it.
      try {
        const raw = localStorage.getItem(draftKey(officeId));
        if (raw) localStorage.setItem(`${draftKey(officeId)}:unread`, raw);
      } catch {
        // Nothing more to keep it in.
      }
    }
    set({ status: "ready", base: answer.version, published, layout, claims: answer.desks, limits: answer.limits, staleDraft });
    rebuild(layout);
    askPreviews();
  } catch {
    if (office === officeId) set({ status: "failed" });
  }
}

export function closeEditor() {
  office = null;
  staff = false;
  viewing = false;
  worker?.terminate();
  worker = null;
  if (!Object.keys(state.previews).length) previewsAsked = false;
  clearTimeout(checkTimer);
  clearTimeout(draftTimer);
  clearTimeout(noteTimer);
  state = { ...initial, previews: state.previews };
}

// ---------- changing it ----------

/** A change to the draft, kept for undo. `select` is what's selected after it. */
export function change(next: OfficeLayout, select?: Selection) {
  const now = state.layout;
  if (!now || next === now) return;
  // On the grounds it needs: they grow as the building goes further out, and give back empty land.
  next = fitGrounds(next);
  set({
    layout: next,
    past: [...state.past.slice(-(HISTORY - 1)), now],
    future: [],
    conflict: null,
    publishedAt: null,
    ...(select !== undefined ? { selection: select } : {}),
  });
  rebuild(next);
}

function valid(selection: Selection, layout: OfficeLayout): Selection {
  if (!selection) return null;
  if (selection.kind === "room") return layout.plan.rooms.some((room) => room.id === selection.id) ? selection : null;
  if (selection.kind === "items") {
    const ids = selection.ids.filter((id) => layout.items.some((item) => item.id === id));
    return ids.length ? { kind: "items", ids } : null;
  }
  if (selection.kind === "carpet") return layout.plan.rooms.find((room) => room.id === selection.room)?.carpets?.[selection.index] ? selection : null;
  return selection;
}

export function undo() {
  const previous = state.past.at(-1);
  if (!previous || !state.layout) return;
  if (state.note?.undo) dismissNote();
  set({ layout: previous, past: state.past.slice(0, -1), future: [state.layout, ...state.future], selection: valid(state.selection, previous) });
  rebuild(previous);
}

export function redo() {
  const next = state.future[0];
  if (!next || !state.layout) return;
  set({ layout: next, past: [...state.past, state.layout], future: state.future.slice(1), selection: valid(state.selection, next) });
  rebuild(next);
}

export const select = (selection: Selection) => set({ selection, placing: null });
export const startPlacing = (placing: Placing) => set({ placing, selection: null });
export const stopPlacing = () => set({ placing: null });

/** Back to the layout everyone has: the draft is let go (undo brings it back). */
export function discardDraft(text: string) {
  if (!state.published) return;
  change(state.published, null);
  set({ staleDraft: null });
  notify(text, true);
}

/** The draft made the office every office starts as (Campus), with the land it needs: undo brings back what was there. */
export async function resetToDefault(text: string) {
  if (!state.layout) return;
  // Only here: the generator's module, which has Campus, is big, and the editor doesn't otherwise load it.
  const { CAMPUS_LAYOUT } = await import("shared-protocol/layout");
  change(withAnchors(CAMPUS_LAYOUT), null);
  notify(text, true);
}

let noteTimer: ReturnType<typeof setTimeout> | undefined;
let notes = 0;

/** A note at the foot of the map for a few seconds. */
export function notify(text: string, undoable = false) {
  clearTimeout(noteTimer);
  set({ note: { id: ++notes, text, undo: undoable } });
  noteTimer = setTimeout(() => set({ note: null }), undoable ? 6000 : 3200);
}

export function dismissNote() {
  clearTimeout(noteTimer);
  set({ note: null });
}

/** The draft from before, made from an older layout, taken up anyway. */
export function takeStaleDraft() {
  const kept = state.staleDraft;
  if (!kept) return;
  set({ staleDraft: null });
  change(kept.layout, null);
}

export const dropStaleDraft = () => set({ staleDraft: null });

export const hasChanges = (s: EditorState) => !!s.layout && !!s.published && !same(s.layout, s.published);

/** The desks in the draft, by the key whose desk it is goes with. */
export function draftDesks(layout: OfficeLayout): Set<string> {
  return new Set(layout.items.filter((item) => isDesk(item.item)).map((item) => deskKey(item.id)));
}

// ---------- publishing ----------

export async function publish(force = false): Promise<"published" | "problems" | "conflict" | "failed"> {
  const layout = state.layout;
  if (!office || !layout || state.publishing) return "failed";
  const base = force && state.conflict !== null ? state.conflict : state.base;
  set({ publishing: true });
  try {
    const { version } = await api.publishLayout(office, layout, base, staff);
    set({ publishing: false, base: version, published: layout, conflict: null, publishedAt: version, staleDraft: null });
    keepDraft(layout);
    // Whose desk is whose now, on the new floor.
    api.officeLayout(office, staff).then((answer) => set({ claims: answer.desks }), () => {});
    return "published";
  } catch (error) {
    set({ publishing: false });
    if (error instanceof ApiError && error.status === 409) {
      set({ conflict: Number(error.body?.version ?? state.base) });
      return "conflict";
    }
    if (error instanceof ApiError && error.status === 422) {
      const problems = (error.body?.problems as LayoutProblem[]) ?? [{ code: "other" }];
      // The editor's own check let it through and publishing didn't: worth knowing which.
      track("layout_publish_refused", { problems: problems.map((problem) => problem.code).join(","), staff });
      set({ problems });
      return "problems";
    }
    track("layout_publish_failed", { status: error instanceof ApiError ? error.status : 0, staff });
    return "failed";
  }
}

/** Someone else published: start again from theirs (this draft is let go). */
export async function loadTheirs() {
  if (!office) return;
  const id = office;
  try {
    localStorage.removeItem(draftKey(id));
  } catch {
    // Nothing kept.
  }
  await openEditor(id, staff);
}
