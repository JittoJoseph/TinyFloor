import * as Phaser from "phaser";
import type { NoteIcon } from "shared-protocol/messages";
import type { AgentState } from "shared-protocol/agent";
import { noteIconSvg } from "./noteIcons";
import { agentMarkSvg } from "./agentClients";
import { cometSvg } from "./comet";
import { prefs } from "./prefs";
import { measure, plateLayer } from "./plates";

/** Past this many characters a name tag shortens to a first name and an initial. */
const LONGEST_TAG = 16;

/** The tag's type, in the floor's units (globals.css .plate). */
const FONT = "500 10.5px Geist, ui-sans-serif, system-ui, sans-serif";


/** "Maximilian Schwarzenegger-Hoffmann" as "Maximilian S.": a tag's job is telling people apart. */
export function tagName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length <= LONGEST_TAG) return trimmed;
  const [first, ...rest] = trimmed.split(/\s+/);
  const short = rest.length ? `${first} ${rest[rest.length - 1][0]}.` : first;
  return short.length <= LONGEST_TAG ? short : `${first.slice(0, LONGEST_TAG - 1)}…`;
}

/**
 * The tag over each person's head: a dim rounded rectangle with a status dot
 * and a short tail at whoever it names (the meeting table has its own sign,
 * TableSign). It hangs from the
 * middle of its bottom edge, so it grows upward, away from the head, when it's
 * scaled. A person's tag steps out of the way where the floor is crowded,
 * shortens a long name while keeping the whole one for anyone asking, and can
 * carry their note's icon (in a chip where the dot was) and a mark for music.
 *
 * It's HTML laid over the canvas (plates.ts), in the app's own type, sharp at
 * any screen density; the canvas draws at one pixel per CSS pixel, so text
 * drawn there is scaled up and soft on most screens. The Phaser container
 * stays as the label's place in the room: what moves, hides or fades it moves,
 * hides or fades the HTML in the same frame.
 */
export class SceneLabel {
  readonly container: Phaser.GameObjects.Container;
  private readonly root: HTMLDivElement;
  private readonly name: HTMLSpanElement;
  private readonly dotEl: HTMLSpanElement;
  /** A person's name, shortened when long (tagName). */
  private readonly person: boolean;
  private iconEl?: HTMLSpanElement;
  private musicEl?: HTMLSpanElement;
  private agentEl?: HTMLSpanElement;
  /** The thinking mark after an agent's name, while it's at work. */
  private workEl?: HTMLSpanElement;
  private icon: NoteIcon | null = null;
  private full = "";
  private crowded = false;
  private fade?: Phaser.Tweens.Tween;

  constructor(scene: Phaser.Scene, x: number, y: number, text: string, { person = false }: { person?: boolean } = {}) {
    this.person = person;
    this.container = scene.add.container(x, y);
    this.root = document.createElement("div");
    this.root.className = "plate plate-tag";
    this.dotEl = document.createElement("span");
    this.dotEl.className = "plate-dot";
    this.name = document.createElement("span");
    this.name.className = "plate-name";
    this.root.append(this.dotEl, this.name);
    const remove = plateLayer(scene).add(this.container, this.root, "bottom");
    this.container.once(Phaser.GameObjects.Events.DESTROY, remove);
    this.setText(text);
  }

  get text(): string {
    return this.full;
  }

  /** How wide it is, in the floor's units before scaling. */
  get width(): number {
    // Padding and the dot, or the note's chip in its place (globals.css .plate-tag), then the music's bars.
    // An agent's mark leads in the dot's place, a little wider than it.
    const lead = this.agentEl ? 30 : this.icon ? 27 : 25;
    const music = this.musicEl && !this.musicEl.hidden ? 13 : 0;
    const work = this.workEl && !this.workEl.hidden ? 16 : 0;
    return measure(this.shown, FONT) + lead + music + work;
  }
  /** The name as shown: kept here, so asking for the width doesn't read the page. */
  private shown = "";

  /** The note's icon, in a chip in the status colour where the dot was, or none. */
  setIcon(icon: NoteIcon | null): this {
    // An agent's tag keeps its mark; what it's doing is on its card.
    if (this.agentEl) icon = null;
    if (icon === this.icon) return this;
    this.icon = icon;
    if (!this.iconEl) {
      this.iconEl = document.createElement("span");
      this.iconEl.className = "plate-icon";
      this.root.insertBefore(this.iconEl, this.name);
    }
    this.iconEl.innerHTML = icon ? noteIconSvg(icon) : "";
    this.iconEl.hidden = !icon;
    this.root.toggleAttribute("data-chip", !!icon);
    return this;
  }

  /** Three bars moving to the music while they play some, after the name and the note's icon. */
  setListening(on: boolean): this {
    if (!on && !this.musicEl) return this;
    if (!this.musicEl) {
      this.musicEl = document.createElement("span");
      this.musicEl.className = "plate-music";
      this.musicEl.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));
      this.root.appendChild(this.musicEl);
    }
    this.musicEl.hidden = !on;
    return this;
  }

  /**
   * An AI agent's tag: its tool's mark where a person's status dot is, so
   * nobody takes it for a person, and nothing else before the name.
   */
  setAgent(client: string): this {
    if (this.agentEl?.dataset.client === client) return this;
    if (!this.agentEl) {
      this.agentEl = document.createElement("span");
      this.agentEl.className = "plate-agent";
      this.root.insertBefore(this.agentEl, this.name);
      this.root.toggleAttribute("data-agent", true);
      this.setIcon(null);
    }
    this.agentEl.dataset.client = client;
    this.agentEl.innerHTML = agentMarkSvg(client);
    return this;
  }

  /**
   * What an agent is up to (shared-protocol AgentState), on its tag without
   * words: what it's on is on its card, its desk and its chat. Working: the
   * thinking mark after its name. Waiting for
   * someone: the tag turns light, the one state meant to catch the eye. Idle:
   * the tag dimmed.
   */
  setAgentState(state: AgentState | "ready"): this {
    if (this.root.dataset.agentState === state) return this;
    this.root.dataset.agentState = state;
    const working = state === "working";
    if (working && !this.workEl) {
      this.workEl = document.createElement("span");
      this.workEl.className = "plate-work";
      this.root.appendChild(this.workEl);
    }
    if (this.workEl) {
      this.workEl.hidden = !working;
      this.workEl.innerHTML = working ? cometSvg(11, prefs().reduceMotion) : "";
    }
    return this;
  }

  setText(text: string): this {
    this.full = text;
    const shown = this.person ? tagName(text) : text;
    if (shown !== this.shown) {
      this.shown = shown;
      this.name.textContent = shown;
    }
    this.root.hidden = !shown;
    return this;
  }

  /** Where it would cover a nearer tag it fades away, and back when there's room. */
  /** Marks it for settling in to point at (SettleIn): your own tag, when walking is the next thing to try. */
  mark(settle: string): this {
    this.root.dataset.settle = settle;
    return this;
  }

  setCrowded(crowded: boolean): this {
    if (crowded === this.crowded) return this;
    this.crowded = crowded;
    this.fade?.stop();
    this.fade = this.container.scene.tweens.add({ targets: this.container, alpha: crowded ? 0 : 1, duration: 140 });
    return this;
  }

  /** Hanging under whoever it names (sitting with their back to us): its tail points up at them. */
  setBelow(below: boolean): this {
    if (below !== this.root.hasAttribute("data-below")) this.root.toggleAttribute("data-below", below);
    return this;
  }

  setDot(color: number): this {
    const hex = `#${color.toString(16).padStart(6, "0")}`;
    this.dotEl.style.background = hex;
    // The status colour for the whole tag too: a note's chip is drawn in it.
    this.root.style.setProperty("--dot", hex);
    return this;
  }
}
