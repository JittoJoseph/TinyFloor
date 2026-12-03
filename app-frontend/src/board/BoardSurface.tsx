"use client";

import { useEffect, useRef, useState } from "react";
import { FONT_FAMILY, INK, LINE_HEIGHT, NOTE_PAD } from "./model";
import { layoutOf } from "./geometry";
import type { BoardEditor } from "./editor";
import { faceTone } from "web-shared/components/ui/Face";
import { BoardRenderer } from "./renderer";
import { useValue } from "./useValue";

/**
 * The board itself: two canvases (what's settled, and what's moving above it),
 * and the few things that are better as the page's own elements: other
 * people's pointers with their names, and the box you type into.
 */
export function BoardSurface({ editor }: { editor: BoardEditor }) {
  const host = useRef<HTMLDivElement>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const top = useRef<HTMLCanvasElement>(null);
  const [cursor, setCursor] = useState("crosshair");

  useEffect(() => {
    const element = host.current!;
    const renderer = new BoardRenderer(editor, base.current!, top.current!);
    if (process.env.NODE_ENV !== "production") (window as unknown as { __renderer?: BoardRenderer }).__renderer = renderer;
    const fit = () => {
      // Its laid-out size, not its box on screen: while it grows open it's scaled, and the canvases are for the board at full size.
      const width = element.clientWidth;
      const height = element.clientHeight;
      editor.setViewport(width, height);
      renderer.resize(width, height, Math.min(window.devicePixelRatio || 1, 2));
    };
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    fit();
    // Dragged onto a screen with denser or coarser pixels: the same size, drawn again for them.
    let density: MediaQueryList | null = null;
    const watchDensity = () => {
      density?.removeEventListener("change", onDensity);
      density = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      density.addEventListener("change", onDensity);
    };
    const onDensity = () => {
      fit();
      watchDensity();
    };
    watchDensity();

    const at = (event: { clientX: number; clientY: number }) => {
      const rect = element.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };

    // Two fingers on a screen move and zoom the board; one draws (or does what the tool does).
    const touches = new Map<number, { x: number; y: number }>();
    let pinch: { distance: number; z: number; mid: { x: number; y: number } } | null = null;
    const pinchState = () => {
      const [a, b] = [...touches.values()];
      return { distance: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    };

    /** The pointer doing something now (drawing, dragging): only it moves it on; any other is just a pointer passing over. */
    let active: number | null = null;
    let activeType = "";

    const onDown = (event: PointerEvent) => {
      // The board takes the press: no focus moving to the page (it would take it from a note just placed), no text selected.
      event.preventDefault();
      // A hand resting on the screen while a pen draws: the pen keeps drawing.
      if (active !== null && activeType === "pen" && event.pointerType === "touch") return;
      // A second pointer pressing while one is at work (a mouse beside a pen, a palm) doesn't start anything.
      if (active !== null && active !== event.pointerId && event.pointerType !== "touch") return;
      (document.activeElement as HTMLElement | null)?.blur?.();
      if (event.pointerType === "touch") {
        touches.set(event.pointerId, at(event));
        if (touches.size === 2) {
          editor.abort();
          active = null;
          const state = pinchState();
          pinch = { ...state, z: editor.camera.get().z };
          return;
        }
        if (touches.size > 2) return;
      }
      try {
        element.setPointerCapture(event.pointerId);
      } catch {
        // A pointer the browser no longer knows (lifted already): nothing to hold on to.
      }
      const { x, y } = at(event);
      active = event.pointerId;
      activeType = event.pointerType;
      editor.down(x, y, event.button, { shift: event.shiftKey, touch: event.pointerType === "touch", pen: event.pointerType === "pen", pressure: event.pressure });
      setCursor(editor.cursor(x, y));
    };
    const onMove = (event: PointerEvent) => {
      if (event.pointerType === "touch" && touches.has(event.pointerId)) {
        touches.set(event.pointerId, at(event));
        if (pinch && touches.size === 2) {
          const state = pinchState();
          editor.panBy(state.mid.x - pinch.mid.x, state.mid.y - pinch.mid.y);
          editor.zoomAt(state.mid.x, state.mid.y, pinch.z * (state.distance / Math.max(pinch.distance, 1)));
          pinch = { ...pinch, mid: state.mid };
          return;
        }
      }
      // Another pointer passing over while one is drawing or dragging: it mustn't add to what that one is doing.
      if (active !== null && event.pointerId !== active) return;
      const { x, y } = at(event);
      const rect = element.getBoundingClientRect();
      const coalesced = event.getCoalescedEvents?.() ?? [];
      const samples = (coalesced.length ? coalesced : [event]).map((sample) => ({ x: sample.clientX - rect.left, y: sample.clientY - rect.top, pressure: sample.pressure }));
      editor.shiftHeld = event.shiftKey;
      editor.move(x, y, samples);
      setCursor(editor.cursor(x, y));
    };
    const onUp = (event: PointerEvent) => {
      if (event.pointerType === "touch") {
        touches.delete(event.pointerId);
        if (pinch) {
          if (touches.size === 0) pinch = null;
          return;
        }
      }
      if (active !== null && event.pointerId !== active) return;
      active = null;
      if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId);
      editor.up();
      const { x, y } = at(event);
      setCursor(editor.cursor(x, y));
    };
    const onLeave = () => editor.sync.sendCursor(null, null);
    // The pointer at work taken away (the window lost focus, the system took the touch): what it was doing ends there,
    // so nothing is left half done or held down.
    const letGo = () => {
      touches.clear();
      pinch = null;
      if (active === null) return;
      active = null;
      editor.up();
    };
    const onLost = (event: PointerEvent) => {
      if (event.pointerId === active) letGo();
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const { x, y } = at(event);
      const scale = event.deltaMode === 1 ? 16 : 1;
      // Pinching a trackpad comes as a wheel with ctrl held; so does ctrl and a mouse wheel.
      editor.wheel(x, y, event.deltaX * scale, event.deltaY * scale, event.ctrlKey || event.metaKey);
    };
    const onDouble = (event: MouseEvent) => {
      const { x, y } = at(event);
      editor.double(x, y);
    };

    element.addEventListener("pointerdown", onDown);
    element.addEventListener("pointermove", onMove);
    element.addEventListener("pointerup", onUp);
    element.addEventListener("pointercancel", onUp);
    element.addEventListener("pointerleave", onLeave);
    element.addEventListener("lostpointercapture", onLost);
    window.addEventListener("blur", letGo);
    element.addEventListener("wheel", onWheel, { passive: false });
    element.addEventListener("dblclick", onDouble);
    return () => {
      observer.disconnect();
      renderer.dispose();
      element.removeEventListener("pointerdown", onDown);
      element.removeEventListener("pointermove", onMove);
      element.removeEventListener("pointerup", onUp);
      element.removeEventListener("pointercancel", onUp);
      element.removeEventListener("pointerleave", onLeave);
      element.removeEventListener("lostpointercapture", onLost);
      window.removeEventListener("blur", letGo);
      density?.removeEventListener("change", onDensity);
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("dblclick", onDouble);
    };
  }, [editor]);

  return (
    // What a team draws is theirs: never in a recording (lib/analytics).
    <div ref={host} className="ph-no-capture absolute inset-0 touch-none select-none overflow-hidden" style={{ cursor }}>
      <canvas ref={base} className="absolute inset-0" />
      <canvas ref={top} className="pointer-events-none absolute inset-0" />
      <Cursors editor={editor} />
      <TextEditor editor={editor} />
    </div>
  );
}

/** Where everyone else's pointer is, with their name, while it's on the board. */
function Cursors({ editor }: { editor: BoardEditor }) {
  useValue(editor.sync.motion);
  const camera = useValue(editor.camera);
  const people = useValue(editor.sync.people);
  return (
    <>
      {people.map((person) => {
        const cursor = editor.sync.cursors.get(person.id);
        if (!cursor) return null;
        const x = (cursor.x - camera.x) * camera.z;
        const y = (cursor.y - camera.y) * camera.z;
        return (
          <div
            key={person.id}
            className="pointer-events-none absolute left-0 top-0 transition-transform duration-75 ease-linear"
            style={{ transform: `translate(${x}px, ${y}px)` }}
          >
            <svg width="16" height="18" viewBox="0 0 16 18" className="drop-shadow-sm" aria-hidden>
              <path d="M1.5 1.5l12 7.2-5.4 1.3-2.6 5.3z" fill={faceTone(person.id)} stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" />
            </svg>
            {/* Their name on their own colour: the one of their picture everywhere else in the app. */}
            <span
              className="ms-3.5 -mt-1 inline-block max-w-40 truncate rounded-[7px] px-1.5 py-[3px] text-[11.5px] font-semibold leading-[14px] text-white shadow-[0_1px_2px_rgb(0_0_0/0.18)]"
              style={{ background: faceTone(person.id) }}
            >
              {person.name}
            </span>
          </div>
        );
      })}
    </>
  );
}

/** The box you type a text or a note into, laid over it at its size and zoom. */
function TextEditor({ editor }: { editor: BoardEditor }) {
  const id = useValue(editor.editing);
  const camera = useValue(editor.camera);
  useValue(editor.version);
  const area = useRef<HTMLTextAreaElement>(null);
  const shape = id ? editor.get(id) : undefined;

  useEffect(() => {
    if (!id) return;
    const frame = requestAnimationFrame(() => {
      const element = area.current;
      if (!element) return;
      element.focus();
      element.setSelectionRange(element.value.length, element.value.length);
    });
    return () => cancelAnimationFrame(frame);
  }, [id]);

  if (!shape || (shape.kind !== "text" && shape.kind !== "sticky")) return null;
  const layout = layoutOf(shape);
  const z = camera.z;
  const x = (shape.x - camera.x) * z;
  const y = (shape.y - camera.y) * z;
  const sticky = shape.kind === "sticky";
  const inner = sticky ? (shape.w - NOTE_PAD * 2) * z : Math.max(layout.width + 24, 60) * z;
  return (
    <textarea
      ref={area}
      value={shape.text}
      onChange={(event) => editor.type(shape.id, event.target.value)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" || (event.key === "Enter" && (event.metaKey || event.ctrlKey))) {
          event.preventDefault();
          editor.finishEditing();
        }
      }}
      onBlur={() => editor.finishEditing()}
      onPointerDown={(event) => event.stopPropagation()}
      spellCheck={false}
      wrap={sticky || shape.w ? "soft" : "off"}
      className="absolute resize-none overflow-hidden border-0 bg-transparent p-0 outline-none"
      style={{
        left: sticky ? x + NOTE_PAD * z : x,
        top: sticky ? y + NOTE_PAD * z : y,
        width: sticky ? inner : shape.w ? shape.w * z : inner,
        height: sticky ? inner : Math.max(layout.height, layout.font * LINE_HEIGHT) * z,
        font: `500 ${layout.font * z}px/${LINE_HEIGHT} ${FONT_FAMILY}`,
        color: sticky ? "#26262a" : INK[shape.color],
        caretColor: "#2f5bff",
      }}
    />
  );
}
