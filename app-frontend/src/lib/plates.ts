import * as Phaser from "phaser";

/**
 * The floor's labels (name tags, desk chips, hints) are HTML laid over its
 * canvas rather than drawn into it. Each label keeps a Phaser object as its
 * place in the room; this layer follows those objects.
 */
interface Item {
  object: Phaser.GameObjects.Container;
  element: HTMLElement;
  /**
   * Where the label hangs from its point: its centre, the middle of its bottom
   * edge (a name tag over a head), or of its top edge (a desk's claim chip under a chair, which grows downward).
   */
  anchor: "center" | "bottom" | "top";
  /** What was last written, so a label that hasn't moved costs no style change. */
  last: string;
}

const matrix = new Phaser.GameObjects.Components.TransformMatrix();

/**
 * The HTML labels over one floor, each kept on the game object it belongs to:
 * placed after the camera has drawn, so a label moves in the same frame as its
 * character, and hidden or faded with it.
 */
class PlateLayer {
  private readonly root: HTMLDivElement;
  /**
   * The labels sit in floor coordinates inside this, and it alone follows the camera: a glide moves one
   * element, not every label on screen, so only a label that itself moved is written (and restyled).
   */
  private readonly world: HTMLDivElement;
  private worldLast = "";
  private readonly items = new Set<Item>();

  constructor(private readonly scene: Phaser.Scene) {
    this.root = document.createElement("div");
    // Left out of session recordings (ph-no-capture): its plates move every frame anyone walks, and the
    // recorder serialized each move, costing more than drawing the floor. Replays show the floor's frames.
    this.root.className = "plates ph-no-capture";
    this.world = document.createElement("div");
    this.world.className = "plates-world";
    this.root.appendChild(this.world);
    scene.game.canvas.parentElement?.appendChild(this.root);
    const camera = scene.cameras.main;
    camera.on(Phaser.Cameras.Scene2D.Events.POST_RENDER, this.sync, this);
    // Gone with the scene: shut down (another scene), or destroyed with the whole game on leaving the floor, which
    // only says DESTROY. Either way, once: the map of layers mustn't keep a floor that's been left.
    let disposed = false;
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      camera.off(Phaser.Cameras.Scene2D.Events.POST_RENDER, this.sync, this);
      this.root.remove();
      this.items.clear();
      layers.delete(scene);
    };
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, dispose);
    scene.events.once(Phaser.Scenes.Events.DESTROY, dispose);
  }

  add(object: Phaser.GameObjects.Container, element: HTMLElement, anchor: Item["anchor"] = "center") {
    const item: Item = { object, element, anchor, last: "" };
    this.items.add(item);
    this.world.appendChild(element);
    return () => {
      this.items.delete(item);
      element.remove();
    };
  }

  private sync() {
    const zoom = cssZoom(this.scene);
    // The camera's part of toCss, once for the whole layer; each label adds its own floor point times the zoom.
    const camera = this.scene.cameras.main;
    const ratio = this.scene.scale.zoom;
    const kx = camera.zoomX * ratio;
    const ky = camera.zoomY * ratio;
    const originX = camera.width * camera.originX;
    const originY = camera.height * camera.originY;
    const shiftX = (Math.floor(camera.x + originX + 0.5) - (camera.scrollX + originX) * camera.zoomX) * ratio;
    const shiftY = (Math.floor(camera.y + originY + 0.5) - (camera.scrollY + originY) * camera.zoomY) * ratio;
    const world = `translate3d(${shiftX.toFixed(2)}px, ${shiftY.toFixed(2)}px, 0)`;
    if (world !== this.worldLast) {
      this.world.style.transform = world;
      this.worldLast = world;
    }
    for (const item of this.items) {
      const { object, element, anchor } = item;
      let alpha = 1;
      for (let node: Phaser.GameObjects.Container | null = object; node; node = node.parentContainer) {
        if (!node.visible) {
          alpha = 0;
          break;
        }
        alpha *= node.alpha;
      }
      if (alpha <= 0.01) {
        if (item.last !== "none") element.style.display = "none";
        item.last = "none";
        continue;
      }
      object.getWorldTransformMatrix(matrix);
      const x = matrix.tx * kx;
      const y = matrix.ty * ky;
      const scale = Math.hypot(matrix.a, matrix.b) * zoom;
      const lift = anchor === "bottom" ? "-100%" : anchor === "top" ? "0%" : "-50%";
      const transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, ${lift}) scale(${scale.toFixed(3)})`;
      const opacity = alpha < 1 ? alpha.toFixed(2) : "";
      const depth = String(Math.round(object.depth || object.parentContainer?.depth || 0));
      const now = `${transform}|${opacity}|${depth}`;
      if (now === item.last) continue;
      if (item.last === "none" || !item.last) element.style.display = "";
      element.style.transform = transform;
      element.style.opacity = opacity;
      element.style.zIndex = depth;
      item.last = now;
    }
  }
}

/** CSS pixels per floor pixel, at the camera's zoom. */
export function cssZoom(scene: Phaser.Scene): number {
  return scene.cameras.main.zoom * scene.scale.zoom;
}

/**
 * A floor point, in CSS pixels from the canvas's top left: exactly where the
 * camera draws it, the same arithmetic as its own (Camera.preRender; the floor
 * never rotates). Not from its worldView, which Phaser rounds to whole floor
 * pixels: a label placed from that steps against the floor as the camera
 * glides, and looks to shake.
 */
export function toCss(scene: Phaser.Scene, x: number, y: number): { x: number; y: number } {
  const camera = scene.cameras.main;
  const originX = camera.width * camera.originX;
  const originY = camera.height * camera.originY;
  const ratio = scene.scale.zoom;
  return {
    x: (Math.floor(camera.x + originX + 0.5) + (x - camera.scrollX - originX) * camera.zoomX) * ratio,
    y: (Math.floor(camera.y + originY + 0.5) + (y - camera.scrollY - originY) * camera.zoomY) * ratio,
  };
}

/** The floor point under a CSS point from the canvas's top left. */
export function fromCss(scene: Phaser.Scene, x: number, y: number): Phaser.Math.Vector2 {
  const ratio = scene.scale.zoom;
  return scene.cameras.main.getWorldPoint(x / ratio, y / ratio);
}

const layers = new Map<Phaser.Scene, PlateLayer>();

/** The HTML layer over this scene's floor, made the first time a label asks for it. */
export function plateLayer(scene: Phaser.Scene): PlateLayer {
  let layer = layers.get(scene);
  if (!layer) {
    layer = new PlateLayer(scene);
    layers.set(scene, layer);
  }
  return layer;
}

let measurer: CanvasRenderingContext2D | null = null;
/**
 * Widths already measured, by font and text: the floor asks for every tag's width several times a
 * second, and a name's width only changes with the name. Forgotten when a font finishes loading, so
 * nothing keeps a width measured in the fallback font.
 */
const widths = new Map<string, number>();
let watchingFonts = false;

/** A label's text width in the layer's own units, for laying tags out before they're drawn. */
export function measure(text: string, font: string): number {
  const key = `${font}|${text}`;
  const known = widths.get(key);
  if (known !== undefined) return known;
  measurer ??= document.createElement("canvas").getContext("2d");
  if (!measurer) return text.length * 6;
  if (!watchingFonts && document.fonts) {
    watchingFonts = true;
    document.fonts.addEventListener("loadingdone", () => widths.clear());
  }
  measurer.font = font;
  const width = measurer.measureText(text).width;
  // Names come and go over a day; a bounded cache never grows past a busy floor's worth.
  if (widths.size > 2000) widths.clear();
  widths.set(key, width);
  return width;
}
