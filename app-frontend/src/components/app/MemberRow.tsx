"use client";

import type { ReactNode } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Footprints, MessageSquare, UserRound } from "web-shared/components/ui/icons";
import { type Presence } from "web-shared/components/ui/Face";
import { IconButton } from "@/components/ui/IconButton";
import { cn } from "web-shared/lib/utils";
import type { StatusNote } from "shared-protocol/messages";
import { NoteText, noteLine } from "./StatusNote";
import { AvatarOf } from "@/components/character/Avatar";

const STATUS_DOT: Record<string, string> = {
  available: "bg-ok",
  busy: "bg-destructive",
  away: "bg-warn",
  in_call: "bg-violet-500",
};

/** Who comes first in a list of people: on the floor before not, the free before the busy. */
export const PRESENCE_ORDER: Record<string, number> = { available: 0, in_call: 1, busy: 2, away: 3 };

/**
 * A person as a row of the People list: who they are, whether they're on the
 * floor and how (or the note they left, even while away), their role, and the two things you'd do next (write to them,
 * walk over) as quiet buttons at the end.
 */
export function MemberRow({
  id,
  name,
  detail,
  presence,
  note,
  role,
  joinedAt,
  isMe,
  mark,
  menu,
  onMessage,
  onWalk,
  onProfile,
  live,
  side,
  action,
  dim = false,
}: {
  id: string;
  name: string;
  /** An email, or nothing for a guest. */
  detail?: string | null;
  /** Their status on the floor, or null when they are not on it. */
  presence: Presence;
  /** Their status note, which says more than the status, so it takes its place. */
  note?: StatusNote | null;
  /** "Owner", "Admin", "Member": already in words. */
  role?: string;
  joinedAt?: number;
  isMe: boolean;
  /** After the name: what kind of member it is, like an agent's mark. */
  mark?: ReactNode;
  /** An admin's menu for this person. */
  menu?: ReactNode;
  onMessage?: () => void;
  /** In place of the message and walk buttons: what's asked of you here, like answering an agent. */
  action?: ReactNode;
  /** Not running: its picture a step back. */
  dim?: boolean;
  onWalk?: () => void;
  onProfile?: () => void;
  /** Under the name in place of the detail: an agent's line, what it's on now. */
  live?: ReactNode;
  /** In the status column in place of the status: who an agent is with. */
  side?: ReactNode;
}) {
  const t = useTranslations("shell");
  const tStatus = useTranslations("status");
  const format = useFormatter();
  const onFloor = !!presence && presence !== "offline";

  return (
    <li className="flex min-h-[60px] items-center gap-3 px-4 py-2.5 transition-colors hover:bg-muted/50 [--face-ring:var(--ui-background)] sm:gap-4">
      <AvatarOf id={id} size={36} presence={onFloor ? presence : null} className={cn(dim && "opacity-40")} />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-center gap-1.5 text-[14px] font-medium text-foreground">
          <span className="truncate">
            {name}
            {isMe && <span className="font-normal text-muted-foreground"> · {t("youLower")}</span>}
          </span>
          {mark}
        </p>
        {live ? (
          <div className="text-[12.5px]">{live}</div>
        ) : (
          <>
            <p data-ph-mask className="truncate text-[12.5px] text-muted-foreground">
              {detail || t("guest")}
            </p>
            {/* On a phone the status column is gone, so a note goes under the name. */}
            {note && <p className="truncate text-[12.5px] text-foreground/80 sm:hidden"><NoteText note={note} /></p>}
          </>
        )}
      </div>

      {side !== undefined ? (
        <span className="hidden w-44 shrink-0 truncate text-[12.5px] text-muted-foreground sm:block">{side}</span>
      ) : (
        <span className="hidden w-44 shrink-0 items-center gap-2 text-[12.5px] sm:flex">
          <span className={cn("size-1.5 shrink-0 rounded-full", onFloor ? STATUS_DOT[presence!] : "bg-faint")} />
          <span title={note ? noteLine(note) : undefined} className={cn("truncate", onFloor ? "text-foreground" : "text-muted-foreground")}>
            {note ? <NoteText note={note} /> : onFloor ? tStatus(`${presence as "available"}.label`) : t("notOnFloor")}
          </span>
        </span>
      )}
      {role !== undefined && <span className="hidden w-20 shrink-0 truncate text-[12.5px] text-muted-foreground md:block">{role}</span>}
      {joinedAt !== undefined && (
        <span className="hidden w-24 shrink-0 text-[12.5px] tabular-nums text-faint lg:block">
          {format.dateTime(new Date(joinedAt), { month: "short", year: "numeric" })}
        </span>
      )}

      <div className="flex w-[8.5rem] shrink-0 items-center justify-end gap-0.5">
        {isMe ? (
          onProfile && <IconButton label={t("yourProfile")} size="sm" icon={<UserRound />} onClick={onProfile} />
        ) : (
          <>
            {action}
            {onMessage && !action && <IconButton label={t("message")} size="sm" icon={<MessageSquare />} onClick={onMessage} />}
            {onFloor && onWalk && !action && <IconButton label={t("walkTo")} size="sm" icon={<Footprints />} onClick={onWalk} />}
          </>
        )}
        {menu}
      </div>
    </li>
  );
}
