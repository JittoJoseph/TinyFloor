"use client";

import { useEffect, useRef } from "react";
import { Board } from "@/lib/editor/board";
import { closeEditor, openEditor, useEditor } from "@/lib/editor/store";

/**
 * An office's published layout, only to look at: the editor's own drawing of
 * it, fitted into the box, opened through the team's routes. Nothing kept on
 * this device, so a draft in the editor is left as it was.
 */
export function LayoutPreview({ officeId }: { officeId: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const status = useEditor((state) => state.status);
  const version = useEditor((state) => state.base);
  const desks = useEditor((state) => state.claims.length);

  useEffect(() => {
    void openEditor(officeId, true, true);
    return () => closeEditor();
  }, [officeId]);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const board = new Board(element, () => {}, true);
    return () => board.destroy();
  }, []);

  return (
    <div>
      <div className="relative aspect-[16/10] overflow-hidden rounded-xl border border-border bg-muted">
        <canvas ref={canvas} className="absolute inset-0 size-full select-none" />
        {status !== "ready" && (
          <p className="absolute inset-0 flex items-center justify-center text-[12.5px] text-muted-foreground">
            {status === "failed" ? "Couldn't load the layout." : "Loading the layout…"}
          </p>
        )}
      </div>
      {status === "ready" && (
        <p className="mt-2 text-[12px] text-muted-foreground">
          {version === 0 ? "The office every office starts as" : `Their own layout, version ${version}`}
          {desks > 0 && ` · ${desks} ${desks === 1 ? "desk" : "desks"} taken`}
        </p>
      )}
    </div>
  );
}
