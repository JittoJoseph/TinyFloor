/**
 * Where a meeting's cards sit (MeetingStage), worked out in one place so
 * every card has one box and can glide from it to the next: opening the chat,
 * someone joining, a screen starting to be shared. Pure numbers, no DOM.
 */

export interface Size {
  width: number;
  height: number;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const GAP = 10;
/** Cards are video-shaped, whether there's video in them or a picture. */
export const ASPECT = 16 / 9;
/** Cards in the column beside a shared screen, at most: other screens, people, you, "n more". */
export const COLUMN = 4;
/** Cards in the strip under a shared screen on a phone. */
export const STRIP = 3;

/**
 * How wide a grid card may get, by how many there are and the room. A few
 * people don't fill the page: two sit side by side at a comfortable size in
 * the middle, one alone a little bigger, growing a little on a bigger screen;
 * from five on, the room decides.
 */
function widest(count: number, room: number): number {
  const between = (low: number, share: number, high: number) => Math.round(Math.min(high, Math.max(low, room * share)));
  if (count <= 1) return between(720, 0.5, 900);
  if (count === 2) return between(560, 0.36, 760);
  if (count <= 4) return between(600, 0.42, 820);
  return 880;
}

/**
 * The grid: `count` cards the same size, as big as the area lets them be
 * (and no bigger than `widest`), in as many columns as makes them biggest. A
 * short last row sits in the middle, and the group in the middle of the area.
 * On a phone the cards are squarer, so a few fill a tall screen.
 */
export function gridLayout(area: Size, count: number, narrow: boolean): Box[] {
  if (count <= 0 || area.width <= 0 || area.height <= 0) return [];
  const aspect = narrow ? (count <= 2 ? 4 / 3 : 1) : ASPECT;
  const most = narrow ? Infinity : widest(count, area.width);
  // Biggest cards first; between layouts as big (cards at their widest), the group shaped most like the area.
  const shape = (cols: number, cardWidth: number) => {
    const rows = Math.ceil(count / cols);
    const blockWidth = cols * cardWidth + (cols - 1) * GAP;
    const blockHeight = rows * (cardWidth / aspect) + (rows - 1) * GAP;
    return Math.abs(Math.log(blockWidth / blockHeight / (area.width / area.height)));
  };
  let cols = 1;
  let width = 0;
  for (let tryCols = 1; tryCols <= count; tryCols++) {
    const rows = Math.ceil(count / tryCols);
    const fit = Math.min((area.width - (tryCols - 1) * GAP) / tryCols, ((area.height - (rows - 1) * GAP) / rows) * aspect, most);
    if (fit > width + 0.5 || (fit > width - 0.5 && shape(tryCols, fit) < shape(cols, width))) {
      cols = tryCols;
      width = fit;
    }
  }
  width = Math.floor(width);
  const height = Math.floor(width / aspect);
  const rows = Math.ceil(count / cols);
  const blockHeight = rows * height + (rows - 1) * GAP;
  const top = (area.height - blockHeight) / 2;
  const boxes: Box[] = [];
  for (let index = 0; index < count; index++) {
    const row = Math.floor(index / cols);
    const inRow = row === rows - 1 ? count - row * cols : cols;
    const rowWidth = inRow * width + (inRow - 1) * GAP;
    const left = (area.width - rowWidth) / 2;
    boxes.push({ x: Math.round(left + (index % cols) * (width + GAP)), y: Math.round(top + row * (height + GAP)), width, height });
  }
  return boxes;
}

/**
 * A shared screen big, with `count` cards beside it: on a computer a column
 * down the end, on a phone a strip under it. The screen gets all the room
 * left, since what's on it needs it; once its shape is known (`aspect`) the
 * card takes that shape, so it's never letterboxed, and the screen and its
 * cards sit together in the middle. The column's cards are the same size
 * however many there are, so nobody changes size when someone comes or goes.
 */
export function featuredLayout(area: Size, count: number, narrow: boolean, aspect?: number): { big: Box; column: Box[] } {
  const { width, height } = area;
  const fit = (room: Size): Size => {
    if (!aspect || room.width <= 0 || room.height <= 0) return room;
    return room.width / room.height > aspect
      ? { width: Math.round(room.height * aspect), height: room.height }
      : { width: room.width, height: Math.round(room.width / aspect) };
  };
  if (narrow) {
    const cardWidth = Math.floor((width - (STRIP - 1) * GAP) / STRIP);
    const cardHeight = Math.floor(cardWidth / (4 / 3));
    const strip = count ? cardHeight + GAP : 0;
    const big = fit({ width, height: Math.max(0, height - strip) });
    const top = Math.round((height - big.height - strip) / 2);
    const rowWidth = count * cardWidth + Math.max(0, count - 1) * GAP;
    const left = (width - rowWidth) / 2;
    return {
      big: { x: Math.round((width - big.width) / 2), y: top, ...big },
      column: Array.from({ length: count }, (_, index) => ({ x: Math.round(left + index * (cardWidth + GAP)), y: top + big.height + GAP, width: cardWidth, height: cardHeight })),
    };
  }
  // Smaller than its least only when the column wouldn't fit the height otherwise: a card cut off is worse.
  const fitsHeight = count ? Math.max(0, ((height - (count - 1) * GAP) / count) * ASPECT) : Infinity;
  const cardWidth = Math.floor(Math.min(272, Math.max(168, ((height - (COLUMN - 1) * GAP) / COLUMN) * ASPECT), fitsHeight));
  const cardHeight = Math.floor(cardWidth / ASPECT);
  const side = count ? GAP + cardWidth : 0;
  const big = fit({ width: Math.max(0, width - side), height });
  const left = Math.round((width - big.width - side) / 2);
  const columnHeight = count * cardHeight + Math.max(0, count - 1) * GAP;
  const top = (height - columnHeight) / 2;
  return {
    big: { x: left, y: Math.round((height - big.height) / 2), ...big },
    column: Array.from({ length: count }, (_, index) => ({ x: left + big.width + GAP, y: Math.round(top + index * (cardHeight + GAP)), width: cardWidth, height: cardHeight })),
  };
}
