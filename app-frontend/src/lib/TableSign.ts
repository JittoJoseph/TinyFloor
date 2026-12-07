import * as Phaser from "phaser";
import { plateLayer } from "./plates";

/**
 * The meeting table's sign: a small light placard lying in the middle of the
 * table, saying whether a meeting is on and how many are in it. It's not a
 * name tag, so it has no tail and points at nothing; it sits centred on its
 * point. HTML over the canvas like every label on the floor (plates.ts).
 */
export class TableSign {
  readonly container: Phaser.GameObjects.Container;
  private readonly root: HTMLDivElement;
  private readonly dotEl: HTMLSpanElement;
  private readonly textEl: HTMLSpanElement;

  constructor(scene: Phaser.Scene, x: number, y: number) {
    this.container = scene.add.container(x, y);
    this.root = document.createElement("div");
    this.root.className = "plate plate-sign";
    this.dotEl = document.createElement("span");
    this.dotEl.className = "plate-sign-dot";
    this.textEl = document.createElement("span");
    this.root.append(this.dotEl, this.textEl);
    const remove = plateLayer(scene).add(this.container, this.root, "center");
    this.container.once(Phaser.GameObjects.Events.DESTROY, remove);
  }

  /** What it says; `live` while a meeting is on, which lights its dot. */
  set(text: string, live: boolean): this {
    this.textEl.textContent = text;
    this.root.toggleAttribute("data-live", live);
    return this;
  }
}
