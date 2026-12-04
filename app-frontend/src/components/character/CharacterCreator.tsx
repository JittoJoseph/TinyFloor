"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronLeft, ChevronRight, Dice, Undo, X } from "web-shared/components/ui/icons";
import { Button } from "@/components/motion/button/base";
import { PixelAvatar, type AvatarDirection } from "web-shared/components/PixelAvatar";
import { useAuth } from "@/contexts/AuthContext";
import { changeLookOnFloor } from "@/lib/floor";
import { saveIdentity } from "@/lib/identity";
import { track } from "web-shared/lib/analytics";
import { did } from "@/lib/settle";
import { EASE_OUT, SPRING_LAYOUT } from "@/lib/ease";
import { useErrorMessage } from "@/lib/useErrorMessage";
import { cn } from "web-shared/lib/utils";
import { CREATOR_HEIGHT } from "./creatorOpen";
import {
  CHARACTER_CATALOG,
  PRESETS,
  characterOrDefault,
  isPreset,
  lookFrom,
  lookString,
  randomLook,
  type CharacterPart,
} from "shared-protocol/character";

/** What the creator shows, a tab each: whole characters, then the parts. */
const CATEGORIES = ["characters", "skin", "hair", "outfit", "extras"] as const;
type Category = (typeof CATEGORIES)[number];
const EXTRAS = ["face", "glasses", "hat", "gloves", "bag"] as const;
type Extra = (typeof EXTRAS)[number];
type StyledPart = "hair" | "outfit" | Extra;
/**
 * How a part's choices show you: head and shoulders for what's worn on the
 * head (as your face in the dock), so the hat and face are what you see and
 * not the same body over again; side on for a bag, which is on your back;
 * the whole of you for what covers the rest.
 */
type View = "head" | "side" | "whole";
const VIEW: Record<StyledPart, View> = { hair: "head", face: "head", glasses: "head", hat: "head", bag: "side", outfit: "whole", gloves: "whole" };
/** The row of the 64-row frame a head-and-shoulders tile centres on (the dock's own): a tall hat above, the shoulders below. */
const HEAD_CENTER = 30;
/**
 * Parts whose colours mean the same in every style: a hair colour is a hair
 * colour, so every hairstyle is shown in yours. An outfit's or a hat's colours
 * are its own, so each is shown in its first, and only yours in yours.
 */
const SHARED_COLOURS = new Set<StyledPart>(["hair"]);
/** Turning round, as the arrows do: facing us, then to their right, away, to their left. */
const TURN: AvatarDirection[] = ["down", "left", "up", "right"];
/** Whole pixels only: the art at twice its size on a choice; on the stage four times, five beside the choices. */
const TILE_WIDTH = 64;
const STAGE_WIDTH = "var(--stage-width)";
/** How many changes Undo goes back through. */
const HISTORY = 30;

/** Each style of a part, with its colours: "12-5" is style 12 in its fifth colour. */
function stylesOf(part: CharacterPart): Map<string, Array<{ id: string; swatch: string }>> {
  const styles = new Map<string, Array<{ id: string; swatch: string }>>();
  for (const [id, swatch] of Object.entries(CHARACTER_CATALOG.parts[part].options)) {
    const style = id.split("-")[0];
    if (!styles.has(style)) styles.set(style, []);
    styles.get(style)!.push({ id, swatch });
  }
  return styles;
}

/**
 * Changing how you look, as a dressing room: you on a stage of your own, a
 * corner of a room at four times the art's size, turning and walking, trying
 * on whatever the pointer is over; beside it (under it, on a phone) the
 * choices, a tab each: whole characters (the presets, and the character
 * generator's own to start from), skin and eyes, hair, outfit, and the
 * extras, one at a time. Each choice is drawn on you as you are. A preset
 * becomes the look nearest it the moment a part changes, so nothing jumps.
 * Undo walks back through what you changed here. Save keeps it on your
 * account, the same in every office, and changes you over where you stand.
 *
 * The choices are drawn once the dialog has opened, so it opens smoothly
 * however many there are.
 */
export function Creator({ onClose }: { onClose: () => void }) {
  const t = useTranslations("look");
  const tc = useTranslations("common");
  const { user, updateProfile } = useAuth();
  const explain = useErrorMessage();
  const reduce = useReducedMotion() ?? false;
  const [character, setCharacterNow] = useState(() => characterOrDefault(user?.character));
  const [history, setHistory] = useState<string[]>([]);
  const [trying, setTrying] = useState<string | null>(null);
  const [category, setCategory] = useState<Category>("characters");
  const [extra, setExtra] = useState<Extra>("hat");
  const [facing, setFacing] = useState(0);
  const [walking, setWalking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const look = lookFrom(character);
  const onStage = trying ?? character;
  // Told once, as it closes (look_closed): whether it was kept, and how much was tried. Never the look.
  const visit = useRef({ saved: false, changes: 0, undos: 0, tabs: new Set<string>(["characters"]) });
  useEffect(() => {
    const now = visit.current;
    return () => track("look_closed", { saved: now.saved, changes: now.changes, undos: now.undos, tabs: now.tabs.size, tabs_seen: [...now.tabs].join(",") });
  }, []);

  useEffect(() => {
    const later = window.setTimeout(() => setReady(true), reduce ? 0 : 200);
    return () => window.clearTimeout(later);
  }, [reduce]);

  /** A change, kept so Undo can take it back. */
  const setCharacter = (next: string) => {
    if (next === character) return;
    visit.current.changes += 1;
    setHistory((past) => [...past, character].slice(-HISTORY));
    setCharacterNow(next);
  };
  const undo = () => {
    const previous = history[history.length - 1];
    if (previous === undefined) return;
    visit.current.undos += 1;
    setHistory((past) => past.slice(0, -1));
    setCharacterNow(previous);
  };
  const change = (part: CharacterPart, id: string | undefined) => setCharacter(lookString({ ...look, [part]: id }));
  const turn = (by: number) => setFacing((now) => (now + by + TURN.length) % TURN.length);
  /** Pointing at a choice tries it on; leaving puts back what you have. */
  const tryOn = (candidate: string): Hover => ({
    onPointerEnter: () => setTrying(candidate),
    onPointerLeave: () => setTrying(null),
  });

  const save = async () => {
    if (character === user?.character) return onClose();
    setBusy(true);
    setError("");
    try {
      await updateProfile({ character });
      if (user) saveIdentity({ name: user.displayName, character });
      changeLookOnFloor(character);
      track("look_saved", { preset: isPreset(character) });
      visit.current.saved = true;
      did("look");
      onClose();
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={cn("flex flex-col sm:flex-row", CREATOR_HEIGHT)}>
      {/* The stage: you in a corner of a room, turning and walking. */}
      <div className="relative shrink-0 overflow-hidden [--stage-width:96px] max-sm:h-[38%] sm:w-[40%] sm:[--stage-width:128px]">
        <Room />
        <span
          aria-hidden
          className="absolute bottom-[26%] left-1/2 h-3 w-16 -translate-x-1/2 translate-y-1/2 rounded-[100%] bg-black/20 blur-[3px] sm:w-20"
        />
        <PixelAvatar
          character={onStage}
          direction={TURN[facing]}
          running={walking}
          width={STAGE_WIDTH}
          style={{ left: "50%", top: "74%" }}
        />
        <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-0.5 rounded-full border border-border bg-card/90 p-1 shadow-float backdrop-blur-md">
          <PillButton label={t("turnLeft")} onClick={() => turn(1)}>
            <ChevronLeft className="size-4 rtl:rotate-180" />
          </PillButton>
          <button
            type="button"
            aria-pressed={walking}
            onClick={() => setWalking((now) => !now)}
            className={cn(
              "h-8 rounded-full px-3.5 text-[12.5px] font-medium transition-[background-color,color] duration-150",
              walking ? "bg-foreground text-background" : "text-foreground hover:bg-foreground/[0.07]",
            )}
          >
            {t("walk")}
          </button>
          <PillButton label={t("turnRight")} onClick={() => turn(-1)}>
            <ChevronRight className="size-4 rtl:rotate-180" />
          </PillButton>
        </div>
      </div>

      {/* The choices, with what to do about them underneath. */}
      <div className="flex min-h-0 flex-1 flex-col border-border bg-card sm:border-s">
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border ps-3 pe-2.5 sm:ps-4">
          <nav role="tablist" aria-label={t("title")} className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto [scrollbar-width:none]">
            {CATEGORIES.map((key) => (
              <Tab
                key={key}
                active={category === key}
                onClick={() => {
                  visit.current.tabs.add(key);
                  setCategory(key);
                }}
                reduce={reduce}
              >
                {t(`tabs.${key}`)}
              </Tab>
            ))}
          </nav>
          <button
            type="button"
            aria-label={tc("close")}
            onClick={onClose}
            className="flex size-8 shrink-0 items-center justify-center rounded-[9px] text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-[18px]"
          >
            <X />
          </button>
        </div>

        <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {ready && (
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={category === "extras" ? `extras-${extra}` : category}
                initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, transition: { duration: 0.08 } }}
                transition={{ duration: 0.2, ease: EASE_OUT }}
                className="flex flex-col gap-6 p-4 sm:p-5"
              >
                {category === "characters" && (
                  <>
                    <Section title={t("presets")}>
                      <Grid>
                        {PRESETS.map((preset) => (
                          <Tile key={preset} label={preset} caption={preset} selected={character === preset} onClick={() => setCharacter(preset)} {...tryOn(preset)}>
                            <Sprite character={preset} />
                          </Tile>
                        ))}
                      </Grid>
                    </Section>
                    <Section title={t("starts")}>
                      <Grid>
                        {CHARACTER_CATALOG.starts.map((start, n) => (
                          <Tile key={start} label={`${t("starts")} ${n + 1}`} selected={character === start} onClick={() => setCharacter(start)} {...tryOn(start)}>
                            <Sprite character={start} />
                          </Tile>
                        ))}
                      </Grid>
                    </Section>
                  </>
                )}
                {category === "skin" && (
                  <>
                    <Section title={t("skin")}>
                      <Swatches part="body" current={look.body} onPick={(id) => change("body", id)} tryOn={(id) => tryOn(lookString({ ...look, body: id }))} />
                    </Section>
                    <Section title={t("eyes")}>
                      <Swatches part="eyes" current={look.eyes} onPick={(id) => change("eyes", id)} tryOn={(id) => tryOn(lookString({ ...look, eyes: id }))} />
                    </Section>
                  </>
                )}
                {(category === "hair" || category === "outfit") && (
                  <Styles part={category} look={look} onPick={(id) => change(category, id)} tryOn={tryOn} />
                )}
                {category === "extras" && (
                  <>
                    {/* One extra at a time, picked here. */}
                    <div className="flex flex-wrap gap-1.5">
                      {EXTRAS.map((part) => (
                        <Chip key={part} active={extra === part} onClick={() => setExtra(part)} worn={!!look[part]}>
                          {t(`parts.${part}`)}
                        </Chip>
                      ))}
                    </div>
                    <Styles part={extra} look={look} onPick={(id) => change(extra, id)} tryOn={tryOn} />
                  </>
                )}
              </motion.div>
            </AnimatePresence>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1 border-t border-border px-3 py-3 sm:px-4">
          <FooterButton onClick={undo} disabled={!history.length}>
            <Undo />
            {t("undo")}
          </FooterButton>
          <FooterButton
            onClick={() => {
              setCharacter(lookString(randomLook()));
              track("look_randomized");
            }}
          >
            <Dice />
            {t("randomize")}
          </FooterButton>
          {error && <p className="min-w-0 flex-1 truncate px-2 text-end text-[12.5px] text-destructive">{error}</p>}
          <Button type="button" size="sm" disabled={busy} onClick={save} className="ms-auto h-9 shrink-0 px-5 text-[13px]">
            {t("save")}
          </Button>
        </div>
      </div>
    </div>
  );
}

type Hover = { onPointerEnter: () => void; onPointerLeave: () => void };

/**
 * A corner of a room for you to stand in: wall above, a skirting board, and
 * a planked floor going back, all in the theme's own colours (light or dark),
 * a little light where you stand.
 */
function Room() {
  return (
    <span aria-hidden className="absolute inset-0 bg-[color-mix(in_oklab,var(--ui-muted)_75%,var(--ui-card))]">
      {/* The floor, from the skirting down: planks, seams staggered row by row. */}
      <span
        className="absolute inset-x-0 bottom-0 top-[58%] bg-[color-mix(in_oklab,var(--ui-muted)_80%,var(--ui-foreground)_9%)]"
        style={{
          backgroundImage: [
            "repeating-linear-gradient(180deg, transparent 0 17px, color-mix(in oklab, var(--ui-foreground) 12%, transparent) 17px 18px)",
            "repeating-linear-gradient(90deg, transparent 0 71px, color-mix(in oklab, var(--ui-foreground) 8%, transparent) 71px 72px)",
          ].join(","),
        }}
      />
      {/* The skirting board where wall meets floor. */}
      <span className="absolute inset-x-0 top-[58%] h-2.5 -translate-y-full border-b border-[color-mix(in_oklab,var(--ui-foreground)_14%,transparent)] bg-[color-mix(in_oklab,var(--ui-muted)_70%,var(--ui-foreground)_10%)]" />
      {/* A round rug where you stand. */}
      <span className="absolute bottom-[26%] left-1/2 h-10 w-44 -translate-x-1/2 translate-y-1/2 rounded-[100%] bg-[color-mix(in_oklab,var(--ui-card)_55%,var(--ui-muted))] shadow-[inset_0_0_0_6px_color-mix(in_oklab,var(--ui-foreground)_7%,transparent),0_1px_0_color-mix(in_oklab,var(--ui-foreground)_10%,transparent)]" />
    </span>
  );
}

function FooterButton({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex h-9 shrink-0 items-center gap-1.5 rounded-[10px] px-2.5 text-[13px] font-medium text-foreground outline-none transition-[background-color,opacity] duration-150 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-35 [&_svg]:size-4 [&_svg]:text-muted-foreground"
    >
      {children}
    </button>
  );
}

function PillButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex size-8 items-center justify-center rounded-full text-foreground transition-[background-color,transform] duration-150 hover:bg-foreground/[0.07] active:scale-90"
    >
      {children}
    </button>
  );
}

/** A tab: its name, the one you're on underlined. */
function Tab({ active, onClick, reduce, children }: { active: boolean; onClick: () => void; reduce: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "relative h-14 shrink-0 px-2 text-[13.5px] font-medium sm:px-2.5 outline-none transition-colors focus-visible:text-foreground",
        active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
      {active && (
        <motion.span
          layoutId="creator-tab"
          transition={reduce ? { duration: 0 } : SPRING_LAYOUT}
          className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-foreground sm:inset-x-2.5"
        />
      )}
    </button>
  );
}

/** One of the extras to pick from, with a dot when you're wearing one. */
function Chip({ active, worn, onClick, children }: { active: boolean; worn: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium transition-[background-color,color,box-shadow] duration-150",
        active ? "bg-foreground text-background" : "bg-foreground/[0.06] text-foreground hover:bg-foreground/[0.1]",
      )}
    >
      {children}
      {worn && <span aria-hidden className={cn("size-1.5 rounded-full", active ? "bg-background" : "bg-foreground/50")} />}
    </button>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <p className="mb-2.5 text-[12.5px] font-semibold text-foreground">{title}</p>
      {children}
    </section>
  );
}

function Grid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-2">{children}</div>;
}

/** A character on a choice, twice the art's size, still: standing (facing us, or side on), or head and shoulders. */
function Sprite({ character, view = "whole" }: { character: string; view?: View }) {
  if (view === "head")
    return <PixelAvatar character={character} still width={TILE_WIDTH} style={{ left: "50%", top: `calc(50% + ${(64 - HEAD_CENTER) * 2}px)` }} />;
  return <PixelAvatar character={character} still direction={view === "side" ? "left" : "down"} width={TILE_WIDTH} style={{ left: "50%", top: "calc(100% - 6px)" }} />;
}

/**
 * A choice: a whole character standing on its tile (tall), or a head and
 * shoulders (square); its name under it if it has one, or on it (None), so
 * the rows stay even.
 */
function Tile({
  label,
  caption,
  selected,
  onClick,
  head = false,
  tag,
  children,
  ...hover
}: {
  label: string;
  caption?: string;
  selected: boolean;
  onClick: () => void;
  head?: boolean;
  tag?: string;
  children: ReactNode;
} & Partial<Hover>) {
  return (
    <button type="button" aria-label={label} aria-pressed={selected} title={label} onClick={onClick} {...hover} className="group flex flex-col items-stretch gap-1.5 outline-none">
      <span
        className={cn(
          "relative block overflow-hidden rounded-[14px] transition-[background-color,box-shadow,transform] duration-150 group-active:scale-[0.97] group-focus-visible:ring-2 group-focus-visible:ring-ring",
          head ? "aspect-[10/11]" : "h-[7.5rem]",
          selected
            ? "bg-card shadow-[inset_0_0_0_1.5px_var(--ui-foreground),0_1px_2px_rgb(0_0_0/0.08)]"
            : "bg-foreground/[0.04] group-hover:bg-foreground/[0.08]",
        )}
      >
        {!head && <span className="absolute bottom-1.5 left-1/2 h-2 w-9 -translate-x-1/2 translate-y-1/2 rounded-[100%] bg-black/15 blur-[2px]" />}
        {children}
        {tag && (
          <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 rounded-[6px] bg-card/95 px-1.5 py-0.5 text-[11px] font-medium text-foreground shadow-[0_0_0_1px_var(--ui-border)]">
            {tag}
          </span>
        )}
      </span>
      {caption && (
        <span className={cn("truncate text-center text-[11.5px] transition-colors", selected ? "font-medium text-foreground" : "text-muted-foreground group-hover:text-foreground")}>
          {caption}
        </span>
      )}
    </button>
  );
}

/** A part's colours, one swatch each. */
function Swatches({ part, current, onPick, tryOn }: { part: CharacterPart; current?: string; onPick: (id: string) => void; tryOn: (id: string) => Hover }) {
  return (
    <div className="flex flex-wrap gap-2.5">
      {Object.entries(CHARACTER_CATALOG.parts[part].options).map(([id, swatch]) => (
        <Swatch key={id} colour={swatch} selected={current === id} onClick={() => onPick(id)} {...tryOn(id)} />
      ))}
    </div>
  );
}

function Swatch({ colour, selected, onClick, ...hover }: { colour: string; selected: boolean; onClick: () => void } & Partial<Hover>) {
  return (
    <button
      type="button"
      aria-label={colour}
      aria-pressed={selected}
      onClick={onClick}
      {...hover}
      className={cn(
        "size-8 rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/0.15)] transition-transform duration-150 hover:scale-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected && "ring-2 ring-foreground ring-offset-2 ring-offset-card",
      )}
      style={{ backgroundColor: colour }}
    />
  );
}

/**
 * A part's styles, each drawn on you as you are (head and shoulders, side on
 * or whole, as suits the part). In your colour where colours carry across
 * styles (hair), otherwise in its own first, so the choices stay put whatever
 * you're wearing. The chosen style's colours sit above. Parts you can go
 * without start with None, named on its tile.
 */
function Styles({ part, look, onPick, tryOn }: { part: StyledPart; look: ReturnType<typeof lookFrom>; onPick: (id: string | undefined) => void; tryOn: (candidate: string) => Hover }) {
  const t = useTranslations("look");
  const styles = stylesOf(part);
  const current = look[part];
  const [style, colour] = current?.split("-") ?? [];
  const colours = style ? styles.get(style) : undefined;
  const wearing = (id: string | undefined) => lookString({ ...look, [part]: id });
  // What a choice is shown on: you, less what would hide it or make every tile look alike (a hairstyle
  // without your hat; an outfit, gloves or a bag without your extras). Trying one on keeps them all.
  const pictured = (id: string | undefined) => {
    if (part === "hair") return lookString({ ...look, hair: id, hat: undefined });
    if (view === "head") return wearing(id);
    const bare = Object.fromEntries(EXTRAS.map((extra) => [extra, undefined]));
    return lookString({ ...look, ...bare, [part]: id });
  };
  const view = VIEW[part];

  return (
    <>
      {colours && colours.length > 1 && (
        <Section title={t("colour")}>
          <div className="flex flex-wrap gap-2.5">
            {colours.map((option) => (
              <Swatch key={option.id} colour={option.swatch} selected={option.id === current} onClick={() => onPick(option.id)} {...tryOn(wearing(option.id))} />
            ))}
          </div>
        </Section>
      )}
      <Section title={t("style")}>
        <Grid>
          {!CHARACTER_CATALOG.parts[part].required && (
            <Tile label={t("none")} tag={t("none")} head={view === "head"} selected={!current} onClick={() => onPick(undefined)} {...tryOn(wearing(undefined))}>
              <Sprite character={pictured(undefined)} view={view} />
            </Tile>
          )}
          {[...styles].map(([name, options]) => {
            const id =
              name === style
                ? current!
                : SHARED_COLOURS.has(part)
                  ? (options.find((option) => option.id === `${name}-${colour}`)?.id ?? options[0].id)
                  : options[0].id;
            return (
              <Tile key={name} label={t(`parts.${part}`)} head={view === "head"} selected={style === name} onClick={() => onPick(id)} {...tryOn(wearing(id))}>
                <Sprite character={pictured(id)} view={view} />
              </Tile>
            );
          })}
        </Grid>
      </Section>
    </>
  );
}
