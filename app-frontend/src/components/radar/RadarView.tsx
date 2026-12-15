"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { AudioLines, X } from "web-shared/components/ui/icons";
import { statusColor } from "web-shared/lib/status";
import { cn } from "web-shared/lib/utils";
import type { StatusNote } from "shared-protocol/messages";
import { CharacterAvatar as Avatar } from "@/components/character/Avatar";
import { NoteGlyph } from "@/lib/noteIcons";
import { RING_TIMEOUT_MS, type CallOutcome } from "@/lib/CallManager";
import { RadarMap, type RadarPerson, type RadarSource } from "./RadarMap";

export interface RadarPeople extends RadarPerson {
  character?: string;
  note?: StatusNote | null;
}

/** What the window is about, besides the floor: someone asking to talk, you asking and how that went, a wave, someone walking in. */
export interface RadarMoment {
  incoming?: { id: string; name: string } | null;
  outgoing?: { id: string; name: string } | null;
  outcome?: CallOutcome | null;
  nudge?: { id: string; name: string; kind: "wave" | "poke" | "arrived" } | null;
}

export interface RadarActions {
  wave: (id: string) => void;
  poke: (id: string) => void;
  talk: (id: string, name: string) => void;
  /** Puts away how an ask went. */
  dismiss: () => void;
  accept: () => void;
  decline: () => void;
  cancel: () => void;
}

const SQUIRCLE = "[corner-shape:squircle]";
/** The tray's card: the dock's material, over the map. */
const CARD = cn(SQUIRCLE, "pointer-events-auto border border-border bg-card text-foreground shadow-float");
const PILL =
  "inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[14px] px-3.5 text-[13px] font-semibold outline-none transition-[background-color,transform] duration-150 focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-[0.97] " +
  SQUIRCLE;
const GO = cn(PILL, "bg-ok text-white hover:bg-ok/90 focus-visible:ring-ok/50 dark:text-[rgb(4_32_16)]");
const QUIET = cn(PILL, "bg-foreground/[0.06] text-foreground hover:bg-foreground/[0.1]");
const EMOJI = "font-[Apple_Color_Emoji,Segoe_UI_Emoji,Noto_Color_Emoji,sans-serif] text-[15px] leading-none";
const CLOSE =
  "ms-0.5 inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-[14px] text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 " +
  SQUIRCLE;

/**
 * The office in a small window that stays on top: the map around you, and
 * along its foot whatever wants you, one thing at a time. Someone asking to
 * talk comes first, with the answer; then you asking, and how that went; then a wave, or
 * someone walking in; then whoever's just come over to you, or whoever you
 * picked out on the map. Nothing else. Once you've waved or asked to talk,
 * the foot clears, so the wave is seen on the map.
 */
export function RadarView({
  source,
  selfId,
  people,
  moment,
  actions,
}: {
  source: RadarSource;
  selfId: string | null;
  people: readonly RadarPeople[];
  moment: RadarMoment;
  actions: RadarActions;
}) {
  const t = useTranslations("call");
  const tRadar = useTranslations("radar");
  const byId = useMemo(() => new Map(people.map((one) => [one.id, one])), [people]);
  const [picked, setPicked] = useState<string | null>(null);
  const [near, setNear] = useState<string | null>(null);
  // Whoever you've just waved at or asked: their strip stays away till someone comes over afresh.
  const [hushed, setHushed] = useState<string | null>(null);
  const onNear = useCallback((id: string | null) => {
    setNear(id);
    setHushed(null);
  }, []);
  // Doing something from a strip puts it away.
  const acted = useMemo<RadarActions>(
    () => ({
      ...actions,
      wave: (id) => {
        actions.wave(id);
        setHushed(id);
        setPicked(null);
      },
      poke: (id) => {
        actions.poke(id);
        setHushed(id);
        setPicked(null);
      },
      talk: (id, name) => {
        actions.talk(id, name);
        setHushed(id);
        setPicked(null);
      },
    }),
    [actions],
  );
  // How tall the tray is, for the map to keep clear of.
  const trayRef = useRef<HTMLDivElement>(null);
  const [cover, setCover] = useState(0);
  useEffect(() => {
    const tray = trayRef.current;
    if (!tray) return;
    const view = tray.ownerDocument.defaultView!;
    const watch = new view.ResizeObserver(() => setCover(tray.offsetHeight ? tray.offsetHeight + 8 : 0));
    watch.observe(tray);
    return () => watch.disconnect();
  }, []);
  const { incoming, outgoing, outcome, nudge } = moment;
  // Picked someone who's since left: nobody.
  const chosen = picked && byId.has(picked) ? picked : null;
  const with_ = chosen ?? (near && near !== hushed && byId.has(near) ? near : null);
  const person = with_ ? byId.get(with_)! : null;

  let tray: ReactNode = null;
  let key = "none";
  if (incoming) {
    key = `in-${incoming.id}`;
    tray = <Ask id={incoming.id} name={incoming.name} character={byId.get(incoming.id)?.character} actions={actions} />;
  } else if (outgoing) {
    key = `out-${outgoing.id}`;
    tray = (
      <Strip id={outgoing.id} character={byId.get(outgoing.id)?.character} name={outgoing.name} what={t("calling")} alive waits={RING_TIMEOUT_MS}>
        <button type="button" onClick={actions.cancel} className={QUIET}>
          {t("cancel")}
        </button>
      </Strip>
    );
  } else if (outcome) {
    // How your ask went (turned down, busy, no answer), or an ask to you that you missed: then you can ask back.
    const missed = outcome.kind === "missed";
    key = `outcome-${outcome.kind}-${outcome.id}`;
    tray = (
      <Strip id={outcome.id} character={byId.get(outcome.id)?.character} name={outcome.name} what={t(`outcome.${outcome.kind}`)}>
        {missed ? (
          <Deeds id={outcome.id} name={outcome.name} status={byId.get(outcome.id)?.status} actions={acted} />
        ) : (
          <>
            <Hand id={outcome.id} actions={acted} />
            <button type="button" onClick={actions.dismiss} title={t("dismiss")} aria-label={t("dismiss")} className={CLOSE}>
              <X className="size-4" />
            </button>
          </>
        )}
      </Strip>
    );
  } else if (nudge) {
    key = `nudge-${nudge.kind}-${nudge.id}`;
    tray = (
      <Strip
        id={nudge.id}
        character={byId.get(nudge.id)?.character}
        name={nudge.name}
        what={tRadar(nudge.kind === "wave" ? "waved" : nudge.kind === "poke" ? "poked" : "arrived")}
      >
        <Deeds id={nudge.id} name={nudge.name} status={byId.get(nudge.id)?.status} poke={nudge.kind === "poke"} actions={acted} />
      </Strip>
    );
  } else if (person) {
    key = `with-${person.id}`;
    tray = (
      <Strip id={person.id} character={person.character} name={person.name} what={<How person={person} />}>
        <Deeds id={person.id} name={person.name} status={person.status} actions={acted} />
      </Strip>
    );
  }

  return (
    <div className="on-floor relative h-full overflow-hidden bg-rail text-foreground">
      <RadarMap
        source={source}
        selfId={selfId}
        people={byId}
        marked={incoming?.id ?? outgoing?.id ?? outcome?.id ?? nudge?.id ?? null}
        selected={chosen}
        cover={cover}
        onSelect={setPicked}
        onNear={onNear}
      />
      {/* The map, for keyboards and screen readers: everyone on it, picked as a press on their dot picks them. */}
      <ul aria-label={tRadar("people")} className="sr-only">
        {people
          .filter((one) => one.id !== selfId)
          .map((one) => (
            <li key={one.id}>
              <button type="button" aria-pressed={chosen === one.id} onClick={() => setPicked(one.id)}>
                {one.name}
              </button>
            </li>
          ))}
      </ul>
      <div ref={trayRef} className="pointer-events-none absolute inset-x-2 bottom-2 flex justify-center">
        {tray && (
          <div key={key} className="radar-rise w-full">
            {tray}
          </div>
        )}
      </div>
      <style>{MOTION}</style>
    </div>
  );
}

/** How they are, when it's worth saying: their note, or that they're busy, away or on a call. */
function How({ person }: { person: RadarPeople }) {
  const tStatus = useTranslations("status");
  if (person.note)
    return (
      <>
        <NoteGlyph icon={person.note.icon} className="size-3 shrink-0" />
        <span className="truncate">{person.note.text}</span>
      </>
    );
  if (person.status === "available" || !["busy", "away", "in_call"].includes(person.status)) return null;
  return (
    <>
      <span className="size-[7px] shrink-0 rounded-full" style={{ background: statusColor(person.status) }} />
      <span className="truncate">{tStatus(`${person.status as "available"}.label`)}</span>
    </>
  );
}

/**
 * A wave (a poke, back to a poke), and talking: what you can do with someone
 * from here. Someone on a call can be waved at, not asked.
 */
function Deeds({ id, name, status, poke = false, actions }: { id: string; name: string; status?: string; poke?: boolean; actions: RadarActions }) {
  const t = useTranslations("proximity");
  return (
    <>
      <Hand id={id} poke={poke} actions={actions} />
      {status !== "in_call" && (
        <button type="button" onClick={() => actions.talk(id, name)} className={cn(GO, "ms-1")}>
          <AudioLines className="size-3.5" strokeWidth={2.25} />
          {t("talk")}
        </button>
      )}
    </>
  );
}

/** The hand they'll see, with its word: a wave, or a poke. */
function Hand({ id, poke = false, actions }: { id: string; poke?: boolean; actions: RadarActions }) {
  const t = useTranslations("proximity");
  return (
    <button type="button" onClick={() => (poke ? actions.poke(id) : actions.wave(id))} className={cn(QUIET, "px-3")}>
      <span aria-hidden className={EMOJI}>
        {poke ? "👉" : "👋"}
      </span>
      {t(poke ? "poke" : "wave")}
    </button>
  );
}

/** One person along the foot: their picture, who, what, and what you can do. */
function Strip({
  id,
  character,
  name,
  what,
  alive = false,
  waits,
  children,
}: {
  id: string;
  character?: string;
  name: string;
  what?: ReactNode;
  alive?: boolean;
  waits?: number;
  children?: ReactNode;
}) {
  return (
    <div role="status" className={cn(CARD, "relative flex w-full items-center gap-2.5 overflow-hidden rounded-[20px] p-1.5 ps-2")}>
      <Avatar id={id} character={character} size={32} alive={alive} />
      <p className="flex min-w-0 flex-1 flex-col leading-tight">
        <span className="truncate text-[13.5px] font-semibold">{name}</span>
        {what && <span className="mt-0.5 flex min-w-0 items-center gap-1.5 truncate text-[11.5px] text-muted-foreground">{what}</span>}
      </p>
      <div className="flex shrink-0 items-center">{children}</div>
      {waits && <Countdown waits={waits} />}
    </div>
  );
}

/** Someone asking to talk: who, and the answer, yes in the colour of talking. */
function Ask({ id, name, character, actions }: { id: string; name: string; character?: string; actions: RadarActions }) {
  const t = useTranslations("call");
  return (
    <div role="alertdialog" aria-label={name} className={cn(CARD, "relative w-full overflow-hidden rounded-[24px] p-2")}>
      <div className="flex items-center gap-2.5 px-0.5 pb-2.5 pt-0.5">
        <Avatar id={id} character={character} size={36} alive />
        <p className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-[14px] font-semibold">{name}</span>
          <span className="mt-0.5 block truncate text-[12px] text-muted-foreground">{t("incoming")}</span>
        </p>
      </div>
      <div className="flex gap-1.5">
        <button type="button" onClick={actions.decline} className={cn(QUIET, "flex-1")}>
          {t("decline")}
        </button>
        <button type="button" autoFocus onClick={actions.accept} className={cn(GO, "flex-1")}>
          <AudioLines className="size-3.5" strokeWidth={2.25} />
          {t("accept")}
        </button>
      </div>
      <Countdown waits={RING_TIMEOUT_MS} />
    </div>
  );
}

/** A hairline along the foot, running down the time an ask waits. */
function Countdown({ waits }: { waits: number }) {
  return (
    <span
      aria-hidden
      className="radar-wait absolute inset-x-7 bottom-0 h-[2px] origin-left rounded-full bg-ok/45 rtl:origin-right"
      style={{ animationDuration: `${waits}ms` }}
    />
  );
}

/**
 * The tray's motion, in CSS rather than motion's: that runs on the page's
 * frames, which stop while its tab is hidden, and the window is for then.
 * These run on the window's own.
 */
const MOTION = `
@keyframes radar-rise { from { opacity: 0; transform: translateY(6px); } }
@keyframes radar-wait { from { transform: scaleX(1); } to { transform: scaleX(0); } }
.radar-rise { animation: radar-rise 0.16s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
.radar-wait { animation: radar-wait linear both; }
@media (prefers-reduced-motion: reduce) {
  .radar-rise { animation: radar-rise 0.12s linear both; }
  @keyframes radar-rise { from { opacity: 0; } }
}
`;
