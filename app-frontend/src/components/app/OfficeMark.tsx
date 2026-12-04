import { Building2 } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";

/**
 * An office, as a mark: its first letter on a quiet tile, so offices in a
 * list tell apart by name rather than by a colour that means nothing. One
 * still being named shows a building until it has a letter.
 */
export function OfficeMark({ name, size = 32, className }: { name: string; size?: number; className?: string }) {
  const letter = Array.from(name.trim())[0]?.toLocaleUpperCase() ?? "";
  return (
    <span
      aria-hidden
      className={cn("squircle flex shrink-0 items-center justify-center bg-foreground/[0.07] font-semibold leading-none text-foreground", className)}
      style={{ width: size, height: size, borderRadius: size * 0.3, fontSize: Math.round(size * 0.44) }}
    >
      {letter || <Building2 className="text-muted-foreground" style={{ width: size * 0.42, height: size * 0.42 }} />}
    </span>
  );
}
