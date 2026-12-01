"use client";

import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion, type PanInfo } from "motion/react";
import { useTranslations } from "next-intl";
import { track } from "web-shared/lib/analytics";
import { CharacterBust } from "@/components/character/CharacterBust";
import { Button } from "@/components/motion/button/base";
import { useAuth } from "@/contexts/AuthContext";
import { isChristmas, useByPresents, wearsChristmasHat, withChristmasHat } from "@/lib/christmas";
import { EASE_OUT } from "@/lib/ease";
import { changeLookOnFloor } from "@/lib/floor";
import { saveIdentity } from "@/lib/identity";
import { touchFirst } from "@/lib/touch";
import { typingElsewhere } from "@/lib/typing";
import { cn } from "web-shared/lib/utils";

/** How far down a swipe has to go, or how fast, to put the card away. */
const SWIPE_AWAY = 48;
/** How long "Merry Christmas" stays once the hat is on. */
const THANKS_MS = 1800;
/** The head's size, and how far it's zoomed: about the dock's framing (0.72 on its 40px picture), a little further out so the hat fits. */
const HEAD = 48;
const HEAD_ZOOM = (0.64 * HEAD) / 40;
/** The card's corner and padding; what's inside it rounds by the difference, so the corners run parallel. */
const RADIUS = 24;
const PAD = 12;
const INNER = RADIUS - PAD;
/** Soft corners, the talk card's: a squircle where the browser draws one, a round corner where it doesn't. */
const squircle = "[corner-shape:squircle]";

/**
 * Standing by the presents at Christmas (lib/ChristmasPresents), the hat in
 * them, offered once, in one row: you as you'd look in it, what it is, "Not now" and "Wear it" (or E).
 * Above the dock like the floor's other prompt; on a phone a bar across the
 * bottom that a swipe down puts away. Put away, it stays away until you walk
 * off and come back. Once it's on, the hat is yours like any other: the
 * creator takes it off.
 */
export function ChristmasOffer({ onShown }: { onShown: (shown: boolean) => void }) {
  const t = useTranslations("christmas");
  const reduce = useReducedMotion();
  const { user, updateProfile } = useAuth();
  const visit = useByPresents();
  const [dismissed, setDismissed] = useState(0);
  const [state, setState] = useState<"offer" | "busy" | "thanks">("offer");

  const character = user?.character ?? "";
  const shown = !!user && isChristmas() && ((visit > 0 && visit !== dismissed && !wearsChristmasHat(character)) || state === "thanks");
  useEffect(() => onShown(shown), [shown, onShown]);

  const wear = useCallback(async () => {
    if (!user || state !== "offer") return;
    const next = withChristmasHat(user.character);
    setState("busy");
    try {
      await updateProfile({ character: next });
      saveIdentity({ name: user.displayName, character: next });
      changeLookOnFloor(next);
      track("christmas_hat_worn");
      setState("thanks");
      setTimeout(() => setState("offer"), THANKS_MS);
    } catch {
      setState("offer");
    }
  }, [user, state, updateProfile]);

  // E wears it, as E does whatever is at hand on the floor.
  useEffect(() => {
    if (!shown || state !== "offer") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "e" || event.repeat || typingElsewhere()) return;
      event.preventDefault();
      void wear();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown, state, wear]);

  const phone = touchFirst();
  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y > SWIPE_AWAY || info.velocity.y > 500) setDismissed(visit);
  };

  return (
    <AnimatePresence>
      {shown && (
        <motion.div
          key="christmas"
          role="dialog"
          aria-label={t("title")}
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: 16 }}
          transition={{ duration: 0.22, ease: EASE_OUT }}
          drag={phone ? "y" : false}
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0, bottom: 0.6 }}
          onDragEnd={onDragEnd}
          className={cn(
            "pointer-events-auto relative w-full touch-pan-x overflow-hidden border border-border bg-card/95 shadow-float backdrop-blur-md sm:w-auto sm:max-w-[30rem]",
            squircle,
          )}
          style={{ borderRadius: RADIUS }}
        >
          {phone && <span aria-hidden className="absolute left-1/2 top-1.5 h-1 w-8 -translate-x-1/2 rounded-full bg-border" />}
          <div className={cn("flex items-center gap-3", phone && "flex-wrap")} style={{ padding: PAD, paddingTop: phone ? PAD + 4 : PAD }}>
            {/* You, in it: framed like the dock's picture of you. */}
            <CharacterBust character={withChristmasHat(character)} size={HEAD} zoom={HEAD_ZOOM} center={27} corner={INNER / HEAD} className={squircle} />
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-semibold leading-5 text-foreground">{state === "thanks" ? t("thanks") : t("title")}</p>
              {state !== "thanks" && <p className="text-[12.5px] leading-[18px] text-muted-foreground">{t("body")}</p>}
            </div>
            {state !== "thanks" && (
              <div className={cn("flex shrink-0 items-center gap-1.5", phone && "w-full")}>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setDismissed(visit)}
                  className={cn("h-9 px-3 text-[13px]", squircle, phone && "h-10 flex-1")}
                  style={{ borderRadius: INNER }}
                >
                  {t("notNow")}
                </Button>
                <Button
                  size="sm"
                  onClick={() => void wear()}
                  disabled={state === "busy"}
                  className={cn("h-9 gap-2 px-3 text-[13px]", squircle, phone && "h-10 flex-1")}
                  style={{ borderRadius: INNER }}
                >
                  {t("wear")}
                  {!phone && (
                    <kbd aria-hidden className="inline-flex size-[18px] items-center justify-center rounded-[5px] bg-current/15 font-sans text-[11px] leading-none opacity-80">
                      E
                    </kbd>
                  )}
                </Button>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
