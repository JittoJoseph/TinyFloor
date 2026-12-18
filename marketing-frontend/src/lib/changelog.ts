/**
 * What changed in TinyFloor, by the day it went live: the changelog, each
 * entry's own page, the feed (changelog.xml) and llms-full.txt all read this.
 * Only what someone using an office would notice; site and search work stays
 * out. Newest first. Links are written `[words](/path)`, the way the guides
 * write them.
 *
 * One entry is one change people can see, not one day: a release that brought
 * three things is three entries on the same date. An entry with `body` gets a
 * page of its own (/changelog/<slug>), with how to use it and what's behind
 * it; the rest are only on the changelog. Its `summary` stands on its own, as
 * an answer would quote it: it's the card, the page's description and the
 * feed's item.
 */

export const CHANGELOG_PATH = "/changelog";
/** The feed of the same entries, for readers and anything that follows the site. */
export const CHANGELOG_FEED = "/changelog.xml";

/** Releases to production a month, counted from the merges that deploy it (the code is on GitHub). */
export const RELEASES = [
  { month: "December 2026", count: 34, partial: true },
  { month: "November 2026", count: 44 },
  { month: "October 2026", count: 84 },
  { month: "September 2026", count: 41 },
] as const;

export type ChangeKind = "new" | "improved" | "fixed";

export interface ChangelogEntry {
  /** Its address: /changelog/<slug> for an entry with a page, #<slug> on the changelog page that lists it for the rest. A few words, and it never changes. */
  slug: string;
  /** The day it went live, YYYY-MM-DD. */
  date: string;
  kind: ChangeKind;
  title: string;
  /** One or two sentences that stand on their own: the card, the page's description, the feed. */
  summary: string;
  /**
   * A picture of it from the product: public/screens/<image>.webp (1600 by
   * 1000), with a 1200 by 630 .jpg beside it for the page's social card.
   */
  image?: { name: string; alt: string };
  /** The page where the feature lives, by the feature's name. */
  more?: { href: string; label: string };
  /**
   * Its own page's text, in sections, each with a picture of its own if it
   * shows something the entry's picture doesn't. Without it, the entry is only
   * on the changelog.
   */
  body?: Array<{ title: string; paragraphs: string[]; image?: { name: string; alt: string } }>;
  /** Smaller changes that went out with it. */
  also?: string[];
}

export const changelogPath = (entry: ChangelogEntry) => `${CHANGELOG_PATH}/${entry.slug}`;

/** What the changelog is, for its pages' descriptions. */
export const CHANGELOG_DESCRIPTION =
  "What's new in TinyFloor, the virtual office for remote teams: every change you'd notice in an office, by the day it went live, with pictures from the app.";

/** A search result's description from a longer text: whole sentences up to 155 characters, else cut at a word. */
export function snippet(text: string, max = 155): string {
  if (text.length <= max) return text;
  let out = "";
  for (const sentence of text.match(/[^.!?]+[.!?]+(\s|$)/g) ?? []) {
    if ((out + sentence).trim().length > max) break;
    out += sentence;
  }
  if (out.trim()) return out.trim();
  return `${text.slice(0, max - 1).replace(/\s+\S*$/, "")}…`;
}

/** Changes on each page of the changelog; older ones go on /changelog/page/2 and on. */
export const CHANGELOG_PAGE_SIZE = 12;
/** How many pages the changelog runs to. */
export const changelogPageCount = () => Math.max(1, Math.ceil(CHANGELOG.length / CHANGELOG_PAGE_SIZE));
/** A page of the changelog: the first is /changelog itself. */
export const changelogListPath = (page: number) => (page <= 1 ? CHANGELOG_PATH : `${CHANGELOG_PATH}/page/${page}`);
/** The changes on one page of it, newest first. */
export const changelogOnPage = (page: number) => CHANGELOG.slice((page - 1) * CHANGELOG_PAGE_SIZE, page * CHANGELOG_PAGE_SIZE);
/** Where a change is read: its own page, or its place on the page of the changelog that lists it. */
export const changelogHref = (entry: ChangelogEntry) =>
  entry.body ? changelogPath(entry) : `${changelogListPath(Math.floor(CHANGELOG.indexOf(entry) / CHANGELOG_PAGE_SIZE) + 1)}#${entry.slug}`;
export const changelogImage = (entry: ChangelogEntry) => (entry.image ? `/screens/${entry.image.name}.webp` : null);
export const changelogCard = (entry: ChangelogEntry) => (entry.image ? `/screens/${entry.image.name}.jpg` : null);
/** The entries with a page of their own. */
export const CHANGELOG_PAGES = () => CHANGELOG.filter((entry) => entry.body);

/**
 * Every entry, including any written ahead for a day that hasn't come (a
 * seasonal change that switches itself on). The site is built ahead of time,
 * so one of those appears with the first deploy on or after its day.
 */
const ENTRIES: ChangelogEntry[] = [
  {
    slug: "office-editor",
    date: "2026-12-17",
    kind: "new",
    title: "Arrange your office",
    summary:
      "An office's admins can now change its layout: add, move and resize rooms, set out desks and furniture, and publish it when it looks right. Everyone in the office sees the new layout at once.",
    image: {
      name: "office-editor",
      alt: "TinyFloor's office layout editor: rooms to add on the left, and the office from above, with the meeting table selected and its Swap, Duplicate and Delete keys",
    },
    body: [
      {
        title: "Where to find it",
        paragraphs: [
          "Admins open it from the office menu, with Edit layout, or from Settings, under Office layout. It needs a computer's screen; on a phone it says so. Members don't see it, and nothing changes for them until an admin publishes.",
        ],
      },
      {
        title: "Rooms, desks and furniture",
        paragraphs: [
          "Rooms come ready to place: a huddle room, a team room, a private office, a phone booth, a lounge, a quiet room, a library, a café or an empty room. Click next to a room and the new one joins the building there, with grounds round the outside.",
          "Desks come alone, in pairs, as a team of four or six, or as a table for four, in maple, oak, beech or white. Furniture is on shelves: tables, seating, storage, plants, rugs and lamps, kitchen, tech and outdoors, with a search.",
          "Drag anything to move it, and drag a room's or a rug's edge to resize it. A room you move takes its furniture with it, and a table keeps its chairs. Undo and Redo go back a hundred steps, and your draft waits until you publish or discard it.",
        ],
      },
      {
        title: "Checked as you go",
        paragraphs: [
          "The editor keeps a count of anything that would make the office hard to use: a desk nobody can walk to, a room with no way in, two rooms on top of each other, a door blocked from outside, or an office without its meeting room. A layout with any of these left won't publish.",
        ],
      },
      {
        title: "Publishing",
        paragraphs: [
          "Publish changes the office for everyone in it at once, while they're in it. Anyone sitting down stands up, and someone whose desk is gone gets the nearest free desk, named before you publish. If another admin published while you worked, you choose: start from theirs, or publish yours.",
        ],
      },
    ],
  },
  {
    slug: "meetings-that-flow",
    date: "2026-12-17",
    kind: "improved",
    title: "Meetings with chat, reactions and the board beside them",
    summary:
      "Meetings have their own chat and reactions, and the grid glides as people come, go and talk. A shared screen gets the big card on its own, and the board opens with the meeting's faces and chat beside it.",
    image: {
      name: "meeting-chat",
      alt: "A meeting on TinyFloor: six people in an even grid, each their camera or their photo, with the meeting's chat open beside them",
    },
    more: { href: "/virtual-meeting-room", label: "Meeting room" },
    also: [
      "Pins are gone: the stage follows who is talking and what is shared.",
      "The meeting's card in the office chat says Back to meeting once you're in.",
      "When someone opens the board, the meeting's chat says so, with an Open key.",
      "A lighter dock: mic, camera, share, board and reactions in the middle, chat and people on the right.",
      "Cameras only send the sizes someone is watching, and a viewer on a weak connection steps a camera down instead of freezing.",
    ],
  },
  {
    slug: "profile-pictures",
    date: "2026-12-17",
    kind: "new",
    title: "Profile pictures",
    summary:
      "Add a photo of yourself, or keep your initials on a colour you pick. It shows wherever people do: in chat, in meetings and in people lists. Your character still walks the floor for you.",
    image: { name: "profile-picture", alt: "TinyFloor's profile picture dialog: a photo with Change photo and Remove, ten colours for initials, and the character that walks the floor" },
  },
  {
    slug: "waiting-for-a-seat",
    date: "2026-12-17",
    kind: "new",
    title: "A waiting list for full offices",
    summary:
      "When every seat in an office is taken, someone joining waits for one instead of being turned away. Admins see who's waiting, and people come in on their own, longest waiting first, as soon as a seat is free.",
    more: { href: "/pricing", label: "Pricing" },
    also: [
      "Pro covers 15 people, and an admin adds seats 5 at a time from Plan and billing, or straight from the invite when the office is full.",
      "Plan and billing is one card: the plan, the extra seats, and what it comes to a month.",
      "Someone waiting can close the page: they get an email when they're in.",
    ],
  },
  {
    slug: "lighter-office",
    date: "2026-12-17",
    kind: "improved",
    title: "A lighter office",
    summary:
      "The office uses less of your computer: the floor stops drawing while Chat, Meetings or People covers it, and chat, name tags and calls only redraw what changed.",
    also: [
      "Floor chat: pick who to write to from the window itself.",
      "Welcome to the office shows the faces of the team you're joining.",
      "In a call or meeting, the band at the foot of Chat shows who you're with and for how long, with camera, share and Leave.",
      "What's new sits in the rail, with the few changes worth knowing.",
    ],
  },
  {
    slug: "plan-in-one-card",
    date: "2026-12-05",
    kind: "improved",
    title: "Your plan in one card",
    summary:
      "The Plan page shows the office's plan, its price, the trial and billing in one card. Members see which admin to ask about upgrading or keeping Pro, other admins see who pays, and billing history lists each payment's method, date, amount and status.",
    more: { href: "/pricing", label: "Pricing" },
    also: ["Only the admin who pays can change the card or download invoices; the others get a button to message them."],
  },
  {
    slug: "name-tags-point",
    date: "2026-12-05",
    kind: "improved",
    title: "Name tags point at who they name",
    summary:
      "Name tags on the floor have a small tail pointing at their character, and hang below anyone sitting with their back to you. A note's icon sits in a chip in the person's status colour, where the dot was.",
  },
  {
    slug: "music-in-the-you-panel",
    date: "2026-12-05",
    kind: "improved",
    title: "Music moves into the You panel",
    summary:
      "Music is in the You panel now, under your face at the left end of the dock, instead of a key of its own. Help opens as a conversation with the TinyFloor team: we read every message and reply there.",
    also: ["Settings panels are shorter, each option with one line saying what it does."],
  },
  {
    slug: "calmer-office-setup",
    date: "2026-12-05",
    kind: "improved",
    title: "A calmer way into a new office",
    summary:
      "Making an office is quieter: its name appears on the blue half of the screen as you type it, the character picker loops round, and every step has a way back above it.",
  },
  {
    slug: "desk-cards",
    date: "2026-12-04",
    kind: "new",
    title: "Press a desk to reach whoever sits there",
    summary:
      "Pressing a teammate's desk opens their card from wherever you are: wave, message or ask to talk if they're in the office, or leave a message that waits for them if they're not. Moving to a free desk now asks \"Move to this desk?\", and your things come with you.",
    also: ["The floor opens a little further out, so you see more of the office at first."],
  },
  {
    slug: "shared-boards",
    date: "2026-12-03",
    kind: "new",
    title: "Whiteboards, rebuilt as shared boards",
    summary:
      "Whiteboards are shared boards now: one for the office, opened from the boards on the floor, one in every meeting, and one for any call between two people. Draw, write, add shapes and sticky notes together, with the call beside the board.",
    image: { name: "board", alt: "A board open in a call on TinyFloor: a box, an arrow, an ellipse, a pen line and a yellow note reading Ship Friday?, with Ryan and you beside it" },
    more: { href: "/online-whiteboard", label: "Online whiteboard" },
    body: [
      {
        title: "Three kinds of board",
        paragraphs: [
          "The office board belongs to the office: walk up to a board on the floor and open it, and what's on it stays for as long as the office does. A meeting has its own board, and so does a call between two people: press Open a board in the call's keys. A meeting's board goes when the meeting ends; a call's stays for the next call between the same two, until nobody has opened it for 90 days.",
          "When someone is on a board you're not, a card says \"Ryan is on the board\" with Join and Not now, so you can go straight to what they're drawing.",
        ],
      },
      {
        title: "What you can do on it",
        paragraphs: [
          "Pen, highlighter and eraser; rectangles, ellipses, arrows and lines; text and sticky notes. Eight colours, four sizes and a fill. Select things to move them, duplicate them, bring them to the front or send them to the back. Undo and Redo, zoom, and Show everything to fit the whole board on screen. A stylus draws thinner or thicker as you press.",
          "Everyone sees each stroke as it's drawn, and everyone's board stays the same, even after a dropped connection.",
        ],
      },
      {
        title: "The call stays beside it",
        paragraphs: [
          "Open a board during a call or a meeting and the people stay in a column beside it, each their camera or their colour with their face, ringed while they talk, with the call's keys under them. The floor waits underneath, just where you left it.",
        ],
      },
    ],
  },
  {
    slug: "office-pop-out",
    date: "2026-12-03",
    kind: "new",
    title: "Pop out the office",
    summary:
      "Pop out the office opens a small window that stays on top of your other tabs and apps: a map of the floor around you, everyone a dot, and along its foot whoever wants you. Answer an ask to talk or a wave from it without going back to the tab.",
    more: { href: "/team-presence", label: "Team presence" },
    body: [
      {
        title: "Where to find it",
        paragraphs: [
          "A small key in the floor's corner opens it, and pressing it again closes it. It works where the browser can keep a window on top, which today means Chrome on a computer.",
        ],
      },
      {
        title: "What it shows",
        paragraphs: [
          "The office from above, following you: its rooms and walls, everyone as a dot in their own colour, and the distance you can talk across drawn round you. Someone outside the view is a dot at the edge, in the direction they are. Someone walking over to you is seen coming.",
          "Along the foot, one thing at a time: someone asking to talk, with the answer; your own ask and how it went; \"Waved at you\", \"Poked you\" or \"Just came in\"; whoever has just come over. Nothing else, and nothing when nothing wants you.",
        ],
      },
      {
        title: "Opening by itself",
        paragraphs: [
          "Pop out during calls, in Settings, opens it when you switch tabs in a call, so the call and the office stay in sight while you work elsewhere.",
        ],
      },
    ],
  },
  {
    slug: "calls-and-meetings-faces",
    date: "2026-12-03",
    kind: "improved",
    title: "Calls and meetings show everyone",
    summary:
      "A meeting shows everyone in an even grid, each their camera or their character on their colour. A call between two people is one card in two halves, with whoever is talking ringed, and rows under it for a board or a shared screen you can join.",
    image: { name: "call-card", alt: "A call between two people on TinyFloor: one card over the floor in two halves, Ryan on pink and you on peach, with the call's time in the corner" },
    more: { href: "/virtual-meeting-room", label: "Meeting room" },
    body: [
      {
        title: "Meetings",
        paragraphs: [
          "While there are only a few people, every card is the same size, as big as the screen allows. Past that, or when someone shares a screen or you pin someone, one card goes big with a column beside it. Pin and Unpin are on each card.",
          "With the camera off, a card shows the person's own colour, faintly, with their character in the middle. Nothing glows.",
        ],
      },
      {
        title: "A call between two people",
        paragraphs: [
          "Instead of a pill for each of you, one card on the floor: them on one half, you on the other, each a camera or a colour and a face, and how long the call has been on. If one of you opens a board or shares a screen, a row under the card offers to join it, and the card can open large.",
        ],
      },
    ],
    also: ["People show as the same face in the dock, in calls and in meetings."],
  },
  {
    slug: "floor-chat",
    date: "2026-12-03",
    kind: "new",
    title: "Chat without leaving the floor",
    summary:
      "Message someone from beside them and the conversation opens in a small window over the floor, with everything Chat has: replies, reactions, emoji, files and voice messages. Open in Chat takes it full size; Minimize to the floor brings it back.",
    image: { name: "floor-chat", alt: "Chat over the floor on TinyFloor: Nathan's name tag with Message, and a small window with a message to him about the checkout bug" },
    more: { href: "/team-chat", label: "Team chat" },
    also: [
      "Someone writing to you shows a bubble of dots over their character; click it to open the conversation.",
      "New places for people to appear when they arrive, and a meeting room on an island of its own.",
    ],
  },
  {
    slug: "chat-formatting",
    date: "2026-12-03",
    kind: "new",
    title: "Formatting in chat",
    summary:
      "Messages can be bold, italic or struck through, with links, numbered and bulleted lists, quotes, code and code blocks. Show formatting opens the keys over the message box, and Hide formatting puts them away.",
  },
  {
    slug: "new-logo",
    date: "2026-12-01",
    kind: "improved",
    title: "A new logo",
    summary: "TinyFloor has a new mark, two diamonds with a fold on the mint one, on the site, in the app and as its icon.",
  },
  {
    slug: "christmas",
    date: "2026-12-01",
    kind: "new",
    title: "Christmas on the floor",
    summary:
      "From 1 December to 6 January, snow falls over the floor and a pile of presents outside the building holds a Christmas hat. Walk over to wear it, and everyone on the floor sees it on you until you take it off.",
    also: ["Snow can be turned off in Settings, for you alone."],
  },
  {
    slug: "asking-to-talk",
    date: "2026-11-27",
    kind: "improved",
    title: "Asking to talk, redesigned",
    summary:
      "When someone asks to talk, a card shows their character, \"wants to talk\", Not now and a green Talk, in your own light or dark theme. A line along its foot runs down the half minute it waits, and an ask nobody answered stays in your direct messages, with Talk to ask back.",
    image: { name: "talk", alt: "John asking to talk on TinyFloor: a card at the top of the floor with his character, \"wants to talk\", Not now and a green Talk" },
    more: { href: "/proximity-chat", label: "Proximity chat" },
    body: [
      {
        title: "What the person asked sees",
        paragraphs: [
          "A card at the top of the screen, on every page of the office, not only the floor: the asker's character from the shoulders up, as the dock shows them, their name and \"wants to talk\". Talk is green, with the talk mark moving like a voice; Not now turns it down, and so does Escape.",
          "A hairline along the card's foot runs down the half minute the ask waits, so you can see it won't wait forever. Nothing on it pulses or blinks.",
        ],
      },
      {
        title: "What the one asking sees",
        paragraphs: [
          "\"Asking to talk\" with the other person's character and Cancel, and the same hairline running down. If they say Not now, are busy or don't answer, a short note says so and goes.",
        ],
      },
      {
        title: "An ask that wasn't answered",
        paragraphs: [
          "Every ask also goes into your direct messages with that person, as a small card instead of words. If they missed it, it reads \"wanted to talk\" with a Talk button, which asks you back as soon as you're both on the floor; you see \"You asked to talk\".",
        ],
        image: { name: "talk-card", alt: "Direct messages between Maya and Cha on TinyFloor: Maya asks for a minute, a card reads \"Maya wanted to talk\" with a green Talk button, and Cha replies that she's coming over" },
      },
    ],
    also: [
      "The card beside someone on the floor is a rounded square now, with their name first and their status only when they're busy, away, in a call or have left a note.",
      "Join on the meeting card in #general takes you to the meeting, not only into its sound.",
    ],
  },
  {
    slug: "decorate-your-desk",
    date: "2026-11-27",
    kind: "new",
    title: "Decorate your desk",
    summary:
      "Your desk is yours to set up: a screen, an open book or a typewriter in the middle, plants, lamps and personal things on the sides, and the chair in a new colour. Everyone on the floor sees each change as you make it.",
    image: { name: "desk", alt: "Decorating a desk on TinyFloor: the desk in focus with its middle spot picked, and the Your desk panel showing screens to choose from" },
    more: { href: "/lobby", label: "Demo office" },
    body: [
      {
        title: "Where to find it",
        paragraphs: [
          "Select your face at the left end of the dock, then Your desk. If you're somewhere else on the floor, your character walks to your desk and sits down first, then the floor softens around the desk and the panel opens beside it.",
        ],
      },
      {
        title: "What goes where",
        paragraphs: [
          "Each desk has spots. The middle one, in front of you, holds a screen or two, an open book or a typewriter; the sides hold plants, lamps, personal things and more tech. The chair comes in new colours, and the desk's wood can change too.",
          "Pick a spot on the desk or in the panel, then pick what goes there. Surprise me fills the desk in one go, Undo and Redo walk back and forth, and Reset puts it back as it came.",
        ],
      },
      {
        title: "Everyone sees it",
        paragraphs: [
          "There's no save: each change shows on the floor for everyone as you make it, and stays. In the [demo office](/lobby), claim a free desk to try it; it goes back after a few minutes.",
        ],
      },
    ],
  },
  {
    slug: "a-first-walk-through",
    date: "2026-11-27",
    kind: "new",
    title: "A first walk through the office",
    summary:
      "On their first day, new people get a few short pointers: how to walk, where their desk is, how to change their look and how to make the desk their own. Each one points at the button it's about and goes once it's done.",
    also: ["On a phone, a tap in the joystick's corner walks you there; a slide or a hold steers."],
  },
  {
    slug: "dressing-room-at-once",
    date: "2026-11-27",
    kind: "improved",
    title: "The dressing room opens at once",
    summary:
      "The dressing room opens straight away, whole. Hair, hats, glasses and faces are shown on your character's head and shoulders, so a row of hats reads as hats, and outfits are shown without your extras so they're easy to tell apart.",
  },
  {
    slug: "staying-on-the-floor",
    date: "2026-11-27",
    kind: "fixed",
    title: "Sitting still no longer drops you",
    summary:
      "In a busy office, someone sitting still could be taken off the floor after a minute and a half and come back with \"Reconnecting\". That's gone, and a reconnect while you decorate your desk leaves the desk in view.",
  },
  {
    slug: "google-calendar",
    date: "2026-11-21",
    kind: "new",
    title: "Google Calendar in your office",
    summary:
      "Connect Google Calendar and the office knows when you're in a meeting: teammates see \"In a meeting until 3:30\" on your name tag. A Calendar page shows your week next to your teammates', and a minute before an online meeting, a prompt over the dock offers the way in.",
    also: [
      "Add to Google Calendar puts a meeting on your calendar with the office's Meetings page as the place.",
      "TinyFloor reads when you're busy, never what a private event is called.",
    ],
  },
  {
    slug: "talk-wave-poke",
    date: "2026-11-19",
    kind: "new",
    title: "Talk, wave and poke",
    summary:
      "Stop beside someone and their name tag opens into Wave, Poke, Message and Talk. Talk replaces Call: they see that you want to talk and answer Talk or Not now. A wave puts a hand up over you; a poke makes them jolt.",
    image: { name: "proximity-card", alt: "Beside Cha on TinyFloor's floor: her name tag opened into Wave, Poke, Message and a green Talk" },
    more: { href: "/proximity-chat", label: "Proximity chat" },
    also: [
      "Characters bob when you click them, wave at them or their status changes, and give a small shake when they're in a meeting you're not in.",
      "Only the nearest person's card shows, once you've stopped, and name tags it would cover step aside.",
    ],
  },
  {
    slug: "running",
    date: "2026-11-18",
    kind: "improved",
    title: "Running on long walks",
    summary:
      "Long walks run, and everyone sees you at the same pace; Shift runs with the arrow keys. When you stop beside something, a hint at the top right says what you can do with it, and two people asking each other at the same moment simply connect.",
    also: [
      "The tile under your mouse is marked, so you can see where a click will take you.",
      "A talk's small window opens by itself when you leave the tab.",
      "A Spotify playlist names the song that's actually playing.",
    ],
  },
  {
    slug: "demo-office-desks",
    date: "2026-11-16",
    kind: "improved",
    title: "Claim a desk in the demo office",
    summary:
      "Anyone trying the [demo office](/lobby) can claim a free desk while they're there, and see it with their name. It goes back when they leave, and each change to a demo desk undoes itself after a few minutes.",
  },
  {
    slug: "dressing-room",
    date: "2026-11-14",
    kind: "new",
    title: "A dressing room for your character",
    summary:
      "Your character has a dressing room: start from one of 16 characters, then change its skin, hair, outfit and extras like hats, glasses and bags, with a preview that walks as you go.",
    image: { name: "dressing-room", alt: "TinyFloor's dressing room, with the Extras tab open on hats and a character wearing a brown hat in the preview" },
    more: { href: "/lobby", label: "Demo office" },
    body: [
      {
        title: "Where to find it",
        paragraphs: [
          "Select your face at the left end of the dock, at the bottom of the floor, then Change how you look. The dressing room opens over the floor with your character on the left and what you can change on the right.",
        ],
      },
      {
        title: "What you can change",
        paragraphs: [
          "Start from any of 16 ready-made characters, or build your own: skin, hair (style and colour), outfit, and extras, which are faces, glasses, hats, gloves and bags, most of them in a few colours.",
          "The preview shows each choice on your character as you point at it, and you can turn it round or set it walking, to see the look the way the floor will. Undo goes back a step, and Randomize picks a whole new look to start from.",
        ],
      },
      {
        title: "Everyone sees it at once",
        paragraphs: [
          "Save, and your character changes where it stands. You don't leave the floor to do it: a call you're on goes on, and nobody hears you arrive again. Your character's face in the dock changes with it.",
        ],
      },
    ],
  },
  {
    slug: "floating-dock",
    date: "2026-11-14",
    kind: "improved",
    title: "The dock floats, in your theme",
    summary:
      "The dock at the bottom of the floor now floats just above its edge and follows your light or dark theme, so it sits with the floor instead of on top of it. Faces in it are rounded squares, like its buttons.",
    image: { name: "floating-dock", alt: "TinyFloor's dock in the dark theme, open on Nathan's status, floating over desks in the office hall" },
    more: { href: "/team-presence", label: "Presence" },
    also: ["On a phone, the joystick fades back while you aren't using it, so it covers less of the floor."],
  },
  {
    slug: "facing-the-way-you-walk",
    date: "2026-11-13",
    kind: "fixed",
    title: "Characters face the way they walk",
    summary:
      "A character now faces the way it's heading, the same on every screen, instead of turning to face the floor on a walk slightly off a straight line.",
    also: ["On high-density screens, the floor's lines stay even when the camera stops."],
  },
  {
    slug: "new-look-without-leaving",
    date: "2026-11-06",
    kind: "improved",
    title: "A new look without leaving the room",
    summary:
      "Changing your look or your name no longer takes you off the floor and back: your character changes where it stands, your call goes on, and nobody hears you arrive again.",
    also: ["Music from Spotify keeps playing when TinyFloor is in a background tab."],
  },
  {
    slug: "faster-calls",
    date: "2026-11-05",
    kind: "improved",
    title: "Calls connect while they ring",
    summary:
      "From answering a call to hearing each other now takes under a second, down from about six, because the connection is made while it rings. Voices are cleaner too, with noise removal in the browser and a hint when you talk while muted.",
    image: { name: "calls", alt: "A call on TinyFloor's floor: Nathan and Ryan standing together between the desks, with the call's controls below" },
    more: { href: "/proximity-chat", label: "Proximity chat" },
    body: [
      {
        title: "Under a second from answering to talking",
        paragraphs: [
          "When you call someone, the connection between you is made while it rings, with nothing sent on it: your microphone opens when you call, theirs only when they answer. Measured through the app on the same machine and network, the time from answering to hearing each other went from about 5.7 seconds (and up to 13.7) to between 0.4 and 0.9 seconds.",
          "A call says Connecting until the other person's voice is actually arriving, so it never looks connected while it's silent.",
        ],
      },
      {
        title: "Cleaner voices",
        paragraphs: [
          "Noise removal runs in your browser and takes over once it has loaded, so a call never waits for it. Detecting who's talking ignores fans, key clicks and barking.",
          "Talking with your microphone off shows \"You're muted\". If you unplug a headset, or pick another microphone or camera in the middle of a call, the call follows.",
        ],
      },
      {
        title: "Sharper screens, and a call in a small window",
        paragraphs: [
          "Screen sharing goes up to 1080p and opens large in a call. Text on a shared screen is readable after about 5 seconds, where it took 19.",
          "In Chrome, a call or a meeting can sit in a small window on top of your other apps, with who's talking, the time, and your microphone, camera and hang up. It opens from the call's bar, and by itself when you switch tabs mid-call where Chrome allows it.",
        ],
      },
      {
        title: "Meetings that hold",
        paragraphs: [
          "A meeting connects as you join it, and a dropped connection to the office no longer drops you out of the meeting: you're back in about a second, with the same microphone, camera and shared screen, and no join or leave sounds.",
        ],
        image: { name: "meetings", alt: "A meeting in TinyFloor's meeting room: Mia, Leo and Zoe at the table and Emma walking in" },
      },
    ],
  },
  {
    slug: "chat-and-search",
    date: "2026-11-05",
    kind: "improved",
    title: "Chat that never loses a message, and search that finds everything",
    summary:
      "A message shows the moment you send it and is never lost or posted twice, even when your connection drops, and search now finds anything ever said in your office, not only recent messages.",
    image: { name: "chat-search", alt: "Search in TinyFloor's chat finding three messages about onboarding in #general, from John Connor and Jordan Lee" },
    more: { href: "/team-chat", label: "Team chat" },
    body: [
      {
        title: "What you send is never lost",
        paragraphs: [
          "A message appears the moment you send it, faded until the office has it. If it can't go, it says Not sent, with Send again and Discard, and it goes by itself when your connection is back. Each message carries an id from your app, so one sent twice is only posted once.",
          "Measured: shown in a third of a second; sent while the connection was dead, posted once after it came back; sent but its answer lost, still posted once.",
        ],
        image: {
          name: "chat",
          alt: "TinyFloor's team chat in #general: Jordan Lee, Ryan, John Connor and Nathan planning standup and an onboarding review",
        },
      },
      {
        title: "Search that finds anything ever said",
        paragraphs: [
          "Search used to look through the newest 20,000 messages, so older ones were never found. Messages are now kept in a full-text index, and search finds words by how they start: \"meet tomorrow\" finds \"Meeting's tomorrow?\". Capitals and accents don't matter.",
          "Press Ctrl+K (⌘K on a Mac), or Search or jump to at the top of Chat. On the Free plan search covers the last 90 days; on Pro, everything.",
        ],
      },
    ],
  },
  {
    slug: "whiteboard-ink",
    date: "2026-11-05",
    kind: "improved",
    title: "Ink on the whiteboard",
    summary:
      "Lines on the meeting room's whiteboard now follow your pen on a smooth curve and grow thicker or thinner with its speed, so a quick circle comes out round instead of as a polygon.",
    image: {
      name: "whiteboard",
      alt: "TinyFloor's whiteboard open in the meeting room: three steps sketched with arrows, two ticked off and the last circled, notes, and a chart that climbs",
    },
    more: { href: "/online-whiteboard", label: "Whiteboard" },
  },
  {
    slug: "staying-connected",
    date: "2026-11-05",
    kind: "fixed",
    title: "Staying connected through sleep and Wi-Fi changes",
    summary:
      "When your laptop sleeps or your Wi-Fi changes, TinyFloor notices within seconds and reconnects, instead of leaving you on a floor that had already let you go.",
    also: [
      "A click on the floor walks you there in a straight line across open rooms, instead of a zigzag along the grid.",
      "Nobody is marked away for leaving TinyFloor in a background tab while they work in other apps.",
    ],
  },
  {
    slug: "campus",
    date: "2026-11-03",
    kind: "new",
    title: "A bigger floor for new offices",
    summary:
      "New offices and the demo office open on Campus: a building round an open hall, with grounds, a café, a library, a quiet room and patios. Offices made before stay on their floor until their team asks to move.",
    image: { name: "campus", alt: "Campus, TinyFloor's office floor: the open hall with two rows of desks and people at work, meeting rooms above" },
    more: { href: "/lobby", label: "Demo office" },
  },
  {
    slug: "one-dock",
    date: "2026-11-02",
    kind: "new",
    title: "One dock for everything on the floor",
    summary:
      "Your status, your microphone, the way back to your desk and who's here now live in one dock at the bottom of the floor, which opens into panels in place.",
    also: [
      "Decorating your desk works spot by spot: each desk has three places for things, and you pick what goes in each.",
      "Messages from the TinyFloor team count as unread and notify you, like any other conversation.",
      "Pressing a chair answers at once; a chair that's taken says so.",
    ],
  },
  {
    slug: "sharper-floor",
    date: "2026-10-30",
    kind: "improved",
    title: "A sharper floor",
    summary: "The floor and its characters draw at your screen's own resolution, so they stay crisp at any zoom.",
  },
  {
    slug: "voice-messages",
    date: "2026-10-29",
    kind: "new",
    title: "Voice messages",
    summary: "Record a voice message in any chat, when typing would take longer.",
    also: ["A card in #general shows who's in the meeting room, while a meeting is on."],
  },
  {
    slug: "passwordless-sign-in",
    date: "2026-10-23",
    kind: "new",
    title: "No more passwords",
    summary: "Sign in with Google or a one-time code sent to your email.",
    also: ["Make your desk your own: decorate it with things from the catalogue.", "The floor appears faster on a first visit."],
  },
  {
    slug: "desks",
    date: "2026-10-22",
    kind: "new",
    title: "Desks of your own",
    summary: "Claim a desk, and walk back to it from anywhere on the floor.",
  },
  {
    slug: "pro-trial",
    date: "2026-10-21",
    kind: "new",
    title: "Pro for 14 days",
    summary: "Every new office starts with 14 days of Pro for the whole team (see [pricing](/pricing)).",
    also: ["Share what you're listening to from Spotify on your name tag.", "Profiles show each person's local time.", "Reply to a message in chat, and see who's typing."],
  },
  {
    slug: "fuller-chat",
    date: "2026-10-20",
    kind: "new",
    title: "A fuller chat",
    summary: "Share files, mention people and search everything said in chat.",
    also: ["Desktop notifications, and pushes to your phone or other computer when TinyFloor isn't open."],
  },
  {
    slug: "find-your-team",
    date: "2026-10-17",
    kind: "new",
    title: "Find your team by work email",
    summary: "Colleagues with the same work email domain can find their team's office and walk in, or ask to.",
    also: ["Set a status note so teammates know what you're up to."],
  },
  {
    slug: "talk-to-us",
    date: "2026-10-05",
    kind: "new",
    title: "Talk to the people who make it",
    summary: "Write to the TinyFloor team from inside the app; the answer comes back in your Chat.",
  },
  {
    slug: "voice-first-calls",
    date: "2026-09-25",
    kind: "improved",
    title: "Calls start with voice",
    summary: "A call starts with your voice and the camera is a button, the way quick talk works in an office.",
    also: ["A new ring, and your status shows you're in a call."],
  },
  {
    slug: "clearer-voices",
    date: "2026-09-21",
    kind: "improved",
    title: "Clearer voices",
    summary: "Stronger noise removal, and voice settings that reach a call already going.",
  },
  {
    slug: "rebuilt-on-cloudflare",
    date: "2026-09-20",
    kind: "improved",
    title: "Rebuilt on Cloudflare",
    summary:
      "The whole app moved to Cloudflare's network: each office's floor and chat run on their own, calls go through Cloudflare's relay and meetings through its media servers. How it works now is on [how TinyFloor works](/how-it-works).",
  },
  {
    slug: "sharper-characters",
    date: "2026-09-16",
    kind: "improved",
    title: "Sharper characters",
    summary: "New characters drawn pixel for pixel, and a new status picker.",
  },
  {
    slug: "18-languages",
    date: "2026-09-12",
    kind: "new",
    title: "18 languages",
    summary: "The app and the site in 18 languages, from Portuguese and Japanese to Arabic and Hebrew.",
  },
  {
    slug: "whiteboard",
    date: "2026-09-09",
    kind: "new",
    title: "A whiteboard in the meeting room",
    summary: "Draw together on the meeting room's whiteboard.",
    more: { href: "/online-whiteboard", label: "Whiteboard" },
  },
];

/** The changes that have gone live, newest first. */
export const CHANGELOG: ChangelogEntry[] = ENTRIES.filter((entry) => entry.date <= new Date().toISOString().slice(0, 10));
/** The day the newest of them went live (YYYY-MM-DD): the page's date and its sitemap lastmod. */
export const CHANGELOG_UPDATED = CHANGELOG[0].date;
