"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { PictureInPicture } from "web-shared/components/ui/icons";
import { IconButton } from "@/components/ui/IconButton";
import { useDecorate } from "@/lib/decorate";
import { useFloorChat } from "@/lib/floorChat";
import { pip } from "@/lib/pip";
import { cn } from "web-shared/lib/utils";
import { floorCard } from "@/components/ui/bezel";

const noChange = () => () => {};

/** How the floor's corner keys look: small cards, pressed while what they open is open. */
export const cornerKey = (pressed: boolean) =>
  cn(floorCard, "size-8 rounded-[10px] [&_svg]:size-4", pressed ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-card hover:text-foreground");

/**
 * The office in a small window that stays on top, over any tab or app
 * (components/radar): one small key in the floor's corner (FloorKeys), where a
 * player keeps its own pop-out. Pressed again, it closes. Only where the
 * browser can keep a window on top (Chrome on a computer).
 */
export function PopOutKey() {
  const t = useTranslations("radar");
  const supported = useSyncExternalStore(noChange, () => pip.supported, () => false);
  const open = useSyncExternalStore(pip.subscribe, pip.isRadar, pip.isRadarOnServer);
  if (!supported) return null;
  return (
    <IconButton
      label={open ? t("close") : t("open")}
      side="top"
      aria-pressed={open}
      onClick={() => (open ? pip.close() : void pip.openRadar())}
      icon={<PictureInPicture />}
      className={cornerKey(open)}
    />
  );
}

/**
 * The keys in the floor's corner, level with the dock: the chat window, then the
 * pop-out. Out of the way while you decorate, as the dock is.
 */
export function FloorKeys({ children }: { children: ReactNode }) {
  // Decorating, or with the chat window open over this corner, the keys step away.
  const chatting = !!useFloorChat();
  const away = !!useDecorate().desk || chatting;
  return (
    <div
      aria-hidden={away || undefined}
      inert={away}
      className={cn("absolute bottom-2 end-2 z-40 flex gap-1.5 transition-opacity duration-200 max-md:hidden", away && "pointer-events-none opacity-0")}
    >
      {children}
    </div>
  );
}
