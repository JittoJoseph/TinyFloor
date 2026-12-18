"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { readFace, toneOf, TONES, writeFace } from "shared-protocol/profile";
import { Check, ImagePlus, Trash2 } from "web-shared/components/ui/icons";
import { ProfilePicture } from "web-shared/components/ProfilePicture";
import { api } from "web-shared/lib/api";
import { cn } from "web-shared/lib/utils";
import { CharacterAvatar } from "@/components/character/Avatar";
import { openCharacterCreator, warmCharacterCreator } from "@/components/character/creatorOpen";
import { Modal } from "@/components/ui/Modal";
import { useAuthIfAny } from "@/contexts/AuthContext";
import { changeLookOnFloor } from "@/lib/floor";
import { preparePicture } from "@/lib/picture";
import { track } from "web-shared/lib/analytics";

/** Whether the dialog is open: it's opened from anywhere (settings, your menu, a meeting) and drawn once, by the host. */
let open = false;
const listeners = new Set<() => void>();
const setOpen = (next: boolean) => {
  open = next;
  listeners.forEach((listener) => listener());
};
export const openPictureDialog = () => setOpen(true);

/** Your profile picture, as you'd set it: a photo, or your initials on a colour you pick. */
export function PictureDialogHost() {
  const shown = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => open,
    () => false,
  );
  const auth = useAuthIfAny();
  if (!auth?.user || auth.user.guest) return null;
  return <PictureDialog open={shown} onClose={() => setOpen(false)} />;
}

function PictureDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations("office.picture");
  const auth = useAuthIfAny()!;
  const user = auth.user!;
  const face = readFace(user.face);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // The floor hears the change too, so your name tag's neighbours see it at once (lib/floor).
  const adopt = (next: string) => {
    auth.setFace(next);
    changeLookOnFloor(user.character, next);
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const blob = await preparePicture(file);
      const { face: next } = await api.uploadPicture(blob);
      adopt(next);
      track("picture_changed", { photo: true });
    } catch (problem) {
      setError(problem instanceof Error && problem.message === "too_big" ? t("tooBig") : t("failed"));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  const remove = async () => {
    setBusy(true);
    setError("");
    try {
      const { face: next } = await api.removePicture();
      adopt(next);
      track("picture_changed", { photo: false });
    } catch {
      setError(t("failed"));
    } finally {
      setBusy(false);
    }
  };

  const pick = async (tone: number) => {
    if (tone === face.tone) return;
    const before = user.face ?? "";
    // Shown at once; put back if it didn't save.
    adopt(writeFace({ ...face, tone }));
    try {
      await auth.updateProfile({ tone });
    } catch {
      adopt(before);
      setError(t("failed"));
    }
  };

  const toneShown = face.tone ?? TONES.indexOf(toneOf(user.id) as (typeof TONES)[number]);

  return (
    <Modal open={open} onClose={onClose} label={t("title")} closeLabel={t("close")} className="sm:max-w-[440px]">
      <div className="px-6 pb-6 pt-6">
        <h2 className="text-[17px] font-semibold tracking-tight text-foreground">{t("title")}</h2>

        <div className="mt-5 flex items-center gap-5">
          <ProfilePicture id={user.id} name={user.displayName} face={user.face} size={88} />
          <div className="min-w-0">
            <p className="truncate text-[15px] font-medium text-foreground">{user.displayName}</p>
            <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{t("shows")}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => input.current?.click()}
                className="squircle flex h-8 cursor-pointer items-center gap-1.5 rounded-[10px] bg-muted px-3 text-[13px] font-medium text-foreground transition-colors hover:bg-foreground/[0.08] disabled:cursor-default disabled:opacity-60 [&_svg]:size-4"
              >
                <ImagePlus /> {face.picture ? t("replace") : t("upload")}
              </button>
              {face.picture && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={remove}
                  className="squircle flex h-8 cursor-pointer items-center gap-1.5 rounded-[10px] px-2.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-default disabled:opacity-60 [&_svg]:size-4"
                >
                  <Trash2 /> {t("remove")}
                </button>
              )}
            </div>
            <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/heic,image/avif" hidden onChange={(event) => upload(event.target.files?.[0])} />
          </div>
        </div>
        {error && <p className="mt-3 text-[12.5px] text-destructive">{error}</p>}

        <div className="mt-6">
          <p className="text-[13.5px] font-medium text-foreground">{t("colour")}</p>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">{face.picture ? t("colourBehind") : t("colourNote")}</p>
          <div className="mt-3 grid grid-cols-10 gap-1.5" role="radiogroup" aria-label={t("colour")}>
            {TONES.map((tone, index) => {
              const on = index === toneShown;
              return (
                <button
                  key={tone}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={t("pickColour")}
                  onClick={() => pick(index)}
                  className={cn(
                    // Each colour as it would be behind your initials: round.
                    "flex aspect-square w-full max-w-9 cursor-pointer items-center justify-center squircle rounded-[11px] text-white outline-none transition-transform active:scale-95 focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-4",
                  )}
                  style={{ background: tone, boxShadow: on ? "0 0 0 2px var(--ui-card), 0 0 0 4px var(--ui-foreground)" : undefined }}
                >
                  {on && <Check />}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-6 flex items-center gap-3 rounded-[16px] bg-muted p-3">
          <CharacterAvatar id={user.id} character={user.character} face={user.face ?? null} size={40} />
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] font-medium text-foreground">{t("character")}</p>
            <p className="text-[12.5px] text-muted-foreground">{t("characterNote")}</p>
          </div>
          <button
            type="button"
            onPointerEnter={warmCharacterCreator}
            onClick={() => {
              onClose();
              openCharacterCreator("settings");
            }}
            className="squircle h-8 cursor-pointer rounded-[10px] bg-card px-3 text-[13px] font-medium text-foreground shadow-[0_0_0_1px_var(--ui-border)] transition-colors hover:bg-background"
          >
            {t("edit")}
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="squircle mt-6 h-10 w-full cursor-pointer rounded-[12px] bg-foreground text-[14px] font-medium text-background transition-colors hover:bg-foreground/90"
        >
          {t("done")}
        </button>
      </div>
    </Modal>
  );
}

