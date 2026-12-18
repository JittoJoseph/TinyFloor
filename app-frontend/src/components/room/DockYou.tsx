"use client";

import { memo, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Desk, Shirt } from "web-shared/components/ui/icons";
import { Avatar, CharacterAvatar } from "@/components/character/Avatar";
import { openPictureDialog } from "@/components/account/PictureDialog";
import { openCharacterCreator, warmCharacterCreator } from "@/components/character/creatorOpen";
import { useAuth } from "@/contexts/AuthContext";
import { useMyNote, useMyStatus } from "@/lib/floor";
import { PresenceControls } from "@/components/app/Presence";
import { useMusic } from "@/lib/music";
import { MusicOptions, MusicRow } from "@/components/app/Music";
import { MenuExpand } from "@/components/ui/MenuViews";
import { track } from "web-shared/lib/analytics";
import { deskOf, useDesks } from "@/lib/desks";
import { decorateMyDesk, findDeskToDecorate } from "@/lib/decorate";
import { NoteGlyph } from "@/lib/noteIcons";
import { cn } from "web-shared/lib/utils";


/**
 * You, at the start of the dock: your character, head and shoulders, with
 * your status on it: the one place you are on screen, since the rail leaves
 * you out. Pressed, the dock opens up into YouPanel.
 */
export function YouKey({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const tShell = useTranslations("shell");
  const { user } = useAuth();
  const status = useMyStatus();
  const music = useMusic();
  const playing = !!music.item && music.playing;
  if (!user) return null;
  return (
    <button
      type="button"
      aria-label={playing && music.item?.title ? `${tShell("you")} · ${music.item.title}` : tShell("you")}
      title={user.displayName}
      aria-expanded={open}
      onClick={onToggle}
      data-settle="you"
      onPointerEnter={warmCharacterCreator}
      className={cn(
        "relative flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-[10px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60",
        open ? "bg-foreground/[0.08]" : "hover:bg-foreground/[0.06]",
      )}
    >
      <CharacterAvatar id={user.id} character={user.character} face={user.face ?? null} presence={status === "offline" ? "away" : status} size={30} />
      {/* Playing: the name tag's bars on the corner, as on the rail's avatar; the music is in the panel this opens. */}
      {playing && (
        <span aria-hidden className="absolute -end-0.5 -top-0.5 flex size-4 items-center justify-center rounded-full bg-card ring-2 ring-card">
          <span className="plate-music !m-0 !h-2">
            <i />
            <i />
            <i />
          </span>
        </span>
      )}
    </button>
  );
}

/**
 * The dock opened up over you: who you are and how your team sees you
 * (status and note: PresenceControls), then your desk and how you look.
 * Your desk is always here: customizing it from anywhere (you're walked to
 * it and sat down first), or, without one, finding a free one to make yours.
 */
function YouPanelBody({ onDone }: { onDone: () => void }) {
  const t = useTranslations("you");
  const tLook = useTranslations("look");
  const tStatus = useTranslations("status");
  const tPicture = useTranslations("office.picture");
  const { user } = useAuth();
  const status = useMyStatus();
  const note = useMyNote();
  const { desks, seat, canClaim, ready } = useDesks();
  const [musicOpen, setMusicOpen] = useState(false);
  if (!user) return null;
  const presence = status === "offline" ? "away" : status;
  const mine = deskOf(desks, user.id);
  const atDesk = !!mine && mine.seat === seat;
  const act = (then: () => void) => () => {
    onDone();
    then();
  };

  return (
    <>
      <div className="flex items-center gap-3 px-3 pb-3 pt-3.5">
        <CharacterAvatar id={user.id} character={user.character} face={user.face ?? null} presence={presence} size={40} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold leading-snug">{user.displayName}</span>
          <span className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted-foreground">
            <span className="shrink-0">{tStatus(`${presence}.label`)}</span>
            {(note || atDesk) && <span aria-hidden className="text-faint">·</span>}
            {note ? (
              <span className="flex min-w-0 items-center gap-1">
                <NoteGlyph icon={note.icon} className="size-3.5 shrink-0" />
                <span className="truncate">{note.text}</span>
              </span>
            ) : (
              atDesk && <span className="truncate">{t("atDesk")}</span>
            )}
          </span>
        </span>
        {/* The picture you show in chat and meetings, beside the character you walk the floor as: a press changes it. */}
        {!user.guest && (
          <button
            type="button"
            onClick={act(openPictureDialog)}
            aria-label={tPicture("row")}
            title={tPicture("row")}
            className="shrink-0 cursor-pointer rounded-[10px] p-1 outline-none transition-colors hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            <Avatar id={user.id} name={user.displayName} face={user.face} size={28} />
          </button>
        )}
      </div>

      {/* How your team sees you: status and note; then music, which shows on your name tag too. */}
      <div className="px-1.5">
        <PresenceControls />
        <MusicRow
          open={musicOpen}
          onToggle={() => {
            if (!musicOpen) track("music_opened", { from: "dock" });
            setMusicOpen((now) => !now);
          }}
        />
        <MenuExpand open={musicOpen}>
          <MusicOptions onDone={() => setMusicOpen(false)} />
        </MenuExpand>
      </div>

      {/* Your desk and how you look, side by side. */}
      <div className="grid grid-cols-2 gap-1.5 p-1.5 pt-1">
        {mine ? (
          <Tile icon={<Desk />} onClick={act(decorateMyDesk)} settle="decorate">
            {t("customizeDesk")}
          </Tile>
        ) : canClaim && ready ? (
          <Tile icon={<Desk />} onClick={act(findDeskToDecorate)} settle="desk">
            {t("findDesk")}
          </Tile>
        ) : null}
        <Tile icon={<Shirt />} onClick={act(() => openCharacterCreator("dock"))} settle="look" wide={!mine && !(canClaim && ready)}>
          {tLook("title")}
        </Tile>
      </div>
    </>
  );
}

/** One of the two things to change in the open dock: a mark, and what it does. */
function Tile({ icon, onClick, settle, wide, children }: { icon: ReactNode; onClick: () => void; settle?: string; wide?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      // Where settling in points, when this is the next thing to try (SettleIn).
      data-settle={settle}
      data-settle-side="right"
      className={cn(
        "flex h-[60px] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[12px] bg-foreground/[0.045] px-2 text-center outline-none transition-colors hover:bg-foreground/[0.08] focus-visible:ring-2 focus-visible:ring-ring/60",
        wide && "col-span-2",
      )}
    >
      <span className="flex text-muted-foreground [&_svg]:size-[18px]">{icon}</span>
      <span className="max-w-full truncate text-[12.5px] font-medium text-foreground">{children}</span>
    </button>
  );
}

/** Kept mounted under the dock while it's closed: it renders again only when what it shows changes. */
export const YouPanel = memo(YouPanelBody);
