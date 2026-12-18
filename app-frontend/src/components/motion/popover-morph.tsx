"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  cloneElement,
  createContext,
  isValidElement,
  type ReactElement,
  type ReactNode,
  type Ref,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { usePopoverPortalPosition } from "@/components/motion/popover-position";
import { EASE_OUT } from "@/lib/ease";
import { cn } from "web-shared/lib/utils";

/** Which side of the trigger it opens on; "right" lines its top up with the trigger's (a rail's menu). */
type Side = "top" | "bottom" | "right";
/** How far a panel opened within an element sits from its edges: the shell's own margin, so it reads as part of the frame. */
export const WITHIN_GAP = 8;
type Align = "start" | "end";

type MorphContextValue = {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
  triggerId: string;
  contentId: string;
  /** The element the panel measures against — see `registerTrigger`. */
  triggerRef: React.MutableRefObject<HTMLElement | null>;
  registerTrigger: (node: HTMLElement | null) => void;
  contentRef: React.MutableRefObject<HTMLDivElement | null>;
};

const MorphContext = createContext<MorphContextValue | null>(null);

function useMorphContext(component: string) {
  const ctx = useContext(MorphContext);
  if (!ctx) throw new Error(`${component} must be used within <MorphPopover>`);
  return ctx;
}

export interface MorphPopoverProps {
  children: ReactNode;
  /** Controlled open state. */
  open?: boolean;
  /** Uncontrolled initial open state. */
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}

/**
 * A popover whose panel opens from the trigger corner with a quick fade and
 * scale. Closes on outside pointer / Escape. Controlled or uncontrolled.
 */
export function MorphPopover({ children, open: controlledOpen, defaultOpen = false, onOpenChange, className }: MorphPopoverProps) {
  const baseId = useId();
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [trigger, setTrigger] = useState<HTMLElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const controlled = controlledOpen !== undefined;
  const open = controlled ? controlledOpen : internalOpen;

  const setOpen = useCallback(
    (next: boolean) => {
      if (!controlled) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [controlled, onOpenChange],
  );
  const toggle = useCallback(() => setOpen(!open), [setOpen, open]);

  // A trigger normally registers itself through MorphPopoverTrigger. It can't
  // when something else already clones the element — a Tooltip wrapping the
  // button, say — and an unregistered trigger leaves the panel with nothing to
  // measure against, so it renders permanently invisible. The root boxes the
  // trigger exactly (the content portals out of it), so it stands in until a
  // real trigger registers, and stands in again if that one unmounts. Both are
  // state, so a trigger arriving while the panel is open re-anchors it.
  const anchorRef = useMemo<React.MutableRefObject<HTMLElement | null>>(() => ({ current: trigger ?? root }), [root, trigger]);

  // The panel is a `role="dialog"` and goes inert the moment it closes, so
  // focus cannot be left sitting inside it: a dismissal hands it back to the
  // trigger, the way the ARIA dialog pattern asks. A pointer dismissal takes
  // the focus onward itself when it lands on something focusable — this only
  // catches the case where it would otherwise be stranded. When no trigger has
  // registered, the root anchor stands in only if it can actually hold focus;
  // there is nowhere better than where the keyboard already is, so leave it.
  const close = useCallback(() => {
    setOpen(false);
    const focused = document.activeElement;
    const inPanel = focused instanceof HTMLElement && contentRef.current?.contains(focused);
    if (!inPanel) return;
    const restore = trigger ?? (root && root.tabIndex >= 0 ? root : null);
    restore?.focus();
  }, [root, setOpen, trigger]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (root && !root.contains(target) && !contentRef.current?.contains(target)) close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer);
    };
  }, [open, root, close]);

  const ctx = useMemo<MorphContextValue>(
    () => ({
      open,
      setOpen,
      toggle,
      triggerId: `${baseId}-trigger`,
      contentId: `${baseId}-content`,
      triggerRef: anchorRef,
      registerTrigger: setTrigger,
      contentRef,
    }),
    [open, setOpen, toggle, baseId, anchorRef],
  );

  return (
    <MorphContext.Provider value={ctx}>
      <div ref={setRoot} className={cn("relative inline-flex", className)}>
        {children}
      </div>
    </MorphContext.Provider>
  );
}

export interface MorphPopoverTriggerProps {
  children: ReactElement;
}

function mergeRefs<T>(...refs: Array<Ref<T> | undefined>) {
  return (node: T | null) => {
    for (const ref of refs) {
      if (typeof ref === "function") ref(node);
      else if (ref && typeof ref === "object") (ref as React.MutableRefObject<T | null>).current = node;
    }
  };
}

/** Wraps a single element, toggling the popover on click. */
export function MorphPopoverTrigger({ children }: MorphPopoverTriggerProps) {
  const ctx = useMorphContext("MorphPopoverTrigger");
  if (!isValidElement(children)) return children;

  const child = children as ReactElement<Record<string, unknown>>;
  const childOnClick = child.props.onClick as ((e: unknown) => void) | undefined;
  const childRef = (child.props as { ref?: Ref<HTMLElement> }).ref;

  return cloneElement(child, {
    id: ctx.triggerId,
    ref: mergeRefs(childRef, ctx.registerTrigger),
    onClick: (e: unknown) => {
      childOnClick?.(e);
      ctx.toggle();
    },
    "aria-haspopup": "dialog",
    "aria-expanded": ctx.open,
    "aria-controls": ctx.open ? ctx.contentId : undefined,
  });
}

// Opens from the trigger's corner with a quick fade and scale: only opacity
// and transform move, which the compositor does alone. (A clip-path reveal
// under a drop-shadow filter repainted the whole panel every frame, and
// stuttered over the floor.)
const OPEN = { duration: 0.16, ease: EASE_OUT } as const;
const CLOSE = { duration: 0.11, ease: EASE_OUT } as const;

export interface MorphPopoverContentProps {
  children: ReactNode;
  side?: Side;
  align?: Align;
  /** Gap between trigger and panel, in px. Default 8. */
  sideOffset?: number;
  /** Panel corner radius, in px. Default 16. */
  radius?: number;
  /**
   * Opens inside this element instead, in its corner nearest the trigger,
   * shaped like that corner: a menu from the rail sits in the corner of the
   * panel beside it, on both of its edges.
   */
  within?: HTMLElement | null;
  className?: string;
}

export function MorphPopoverContent({
  children,
  side = "bottom",
  align = "end",
  sideOffset = 8,
  radius = 16,
  within,
  className,
}: MorphPopoverContentProps) {
  const ctx = useMorphContext("MorphPopoverContent");
  const reduce = useReducedMotion() ?? false;
  const [portalReady, setPortalReady] = useState(false);
  // Mounted from when it opens until it has finished closing: a closed popover is nothing at all, not an
  // empty portal, so a list with one on every row (a face in chat, a person on People) carries none of it.
  const [alive, setAlive] = useState(false);
  if (ctx.open && !alive) setAlive(true);
  const withinRef = useMemo(() => ({ current: within ?? null }), [within]);
  const layout = usePopoverPortalPosition(within ? withinRef : ctx.triggerRef, ctx.contentRef, portalReady && ctx.open);
  useEffect(() => setPortalReady(true), []);

  // Keep a panel off a trigger on screen, which matters on a phone.
  const clamp = (value: number, size: number, room: number) => Math.max(8, Math.min(value, room - size - 8));
  let left = 0;
  let top = 0;
  let corners = `${radius}px`;
  let origin = side === "right" ? "top left" : `${side === "bottom" ? "top" : "bottom"} ${align === "end" ? "right" : "left"}`;
  let shift: { x?: number; y?: number } = side === "right" ? { x: -4 } : { y: side === "bottom" ? -4 : 4 };
  if (layout) {
    const { trigger: anchor, content } = layout;
    if (within) {
      // In the element's corner nearest the trigger, the same gap from both of its edges, its corners
      // following the element's (its radius less the gap), so the two curves run side by side.
      const trigger = ctx.triggerRef.current?.getBoundingClientRect();
      const right = !!trigger && trigger.left + trigger.width / 2 > anchor.left + anchor.width / 2;
      const bottom = !!trigger && trigger.top + trigger.height / 2 > anchor.top + anchor.height / 2;
      left = right ? anchor.left + anchor.width - content.width - WITHIN_GAP : anchor.left + WITHIN_GAP;
      top = bottom ? anchor.top + anchor.height - content.height - WITHIN_GAP : anchor.top + WITHIN_GAP;
      const shared = parseFloat(getComputedStyle(within)[`border${bottom ? "Bottom" : "Top"}${right ? "Right" : "Left"}Radius`]) || 0;
      corners = `${Math.max(shared - WITHIN_GAP, 8)}px`;
      origin = `${right ? "right" : "left"} ${bottom ? "bottom" : "top"}`;
      shift = { y: bottom ? 4 : -4 };
    } else if (side === "right") {
      left = clamp(anchor.left + anchor.width + sideOffset, content.width, window.innerWidth);
      top = clamp(anchor.top, content.height, window.innerHeight);
    } else {
      left = clamp(align === "end" ? anchor.left + anchor.width - content.width : anchor.left, content.width, window.innerWidth);
      top = clamp(
        side === "bottom" ? anchor.top + anchor.height + sideOffset : anchor.top - content.height - sideOffset,
        content.height,
        window.innerHeight,
      );
    }
  }

  // One whole transform with the opacity, so the browser runs it, not script: smooth while the page is busy.
  const hidden = reduce ? { opacity: 0 } : { opacity: 0, transform: `translate(${shift.x ?? 0}px, ${shift.y ?? 0}px) scale(0.97)` };
  const shown = reduce ? { opacity: 1 } : { opacity: 1, transform: "translate(0px, 0px) scale(1)" };

  // Keep the server and first client render identical, then mount the portal.
  if (!portalReady || !alive) return null;

  return createPortal(
    <AnimatePresence onExitComplete={() => setAlive(false)}>
      {ctx.open ? (
        <motion.div
          data-morph-popover-portal=""
          ref={ctx.contentRef}
          id={ctx.contentId}
          role="dialog"
          aria-labelledby={ctx.triggerId}
          initial={hidden}
          animate={{ ...shown, transition: reduce ? { duration: 0.12 } : OPEN }}
          exit={{ ...hidden, transition: reduce ? { duration: 0.1 } : CLOSE }}
          style={{
            left,
            top,
            borderRadius: corners,
            visibility: layout ? "visible" : "hidden",
            transformOrigin: origin,
          }}
          className={cn(
            "fixed z-[9999] overflow-hidden border border-border bg-background shadow-[0_12px_32px_-12px_rgb(0_0_0/0.35)]",
            className,
          )}
        >
          {children}
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
