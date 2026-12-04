import catalog from "./catalog/characters.json";

/**
 * Who someone walks in as, the same in every office: kept on their account
 * (users.character), carried on the room ticket and to everyone on the floor.
 * It's one short string, either
 *
 * - a preset: one of the pack's characters by name, "Adam"; everyone starts
 *   as one, picked at their first door, and the eight the floor began with
 *   are the first eight; or
 * - a look they made in the creator: the character generator's parts,
 *   "body.1/eyes.3/outfit.7-3/hair.12-5/glasses.15-1".
 *
 * Both are drawn the same way, from strips of the same 48 frames (lab
 * characters.mjs): a preset is one strip, a look one a part, stacked
 * (characterLayers). What's offered is in catalog/characters.json, which the
 * creator shows and the API and the room check against.
 */
export const CHARACTER_PARTS = ["body", "eyes", "outfit", "hair", "face", "glasses", "hat", "gloves", "bag"] as const;
export type CharacterPart = (typeof CHARACTER_PARTS)[number];
export type Look = Partial<Record<CharacterPart, string>>;

interface CharacterCatalog {
  /** A frame's size, in the art's pixels. */
  frame: [number, number];
  frames: number;
  presets: Record<string, { nearest: string }>;
  parts: Record<CharacterPart, { required: boolean; options: Record<string, string> }>;
  /** The character generator's own premade characters, as looks: where making your own starts. */
  starts: string[];
}
export const CHARACTER_CATALOG = catalog as unknown as CharacterCatalog;

/** Every preset, the eight the floor began with first. */
export const PRESETS = Object.keys(CHARACTER_CATALOG.presets);
/** The eight the floor began with, for anything that needs a preset to fall back on. */
export const DOOR_PRESETS = PRESETS.slice(0, 8);

/**
 * Who people are offered at their first door: everyday people in bright
 * clothes, a mix of skin, hair and style, so a team that presses straight
 * through arrives looking like a team and not eight grey suits. Each is a
 * look, so it opens in the creator as itself. `femme` picks a name to suit.
 */
export const DOOR_LOOKS: ReadonlyArray<{ look: string; femme: boolean }> = [
  { look: "body.2/eyes.6/outfit.16-1/hair.9-1", femme: true },
  { look: "body.4/eyes.1/outfit.13-1/hair.3-4", femme: false },
  { look: "body.3/eyes.2/outfit.1-7/hair.15-3", femme: true },
  { look: "body.1/eyes.1/outfit.19-1/hair.20-7", femme: false },
  { look: "body.7/eyes.6/outfit.13-3/hair.18-2", femme: true },
  { look: "body.2/eyes.4/outfit.16-2/hair.17-1", femme: false },
  { look: "body.4/eyes.1/outfit.2-4/hair.10-4", femme: true },
  { look: "body.3/eyes.5/outfit.1-4/hair.8-3", femme: false },
  { look: "body.2/eyes.6/outfit.25-1/hair.4-2", femme: true },
  { look: "body.1/eyes.1/outfit.16-3/hair.12-7/glasses.15-1", femme: false },
  { look: "body.7/eyes.3/outfit.13-2/hair.27-1", femme: true },
  { look: "body.3/eyes.2/outfit.17-1/hair.21-3", femme: false },
];
/** Just the looks, in order: what a door's character stage steps through. */
export const DOOR_CHARACTERS = DOOR_LOOKS.map((one) => one.look);
export const DEFAULT_CHARACTER = PRESETS[0];

/** Longer than any look can be. */
const LOOK_MAX_LENGTH = 160;

export const isPreset = (value: unknown): value is string => typeof value === "string" && Object.hasOwn(CHARACTER_CATALOG.presets, value);

/** The look a string says, or null if it isn't one we offer. */
export function parseLook(value: unknown): Look | null {
  if (typeof value !== "string" || value.length > LOOK_MAX_LENGTH || !value.startsWith("body.")) return null;
  const look: Look = {};
  let last = -1;
  for (const token of value.split("/")) {
    const dot = token.indexOf(".");
    const part = token.slice(0, dot) as CharacterPart;
    const at = CHARACTER_PARTS.indexOf(part);
    // Each part once, in order, and one we offer.
    if (at <= last || !Object.hasOwn(CHARACTER_CATALOG.parts[part].options, token.slice(dot + 1))) return null;
    look[part] = token.slice(dot + 1);
    last = at;
  }
  return CHARACTER_PARTS.every((part) => !CHARACTER_CATALOG.parts[part].required || look[part]) ? look : null;
}

export const isLook = (value: unknown): value is string => parseLook(value) !== null;

/** How someone can look: a preset, or a look made in the creator. */
export const isCharacter = (value: unknown): value is string => isPreset(value) || isLook(value);

/** A character we can draw: theirs, or the default for anything else. */
export const characterOrDefault = (value: unknown): string => (isCharacter(value) ? value : DEFAULT_CHARACTER);

/** A look as a string: its parts in order. */
export const lookString = (look: Look): string =>
  CHARACTER_PARTS.filter((part) => look[part]).map((part) => `${part}.${look[part]}`).join("/");

/**
 * Where changing a part starts: a look as it is, a preset as the look nearest
 * it (its skin, eyes, outfit and hair, as close as the parts come).
 */
export function lookFrom(character: unknown): Look {
  return parseLook(character) ?? parseLook(CHARACTER_CATALOG.presets[characterOrDefault(character)]?.nearest) ?? parseLook(CHARACTER_CATALOG.starts[0])!;
}

/** The pictures a character is drawn from, bottom first: paths under the site's root. */
export function characterLayers(character: unknown): string[] {
  const look = parseLook(character);
  if (look) return CHARACTER_PARTS.filter((part) => look[part]).map((part) => `/characters/parts/${part}/${look[part]}.png`);
  return [`/characters/presets/${characterOrDefault(character)}.png`];
}

const pickOne = <T>(list: T[]): T => list[Math.floor(Math.random() * list.length)];

/**
 * What a roll of the dice picks from: an everyday person. Every part is still
 * there to choose by hand; a roll stays with natural skins, clothes for work
 * (not the ninja, swimwear or robes), and what people wear to the office.
 */
const EVERYDAY: Partial<Record<CharacterPart, (style: number) => boolean>> = {
  body: (style) => [1, 2, 3, 4, 6, 7].includes(style),
  outfit: (style) => style < 30,
  face: (style) => style === 12 || style === 13,
  hat: (style) => style === 4 || style === 11,
};

/** Someone new: everyday clothes, hair most of the time, now and then a beard, glasses or a cap. */
export function randomLook(): Look {
  const any = (part: CharacterPart) => {
    const ids = Object.keys(CHARACTER_CATALOG.parts[part].options);
    const everyday = EVERYDAY[part];
    return pickOne(everyday ? ids.filter((id) => everyday(Number(id.split("-")[0]))) : ids);
  };
  const look: Look = { body: any("body"), eyes: any("eyes"), outfit: any("outfit") };
  if (Math.random() < 0.95) look.hair = any("hair");
  if (Math.random() < 0.2) look.face = any("face");
  if (Math.random() < 0.25) look.glasses = any("glasses");
  if (Math.random() < 0.12) look.hat = any("hat");
  if (Math.random() < 0.08) look.bag = any("bag");
  return look;
}
