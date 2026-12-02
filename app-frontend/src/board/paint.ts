import { arrowHead, fontOf, inkPathOf, layoutOf } from "./geometry";
import { INK, LINE_HEIGHT, NOTE_PAD, PAPER, STROKE, type Shape } from "./model";

/** How see-through a highlighter is. */
export const MARKER_ALPHA = 0.32;
const NOTE_TEXT = "#26262a";
const NOTE_RADIUS = 6;
const BOX_RADIUS = 6;

/** Paints one shape onto a canvas already set to board coordinates. */
export function paintShape(ctx: CanvasRenderingContext2D, shape: Shape) {
  switch (shape.kind) {
    case "ink": {
      ctx.save();
      ctx.translate(shape.x, shape.y);
      ctx.fillStyle = INK[shape.color];
      if (shape.marker) ctx.globalAlpha = MARKER_ALPHA;
      ctx.fill(inkPathOf(shape));
      ctx.restore();
      return;
    }
    case "rect":
    case "ellipse": {
      ctx.beginPath();
      if (shape.kind === "rect") ctx.roundRect(shape.x, shape.y, shape.w, shape.h, Math.min(BOX_RADIUS, shape.w / 2, shape.h / 2));
      else ctx.ellipse(shape.x + shape.w / 2, shape.y + shape.h / 2, shape.w / 2, shape.h / 2, 0, 0, Math.PI * 2);
      if (shape.fill) {
        ctx.fillStyle = PAPER[shape.color];
        ctx.fill();
      }
      ctx.lineWidth = STROKE[shape.size];
      ctx.strokeStyle = INK[shape.color];
      ctx.lineJoin = "round";
      ctx.stroke();
      return;
    }
    case "arrow":
    case "line": {
      const { x, y, dx, dy } = shape;
      const width = STROKE[shape.size];
      ctx.strokeStyle = INK[shape.color];
      ctx.lineWidth = width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + dx, y + dy);
      ctx.stroke();
      if (shape.kind === "arrow") {
        const length = Math.hypot(dx, dy);
        if (length < 1) return;
        const head = Math.min(arrowHead(shape.size), length * 0.6);
        const angle = Math.atan2(dy, dx);
        const spread = Math.PI / 7;
        ctx.beginPath();
        ctx.moveTo(x + dx - head * Math.cos(angle - spread), y + dy - head * Math.sin(angle - spread));
        ctx.lineTo(x + dx, y + dy);
        ctx.lineTo(x + dx - head * Math.cos(angle + spread), y + dy - head * Math.sin(angle + spread));
        ctx.stroke();
      }
      return;
    }
    case "text": {
      const layout = layoutOf(shape);
      ctx.fillStyle = INK[shape.color];
      ctx.font = fontOf(layout.font);
      ctx.textBaseline = "middle";
      const line = layout.font * LINE_HEIGHT;
      layout.lines.forEach((text, i) => ctx.fillText(text, shape.x, shape.y + line * (i + 0.5)));
      return;
    }
    case "sticky": {
      const { x, y, w } = shape;
      // A shadow drawn, not the canvas's own: that one ignores the zoom, and costs far more.
      ctx.fillStyle = "rgba(0, 0, 0, 0.07)";
      ctx.beginPath();
      ctx.roundRect(x + 0.5, y + 2.5, w - 1, w, NOTE_RADIUS);
      ctx.fill();
      ctx.fillStyle = PAPER[shape.color];
      ctx.beginPath();
      ctx.roundRect(x, y, w, w, NOTE_RADIUS);
      ctx.fill();
      const layout = layoutOf(shape);
      ctx.fillStyle = NOTE_TEXT;
      ctx.font = fontOf(layout.font);
      ctx.textBaseline = "middle";
      const line = layout.font * LINE_HEIGHT;
      layout.lines.forEach((text, i) => ctx.fillText(text, x + NOTE_PAD, y + NOTE_PAD + line * (i + 0.5)));
      return;
    }
  }
}
