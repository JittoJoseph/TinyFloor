"use client";

import { AnimatePresence, motion } from "motion/react";
import { useTranslations } from "next-intl";
import { VideoOff } from "web-shared/components/ui/icons";
import { callManager } from "@/lib/CallManager";
import { useCall } from "@/lib/useCall";
import { cn } from "web-shared/lib/utils";

/**
 * Said for a moment when your camera turned itself off after a quiet stretch
 * (docs/costs.md): what happened and the one press that brings it back. Then the
 * camera is simply off, the way it rests anyway.
 */
export function CameraRested({ className }: { className?: string }) {
  const t = useTranslations("controls");
  const { cameraRested } = useCall("cameraRested");
  return (
    <AnimatePresence>
      {cameraRested && (
        <motion.div
          role="status"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 6 }}
          transition={{ duration: 0.2 }}
          className={cn(
            "squircle flex h-9 items-center gap-2.5 rounded-[14px] border border-border bg-card pe-1 ps-3.5 text-[12.5px] text-muted-foreground shadow-float",
            className,
          )}
        >
          <VideoOff className="size-3.5 shrink-0 text-faint" aria-hidden />
          <span className="whitespace-nowrap">{t("cameraRested")}</span>
          <button
            type="button"
            onClick={() => callManager.setCamera(true)}
            className="squircle h-7 shrink-0 cursor-pointer rounded-[10px] bg-foreground/[0.07] px-2.5 font-medium text-foreground transition-colors hover:bg-foreground/[0.12]"
          >
            {t("cameraOn")}
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
