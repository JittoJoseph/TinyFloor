import { meetingChat } from "./meetingChat";
import { MEETING_CHAT_MAX, type MeetingReaction } from "shared-protocol/messages";
import { onPrefsChange, prefs } from "./prefs";
import type { CallKind, MediaFlags, ServerMessage, SfuClientMessage, VideoKind, VideoQuality } from "shared-protocol/messages";
import type { RoomSocket } from "./RoomSocket";
import { api } from "web-shared/lib/api";
import {
  CAMERA_CAPTURE,
  SCREEN_SHARE,
  onDevicesChange,
  openPicked,
  savedDevices,
  screenTooSmallForDetail,
  preferRedundantAudio,
  preferVideoCodecs,
  sendAtQuality,
  udpRelay,
} from "./media";
import { SfuMeeting, type MeetingLink, type MeetingPeer } from "./SfuMeeting";

import { dtxDescription } from "./sdp";
import { prepareNoiseRemoval, removeNoise, type CleanVoice } from "./noiseFilter";
import { chooseStage, EMPTY_STAGE, sameStage, type Stage, type StageMode } from "./meetingStage";
import { meetingsState, setMeetings, setSpeaking, subscribeMeetings, WALK_TO_MEETING_EVENT } from "./meetings";
import { VoiceActivity } from "./voiceActivity";
import { playSound, loopSound, stopSound } from "./sounds";
import { isSpeakerMuted, onSpeakerChange, setSpeakerMuted } from "./speaker";
import { track, track as report } from "web-shared/lib/analytics";
import { begin, end, going, note, peak } from "./usage";
import { did } from "./settle";
import { chat } from "./ChatSocket";
import { pip } from "./pip";

// Error codes, not copy: the call overlay turns them into translated text.
/** Where Talk was pressed, and where a meeting was joined from: which ways in get used (docs/analytics.md). */
export type CallFrom = "floor" | "desk" | "floor_chat" | "chat" | "chat_card" | "pop_out";
export type MeetingFrom = "meetings" | "chat" | "calendar" | "reminder" | "notice" | "floor" | "invite" | "today";

export type CallError = "connection" | "unsupported" | "media" | "camera";

/**
 * How a ring ended without a call, said for a moment afterwards: to the caller
 * (turned down, busy, or no answer) and to whoever was rung and missed it.
 */
export interface CallOutcome {
  id: string;
  name: string;
  kind: "declined" | "busy" | "unanswered" | "missed";
}

export interface CallPeer {
  id: string;
  name: string;
  stream: MediaStream;
  /** Ready to talk: the connection is up and their voice is reaching us (not merely answered). */
  connected: boolean;
  mic: boolean;
  camera: boolean;
  screen: boolean;
  screenStream: MediaStream | null;
  /** When the call was answered, for how long it has gone on. */
  since?: number;
}

export interface MeetingInvite {
  from: string;
  fromName: string;
  meeting: string;
  name: string | null;
}

/** Something to say about your meeting for a moment: you walked out of the room, or it had ended. */
export interface MeetingNotice {
  kind: "walked_out" | "ended";
  meeting: string;
}

export interface CallSnapshot {
  incoming: { id: string; name: string } | null;
  outgoing: { id: string; name: string } | null;
  /** Who you are on a one-to-one call with (a call is two people; more is a meeting). */
  peers: CallPeer[];
  meetingPeers: MeetingPeer[];
  stage: Stage;
  invite: MeetingInvite | null;
  notice: MeetingNotice | null;
  /** Whether you are the only one in your meeting, so nobody hears or sees you yet. */
  alone: boolean;
  meetingLink: MeetingLink | null;
  localStream: MediaStream | null;
  screenStream: MediaStream | null;
  micEnabled: boolean;
  cameraEnabled: boolean;
  speakerEnabled: boolean;
  meeting: string | null;
  error: CallError | null;
  outcome: CallOutcome | null;
  /** Your camera just went off by itself after a quiet stretch: said once, for a moment. */
  cameraRested: boolean;
  /** Talking with the microphone off, said for a moment (MicMutedHint). */
  talkingMuted: boolean;
}

/** What one side of a call asks the other to send: how sharp, and whether to send video at all. */
interface Wants {
  camera: VideoQuality;
  screen: VideoQuality;
  /** Their tab is in the background: no video until it's back. */
  paused?: boolean;
}

interface Signal {
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  media?: { mic: boolean; camera: boolean; screen?: boolean };
  /** With `media`: sent on getting back to the floor; the other end answers with what it has on (they may have changed it meanwhile). */
  back?: boolean;
  /** The quality the other side's cards can show, so we send no more than that. */
  want?: Partial<Wants>;
  /** The answerer's relay needs TCP or TLS: the offerer gathers again. */
  restart?: boolean;
  /** The offerer is adding the relay's TCP and TLS: the answerer does too, before the new offer. */
  widen?: boolean;
}

interface PeerEntry extends CallPeer {
  pc?: RTCPeerConnection;
  /** The connection itself is up (ICE and DTLS), whether or not anything is sent on it yet. */
  linked?: boolean;
  /** Their voice has started arriving (the remote audio track unmuted). */
  heard?: boolean;
  /** Linked, but nothing heard from them for a while: shown as connected anyway. */
  heardTimer?: ReturnType<typeof setTimeout>;
  wants: Wants;
  asked?: string;
  offerer?: boolean;
  /** The relay gave us a UDP address, so UDP isn't blocked on our side. */
  gathered?: boolean;
  /** Offered the relay's TCP and TLS addresses too, once UDP didn't connect. */
  widened?: boolean;
  fallback?: ReturnType<typeof setTimeout>;
}

/** Which card is enlarged, and so the only one worth sending in high quality. */
export interface Focus {
  id: string;
  kind: VideoKind;
}

const LOW: Wants = { camera: "low", screen: "low" };
/** How often what you have on is told again during a call or a meeting (see the constructor). */
const MEDIA_RESEND_MS = 30_000;

/**
 * Cameras rest after this long with nobody on the call or in the meeting
 * talking (docs/costs.md): working side by side in silence doesn't need video, and
 * one press brings it back.
 */
const QUIET_REST_MS = 10 * 60_000;
/**
 * Someone on a call with you who left the floor without hanging up (their
 * connection to the room dropped) has this long to come back before the call
 * ends. The call itself runs between the two of you, not through the room,
 * and goes on meanwhile.
 */
const RETURN_GRACE_MS = 12_000;
/** The longest a crossed call shows as calling while it connects, before the call shows anyway. */
const CROSSED_SHOW_MS = 6000;
const LISTEN_EVERY_MS = 20_000;
/** Sound energy over one listen that counts as talk: about a second of speech, well above a quiet room. */
const TALK_ENERGY = 0.002;

interface MeetingMember {
  id: string;
  name?: string;
}

type CallMessage = Extract<ServerMessage, { t: "call" }>;
type MeetingMessage = Extract<
  ServerMessage,
  {
    t:
      | "meeting_joined"
      | "meeting_member_joined"
      | "meeting_member_left"
      | "meetings"
      | "speaking"
      | "meeting_invited"
      | "meeting_error"
      | "sfu";
  }
>;

const RELAY_ONLY: RTCIceTransportPolicy = "relay";
/**
 * No UDP address from the relay by now: this network blocks UDP, or the relay
 * didn't answer (one ring in three, in testing), so TCP and TLS join. Short
 * enough that this happens while it still rings.
 */
const UDP_GRACE_MS = 2000;
/**
 * A UDP address but still no connection by now: the other end may be the one
 * blocked, or the relays' UDP paths aren't getting through (a connection over
 * UDP takes under a second when it works). Was 10 s, which some calls waited out.
 */
const UDP_SLOW_MS = 4500;
const ICE_REFRESH_MARGIN_MS = 15 * 60 * 1000;
/** How long the connection made ahead outlasts that screen, for a quick look elsewhere and back. */
const READY_LINGER_MS = 5000;
/** A meeting's lost media is joined again at most this often, so a network that can't hold a connection doesn't spin. */
const RECOVER_EVERY_MS = 20_000;
/** And spread over this, so a meeting the SFU let down all at once doesn't join again all at once. */
const RECOVER_SPREAD_MS = 2_000;
/** Back in a meeting after the room connection came back (resume): whoever isn't back by then has left. */
const RESUME_GRACE_MS = 20_000;
const RING_TIMEOUT = 30000;
const INVITE_TIMEOUT = 30000;
/** How long an ask waits, for the card that shows it running down (CallRing). */
export const RING_TIMEOUT_MS = RING_TIMEOUT;
export const INVITE_TIMEOUT_MS = INVITE_TIMEOUT;
/**
 * What the browser does to your voice, as your settings ask (lib/prefs.ts).
 * With noise removal on, the system's voice isolation is asked for too where
 * the browser offers it, as LiveKit does; the rest is done here (removeNoise).
 */
function audioConstraints(): MediaTrackConstraints {
  const { echoCancellation, noiseSuppression } = prefs();
  const isolation =
    typeof navigator !== "undefined" && (navigator.mediaDevices?.getSupportedConstraints?.() as Record<string, boolean> | undefined)?.voiceIsolation
      ? { voiceIsolation: noiseSuppression }
      : {};
  return { echoCancellation, noiseSuppression, autoGainControl: true, ...isolation };
}

function voiceKey(): string {
  return JSON.stringify({ ...audioConstraints(), device: savedDevices().audio ?? "" });
}
// Every connection carries the same slots in the same order on both ends, so a
// track's slot says what it is: the mic, the camera or a shared screen.
const SLOTS = ["audio", "video", "video"] as const;
const SLOT_KIND: Record<number, VideoKind> = { 1: "camera", 2: "screen" };
const CAMERA_SLOT = 1;
const SCREEN_SLOT = 2;

const PREFS_KEY = "spacialMeetCallPrefs";

/** Whether your microphone was on last time. The camera is not remembered: every call starts without it. */
function micPreference() {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}").mic !== false;
  } catch {
    return true;
  }
}

function saveMicPreference(mic: boolean) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ mic }));
  } catch {}
}

const EMPTY: CallSnapshot = {
  incoming: null,
  outgoing: null,
  peers: [],
  meetingPeers: [],
  stage: EMPTY_STAGE,
  invite: null,
  notice: null,
  alone: true,
  meetingLink: null,
  localStream: null,
  screenStream: null,
  micEnabled: true,
  cameraEnabled: false,
  speakerEnabled: true,
  meeting: null,
  error: null,
  outcome: null,
  cameraRested: false,
  talkingMuted: false,
};

const MIC_ON = typeof window === "undefined" ? true : micPreference();

/**
 * Some browsers have no WebRTC at all (Safari in Lockdown Mode, some in-app
 * browsers): calls and meetings say so instead of failing.
 */
const canCall = () => typeof RTCPeerConnection !== "undefined";

function removeCamera(stream: MediaStream | null) {
  stream?.getVideoTracks().forEach((track) => {
    stream.removeTrack(track);
    track.stop();
  });
}

/**
 * A call is two people, on one WebRTC connection through the TURN relay (see
 * RELAY_ONLY), over UDP unless the network blocks it (widenRelay), with the
 * voice sent redundantly so a lost packet isn't heard (preferRedundantAudio)
 * and only while there is something to hear (dtxDescription), with the noise
 * taken out first (removeNoise). It starts with voice, and the camera and a shared screen are
 * there to switch on, never on by themselves. One side offers and the other
 * answers, so two offers never cross. The connection carries a fixed mic,
 * camera and screen slot, and switching any of them swaps what is in the slot
 * instead of renegotiating.
 *
 * Three or more people is a meeting: the room's, through the SFU (SfuMeeting),
 * with only the speakers' video received (meetingStage) and your talking
 * reported so everyone can see who speaks (VoiceActivity).
 */
/** Whether no video of the call is on screen: the tab hidden, and no picture-in-picture window of it open. */
const videoHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden" && !pip.container;

export class CallManager {
  private ws: RoomSocket | null = null;
  private peers = new Map<string, PeerEntry>();
  private sfu: SfuMeeting | null = null;
  /** Calls waiting for the other person back on the floor (leftFloor), by their id. */
  private returning = new Map<string, ReturnType<typeof setTimeout>>();
  /**
   * The meeting's connection, made while you look at a meeting you can join
   * (getReady), with your microphone open: joining then only has to take the
   * others' voices, and they hear you as soon as you're in.
   */
  private ready: SfuMeeting | null = null;
  /** How many screens are getting you ready to join; the connection goes a moment after the last one closes. */
  private readyHolds = 0;
  /** How many of them want your microphone open too (the meeting's own page does; a ringing invitation doesn't). */
  private readyMics = 0;
  private readyTimer?: ReturnType<typeof setTimeout>;
  private readyFrame = 0;
  private releaseInviteReady: (() => void) | null = null;
  /** The place is past its meeting hours: meetings are voice only (docs/pricing.md). */
  private videoPaused = false;
  private local: MediaStream | null = null;
  /** The microphone with its noise removed (removeNoise), which `local` carries in its place; stopping it stops the microphone. */
  private cleanVoice: CleanVoice | null = null;
  /** The microphone itself, as the browser gave it: watched for being unplugged (followMicrophone). */
  private microphone: MediaStreamTrack | null = null;
  /** Counts the call's media let go (releaseMedia): what was asked for in one (a screen picked) isn't for the next. */
  private mediaSession = 0;
  /** When the meeting's media was last found lost and joined again, and the next try waiting out the pause (recoverMeeting). */
  private meetingLostAt = 0;
  private recoverTimer?: ReturnType<typeof setTimeout>;
  /** The microphone being opened, so a call and a meeting starting together share one. */
  private opening: Promise<boolean> | null = null;
  /** Whether you last asked for your camera on: one that opens after you said off, or after the call ended, stops again. */
  private cameraWanted = false;
  /** Voice settings being applied to an open call, one change after another. */
  private voiceChange: Promise<void> = Promise.resolve();
  private voiceApplied = "";
  private screen: MediaStream | null = null;
  private incoming: { id: string; name: string } | null = null;
  private outgoing: { id: string; name: string } | null = null;
  /**
   * The call's connection, set up while it rings, on both ends: by the time
   * someone answers it is usually up, and only the voices are left to start.
   * Nothing is sent on it until then. Measured before this: 1–13 s from
   * answering to hearing each other, while the call already showed.
   */
  private ringPeer: PeerEntry | null = null;
  /**
   * Two people who called each other at once (crossedCall): the call that's
   * going ahead, still shown as calling until it can be heard, so it goes
   * straight from "Calling" to talking. Cleared when it's live, ends, or after
   * CROSSED_SHOW_MS whatever happens.
   */
  private joining: { id: string; name: string; timer: ReturnType<typeof setTimeout> } | null = null;
  /** Someone whose call crossed ours, and ours went ahead (crossedCall): their answer joins us as above. */
  private crossed: string | null = null;
  private micEnabled = MIC_ON;
  private cameraEnabled = false;
  /** The camera, chosen before joining (the Meetings page, as Meet asks): on for the next meeting you go into. */
  private cameraOnJoin = false;
  /** The join screen's camera, already open (lendCamera), and the one joining took over from it. */
  private lentCamera: MediaStreamTrack | null = null;
  private tookCamera: MediaStreamTrack | null = null;
  private meeting: string | null = null;
  private joiningFrom: MeetingFrom | "started" | null = null;
  /** The meeting last asked to join, so a refusal can be told from one about the meeting you're in. */
  private askedMeeting: string | null = null;
  private stage: Stage = EMPTY_STAGE;
  /** How many views are looking at the meeting in full, by how (lookAt): the Meetings page, and a board's column. */
  private lookers = { stage: 0, board: 0, boardChat: 0 };
  private selfId: string | null = null;
  private stageTimer?: ReturnType<typeof setTimeout>;
  /** What the room was last told about our call on the floor (reportCall). */
  private callReport = "";
  /** When anyone on our call or in our meeting last talked, and the timer that listens (watchQuiet). */
  private heardAt = 0;
  private quietTimer?: ReturnType<typeof setInterval>;
  /** Each call's sound energy so far, per stats report, to tell talk from silence. */
  private energy = new Map<string, number>();
  private cameraRested = false;
  private talkingMuted = false;
  private mutedHintAt = 0;
  private mutedHintTimer?: ReturnType<typeof setTimeout>;
  /** A copy of the microphone listened to while it is off (watchMuted), and the microphone it copies. */
  private mutedCopy: MediaStreamTrack | null = null;
  private mutedSource: MediaStreamTrack | null = null;
  // A second of loud within two before it says anything: real talk, not a bark or a burst of typing.
  private readonly mutedVoice = new VoiceActivity((talking) => talking && this.hintMuted(), { stopAfterMs: 1500, onsetMs: 1000 });
  private restedTimer?: ReturnType<typeof setTimeout>;
  private stageMode: StageMode = "mini";
  /** Fewer grid cards than fit, while the meeting's chat is open beside it (setGridMost). */
  private gridMost: number | undefined;
  /** Of several screens shared, the one you chose to see big (pickScreen): whose. */
  private screenPick: string | null = null;
  private invitation: MeetingInvite | null = null;
  private inviteTimer?: ReturnType<typeof setTimeout>;
  private notice: MeetingNotice | null = null;
  private noticeTimer?: ReturnType<typeof setTimeout>;
  private readonly voice = new VoiceActivity((on) => this.ws?.send({ t: "speaking", on }));
  private error: CallError | null = null;
  private outcome: CallOutcome | null = null;
  private outcomeTimer?: ReturnType<typeof setTimeout>;
  private ringTimer?: ReturnType<typeof setTimeout>;
  /** Cloudflare TURN credentials, fetched on the floor; empty until they arrive. */
  private iceServers: RTCIceServer[] = [];
  /** The meeting being joined again with its media carried on (resume), and the later look at who came back. */
  private resuming: string | null = null;
  private resumeTimer?: ReturnType<typeof setTimeout>;
  private focus: Focus | null = null;
  private iceTimer?: ReturnType<typeof setTimeout>;
  private listeners = new Set<() => void>();
  private snap: CallSnapshot = {
    ...EMPTY,
    micEnabled: MIC_ON,
    speakerEnabled: !isSpeakerMuted(),
  };

  constructor() {
    onSpeakerChange(() => this.emit());
    // What you have on, told again now and then on a call or in a meeting: a change sent while the room was
    // restarting (a deploy drops every socket) or the other end was reconnecting is otherwise lost, and they'd
    // go on seeing you muted while you talk. A few bytes every half minute.
    if (typeof window !== "undefined") {
      setInterval(() => {
        if (this.peers.size || this.sfu) this.shareMedia();
      }, MEDIA_RESEND_MS);
    }
    // Who is in the meeting and who is talking change whose video is worth receiving; the meeting hours don't.
    let seen = meetingsState();
    subscribeMeetings(() => {
      const now = meetingsState();
      const moved = now.meetings !== seen.meetings || now.spokeAt !== seen.spokeAt;
      seen = now;
      if (moved && this.sfu) this.refreshStage();
    });
    // A phone turned sideways, or a window resized past the phone width.
    if (typeof window !== "undefined") {
      window.matchMedia("(max-width: 767px)").addEventListener("change", () => this.viewChanged());
      // A tab in the background shows nothing, so it receives no video: in a
      // meeting the SFU stops sending it, on a call the other side pauses theirs.
      document.addEventListener("visibilitychange", () => {
        this.viewChanged();
        this.emit();
      });
      // The call's own window (picture in picture) shows video with the tab hidden: opening or closing it counts too.
      pip.subscribe(() => {
        this.viewChanged();
        this.reportCall();
      });
      // Voice settings reach the call that is already open, not only the next.
      onPrefsChange(() => this.queueVoice(() => this.applyVoicePrefs()));
      // So does a microphone or camera picked in settings.
      onDevicesChange(() => {
        this.queueVoice(() => this.applyVoicePrefs());
        // In the same line as the microphone's changes: two at once each took the camera the other had already replaced.
        this.queueVoice(() => this.switchCamera());
      });
      // Headphones plugged in or taken out: the microphone follows the system's default.
      navigator.mediaDevices?.addEventListener?.("devicechange", () => this.queueVoice(() => this.followMicrophone()));
    }
  }

  attach(ws: RoomSocket) {
    this.ws = ws;
    void this.loadIceServers();
  }

  detach() {
    this.leaveMeeting(false);
    this.hangUp();
    this.dismissInvite();
    this.dismissNotice();
    // Off the floor, nothing is getting ready to join: the room has gone with the socket.
    this.takeReady()?.close();
    this.releaseIfIdle();
    clearTimeout(this.iceTimer);
    this.ws = null;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snap;

  getServerSnapshot = () => EMPTY;

  isPeer(id: string) {
    return this.peers.has(id);
  }

  /** Calls someone, with voice. A call is two people: a third makes it a meeting (startMeeting). `from`: where Talk was pressed, for analytics. */
  invite(id: string, name: string, from: CallFrom) {
    if (this.busy() || this.peers.size || !this.ws) return;
    track("call_asked", { from });
    did("hello");
    if (!this.callsWork()) return;

    this.error = null;
    this.outcome = null;
    this.outgoing = { id, name };
    this.prepareVoice();
    loopSound("ring");

    this.send("invite", id);
    // And in your direct messages with them, where it stays once this has rung out.
    chat.askedToTalk(id);
    // The connection while it rings; your microphone opens now too (you're the one calling), but
    // goes on the connection only when they answer.
    this.ringPeer = this.buildPeer(id, name, true);
    void this.openMedia();
    this.ring(() => {
      this.tell({ id, name, kind: "unanswered" });
      this.cancel();
    });
    this.emit();
  }

  async accept() {
    const call = this.incoming;
    if (!call) return;
    if (!this.callsWork()) return this.decline();

    this.stopRinging();
    this.incoming = null;
    track("call_answered", { answer: "accepted" });

    this.answered(call.id, call.name, false);
    // `early`: this end takes the offer made while it rang (an older app doesn't, and is offered again).
    this.send("accept", call.id, { early: true });
    this.emit();

    await this.startCall(call.id);
  }

  /** Answered: the connection made while it rang becomes the call's (or a fresh one, if there wasn't one). */
  private answered(id: string, name: string, offerer: boolean, early = true): PeerEntry {
    const ringing = this.ringPeer?.id === id ? this.ringPeer : null;
    this.ringPeer = null;
    if (!ringing) {
      const peer = this.createPeer(id, name, offerer);
      peer.since = Date.now();
      return peer;
    }
    ringing.since = Date.now();
    this.peers.set(id, ringing);
    // The other end is an older app, which didn't take our offer while it
    // rang: offered again, from scratch, now that it will. (Its answer can't
    // be told from one still on its way: answered at once, the new app's was.)
    if (offerer && !early) void this.offerAgain(ringing);
    this.updateLive(ringing);
    return ringing;
  }

  /** Drops an offer that went unanswered and makes a new one, with new candidates. */
  private async offerAgain(peer: PeerEntry) {
    const pc = peer.pc;
    if (!pc) return;
    try {
      if (pc.signalingState === "have-local-offer") await pc.setLocalDescription({ type: "rollback" });
      pc.restartIce();
    } catch {
      this.error = "connection";
      this.emit();
    }
  }

  /** The ring ended without a call: its connection goes, and a microphone opened for it. */
  private dropRing(id?: string) {
    const peer = this.ringPeer;
    if (!peer || (id && peer.id !== id)) return;
    this.ringPeer = null;
    this.disposePeer(peer);
    this.releaseIfIdle();
  }

  /** A connection's timers, the connection itself and what it received. */
  private disposePeer(peer: PeerEntry) {
    clearTimeout(peer.fallback);
    clearTimeout(peer.heardTimer);
    peer.pc?.close();
    peer.stream.getTracks().forEach((track) => track.stop());
  }

  /** Turns the ring down; left to ring out, it counts as missed on both ends. */
  decline(reason: "declined" | "missed" = "declined") {
    if (!this.incoming) return;
    this.stopRinging();
    this.dropRing(this.incoming.id);
    this.send("decline", this.incoming.id, { reason });
    track("call_answered", { answer: reason });
    if (reason === "missed") this.tell({ ...this.incoming, kind: "missed" });
    this.incoming = null;
    this.emit();
  }

  dismissOutcome() {
    clearTimeout(this.outcomeTimer);
    this.outcome = null;
    this.emit();
  }

  private tell(outcome: CallOutcome) {
    // What became of a call you made (one you missed is told by call_answered).
    if (outcome.kind !== "missed") track("call_not_answered", { why: outcome.kind });
    clearTimeout(this.outcomeTimer);
    this.outcome = outcome;
    this.outcomeTimer = setTimeout(() => this.dismissOutcome(), outcome.kind === "missed" ? 9000 : 3500);
  }

  cancel() {
    // A crossed call still showing as calling: it's already connecting, so it ends.
    if (!this.outgoing && this.joining) return this.hangUp(this.joining.id);
    if (!this.outgoing) return;
    this.send("end", this.outgoing.id);
    this.cancelOutgoing();
  }

  hangUp(id?: string) {
    const targets = id ? [id] : [...this.peers.keys()];
    targets.forEach((peerId) => {
      this.send("end", peerId);
      this.closePeer(peerId);
    });
    if (!id) {
      this.cancel();
      this.decline();
    }
    this.emit();
  }

  /**
   * Someone left the floor. A ring with them ends; a call with them waits a
   * moment for them to come back (backOnFloor), as when their connection to
   * the room dropped, and ends if they don't.
   */
  leftFloor(id: string) {
    if (!this.peers.has(id)) return this.dropPeer(id);
    clearTimeout(this.returning.get(id));
    this.returning.set(
      id,
      setTimeout(() => {
        this.returning.delete(id);
        this.dropPeer(id);
      }, RETURN_GRACE_MS),
    );
  }

  /** Back on the floor: a call waiting for them goes on, and they're told again what you have on (they missed it while away). */
  backOnFloor(id: string) {
    clearTimeout(this.returning.get(id));
    this.returning.delete(id);
    const peer = this.peers.get(id);
    if (peer) this.retell(peer);
  }

  /** What we have on and what we want of theirs, told again: either may have been lost while one of us was away. */
  private retell(peer: PeerEntry, back = false) {
    this.shareMedia(peer, back);
    peer.asked = undefined;
    this.shareQuality();
  }

  /**
   * Who's on the floor, as the room says after a reconnect: a call waiting for
   * someone who's there goes on, and one with someone who isn't (they left
   * while we were away) waits a moment for them, as if we'd seen them go.
   */
  onFloorNow(ids: ReadonlySet<string>) {
    for (const id of [...this.returning.keys()]) if (ids.has(id)) this.backOnFloor(id);
    // Back ourselves: what we changed while away may not have reached them, nor theirs us: both told again.
    for (const [id, peer] of this.peers) if (ids.has(id)) this.retell(peer, true);
    for (const id of [...this.peers.keys()]) if (!ids.has(id) && !this.returning.has(id)) this.leftFloor(id);
  }

  dropPeer(id: string) {
    if (this.incoming?.id === id) {
      // They gave up before we answered.
      this.stopRinging();
      this.tell({ ...this.incoming, kind: "missed" });
      this.incoming = null;
    }
    if (this.outgoing?.id === id) this.cancelOutgoing();
    this.dropRing(id);
    this.closePeer(id);
    this.sfu?.removeMember(id);
    this.emit();
  }

  handleCall({ kind, from, fromName, data }: CallMessage) {
    if (!from) return;
    const payload = (data ?? {}) as Record<string, unknown>;

    switch (kind) {
      case "invite":
        this.onInvite(from, fromName);
        break;
      case "accept":
        void this.onAccept(from, payload.early === true);
        break;
      case "decline":
        if (this.outgoing?.id === from) {
          const kind = payload.reason === "busy" ? "busy" : payload.reason === "missed" ? "unanswered" : "declined";
          this.tell({ ...this.outgoing, kind });
          this.cancelOutgoing();
        }
        break;
      case "signal":
        void this.onSignal(from, payload.signal as Signal);
        break;
      case "end":
        this.dropPeer(from);
        break;
    }
  }

  /** What the room says about meetings: yours through the SFU, everyone's for the lists. */
  handleMeeting(message: MeetingMessage) {
    switch (message.t) {
      case "meeting_joined":
        this.askedMeeting = null;
        void this.enterMeeting(message.meeting, message.members);
        break;
      case "meeting_member_joined":
        if (!this.sfu) break;
        this.sfu.addMembers([message]);
        peak("meeting", "most_people", this.sfu.size);
        break;
      case "meeting_member_left":
        this.sfu?.removeMember(message.id);
        break;
      case "meetings":
        setMeetings(message.meetings);
        // An invitation to a meeting that has since ended goes with it.
        if (this.invitation && !message.meetings.some((meeting) => meeting.id === this.invitation?.meeting)) this.dismissInvite();
        break;
      case "speaking":
        setSpeaking(message.id, message.on);
        break;
      case "meeting_invited":
        this.onMeetingInvite(message);
        break;
      case "meeting_error":
        if (message.code === "not_found") {
          // Coming back to one that ended meanwhile (welcomed): out of it here too. A move to
          // another that ended leaves you where you are: the room checks before it moves you.
          const asked = this.askedMeeting ?? "";
          if (this.meeting && this.meeting === asked) this.leaveMeeting(false);
          this.tellMeeting({ kind: "ended", meeting: asked });
        }
        break;
      case "sfu":
        (this.sfu ?? this.ready)?.handle(message);
        break;
    }
  }

  private meetingMembers() {
    return meetingsState().meetings.find((one) => one.id === this.meeting)?.members ?? [];
  }

  currentMeeting(): string | null {
    return this.meeting;
  }

  /**
   * Joins a meeting: the room answers with `meeting_joined`, which opens the
   * media and walks you into the meeting room. A one-to-one call ends first.
   */
  joinMeeting(id: string, from: MeetingFrom) {
    if (!this.ws || this.meeting === id || !this.callsWork()) return;
    this.joiningFrom = from;
    this.dismissInvite();
    if (this.peers.size) this.hangUp();
    this.prepareVoice();
    this.join(id);
  }

  private join(meeting: string) {
    this.askedMeeting = meeting;
    this.ws?.send({ t: "meeting_join", meeting });
  }

  /** Back into the meeting you are in, as a move: the same microphone, camera and screen, no sounds. */
  private rejoin(meeting: string) {
    this.cameraOnJoin = this.cameraEnabled;
    this.join(meeting);
  }

  /** Starts a meeting of your own, asking these people in: a call becoming a meeting asks its other half. */
  startMeeting(name: string, invite: string[] = [], from: "new" | "call" | "person" = "new") {
    if (!this.ws || !this.callsWork()) return;
    const everyone = new Set([...invite, ...this.peers.keys()]);
    track("meeting_started", { from, invited: everyone.size, named: !!name });
    this.joiningFrom = "started";
    if (this.peers.size) this.hangUp();
    this.ws.send({ t: "meeting_start", name, invite: [...everyone] });
  }

  inviteToMeeting(ids: string[]) {
    if (!this.meeting || !ids.length) return;
    track("meeting_invite_sent", { people: ids.length });
    note("meeting", "invited_more", true);
    this.ws?.send({ t: "meeting_invite", to: ids });
  }

  acceptInvite() {
    const invitation = this.invitation;
    if (invitation) this.joinMeeting(invitation.meeting, "invite");
  }

  dismissInvite() {
    clearTimeout(this.inviteTimer);
    this.releaseInviteReady?.();
    this.releaseInviteReady = null;
    if (!this.invitation) return;
    this.invitation = null;
    stopSound("ring");
    this.emit();
  }

  dismissNotice() {
    clearTimeout(this.noticeTimer);
    this.notice = null;
    this.emit();
  }

  /** Walked out of the meeting room while in a meeting: that is leaving it. */
  walkedOut() {
    const meeting = this.meeting;
    if (!meeting) return;
    this.leaveMeeting();
    this.tellMeeting({ kind: "walked_out", meeting });
  }

  /** Out of your meeting: the room is told unless it already let you go. */
  leaveMeeting(tell = true) {
    if (!this.meeting) return;
    if (tell) this.ws?.send({ t: "meeting_leave" });
    this.meeting = null;
    this.closeSfu();
    this.gridMost = undefined;
    meetingChat.left();
    this.releaseMedia();
    playSound("end");
    this.emit();
  }

  /**
   * The room welcomed us, arriving or back after a reconnect. Back, the room
   * has told everyone we left: rings with us ended, and a call with us waits
   * for us a moment (leftFloor), so ours goes on. It knows nothing of our
   * meeting, so we rejoin it (the main one always is), and the meeting's media
   * carries on: its SFU sessions are ours, and the room is only told again
   * what we have.
   */
  welcomed(selfId: string) {
    this.selfId = selfId;
    // A ring is the room's to carry, and it lost it with the connection: it ends. A call
    // that was answered runs between the two of you and goes on (RETURN_GRACE_MS).
    this.cancel();
    this.decline();
    this.callReport = "";
    this.reportCall();
    // A connection made ready on the old socket: the room is told of it again.
    this.ready?.resume([]);
    const meeting = this.meeting;
    if (!meeting) return;
    // Asked back in whether or not the list has it (a restarted room keeps its meetings unlisted a moment): one
    // that's gone says so (meeting_error), and ends here.
    if (this.sfu?.resumable) {
      this.resuming = meeting;
      this.join(meeting);
      return;
    }
    // Back in as a move, the way a lost media connection comes back
    // (recoverMeeting): the same microphone, camera and shared screen, no
    // sounds, only the meeting's connection new. Left and joined afresh, a
    // room that restarted mid-meeting (it drops every socket at once) turned
    // off everyone's screen and camera and played its leave and join sounds.
    this.closeSfu();
    this.rejoin(meeting);
  }

  setStageMode(mode: Exclude<StageMode, "hidden">) {
    if (mode === this.stageMode) return;
    this.stageMode = mode;
    this.refreshStage();
  }

  /**
   * The meeting looked at in full: on the Meetings page (`stage`), or in the
   * column beside a board (`board`, or `boardChat` with the meeting's chat
   * open there), each with its cards' video while any is open; a board over
   * the page wins (the page is under it, out of sight);
   * the card over the floor once neither is. Returns the letting go.
   */
  lookAt(how: "stage" | "board" | "boardChat"): () => void {
    this.lookers[how]++;
    this.setStageMode(this.lookingMode());
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.lookers[how] = Math.max(0, this.lookers[how] - 1);
      this.setStageMode(this.lookingMode());
    };
  }

  private lookingMode(): Exclude<StageMode, "hidden"> {
    return this.lookers.boardChat ? "boardChat" : this.lookers.board ? "board" : this.lookers.stage ? "stage" : "mini";
  }

  /** Fewer cards in the grid while something takes room beside it (the meeting's chat); undefined for all that fit. */
  setGridMost(most: number | undefined) {
    if (most === this.gridMost) return;
    this.gridMost = most;
    this.refreshStage();
  }

  /** Said in the meeting's chat: it shows once the room has it (meetingChat). */
  say(text: string) {
    const clean = text.trim();
    if (!this.meeting || !clean) return;
    this.ws?.send({ t: "meeting_say", text: clean.slice(0, MEETING_CHAT_MAX) });
    note("meeting", "chatted", true);
    track("meeting_message_sent", { length: clean.length, people_here: (this.sfu?.size ?? 0) + 1 });
  }

  /** A reaction over everyone's stage in the meeting, yours included. */
  react(emoji: MeetingReaction) {
    if (!this.meeting) return;
    this.ws?.send({ t: "meeting_react", emoji });
    note("meeting", "reacted", true);
    track("meeting_reaction_sent", { emoji, people_here: (this.sfu?.size ?? 0) + 1 });
  }

  /** Of several screens being shared, shows this one big (by whose it is); it holds until that share ends. */
  pickScreen(id: string) {
    if (this.screenPick === id) return;
    this.screenPick = id;
    note("meeting", "picked_screen", true);
    this.refreshStage();
    this.emit();
  }

  setVideoPaused(paused: boolean) {
    if (this.videoPaused === paused) return;
    this.videoPaused = paused;
    // The meeting hours ran out while you're in one: video stops for everyone, voice carries on.
    if (paused && this.meeting) track("plan_limit_seen", { limit: "meeting_hours" });
    this.sfu?.pauseVideo(paused);
    this.emit();
  }

  /** Whether the stage changed. */
  private refreshStage(): boolean {
    const sfu = this.sfu;
    if (!sfu) return false;
    const hidden = videoHidden();
    // On a phone the stage is the phone's own, and a board's strip shows no video at all.
    const small = screenTooSmallForDetail();
    const mode: StageMode = hidden || ((this.stageMode === "board" || this.stageMode === "boardChat") && small) ? "hidden" : this.stageMode === "stage" && small ? "phone" : this.stageMode;
    const { spokeAt } = meetingsState();
    const members = this.meetingMembers();
    const speaking = new Set(members.filter((member) => member.speaking).map((member) => member.id));
    // Everyone the room says is in the meeting, whether or not their media has arrived yet,
    // in the order they came; the SFU says what each of them is sending.
    const media = new Map(sfu.peerList.map((peer) => [peer.id, peer]));
    const people = this.selfId
      ? [...members]
          .filter((member) => member.id !== this.selfId)
          .sort((a, b) => a.since - b.since)
          .map((member) => ({ id: member.id, cameraOn: !!media.get(member.id)?.cameraOn, screen: !!media.get(member.id)?.screen }))
      : sfu.peerList;
    // A pick ends with its share: someone sharing again later is a new share, and takes the stage as one.
    if (this.screenPick && !people.some((peer) => peer.id === this.screenPick && peer.screen)) this.screenPick = null;
    const stage = chooseStage({ peers: people, speaking, spokeAt, mode, previous: this.stage, screenPick: this.screenPick, gridMost: this.gridMost });
    // A change of speaker waiting out its pause: look again then, if nothing else does first.
    clearTimeout(this.stageTimer);
    if (stage.recheckIn !== null) this.stageTimer = setTimeout(() => this.refreshStage(), stage.recheckIn);
    if (sameStage(stage, this.stage)) return false;
    this.stage = stage;
    sfu.want(stage.videos);
    this.emit();
    return true;
  }

  private onMeetingInvite(invite: MeetingInvite) {
    if (this.meeting === invite.meeting || this.incoming || this.outgoing) return;
    this.invitation = invite;
    // Connected while it rings, so taking it up is quick; your microphone stays closed until you do.
    this.releaseInviteReady?.();
    this.releaseInviteReady = this.getReady(false);
    clearTimeout(this.inviteTimer);
    this.inviteTimer = setTimeout(() => this.dismissInvite(), INVITE_TIMEOUT);
    loopSound("ring");
    this.emit();
  }

  private tellMeeting(notice: MeetingNotice) {
    clearTimeout(this.noticeTimer);
    this.notice = notice;
    this.noticeTimer = setTimeout(() => this.dismissNotice(), 8000);
    this.emit();
  }

  /**
   * The card someone enlarged. Only that one is worth sending in high quality,
   * and on a phone only a screen (its text has to be read), so everything else
   * stays low.
   */
  setFocus(focus: Focus | null) {
    if (focus?.id === this.focus?.id && focus?.kind === this.focus?.kind) return;
    this.focus = focus;
    this.shareQuality();
  }

  /** How much of the call's or meeting's video can be seen changed: what's received follows. */
  private viewChanged() {
    this.refreshStage();
    this.shareQuality();
  }

  private shareQuality() {
    const wanted = (id: string, kind: VideoKind): VideoQuality =>
      this.focus?.id === id && this.focus.kind === kind && (kind === "screen" || !screenTooSmallForDetail()) ? "high" : "low";

    const paused = videoHidden();
    this.peers.forEach((peer) => {
      const want: Wants = {
        camera: wanted(peer.id, "camera"),
        screen: wanted(peer.id, "screen"),
        paused,
      };
      const asked = `${want.camera}${want.screen}${paused}`;
      if (!peer.pc || peer.asked === asked) return;
      peer.asked = asked;
      this.send("signal", peer.id, { signal: { want } });
    });
  }

  private where(): "meeting" | "call" | "floor" {
    return this.meeting ? "meeting" : this.peers.size ? "call" : "floor";
  }

  setMic(enabled: boolean) {
    if (enabled !== this.micEnabled) track("mic_toggled", { on: enabled, where: this.where() });
    this.micEnabled = enabled;
    this.local?.getAudioTracks().forEach((track) => (track.enabled = enabled));
    saveMicPreference(enabled);
    if (enabled) this.openReadyMic();
    // Turned on in a call that lost its microphone (unplugged with nothing to take its place): try again now.
    if (enabled && this.local && !this.local.getAudioTracks().some((track) => track.readyState === "live")) this.queueVoice(() => this.applyVoicePrefs(true));
    this.shareMedia();
    this.listenForVoice();
    this.emit();
  }

  /**
   * While your microphone is off on a call or in a meeting, a copy of it is
   * listened to on this device, and talking into it is pointed out
   * (MicMutedHint). Nothing of it is sent.
   */
  private watchMuted() {
    const microphone = this.microphone;
    const watch = !!this.local && !this.micEnabled && !!microphone && microphone.readyState === "live";
    if (watch && this.mutedSource === microphone) return;
    this.mutedVoice.stop();
    this.mutedCopy?.stop();
    this.mutedCopy = null;
    this.mutedSource = null;
    if (!watch || !microphone) return this.clearMutedHint();
    const copy = microphone.clone();
    copy.enabled = true;
    this.mutedCopy = copy;
    this.mutedSource = microphone;
    this.mutedVoice.listen(copy);
  }

  /** Said for 5 s, at most once in 20 s: a reminder, not a nag. */
  private hintMuted() {
    if (this.micEnabled || Date.now() - this.mutedHintAt < 20_000) return;
    this.mutedHintAt = Date.now();
    this.talkingMuted = true;
    clearTimeout(this.mutedHintTimer);
    this.mutedHintTimer = setTimeout(() => this.clearMutedHint(), 5000);
    this.emit();
  }

  private clearMutedHint() {
    clearTimeout(this.mutedHintTimer);
    if (!this.talkingMuted) return;
    this.talkingMuted = false;
    this.emit();
  }

  private listenForVoice() {
    const track = this.meeting && this.micEnabled && this.sfu && !this.sfu.alone ? (this.local?.getAudioTracks()[0] ?? null) : null;
    this.voice.listen(track);
    this.watchMuted();
  }

  setCameraOnJoin(on: boolean) {
    this.cameraOnJoin = on;
  }

  /**
   * The join screen's camera, open while you get ready: joining takes it over
   * instead of opening the camera a second time (some cameras can't be open
   * twice). Whether joining took this track, so the screen leaves it running.
   */
  lendCamera(track: MediaStreamTrack | null) {
    this.lentCamera = track;
  }

  ownsCamera(track: MediaStreamTrack): boolean {
    return this.tookCamera === track;
  }

  /** `auto` when it's switched off for you (unplugged, resting in a quiet meeting): not counted as a toggle. */
  async setCamera(enabled: boolean, auto = false) {
    if (!this.local) return;
    if (!auto && enabled !== this.cameraEnabled) track("camera_toggled", { on: enabled, where: this.where() });
    this.cameraWanted = enabled;
    if (enabled) this.clearRested();
    if (enabled && !this.local.getVideoTracks().length) {
      if (!(await this.addCamera())) return this.emit();
    } else if (!enabled) removeCamera(this.local);

    this.cameraEnabled = enabled;
    if (enabled) note(this.meeting ? "meeting" : "call", "camera", true);
    this.shareTracks();
  }

  /**
   * Shares a screen, window or tab with everyone on the call. The browser's own
   * "Stop sharing" ends it too, and so does leaving the call.
   */
  async setScreen(enabled: boolean) {
    if (!enabled) return this.stopScreen();
    if (this.screen || !navigator.mediaDevices?.getDisplayMedia) return;
    // The call (or meeting) it's for: its media session, which a call ending lets go and the next one opens afresh.
    const session = this.mediaSession;

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia(SCREEN_SHARE);
    } catch {
      return; // the picker was dismissed
    }

    // Picked after that call ended (and another began, perhaps): it's shared with nobody.
    if (this.screen || !this.local || this.mediaSession !== session || !(this.peers.size || this.meeting)) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    const track = stream.getVideoTracks()[0];
    track.contentHint = "detail";
    track.addEventListener("ended", () => this.stopScreen());
    this.screen = stream;
    note(this.meeting ? "meeting" : "call", "screen_shared", true);
    report("screen_share_started", { where: this.where() });
    this.sfu?.setScreen(stream);
    this.shareTracks();
  }

  private stopScreen() {
    if (!this.screen) return;
    this.screen.getTracks().forEach((track) => track.stop());
    this.screen = null;
    this.sfu?.setScreen(null);
    this.shareTracks();
  }

  setSpeaker(enabled: boolean) {
    track("sound_toggled", { on: enabled, where: this.where() });
    setSpeakerMuted(!enabled);
  }

  clearError() {
    this.error = null;
    this.emit();
  }

  /** The room let you into a meeting: media opens, and your character walks into the meeting room. */
  private async enterMeeting(id: string, members: MeetingMember[]) {
    const resuming = this.resuming === id && this.meeting === id ? this.sfu : null;
    this.resuming = null;
    if (resuming) {
      resuming.resume(members);
      clearTimeout(this.resumeTimer);
      this.resumeTimer = setTimeout(() => {
        if (this.sfu === resuming) resuming.keepOnly(new Set(this.meetingMembers().map((member) => member.id)));
      }, RESUME_GRACE_MS);
      this.refreshStage();
      this.emit();
      return;
    }
    const moving = this.meeting !== null;
    const withCamera = this.cameraOnJoin && !this.videoPaused;
    this.cameraOnJoin = false;
    // Taken now, before the join screen goes and stops it.
    const lent = withCamera && this.lentCamera?.readyState === "live" ? this.lentCamera : null;
    this.lentCamera = null;
    this.tookCamera = lent;
    this.hangUp();
    this.closeSfu();
    this.meeting = id;
    this.error = null;
    this.dismissInvite();
    this.dismissNotice();
    // Connected ahead while you got ready, or connecting now. Ready straight
    // away, so it hears who is already sharing while media opens.
    // One that has since failed is dropped first, so the room forgets it before the new one publishes.
    const ready = this.takeReady();
    const usable = !!ready && !moving && ready.usable;
    if (ready && !usable) ready.close();
    const sfu = usable ? ready! : this.newSfu();
    this.sfu = sfu;
    sfu.pauseVideo(this.videoPaused);
    sfu.addMembers(members);
    if (!moving) {
      playSound("connect");
      const from = this.joiningFrom ?? "elsewhere";
      track("meeting_joined", { people_here: members.length, from });
      // Joined past the meeting hours: voice only.
      if (this.videoPaused) track("plan_limit_seen", { limit: "meeting_hours" });
      // And how it went, told as you leave (releaseMedia): how long, how many, camera, screen.
      begin("meeting", { from, people_here: members.length, most_people: members.length, camera: withCamera, screen_shared: false });
    }
    this.joiningFrom = null;
    window.dispatchEvent(new Event(WALK_TO_MEETING_EVENT));
    this.emit();

    // The connection to the SFU opens now, its slots filled once the microphone is open.
    sfu.publishLocal(this.local, this.flags(), !!this.local);
    // Back in after a dropped connection with a screen shared: shared again on the new one.
    if (this.screen) sfu.setScreen(this.screen);
    const opened = await this.openMedia();
    if (this.sfu !== sfu || !opened) lent?.stop();
    if (this.sfu !== sfu) return;
    this.cameraWanted = withCamera;
    if (opened && withCamera && (await this.addCamera(lent))) {
      if (this.sfu !== sfu) return;
      this.cameraEnabled = true;
    }
    sfu.updateLocal(opened ? this.local : null, this.flags());
    this.listenForVoice();
    this.refreshStage();
    this.emit();
  }

  /** The meeting's connection and what it showed go; the meeting itself (this.meeting) is the caller's to change. */
  private closeSfu() {
    this.voice.stop();
    this.sfu?.close();
    this.sfu = null;
    clearTimeout(this.stageTimer);
    clearTimeout(this.recoverTimer);
    clearTimeout(this.resumeTimer);
    this.resuming = null;
    this.stage = EMPTY_STAGE;
    this.screenPick = null;
  }

  /** A meeting's connection to the SFU, joined or getting ready to (getReady). */
  private newSfu(): SfuMeeting {
    const send = (message: SfuClientMessage) => this.ws?.send({ t: "sfu", ...message });
    const changed = () => {
      if (this.sfu !== sfu) return;
      this.listenForVoice();
      if (!this.refreshStage()) this.emit();
    };
    const lost = () => {
      if (this.sfu === sfu) this.recoverMeeting(sfu);
      // Lost before joining: joining makes a new one.
      else if (this.ready === sfu) this.dropReady();
    };
    const sfu: SfuMeeting = new SfuMeeting(send, changed, this.iceServers, lost, () => this.ws?.origin?.replace(/^ws/, "http") ?? null);
    return sfu;
  }

  /**
   * You are looking at a meeting you can join: its connection is set up now,
   * and your microphone opened, the way Meet and Zoom get you ready, so that
   * pressing Join only has to take the others' voices. It took 5 s from Join
   * to the first voice, a second of it the browser freezing while it made the
   * connection. `mic`: open the microphone as well, as the meeting's own page
   * does; an invitation ringing, or standing in the meeting room, doesn't.
   * Call the function it returns when the screen goes; the connection goes a
   * moment after, and the microphone if nothing else has it.
   */
  getReady(mic = true): () => void {
    this.readyHolds++;
    if (mic) this.readyMics++;
    clearTimeout(this.readyTimer);
    // Once the screen has drawn: the page's first connection holds it up for a moment (about a second).
    if (!this.ready) {
      cancelAnimationFrame(this.readyFrame);
      this.readyFrame = requestAnimationFrame(() => (this.readyTimer = setTimeout(() => this.buildReady())));
    } else this.openReadyMic();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.readyHolds--;
      if (mic) this.readyMics--;
      if (this.readyHolds > 0) return;
      cancelAnimationFrame(this.readyFrame);
      clearTimeout(this.readyTimer);
      this.readyTimer = setTimeout(() => this.dropReady(), READY_LINGER_MS);
    };
  }

  private buildReady() {
    if (this.ready || this.meeting || !this.readyHolds || !this.ws || !canCall()) return;
    const sfu = this.newSfu();
    this.ready = sfu;
    sfu.publishLocal(null, { mic: false, camera: false, screen: false }, false);
    this.openReadyMic();
  }

  private openReadyMic() {
    if (this.ready && this.readyMics > 0 && this.micEnabled) void this.openMedia().then(() => this.emit());
  }

  /** Not joining after all: the connection made ahead goes, and the microphone if nothing else has it. */
  private dropReady() {
    const ready = this.takeReady();
    ready?.close();
    this.releaseIfIdle();
    this.emit();
  }

  /** The connection made ahead, out of `ready`, with anything waiting to make or drop it called off. */
  private takeReady(): SfuMeeting | null {
    cancelAnimationFrame(this.readyFrame);
    clearTimeout(this.readyTimer);
    const ready = this.ready;
    this.ready = null;
    return ready;
  }

  /**
   * The meeting's media connection was lost while the room's held (UDP
   * blocked partway through, a network change the room got through): out
   * and back in a moment later, which gives it a new connection through the SFU.
   * The room answers with `meeting_joined`, taken as a move, so no sounds, and
   * the microphone and camera stay as they are. At most once in 20 seconds,
   * so a network that can't hold a connection doesn't spin.
   */
  private recoverMeeting(sfu: SfuMeeting, spread = true) {
    const meeting = this.meeting;
    if (this.sfu !== sfu || !meeting || !this.ws) return;
    // Lost again within the pause: tried once it's over, rather than left without media.
    const wait = this.meetingLostAt + RECOVER_EVERY_MS - Date.now();
    clearTimeout(this.recoverTimer);
    if (wait > 0 || spread) {
      this.recoverTimer = setTimeout(() => this.recoverMeeting(sfu, false), Math.max(wait, 0) + Math.random() * RECOVER_SPREAD_MS);
      return;
    }
    this.meetingLostAt = Date.now();
    this.ws.send({ t: "meeting_leave" });
    this.rejoin(meeting);
  }

  private async startCall(id: string) {
    if (await this.openMedia()) this.shareTracks();
    else this.hangUp(id);
  }

  private shareTracks() {
    this.watchMuted();
    this.peers.forEach((peer) => this.syncTracks(peer));
    this.shareMedia();
    this.emit();
  }

  private syncTracks(peer: PeerEntry) {
    // Only a call that's been answered carries anything: a ringing one (either way) sends nothing, even with the
    // microphone already open (a meeting's preview), until Answer moves it into the call.
    const answered = this.peers.get(peer.id) === peer;
    const tracks = answered ? [this.local?.getAudioTracks()[0], this.local?.getVideoTracks()[0], this.screen?.getVideoTracks()[0]] : [];
    peer.pc?.getTransceivers().forEach((transceiver, slot) => {
      if (transceiver.direction !== "sendrecv") transceiver.direction = "sendrecv";
      const kind = SLOT_KIND[slot];
      const { sender } = transceiver;
      const track = tracks[slot] ?? null;
      (sender.track === track ? Promise.resolve() : sender.replaceTrack(track))
        .then(() => kind && sendAtQuality(sender, kind, peer.wants[kind], !peer.wants.paused))
        .catch(() => {});
    });
  }

  private flags(): MediaFlags {
    return {
      mic: this.micEnabled && !!this.local?.getAudioTracks().length,
      camera: this.cameraEnabled && !!this.local?.getVideoTracks().length,
      screen: !!this.screen,
    };
  }

  private shareMedia(to?: PeerEntry, back = false) {
    const media = this.flags();
    (to ? [to] : [...this.peers.values()]).forEach((peer) => {
      if (peer.pc) this.send("signal", peer.id, { signal: back ? { media, back } : { media } });
    });
    if (!to) this.sfu?.updateLocal(this.local, media);
  }

  /** Whether this browser can call at all; if not, the call overlay says so. */
  private callsWork(): boolean {
    if (canCall()) return true;
    this.error = "unsupported";
    this.emit();
    return false;
  }

  /** Mid meeting or mid ring, nobody else gets through. */
  private busy() {
    return !!(this.meeting || this.incoming || this.outgoing);
  }

  private onInvite(id: string, name: string) {
    if (this.outgoing?.id === id) return this.crossedCall(id, name || this.outgoing.name);
    if (this.busy() || this.peers.size) {
      this.send("decline", id, { reason: "busy" });
      return;
    }
    this.error = null;
    this.outcome = null;
    this.incoming = { id, name: name || "Someone" };
    // Their offer comes while it rings: answered on a connection of our own, with nothing on it.
    this.ringPeer = this.buildPeer(id, name || "Someone", false);
    this.prepareVoice();
    this.ring(() => this.decline("missed"));
    loopSound("ring");
    this.emit();
  }

  /**
   * You and they called each other at the same moment. Both ends decide the
   * same way, from your ids alone: the lower id's call goes ahead and the
   * other end answers it, rather than each telling the other it's busy.
   * Going ahead, nothing changes here: their call is let go (its offer too,
   * in onSignal), and our ring carries on until they answer. Answering, our
   * own call is dropped without telling them (it would end theirs) and theirs
   * is answered at once, on a connection of our own. Either way the call
   * shows as calling until it can be heard (joining).
   */
  private crossedCall(id: string, name: string) {
    if (!this.selfId || this.selfId < id) {
      this.crossed = id;
      return;
    }
    this.clearRing();
    this.outgoing = null;
    this.dropRing(id);
    this.ringPeer = this.buildPeer(id, name, false);
    this.startJoining(id, name);
    this.answered(id, name, false);
    this.send("accept", id, { early: true });
    this.emit();
    void this.startCall(id);
  }

  /** Shows the call as still calling until it's live (updateLive), at most CROSSED_SHOW_MS. */
  private startJoining(id: string, name: string) {
    this.endJoining();
    this.joining = { id, name, timer: setTimeout(() => this.endJoining(true), CROSSED_SHOW_MS) };
  }

  private endJoining(show = false) {
    if (!this.joining) return;
    clearTimeout(this.joining.timer);
    this.joining = null;
    stopSound("ring");
    if (show) this.emit();
  }

  private async onAccept(id: string, early: boolean) {
    const call = this.outgoing;
    if (!call || call.id !== id) return;

    this.clearRing();
    const crossed = this.crossed === id;
    this.crossed = null;
    if (crossed) this.startJoining(id, call.name);
    else stopSound("ring");
    this.outgoing = null;

    this.answered(id, call.name, true, early);
    this.emit();

    await this.startCall(id);
  }

  private cancelOutgoing() {
    this.stopRinging();
    this.crossed = null;
    const id = this.outgoing?.id;
    this.outgoing = null;
    this.dropRing(id);
    this.emit();
  }

  private createPeer(id: string, name: string, offerer: boolean): PeerEntry {
    const existing = this.peers.get(id);
    if (existing) return existing;
    const peer = this.buildPeer(id, name, offerer);
    this.peers.set(id, peer);
    return peer;
  }

  /** A connection to someone, not yet part of the call (createPeer, or ringing in ringPeer). */
  private buildPeer(id: string, name: string, offerer: boolean): PeerEntry {
    const pc = new RTCPeerConnection({
      iceServers: udpRelay(this.iceServers),
      iceTransportPolicy: RELAY_ONLY,
    });
    const peer: PeerEntry = {
      id,
      name,
      pc,
      stream: new MediaStream(),
      connected: false,
      mic: true,
      camera: false,
      screen: false,
      screenStream: null,
      wants: { ...LOW },
      offerer,
    };
    // Once both ends have agreed, UDP gets its chance, counted from there so
    // a microphone prompt on the other end isn't taken for a blocked network.
    // Without a UDP address of our own it is blocked here; with one, a slow
    // start is given longer before TCP and TLS join.
    pc.onsignalingstatechange = () => {
      if (pc.signalingState !== "stable" || !pc.remoteDescription || peer.fallback) return;
      peer.fallback = setTimeout(() => {
        if (peer.linked) return;
        if (!peer.gathered) return this.widenRelay(peer);
        peer.fallback = setTimeout(() => {
          if (!peer.linked) this.widenRelay(peer);
        }, UDP_SLOW_MS - UDP_GRACE_MS);
      }, UDP_GRACE_MS);
    };

    pc.onicecandidate = ({ candidate }) => {
      if (candidate?.type === "relay") peer.gathered = true;
      if (candidate) this.send("signal", id, { signal: { candidate: candidate.toJSON() } });
    };

    pc.ontrack = ({ track, transceiver }) => {
      if (pc.getTransceivers().indexOf(transceiver) === SCREEN_SLOT) {
        peer.screenStream = new MediaStream([track]);
      } else {
        peer.stream = new MediaStream([...peer.stream.getTracks(), track]);
      }
      // Their voice: an audio track unmutes when its first packets arrive.
      if (track.kind === "audio") {
        track.addEventListener("unmute", () => {
          peer.heard = true;
          this.updateLive(peer);
        });
        if (!track.muted) peer.heard = true;
      }
      this.updateLive(peer);
    };

    pc.onconnectionstatechange = () => {
      peer.linked = pc.connectionState === "connected";
      if (pc.connectionState === "failed") this.widenRelay(peer);
      this.updateLive(peer);
    };

    if (offerer) {
      pc.onnegotiationneeded = async () => {
        try {
          await pc.setLocalDescription();
          this.send("signal", id, { signal: { sdp: dtxDescription(pc.localDescription!.toJSON()) } });
        } catch {
          this.error = "connection";
          this.emit();
        }
      };
      SLOTS.forEach((kind) => pc.addTransceiver(kind, { direction: "sendrecv" }));
      this.preferCodecs(pc);
    }

    return peer;
  }

  /**
   * UDP didn't connect, or the connection failed: the relay's TCP and TLS
   * addresses join, for networks that block UDP, and the connection gathers
   * again. Only the offerer can restart it, so the answerer asks; either end
   * can be on TCP while the other stays on UDP.
   */
  private widenRelay(peer: PeerEntry) {
    const pc = peer.pc;
    if (!pc || pc.signalingState === "closed") return;
    this.widen(peer);
    if (peer.offerer) {
      // Both ends widen: a relay slow to give one end a UDP address was often slow for the other
      // too, and that end waited out its own 10 s first (calls took 11 to 13 s to connect).
      this.send("signal", peer.id, { signal: { widen: true } });
      pc.restartIce();
    } else this.send("signal", peer.id, { signal: { restart: true } });
  }

  /** The relay's TCP and TLS addresses join its UDP ones on this connection. */
  private widen(peer: PeerEntry) {
    if (peer.widened || !this.iceServers.length || !peer.pc) return;
    peer.widened = true;
    peer.pc.setConfiguration({ iceServers: this.iceServers, iceTransportPolicy: RELAY_ONLY });
  }

  /**
   * Whether the call is ready to talk, for the call's cards and sound: the
   * connection up and their voice arriving. A call that's linked but silent
   * for 6 s (no microphone on their end) counts as ready all the same.
   */
  private updateLive(peer: PeerEntry) {
    const answered = this.peers.get(peer.id) === peer;
    if (peer.linked && !peer.heard && answered && !peer.heardTimer) {
      peer.heardTimer = setTimeout(() => {
        peer.heard = true;
        this.updateLive(peer);
      }, 6000);
    }
    const live = !!peer.linked && !!peer.heard && answered;
    if (live && this.joining?.id === peer.id) this.endJoining();
    if (live && !peer.connected) {
      clearTimeout(peer.heardTimer);
      playSound("connect");
      track("call_connected");
      if (!going("call")) begin("call", { made: !!peer.offerer, camera: this.cameraEnabled, screen_shared: false });
    }
    peer.connected = live;
    if (answered) this.emit();
  }

  private async onSignal(from: string, signal: Signal) {
    const peer = this.peers.get(from) ?? (this.ringPeer?.id === from ? this.ringPeer : undefined);
    const pc = peer?.pc;
    // Back after a dropped connection to a call we ended while they were away (our end
    // didn't reach them): told now, or theirs stays open on us, our mic as it was.
    if (!peer && signal?.back) return this.send("end", from);
    if (!peer || !pc || !signal) return;

    try {
      if (signal.restart) {
        if (peer.offerer) this.widenRelay(peer);
      } else if (signal.widen) {
        this.widen(peer);
      } else if (signal.want) {
        peer.wants = {
          camera: signal.want.camera ?? "low",
          screen: signal.want.screen ?? "low",
          paused: !!signal.want.paused,
        };
        this.syncTracks(peer);
      } else if (signal.media) {
        peer.mic = signal.media.mic;
        peer.camera = signal.media.camera;
        peer.screen = !!signal.media.screen;
        // They're back after a dropped connection: what we changed while they were away is told again.
        if (signal.back) this.retell(peer);
        this.emit();
      } else if (signal.candidate) {
        await pc.addIceCandidate(signal.candidate).catch(() => {});
      } else if (signal.sdp) {
        // Only the end that answers takes offers: one reaching the offerer is from a call that crossed ours and was let go (crossedCall).
        if (signal.sdp.type === "offer" && peer.offerer) return;
        await pc.setRemoteDescription(signal.sdp);
        if (signal.sdp.type === "offer") {
          this.preferCodecs(pc);
          this.syncTracks(peer);
          await pc.setLocalDescription();
          this.send("signal", from, { signal: { sdp: dtxDescription(pc.localDescription!.toJSON()) } });
        }
        this.shareMedia(peer);
        this.shareQuality();
      }
    } catch (err) {
      console.error("Signal handling failed:", err);
    }
  }

  /**
   * Voice with redundancy, and a shared screen in AV1 where both browsers have
   * it: on the same screen it was as sharp as anything tried and took a fifth
   * of VP8's bitrate while scrolling (docs/calls.md). The camera in VP9: at
   * the same 800 kbps it sends 720p where VP8 drops to 640–960 wide, for about
   * twice VP8's encoding time (docs/calls.md). Otherwise VP8, which every
   * browser has. A call has two ends to agree, so this is safe here; a
   * meeting's viewers would all have to decode the same, so meetings stay on VP8.
   */
  private preferCodecs(pc: RTCPeerConnection) {
    const slots = pc.getTransceivers();
    preferRedundantAudio(slots[0]);
    if (slots[CAMERA_SLOT]) preferVideoCodecs(slots[CAMERA_SLOT], ["video/vp9", "video/vp8"]);
    if (slots[SCREEN_SLOT]) preferVideoCodecs(slots[SCREEN_SLOT], ["video/av1", "video/vp8"]);
  }

  private closePeer(id: string) {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.disposePeer(peer);
    clearTimeout(this.returning.get(id));
    this.returning.delete(id);
    this.peers.delete(id);
    if (this.joining?.id === id) this.endJoining();
    playSound("end");
    this.releaseIfIdle();
  }

  /** The microphone, for a call starting. The camera joins only when it is switched on (addCamera). */
  private openMedia(): Promise<boolean> {
    if (this.local) return Promise.resolve(true);
    this.opening ??= this.openMic().finally(() => (this.opening = null));
    return this.opening;
  }

  private async openMic(): Promise<boolean> {
    if (!navigator.mediaDevices?.getUserMedia) {
      this.error = "unsupported";
      return false;
    }

    let stream: MediaStream;
    try {
      stream = await openPicked("audio", audioConstraints(), savedDevices().audio);
    } catch {
      this.error = "media";
      return false;
    }
    // The call or meeting ended while the browser asked.
    if (!this.mediaNeeded()) {
      stream.getTracks().forEach((track) => track.stop());
      return false;
    }
    const microphone = stream.getAudioTracks()[0] ?? null;
    this.useMicrophone(microphone);
    this.local = stream;
    this.voiceApplied = voiceKey();
    stream.getAudioTracks().forEach((track) => (track.enabled = this.micEnabled));
    this.error = null;
    if (microphone) void this.filterVoice(microphone);
    return true;
  }

  private async addCamera(open: MediaStreamTrack | null = null): Promise<boolean> {
    if (!this.local || this.local.getVideoTracks().length) {
      open?.stop();
      return !!this.local;
    }
    const session = this.mediaSession;

    let track: MediaStreamTrack;
    if (open?.readyState === "live") track = open;
    else
      try {
        const stream = await openPicked("video", CAMERA_CAPTURE, savedDevices().video);
        track = stream.getVideoTracks()[0];
      } catch {
        this.error = "camera";
        return false;
      }
    // While it opened the call may have ended, you may have switched it off,
    // or a second press may have opened it already: then this one stops.
    const local = this.mediaSession === session ? this.local : null;
    if (!local || !this.cameraWanted || local.getVideoTracks().length) {
      track.stop();
      return !!local && this.cameraWanted && local.getVideoTracks().length > 0;
    }
    this.watchCamera(track);
    local.addTrack(track);
    this.error = null;
    return true;
  }

  /** Changes to the open microphone, one after another, so two never open it at once. */
  private queueVoice(change: () => Promise<void>) {
    this.voiceChange = this.voiceChange.then(change).catch((error) => console.warn("Microphone change failed", error));
  }

  /**
   * The voice settings or the microphone picked, on a call already open. Chrome
   * won't change its own processing on a microphone that is open, so the
   * microphone opens again with the new settings, the call swaps to it, and the
   * old one stops. Other settings don't touch the voice. `reopen` opens it again
   * with nothing changed: the microphone in use went away.
   */
  private async applyVoicePrefs(reopen = false) {
    const key = voiceKey();
    if (key === this.voiceApplied && !reopen) return;
    const local = this.local;
    // No call open: nothing to change. A call whose microphone was lost (no audio in it) opens one again here.
    if (!local) return;
    this.voiceApplied = key;

    // The old microphone stops first: while it is open, Chrome gives a new
    // one the same processing, whatever it asks for. A moment of silence.
    local.getAudioTracks().forEach((track) => track.stop());
    this.stopVoice();
    let fresh: MediaStream;
    try {
      fresh = await openPicked("audio", audioConstraints(), savedDevices().audio);
    } catch {
      fresh = new MediaStream();
    }
    // The call ended while the microphone opened: it isn't needed.
    if (this.local !== local) {
      fresh.getTracks().forEach((track) => track.stop());
      return;
    }
    const microphone = fresh.getAudioTracks()[0] ?? null;
    this.useMicrophone(microphone);
    this.local = new MediaStream([...fresh.getAudioTracks(), ...local.getVideoTracks()]);
    // Not open: tried again on the next device plugged in, a settings change or unmuting; open again: the error goes.
    if (!microphone) {
      this.error = "media";
      this.voiceApplied = "";
    } else if (this.error === "media") this.error = null;
    this.local.getAudioTracks().forEach((track) => (track.enabled = this.micEnabled));
    this.listenForVoice();
    this.shareTracks();
    if (microphone) void this.filterVoice(microphone);
  }

  /** The filter starts loading while a call rings or a meeting is joined, when noise removal is on. */
  private prepareVoice() {
    if (prefs().noiseSuppression) prepareNoiseRemoval();
  }

  private useMicrophone(microphone: MediaStreamTrack | null) {
    this.stopVoice();
    this.microphone = microphone;
    // Unplugged, or taken by the system: the call goes on with the default microphone.
    microphone?.addEventListener("ended", () => {
      if (this.microphone === microphone) this.queueVoice(() => this.applyVoicePrefs(true));
    });
  }

  /**
   * Noise removal, swapped in for the microphone once it runs. The call starts
   * with the microphone as it is instead of waiting for the filter to load,
   * which took 5 s or more on a first call. Muting then moves to the filtered
   * track: the microphone under it must keep running for the filter to hear it.
   */
  private async filterVoice(microphone: MediaStreamTrack) {
    if (!prefs().noiseSuppression) return;
    const clean = await removeNoise(microphone, () => this.queueVoice(async () => this.unfilterVoice(clean, microphone)));
    if (!clean) return;
    const local = this.local;
    // Meanwhile the microphone was replaced, or the call ended: the filter isn't needed.
    if (this.microphone !== microphone || microphone.readyState !== "live" || !local?.getAudioTracks().includes(microphone)) {
      if (this.microphone === microphone && microphone.readyState === "live") clean.release();
      else clean.stop();
      return;
    }
    this.cleanVoice = clean;
    clean.track.enabled = microphone.enabled;
    microphone.enabled = true;
    local.removeTrack(microphone);
    local.addTrack(clean.track);
    this.listenForVoice();
    this.shareTracks();
  }

  private stopVoice() {
    this.cleanVoice?.stop();
    this.cleanVoice = null;
  }

  /** The filter went silent on a voice (its model failed, or it threw): the microphone as it is goes back in its place, muted as it was. */
  private unfilterVoice(clean: CleanVoice | null, microphone: MediaStreamTrack) {
    const local = this.local;
    if (!clean || this.cleanVoice !== clean || !local || microphone.readyState !== "live") return;
    console.warn("Noise removal went silent; sending the microphone as it is");
    this.cleanVoice = null;
    microphone.enabled = clean.track.enabled;
    local.removeTrack(clean.track);
    local.addTrack(microphone);
    clean.release();
    this.listenForVoice();
    this.shareTracks();
  }

  /**
   * After a device came or went: the open microphone should be the one picked
   * in settings when it's there, otherwise the system's default (Chrome lists
   * it as "default", in the same group as the real device). Headphones plugged
   * in become the default, and the call moves to their microphone.
   */
  private async followMicrophone() {
    const microphone = this.microphone;
    if (!this.local) return;
    const inputs = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((device) => device.kind === "audioinput");
    if (!inputs.length) return;
    if (!microphone || microphone.readyState === "ended") {
      if (!this.local.getAudioTracks().some((track) => track.readyState === "live")) await this.applyVoicePrefs(true);
      return;
    }
    const { deviceId, groupId } = microphone.getSettings();
    const picked = savedDevices().audio;
    const target = inputs.find((device) => device.deviceId === picked) ?? inputs.find((device) => device.deviceId === "default");
    if (!target) {
      // No default listed (Safari, Firefox): only a microphone that's gone needs replacing.
      if (deviceId && !inputs.some((device) => device.deviceId === deviceId)) await this.applyVoicePrefs(true);
      return;
    }
    const same = target.deviceId === "default" ? !!groupId && target.groupId === groupId : target.deviceId === deviceId;
    if (!same) await this.applyVoicePrefs(true);
  }

  private async switchCamera() {
    const local = this.local;
    const current = local?.getVideoTracks()[0];
    const picked = savedDevices().video;
    if (!local || !current || current.getSettings().deviceId === picked) return;
    const session = this.mediaSession;
    let track: MediaStreamTrack;
    try {
      // The old camera stops first: some cameras can't be open twice.
      current.stop();
      const stream = await openPicked("video", CAMERA_CAPTURE, picked);
      track = stream.getVideoTracks()[0];
    } catch {
      // The call it was for has ended: the next one's camera is its own.
      if (this.mediaSession !== session) return;
      removeCamera(this.local);
      this.cameraEnabled = false;
      this.error = "camera";
      return this.shareTracks();
    }
    // The call's stream as it is now (a microphone change may have made a new one meanwhile), or none.
    const now = this.mediaSession === session ? this.local : null;
    if (!now || !this.cameraWanted) {
      track.stop();
      return;
    }
    // Whatever camera it has now goes, so only ever one is open and sent.
    removeCamera(now);
    this.watchCamera(track);
    now.addTrack(track);
    this.shareTracks();
  }

  /** A camera unplugged mid-call switches the camera off, as if you had. */
  private watchCamera(track: MediaStreamTrack) {
    track.addEventListener("ended", () => {
      if (this.local?.getVideoTracks()[0] === track) void this.setCamera(false, true);
    });
  }

  private mediaNeeded(): boolean {
    return this.peers.size > 0 || !!this.meeting || !!this.ringPeer || !!this.ready || !!this.incoming || !!this.outgoing;
  }

  private releaseIfIdle() {
    if (!this.mediaNeeded()) this.releaseMedia();
  }

  /** The call is over: everything stops, and the camera is off again for the next one. */
  private releaseMedia() {
    end("call");
    if (!this.meeting) end("meeting");
    this.cameraEnabled = false;
    this.cameraWanted = false;
    this.stopVoice();
    this.local?.getTracks().forEach((track) => track.stop());
    this.screen?.getTracks().forEach((track) => track.stop());
    this.microphone = null;
    this.local = null;
    this.mediaSession += 1;
    this.watchMuted();
    this.screen = null;
  }

  /** Cloudflare TURN credentials from the API, refreshed before they run out. */
  private async loadIceServers() {
    clearTimeout(this.iceTimer);
    const ws = this.ws;
    try {
      const { iceServers, expiresAt } = await api.iceServers();
      // Off the floor, or on it again with its own refresh, meanwhile.
      if (this.ws !== ws || !ws) return;
      this.iceServers = iceServers;
      // Every connection gets the new credentials, and gathers again through them: one that started before the
      // first came has nothing to relay through yet, and one on the old ones would be cut off when they run out
      // (the relay drops an allocation soon after its credentials expire), hours into a call. Only the offerer can
      // start gathering again; the answerer asks it to.
      for (const peer of [...this.peers.values(), ...(this.ringPeer ? [this.ringPeer] : [])]) {
        if (!peer.pc || peer.pc.connectionState === "closed") continue;
        peer.pc.setConfiguration({
          iceServers: peer.widened ? iceServers : udpRelay(iceServers),
          iceTransportPolicy: RELAY_ONLY,
        });
        if (peer.offerer) peer.pc.restartIce();
        else this.send("signal", peer.id, { signal: { restart: true } });
      }
      const refreshIn = Math.max(60_000, expiresAt - Date.now() - ICE_REFRESH_MARGIN_MS);
      this.iceTimer = setTimeout(() => void this.loadIceServers(), refreshIn);
    } catch {
      if (this.ws !== ws || !ws) return;
      // No relay, no call: try again soon, sooner while there are none at all.
      this.iceTimer = setTimeout(() => void this.loadIceServers(), this.iceServers.length ? 60_000 : 5_000);
    }
  }

  private ring(onTimeout: () => void) {
    this.clearRing();
    this.ringTimer = setTimeout(onTimeout, RING_TIMEOUT);
  }

  private clearRing() {
    clearTimeout(this.ringTimer);
    this.ringTimer = undefined;
  }

  private stopRinging() {
    this.clearRing();
    stopSound("ring");
  }

  private send(kind: CallKind, to: string, data?: Record<string, unknown>) {
    this.ws?.send({ t: "call", kind, to, ...(data ? { data } : {}) });
  }

  /**
   * Tells the room when we're in a call on the floor and whether video is
   * coming to us in it, so what calls cost can be counted (docs/costs.md). Sent only
   * when that changes.
   */
  private reportCall() {
    const peers = [...this.peers.values()];
    const call = peers.some((peer) => peer.connected);
    const shown = !videoHidden();
    const video = call && shown && peers.some((peer) => peer.camera || peer.screen);
    const report = `${call}${video}`;
    if (report === this.callReport || !this.ws) return;
    this.callReport = report;
    this.ws.send({ t: "call_usage", call, video });
  }

  /** Listens for talk while a camera of ours is on in a call or meeting; stops when it isn't. */
  private watchQuiet() {
    const live = this.cameraEnabled && (this.peers.size > 0 || !!this.meeting);
    if (live && !this.quietTimer) {
      this.heardAt = Date.now();
      this.quietTimer = setInterval(() => void this.checkQuiet(), LISTEN_EVERY_MS);
    } else if (!live && this.quietTimer) {
      clearInterval(this.quietTimer);
      this.quietTimer = undefined;
      this.energy.clear();
    }
  }

  private async checkQuiet() {
    const now = Date.now();
    if (await this.heardTalk(now)) this.heardAt = now;
    if (!this.cameraEnabled || now - this.heardAt < QUIET_REST_MS) return;
    await this.setCamera(false, true);
    this.cameraRested = true;
    clearTimeout(this.restedTimer);
    this.restedTimer = setTimeout(() => this.clearRested(), 12_000);
    this.emit();
  }

  private clearRested() {
    clearTimeout(this.restedTimer);
    if (!this.cameraRested) return;
    this.cameraRested = false;
    this.emit();
  }

  /**
   * Whether anyone talked since we last listened: in a meeting the room says
   * who spoke when; on a call, the sound that came in and went out.
   */
  private async heardTalk(now: number): Promise<boolean> {
    if (this.meeting) {
      const { spokeAt } = meetingsState();
      if (this.meetingMembers().some((member) => member.speaking || now - (spokeAt.get(member.id) ?? 0) < LISTEN_EVERY_MS * 1.5)) return true;
    }
    let heard = false;
    for (const peer of this.peers.values()) {
      const stats = await peer.pc?.getStats().catch(() => null);
      stats?.forEach((report: { id: string; type: string; kind?: string; totalAudioEnergy?: number }) => {
        if (report.kind !== "audio" || typeof report.totalAudioEnergy !== "number") return;
        if (report.type !== "inbound-rtp" && report.type !== "media-source") return;
        const key = `${peer.id}:${report.id}`;
        const before = this.energy.get(key);
        this.energy.set(key, report.totalAudioEnergy);
        if (before !== undefined && report.totalAudioEnergy - before > TALK_ENERGY) heard = true;
      });
    }
    return heard;
  }

  /** The peers as shown, the same array while nothing shown of them changed. */
  private shownPeers(): CallPeer[] {
    // A crossed call connecting (joining) still shows as calling, and not yet as a call.
    const shown = [...this.peers.values()].filter((peer) => peer.id !== this.joining?.id);
    const before = this.snap.peers;
    const views = shown.map((peer, index): CallPeer => {
      const view: CallPeer = {
        id: peer.id,
        name: peer.name,
        stream: peer.stream,
        connected: peer.connected,
        mic: peer.mic,
        camera: peer.camera,
        screen: peer.screen,
        screenStream: peer.screenStream,
        since: peer.since,
      };
      const old = before[index];
      return old && (Object.keys(view) as (keyof CallPeer)[]).every((key) => old[key] === view[key]) ? old : view;
    });
    return views.length === before.length && views.every((view, index) => view === before[index]) ? before : views;
  }

  private emit() {
    this.reportCall();
    this.watchQuiet();
    const calling = this.outgoing ?? this.joining;
    const before = this.snap;
    const next: CallSnapshot = {
      incoming: this.incoming,
      outgoing: calling && (before.outgoing?.id === calling.id && before.outgoing.name === calling.name ? before.outgoing : { id: calling.id, name: calling.name }),
      peers: this.shownPeers(),
      meetingPeers: this.sfu?.peerList ?? EMPTY.meetingPeers,
      stage: this.stage,
      invite: this.invitation,
      notice: this.notice,
      alone: this.sfu?.alone ?? true,
      meetingLink: this.sfu?.link ?? null,
      localStream: this.local,
      screenStream: this.screen,
      // As the others have it: on, with a microphone that's actually open. One that dropped and couldn't be
      // opened again shows as off here too (pressing it tries again), never as on while they hear nothing.
      micEnabled: this.micEnabled && (!this.local || this.local.getAudioTracks().some((track) => track.readyState === "live")),
      cameraEnabled: this.cameraEnabled,
      speakerEnabled: !isSpeakerMuted(),
      meeting: this.meeting,
      error: this.error,
      outcome: this.outcome,
      cameraRested: this.cameraRested,
      talkingMuted: this.talkingMuted,
    };
    if ((Object.keys(next) as (keyof CallSnapshot)[]).every((key) => next[key] === before[key])) return;
    this.snap = next;
    this.listeners.forEach((listener) => listener());
  }
}

export const callManager = new CallManager();

if (typeof window !== "undefined" && process.env.NODE_ENV === "development") {
  (window as unknown as Record<string, unknown>).__call = callManager;
}
