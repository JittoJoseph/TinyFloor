export const DISPLAY_NAME_MAX_LENGTH = 32;

/** Collapses whitespace, drops control characters and trims to length. Empty when nothing usable is left. */
export function cleanDisplayName(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, DISPLAY_NAME_MAX_LENGTH)
    .trim();
}

/**
 * How someone shows outside the floor (chat, meetings, people lists): a photo
 * they put up, or their initials on a colour. Their character is the floor's
 * alone. Kept on the account as one short string (users.face) and carried
 * beside the character wherever it goes, so nothing else has to be asked for:
 *
 * - `t3`: the colour they picked, one of TONES; without it, one from their id (toneOf);
 * - `p` and a version: the photo they put up, at /v1/pictures/<id>/<version>.
 *
 * Either, both ("t3pk2x9a"), or empty for neither.
 */
export interface Face {
  tone: number | null;
  picture: string | null;
}

/**
 * The colours initials sit on: bright enough to tell people apart at a glance,
 * each deep enough for white initials, none of them a warning's red-on-white.
 */
export const TONES = ["#e5484d", "#f76b15", "#30a46c", "#12a594", "#00a2c7", "#0090ff", "#3e63dd", "#6e56cf", "#ab4aba", "#d6409f"] as const;

const FACE = /^(?:t(\d))?(?:p([a-z0-9]{4,16}))?$/;
export const PICTURE_VERSION = /^[a-z0-9]{4,16}$/;
/** The biggest photo kept, in bytes: the browser sends it shrunk to 256 px. */
export const PICTURE_MAX = 200 * 1024;
export const PICTURE_SIZE = 256;

export function readFace(value: unknown): Face {
  const found = typeof value === "string" ? FACE.exec(value) : null;
  const tone = found?.[1] === undefined ? null : Number(found[1]);
  return { tone: tone !== null && tone < TONES.length ? tone : null, picture: found?.[2] ?? null };
}

export function writeFace(face: Face): string {
  return `${face.tone === null ? "" : `t${face.tone}`}${face.picture ? `p${face.picture}` : ""}`;
}

/** Whether it's a face as kept: what the API and the room take. */
export const isFace = (value: unknown): value is string => typeof value === "string" && value.length <= 20 && FACE.test(value);

/** Someone's colour: the one they picked, or the same one for them every time from their id. */
export function toneOf(id: string, face?: Face | string | null): string {
  const picked = typeof face === "string" || face == null ? readFace(face).tone : face.tone;
  if (picked !== null) return TONES[picked];
  let hash = 7;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return TONES[hash % TONES.length];
}

/** Up to two letters from a name: the first word's and the last's ("Nia Brooks" is NB, "Nia" N). */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  const first = Array.from(words[0])[0] ?? "";
  const last = words.length > 1 ? (Array.from(words[words.length - 1])[0] ?? "") : "";
  return (first + last).toLocaleUpperCase();
}
