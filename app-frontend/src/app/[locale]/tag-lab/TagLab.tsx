"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type * as PhaserType from "phaser";
import type { LabSettings, NameLength, TagLabScene } from "./TagLabScene";

/* The name tag lab's page: the floor fills the window, the controls float at the top left. */

const DEFAULTS: LabSettings & { zoom: number } = {
  people: 24,
  atDesks: 0.35,
  notes: 0.3,
  music: 0.15,
  mixed: true,
  names: "full",
  tagSize: 1,
  paused: false,
  zoom: 1,
};
const KEY = "tinyfloor:tag-lab";

function saved(): typeof DEFAULTS {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return DEFAULTS;
  }
}

export function TagLab() {
  const box = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<TagLabScene | null>(null);
  const [state, setState] = useState<typeof DEFAULTS | null>(null);
  const [open, setOpen] = useState(true);

  // Read once on the client: the server has no saved settings, and the page draws nothing until it has them.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setState(saved()), []);

  useEffect(() => {
    if (!state || !box.current || sceneRef.current) return;
    let game: PhaserType.Game | undefined;
    let cancelled = false;
    const element = box.current;
    const density = () => Math.min(Math.max(window.devicePixelRatio || 1, 1), 3);
    const resize = () => {
      if (!game || !element.clientWidth) return;
      const ratio = density();
      if (game.scale.zoom !== 1 / ratio) game.scale.setZoom(1 / ratio);
      game.scale.resize(Math.round(element.clientWidth * ratio), Math.round(element.clientHeight * ratio));
    };
    const watcher = new ResizeObserver(resize);
    (async () => {
      const Phaser = await import("phaser");
      const { TagLabScene: Scene } = await import("./TagLabScene");
      if (cancelled) return;
      const ratio = density();
      const scene = new Scene(state, state.zoom, (zoom) => setState((now) => (now ? { ...now, zoom: Math.round(zoom * 100) / 100 } : now)));
      sceneRef.current = scene;
      // As the app's floor (PhaserGame): drawn at the screen's density, shown one to one.
      game = new Phaser.Game({
        type: Phaser.AUTO,
        width: Math.round(element.clientWidth * ratio),
        height: Math.round(element.clientHeight * ratio),
        scale: { mode: Phaser.Scale.NONE, zoom: 1 / ratio },
        pixelArt: false,
        parent: element,
        scene,
        transparent: true,
        audio: { noAudio: true },
        input: { windowEvents: false },
        disablePreFX: true,
        disablePostFX: true,
      });
      watcher.observe(element);
    })();
    return () => {
      cancelled = true;
      watcher.disconnect();
      game?.destroy(true);
      sceneRef.current = null;
    };
    // The game is built once; settings reach it through the scene below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state === null]);

  // Every change: kept for next time, and handed to the scene.
  useEffect(() => {
    if (!state) return;
    localStorage.setItem(KEY, JSON.stringify(state));
    sceneRef.current?.apply(state);
  }, [state]);

  // Space pauses everyone else.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement) return;
      if (event.key === " ") setState((now) => (now ? { ...now, paused: !now.paused } : now));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const set = <K extends keyof typeof DEFAULTS>(key: K, value: (typeof DEFAULTS)[K]) => setState((now) => (now ? { ...now, [key]: value } : now));

  return (
    <div className="fixed inset-0 overflow-hidden bg-[#3d5a45]">
      <div ref={box} className="absolute inset-0 select-none" />
      {state && (
        <div className="absolute start-4 top-4 flex max-h-[calc(100dvh-2rem)] w-[296px] flex-col overflow-hidden rounded-[16px] border border-black/[0.08] bg-white/95 text-[#18181b] shadow-[0_8px_24px_rgb(0_0_0/0.18)] backdrop-blur-md">
          <button
            type="button"
            onClick={() => setOpen((now) => !now)}
            className="flex w-full cursor-pointer items-center justify-between px-4 py-3 text-start"
          >
            <span className="text-[13.5px] font-semibold">Name tag lab</span>
            <span className="text-[12px] text-[#71717a]">{open ? "Hide" : "Show"}</span>
          </button>
          {open && (
            <div className="min-h-0 space-y-4 overflow-y-auto border-t border-black/[0.06] px-4 pb-4 pt-3.5">
              <Slider label="People" value={state.people} min={0} max={80} step={1} show={String(state.people)} onChange={(v) => set("people", v)} />
              <Slider
                label="Zoom"
                value={state.zoom}
                min={0.6}
                max={2.4}
                step={0.05}
                show={`${state.zoom.toFixed(2)}×`}
                onChange={(v) => {
                  set("zoom", v);
                  sceneRef.current?.setZoom(v);
                }}
              />
              <Slider
                label="Tag size"
                value={state.tagSize}
                min={0.8}
                max={1.4}
                step={0.02}
                show={`${Math.round(state.tagSize * 100)}%`}
                onChange={(v) => set("tagSize", v)}
              />
              <Slider
                label="At desks"
                value={state.atDesks}
                min={0}
                max={1}
                step={0.05}
                show={`${Math.round(state.atDesks * 100)}%`}
                onChange={(v) => set("atDesks", v)}
              />
              <Slider
                label="With a note"
                value={state.notes}
                min={0}
                max={1}
                step={0.05}
                show={`${Math.round(state.notes * 100)}%`}
                onChange={(v) => set("notes", v)}
              />
              <Slider
                label="Playing music"
                value={state.music}
                min={0}
                max={1}
                step={0.05}
                show={`${Math.round(state.music * 100)}%`}
                onChange={(v) => set("music", v)}
              />
              <Field label="Names">
                <Segments<NameLength>
                  value={state.names}
                  options={[
                    ["first", "First"],
                    ["full", "Full"],
                    ["long", "Long"],
                  ]}
                  onChange={(v) => set("names", v)}
                />
              </Field>
              <Field label="Statuses">
                <Segments<"mixed" | "all">
                  value={state.mixed ? "mixed" : "all"}
                  options={[
                    ["mixed", "Mixed"],
                    ["all", "All available"],
                  ]}
                  onChange={(v) => set("mixed", v === "mixed")}
                />
              </Field>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => set("paused", !state.paused)}
                  className="h-8 flex-1 cursor-pointer rounded-full bg-black/[0.06] text-[12.5px] font-medium hover:bg-black/[0.1]"
                >
                  {state.paused ? "Resume" : "Pause"}
                </button>
                <button
                  type="button"
                  onClick={() => setState({ ...DEFAULTS, zoom: state.zoom })}
                  className="h-8 flex-1 cursor-pointer rounded-full bg-black/[0.06] text-[12.5px] font-medium hover:bg-black/[0.1]"
                >
                  Reset
                </button>
              </div>
              <p className="text-[11.5px] leading-relaxed text-[#71717a]">
                You are Jordan: walk with the arrow keys or a click. Scroll to zoom, drag to look round. Space pauses everyone else.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Field({ label, value, children }: { label: string; value?: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between text-[12.5px]">
        <span className="font-medium">{label}</span>
        {value && <span className="tabular-nums text-[#71717a]">{value}</span>}
      </div>
      {children}
    </div>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  show,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  show: string;
  onChange: (value: number) => void;
}) {
  return (
    <Field label={label} value={show}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-1.5 w-full cursor-pointer accent-[#18181b]"
      />
    </Field>
  );
}

function Segments<T extends string>({ value, options, onChange }: { value: T; options: Array<[T, string]>; onChange: (value: T) => void }) {
  return (
    <div className="flex rounded-[10px] bg-black/[0.05] p-0.5">
      {options.map(([id, label]) => (
        <button
          key={id}
          type="button"
          onClick={() => onChange(id)}
          className={`h-7 flex-1 cursor-pointer rounded-[8px] text-[12.5px] font-medium transition-colors ${value === id ? "bg-white shadow-[0_1px_2px_rgb(0_0_0/0.12)]" : "text-[#71717a] hover:text-[#18181b]"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
