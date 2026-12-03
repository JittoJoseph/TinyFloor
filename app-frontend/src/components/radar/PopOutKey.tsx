"use client";

import { useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { PictureInPicture } from "web-shared/components/ui/icons";
import { IconButton } from "@/components/ui/IconButton";
import { useDecorate } from "@/lib/decorate";
import { pip } from "@/lib/pip";
import { cn } from "web-shared/lib/utils";
import { floorCard } from "@/components/ui/bezel";

const noChange = () => () => {};

/**
 * The office in a small window that stays on top, over any tab or app
 * (components/radar): one small key tucked in the floor's corner, where a
 * player keeps its own pop-out. Pressed again, it closes. Only where the
 * browser can keep a window on top (Chrome on a computer), and out of the way
 * while you decorate, as the dock is.
 */
export function PopOutKey() {
  const t = useTranslations("radar");
  const supported = useSyncExternalStore(noChange, () => pip.supported, () => false);
  const open = useSyncExternalStore(pip.subscribe, pip.isRadar, pip.isRadarOnServer);
  const away = !!useDecorate().desk;
  if (!supported) return null;
  return (
    <div
      aria-hidden={away || undefined}
      inert={away}
      className={cn("absolute bottom-2 end-2 z-40 transition-opacity duration-200 max-md:hidden", away && "pointer-events-none opacity-0")}
    >
      <IconButton
        label={open ? t("close") : t("open")}
        side="left"
        aria-pressed={open}
        onClick={() => (open ? pip.close() : void pip.openRadar())}
        icon={<PictureInPicture />}
        className={cn(floorCard, "size-8 rounded-[10px] [&_svg]:size-4", open ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-card hover:text-foreground")}
      />
    </div>
  );
}
