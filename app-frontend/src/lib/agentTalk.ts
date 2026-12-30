import type { ChatMessage } from "shared-protocol/chat";

/**
 * Talking with an agent in a channel. Naming it ("@Atlas …") starts it, and
 * from there what you say reaches it without its name, the way a person you've
 * just turned to keeps listening. It ends when you name someone else, after a
 * few quiet minutes, or when you say so. Only what *you* say: the others in
 * the channel don't reach it unless they name it.
 *
 * Nothing about it is stored or sent: it's read from the conversation itself,
 * so it's the same on every device. What you say then goes out mentioning the
 * agent (ChatMessage.mentions), which is all the agent's side looks at.
 */

/** This long after the last word between you, it's over. */
export const TALK_QUIET_MS = 10 * 60 * 1000;
/** Still working on what you asked, it's yours for longer. */
export const TALK_WORKING_MS = 60 * 60 * 1000;

export interface Talk {
  /** Who you're talking with; more than one when you named several at once. */
  agents: string[];
  /** When the last word between you was. */
  at: number;
  /** You spoke last. */
  owed: boolean;
}

export type Said = Pick<ChatMessage, "author" | "at" | "mentions"> & { seq?: number; reply?: { author?: string } };

/**
 * Who you were last talking with here, from what was said (oldest first).
 * `ended`: the last message there was when you ended it yourself.
 */
export function talkIn(said: Said[], me: string, isAgent: (id: string) => boolean, ended = 0): Talk | null {
  let talk = null as Talk | null;
  for (const one of said) {
    if (one.seq !== undefined && one.seq <= ended) continue;
    const answered = one.reply?.author;
    if (one.author === me) {
      const named = one.mentions ?? [];
      const agents = [...new Set([...named, ...(answered ? [answered] : [])])].filter(isAgent);
      if (agents.length) talk = { agents, at: one.at, owed: true };
      else if (named.length || (answered && answered !== me)) talk = null;
    } else if (isAgent(one.author)) {
      if (talk?.agents.includes(one.author) && one.at - talk.at < TALK_WORKING_MS) talk = { ...talk, at: one.at, owed: false };
      else if (answered === me || one.mentions?.includes(me)) talk = { agents: [one.author], at: one.at, owed: false };
    }
  }
  return talk;
}

/** Until when it goes on, with nothing more said. */
export const talkUntil = (talk: Talk, working: boolean) => talk.at + (talk.owed && working ? TALK_WORKING_MS : TALK_QUIET_MS);

/** Who a message of yours reaches besides those it names: the agents you're talking with, unless it's plainly for someone. */
export function reaches(talk: Talk | null, named: string[], answered: string | undefined, me: string): string[] {
  if (!talk || named.length || (answered && answered !== me && !talk.agents.includes(answered))) return [];
  return talk.agents;
}

const ENDED = "tf:talk-ended:";

/** The last message there was in a channel when you ended a talk there, for as long as the tab is open. */
export function talkEnded(channel: string): number {
  try {
    return Number(sessionStorage.getItem(ENDED + channel)) || 0;
  } catch {
    return 0;
  }
}

export function endTalk(channel: string, seq: number) {
  try {
    sessionStorage.setItem(ENDED + channel, String(seq));
  } catch {
    // Private windows: it ends for now, and could come back on a reload.
  }
}
