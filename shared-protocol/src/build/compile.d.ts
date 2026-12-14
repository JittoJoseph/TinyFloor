// Types for compile.js, which the lab's build loads as plain JavaScript too.
import type { Floor } from "../map";
export function compileFloor(
  catalog: { items: any[] },
  template: any,
  art: Record<string, [number, number, number, number]>,
  options?: { frames?: Record<string, unknown> },
): Floor;
