"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/contexts/AuthContext";
import { FLOOR_ARRIVED_EVENT } from "@/lib/floor";
import { track } from "web-shared/lib/analytics";
import { Modal } from "@/components/ui/Modal";
import { OfficeMark } from "./OfficeMark";
import { Button } from "@/components/motion/button/base";
import { useOffice } from "./OfficeShell";
import { Avatar } from "@/components/character/Avatar";
import { TILE_SURFACE } from "@/components/meetings/MeetingTile";
import { Footprints, Video } from "web-shared/components/ui/icons";

const seenKey = (officeId: string) => `tf:welcome-seen:${officeId}`;

/** Only someone who has just joined is new here; a member of months on a new laptop isn't. */
const NEW_FOR = 3 * 24 * 60 * 60_000;

/** Faces across the top, at most, then how many more. */
const FACES = 5;
/** How far each face tucks under the one before it. */
const OVERLAP = 7;
/** People named under the title, at most; past it, the rest are a count. */
const NAMED = 3;

function seen(officeId: string): boolean {
  try {
    return localStorage.getItem(seenKey(officeId)) === "1";
  } catch {
    return false;
  }
}

function markSeen(officeId: string) {
  try {
    localStorage.setItem(seenKey(officeId), "1");
  } catch {
    // Private mode: it may show again next time, which does no harm.
  }
}

/**
 * A welcome the first time you walk onto an office you've just joined
 * (docs/product.md): who you're joining, by face and by name, and the two
 * things the floor is for. The same words for every office, so no one has to write them. Never
 * to the owner, whose office it is.
 */
export function WelcomeNote() {
  const t = useTranslations("welcome");
  const locale = useLocale();
  const { user } = useAuth();
  const { office, overview } = useOffice();
  // When the floor showed, which is also the moment that decides whether you're new.
  const [arrivedAt, setArrivedAt] = useState<number | null>(null);
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    const arrive = () => setArrivedAt(Date.now());
    window.addEventListener(FLOOR_ARRIVED_EVENT, arrive);
    return () => window.removeEventListener(FLOOR_ARRIVED_EVENT, arrive);
  }, []);

  const me = overview.members.find((member) => member.id === user?.id);
  const joinedNow = !!me && arrivedAt !== null && arrivedAt - me.joinedAt < NEW_FOR;
  const due = !!user && office.owner !== user.id && joinedNow && !closed && !seen(office.id);

  useEffect(() => {
    if (due) track("welcome_shown");
  }, [due]);

  if (!due) return null;

  const close = () => {
    markSeen(office.id);
    setClosed(true);
  };

  // The owner first: theirs is the face a newcomer most likely knows.
  const others = overview.members.filter((member) => member.id !== user.id);
  const team = [...others.filter((one) => one.id === office.owner), ...others.filter((one) => one.id !== office.owner)];
  // Who they are, in the reader's own way of listing names: one in full, a few by first name, then how many more.
  const named = team.slice(0, team.length > NAMED ? NAMED - 1 : NAMED);
  const first = (one: (typeof team)[number]) => one.displayName.split(" ")[0];
  const names = new Intl.ListFormat(locale, { type: "conjunction" }).format(named.map(first));
  const who =
    team.length === 0
      ? null
      : team.length === 1
        ? t("teamOne", { name: team[0].displayName })
        : team.length <= NAMED
          ? t("teamFew", { names })
          : t("teamMany", { names: named.map(first).join(", "), count: team.length - named.length });
  const shown = team.slice(0, FACES);
  const more = team.length - shown.length;

  return (
    <Modal open onClose={close} label={t("title", { office: office.name })} closeLabel={t("close")}>
      {/* The team first: the faces you're joining, together on a quiet ground, overlapping little enough that initials read. */}
      <div className="m-2 mb-0 flex h-36 items-center justify-center rounded-[20px] [corner-shape:squircle]" style={{ background: TILE_SURFACE }}>
        {team.length ? (
          <span className="flex items-center">
            {shown.map((one, index) => (
              <span key={one.id} className="relative flex" style={{ zIndex: FACES - index, marginInlineStart: index ? -OVERLAP : undefined }}>
                <Avatar id={one.id} name={one.displayName} face={one.face} size={56} ring={TILE_SURFACE} />
              </span>
            ))}
            {more > 0 && (
              <span
                className="relative flex size-14 items-center justify-center squircle rounded-[17px] text-[14px] font-medium tabular-nums text-muted-foreground"
                style={{
                  marginInlineStart: -OVERLAP,
                  background: "color-mix(in oklab, var(--ui-foreground) 9%, var(--ui-card))",
                  boxShadow: `0 0 0 2.5px ${TILE_SURFACE}`,
                }}
              >
                +{more}
              </span>
            )}
          </span>
        ) : (
          <OfficeMark name={office.name} size={56} />
        )}
      </div>
      <div className="px-6 pb-6 pt-5">
        <h2 className="text-[20px] font-semibold tracking-tight text-foreground">{t("title", { office: office.name })}</h2>
        {who && <p className="mt-1.5 text-[14px] text-muted-foreground">{who}</p>}
        {/* The two things the floor is for. */}
        <ul className="mt-5 flex flex-col gap-3">
          <Way icon={<Footprints />} text={t("talk")} />
          <Way icon={<Video />} text={t("meet")} />
        </ul>
        <Button size="md" className="mt-6 h-11 w-full text-[14px]" onClick={close}>
          {t("walkIn")}
        </Button>
      </div>
    </Modal>
  );
}

function Way({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <li className="flex items-center gap-3 text-[14px] text-foreground">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-[12px] bg-muted text-foreground/80 [corner-shape:squircle] [&_svg]:size-[18px]">{icon}</span>
      {text}
    </li>
  );
}
