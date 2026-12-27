import { Logo } from "web-shared/components/app/Logo";
import {
  ArrowLeft,
  BlockQuote,
  Bold,
  Chats,
  ChevronDown,
  Code,
  CodeBlock,
  Floor,
  Gear,
  Gift,
  Hash,
  Headphones,
  HelpChat,
  ImagePlus,
  Italic,
  Link2,
  ListBullet,
  ListOrdered,
  Meetings,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  Paperclip,
  People,
  PhoneOff,
  Plus,
  Search,
  Smile,
  SquarePen,
  Strikethrough,
  TextFormat,
  UserPlus,
  VideoOff,
} from "web-shared/components/ui/icons";
import s from "./ProductPreviews.module.css";

// A staged Northwind conversation. Keep these demo faces consistent with the
// app's profile tones without pulling its session or picture API into the site.
const faces = {
  TB: ["Tom Becker", "#0090ff", "busy"],
  CH: ["Clara Holt", "#ab4aba", "away"],
  ER: ["Eli Ross", "#6e56cf", "available"],
  AK: ["Asha Kapoor", "#e5484d", null],
  MB: ["Maya Bose", "#f76b15", "available"],
  RL: ["Ruth Levin", "#d6409f", "available"],
  NB: ["Nia Brooks", "#3e63dd", "available"],
} as const;
type Person = keyof typeof faces;

function Face({ id, presence = false }: { id: Person; presence?: boolean }) {
  const [, color, status] = faces[id];
  return (
    <span className={s.face} style={{ backgroundColor: color }} data-status={presence ? status : undefined}>
      {id}
    </span>
  );
}

function Stack({ ids }: { ids: Person[] }) {
  return (
    <span className={s.stack}>
      {ids.map((id) => (
        <Face key={id} id={id} />
      ))}
    </span>
  );
}

// Both placements use the same source selection so scrolling to the meeting
// reuses the attachment already in the browser cache.
function Meadow() {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt=""
      loading="lazy"
      fetchPriority="low"
      decoding="async"
      width="1280"
      height="720"
      src="/daylight/meadow.avif"
      srcSet="/daylight/meadow-small.avif 720w, /daylight/meadow.avif 1280w"
      sizes="(max-width: 680px) 85vw, (max-width: 970px) 66vw, 646px"
    />
  );
}

function Rail() {
  return (
    <div className={s.rail}>
      <div className={s.switcher}>
        <Logo size={34} />
        <ChevronDown size={15} />
      </div>
      <div>
        <Floor size={19} />
        Floor
      </div>
      <div className={s.selected}>
        <span>
          <Chats size={19} />
        </span>
        Chat
      </div>
      <div>
        <Meetings size={19} />
        Meetings
      </div>
      <div>
        <People size={19} />
        People
      </div>
      <Plus size={17} />
      <div className={s.tools}>
        <HelpChat size={19} />
        <span>
          <Gift size={19} />
        </span>
        <Gear size={19} />
      </div>
      <Face id="NB" />
    </div>
  );
}

function Sidebar() {
  return (
    <div className={s.sidebar}>
      <div className={s.office}>
        Northwind <SquarePen size={14} />
      </div>
      <div className={s.search}>
        <Search size={14} />
        Search or jump to…<span>⌘K</span>
      </div>
      <div className={s.group}>
        <ChevronDown size={10} /> Channels
      </div>
      <div>
        <Hash size={14} />
        general
      </div>
      <div className={s.active}>
        <Hash size={14} />
        design
      </div>
      <div>
        <Plus size={14} />
        Add a channel
      </div>
      <div className={s.group}>
        <ChevronDown size={10} /> Direct messages
      </div>
      {(["TB", "CH", "ER", "AK", "MB", "RL"] as const).map((id) => (
        <div key={id}>
          <Face id={id} presence />
          {faces[id][0]}
        </div>
      ))}
      <div>
        <UserPlus size={14} />
        Invite people
      </div>
      <div className={s.current}>
        <Face id="NB" presence />
        <span>
          Nia Brooks<small>Available</small>
        </span>
        <Mic size={15} />
        <Headphones size={15} />
      </div>
    </div>
  );
}

function VoiceNote() {
  const bars = [
    2, 6, 10, 11, 7, 4, 2, 3, 5, 12, 16, 15, 9, 4, 3, 6, 6, 4, 3, 4, 3, 5, 10, 15, 17, 12, 5, 3, 4, 3, 4, 7, 8, 6, 4, 10, 14, 16, 11, 6, 4,
    2, 3, 4, 7, 10,
  ];
  return (
    <div className={s.note} data-motion="">
      <span>
        <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor">
          <path d="M4.3 3.3c0-.8.9-1.3 1.6-.9l7.2 4.7c.6.4.6 1.4 0 1.8l-7.2 4.7c-.7.4-1.6-.1-1.6-.9z" />
          <g>
            <rect x="3.5" y="2.5" width="3.2" height="11" rx="1.1" />
            <rect x="9.3" y="2.5" width="3.2" height="11" rx="1.1" />
          </g>
        </svg>
      </span>
      <svg viewBox="0 0 230 20" preserveAspectRatio="none" width="100%" height="19">
        <path
          id="voice-peaks"
          d={bars.map((h, i) => `M${i * 5 + 2} ${10 - h / 2}v${h}`).join("")}
          stroke="currentColor"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        <use href="#voice-peaks" />
      </svg>
      <div>
        <bdi><time dateTime="PT14S">0:14</time></bdi>
        <span>1×</span>
      </div>
    </div>
  );
}

function Composer() {
  return (
    <div className={s.composer}>
      <div>
        <Bold size={14} />
        <Italic size={14} />
        <Strikethrough size={14} />
        <i />
        <Link2 size={14} />
        <i />
        <ListOrdered size={14} />
        <ListBullet size={14} />
        <BlockQuote size={14} />
        <i />
        <Code size={14} />
        <CodeBlock size={14} />
      </div>
      <span>Message #design</span>
      <div>
        <TextFormat size={16} />
        <Smile size={16} />
        <ImagePlus size={16} />
        <Paperclip size={16} />
        <small>
          <span>⇧</span>
          <span>↵</span> new line
        </small>
        <Mic size={16} />
      </div>
    </div>
  );
}

export function ChatPreview() {
  return (
    <div className={s.preview} aria-hidden="true" data-nosnippet="" dir="ltr" lang="en" translate="no">
      <div className={s.chat}>
        <Rail />
        <div className={s.window}>
          <Sidebar />
          <div className={s.channel}>
            <div className={s.heading}>
              <ArrowLeft size={16} />
              <Hash size={14} />
              design
              <span>
                <Stack ids={["NB", "TB", "CH"]} />
                10
              </span>
            </div>
            <div className={s.thread}>
              <div>
                <Face id="TB" />
                <div>
                  Tom Becker <small>9:33 AM</small>
                </div>
                Which image did we pick for the team guide?
              </div>
              <div>
                <Face id="NB" />
                <div>
                  Nia Brooks <small>9:37 AM</small>
                </div>
                <VoiceNote />
              </div>
              <div>
                <Face id="CH" />
                <div>
                  Clara Holt <small>9:42 AM</small>
                </div>
                The hillside from our call. Here it is.
                <Meadow />
                <div className={s.reactions}>
                  <span>🔥 2</span>
                  <span>🙌 1</span>
                </div>
              </div>
            </div>
            <Composer />
          </div>
        </div>
      </div>
    </div>
  );
}

function Participants() {
  return (
    <div className={s.participants}>
      {(["TB", "CH", "MB", "NB"] as const).map((id) => (
        <div key={id}>
          <Face id={id} />
          {id === "TB" && (
            <span className={s.speaking}>
              <i />
              <i />
              <i />
            </span>
          )}
          {id === "MB" && <MicOff size={13} />}
          <span>{id === "NB" ? "You" : faces[id][0]}</span>
        </div>
      ))}
      <div className={s.others}>
        <Stack ids={["CH", "MB"]} />
        <span>2 more</span>
      </div>
    </div>
  );
}

export function MeetingPreview({ label }: { label: string }) {
  return (
    <div className={s.preview + " " + s.roomFrame} role="img" aria-label={label} data-nosnippet="">
      <div className={s.meeting} data-loop="" dir="ltr" lang="en" translate="no" aria-hidden="true">
        <div className={s.share}>
          <Meadow />
          <div>
            <MonitorUp size={13} />
            Clara Holt&apos;s screen
          </div>
        </div>
        <Participants />
        <div className={s.time}>
          12:39 <span>Design review</span>
        </div>
        <div className={s.dock}>
          <Mic size={17} />
          <VideoOff size={17} />
          <MonitorUp size={17} />
          <Smile size={17} />
          <MessageSquare size={17} />
          <People size={17} />
          <i />
          <span>
            <PhoneOff size={16} />
            <span>Leave</span>
          </span>
        </div>
        <div className={s.roster}>
          <MessageSquare size={17} />
          <span>
            <Stack ids={["NB", "TB", "CH"]} />4
          </span>
        </div>
      </div>
    </div>
  );
}
