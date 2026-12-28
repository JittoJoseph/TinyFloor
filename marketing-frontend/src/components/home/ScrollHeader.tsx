"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/** The same nav becomes a compact floating bar once the page moves. */
export function ScrollHeader({ children }: { children: ReactNode }) {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const update = () => {
      const y = window.scrollY;
      if (y >= 28 || y <= 6) setScrolled(y >= 28);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

  return (
    <>
      <header data-scrolled={scrolled} className="tf-header fixed inset-x-0 top-0 z-40">
        {children}
      </header>
      <PageScrollbar />
    </>
  );
}

/** Mirror native document scrolling without reserving space beside the artwork. */
function PageScrollbar() {
  const rail = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const track = rail.current!;
    const thumb = track.firstElementChild as HTMLElement;
    let range = 0;
    let travel = 0;
    let grab = 0;
    let timer: number;

    const position = () => {
      if (!range) return;
      const progress = Math.min(1, Math.max(0, window.scrollY / range));
      thumb.style.transform = `translateY(${travel * progress}px)`;
    };
    const measure = () => {
      const height = track.clientHeight;
      const page = document.documentElement.scrollHeight;
      range = Math.max(0, page - document.documentElement.clientHeight);
      const size = Math.min(height, Math.max(42, (height * height) / page));
      travel = height - size;
      track.style.visibility = range ? "visible" : "hidden";
      thumb.style.height = `${size}px`;
      position();
    };
    const onScroll = () => {
      position();
      track.toggleAttribute("data-moving", true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => track.removeAttribute("data-moving"), 750);
    };
    const drag = (event: PointerEvent) => {
      if (!track.hasPointerCapture(event.pointerId) || !travel) return;
      window.scrollTo({ top: ((event.clientY - grab) / travel) * range, behavior: "instant" });
    };
    const start = (event: PointerEvent) => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      const box = thumb.getBoundingClientRect();
      grab = event.target === thumb ? event.clientY - box.top : box.height / 2;
      track.setPointerCapture(event.pointerId);
      track.setAttribute("data-dragging", "");
      drag(event);
    };
    const end = () => track.removeAttribute("data-dragging");
    const observer = new ResizeObserver(measure);
    observer.observe(document.body);
    observer.observe(track);
    window.addEventListener("scroll", onScroll, { passive: true });
    track.addEventListener("pointerdown", start);
    track.addEventListener("pointermove", drag);
    track.addEventListener("lostpointercapture", end);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
      window.removeEventListener("scroll", onScroll);
      track.removeEventListener("pointerdown", start);
      track.removeEventListener("pointermove", drag);
      track.removeEventListener("lostpointercapture", end);
    };
  }, []);

  return (
    <div ref={rail} className="tf-scroll" aria-hidden="true">
      <div />
    </div>
  );
}
