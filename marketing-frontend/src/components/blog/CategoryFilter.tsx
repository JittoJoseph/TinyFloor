"use client";

import { useState } from "react";

/**
 * The blog index's categories as a row of choices: picking one hides the
 * posts outside it, in the list whose id is `list` (each post carries its
 * category as data-category). Every post stays in the page for anyone without
 * script, and for search engines.
 */
export function CategoryFilter({ list, all, categories }: { list: string; all: string; categories: Array<{ key: string; label: string }> }) {
  const [current, setCurrent] = useState<string | null>(null);
  const pick = (key: string | null) => {
    setCurrent(key);
    document.querySelectorAll<HTMLElement>(`#${list} > [data-category]`).forEach((item) => {
      item.hidden = !!key && item.dataset.category !== key;
    });
  };
  const chip = (key: string | null, label: string) => (
    <button
      key={key ?? "all"}
      type="button"
      data-filter={key ?? ""}
      aria-pressed={current === key}
      aria-controls={list}
      onClick={() => pick(key)}
      className="min-h-10 rounded-full px-4 py-2 text-[14px] font-medium transition-colors aria-pressed:bg-foreground aria-pressed:text-background aria-[pressed=false]:text-muted-foreground aria-[pressed=false]:hover:bg-muted aria-[pressed=false]:hover:text-foreground"
    >
      {label}
    </button>
  );
  return (
    <div role="group" aria-label={all} className="tf-filters">
      {chip(null, all)}
      {categories.map(({ key, label }) => chip(key, label))}
    </div>
  );
}
