/**
 * An agent thinking: a head and five dots trailing it round a circle, each a
 * little smaller and fainter (after beUI's comet loader, MIT, beui.dev). Drawn
 * once and turned whole (globals.css .comet), so it costs nothing while it
 * goes. Its dots are the colour of the text around it.
 */
const BOX = 32;
const HEAD = BOX / 4;
const ROUND = (BOX - HEAD) / 2;
/** Between one dot and the next, in degrees. */
const APART = 34;

const DOTS = [5, 4, 3, 2, 1, 0].map((i) => {
  const turn = ((50 - i * APART) * Math.PI) / 180;
  const at = (n: number) => Math.round(n * 100) / 100;
  return { cx: at(BOX / 2 + ROUND * Math.sin(turn)), cy: at(BOX / 2 - ROUND * Math.cos(turn)), r: at((HEAD / 2) * (1 - i * 0.1)), opacity: at(1 - i * 0.155) };
});

export const COMET_BOX = `0 0 ${BOX} ${BOX}`;
export const COMET_DOTS = DOTS.map(({ cx, cy, r, opacity }) => `<circle cx="${cx}" cy="${cy}" r="${r}" opacity="${opacity}"/>`).join("");

/** The same as markup, for the floor's name tags (SceneLabel). */
export const cometSvg = (size: number, still = false) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${COMET_BOX}" width="${size}" height="${size}" fill="currentColor" aria-hidden="true" class="comet"${still ? " data-still" : ""}>${COMET_DOTS}</svg>`;
